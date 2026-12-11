"""Runtime preflight contracts with real processing and deterministic auth/storage boundaries."""

from __future__ import annotations

import json
from collections.abc import AsyncGenerator, Generator
from tempfile import SpooledTemporaryFile
from typing import Any, cast
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.requests import Request

from app.api.analysis_intake import service
from app.api.dependencies import AuthenticatedPrincipal, get_authenticated_principal
from app.core.config import Settings
from app.core.resources import ResourceClients
from app.domain.analysis_intake import AnalysisIntakeService
from app.main import create_app
from tests.unit.auth.support import ORIGIN, PASSWORD, MemoryStore, auth_service, configured

CSV = b"date,campaign_name,currency,clicks\n2026-01-01,A,USD,0\n"
PATH = "/api/v1/analysis-intake/preview"


class NoExternalClients:
    object_storage = object()

    async def close(self) -> None:
        pass


def client_for(settings: Settings) -> TestClient:
    # No PostgreSQL/source/storage/job service is installed in this application.
    app = create_app(settings, lambda _: cast(ResourceClients, NoExternalClients()))
    app.dependency_overrides[get_authenticated_principal] = lambda: AuthenticatedPrincipal(uuid4())
    return TestClient(app)


@pytest.fixture
def client(settings: Settings) -> Generator[TestClient, None, None]:
    with client_for(settings) as active:
        yield active


def test_runtime_and_openapi(client: TestClient) -> None:
    response = client.post(
        PATH,
        files={"file": ("../sample.csv", CSV, "text/csv")},
        data={"request": "  Explain  leads\nplease  "},
    )
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    data = response.json()["data"]
    assert data["status"] == "ready_for_review" and data["confirmed"] is False
    assert data["request"] == "Explain  leads\nplease"
    assert data["metadata"]["name"] == data["request"]
    assert data["validation"]["accepted_row_count"] == 0
    assert data["validation"]["normalized_preview"]["rows"][0]["values"]["clicks"] == "0"
    assert not {"dataset_id", "metric_result_set_id", "job_id", "validation_id"} & data.keys()
    operation = client.get("/openapi.json").json()["paths"][PATH]["post"]
    schema = operation["requestBody"]["content"]["multipart/form-data"]["schema"]
    assert schema["required"] == ["file", "request"]
    assert schema["additionalProperties"] is False
    assert set(schema["properties"]) == {"file", "request", "options"}
    assert {"200", "401", "403", "413", "415", "422", "500", "503"} <= operation["responses"].keys()


@pytest.mark.parametrize("text", ["", " ", "x" * 2001])
def test_request_field_errors(client: TestClient, text: str) -> None:
    response = client.post(PATH, files={"file": ("a.csv", CSV, "text/csv")}, data={"request": text})
    assert response.status_code == 422
    assert response.json()["error"]["details"]


@pytest.mark.parametrize(
    "parts",
    [
        [("request", (None, "Explain"))],
        [("file", ("a.csv", CSV, "text/csv"))],
        [
            ("file", ("a.csv", CSV, "text/csv")),
            ("file", ("b.csv", CSV, "text/csv")),
            ("request", (None, "Explain")),
        ],
        [
            ("file", ("a.csv", CSV, "text/csv")),
            ("request", (None, "Explain")),
            ("request", (None, "Other")),
        ],
        [
            ("file", ("a.csv", CSV, "text/csv")),
            ("request", (None, "Explain")),
            ("unknown", (None, "secret-value")),
        ],
    ],
)
def test_multipart_shape(client: TestClient, parts: Any) -> None:
    response = client.post(PATH, files=parts)
    assert response.status_code == 422 and "secret-value" not in response.text


@pytest.mark.parametrize(
    "options",
    [
        "{",
        "null",
        "[]",
        '{"extra":"secret-value"}',
        '{"date_format":"automatic"}',
        '{"mappings":null}',
        '{"mappings":[],"mappings":[]}',
        '{"mappings":[{"source_column_ordinal":true,"canonical_field":"date"}]}',
        '{"mappings":[{"source_column_ordinal":0,"canonical_field":"date"},'
        '{"source_column_ordinal":0,"canonical_field":"clicks"}]}',
        '{"period":{"start_date":"2026-01-02","end_date":"2026-01-01"}}',
    ],
)
def test_strict_options(client: TestClient, options: str) -> None:
    response = client.post(
        PATH,
        files={"file": ("a.csv", CSV, "text/csv")},
        data={"request": "Explain", "options": options},
    )
    assert response.status_code == 422 and "secret-value" not in response.text


@pytest.mark.parametrize(
    "content,media,status",
    [
        (b"", "text/csv", 422),
        (b'a,b\n"unclosed', "text/csv", 422),
        (b"a,b\n\xff,1", "text/csv", 415),
        (b"a,b\n\x00,1", "text/csv", 415),
        (CSV, "application/pdf", 415),
    ],
)
def test_bad_csv(client: TestClient, content: bytes, media: str, status: int) -> None:
    response = client.post(
        PATH, files={"file": ("a.csv", content, media)}, data={"request": "Explain"}
    )
    assert response.status_code == status
    assert "error" in response.json()


def test_header_only_and_explicit_empty(client: TestClient) -> None:
    options: dict[str, Any]
    for content, options, code in [
        (CSV.split(b"\n")[0], {}, "empty_dataset"),
        (CSV, {"mappings": []}, "missing_required_mapping"),
    ]:
        response = client.post(
            PATH,
            files={"file": ("a.csv", content, "text/csv")},
            data={"request": "Explain", "options": json.dumps(options)},
        )
        assert response.status_code == 200
        data = response.json()["data"]
        assert data["status"] == "needs_clarification"
        assert code in {q["code"] for q in data["questions"]}
        assert data["validation"] is None


@pytest.mark.parametrize(
    "setting,value,content,code",
    [
        ("source_csv_max_bytes", 10, CSV, "payload_too_large"),
        ("source_csv_max_records", 1, CSV + b"2026-01-02,B,USD,1\n", "payload_too_large"),
        ("source_preview_max_response_bytes", 900, CSV, "validation_response_too_large"),
    ],
)
def test_limits(settings: Settings, setting: str, value: int, content: bytes, code: str) -> None:
    with client_for(settings.model_copy(update={setting: value})) as active:
        response = active.post(
            PATH, files={"file": ("a.csv", content, "text/csv")}, data={"request": "Explain"}
        )
    assert response.status_code == 413 and response.json()["error"]["code"] == code


@pytest.mark.parametrize("failure", ["none", "fields", "processing", "stream", "parser"])
def test_spool_cleanup(settings: Settings, monkeypatch: pytest.MonkeyPatch, failure: str) -> None:
    import starlette.formparsers as formparsers

    opened: list[Any] = []

    def tracked(*args: Any, **kwargs: Any) -> Any:
        spool = SpooledTemporaryFile(*args, **kwargs)
        opened.append(spool)
        return spool

    monkeypatch.setattr(formparsers, "SpooledTemporaryFile", tracked)
    local = (
        settings.model_copy(update={"source_csv_max_bytes": 10})
        if failure == "stream"
        else settings
    )
    with client_for(local) as active:
        if failure == "processing":

            class BrokenService(AnalysisIntakeService):
                def preview(self, *args: Any, **kwargs: Any) -> Any:
                    raise RuntimeError("private provider payload")

            cast(FastAPI, active.app).dependency_overrides[service] = lambda: BrokenService(local)
        parts: Any = [("file", ("a.csv", CSV, "text/csv")), ("request", (None, "Explain"))]
        if failure == "fields":
            parts.append(("extra", (None, "secret")))
        if failure == "stream":
            # Stream chunks create the spool before crossing the overall body bound.
            head = (
                b'--bound\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\n'
                b"Content-Type: text/csv\r\n\r\n"
            )

            async def chunked_stream(self: Request) -> AsyncGenerator[bytes, None]:
                yield head
                yield b"x" * 40_000

            monkeypatch.setattr(Request, "stream", chunked_stream)
            response = active.post(
                PATH,
                content=iter([head, b"x" * 40_000]),
                headers={"content-type": "multipart/form-data; boundary=bound"},
            )
        elif failure == "parser":
            parts += [("request", (None, "Again"))] * 4
            response = active.post(PATH, files=parts)
        else:
            response = active.post(PATH, files=parts)
        assert (
            response.status_code
            == {"none": 200, "fields": 422, "processing": 500, "stream": 413, "parser": 422}[
                failure
            ]
        )
        assert "private provider payload" not in response.text
    assert opened and all(spool.closed for spool in opened)


def test_authentication_csrf_and_dependency_outage(valid_settings_data: dict[str, Any]) -> None:
    settings = configured(valid_settings_data)
    app = create_app(settings, lambda _: cast(ResourceClients, NoExternalClients()))
    store = MemoryStore()
    app.state.authentication = auth_service(settings, store)
    with TestClient(app) as active:
        args: dict[str, Any] = {
            "files": {"file": ("a.csv", CSV, "text/csv")},
            "data": {"request": "Explain"},
        }
        assert active.post(PATH, **args).status_code == 401
        login = active.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": PASSWORD},
            headers={"origin": ORIGIN},
        ).json()["data"]
        assert active.post(PATH, **args, headers={"origin": ORIGIN}).status_code == 403
        headers = {"origin": ORIGIN, "x-csrf-token": login["csrf_token"]}
        assert active.post(PATH, **args, headers=headers).status_code == 200
        store.down = True
        response = active.post(PATH, **args, headers=headers)
        assert response.status_code == 503 and response.headers["retry-after"] == "5"
