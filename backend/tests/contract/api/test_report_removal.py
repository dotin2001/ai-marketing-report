from __future__ import annotations

from typing import Any, cast
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from app.api.dependencies import get_report_services
from app.api.report_schemas import ReportRemovalAcknowledgement
from app.core.config import Settings
from app.core.resources import ResourceClients
from app.db.repositories import IdempotencyConflict
from app.domain.reports import ReportHasActiveJobs, ReportNotFound, validate_idempotency_key
from app.main import create_app
from tests.contract.api.test_reports_and_drafts import FakeClients, FakeReports, client_for
from tests.unit.auth.support import ORIGIN, PASSWORD, MemoryStore, auth_service, configured


class RemovableReports(FakeReports):
    def __init__(self) -> None:
        super().__init__()
        self.keys: set[str] = set()
        self.active = False

    async def remove(
        self, owner_id: UUID, report_id: UUID, key: str
    ) -> tuple[ReportRemovalAcknowledgement, bool]:
        if report_id != self.id:
            raise ReportNotFound
        validate_idempotency_key(key)
        if key == "conflict":
            raise IdempotencyConflict
        if self.active:
            raise ReportHasActiveJobs
        replay = key in self.keys
        self.keys.add(key)
        self.calls += 1
        return ReportRemovalAcknowledgement(report_id=report_id), replay


def test_delete_acknowledgement_errors_and_openapi(settings: Settings) -> None:
    service = RemovableReports()
    with client_for(settings, service) as client:
        path = f"/api/v1/reports/{service.id}"
        assert client.delete(path).status_code == 422
        for key in ["bad key", "x" * 129, "$"]:
            assert client.delete(path, headers={"Idempotency-Key": key}).status_code == 400
        assert (
            client.delete(
                "/api/v1/reports/not-a-uuid", headers={"Idempotency-Key": "key"}
            ).status_code
            == 422
        )
        unknown = f"/api/v1/reports/{uuid4()}"
        response = client.delete(unknown, headers={"Idempotency-Key": "key"})
        assert response.status_code == 404 and response.json()["error"]["context"] == {
            "resource_type": "report"
        }
        service.active = True
        response = client.delete(path, headers={"Idempotency-Key": "key"})
        assert response.status_code == 409
        assert response.json()["error"]["code"] == "invalid_state"
        assert response.json()["error"]["context"] == {"reason": "report_has_active_jobs"}
        assert response.json()["error"]["retryable"] is False
        assert not service.keys
        service.active = False
        response = client.delete(path, headers={"Idempotency-Key": "key"})
        assert response.status_code == 200
        assert response.json() == {"data": {"report_id": str(service.id), "removed": True}}
        assert "Idempotency-Replayed" not in response.headers
        assert (
            client.delete(path, headers={"Idempotency-Key": "key"}).headers["Idempotency-Replayed"]
            == "true"
        )
        assert client.delete(path, headers={"Idempotency-Key": "fresh"}).status_code == 200
        assert client.delete(path, headers={"Idempotency-Key": "conflict"}).status_code == 409
        schema = client.get("/openapi.json").json()
        operation = schema["paths"]["/api/v1/reports/{report_id}"]["delete"]
        assert "requestBody" not in operation
        assert {"200", "401", "403", "404", "409", "422"} <= set(operation["responses"])
        assert "Idempotency-Replayed" in operation["responses"]["200"]["headers"]
        assert any(
            parameter["name"] == "Idempotency-Key" and parameter["required"]
            for parameter in operation["parameters"]
        )
        assert (
            schema["components"]["schemas"]["ReportRemovalAcknowledgement"]["additionalProperties"]
            is False
        )


def test_delete_uses_real_auth_origin_and_csrf(valid_settings_data: dict[str, Any]) -> None:
    settings = configured(valid_settings_data)
    app = create_app(settings, lambda _: cast(ResourceClients, FakeClients()))
    app.state.authentication = auth_service(settings, MemoryStore())
    service = RemovableReports()
    app.dependency_overrides[get_report_services] = lambda: service
    path = f"/api/v1/reports/{service.id}"
    with TestClient(app) as client:
        assert client.delete(path, headers={"Idempotency-Key": "key"}).status_code == 401
        login = client.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": PASSWORD},
            headers={"origin": ORIGIN},
        )
        csrf = login.json()["data"]["csrf_token"]
        for headers in [
            {},
            {"origin": ORIGIN},
            {"origin": "https://foreign.test", "x-csrf-token": csrf},
            {"origin": ORIGIN, "x-csrf-token": "wrong"},
        ]:
            assert (
                client.delete(path, headers={**headers, "Idempotency-Key": "key"}).status_code
                == 403
            )
        assert service.calls == 0
        assert (
            client.delete(
                path, headers={"origin": ORIGIN, "x-csrf-token": csrf, "Idempotency-Key": "key"}
            ).status_code
            == 200
        )
