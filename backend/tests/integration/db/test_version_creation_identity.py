from __future__ import annotations

import asyncio
import json
from hashlib import sha256
from typing import Any
from uuid import uuid4

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.api.report_schemas import UpdateDraftRequest
from app.db import repositories
from app.db.models import IdempotencyRecord, PdfExport, Report, ReportVersion
from app.db.repositories import ConcurrencyConflict, IdempotencyConflict
from app.domain import versions
from app.domain.reports import ReportNotFound
from app.domain.version_service import VersionServices
from app.domain.versions import InvalidVersionCreationReceipt
from tests.integration.db.test_version_public_service import confirmed_text_report, service_for

pytestmark = [pytest.mark.postgres, pytest.mark.asyncio]


async def test_captured_draft_rejects_same_revision_replacement_and_acknowledges_reuse(
    db_session: AsyncSession,
) -> None:
    owner, report, original = await confirmed_text_report(db_session)
    service = service_for(db_session)
    first, _ = await service.create(owner.id, report.id, original.id, 1, "first")
    assert first.creation.outcome == "created"
    old_bytes = first.data.snapshot.model_dump_json()
    restored, _ = await service.restore(
        owner.id, report.id, first.data.id, original.id, 1, "restore"
    )
    reused, replay = await service.create(owner.id, report.id, restored.id, 1, "reuse")
    assert not replay and reused.creation.outcome == "reused"
    assert reused.creation.draft_id == restored.id != reused.data.source_draft_id
    assert reused.data.id == first.data.id
    replacement, _ = await service.restore(
        owner.id, report.id, first.data.id, restored.id, 1, "replace"
    )
    assert replacement.revision == restored.revision
    with pytest.raises(ConcurrencyConflict):
        await service.create(owner.id, report.id, restored.id, 1, "stale-identity")
    with pytest.raises(ConcurrencyConflict):
        await service.create(owner.id, report.id, uuid4(), 1, "foreign-identity")
    with pytest.raises(ConcurrencyConflict):
        await service.create(owner.id, report.id, replacement.id, 2, "stale-revision")
    for key, captured, receipt in (("first", original, first), ("reuse", restored, reused)):
        again, replay = await service.create(owner.id, report.id, captured.id, 1, key)
        assert replay and again.creation == receipt.creation
        assert again.data.snapshot.model_dump_json() == old_bytes
    with pytest.raises(IdempotencyConflict):
        await service.create(owner.id, report.id, replacement.id, 1, "reuse")
    await service.reports.update_draft(
        owner.id,
        report.id,
        UpdateDraftRequest(
            expected_revision=1,
            objectives=["Different objective"],
        ),
    )
    new, _ = await service.create(owner.id, report.id, replacement.id, 2, "new-content")
    assert new.data.version_number == 2
    replayed, is_replay = await service.create(owner.id, report.id, restored.id, 1, "reuse")
    assert is_replay and replayed.creation == reused.creation
    assert (
        await service.detail(owner.id, report.id, first.data.id)
    ).snapshot.model_dump_json() == old_bytes
    assert await db_session.scalar(select(func.count()).select_from(PdfExport)) == 0
    assert await db_session.scalar(select(func.count()).select_from(ReportVersion)) == 2
    assert (
        await db_session.scalar(
            select(IdempotencyRecord.id).where(
                IdempotencyRecord.key_digest == sha256(b"stale-identity").digest(),
            )
        )
        is None
    )


async def test_legacy_key_collision_and_ownership(db_session: AsyncSession) -> None:
    owner, report, draft = await confirmed_text_report(db_session)
    other, _, foreign = await confirmed_text_report(db_session)
    service = service_for(db_session)
    first, _ = await service.create(owner.id, report.id, draft.id, 1, "first")
    record = IdempotencyRecord(
        principal_id=owner.id,
        operation="create-version-v2",
        scope_kind="report",
        scope_id=report.id,
        key_digest=sha256(b"legacy").digest(),
        command_fingerprint=sha256(b"old-command").digest(),
        result_type="report_version",
        result_id=first.data.id,
        success_status=201,
    )
    db_session.add(record)
    await db_session.flush()
    with pytest.raises(IdempotencyConflict):
        await service.create(owner.id, report.id, draft.id, 1, "legacy")
    for target in (report.id, uuid4()):
        with pytest.raises(ReportNotFound):
            await service.create(other.id, target, draft.id, 1, "legacy")
    with pytest.raises(ConcurrencyConflict):
        await service.create(owner.id, report.id, foreign.id, 1, "foreign")
    reused, _ = await service.create(owner.id, report.id, draft.id, 1, "fresh-key")
    assert reused.creation.outcome == "reused" and reused.data.id == first.data.id
    assert record.result_snapshot is None


async def test_restore_between_preflight_and_create_never_saves_replacement_content(
    db_session: AsyncSession,
) -> None:
    owner, report, draft = await confirmed_text_report(db_session)
    service = service_for(db_session)
    first, _ = await service.create(owner.id, report.id, draft.id, 1, "a")
    edited = await service.reports.update_draft(
        owner.id,
        report.id,
        UpdateDraftRequest(expected_revision=1, objectives=["Different saved objective"]),
    )
    second, _ = await service.create(owner.id, report.id, draft.id, edited.revision, "b")
    captured, _ = await service.restore(
        owner.id,
        report.id,
        second.data.id,
        draft.id,
        edited.revision,
        "restore-b",
    )
    replacement, _ = await service.restore(
        owner.id,
        report.id,
        first.data.id,
        captured.id,
        captured.revision,
        "restore-a",
    )
    assert captured.revision == replacement.revision
    assert captured.objectives != replacement.objectives
    with pytest.raises(ConcurrencyConflict):
        await service.create(owner.id, report.id, captured.id, captured.revision, "captured-b")
    rows, _ = await service.list(owner.id, report.id, 25, None)
    assert [row.id for row in rows] == [second.data.id, first.data.id]
    assert (await service.reports.detail(owner.id, report.id)).active_draft.id == replacement.id


@pytest.mark.parametrize(
    "corruption",
    [
        "missing",
        "json",
        "schema",
        "report",
        "draft",
        "revision",
        "version",
        "snapshot",
        "outcome",
        "extra",
        "status",
    ],
)
async def test_invalid_receipt_fails_without_mutation(
    db_session: AsyncSession, corruption: str
) -> None:
    owner, report, draft = await confirmed_text_report(db_session)
    service = service_for(db_session)
    first, _ = await service.create(owner.id, report.id, draft.id, 1, "receipt")
    record = await db_session.scalar(
        select(IdempotencyRecord).where(
            IdempotencyRecord.principal_id == owner.id,
            IdempotencyRecord.operation == "create-version-v3",
        )
    )
    assert record is not None and record.result_snapshot is not None
    stored = json.loads(record.result_snapshot)
    if corruption in {"report", "draft", "version"}:
        stored["creation"][f"{corruption}_id"] = str(uuid4())
    elif corruption == "revision":
        stored["creation"]["draft_revision"] = 2
    elif corruption == "snapshot":
        stored["creation"]["snapshot_identity"] = "f" * 64
    elif corruption == "schema":
        stored["schema_version"] = True
    elif corruption == "outcome":
        stored["creation"]["outcome"] = "invented"
    elif corruption == "extra":
        stored["creation"]["provider_payload"] = "private"
    elif corruption == "status":
        record.success_status = 202
    record.result_snapshot = (
        None
        if corruption == "missing"
        else "private invalid JSON"
        if corruption == "json"
        else json.dumps(stored)
    )
    await db_session.flush()
    with pytest.raises(InvalidVersionCreationReceipt):
        await service.create(owner.id, report.id, draft.id, 1, "receipt")
    rows, _ = await service.list(owner.id, report.id, 25, None)
    assert [row.id for row in rows] == [first.data.id]


async def test_receipt_failure_rolls_back_version_and_sequence(
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner, report, draft = await confirmed_text_report(db_session)
    service = service_for(db_session)
    original = repositories.finalize_idempotency
    receipt_count = await db_session.scalar(select(func.count()).select_from(IdempotencyRecord))

    async def fail(*args: object, **kwargs: object) -> None:
        raise RuntimeError("injected persistence failure")

    with monkeypatch.context() as patch:
        patch.setattr(repositories, "finalize_idempotency", fail)
        with pytest.raises(RuntimeError, match="injected"):
            await service.create(owner.id, report.id, draft.id, 1, "rollback")
    assert repositories.finalize_idempotency is original
    assert await db_session.scalar(select(func.count()).select_from(ReportVersion)) == 0
    assert (
        await db_session.scalar(select(func.count()).select_from(IdempotencyRecord))
        == receipt_count
    )
    result, _ = await service.create(owner.id, report.id, draft.id, 1, "rollback")
    assert result.data.version_number == 1 and result.creation.outcome == "created"


async def test_concurrent_commands_reuse_one_snapshot(concurrent_engine: AsyncEngine) -> None:
    sessions = async_sessionmaker(concurrent_engine, expire_on_commit=False)
    async with sessions() as session, session.begin():
        owner, report, draft = await confirmed_text_report(session)
    service = VersionServices(sessions, "x" * 32)
    results = await asyncio.gather(
        *(
            service.create(owner.id, report.id, draft.id, 1, key)
            for key in ("same", "same", "other")
        )
    )
    assert len({result.data.id for result, _ in results}) == 1
    assert sum(replay for _, replay in results) == 1
    assert sorted(result.creation.outcome for result, replay in results if not replay) == [
        "created",
        "reused",
    ]
    assert results[0][0].creation == results[1][0].creation


@pytest.mark.parametrize("competitor", ["save", "restore"])
async def test_version_holds_report_lock_against_competing_mutations(
    concurrent_engine: AsyncEngine,
    monkeypatch: pytest.MonkeyPatch,
    competitor: str,
) -> None:
    sessions = async_sessionmaker(concurrent_engine, expire_on_commit=False)
    async with sessions() as session, session.begin():
        owner, report, draft = await confirmed_text_report(session)
    service = VersionServices(sessions, "x" * 32)
    seed, _ = await service.create(owner.id, report.id, draft.id, 1, "seed")
    locked, release = asyncio.Event(), asyncio.Event()
    original_rows = versions._rows

    async def held_rows(*args: object, **kwargs: object) -> list[object]:
        locked.set()
        await release.wait()
        return await original_rows(*args, **kwargs)  # type: ignore[arg-type]

    monkeypatch.setattr(versions, "_rows", held_rows)
    task = asyncio.create_task(service.create(owner.id, report.id, draft.id, 1, "held"))
    await asyncio.wait_for(locked.wait(), 5)
    competing: asyncio.Task[Any]
    if competitor == "save":
        competing = asyncio.create_task(
            service.reports.update_draft(
                owner.id,
                report.id,
                UpdateDraftRequest(expected_revision=1, objectives=["New objective"]),
            )
        )
    else:
        competing = asyncio.create_task(
            service.restore(owner.id, report.id, seed.data.id, draft.id, 1, "competing")
        )
    try:
        await wait_for_database_lock(sessions)
        assert not competing.done()
    finally:
        release.set()
        result, _ = await asyncio.wait_for(task, 5)
        await asyncio.wait_for(competing, 5)
    assert result.data.id == seed.data.id
    assert result.creation.draft_id == draft.id
    with pytest.raises(ConcurrencyConflict):
        await service.create(owner.id, report.id, draft.id, 1, "after-competitor")


async def wait_for_database_lock(sessions: async_sessionmaker[AsyncSession]) -> None:
    async with sessions() as observer:
        async with asyncio.timeout(5):
            # PostgreSQL provides the wait signal; an asyncio Event cannot observe it.
            while True:
                # Each poll must observe current activity, not the transaction's cached snapshot.
                await observer.execute(text("SELECT pg_stat_clear_snapshot()"))
                if await observer.scalar(
                    text(
                        "SELECT EXISTS (SELECT 1 FROM pg_stat_activity "
                        "WHERE datname = current_database() AND wait_event_type = 'Lock')"
                    )
                ):
                    return
                await asyncio.sleep(0.01)


@pytest.mark.parametrize("competitor", ["save", "restore"])
async def test_committed_competitor_rejects_waiting_captured_version(
    concurrent_engine: AsyncEngine,
    competitor: str,
) -> None:
    sessions = async_sessionmaker(concurrent_engine, expire_on_commit=False)
    async with sessions() as session, session.begin():
        owner, report, draft = await confirmed_text_report(session)
    service = VersionServices(sessions, "x" * 32)
    seed, _ = await service.create(owner.id, report.id, draft.id, 1, "seed")
    async with sessions() as winning, winning.begin():
        await winning.scalar(select(Report).where(Report.id == report.id).with_for_update())
        if competitor == "save":
            await repositories.save_draft_objectives(
                winning,
                owner_id=owner.id,
                report_id=report.id,
                draft_id=draft.id,
                expected_revision=1,
                objectives=["Winning edit"],
            )
        else:
            await repositories.restore_version_to_draft(
                winning,
                owner_id=owner.id,
                report_id=report.id,
                version_id=seed.data.id,
                expected_draft_id=draft.id,
                expected_revision=1,
            )
        task = asyncio.create_task(service.create(owner.id, report.id, draft.id, 1, "waiting"))
        await wait_for_database_lock(sessions)
        assert not task.done()
    with pytest.raises(ConcurrencyConflict):
        await asyncio.wait_for(task, 5)
    rows, _ = await service.list(owner.id, report.id, 25, None)
    assert [row.id for row in rows] == [seed.data.id]
