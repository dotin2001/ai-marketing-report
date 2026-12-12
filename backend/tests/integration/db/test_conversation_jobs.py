from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.ai.conversation import IntentExecution, NarrativeExecution
from app.api.conversation_schemas import AnswerTurn, CreateTurn, RetryTurn
from app.api.report_schemas import ObjectivesPatchRequest
from app.core.config import Settings
from app.db.conversation_models import (
    ConversationMessage,
    ConversationQuestion,
    ConversationResult,
    ConversationStep,
)
from app.db.models import (
    AnalysisJob,
    AnalysisJobAttempt,
    AnalysisResult,
    IdempotencyRecord,
    PdfExport,
    ReportDraft,
    ReportVersion,
)
from app.db.repositories import JobNotRetryable, save_draft_objectives
from app.domain.analysis_jobs import AnalysisJobServices
from app.domain.assets import ResourceNotFound
from app.domain.conversations import ConversationServices
from app.domain.reports import ReportHasActiveJobs, ReportServices
from app.jobs.analysis_worker import execute_analysis, fail_stale_running
from tests.conversation_support import DeterministicConversationRunner
from tests.integration.processing.test_confirmed_import import (
    command as confirm_command,
)
from tests.integration.processing.test_confirmed_import import (
    prepare_import,
)

pytestmark = pytest.mark.postgres


async def seeded(
    engine: AsyncEngine, settings: Settings, request: str = "Analyze CTR"
) -> tuple[ConversationServices, UUID, UUID, CreateTurn]:
    sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    content = (
        b"date,campaign,currency,impressions,clicks,spend\n"
        b"2026-01-05,Alpha,USD,10,1,0.10\n"
        b"2026-01-06,Alpha,USD,100,1,0.20\n"
        b"2026-01-12,Beta,USD,100,4,2.00\n"
    )
    async with sessions() as session:
        prepared = await prepare_import(
            session,
            settings,
            content,
            mappings=list(
                enumerate(("date", "campaign_name", "currency", "impressions", "clicks", "spend"))
            ),
            commit_seed=True,
        )
    confirmed, _ = await prepared.confirm.confirm(
        prepared.owner_id,
        prepared.report_id,
        prepared.source_id,
        confirm_command(prepared),
        "confirm",
        prepared.assets,
    )
    async with sessions() as session, session.begin():
        draft = await session.scalar(
            select(ReportDraft).where(
                ReportDraft.report_id == prepared.report_id, ReportDraft.is_active.is_(True)
            )
        )
        assert draft is not None
        revision = await save_draft_objectives(
            session,
            owner_id=prepared.owner_id,
            report_id=prepared.report_id,
            draft_id=draft.id,
            expected_revision=draft.revision,
            objectives=[request],
        )
    command = CreateTurn(
        expected_conversation_revision=0,
        expected_draft_revision=revision,
        dataset_id=confirmed.dataset_id,
        canonical_data_identity=confirmed.canonical_data_identity,
        request=request,
    )
    return (
        ConversationServices(sessions, "conversation-test-secret", lambda *_: None),
        prepared.owner_id,
        prepared.report_id,
        command,
    )


@pytest.mark.asyncio
async def test_results_redelivery_legacy_isolation_and_safe_provenance(
    concurrent_engine: AsyncEngine, settings: Settings
) -> None:
    service, owner, report, command = await seeded(concurrent_engine, settings)
    receipt, _ = await service.create(owner, report, command, "create")
    runner = DeterministicConversationRunner()
    outcomes = await asyncio.gather(
        *(
            execute_analysis(
                service.sessions, owner, report, receipt.job_id, 1, conversation_runner=runner
            )
            for _ in range(2)
        )
    )
    assert sorted(outcomes) == [False, True]
    view = await service.turn(owner, report, receipt.turn_id)
    assert view.status == "completed", view.steps[0].job.failure
    result = view.steps[0].result
    assert result is not None and result.narrative and result.calls and result.views
    assert (
        result.cells[0].totals["clicks"] == "6" and result.cells[0].totals["impressions"] == "210"
    )
    assert runner.intent_calls == runner.narrative_calls == 1
    legacy = AnalysisJobServices(service.sessions, "test-secret")
    assert (await legacy.list(owner, report, 25, None))[0] == []
    async with service.sessions() as session:
        for query in [
            select(func.count())
            .select_from(AnalysisResult)
            .where(AnalysisResult.report_id == report),
            select(func.count())
            .select_from(ReportVersion)
            .where(ReportVersion.report_id == report),
            select(func.count()).select_from(PdfExport).where(PdfExport.report_id == report),
        ]:
            assert await session.scalar(query) == 0
        draft = await session.scalar(
            select(ReportDraft).where(
                ReportDraft.report_id == report, ReportDraft.is_active.is_(True)
            )
        )
        assert (
            draft is not None
            and draft.revision == command.expected_draft_revision
            and draft.current_analysis_result_id is None
        )
        records = list(
            (
                await session.scalars(
                    select(IdempotencyRecord).where(
                        IdempotencyRecord.scope_id == receipt.job_id,
                        IdempotencyRecord.operation.like("conversation-provider-%"),
                    )
                )
            ).all()
        )
        assert len(records) == 2
        for record in records:
            trace = json.loads(record.result_snapshot or "{}")
            assert trace["status"] == "completed" and trace["request_digest"]
            assert "Alpha" not in (record.result_snapshot or "") and command.request not in (
                record.result_snapshot or ""
            )
    assert (
        await ReportServices(service.sessions, "test-secret").detail(owner, report)
    ).stage == "analysis_ready"


@pytest.mark.asyncio
async def test_clarification_answers_same_turn_then_weekly_followup(
    concurrent_engine: AsyncEngine, settings: Settings
) -> None:
    service, owner, report, command = await seeded(
        concurrent_engine, settings, "Compare these two campaigns"
    )
    first, _ = await service.create(owner, report, command, "create")
    runner = DeterministicConversationRunner()
    await execute_analysis(
        service.sessions, owner, report, first.job_id, 1, conversation_runner=runner
    )
    view = await service.turn(owner, report, first.turn_id)
    assert view.status == "awaiting_answer", view.steps[0].job.failure
    question = view.steps[0].questions[0]
    choices, page = await service.choices(owner, report, view.id, question.id, limit=1)
    assert page.next_cursor and page.has_more
    rest, _ = await service.choices(
        owner, report, view.id, question.id, limit=1, cursor=page.next_cursor
    )
    detail = await service.detail(owner, report)
    answer = AnswerTurn.model_validate(
        {
            "expected_conversation_revision": detail.revision,
            "expected_turn_revision": view.revision,
            "question_set_id": view.question_set_id,
            "question_set_revision": view.question_set_revision,
            "answers": [
                {
                    "question_id": question.id,
                    "value": {"kind": "multi_choice", "choice_ids": [choices[0].id, rest[0].id]},
                }
            ],
        }
    )
    resumed, _ = await service.mutate(owner, report, view.id, answer, "answers", "answers")
    await execute_analysis(
        service.sessions, owner, report, resumed.job_id, 1, conversation_runner=runner
    )
    completed = await service.turn(owner, report, view.id)
    assert completed.status == "completed" and len(completed.steps) == 2, completed.steps[
        -1
    ].job.failure
    assert completed.steps[-1].result and completed.steps[-1].result.plan
    assert completed.steps[-1].result.plan.measures == ["ctr"]
    state = await service.detail(owner, report)
    followup, _ = await service.create(
        owner,
        report,
        command.model_copy(
            update={
                "expected_conversation_revision": state.revision,
                "request": "Compare these campaigns by week",
            }
        ),
        "followup",
    )
    await execute_analysis(
        service.sessions, owner, report, followup.job_id, 1, conversation_runner=runner
    )
    weekly = await service.turn(owner, report, followup.turn_id)
    assert weekly.status == "completed" and weekly.context_turn_id == view.id
    result = weekly.steps[-1].result
    assert result and result.plan and result.plan.campaigns == ["Alpha", "Beta"]
    assert any(cell.bucket is not None for cell in result.cells)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "analysis_request,outcome",
    [
        ("Calculate ROAS", "unsupported"),
        ("Analyze CPL", "results"),
        ("Spend uses minor units", "needs_data_review"),
    ],
)
async def test_unsupported_missing_and_review_are_truthful_successes(
    concurrent_engine: AsyncEngine, settings: Settings, analysis_request: str, outcome: str
) -> None:
    service, owner, report, command = await seeded(concurrent_engine, settings, analysis_request)
    receipt, _ = await service.create(owner, report, command, "create")
    runner = DeterministicConversationRunner()
    await execute_analysis(
        service.sessions, owner, report, receipt.job_id, 1, conversation_runner=runner
    )
    view = await service.turn(owner, report, receipt.turn_id)
    assert view.status == "completed", view.steps[-1].job.failure
    result = view.steps[-1].result
    assert result and result.outcome == outcome
    if analysis_request == "Analyze CPL":
        assert "ctr" in result.alternatives and "cpl" not in result.alternatives
        assert any("leads" in text for text in result.limitations)
        assert any("Replace the CSV" in text for text in result.limitations)
        assert all(
            cell.outcome.status == "unavailable" and cell.outcome.reason == "missing_input"
            for cell in result.cells
        )
    else:
        assert not result.cells and runner.narrative_calls == 0
        if analysis_request == "Calculate ROAS":
            assert "ctr" in result.alternatives
            assert any("ROAS" in text and "revenue" in text for text in result.limitations)


@pytest.mark.asyncio
async def test_narrative_retry_reuses_frozen_computation_without_duplicate_history(
    concurrent_engine: AsyncEngine, settings: Settings
) -> None:
    service, owner, report, command = await seeded(concurrent_engine, settings)
    receipt, _ = await service.create(owner, report, command, "create")
    runner = DeterministicConversationRunner()
    runner.fail_narrative_once = True
    await execute_analysis(
        service.sessions, owner, report, receipt.job_id, 1, conversation_runner=runner
    )
    failed = await service.turn(owner, report, receipt.turn_id)
    assert (
        failed.status == "failed"
        and failed.steps[0].job.failure
        and failed.steps[0].job.failure.retryable
    )
    state = await service.detail(owner, report)
    retry, _ = await service.mutate(
        owner,
        report,
        failed.id,
        RetryTurn(
            expected_conversation_revision=state.revision,
            expected_turn_revision=failed.revision,
            step_id=receipt.step_id,
            expected_attempt_count=1,
        ),
        "retry",
        "retry",
    )
    await execute_analysis(
        service.sessions,
        owner,
        report,
        retry.job_id,
        retry.attempt_count,
        conversation_runner=runner,
    )
    completed = await service.turn(owner, report, receipt.turn_id)
    assert completed.status == "completed", completed.steps[0].job.failure
    assert runner.intent_calls == 1 and runner.narrative_calls == 2
    async with service.sessions() as session:
        assert await session.scalar(select(func.count()).select_from(ConversationResult)) == 1
        assert await session.scalar(select(func.count()).select_from(ConversationMessage)) == 2
        assert await session.scalar(select(func.count()).select_from(ConversationStep)) == 1
        assert await session.scalar(select(func.count()).select_from(AnalysisJobAttempt)) == 2


@pytest.mark.asyncio
async def test_both_job_kinds_block_removal_and_timeouts_update_conversation(
    concurrent_engine: AsyncEngine, settings: Settings
) -> None:
    service, owner, report, command = await seeded(concurrent_engine, settings)
    receipt, _ = await service.create(owner, report, command, "create")
    reports = ReportServices(service.sessions, "test-secret")
    with pytest.raises(ReportHasActiveJobs):
        await reports.remove(owner, report, "remove")
    async with service.sessions() as session, session.begin():
        job = await session.get(AnalysisJob, receipt.job_id)
        attempt = await session.scalar(
            select(AnalysisJobAttempt).where(AnalysisJobAttempt.job_id == receipt.job_id)
        )
        assert job and attempt
        job.state, attempt.state = "running", "running"
        attempt.started_at = datetime.now(UTC) - timedelta(hours=1)
    assert await fail_stale_running(service.sessions, 60) == 1
    assert (await service.turn(owner, report, receipt.turn_id)).status == "failed"


class PausedRunner(DeterministicConversationRunner):
    def __init__(self, phase: str) -> None:
        super().__init__()
        self.phase = phase
        self.started = asyncio.Event()
        self.resume = asyncio.Event()

    async def intent(self, payload: str, digest: str) -> IntentExecution:
        result = await super().intent(payload, digest)
        if self.phase == "intent":
            self.started.set()
            await self.resume.wait()
        return result

    async def narrative(self, payload: str, digest: str) -> NarrativeExecution:
        result = await super().narrative(payload, digest)
        if self.phase == "narrative":
            self.started.set()
            await self.resume.wait()
        return result


@pytest.mark.asyncio
async def test_input_change_during_provider_call_stales_completion_without_side_effects(
    concurrent_engine: AsyncEngine, settings: Settings
) -> None:
    service, owner, report, command = await seeded(concurrent_engine, settings)
    receipt, _ = await service.create(owner, report, command, "create")
    runner = PausedRunner("intent")
    task = asyncio.create_task(
        execute_analysis(
            service.sessions, owner, report, receipt.job_id, 1, conversation_runner=runner
        )
    )
    await asyncio.wait_for(runner.started.wait(), 10)
    await ReportServices(service.sessions, "secret").update_objectives(
        owner,
        report,
        ObjectivesPatchRequest(
            expected_revision=command.expected_draft_revision,
            objectives=["Changed explicitly by the owner"],
        ),
    )
    runner.resume.set()
    await asyncio.wait_for(task, 10)
    view = await service.turn(owner, report, receipt.turn_id)
    assert (
        view.status == "stale"
        and view.steps[0].job.failure
        and view.steps[0].job.failure.code == "stale_result"
    )
    assert runner.narrative_calls == 0 and view.steps[0].result is None
    assert len((await service.messages(owner, report))[0]) == 1


@pytest.mark.asyncio
async def test_timeout_retry_and_late_completion_converge_on_one_result(
    concurrent_engine: AsyncEngine, settings: Settings
) -> None:
    service, owner, report, command = await seeded(concurrent_engine, settings)
    receipt, _ = await service.create(owner, report, command, "create")
    old = PausedRunner("narrative")
    task = asyncio.create_task(
        execute_analysis(
            service.sessions, owner, report, receipt.job_id, 1, conversation_runner=old
        )
    )
    await asyncio.wait_for(old.started.wait(), 10)
    async with service.sessions() as session, session.begin():
        attempt = await session.scalar(
            select(AnalysisJobAttempt).where(AnalysisJobAttempt.job_id == receipt.job_id)
        )
        assert attempt is not None
        attempt.started_at = datetime.now(UTC) - timedelta(hours=1)
    assert await fail_stale_running(service.sessions, 60) == 1
    failed = await service.turn(owner, report, receipt.turn_id)
    state = await service.detail(owner, report)
    retry, _ = await service.mutate(
        owner,
        report,
        receipt.turn_id,
        RetryTurn(
            expected_conversation_revision=state.revision,
            expected_turn_revision=failed.revision,
            step_id=receipt.step_id,
            expected_attempt_count=1,
        ),
        "retry",
        "retry",
    )
    fresh = DeterministicConversationRunner()
    await execute_analysis(
        service.sessions, owner, report, retry.job_id, 2, conversation_runner=fresh
    )
    old.resume.set()
    await asyncio.wait_for(task, 10)
    view = await service.turn(owner, report, receipt.turn_id)
    assert view.status == "completed" and view.steps[0].job.attempt_count == 2
    assert fresh.intent_calls == 0 and fresh.narrative_calls == 1
    async with service.sessions() as session:
        assert await session.scalar(select(func.count()).select_from(ConversationResult)) == 1
        assert await session.scalar(select(func.count()).select_from(ConversationMessage)) == 2


@pytest.mark.asyncio
async def test_three_attempt_budget_recovery_and_legacy_nested_denial(
    concurrent_engine: AsyncEngine, settings: Settings
) -> None:
    service, owner, report, command = await seeded(concurrent_engine, settings)
    receipt, _ = await service.create(owner, report, command, "create")
    published: list[tuple[object, ...]] = []
    legacy = AnalysisJobServices(service.sessions, "secret", lambda *args: published.append(args))
    assert await legacy.reconcile() == 1 and published[0][2] == receipt.job_id
    with pytest.raises(ResourceNotFound):
        await legacy.detail(owner, report, receipt.job_id)
    runner = DeterministicConversationRunner()
    runner.fail_intent = "provider_timeout"
    for ordinal in range(1, 4):
        await execute_analysis(
            service.sessions, owner, report, receipt.job_id, ordinal, conversation_runner=runner
        )
        failed = await service.turn(owner, report, receipt.turn_id)
        state = await service.detail(owner, report)
        retry = RetryTurn(
            expected_conversation_revision=state.revision,
            expected_turn_revision=failed.revision,
            step_id=receipt.step_id,
            expected_attempt_count=ordinal,
        )
        if ordinal < 3:
            await service.mutate(owner, report, receipt.turn_id, retry, f"retry-{ordinal}", "retry")
        else:
            with pytest.raises(JobNotRetryable):
                await service.mutate(owner, report, receipt.turn_id, retry, "exhausted", "retry")
    assert len((await service.messages(owner, report))[0]) == 1
    async with service.sessions() as session:
        assert await session.scalar(select(func.count()).select_from(AnalysisJobAttempt)) == 3
        traces = list(
            (
                await session.scalars(
                    select(IdempotencyRecord).where(
                        IdempotencyRecord.operation == "conversation-provider-intent"
                    )
                )
            ).all()
        )
        assert len(traces) == 3 and all(
            json.loads(trace.result_snapshot or "{}")["status"] == "failed" for trace in traces
        )


@pytest.mark.asyncio
async def test_retry_older_failure_rejects_another_active_turn(
    concurrent_engine: AsyncEngine, settings: Settings
) -> None:
    from app.domain.conversations import ConversationConflict

    service, owner, report, command = await seeded(concurrent_engine, settings)
    receipt, _ = await service.create(owner, report, command, "first")
    runner = DeterministicConversationRunner()
    runner.fail_intent = "provider_timeout"
    await execute_analysis(
        service.sessions, owner, report, receipt.job_id, 1, conversation_runner=runner
    )
    failed = await service.turn(owner, report, receipt.turn_id)
    state = await service.detail(owner, report)
    await service.create(
        owner,
        report,
        command.model_copy(
            update={
                "expected_conversation_revision": state.revision,
                "request": "Another explicit request",
            }
        ),
        "second",
    )
    state = await service.detail(owner, report)
    with pytest.raises(ConversationConflict, match="lifecycle_conflict"):
        await service.mutate(
            owner,
            report,
            receipt.turn_id,
            RetryTurn(
                expected_conversation_revision=state.revision,
                expected_turn_revision=failed.revision,
                step_id=receipt.step_id,
                expected_attempt_count=1,
            ),
            "blocked-retry",
            "retry",
        )
    assert (await service.turn(owner, report, receipt.turn_id)).steps[0].job.attempt_count == 1


@pytest.mark.asyncio
async def test_turn_read_keeps_job_and_attempt_in_one_snapshot(
    concurrent_engine: AsyncEngine, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    service, owner, report, command = await seeded(concurrent_engine, settings)
    receipt, _ = await service.create(owner, report, command, "create")
    original = service._questions

    async def finish_during_read(
        session: AsyncSession, step: ConversationStep
    ) -> list[ConversationQuestion]:
        questions = await original(session, step)
        await execute_analysis(
            service.sessions,
            owner,
            report,
            receipt.job_id,
            1,
            conversation_runner=DeterministicConversationRunner(),
        )
        return questions

    monkeypatch.setattr(service, "_questions", finish_during_read)
    before = await service.turn(owner, report, receipt.turn_id)
    assert before.status == "processing"
    assert before.steps[0].job.state == before.steps[0].job.attempts[-1].state == "queued"
    assert before.steps[0].result is None
    monkeypatch.setattr(service, "_questions", original)
    after = await service.turn(owner, report, receipt.turn_id)
    assert after.status == "completed"
    assert after.steps[0].job.state == after.steps[0].job.attempts[-1].state == "succeeded"
    assert after.steps[0].result is not None
