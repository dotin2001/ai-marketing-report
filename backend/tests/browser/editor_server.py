"""Real API/domain browser harness on an explicitly isolated PostgreSQL database.

Only this test process overrides authentication, storage and provider delivery.
Run via Playwright configuration. No fixture routes are added to the application.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import date
from hashlib import sha256
from uuid import UUID

from alembic.config import Config
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from alembic import command
from app.ai.context import PreparedContext
from app.ai.output import SECTIONS, RunnerOutput
from app.api.dependencies import AuthenticatedPrincipal, get_authenticated_principal
from app.api.errors import APIError
from app.core.config import Settings
from app.db import Base
from app.db.conversation_models import ConversationMessage, ConversationResult, ConversationTurn
from app.db.models import (
    AnalysisResult,
    PdfExport,
    PdfExportAttempt,
    Principal,
    Report,
    ReportDraft,
    ReportSource,
    ReportVersion,
)
from app.db.repositories import (
    attach_source,
    confirm_source_review,
    create_report,
    create_report_version,
    report_snapshot_identity,
)
from app.db.snapshots import ReportVersionSnapshot
from app.db.testing import validate_test_database
from app.domain.analysis_jobs import AnalysisJobServices
from app.domain.assets import AssetServices
from app.domain.conversations import ConversationServices
from app.domain.dataset_reads import DatasetReadServices
from app.domain.import_confirmation import ImportConfirmationServices
from app.domain.import_review import ImportReviewServices
from app.domain.pdf_exports import PdfExportServices
from app.domain.reports import ReportServices
from app.domain.sources import SourceServices
from app.domain.version_service import VersionServices
from app.jobs.analysis_worker import execute_analysis
from app.jobs.pdf_worker import execute_pdf
from app.main import create_app
from app.pdf.errors import PdfRenderFailure
from app.pdf.renderer import PdfRenderer
from app.pdf.version import SavedVersion
from app.storage.coordinator import StorageCoordinator
from app.storage.fake import FakeObjectStorage
from app.storage.keys import TrustedKeyBuilder
from tests.conversation_support import DeterministicConversationRunner

OWNERS = {
    "owner": UUID("25000000-0000-4000-8000-000000000001"),
    "foreign": UUID("25000000-0000-4000-8000-000000000002"),
}


def target_url() -> str:
    target = validate_test_database(
        app_env=os.environ.get("APP_ENV"),
        test_database_url=os.environ.get("TEST_DATABASE_URL"),
        database_url=os.environ.get("DATABASE_URL"),
    )
    if os.environ.get("MIGRATION_DATABASE_URL") != target.url:
        raise RuntimeError("MIGRATION_DATABASE_URL must match the isolated test target")
    return target.url


def settings() -> Settings:
    return Settings(
        _env_file=None,
        APP_ENV="test",
        APP_HOST="127.0.0.1",
        APP_PORT=8025,
        HEALTH_CHECK_TIMEOUT_SECONDS=1,
        LOG_LEVEL="WARNING",
        POSTGRES_DB="browser_test",
        POSTGRES_USER="test",
        POSTGRES_PASSWORD="browser-test-only",
        DATABASE_URL=target_url(),
        REDIS_PASSWORD="browser-test-only",
        REDIS_URL="redis://127.0.0.1:1/0",
        S3_ENDPOINT_URL="http://127.0.0.1:1",
        S3_REGION="test",
        S3_ACCESS_KEY_ID="browser-test-only",
        S3_SECRET_ACCESS_KEY="browser-test-only",
        S3_BUCKET="browser-test",
        S3_USE_SSL=False,
        SOURCE_CSV_MAX_BYTES=10485760,
        GENERATED_PDF_MAX_BYTES=26214400,
        OBJECT_STORAGE_TIMEOUT_SECONDS=10,
        REPORT_CURSOR_SIGNING_KEY="browser-test-signing-key-with-at-least-thirty-two-bytes",
        OPENAI_API_KEY="browser-test-no-live-provider",
        OPENAI_MODEL="browser-test-model",
        OPENAI_TIMEOUT_SECONDS=30,
    )


async def runner(_context: PreparedContext) -> RunnerOutput:
    return RunnerOutput.model_validate(
        {
            "model_identifier": "browser-test-model",
            "prompt_version": "browser-test-v1",
            "request_provenance": "browser-test-public-provenance",
            "response": {
                section: [
                    {
                        "ordinal": 1,
                        "classification": "observation"
                        if section in ("summary", "findings")
                        else "hypothesis",
                        "content": f"Fixture {section.replace('_', ' ')} <b>inert text</b>",
                    }
                ]
                for section in SECTIONS
            },
        }
    )


def make_app() -> FastAPI:
    resolved = settings()
    application = create_app(resolved)

    @application.middleware("http")
    async def fixture_session_metadata(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        # Test-only metadata adapter for the shared browser transport's CSRF preflight.
        # Report authorization still uses the fixture principal override below.
        if request.url.path == "/api/v1/auth/session":
            owner = OWNERS.get(request.cookies.get("editor_owner", ""))
            if owner is None:
                return JSONResponse({"error": {"code": "unauthenticated"}}, status_code=401)
            return JSONResponse(
                {
                    "data": {
                        "principal_id": str(owner),
                        "username": "browser-fixture",
                        "expires_at": "2099-01-01T00:00:00Z",
                        "csrf_token": "c" * 43,
                    }
                },
                headers={"Cache-Control": "no-store"},
            )
        return await call_next(request)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine = create_async_engine(target_url())
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        tasks: set[asyncio.Task[bool]] = set()
        try:
            async with engine.begin() as connection:
                # Fail-closed validated test database only. Schema comes from Alembic.
                names = ", ".join(f'"{table.name}"' for table in Base.metadata.sorted_tables)
                await connection.execute(text(f"TRUNCATE TABLE {names} CASCADE"))
            async with sessions.begin() as session:
                session.add_all(
                    Principal(id=owner_id, identity_namespace="browser-test", subject=name)
                    for name, owner_id in OWNERS.items()
                )
            storage = StorageCoordinator(FakeObjectStorage())
            keys = TrustedKeyBuilder(environment="test", bucket="browser-test")
            app.state.report_services = ReportServices(sessions, "browser-signing-key" * 3)
            app.state.source_services = SourceServices(sessions, storage, keys, resolved)
            app.state.asset_services = AssetServices(
                sessions=sessions,
                coordinator=storage,
                keys=keys,
                source_csv_max_bytes=resolved.source_csv_max_bytes,
                generated_pdf_max_bytes=resolved.generated_pdf_max_bytes,
            )
            app.state.import_review_services = ImportReviewServices(sessions, resolved)
            app.state.import_confirmation_services = ImportConfirmationServices(sessions, resolved)
            app.state.dataset_read_services = DatasetReadServices(sessions)

            async def analysis_delivery(
                owner: UUID, report_id: UUID, job: UUID, ordinal: int
            ) -> bool:
                async with sessions() as session:
                    name = await session.scalar(select(Report.name).where(Report.id == report_id))
                # Test-only deterministic queued work for the removal blocker scenario.
                if name and name.startswith("[hold-analysis]"):
                    return False
                conversation_runner = DeterministicConversationRunner()
                if name and name.startswith("[fail-first-conversation]") and ordinal == 1:
                    conversation_runner.fail_narrative_once = True
                return await execute_analysis(
                    sessions,
                    owner,
                    report_id,
                    job,
                    ordinal,
                    runner,
                    conversation_runner=conversation_runner,
                )

            def publish(owner: UUID, report_id: UUID, job: UUID, ordinal: int) -> None:
                task = asyncio.create_task(analysis_delivery(owner, report_id, job, ordinal))
                tasks.add(task)
                task.add_done_callback(tasks.discard)

            app.state.analysis_job_services = AnalysisJobServices(
                sessions, "browser-signing-key" * 3, publisher=publish
            )
            app.state.conversation_services = ConversationServices(
                sessions, "browser-signing-key" * 3, publisher=publish
            )
            app.state.version_services = VersionServices(sessions, "browser-signing-key" * 3)
            renderer = PdfRenderer(resolved)

            def publish_pdf(owner: UUID, report_id: UUID, export: UUID, ordinal: int) -> None:
                async def render(saved: SavedVersion) -> bytes:
                    # Test-only deterministic first-attempt failure; never a production control.
                    if ordinal == 1 and saved.validated_snapshot().report_name.startswith(
                        "[fail-first-pdf]"
                    ):
                        raise PdfRenderFailure("render_failed")
                    return await renderer.render(saved)

                task = asyncio.create_task(
                    execute_pdf(
                        sessions,
                        app.state.asset_services,
                        owner,
                        report_id,
                        export,
                        ordinal,
                        render,
                        resolved.generated_pdf_max_bytes,
                    )
                )
                tasks.add(task)
                task.add_done_callback(tasks.discard)

            app.state.pdf_export_services = PdfExportServices(
                sessions, "browser-signing-key" * 3, publisher=publish_pdf
            )
            yield
        finally:
            if tasks:
                await asyncio.gather(*tasks)
            await engine.dispose()

    async def principal(request: Request) -> AuthenticatedPrincipal:
        owner = OWNERS.get(request.cookies.get("editor_owner", ""))
        if owner is None:
            raise APIError(401, "unauthenticated", "Authentication is required.")
        return AuthenticatedPrincipal(owner)

    application.router.lifespan_context = lifespan
    application.dependency_overrides[get_authenticated_principal] = principal
    return application


async def counts(report_id: UUID) -> dict[str, int]:
    engine = create_async_engine(target_url())
    try:
        async with engine.connect() as connection:
            result = {}
            for name, model in (
                ("versions", ReportVersion),
                ("exports", PdfExport),
                ("sources", ReportSource),
                ("analysis_results", AnalysisResult),
                ("conversation_turns", ConversationTurn),
                ("conversation_messages", ConversationMessage),
                ("conversation_results", ConversationResult),
                ("drafts", ReportDraft),
                ("attempts", PdfExportAttempt),
            ):
                result[name] = int(
                    await connection.scalar(
                        select(func.count()).select_from(model).where(model.report_id == report_id)
                    )
                    or 0
                )
            return result
    finally:
        await engine.dispose()


async def retained(report_id: UUID) -> dict[str, str]:
    """Hash retained child rows without exposing source contents in test output."""
    engine = create_async_engine(target_url())
    try:
        async with engine.connect() as connection:
            result = {}
            for table in Base.metadata.sorted_tables:
                if "report_id" not in table.c:
                    continue
                rows = (
                    (await connection.execute(select(table).where(table.c.report_id == report_id)))
                    .mappings()
                    .all()
                )
                serialized = sorted(
                    json.dumps(dict(row), sort_keys=True, default=str) for row in rows
                )
                result[table.name] = sha256(json.dumps(serialized).encode()).hexdigest()
            return result
    finally:
        await engine.dispose()


async def seed_legacy_text() -> dict[str, str]:
    """CLI-only fixture, never an application route; safe target checked before connecting."""
    engine = create_async_engine(target_url())
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    owner_id = OWNERS["owner"]
    try:
        async with sessions() as session, session.begin():
            report, draft = await create_report(
                session,
                owner_id=owner_id,
                name="Legacy text fixture",
                period_start=date(2026, 1, 1),
                period_end=date(2026, 1, 31),
                objectives=["Review saved claims"],
            )
            content = "Unvalidated legacy browser fixture"
            source = ReportSource(
                owner_id=owner_id,
                report_id=report.id,
                source_type="text",
                checksum_sha256=sha256(content.encode()).digest(),
                byte_size=len(content),
                media_type="text/plain",
                encoding="utf-8",
                inline_text=content,
            )
            await attach_source(session, owner_id=owner_id, report_id=report.id, source=source)
            await confirm_source_review(
                session,
                owner_id=owner_id,
                report_id=report.id,
                source_id=source.id,
                source_checksum=source.checksum_sha256,
                confirmed_by=owner_id,
            )
        modern, _ = await VersionServices(sessions, "browser-signing-key" * 3).create(
            owner_id,
            report.id,
            draft.id,
            draft.revision,
            "seed-modern",
        )
        snapshot = modern.data.snapshot.model_dump(
            mode="json",
            exclude={
                "dataset_id",
                "metric_result_set_id",
                "analysis_result_id",
                "charts",
            },
        )
        snapshot["schema_version"] = 1
        legacy = ReportVersionSnapshot.model_validate(snapshot)
        async with sessions() as session, session.begin():
            version = await create_report_version(
                session,
                owner_id=owner_id,
                report_id=report.id,
                draft_id=draft.id,
                expected_revision=draft.revision,
                snapshot=legacy,
                snapshot_identity=report_snapshot_identity(legacy),
                template_version="report-v1",
            )
        return {
            "report_id": str(report.id),
            "legacy_id": str(version.id),
            "modern_id": str(modern.data.id),
        }
    finally:
        await engine.dispose()


def main() -> None:
    target_url()  # Before migrations, connection or cleanup.
    if len(sys.argv) == 2 and sys.argv[1] == "--seed-legacy-text":
        print(json.dumps(asyncio.run(seed_legacy_text())))
        return
    if len(sys.argv) == 3 and sys.argv[1] == "--retained":
        print(json.dumps(asyncio.run(retained(UUID(sys.argv[2])))))
        return
    if len(sys.argv) == 3 and sys.argv[1] == "--counts":
        print(json.dumps(asyncio.run(counts(UUID(sys.argv[2])))))
        return
    command.upgrade(Config("alembic.ini"), "head")
    import uvicorn

    uvicorn.run(make_app(), host="127.0.0.1", port=8025, log_level="warning", access_log=False)


if __name__ == "__main__":
    main()
