"""Opt-in smoke check using only a fresh UUID namespace; no database flush."""

import asyncio
from dataclasses import replace
from time import time
from uuid import uuid4

from redis.asyncio import Redis

from app.core.auth_sessions import AuthSession, RedisSessionStore
from app.core.config import Settings


async def main() -> None:
    settings = Settings()
    redis = Redis.from_url(settings.redis_url.get_secret_value(), decode_responses=True)
    namespace = f"mra:auth-smoke-test:{uuid4()}"
    store = RedisSessionStore(redis, namespace)
    token = str(uuid4())
    session = AuthSession(
        str(uuid4()), "smoke", "test-csrf", int(time()) + 28800, "test", int(time())
    )
    keys = [store.key(token), f"{namespace}:login:global"]
    try:
        await store.put(token, session)
        assert await store.get(token) is not None
        assert 0 < await redis.ttl(store.key(token)) <= 1800
        await store.put(token, replace(session, expires_at=int(time()) - 1))
        assert await store.get(token) is None
        await store.put(token, session)
        await store.delete(token)
        assert await store.get(token) is None
        for index in range(11):
            assert (await store.admit("peer") > 0) == (index == 10)
        # The adapter hashes direct peer addresses, so record this exact test-owned key.
        from hashlib import sha256

        keys.append(f"{namespace}:login:{sha256(b'peer').hexdigest()}")
        print("Redis auth smoke passed: idle TTL, absolute expiry, revoke, atomic throttle")
    finally:
        await redis.delete(*keys)
        await redis.aclose()


if __name__ == "__main__":
    asyncio.run(main())
