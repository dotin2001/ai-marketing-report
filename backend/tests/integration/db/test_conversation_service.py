from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from hashlib import sha256
from typing import Any
from uuid import UUID, uuid4, uuid5

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.api.conversation_schemas import AnswerTurn, CreateTurn, RetryTurn, TurnCommand
from app.api.report_schemas import MetadataPatchRequest, UpdateDraftRequest
from app.db.conversation_models import (
    ConversationMessage,
    ConversationQuestion,
    ConversationResult,
    ConversationStep,
    ConversationTurn,
    ReportConversation,
)
from app.db.models import (
    AnalysisJob,
    AnalysisJobAttempt,
    DraftObjective,
    IdempotencyRecord,
    Report,
    ReportDraft,
    ReportSource,
)
from app.db.repositories import (
    IdempotencyConflict,
    activate_restored_draft,
    append_import_revision,
    attach_source,
    claim_analysis_job,
    fail_analysis_job,
    save_draft_objectives,
)
from app.domain.assets import ResourceNotFound
from app.domain.conversations import ConversationConflict, ConversationServices, InvalidAnswer
from app.domain.reports import InvalidCursor, ReportServices
from tests.integration.db.test_datasets_and_metrics import seed_dataset_metric_aggregate

pytestmark = pytest.mark.postgres


@pytest.mark.asyncio
async def test_first_request_explicitly_selects_one_complete_saved_objective(
    concurrent_engine: AsyncEngine,
) -> None:
    service, report, command = await setup(concurrent_engine)
    selected = "Compare campaign CTR\nincluding the complete Unicode context: chiến dịch"
    async with service.sessions() as session, session.begin():
        draft = await session.scalar(
            select(ReportDraft).where(
                ReportDraft.report_id == report.id, ReportDraft.is_active.is_(True)
            )
        )
        assert draft is not None
        session.add(
            DraftObjective(
                owner_id=report.owner_id,
                report_id=report.id,
                draft_id=draft.id,
                ordinal=2,
                content=selected,
            )
        )
    for invalid in ["Compare campaign CTR", command.request + "\n" + selected]:
        with pytest.raises(InvalidAnswer):
            await service.create(
                report.owner_id,
                report.id,
                command.model_copy(update={"request": invalid}),
                "invalid-selection",
            )
    receipt, _ = await service.create(
        report.owner_id,
        report.id,
        command.model_copy(update={"request": selected}),
        "selected-objective",
    )
    view = await service.turn(report.owner_id, report.id, receipt.turn_id)
    assert view.request == selected
    async with service.sessions() as session:
        assert list(
            (
                await session.scalars(
                    select(DraftObjective.content)
                    .where(DraftObjective.report_id == report.id)
                    .order_by(DraftObjective.ordinal)
                )
            ).all()
        ) == [command.request, selected]
        step = await session.get(ConversationStep, receipt.step_id)
        assert step is not None and step.input_document["request"] == selected


@pytest.mark.asyncio
async def test_followup_captures_latest_same_dataset_plan_and_rejects_foreign_context(
    concurrent_engine: AsyncEngine,
) -> None:
    service, report, command = await setup(concurrent_engine)
    first, _ = await service.create(report.owner_id, report.id, command, "initial")
    async with service.sessions() as session, session.begin():
        turn = await session.get(ConversationTurn, first.turn_id)
        step = await session.get(ConversationStep, first.step_id)
        conversation = await session.get(ReportConversation, report.id)
        assert turn is not None and step is not None and conversation is not None
        turn.status, turn.revision = "completed", turn.revision + 1
        conversation.revision += 1
        plan = {
            "operation": "overview",
            "measures": ["ctr"],
            "campaigns": ["Launch"],
            "period": step.input_document["period"],
        }
        session.add(
            ConversationResult(
                owner_id=report.owner_id,
                report_id=report.id,
                turn_id=turn.id,
                step_id=step.id,
                job_id=first.job_id,
                dataset_id=turn.dataset_id,
                outcome="results",
                document={"plan": plan, "cells": [], "limitations": []},
                content_hash=sha256(b"fixture-context").digest(),
            )
        )
    other, foreign_report, foreign_command = await setup(concurrent_engine)
    foreign, _ = await other.create(
        foreign_report.owner_id, foreign_report.id, foreign_command, "foreign"
    )
    followup = command.model_copy(
        update={"expected_conversation_revision": 2, "request": "Compare by week"}
    )
    with pytest.raises(ResourceNotFound):
        await service.create(
            report.owner_id,
            report.id,
            followup.model_copy(update={"context_turn_id": foreign.turn_id}),
            "foreign-context",
        )
    second, _ = await service.create(report.owner_id, report.id, followup, "followup")
    view = await service.turn(report.owner_id, report.id, second.turn_id)
    assert view.context_turn_id == first.turn_id
    async with service.sessions() as session:
        stored = await session.get(ConversationStep, second.step_id)
        assert stored is not None and stored.input_document["context_plan"]["campaigns"] == [
            "Launch"
        ]


async def setup(engine: AsyncEngine) -> tuple[ConversationServices, Report, CreateTurn]:
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions() as session, session.begin():
        report, dataset, _, _, _ = await seed_dataset_metric_aggregate(
            session, subject=str(uuid4())
        )
        draft = await session.scalar(
            select(ReportDraft).where(
                ReportDraft.report_id == report.id, ReportDraft.is_active.is_(True)
            )
        )
        assert draft is not None
        command = CreateTurn(
            expected_conversation_revision=0,
            expected_draft_revision=draft.revision,
            dataset_id=dataset.id,
            canonical_data_identity=dataset.canonical_data_identity.hex(),
            request="Explain acquisition performance",
        )
    return (
        ConversationServices(sessions, "conversation-test-cursor-secret", lambda *_: None),
        report,
        command,
    )


@pytest.mark.asyncio
async def test_empty_reads_are_inert_and_owner_safe(concurrent_engine: AsyncEngine) -> None:
    service, report, _ = await setup(concurrent_engine)
    detail = await service.detail(report.owner_id, report.id)
    assert detail.revision == 0 and detail.readiness == "ready" and detail.active_turn is None
    messages, page = await service.messages(report.owner_id, report.id)
    assert messages == [] and page.has_more is False and page.next_cursor is None
    for owner, identifier in [(uuid4(), report.id), (report.owner_id, uuid4())]:
        with pytest.raises(ResourceNotFound):
            await service.detail(owner, identifier)
    async with service.sessions() as session, session.begin():
        assert await session.scalar(select(func.count()).select_from(ReportConversation)) == 0
        assert await session.scalar(select(func.count()).select_from(AnalysisJob)) == 0
        stored = await session.get(Report, report.id)
        assert stored is not None
        stored.removed_at = datetime.now(UTC)
    with pytest.raises(ResourceNotFound):
        await service.detail(report.owner_id, report.id)


@pytest.mark.asyncio
async def test_concurrent_equivalent_commands_replay_frozen_receipt(
    concurrent_engine: AsyncEngine,
) -> None:
    service, report, command = await setup(concurrent_engine)
    results = await asyncio.gather(
        *(
            service.create(report.owner_id, report.id, command, key)
            for key in ["same-key", "same-key", "different-key"]
        )
    )
    receipt = results[0][0]
    assert all(item[0] == receipt for item in results)
    assert sum(not replay for _, replay in results) == 1
    async with service.sessions() as session, session.begin():
        conversation = await session.get(ReportConversation, report.id)
        assert conversation is not None
        conversation.revision += 1
    assert await service.create(report.owner_id, report.id, command, "same-key") == (receipt, True)
    with pytest.raises(IdempotencyConflict):
        await service.create(
            report.owner_id,
            report.id,
            command.model_copy(update={"request": "Changed intent"}),
            "same-key",
        )
    async with service.sessions() as session:
        for model in [
            ConversationTurn,
            ConversationStep,
            ConversationMessage,
            AnalysisJob,
            AnalysisJobAttempt,
        ]:
            assert await session.scalar(select(func.count()).select_from(model)) == 1
        assert await session.scalar(select(func.count()).select_from(IdempotencyRecord)) == 2
        conversation = await session.get(ReportConversation, report.id)
        assert conversation is not None and conversation.next_message_ordinal == 2


@pytest.mark.asyncio
async def test_rejected_inputs_leave_no_resources_or_ordinals(
    concurrent_engine: AsyncEngine,
) -> None:
    service, report, command = await setup(concurrent_engine)
    variants: list[dict[str, Any]] = [
        {"dataset_id": uuid4()},
        {"canonical_data_identity": "f" * 64},
        {"expected_draft_revision": 999},
        {"expected_conversation_revision": 1},
    ]
    for changes in variants:
        with pytest.raises(ConversationConflict):
            await service.create(
                report.owner_id, report.id, command.model_copy(update=changes), "rejected-key"
            )
    with pytest.raises(InvalidAnswer):
        await service.create(
            report.owner_id,
            report.id,
            command.model_copy(update={"request": "Shortened initial objective"}),
            "wrong-objective",
        )
    async with service.sessions() as session, session.begin():
        stored = await session.get(Report, report.id)
        assert stored is not None
        stored.current_dataset_id = None
        stored.current_metric_result_set_id = None
    with pytest.raises(ConversationConflict):
        await service.create(report.owner_id, report.id, command, "unconfirmed")
    async with service.sessions() as session:
        for model in [
            ReportConversation,
            ConversationMessage,
            ConversationStep,
            AnalysisJob,
            IdempotencyRecord,
        ]:
            assert await session.scalar(select(func.count()).select_from(model)) == 0


async def awaiting(
    service: ConversationServices, report: Report, command: CreateTurn
) -> tuple[object, ConversationQuestion]:
    receipt, _ = await service.create(report.owner_id, report.id, command, "first")
    async with service.sessions() as session, session.begin():
        turn = await session.get(ConversationTurn, receipt.turn_id)
        conversation = await session.get(ReportConversation, report.id)
        assert turn is not None and conversation is not None
        turn.status, turn.revision = "awaiting_answer", turn.revision + 1
        conversation.revision += 1
        question = ConversationQuestion(
            report_id=report.id,
            owner_id=report.owner_id,
            turn_id=turn.id,
            step_id=receipt.step_id,
            slot="campaign",
            answer_kind="single_choice",
            prompt="Which campaign?",
            reason="The campaign is unresolved",
            constraints_document={"minimum_selections": 1, "maximum_selections": 1},
        )
        session.add(question)
        job = await session.get(AnalysisJob, receipt.job_id)
        assert job is not None
        job.state = "succeeded"
        attempt = await session.scalar(
            select(AnalysisJobAttempt).where(AnalysisJobAttempt.job_id == job.id)
        )
        assert attempt is not None
        attempt.state, attempt.started_at, attempt.finished_at = (
            "succeeded",
            datetime.now(UTC),
            datetime.now(UTC),
        )
    return receipt, question


@pytest.mark.asyncio
async def test_answers_same_turn_complete_atomic_choices_and_pagination(
    concurrent_engine: AsyncEngine,
) -> None:
    service, report, command = await setup(concurrent_engine)
    _, question = await awaiting(service, report, command)
    detail = await service.detail(report.owner_id, report.id)
    turn = detail.active_turn
    assert turn is not None
    choices, _ = await service.choices(report.owner_id, report.id, turn.id, question.id)
    assert [(choice.id, choice.label) for choice in choices] == [
        (uuid5(question.id, "Launch"), "Launch")
    ]
    request = AnswerTurn.model_validate(
        {
            "expected_conversation_revision": detail.revision,
            "expected_turn_revision": turn.revision,
            "question_set_id": question.step_id,
            "question_set_revision": 1,
            "answers": [
                {
                    "question_id": str(question.id),
                    "value": {"kind": "single_choice", "choice_id": str(choices[0].id)},
                }
            ],
        }
    )
    invalid = request.model_copy(update={"answers": []})
    with pytest.raises(InvalidAnswer):
        await service.mutate(report.owner_id, report.id, turn.id, invalid, "bad-answer", "answers")
    receipts = await asyncio.gather(
        *(
            service.mutate(report.owner_id, report.id, turn.id, request, key, "answers")
            for key in ["answer", "other-answer"]
        )
    )
    assert receipts[0][0] == receipts[1][0]
    assert receipts[0][0].turn_id == turn.id and receipts[0][0].step_id != question.step_id
    view = await service.turn(report.owner_id, report.id, turn.id)
    assert len(view.steps) == 2 and len(view.steps[0].answers) == 1 and view.status == "processing"
    async with service.sessions() as session:
        step = await session.get(ConversationStep, view.latest_step_id)
        assert step is not None and len(step.input_document["answers"]) == 1
    first, page = await service.messages(report.owner_id, report.id, 1)
    assert first[0].ordinal == 1 and page.has_more and page.next_cursor
    second, final = await service.messages(report.owner_id, report.id, 1, page.next_cursor)
    assert second[0].ordinal == 2 and not final.has_more
    with pytest.raises(InvalidCursor):
        await service.choices(
            report.owner_id, report.id, turn.id, question.id, cursor=page.next_cursor
        )
    with pytest.raises(ResourceNotFound):
        await service.choices(report.owner_id, report.id, uuid4(), question.id)


@pytest.mark.asyncio
async def test_abandon_and_later_identical_request_is_new_intent(
    concurrent_engine: AsyncEngine,
) -> None:
    service, report, command = await setup(concurrent_engine)
    _, question = await awaiting(service, report, command)
    detail = await service.detail(report.owner_id, report.id)
    assert detail.active_turn is not None
    abandon = TurnCommand(
        expected_conversation_revision=detail.revision,
        expected_turn_revision=detail.active_turn.revision,
    )
    first, _ = await service.mutate(
        report.owner_id, report.id, question.turn_id, abandon, "abandon", "abandon"
    )
    replay, yes = await service.mutate(
        report.owner_id, report.id, question.turn_id, abandon, "abandon", "abandon"
    )
    assert replay == first and yes
    assert (await service.turn(report.owner_id, report.id, question.turn_id)).status == "abandoned"
    new, _ = await service.create(
        report.owner_id,
        report.id,
        command.model_copy(update={"expected_conversation_revision": first.conversation_revision}),
        "new-intent",
    )
    assert new.turn_id != first.turn_id


@pytest.mark.asyncio
async def test_objective_changes_stale_questions_and_preserve_history(
    concurrent_engine: AsyncEngine,
) -> None:
    service, report, command = await setup(concurrent_engine)
    _, question = await awaiting(service, report, command)
    before = await service.detail(report.owner_id, report.id)
    async with service.sessions() as session, session.begin():
        draft = await session.scalar(
            select(ReportDraft).where(
                ReportDraft.report_id == report.id, ReportDraft.is_active.is_(True)
            )
        )
        assert draft is not None
        await save_draft_objectives(
            session,
            owner_id=report.owner_id,
            report_id=report.id,
            draft_id=draft.id,
            expected_revision=draft.revision,
            objectives=["Different goal"],
        )
    after = await service.detail(report.owner_id, report.id)
    assert after.revision == before.revision + 1 and after.active_turn is None
    assert (await service.turn(report.owner_id, report.id, question.turn_id)).status == "stale"
    choices, _ = await service.choices(report.owner_id, report.id, question.turn_id, question.id)
    assert choices[0].label == "Launch"


@pytest.mark.asyncio
@pytest.mark.parametrize("change", ["period", "draft", "configuration", "restore", "source"])
async def test_input_mutations_stale_pending_work(
    concurrent_engine: AsyncEngine, change: str
) -> None:
    service, report, command = await setup(concurrent_engine)
    _, question = await awaiting(service, report, command)
    reports = ReportServices(service.sessions, "test-cursor-secret")
    if change == "period":
        await reports.update_metadata(
            report.owner_id,
            report.id,
            MetadataPatchRequest.model_validate(
                {
                    "expected_revision": command.expected_draft_revision,
                    "period": {"start_date": "2026-01-02", "end_date": "2026-03-31"},
                }
            ),
        )
    elif change == "draft":
        await reports.update_draft(
            report.owner_id,
            report.id,
            UpdateDraftRequest(
                expected_revision=command.expected_draft_revision, objectives=["Updated goal"]
            ),
        )
    else:
        async with service.sessions() as session, session.begin():
            if change == "source":
                content = "Replacement source"
                await attach_source(
                    session,
                    owner_id=report.owner_id,
                    report_id=report.id,
                    source=ReportSource(
                        owner_id=report.owner_id,
                        report_id=report.id,
                        source_type="text",
                        checksum_sha256=sha256(content.encode()).digest(),
                        byte_size=len(content),
                        media_type="text/plain",
                        encoding="utf-8",
                        inline_text=content,
                    ),
                )
            elif change == "restore":
                await activate_restored_draft(
                    session,
                    owner_id=report.owner_id,
                    report_id=report.id,
                    objectives=["Restored objective"],
                )
            else:
                step = await session.get(ConversationStep, question.step_id)
                assert step is not None
                await append_import_revision(
                    session,
                    owner_id=report.owner_id,
                    report_id=report.id,
                    configuration_id=UUID(step.input_document["configuration_id"]),
                    expected_revision=1,
                    normalization_policy_version="normalize-v1",
                    mappings=[(0, "date"), (1, "campaign_name"), (2, "currency"), (4, "clicks")],
                )
    state = await service.turn(report.owner_id, report.id, question.turn_id)
    assert state.status == "stale" and state.steps[0].questions[0].id == question.id


@pytest.mark.asyncio
async def test_retry_equivalence_retains_step_and_transcript(
    concurrent_engine: AsyncEngine,
) -> None:
    service, report, command = await setup(concurrent_engine)
    receipt, _ = await service.create(report.owner_id, report.id, command, "create")
    async with service.sessions() as session, session.begin():
        await claim_analysis_job(
            session,
            owner_id=report.owner_id,
            report_id=report.id,
            job_id=receipt.job_id,
            expected_attempt_count=1,
        )
        await fail_analysis_job(
            session,
            owner_id=report.owner_id,
            report_id=report.id,
            job_id=receipt.job_id,
            expected_attempt_count=1,
            failure_code="provider_timeout",
            failure_message="Analysis timed out.",
            retryable=True,
        )
        turn = await session.get(ConversationTurn, receipt.turn_id)
        conversation = await session.get(ReportConversation, report.id)
        assert turn is not None and conversation is not None
        turn.status, turn.revision = "failed", turn.revision + 1
        conversation.revision += 1
        retry = RetryTurn(
            expected_conversation_revision=conversation.revision,
            expected_turn_revision=turn.revision,
            step_id=receipt.step_id,
            expected_attempt_count=1,
        )
    values = await asyncio.gather(
        *(
            service.mutate(report.owner_id, report.id, receipt.turn_id, retry, key, "retry")
            for key in ["retry-one", "retry-two"]
        )
    )
    assert values[0][0] == values[1][0]
    assert values[0][0].step_id == receipt.step_id and values[0][0].job_id == receipt.job_id
    assert values[0][0].attempt_count == 2
    view = await service.turn(report.owner_id, report.id, receipt.turn_id)
    assert len(view.steps) == 1 and len(view.steps[0].job.attempts) == 2
    messages, _ = await service.messages(report.owner_id, report.id)
    assert len(messages) == 1


@pytest.mark.asyncio
async def test_publication_failure_keeps_one_durable_queued_command(
    concurrent_engine: AsyncEngine,
) -> None:
    service, report, command = await setup(concurrent_engine)

    def unavailable(*args: object) -> None:
        raise RuntimeError("provider-private-details")

    service.publisher = unavailable
    receipt, replay = await service.create(report.owner_id, report.id, command, "uncertain")
    assert not replay
    assert await service.create(report.owner_id, report.id, command, "uncertain") == (receipt, True)
    view = await service.turn(report.owner_id, report.id, receipt.turn_id)
    assert view.steps[0].job.state == "queued" and view.steps[0].job.attempt_count == 1


@pytest.mark.asyncio
async def test_acceptance_failure_rolls_back_messages_receipts_and_ordinals(
    concurrent_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    service, report, command = await setup(concurrent_engine)
    original = service._finalize

    async def interrupted(*args: object) -> None:
        raise RuntimeError("simulated transaction interruption")

    monkeypatch.setattr(service, "_finalize", interrupted)
    with pytest.raises(RuntimeError, match="simulated"):
        await service.create(report.owner_id, report.id, command, "interrupted")
    async with service.sessions() as session:
        for model in [
            ReportConversation,
            ConversationTurn,
            ConversationStep,
            ConversationMessage,
            AnalysisJob,
            AnalysisJobAttempt,
            IdempotencyRecord,
        ]:
            assert await session.scalar(select(func.count()).select_from(model)) == 0
    monkeypatch.setattr(service, "_finalize", original)
    receipt, _ = await service.create(report.owner_id, report.id, command, "interrupted")
    messages, _ = await service.messages(report.owner_id, report.id)
    assert (
        len(messages) == 1 and messages[0].ordinal == 1 and messages[0].turn_id == receipt.turn_id
    )
