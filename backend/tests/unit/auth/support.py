from collections import defaultdict
from uuid import UUID, uuid4

from app.core.auth_sessions import IDLE_SECONDS, AuthSession, AuthStoreUnavailable
from app.core.config import Settings
from app.core.passwords import hash_password
from app.domain.authentication import AuthenticationService

PASSWORD = "test-password-for-local-login"
ORIGIN = "http://127.0.0.1:3000"
HASH = hash_password(PASSWORD)


class MemoryStore:
    def __init__(self) -> None:
        self.now = 1000.0
        self.sessions: dict[str, AuthSession] = {}
        self.deadlines: dict[str, float] = {}
        self.attempts: dict[str, int] = defaultdict(int)
        self.down = False

    async def admit(self, peer: str) -> int:
        if self.down:
            raise AuthStoreUnavailable
        self.attempts[peer] += 1
        self.attempts["global"] += 1
        return 60 if self.attempts[peer] > 10 or self.attempts["global"] > 50 else 0

    async def put(self, token: str, session: AuthSession) -> None:
        if self.down:
            raise AuthStoreUnavailable
        self.sessions[token] = session
        self.deadlines[token] = self.now + IDLE_SECONDS

    async def get(self, token: str) -> AuthSession | None:
        if self.down:
            raise AuthStoreUnavailable
        value = self.sessions.get(token)
        if value is None or self.deadlines[token] <= self.now or value.expires_at <= self.now:
            return None
        self.deadlines[token] = min(value.expires_at, self.now + IDLE_SECONDS)
        return value

    async def delete(self, token: str) -> None:
        if self.down:
            raise AuthStoreUnavailable
        self.sessions.pop(token, None)


def configured(data: dict[str, object]) -> Settings:
    return Settings(
        _env_file=None,
        **{
            **data,
            "APP_ENV": "local",
            "AUTH_MODE": "local-password",
            "LOCAL_AUTH_USERNAME": "admin",
            "LOCAL_AUTH_PASSWORD_HASH": HASH,
            "AUTH_ALLOWED_ORIGIN": ORIGIN,
        },
    )


def auth_service(settings: Settings, store: MemoryStore) -> AuthenticationService:
    users: dict[str, UUID] = {}

    async def ensure(username: str) -> UUID:
        return users.setdefault(username, uuid4())

    async def exists(identity: UUID, username: str) -> bool:
        return users.get(username) == identity

    return AuthenticationService(settings, store, ensure, exists, lambda: store.now)
