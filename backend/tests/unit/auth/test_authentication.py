from dataclasses import replace
from typing import Any

import pytest

from app.api.errors import APIError
from app.core.auth_sessions import ABSOLUTE_SECONDS
from tests.unit.auth.support import ORIGIN, PASSWORD, MemoryStore, auth_service, configured


@pytest.mark.asyncio
async def test_session_identity_expiry_revoke_and_csrf(valid_settings_data: dict[str, Any]) -> None:
    store = MemoryStore()
    auth = auth_service(configured(valid_settings_data), store)
    token, session = await auth.login("admin", PASSWORD, "peer", ORIGIN)
    second, again = await auth.login("admin", PASSWORD, "peer", ORIGIN)
    assert token != second and session.principal_id == again.principal_id
    assert await auth.authenticate(token) == session
    for origin, csrf in (
        (None, session.csrf_token),
        (ORIGIN + ".evil", session.csrf_token),
        (ORIGIN, "wrong"),
    ):
        with pytest.raises(APIError) as failure:
            await auth.authenticate(token, method="POST", origin=origin, csrf=csrf)
        assert failure.value.status_code == 403
    await auth.authenticate(token, method="POST", origin=ORIGIN, csrf=session.csrf_token)
    await auth.logout(token)
    with pytest.raises(APIError) as failure:
        await auth.authenticate(token)
    assert failure.value.status_code == 401
    store.now += 1801
    with pytest.raises(APIError):
        await auth.authenticate(second)
    third, saved = await auth.login("admin", PASSWORD, "peer", ORIGIN)
    for _ in range(16):
        store.now += 1700
        await auth.authenticate(third)
    store.now = saved.expires_at
    with pytest.raises(APIError):
        await auth.authenticate(third)
    assert saved.expires_at - saved.last_activity == ABSOLUTE_SECONDS


@pytest.mark.asyncio
async def test_wrong_credentials_throttling_outage_and_invalid_session(
    valid_settings_data: dict[str, Any],
) -> None:
    store = MemoryStore()
    auth = auth_service(configured(valid_settings_data), store)
    for username, password in (("other", PASSWORD), ("admin", "wrong")):
        with pytest.raises(APIError) as failure:
            await auth.login(username, password, "peer", ORIGIN)
        assert failure.value.status_code == 401 and store.sessions == {}
    for _ in range(8):
        await auth.store.admit("peer")
    with pytest.raises(APIError) as failure:
        await auth.login("admin", PASSWORD, "peer", ORIGIN)
    assert failure.value.status_code == 429 and failure.value.retry_after == 60
    store.down = True
    with pytest.raises(APIError) as failure:
        await auth.login("admin", PASSWORD, "other-peer", ORIGIN)
    assert failure.value.status_code == 503
    for token in (None, "client-owner-uuid", "x" * 10000):
        with pytest.raises(APIError) as failure:
            await auth.authenticate(token)
        assert failure.value.status_code == 401


@pytest.mark.asyncio
async def test_changed_credentials_and_missing_principal_invalidate(
    valid_settings_data: dict[str, Any],
) -> None:
    store = MemoryStore()
    auth = auth_service(configured(valid_settings_data), store)
    token, session = await auth.login("admin", PASSWORD, "peer", ORIGIN)
    store.sessions[token] = replace(session, fingerprint="old")
    with pytest.raises(APIError):
        await auth.authenticate(token)
    store.sessions[token] = session

    async def absent(*args: object) -> bool:
        return False

    auth.principal_exists = absent
    with pytest.raises(APIError):
        await auth.authenticate(token)
