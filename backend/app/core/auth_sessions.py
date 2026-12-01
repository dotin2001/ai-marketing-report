"""Opaque Redis sessions with atomic bounded expiry and login admission."""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import asdict, dataclass
from hashlib import sha256
from time import time
from typing import Protocol

from redis.asyncio import Redis
from redis.exceptions import RedisError

IDLE_SECONDS = 1800
ABSOLUTE_SECONDS = 28800
COOKIE_NAME = "mra_session"


@dataclass(frozen=True)
class AuthSession:
    principal_id: str
    username: str
    csrf_token: str
    expires_at: int
    fingerprint: str
    last_activity: int


class AuthStoreUnavailable(Exception):
    pass


class SessionStore(Protocol):
    async def admit(self, peer: str) -> int: ...
    async def put(self, token: str, session: AuthSession) -> None: ...
    async def get(self, token: str) -> AuthSession | None: ...
    async def delete(self, token: str) -> None: ...


# Read, check absolute expiry, and refresh idle TTL as one atomic operation.
_TOUCH = """
local raw = redis.call('GET', KEYS[1])
if not raw then return nil end
local record = cjson.decode(raw)
local now = tonumber(ARGV[1])
local remaining = record.expires_at - now
if remaining <= 0 then redis.call('DEL', KEYS[1]); return nil end
record.last_activity = now
local updated = cjson.encode(record)
redis.call('SET', KEYS[1], updated, 'EX', math.min(tonumber(ARGV[2]), remaining))
return updated
"""
_ADMIT = """
local peer = redis.call('INCR', KEYS[1])
if peer == 1 then redis.call('EXPIRE', KEYS[1], 60) end
local global = redis.call('INCR', KEYS[2])
if global == 1 then redis.call('EXPIRE', KEYS[2], 60) end
local wait = 0
if peer > 10 then wait = math.max(wait, redis.call('TTL', KEYS[1])) end
if global > 50 then wait = math.max(wait, redis.call('TTL', KEYS[2])) end
return wait
"""


class RedisSessionStore:
    def __init__(self, redis: Redis, namespace: str, clock: Callable[[], float] = time) -> None:
        self.redis = redis
        self.namespace = namespace
        self.clock = clock

    def key(self, token: str) -> str:
        return f"{self.namespace}:session:{sha256(token.encode()).hexdigest()}"

    async def admit(self, peer: str) -> int:
        try:
            result = await self.redis.eval(
                _ADMIT,
                2,
                f"{self.namespace}:login:{sha256(peer.encode()).hexdigest()}",
                f"{self.namespace}:login:global",
            )
            return int(result)
        except (RedisError, OSError, ValueError, TypeError):
            raise AuthStoreUnavailable from None

    async def put(self, token: str, session: AuthSession) -> None:
        try:
            await self.redis.set(self.key(token), json.dumps(asdict(session)), ex=IDLE_SECONDS)
        except (RedisError, OSError):
            raise AuthStoreUnavailable from None

    async def get(self, token: str) -> AuthSession | None:
        try:
            raw = await self.redis.eval(_TOUCH, 1, self.key(token), int(self.clock()), IDLE_SECONDS)
            return AuthSession(**json.loads(raw)) if raw else None
        except (RedisError, OSError, ValueError, TypeError):
            raise AuthStoreUnavailable from None

    async def delete(self, token: str) -> None:
        try:
            await self.redis.delete(self.key(token))
        except (RedisError, OSError):
            raise AuthStoreUnavailable from None
