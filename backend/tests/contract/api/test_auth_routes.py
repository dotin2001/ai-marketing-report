from typing import Any, cast
from uuid import UUID

from fastapi.testclient import TestClient

from app.core.resources import ResourceClients
from app.main import create_app
from tests.unit.auth.support import ORIGIN, PASSWORD, MemoryStore, auth_service, configured


class FakeClients:
    object_storage = object()

    async def close(self) -> None:
        pass


def test_real_auth_dependency_and_safe_routes(valid_settings_data: dict[str, Any]) -> None:
    settings = configured(valid_settings_data)
    app = create_app(settings, lambda _: cast(ResourceClients, FakeClients()))
    store = MemoryStore()
    app.state.authentication = auth_service(settings, store)
    with TestClient(app) as client:
        assert client.get("/api/v1/reports").status_code == 401
        assert (
            client.post(
                "/api/v1/auth/login",
                content="username=admin",
                headers={"content-type": "text/plain"},
            ).status_code
            == 415
        )
        assert (
            client.post(
                "/api/v1/auth/login",
                json={"username": "admin", "password": PASSWORD, "owner": "spoof"},
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/v1/auth/login", json={"username": "admin", "password": PASSWORD}
            ).status_code
            == 403
        )
        response = client.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": "wrong"},
            headers={"origin": ORIGIN},
        )
        assert response.status_code == 401 and "wrong" not in response.text
        response = client.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": PASSWORD},
            headers={"origin": ORIGIN},
        )
        assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
        cookie = response.headers["set-cookie"]
        assert "HttpOnly" in cookie and "SameSite=strict" in cookie and "Path=/api/v1" in cookie
        assert "Domain=" not in cookie
        data = response.json()["data"]
        UUID(data["principal_id"])
        token = client.cookies.get("mra_session")
        assert token is not None
        assert token not in response.text and PASSWORD not in response.text
        assert client.get("/api/v1/auth/session").json()["data"] == data
        # Existing protected writes fail at the production dependency, before domain calls.
        paths = [
            "/api/v1/reports",
            f"/api/v1/reports/{data['principal_id']}/versions",
            f"/api/v1/reports/{data['principal_id']}/sources/text",
        ]
        for path in paths:
            assert client.post(path, json={}, headers={"origin": ORIGIN}).status_code == 403
        assert (
            client.post(
                "/api/v1/auth/logout", headers={"origin": ORIGIN, "x-csrf-token": "wrong"}
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/api/v1/auth/logout",
                headers={"origin": ORIGIN, "x-csrf-token": data["csrf_token"]},
            ).status_code
            == 200
        )
        assert client.get("/api/v1/auth/session").status_code == 401
        client.cookies.set("mra_session", token)
        assert client.get("/api/v1/auth/session").status_code == 401
        response = client.post("/api/v1/auth/logout")
        assert response.status_code == 401 and "Max-Age=0" in response.headers["set-cookie"]
        schema = app.openapi()
        assert "/api/v1/auth/login" in schema["paths"]
        assert schema["components"]["schemas"]["LoginRequest"]["additionalProperties"] is False
        for _ in range(10):
            response = client.post(
                "/api/v1/auth/login",
                json={"username": "admin", "password": "wrong"},
                headers={"origin": ORIGIN},
            )
        assert response.status_code == 429 and response.headers["retry-after"] == "60"
        store.down = True
        response = client.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": PASSWORD},
            headers={"origin": ORIGIN},
        )
        assert response.status_code == 503 and response.headers["retry-after"] == "5"
        assert PASSWORD not in response.text


def test_disabled_mode_stays_unauthenticated(settings: Any) -> None:
    app = create_app(settings, lambda _: cast(ResourceClients, FakeClients()))
    with TestClient(app) as client:
        assert client.get("/api/v1/auth/session").status_code == 401
        assert (
            client.get(
                "/api/v1/reports",
                headers={"Authorization": "Bearer invented", "X-Owner-ID": "invented"},
            ).status_code
            == 401
        )
