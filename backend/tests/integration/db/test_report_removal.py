from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import cast
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db.repositories import get_report, get_report_for_removal
from app.domain.reports import ReportNotFound, ReportServices
from tests.integration.db.conftest import seed_report
from tests.integration.db.test_report_management_service import request

pytestmark = pytest.mark.postgres


@pytest.mark.asyncio
async def test_active_lookup_and_removal_only_owner_lock(db_session: AsyncSession) -> None:
    principal, report, _ = await seed_report(db_session)
    assert await get_report(db_session, owner_id=principal.id, report_id=report.id) is report
    assert await get_report(db_session, owner_id=uuid4(), report_id=report.id) is None
    assert await get_report(db_session, owner_id=principal.id, report_id=uuid4()) is None
    report.removed_at = datetime.now(UTC)
    await db_session.flush()
    assert await get_report(db_session, owner_id=principal.id, report_id=report.id) is None
    assert (
        await get_report_for_removal(db_session, owner_id=principal.id, report_id=report.id)
        is report
    )
    assert await get_report_for_removal(db_session, owner_id=uuid4(), report_id=report.id) is None
    assert (
        await get_report_for_removal(db_session, owner_id=principal.id, report_id=uuid4()) is None
    )


@pytest.mark.asyncio
async def test_removed_reports_filtered_across_keyset_pages(db_session: AsyncSession) -> None:
    principal, _, _ = await seed_report(db_session)
    assert db_session.bind is not None
    services = ReportServices(
        async_sessionmaker(
            db_session.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
        ),
        "x" * 32,
    )
    await services.create(principal.id, request("second"), "second")
    await services.create(principal.id, request("third"), "third")
    ordered, _ = await services.list(principal.id, 100, None)
    newest, middle, oldest = [item.id for item in ordered]
    page, cursor = await services.list(principal.id, 1, None)
    assert [item.id for item in page] == [newest]
    removed = await get_report_for_removal(db_session, owner_id=principal.id, report_id=middle)
    assert removed is not None
    removed.removed_at = datetime.now(UTC)
    await db_session.flush()
    page, final = await services.list(principal.id, 1, cursor.next_cursor)
    assert [item.id for item in page] == [oldest]
    assert not final.has_more and final.next_cursor is None
    page, _ = await services.list(principal.id, 100, None)
    assert {item.id for item in page} == {newest, oldest}
    with pytest.raises(ReportNotFound):
        await services.detail(principal.id, middle)


@pytest.mark.asyncio
async def test_remove_preserves_contents_replays_and_denies_create_replay(
    db_session: AsyncSession,
) -> None:
    from sqlalchemy import select

    from app.db.models import DraftObjective, Report, ReportDraft

    principal, report, draft = await seed_report(db_session)
    assert db_session.bind is not None
    services = ReportServices(
        async_sessionmaker(
            db_session.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
        ),
        "x" * 32,
    )
    created, _ = await services.create(principal.id, request(), "original-create")
    before = (
        await db_session.execute(
            select(DraftObjective.content).where(DraftObjective.draft_id == draft.id)
        )
    ).all()
    ack, replay = await services.remove(principal.id, report.id, "remove")
    assert ack.report_id == report.id and ack.removed is True and replay is False
    await db_session.refresh(report)
    removed_at = report.removed_at
    assert removed_at is not None and removed_at.astimezone(UTC).utcoffset() == timedelta(0)
    assert (await services.remove(principal.id, report.id, "remove")) == (ack, True)
    assert (await services.remove(principal.id, report.id, "new-key")) == (ack, False)
    await db_session.refresh(report)
    assert report.removed_at == removed_at
    assert await db_session.get(Report, report.id) is not None
    assert await db_session.get(ReportDraft, draft.id) is not None
    assert (
        await db_session.execute(
            select(DraftObjective.content).where(DraftObjective.draft_id == draft.id)
        )
    ).all() == before
    for owner, target in [(uuid4(), report.id), (principal.id, uuid4())]:
        with pytest.raises(ReportNotFound):
            await services.remove(owner, target, "remove")
    await services.remove(principal.id, created.id, "remove-created")
    with pytest.raises(ReportNotFound):
        await services.create(principal.id, request(), "original-create")


@pytest.mark.asyncio
@pytest.mark.parametrize("state", ["queued", "running"])
async def test_analysis_work_blocks_removal_without_receipt_and_terminal_allows_retry(
    db_session: AsyncSession,
    state: str,
) -> None:
    from sqlalchemy import func, select

    from app.db.models import IdempotencyRecord
    from app.db.repositories import claim_analysis_job, fail_analysis_job
    from app.domain.reports import ReportHasActiveJobs
    from tests.integration.db.test_analysis_jobs import seed_analysis_job

    report, _, _, _, job = await seed_analysis_job(db_session, subject=str(uuid4()))
    if state == "running":
        assert await claim_analysis_job(
            db_session, owner_id=report.owner_id, report_id=report.id, job_id=job.id
        )
    assert db_session.bind is not None
    services = ReportServices(
        async_sessionmaker(
            db_session.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
        ),
        "x" * 32,
    )
    with pytest.raises(ReportHasActiveJobs):
        await services.remove(report.owner_id, report.id, "remove")
    assert (
        await db_session.scalar(
            select(func.count())
            .select_from(IdempotencyRecord)
            .where(IdempotencyRecord.operation == "remove-report")
        )
        == 0
    )
    await db_session.refresh(report)
    assert report.removed_at is None
    if state == "queued":
        assert await claim_analysis_job(
            db_session, owner_id=report.owner_id, report_id=report.id, job_id=job.id
        )
    await fail_analysis_job(
        db_session,
        owner_id=report.owner_id,
        report_id=report.id,
        job_id=job.id,
        expected_attempt_count=1,
        failure_code="provider_unavailable",
        failure_message="Analysis unavailable.",
        retryable=True,
    )
    assert (await services.remove(report.owner_id, report.id, "remove"))[0].removed


@pytest.mark.asyncio
@pytest.mark.parametrize("state", ["queued", "running"])
async def test_pdf_work_blocks_removal_and_retains_snapshot(
    db_session: AsyncSession, state: str
) -> None:
    from hashlib import sha256

    from app.db.repositories import (
        claim_pdf_export,
        create_pdf_export,
        create_report_version,
        fail_pdf_export,
        report_snapshot_identity,
    )
    from app.domain.reports import ReportHasActiveJobs
    from tests.integration.db.test_versions_exports_assets import snapshot

    principal, report, draft = await seed_report(db_session)
    saved = snapshot(report.id)
    version = await create_report_version(
        db_session,
        owner_id=principal.id,
        report_id=report.id,
        draft_id=draft.id,
        expected_revision=1,
        snapshot=saved,
        snapshot_identity=report_snapshot_identity(saved),
        template_version="report-v1",
    )
    export = await create_pdf_export(
        db_session,
        owner_id=principal.id,
        report_id=report.id,
        version_id=version.id,
        input_identity=sha256(version.snapshot_identity + b"report-v1").digest(),
    )
    if state == "running":
        assert await claim_pdf_export(
            db_session, owner_id=principal.id, report_id=report.id, export_id=export.id
        )
    assert db_session.bind is not None
    services = ReportServices(
        async_sessionmaker(
            db_session.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
        ),
        "x" * 32,
    )
    with pytest.raises(ReportHasActiveJobs):
        await services.remove(principal.id, report.id, "remove")
    if state == "queued":
        assert await claim_pdf_export(
            db_session, owner_id=principal.id, report_id=report.id, export_id=export.id
        )
    await fail_pdf_export(
        db_session,
        owner_id=principal.id,
        report_id=report.id,
        export_id=export.id,
        expected_attempt_count=1,
        failure_code="render_failed",
        failure_message="Rendering failed.",
        retryable=True,
    )
    before = version.snapshot.copy()
    await services.remove(principal.id, report.id, "remove")
    await db_session.refresh(version)
    assert version.snapshot == before
    await db_session.refresh(export)
    assert export.state == "failed" and export.attempt_count == 1


@pytest.mark.asyncio
async def test_removal_rollback_does_not_leave_marker_or_receipt(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    from sqlalchemy import func, select

    import app.domain.reports as module
    from app.db.models import IdempotencyRecord

    principal, report, _ = await seed_report(db_session)
    assert db_session.bind is not None
    services = ReportServices(
        async_sessionmaker(
            db_session.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
        ),
        "x" * 32,
    )

    async def fail(*args: object, **kwargs: object) -> None:
        raise RuntimeError("test transaction failure")

    monkeypatch.setattr(module, "finalize_idempotency", fail)
    with pytest.raises(RuntimeError, match="test transaction failure"):
        await services.remove(principal.id, report.id, "remove")
    await db_session.refresh(report)
    assert report.removed_at is None
    assert await db_session.scalar(select(func.count()).select_from(IdempotencyRecord)) == 0


@pytest.mark.asyncio
async def test_job_admission_and_removal_serialize(concurrent_engine: object) -> None:
    import asyncio
    from typing import cast

    from sqlalchemy.ext.asyncio import AsyncEngine

    from app.api.analysis_job_schemas import CreateAnalysisJobRequest
    from app.db.models import Report
    from app.domain.analysis_jobs import AnalysisJobServices
    from app.domain.assets import ResourceNotFound
    from app.domain.reports import ReportHasActiveJobs
    from tests.integration.db.test_datasets_and_metrics import seed_dataset_metric_aggregate

    sessions = async_sessionmaker(cast(AsyncEngine, concurrent_engine), expire_on_commit=False)
    async with sessions.begin() as session:
        report, _, _, _, _ = await seed_dataset_metric_aggregate(session, subject=str(uuid4()))
    reports = ReportServices(sessions, "x" * 32)
    published: list[object] = []
    jobs = AnalysisJobServices(sessions, "x" * 32, publisher=lambda *args: published.append(args))
    result = await asyncio.wait_for(
        asyncio.gather(
            reports.remove(report.owner_id, report.id, "remove"),
            jobs.create(
                report.owner_id, report.id, CreateAnalysisJobRequest(expected_revision=1), "analyze"
            ),
            return_exceptions=True,
        ),
        timeout=10,
    )
    async with sessions() as session:
        stored = await session.get(Report, report.id)
        assert stored is not None
        if stored.removed_at is not None:
            assert isinstance(result[1], ResourceNotFound) and not published
        else:
            assert isinstance(result[0], ReportHasActiveJobs) and len(published) == 1


@pytest.mark.asyncio
async def test_removed_worker_redelivery_never_calls_adapters(db_session: AsyncSession) -> None:
    from typing import Any

    from app.db.repositories import claim_analysis_job, fail_analysis_job
    from app.jobs.analysis_worker import execute_analysis
    from app.jobs.pdf_worker import execute_pdf
    from tests.integration.db.test_analysis_jobs import seed_analysis_job

    report, _, _, _, job = await seed_analysis_job(db_session, subject=str(uuid4()))
    assert await claim_analysis_job(
        db_session, owner_id=report.owner_id, report_id=report.id, job_id=job.id
    )
    await fail_analysis_job(
        db_session,
        owner_id=report.owner_id,
        report_id=report.id,
        job_id=job.id,
        expected_attempt_count=1,
        failure_code="provider_unavailable",
        failure_message="Unavailable.",
        retryable=True,
    )
    assert db_session.bind is not None
    sessions = async_sessionmaker(
        db_session.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    await ReportServices(sessions, "x" * 32).remove(report.owner_id, report.id, "remove")

    async def forbidden(*args: Any) -> Any:
        raise AssertionError("removed report called an adapter")

    assert not await execute_analysis(sessions, report.owner_id, report.id, job.id, 1, forbidden)
    assert not await execute_pdf(
        sessions, cast(Any, None), report.owner_id, report.id, uuid4(), 1, forbidden
    )


@pytest.mark.asyncio
async def test_removed_child_api_matrix(db_session: AsyncSession, settings: object) -> None:
    from httpx import ASGITransport, AsyncClient

    from app.api.dependencies import AuthenticatedPrincipal, get_authenticated_principal
    from app.core.config import Settings
    from app.domain.analysis_jobs import AnalysisJobServices
    from app.domain.assets import AssetServices
    from app.domain.dataset_reads import DatasetReadServices
    from app.domain.import_confirmation import ImportConfirmationServices
    from app.domain.import_review import ImportReviewServices
    from app.domain.pdf_exports import PdfExportServices
    from app.domain.sources import SourceServices
    from app.domain.version_service import VersionServices
    from app.main import create_app
    from app.storage.coordinator import StorageCoordinator
    from app.storage.fake import FakeObjectStorage
    from app.storage.keys import TrustedKeyBuilder
    from tests.integration.db.test_datasets_and_metrics import seed_dataset_metric_aggregate

    report, dataset, _, _, _ = await seed_dataset_metric_aggregate(db_session, subject=str(uuid4()))
    assert db_session.bind is not None
    sessions = async_sessionmaker(
        db_session.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    reports = ReportServices(sessions, "x" * 32)
    resolved = cast(Settings, settings)
    app = create_app(resolved)
    app.dependency_overrides[get_authenticated_principal] = lambda: AuthenticatedPrincipal(
        report.owner_id
    )
    storage = StorageCoordinator(FakeObjectStorage())
    keys = TrustedKeyBuilder(environment="test", bucket="removal-test")
    app.state.report_services = reports
    app.state.source_services = SourceServices(sessions, storage, keys, resolved)
    app.state.asset_services = AssetServices(
        sessions=sessions,
        coordinator=storage,
        keys=keys,
        source_csv_max_bytes=1024,
        generated_pdf_max_bytes=2048,
    )
    app.state.import_review_services = ImportReviewServices(sessions, resolved)
    app.state.import_confirmation_services = ImportConfirmationServices(sessions, resolved)
    app.state.dataset_read_services = DatasetReadServices(sessions)
    app.state.analysis_job_services = AnalysisJobServices(
        sessions, "x" * 32, publisher=lambda *args: None
    )
    app.state.version_services = VersionServices(sessions, "x" * 32)
    app.state.pdf_export_services = PdfExportServices(
        sessions, "x" * 32, publisher=lambda *args: None
    )
    await reports.remove(report.owner_id, report.id, "remove")
    root = f"/api/v1/reports/{report.id}"
    source = f"{root}/sources/{dataset.source_id}"
    version = f"{root}/versions/{uuid4()}"
    job = f"{root}/analysis-jobs/{uuid4()}"
    export = f"{version}/pdf-exports/{uuid4()}"
    from typing import Any

    commands: list[tuple[str, str, Any]] = [
        (
            "PUT",
            f"{source}/import-configuration",
            {
                "expected_revision": 0,
                "normalization_policy_version": "normalize-v1",
                "mappings": [],
            },
        ),
        ("POST", f"{source}/import-configuration/validate", {"expected_revision": 1}),
        (
            "POST",
            f"{source}/import-configuration/confirm",
            {"expected_revision": 1, "validation_id": str(uuid4()), "acknowledged_warning_ids": []},
        ),
        ("POST", f"{job}/retry", {"expected_attempt_count": 1}),
        ("POST", f"{export}/retry", {"expected_attempt_count": 1, "input_identity": "0" * 64}),
        ("GET", root, None),
        ("GET", source, None),
        ("GET", f"{source}/preview", None),
        ("GET", f"{source}/import-configuration", None),
        ("GET", f"{root}/datasets/{dataset.id}", None),
        ("GET", f"{root}/datasets/{dataset.id}/rows", None),
        ("GET", f"{root}/datasets/{dataset.id}/metrics", None),
        ("GET", f"{root}/analysis-jobs", None),
        ("GET", job, None),
        ("GET", f"{root}/versions", None),
        ("GET", version, None),
        ("GET", f"{version}/pdf-exports", None),
        ("GET", export, None),
        ("GET", f"{export}/download", None),
        ("POST", f"{root}/sources/text", {"content": "do not store"}),
        ("PATCH", root, {"expected_revision": 1, "name": "do not save"}),
        ("PATCH", f"{root}/draft", {"expected_revision": 1, "limitations": []}),
        ("POST", f"{root}/analysis-jobs", {"expected_revision": 1}),
        (
            "POST",
            f"{root}/versions",
            {"expected_draft_id": str(uuid4()), "expected_draft_revision": 1},
        ),
        (
            "POST",
            f"{version}/restore",
            {"expected_draft_id": str(uuid4()), "expected_draft_revision": 1},
        ),
        ("POST", f"{version}/pdf-exports", {"template_version": "report-v1"}),
    ]
    async with AsyncClient(transport=ASGITransport(app), base_url="http://test") as client:
        for method, path, body in commands:
            response = await client.request(
                method, path, json=body, headers={"Idempotency-Key": "prior-command"}
            )
            assert response.status_code == 404, (method, path, response.text)
            assert response.json()["error"]["code"] == "resource_not_found"
            assert "do not store" not in response.text


@pytest.mark.asyncio
async def test_storage_read_rechecks_removal_and_keeps_original(
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from io import BytesIO
    from typing import Any

    from app.domain.assets import ResourceNotFound
    from app.storage.coordinator import StorageCoordinator
    from app.storage.fake import FakeObjectStorage
    from app.storage.files import VerifiedContent
    from tests.integration.db.test_storage_assets import services_for

    principal, report, _ = await seed_report(db_session)
    fake = FakeObjectStorage()
    assets = services_for(db_session, fake)
    source = await assets.store_csv(
        owner_id=principal.id,
        report_id=report.id,
        source_id=uuid4(),
        original_filename="original.csv",
        content=BytesIO(b"date,clicks\n2026-01-01,1\n"),
    )
    assert db_session.bind is not None
    reports = ReportServices(
        async_sessionmaker(
            db_session.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
        ),
        "x" * 32,
    )
    original = StorageCoordinator.retrieve_verified
    captured: list[VerifiedContent] = []

    async def remove_after_verify(
        coordinator: StorageCoordinator, **kwargs: Any
    ) -> VerifiedContent:
        verified = await original(coordinator, **kwargs)
        captured.append(verified)
        await reports.remove(principal.id, report.id, "remove")
        return verified

    monkeypatch.setattr(StorageCoordinator, "retrieve_verified", remove_after_verify)
    with pytest.raises(ResourceNotFound):
        await assets.retrieve_csv(
            owner_id=principal.id, report_id=report.id, source_id=source.source.id
        )
    assert captured[0].file.closed
    assert not any(call.startswith("delete") for call in fake.calls)
    assert await fake.head(captured[0].metadata.identity) is not None
