import asyncio
import json
import os

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.api.report_schemas import UpdateDraftRequest
from app.db.models import ReportVersion
from app.db.testing import validate_test_database
from tests.integration.db.test_version_public_service import confirmed_text_report, service_for


async def main():
    target = validate_test_database(app_env=os.environ.get('APP_ENV'), test_database_url=os.environ.get('TEST_DATABASE_URL'), database_url=os.environ.get('DATABASE_URL'))
    engine = create_async_engine(target.url)
    try:
        async with engine.connect() as connection:
            transaction = await connection.begin()
            async with AsyncSession(bind=connection, expire_on_commit=False) as session:
                owner, report, original = await confirmed_text_report(session)
                service = service_for(session)
                saved, _ = await service.create(owner.id, report.id, original.revision, 'seed-version')
                restored, _ = await service.restore(owner.id, report.id, saved.id, original.id, original.revision, 'restore-version')
                preflight = await service.reports.detail(owner.id, report.id)
                captured_id = preflight.active_draft.id
                captured_revision = preflight.active_draft.revision
                returned, replayed = await service.create(owner.id, report.id, captured_revision, 'save-restored-draft')
                total = await session.scalar(select(func.count()).select_from(ReportVersion).where(ReportVersion.report_id == report.id))
                result = {
                    'captured_draft_id': str(captured_id),
                    'captured_revision': captured_revision,
                    'restored_draft_id': str(restored.id),
                    'returned_source_draft_id': str(returned.source_draft_id),
                    'returned_source_revision': returned.source_draft_revision,
                    'returned_existing_version': returned.id == saved.id,
                    'source_identity_matches_captured': returned.source_draft_id == captured_id,
                    'replayed': replayed,
                    'version_count': total,
                }
                print(json.dumps(result, indent=2))
                assert captured_id == restored.id
                assert returned.source_draft_id != captured_id
                assert returned.id == saved.id
                assert total == 1
                edited = await service.reports.update_draft(owner.id, report.id, UpdateDraftRequest(expected_revision=1, objectives=['Different saved objective']))
                version_b, _ = await service.create(owner.id, report.id, edited.revision, 'save-b')
                restored_b, _ = await service.restore(owner.id, report.id, version_b.id, edited.id, edited.revision, 'restore-b')
                before = await service.reports.detail(owner.id, report.id)
                captured_b = before.active_draft
                restored_a, _ = await service.restore(owner.id, report.id, saved.id, restored_b.id, restored_b.revision, 'competing-restore-a')
                wrong, _ = await service.create(owner.id, report.id, captured_b.revision, 'captured-b-intent')
                print(json.dumps({
                    'scenario': 'restore_between_preflight_and_version_post',
                    'captured_draft_revision': captured_b.revision,
                    'replacement_draft_revision': restored_a.revision,
                    'captured_objectives': captured_b.objectives,
                    'returned_snapshot_objectives': list(wrong.snapshot.objectives),
                    'returned_version_is_older_a': wrong.id == saved.id,
                    'wrong_snapshot_returned': list(wrong.snapshot.objectives) != captured_b.objectives,
                }, indent=2))
                assert restored_a.revision == captured_b.revision
                assert list(wrong.snapshot.objectives) != captured_b.objectives
            await transaction.rollback()
    finally:
        await engine.dispose()


asyncio.run(main())
