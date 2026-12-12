from __future__ import annotations

import asyncio
import os
from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from alembic import command
from app.db.testing import validate_test_database
from tests.integration.db.test_analysis_jobs import seed_analysis_job
from tests.integration.db.test_migrations import alembic_config

pytestmark = pytest.mark.postgres


@pytest.mark.asyncio
async def test_legacy_upgrade_unused_downgrade_reupgrade_and_used_refusal(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    target = validate_test_database(
        app_env=os.environ.get("APP_ENV"),
        test_database_url=os.environ.get("TEST_DATABASE_URL"),
        database_url=os.environ.get("DATABASE_URL"),
    )
    schema = "conversation_migration_" + uuid4().hex
    admin = create_async_engine(target.url)
    async with admin.begin() as connection:
        await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    monkeypatch.setenv("PGOPTIONS", f"-csearch_path={schema}")
    monkeypatch.setenv("MIGRATION_DATABASE_URL", target.url)
    engine = create_async_engine(target.url, connect_args={"options": f"-csearch_path={schema}"})
    try:
        await asyncio.to_thread(command.upgrade, alembic_config(), "d23e4f5a6b70")
        # Old schema has no execution kind. Seed a historical job using the old column contract.
        await asyncio.to_thread(command.upgrade, alembic_config(), "head")
        async with AsyncSession(engine, expire_on_commit=False) as session:
            report, _, _, _, job = await seed_analysis_job(session, subject=str(uuid4()))
            report_id, owner_id, job_id = report.id, report.owner_id, job.id
            await session.commit()
        await asyncio.to_thread(command.downgrade, alembic_config(), "d23e4f5a6b70")
        async with engine.connect() as connection:
            row = (
                await connection.execute(
                    text("SELECT id, state, attempt_count FROM analysis_jobs WHERE id = :id"),
                    {"id": job_id},
                )
            ).one()
            assert row.state == "queued" and row.attempt_count == 1
        await asyncio.to_thread(command.upgrade, alembic_config(), "head")
        async with engine.begin() as connection:
            row = (
                await connection.execute(
                    text(
                        "SELECT execution_kind, conversation_step_id "
                        "FROM analysis_jobs WHERE id = :id"
                    ),
                    {"id": job_id},
                )
            ).one()
            assert row.execution_kind == "report_analysis" and row.conversation_step_id is None
            await connection.execute(
                text(
                    "INSERT INTO report_conversations "
                    "(report_id, owner_id, revision, next_message_ordinal) "
                    "VALUES (:report, :owner, 1, 1)"
                ),
                {"report": report_id, "owner": owner_id},
            )
        with pytest.raises(RuntimeError, match="conversation downgrade refused"):
            await asyncio.to_thread(command.downgrade, alembic_config(), "d23e4f5a6b70")
        async with engine.connect() as connection:
            assert (
                await connection.scalar(text("SELECT version_num FROM alembic_version"))
                == "e31a1b2c3d40"
            )
            assert await connection.scalar(text("SELECT count(*) FROM report_conversations")) == 1
        await asyncio.to_thread(command.upgrade, alembic_config(), "head")
    finally:
        await engine.dispose()
        async with admin.begin() as connection:
            await connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        await admin.dispose()
