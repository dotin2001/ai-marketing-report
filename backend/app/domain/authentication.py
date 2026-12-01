"""Credential, session, and persistent owner identity lifecycle."""

from __future__ import annotations

import asyncio
import hmac
import re
import secrets
from collections.abc import Awaitable, Callable
from hashlib import sha256
from time import time
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.errors import APIError
from app.core.auth_sessions import (
    ABSOLUTE_SECONDS,
    AuthSession,
    AuthStoreUnavailable,
    SessionStore,
)
from app.core.config import Settings
from app.core.passwords import verify_password
from app.db.models import Principal
from app.db.session import transaction


def unauthenticated() -> APIError:
    return APIError(401, "unauthenticated", "Authentication is required.")


def unavailable() -> APIError:
    return APIError(
        503,
        "dependency_unavailable",
        "Authentication is temporarily unavailable.",
        retryable=True,
        retry_after=5,
    )


class PrincipalRepository:
    def __init__(self, sessions: async_sessionmaker[AsyncSession]) -> None:
        self.sessions = sessions

    async def ensure(self, username: str) -> UUID:
        async with transaction(self.sessions) as session:
            statement = insert(Principal).values(
                identity_namespace="local-password", subject=username
            )
            returning = statement.on_conflict_do_update(
                constraint="uq_principals_identity", set_={"subject": username}
            ).returning(Principal.id)
            return (await session.execute(returning)).scalar_one()

    async def exists(self, identity: UUID, username: str) -> bool:
        async with self.sessions() as session:
            return (
                await session.scalar(
                    select(Principal.id).where(
                        Principal.id == identity,
                        Principal.identity_namespace == "local-password",
                        Principal.subject == username,
                    )
                )
            ) is not None


class AuthenticationService:
    def __init__(
        self,
        settings: Settings,
        store: SessionStore,
        ensure_principal: Callable[[str], Awaitable[UUID]],
        principal_exists: Callable[[UUID, str], Awaitable[bool]],
        clock: Callable[[], float] = time,
    ) -> None:
        self.settings = settings
        self.store = store
        self.ensure_principal = ensure_principal
        self.principal_exists = principal_exists
        self.clock = clock
        self.verifiers = asyncio.Semaphore(2)

    def enabled(self) -> None:
        if self.settings.auth_mode != "local-password":
            raise unauthenticated()

    def origin(self, supplied: str | None) -> None:
        if supplied != self.settings.auth_allowed_origin or not supplied:
            raise APIError(403, "forbidden", "Review your session before trying again.")

    def fingerprint(self) -> str:
        encoded = self.settings.local_auth_password_hash
        password_hash = encoded.get_secret_value() if encoded else ""
        return sha256(f"{self.settings.local_auth_username}\0{password_hash}".encode()).hexdigest()

    async def login(
        self, username: str, password: str, peer: str, origin: str | None
    ) -> tuple[str, AuthSession]:
        self.enabled()
        self.origin(origin)
        try:
            wait = await self.store.admit(peer)
            if wait:
                raise APIError(
                    429,
                    "rate_limited",
                    "Too many login attempts. Try again later.",
                    retry_after=wait,
                )
            encoded = self.settings.local_auth_password_hash
            assert encoded is not None
            async with self.verifiers:
                valid = await asyncio.to_thread(
                    verify_password, password, encoded.get_secret_value()
                )
            if not valid or username != self.settings.local_auth_username:
                raise unauthenticated()
            identity = await self.ensure_principal(username)
            token = secrets.token_urlsafe(32)
            now = int(self.clock())
            session = AuthSession(
                str(identity),
                username,
                secrets.token_urlsafe(32),
                now + ABSOLUTE_SECONDS,
                self.fingerprint(),
                now,
            )
            await self.store.put(token, session)
            return token, session
        except (AuthStoreUnavailable, SQLAlchemyError):
            raise unavailable() from None

    async def authenticate(
        self,
        token: str | None,
        *,
        method: str = "GET",
        origin: str | None = None,
        csrf: str | None = None,
    ) -> AuthSession:
        self.enabled()
        if not token or re.fullmatch(r"[A-Za-z0-9_-]{43}", token) is None:
            raise unauthenticated()
        try:
            session = await self.store.get(token)
            if (
                session is None
                or session.expires_at <= self.clock()
                or not hmac.compare_digest(session.fingerprint, self.fingerprint())
                or session.username != self.settings.local_auth_username
            ):
                raise unauthenticated()
            if not await self.principal_exists(UUID(session.principal_id), session.username):
                raise unauthenticated()
            if method not in {"GET", "HEAD", "OPTIONS"}:
                self.origin(origin)
                if not csrf or not hmac.compare_digest(csrf.encode(), session.csrf_token.encode()):
                    raise APIError(403, "forbidden", "Review your session before trying again.")
            return session
        except (AuthStoreUnavailable, SQLAlchemyError):
            raise unavailable() from None

    async def logout(self, token: str) -> None:
        try:
            await self.store.delete(token)
        except AuthStoreUnavailable:
            raise unavailable() from None
