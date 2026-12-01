import json
from dataclasses import asdict
from unittest.mock import AsyncMock

import pytest
from redis.exceptions import ConnectionError as RedisConnectionError

from app.core.auth_sessions import AuthSession, AuthStoreUnavailable, RedisSessionStore


@pytest.mark.asyncio
async def test_redis_adapter_uses_hashed_keys_atomic_expiry_and_safe_errors() -> None:
    redis = AsyncMock()
    store = RedisSessionStore(redis, "unit-auth", lambda: 1000)
    token = "a-raw-token-not-persisted"
    session = AuthSession("owner", "admin", "csrf", 29800, "fingerprint", 1000)
    await store.put(token, session)
    assert token not in str(redis.set.call_args)
    assert redis.set.call_args.kwargs["ex"] == 1800
    redis.eval.return_value = json.dumps(asdict(session))
    assert await store.get(token) == session
    assert redis.eval.call_args.args[-2:] == (1000, 1800)
    redis.eval.return_value = None
    assert await store.get(token) is None
    redis.eval.return_value = 12
    assert await store.admit("peer") == 12
    await store.delete(token)
    redis.delete.assert_awaited_once_with(store.key(token))
    redis.eval.side_effect = RedisConnectionError("credential-secret")
    with pytest.raises(AuthStoreUnavailable) as error:
        await store.get(token)
    assert "credential-secret" not in str(error.value)
