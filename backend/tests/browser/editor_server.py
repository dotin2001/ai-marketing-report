"""Real API/domain browser harness on an explicitly isolated PostgreSQL database.

Only this test process overrides authentication, storage and provider delivery.
Run via Playwright configuration. No fixture routes are added to the application.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import UUID

from alembic.config import Config
from fastapi import FastAPI, Request
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from alembic import command
from app.ai.context import PreparedContext
from app.ai.output import SECTIONS, RunnerOutput
from app.api.dependencies import AuthenticatedPrincipal, get_authenticated_principal
from app.api.errors import APIError
from app.core.config import Settings
from app.db import Base
from app.db.models import AnalysisResult, PdfExport, Principal, ReportSource, ReportVersion
from app.db.testing import validate_test_database
from app.domain.analysis_jobs import AnalysisJobServices
from app.domain.assets import AssetServices
from app.domain.dataset_reads import DatasetReadServices
from app.domain.import_confirmation import ImportConfirmationServices
from app.domain.import_review import ImportReviewServices
from app.domain.reports import ReportServices
from app.domain.sources import SourceServices
from app.jobs.analysis_worker import execute_analysis
from app.main import create_app
from app.storage.coordinator import StorageCoordinator
from app.storage.fake import FakeObjectStorage
from app.storage.keys import TrustedKeyBuilder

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

            def publish(owner: UUID, report_id: UUID, job: UUID, ordinal: int) -> None:
                task = asyncio.create_task(
                    execute_analysis(sessions, owner, report_id, job, ordinal, runner)
                )
                tasks.add(task)
                task.add_done_callback(tasks.discard)

            app.state.analysis_job_services = AnalysisJobServices(
                sessions, "browser-signing-key" * 3, publisher=publish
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


def main() -> None:
    target_url()  # Before migrations, connection or cleanup.
    if len(sys.argv) == 3 and sys.argv[1] == "--counts":
        print(json.dumps(asyncio.run(counts(UUID(sys.argv[2])))))
        return
    command.upgrade(Config("alembic.ini"), "head")
    import uvicorn

    uvicorn.run(make_app(), host="127.0.0.1", port=8025, log_level="warning", access_log=False)


if __name__ == "__main__":
    main()
