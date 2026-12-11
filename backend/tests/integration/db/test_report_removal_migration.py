from __future__ import annotations

import asyncio
import os
from collections.abc import Sequence
from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from alembic import command
from app.db.testing import validate_test_database
from tests.integration.db.test_migrations import alembic_config

pytestmark = pytest.mark.postgres


@pytest.mark.asyncio
async def test_removal_migration_preserves_rows_and_guards_used_downgrade(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    target = validate_test_database(
        app_env=os.environ.get("APP_ENV"),
        test_database_url=os.environ.get("TEST_DATABASE_URL"),
        database_url=os.environ.get("DATABASE_URL"),
    )
    schema = "removal_migration_" + uuid4().hex
    admin = create_async_engine(target.url)
    engine = create_async_engine(target.url, connect_args={"options": f"-csearch_path={schema}"})
    async with admin.begin() as connection:
        await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    monkeypatch.setenv("PGOPTIONS", f"-csearch_path={schema}")
    monkeypatch.setenv("MIGRATION_DATABASE_URL", target.url)
    config = alembic_config()
    try:
        await asyncio.to_thread(command.upgrade, config, "head")
        await asyncio.to_thread(command.downgrade, config, "c17d4a0f8b21")
        # Insert a pre-feature report without consulting the new ORM column.
        owner, report = uuid4(), uuid4()
        async with engine.begin() as connection:
            await connection.execute(
                text(
                    "INSERT INTO principals (id, identity_namespace, subject) "
                    "VALUES (:id, 'migration', 'owner')"
                ),
                {"id": owner},
            )
            await connection.execute(
                text(
                    "INSERT INTO reports (id, owner_id, name, period_start, period_end, "
                    "period_revision) VALUES (:id, :owner, 'Retained', '2026-01-01', "
                    "'2026-01-31', 1)"
                ),
                {"id": report, "owner": owner},
            )
        await asyncio.to_thread(command.upgrade, config, "head")
        async with engine.connect() as connection:
            row = (
                await connection.execute(
                    text("SELECT name, removed_at FROM reports WHERE id = :id"), {"id": report}
                )
            ).one()
            assert row == ("Retained", None)
            constraints: Sequence[object] = (
                (
                    await connection.execute(
                        text(
                            "SELECT conname FROM pg_constraint WHERE connamespace = "
                            "(SELECT oid FROM pg_namespace WHERE nspname = current_schema())"
                        )
                    )
                )
                .scalars()
                .all()
            )
            triggers: Sequence[object] = (
                (
                    await connection.execute(
                        text(
                            "SELECT trigger_name FROM information_schema.triggers "
                            "WHERE trigger_schema = current_schema()"
                        )
                    )
                )
                .scalars()
                .all()
            )
        # Unused downgrade remains safe even with active reports present.
        await asyncio.to_thread(command.downgrade, config, "c17d4a0f8b21")
        await asyncio.to_thread(command.upgrade, config, "head")
        async with engine.begin() as connection:
            await connection.execute(
                text("UPDATE reports SET removed_at = CURRENT_TIMESTAMP WHERE id = :id"),
                {"id": report},
            )
        with pytest.raises(RuntimeError, match="cannot safely re-expose removed reports"):
            await asyncio.to_thread(command.downgrade, config, "c17d4a0f8b21")
        async with engine.connect() as connection:
            assert await connection.scalar(text("SELECT removed_at FROM reports")) is not None
            assert await connection.scalar(text("SELECT version_num FROM alembic_version")) == (
                "d23e4f5a6b70"
            )
            assert (
                await connection.execute(
                    text(
                        "SELECT conname FROM pg_constraint WHERE connamespace = "
                        "(SELECT oid FROM pg_namespace WHERE nspname = current_schema())"
                    )
                )
            ).scalars().all() == constraints
            assert (
                await connection.execute(
                    text(
                        "SELECT trigger_name FROM information_schema.triggers "
                        "WHERE trigger_schema = current_schema()"
                    )
                )
            ).scalars().all() == triggers
    finally:
        await engine.dispose()
        async with admin.begin() as connection:
            await connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        await admin.dispose()
