"""Real auth routes/principal dependency, disposable PostgreSQL, fake session adapter."""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date
from time import time
from uuid import UUID

from alembic.config import Config
from fastapi import FastAPI
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker

from alembic import command
from app.core.config import Settings
from app.db import Base
from app.db.models import Principal, Report
from app.domain.assets import AssetServices
from app.domain.authentication import AuthenticationService, PrincipalRepository
from app.domain.conversations import ConversationServices
from app.domain.sources import SourceServices
from app.jobs.analysis_worker import execute_analysis
from app.main import create_app
from app.storage.coordinator import StorageCoordinator
from app.storage.fake import FakeObjectStorage
from app.storage.keys import TrustedKeyBuilder
from tests.browser.editor_server import settings, target_url
from tests.conversation_support import DeterministicConversationRunner
from tests.unit.auth.support import MemoryStore, configured

FOREIGN_REPORT = UUID("31000000-0000-4000-8000-000000000002")


def make_app() -> FastAPI:
    target_url()  # Fail closed before constructing the application or opening a connection.
    base = settings()
    values = {
        str(field.validation_alias): getattr(base, name)
        for name, field in Settings.model_fields.items()
    }
    # SecretStr fields retain their wrappers, which Settings accepts without printing.
    values["AUTH_ALLOWED_ORIGIN"] = "http://127.0.0.1:3031"
    resolved = configured(values)
    resolved = resolved.model_copy(update={"auth_allowed_origin": "http://127.0.0.1:3031"})
    app = create_app(resolved)
    original_lifespan = app.router.lifespan_context

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        async with original_lifespan(application):
            engine = application.state.resource_clients.postgresql
            async with engine.begin() as conn:
                names = ", ".join(f'"{table.name}"' for table in Base.metadata.sorted_tables)
                await conn.execute(text(f"TRUNCATE TABLE {names} CASCADE"))
            sessions = async_sessionmaker(engine, expire_on_commit=False)
            tasks: set[asyncio.Task[bool]] = set()

            def publish(owner: UUID, report_id: UUID, job_id: UUID, ordinal: int) -> None:
                task = asyncio.create_task(
                    execute_analysis(
                        sessions,
                        owner,
                        report_id,
                        job_id,
                        ordinal,
                        conversation_runner=DeterministicConversationRunner(),
                    )
                )
                tasks.add(task)
                task.add_done_callback(tasks.discard)

            application.state.conversation_services = ConversationServices(
                sessions, "auth-conversation-test-key", publisher=publish
            )
            storage = StorageCoordinator(FakeObjectStorage())
            keys = TrustedKeyBuilder(environment="test", bucket=resolved.s3_bucket)
            application.state.source_services = SourceServices(sessions, storage, keys, resolved)
            application.state.asset_services = AssetServices(
                sessions=sessions,
                coordinator=storage,
                keys=keys,
                source_csv_max_bytes=resolved.source_csv_max_bytes,
                generated_pdf_max_bytes=resolved.generated_pdf_max_bytes,
            )
            principals = PrincipalRepository(sessions)
            store = MemoryStore()
            store.now = time()
            application.state.authentication = AuthenticationService(
                resolved, store, principals.ensure, principals.exists, lambda: store.now
            )
            async with sessions.begin() as session:
                owner = Principal(identity_namespace="foreign-auth-test", subject="foreign")
                session.add(owner)
                await session.flush()
                session.add(
                    Report(
                        id=FOREIGN_REPORT,
                        owner_id=owner.id,
                        name="Foreign report",
                        period_start=date(2026, 1, 1),
                        period_end=date(2026, 1, 31),
                    )
                )
            yield
            if tasks:
                await asyncio.gather(*tasks)

    app.router.lifespan_context = lifespan
    return app


if __name__ == "__main__":
    import uvicorn

    target_url()
    command.upgrade(Config("alembic.ini"), "head")
    uvicorn.run(make_app(), host="127.0.0.1", port=8031, log_level="warning")
