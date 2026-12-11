"""Stateless preflight into existing owner-scoped persisted confirmation on PostgreSQL."""

from __future__ import annotations

from uuid import uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.analysis_intake_schemas import IntakeOptions, IntakeRequest
from app.api.report_schemas import CreateReportRequest
from app.api.source_schemas import (
    ConfirmImportRequest,
    ImportConfigurationRequest,
    ValidateImportRequest,
)
from app.core.config import Settings
from app.db.models import (
    AnalysisJob,
    CanonicalDataset,
    MetricResult,
    MetricResultSet,
    Principal,
    Report,
    ReportSource,
)
from app.db.repositories import ConcurrencyConflict
from app.domain.analysis_intake import AnalysisIntakeService
from app.domain.assets import AssetServices, ResourceNotFound
from app.domain.import_confirmation import (
    ImportConfirmationServices,
    WarningAcknowledgementRequired,
)
from app.domain.import_review import ImportReviewServices
from app.domain.reports import ReportNotFound, ReportServices
from app.domain.sources import SourceServices
from app.storage.coordinator import StorageCoordinator
from app.storage.fake import FakeObjectStorage
from app.storage.keys import TrustedKeyBuilder

pytestmark = pytest.mark.postgres


@pytest.mark.asyncio
async def test_preflight_preserves_request_source_and_exact_confirmation(
    db_session: AsyncSession,
    settings: Settings,
) -> None:
    raw = (
        b"date,campaign_name,currency,clicks,spend,other\n"
        b"2026-01-02,A,USD,0,0.10,999\n"
        b"2026-01-01,B,EUR,2,0.20,999\n"
    )
    text = "  Explain  acquisition\nwithout inventing impressions  "
    preflight = (
        AnalysisIntakeService(settings)
        .preview(raw, "text/csv", "source.csv", IntakeRequest(request=text), IntakeOptions())
        .data
    )
    assert preflight.status == "ready_for_review" and preflight.metadata.period is not None
    for table in (Report, ReportSource, CanonicalDataset, MetricResultSet, AnalysisJob):
        assert await db_session.scalar(select(func.count()).select_from(table)) == 0
    owner = Principal(identity_namespace="test", subject=str(uuid4()))
    db_session.add(owner)
    await db_session.flush()
    assert db_session.bind is not None
    sessions = async_sessionmaker(
        db_session.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    coordinator = StorageCoordinator(FakeObjectStorage())
    keys = TrustedKeyBuilder(environment="test", bucket=settings.s3_bucket)
    sources = SourceServices(sessions, coordinator, keys, settings)
    assets = AssetServices(
        sessions=sessions,
        coordinator=coordinator,
        keys=keys,
        source_csv_max_bytes=settings.source_csv_max_bytes,
        generated_pdf_max_bytes=settings.generated_pdf_max_bytes,
    )
    reports = ReportServices(sessions, "test-intake-cursor-key-0000000000000")
    review = ImportReviewServices(sessions, settings)
    confirmation = ImportConfirmationServices(sessions, settings)
    create = CreateReportRequest(
        name=preflight.metadata.name,
        period=preflight.metadata.period,
        objectives=[preflight.request],
    )
    report, replayed = await reports.create(owner.id, create, "intake-create")
    repeated, replay = await reports.create(owner.id, create, "intake-create")
    assert not replayed and replay and repeated.id == report.id
    assert report.active_draft.objectives == [text.strip()]
    source, _ = await sources.attach_csv(
        owner.id, report.id, raw, "text/csv", "source.csv", "intake-upload"
    )
    repeated_source, replay = await sources.attach_csv(
        owner.id, report.id, raw, "text/csv", "source.csv", "intake-upload"
    )
    assert replay and repeated_source.id == source.id
    assert source.checksum_sha256 == preflight.file_checksum_sha256
    verified = await assets.retrieve_csv(
        owner_id=owner.id, report_id=report.id, source_id=source.id
    )
    try:
        assert verified.file.read() == raw
    finally:
        verified.close()
    config = await review.put_configuration(
        owner.id,
        report.id,
        source.id,
        ImportConfigurationRequest(
            expected_revision=0,
            normalization_policy_version="normalize-v1",
            date_format=preflight.date_format,
            mappings=preflight.mappings,
        ),
        assets,
    )
    assert config.revision == 1
    validation = await review.validate(
        owner.id,
        report.id,
        source.id,
        ValidateImportRequest(expected_revision=config.revision),
        assets,
    )
    assert validation.error_count == 0 and validation.warning_count == 2
    for table in (CanonicalDataset, MetricResultSet, AnalysisJob):
        assert await db_session.scalar(select(func.count()).select_from(table)) == 0
    with pytest.raises(ConcurrencyConflict):
        await review.validate(
            owner.id, report.id, source.id, ValidateImportRequest(expected_revision=2), assets
        )
    command = ConfirmImportRequest(validation_id=validation.id, expected_revision=1)
    with pytest.raises(ConcurrencyConflict):
        await confirmation.confirm(
            owner.id,
            report.id,
            source.id,
            command.model_copy(update={"expected_revision": 2}),
            "confirm-stale",
            assets,
        )
    with pytest.raises(WarningAcknowledgementRequired):
        await confirmation.confirm(
            owner.id, report.id, source.id, command, "confirm-missing", assets
        )
    command.acknowledged_warning_ids = [i.id for i in validation.issues if i.severity == "warning"]
    foreign = uuid4()
    with pytest.raises(ReportNotFound):
        await reports.detail(foreign, report.id)
    for action in (
        sources.detail(foreign, report.id, source.id),
        review.get_configuration(foreign, report.id, source.id),
        review.validate(
            foreign, report.id, source.id, ValidateImportRequest(expected_revision=1), assets
        ),
        confirmation.confirm(foreign, report.id, source.id, command, "foreign", assets),
    ):
        with pytest.raises(ResourceNotFound):
            await action
    confirmed, replay = await confirmation.confirm(
        owner.id, report.id, source.id, command, "confirm", assets
    )
    assert not replay and confirmed.source_checksum_sha256 == preflight.file_checksum_sha256
    assert confirmed.canonical_data_identity == validation.preview_identity
    assert confirmed.metric_result_set_id is not None
    current = await reports.detail(owner.id, report.id)
    assert current.current_dataset_id == confirmed.dataset_id
    assert current.active_draft.objectives == [text.strip()]
    assert current.active_draft.id == report.active_draft.id
    assert await db_session.scalar(select(func.count()).select_from(Report)) == 1
    assert await db_session.scalar(select(func.count()).select_from(ReportSource)) == 1
    assert await db_session.scalar(select(func.count()).select_from(AnalysisJob)) == 0
    unavailable = await db_session.scalars(
        select(MetricResult).where(MetricResult.metric_name == "ctr")
    )
    metric_rows = list(unavailable)
    assert metric_rows
    assert all(
        m.availability == "unavailable" and m.unavailable_reason == "missing_input"
        for m in metric_rows
    )
    await reports.remove(owner.id, report.id, "intake-remove")
    with pytest.raises(ReportNotFound):
        await reports.detail(owner.id, report.id)
    with pytest.raises(ResourceNotFound):
        await review.get_configuration(owner.id, report.id, source.id)
    with pytest.raises(ResourceNotFound):
        await confirmation.confirm(owner.id, report.id, source.id, command, "confirm", assets)
