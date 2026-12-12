from __future__ import annotations

from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.conversation_schemas import (
    AnswerTurn,
    CommandReceipt,
    ConversationDetail,
    CreateTurn,
    ReceiptEnvelope,
    RetryTurn,
    TurnCommand,
)
from app.api.conversations import services
from app.api.dependencies import AuthenticatedPrincipal, get_authenticated_principal
from app.api.errors import APIError
from app.api.report_schemas import Page
from app.core.config import Settings
from app.core.resources import ResourceClients
from app.db.repositories import ConcurrencyConflict, IdempotencyConflict, JobNotRetryable
from app.domain.assets import ResourceNotFound
from app.domain.conversations import ConversationConflict, InvalidAnswer
from app.domain.reports import InvalidCursor
from app.main import create_app
from tests.unit.auth.support import ORIGIN, PASSWORD, MemoryStore, auth_service, configured


class FakeClients:
    object_storage = object()

    async def close(self) -> None:
        pass


class FakeConversation:
    def __init__(self) -> None:
        self.owner, self.report = uuid4(), uuid4()
        self.commands: list[CreateTurn] = []
        self.failure: Exception | None = None
        self.receipt = CommandReceipt(
            id=uuid4(),
            report_id=self.report,
            turn_id=uuid4(),
            step_id=uuid4(),
            job_id=uuid4(),
            conversation_revision=1,
            turn_revision=1,
            attempt_count=1,
        )

    async def authorize(self, owner: UUID, report: UUID) -> None:
        if owner != self.owner or report != self.report:
            raise ResourceNotFound

    async def detail(self, owner: UUID, report: UUID) -> ConversationDetail:
        await self.authorize(owner, report)
        return ConversationDetail(
            report_id=report,
            session_id=report,
            revision=0,
            current_dataset_id=None,
            readiness="needs_data_review",
            active_turn=None,
            latest_context_turn_id=None,
        )

    async def messages(
        self, owner: UUID, report: UUID, limit: int, cursor: str | None
    ) -> tuple[list[Any], Page]:
        await self.authorize(owner, report)
        if cursor:
            raise InvalidCursor
        return [], Page(limit=limit, has_more=False, next_cursor=None)

    async def turn(self, owner: UUID, report: UUID, turn: UUID) -> None:
        raise ResourceNotFound

    async def choices(
        self,
        owner: UUID,
        report: UUID,
        turn: UUID,
        question: UUID,
        limit: int,
        cursor: str | None,
        search: str | None,
    ) -> None:
        raise ResourceNotFound

    async def create(
        self, owner: UUID, report: UUID, command: CreateTurn, key: str
    ) -> tuple[CommandReceipt, bool]:
        await self.authorize(owner, report)
        if self.failure is not None:
            raise self.failure
        if command.expected_conversation_revision > 0:
            raise ConversationConflict("revision_conflict")
        self.commands.append(command)
        return self.receipt, len(self.commands) > 1


def client(settings: Settings, fake: FakeConversation) -> TestClient:
    app = create_app(
        settings=settings, client_factory=lambda _: cast(ResourceClients, FakeClients())
    )
    app.dependency_overrides[get_authenticated_principal] = lambda: AuthenticatedPrincipal(
        fake.owner
    )
    app.dependency_overrides[services] = lambda: fake
    return TestClient(app)


def command() -> dict[str, Any]:
    return {
        "expected_conversation_revision": 0,
        "expected_draft_revision": 1,
        "dataset_id": str(uuid4()),
        "canonical_data_identity": "a" * 64,
        "request": "  Explain campaign CTR\nwith full context  ",
    }


def test_empty_reads_and_receipts_runtime_openapi(settings: Settings) -> None:
    fake = FakeConversation()
    with client(settings, fake) as http:
        root = f"/api/v1/reports/{fake.report}/conversation"
        detail = http.get(root)
        assert detail.status_code == 200 and detail.json()["data"]["revision"] == 0
        assert http.get(root + "/messages").json() == {
            "data": [],
            "page": {"limit": 25, "has_more": False, "next_cursor": None},
        }
        body = command()
        first = http.post(root + "/turns", json=body, headers={"Idempotency-Key": "key"})
        second = http.post(root + "/turns", json=body, headers={"Idempotency-Key": "key"})
        assert first.status_code == second.status_code == 202
        assert first.json() == second.json() and second.headers["Idempotency-Replayed"] == "true"
        ReceiptEnvelope.model_validate(first.json())
        assert fake.commands[0].request == "Explain campaign CTR\nwith full context"
        assert fake.commands[0].request == fake.commands[1].request
        schema = http.get("/openapi.json").json()
        paths = schema["paths"]
        for suffix in [
            "",
            "/messages",
            "/turns/{turn_id}",
            "/turns/{turn_id}/questions/{question_id}/choices",
        ]:
            assert "get" in paths[root.replace(str(fake.report), "{report_id}") + suffix]
        for suffix in [
            "/turns",
            "/turns/{turn_id}/answers",
            "/turns/{turn_id}/retry",
            "/turns/{turn_id}/abandon",
        ]:
            operation = paths[root.replace(str(fake.report), "{report_id}") + suffix]["post"]
            assert any(
                header["name"] == "Idempotency-Key" and header["required"]
                for header in operation["parameters"]
            )
            assert operation["responses"]["422"]["content"]["application/json"]["schema"][
                "$ref"
            ].endswith("ErrorEnvelope")
            status = "200" if suffix.endswith("abandon") else "202"
            success = operation["responses"][status]
            assert success["headers"]["Idempotency-Replayed"]["schema"]["enum"] == ["true"]
            ReceiptEnvelope.model_validate(success["content"]["application/json"]["example"])
        assert schema["components"]["schemas"]["CreateTurn"]["additionalProperties"] is False


@pytest.mark.parametrize(
    "overrides",
    [
        {"request": " "},
        {"request": "x" * 2001},
        {"expected_conversation_revision": True},
        {"expected_draft_revision": 0},
        {"dataset_id": "secret-invalid-value"},
        {"canonical_data_identity": "invalid-sensitive-identity"},
        {"plan": {"expression": "secret()"}},
    ],
)
def test_strict_validation_redacts_values(settings: Settings, overrides: dict[str, Any]) -> None:
    fake = FakeConversation()
    with client(settings, fake) as http:
        response = http.post(
            f"/api/v1/reports/{fake.report}/conversation/turns",
            json=command() | overrides,
            headers={"Idempotency-Key": "key"},
        )
        assert (
            response.status_code == 422 and response.json()["error"]["code"] == "validation_failed"
        )
        assert fake.commands == []
        assert "secret-invalid-value" not in response.text and "secret()" not in response.text


def test_owner_before_validation_and_nested_not_found(settings: Settings) -> None:
    fake = FakeConversation()
    with client(settings, fake) as http:
        foreign = f"/api/v1/reports/{uuid4()}/conversation"
        assert http.post(foreign + "/turns", json={}).status_code == 404
        assert http.get(foreign + "/messages?limit=0").status_code == 404
        root = f"/api/v1/reports/{fake.report}/conversation"
        assert http.get(root + f"/turns/{uuid4()}").status_code == 404
        assert http.get(root + f"/turns/{uuid4()}/questions/{uuid4()}/choices").status_code == 404
        assert (
            http.get(root + "/messages?cursor=tampered").json()["error"]["code"] == "invalid_cursor"
        )
        for limit in [0, 101]:
            assert http.get(root + f"/messages?limit={limit}").status_code == 422


def test_authentication_precedes_commands(settings: Settings) -> None:
    fake = FakeConversation()
    http = client(settings, fake)

    async def denied() -> None:
        raise APIError(401, "unauthorized", "Sign in to continue.")

    cast(FastAPI, http.app).dependency_overrides[get_authenticated_principal] = denied
    with http:
        assert (
            http.post(f"/api/v1/reports/{fake.report}/conversation/turns", json={}).status_code
            == 401
        )
        assert fake.commands == []


def test_real_login_origin_csrf_and_owner_checks(valid_settings_data: dict[str, Any]) -> None:
    settings = configured(valid_settings_data)
    fake = FakeConversation()
    app = create_app(settings, lambda _: cast(ResourceClients, FakeClients()))
    app.dependency_overrides[services] = lambda: fake
    app.state.authentication = auth_service(settings, MemoryStore())
    with TestClient(app) as http:
        root = f"/api/v1/reports/{fake.report}/conversation"
        mutations = [
            root + "/turns",
            *(root + f"/turns/{uuid4()}/{action}" for action in ("answers", "abandon", "retry")),
        ]
        for path in mutations:
            assert http.post(path, json={}).status_code == 401
        login = http.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": PASSWORD},
            headers={"Origin": ORIGIN},
        )
        assert login.status_code == 200
        session = login.json()["data"]
        fake.owner = UUID(session["principal_id"])
        headers = {
            "Origin": ORIGIN,
            "X-CSRF-Token": session["csrf_token"],
            "Idempotency-Key": "request-key",
        }
        for path in mutations:
            for invalid in [
                {"Origin": ORIGIN},
                {"Origin": ORIGIN + ".evil", "X-CSRF-Token": session["csrf_token"]},
                {"Origin": ORIGIN, "X-CSRF-Token": "wrong-token"},
                {"X-CSRF-Token": session["csrf_token"]},
            ]:
                denied = http.post(path, json={}, headers=invalid)
                assert denied.status_code == 403
                assert denied.json()["error"]["code"] == "forbidden"
                assert PASSWORD not in denied.text and session["csrf_token"] not in denied.text
        assert fake.commands == []
        assert http.get(root).status_code == 200
        accepted = http.post(root + "/turns", json=command(), headers=headers)
        assert accepted.status_code == 202 and len(fake.commands) == 1
        assert (
            http.post(
                f"/api/v1/reports/{uuid4()}/conversation/turns", json={}, headers=headers
            ).status_code
            == 404
        )
        assert len(fake.commands) == 1
        http.post("/api/v1/auth/logout", headers=headers)
        assert http.get(root).status_code == 401


@pytest.mark.parametrize("model", [CreateTurn, AnswerTurn, RetryTurn, TurnCommand])
def test_command_examples_are_runtime_valid(
    model: type[CreateTurn | AnswerTurn | RetryTurn | TurnCommand],
) -> None:
    schema = model.model_json_schema()
    assert schema["additionalProperties"] is False
    for example in schema["examples"]:
        assert model.model_validate(example).model_dump(mode="json")


@pytest.mark.parametrize(
    "failure,status,code",
    [
        (ConversationConflict("stale_input"), 409, "stale_input"),
        (ConversationConflict("revision_conflict"), 409, "revision_conflict"),
        (ConversationConflict("lifecycle_conflict"), 409, "lifecycle_conflict"),
        (IdempotencyConflict("private-source-value"), 409, "idempotency_conflict"),
        (JobNotRetryable("private-provider-details"), 409, "job_not_retryable"),
        (ConcurrencyConflict("private-source-value"), 409, "revision_conflict"),
        (ValueError("private-provider-details"), 400, "invalid_request"),
        (InvalidAnswer("request"), 422, "validation_failed"),
    ],
)
def test_domain_errors_remain_sanitized(
    settings: Settings, failure: Exception, status: int, code: str
) -> None:
    fake = FakeConversation()
    fake.failure = failure
    with client(settings, fake) as http:
        response = http.post(
            f"/api/v1/reports/{fake.report}/conversation/turns",
            json=command(),
            headers={"Idempotency-Key": "key"},
        )
        assert response.status_code == status and response.json()["error"]["code"] == code
        assert (
            "private-source-value" not in response.text
            and "private-provider-details" not in response.text
        )
        if isinstance(failure, InvalidAnswer):
            assert response.json()["error"]["details"][0]["path"] == ["request"]
        assert fake.commands == []
