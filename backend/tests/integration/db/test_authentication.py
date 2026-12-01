from __future__ import annotations

import asyncio
import os
from typing import Any
from uuid import UUID

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.db.models import Principal
from app.domain.authentication import AuthenticationService, PrincipalRepository
from app.main import create_app
from tests.integration.db.conftest import seed_report
from tests.unit.auth.support import ORIGIN, PASSWORD, MemoryStore, configured

pytestmark = pytest.mark.postgres


@pytest.mark.asyncio
async def test_login_persists_owner_and_report_access(
    valid_settings_data: dict[str, Any],
    concurrent_engine: AsyncEngine,
) -> None:
    sessions = async_sessionmaker(concurrent_engine, expire_on_commit=False)
    settings = configured({**valid_settings_data, "DATABASE_URL": os.environ["TEST_DATABASE_URL"]})
    app = create_app(settings)
    store = MemoryStore()
    principals = PrincipalRepository(sessions)
    auth = AuthenticationService(
        settings, store, principals.ensure, principals.exists, lambda: store.now
    )
    async with sessions() as session, session.begin():
        _, foreign, _ = await seed_report(session, namespace="foreign", subject="other-owner")
        foreign_id = foreign.id
    async with app.router.lifespan_context(app):
        app.state.authentication = auth
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            assert (await client.get("/api/v1/reports")).status_code == 401
            login = await client.post(
                "/api/v1/auth/login",
                json={"username": "admin", "password": PASSWORD},
                headers={"origin": ORIGIN},
            )
            assert login.status_code == 200
            data = login.json()["data"]
            owner = UUID(data["principal_id"])
            headers = {
                "origin": ORIGIN,
                "x-csrf-token": data["csrf_token"],
                "idempotency-key": "auth-report",
            }
            created = await client.post(
                "/api/v1/reports",
                json={
                    "name": "Authenticated report",
                    "period": {"start_date": "2026-01-01", "end_date": "2026-01-31"},
                    "objectives": ["Review acquisition"],
                },
                headers=headers,
            )
            assert created.status_code == 201, created.text
            report_id = created.json()["data"]["id"]
            assert len((await client.get("/api/v1/reports")).json()["data"]) == 1
            assert (await client.get(f"/api/v1/reports/{foreign_id}")).status_code == 404
            assert (await client.get(f"/api/v1/reports/{report_id}")).status_code == 200
            assert (await client.post("/api/v1/auth/logout", headers=headers)).status_code == 200
            assert (await client.get(f"/api/v1/reports/{report_id}")).status_code == 401
            again = await client.post(
                "/api/v1/auth/login",
                json={"username": "admin", "password": PASSWORD},
                headers={"origin": ORIGIN},
            )
            assert again.json()["data"]["principal_id"] == str(owner)
            assert (await client.get(f"/api/v1/reports/{report_id}")).status_code == 200
    identities = await asyncio.gather(*(principals.ensure("admin") for _ in range(4)))
    assert identities == [owner] * 4
    async with sessions() as session:
        assert (
            await session.scalar(
                select(func.count())
                .select_from(Principal)
                .where(Principal.identity_namespace == "local-password")
            )
            == 1
        )
