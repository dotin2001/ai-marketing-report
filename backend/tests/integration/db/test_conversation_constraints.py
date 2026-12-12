from hashlib import sha256
from typing import Any, cast
from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.conversation_models import (
    ConversationAnswer,
    ConversationMessage,
    ConversationQuestion,
    ConversationResult,
    ConversationStep,
    ConversationTurn,
    ReportConversation,
    ScopedRecord,
)
from app.db.models import AnalysisJob, Report
from tests.integration.db.test_analysis_jobs import seed_analysis_job

pytestmark = pytest.mark.postgres


async def seed_conversation(
    session: AsyncSession,
) -> tuple[Report, ConversationTurn, ConversationStep, AnalysisJob]:
    report, dataset, metric_set, draft, job = await seed_analysis_job(session, subject=str(uuid4()))
    session.add(ReportConversation(report_id=report.id, owner_id=report.owner_id))
    await session.flush()
    turn = ConversationTurn(
        report_id=report.id,
        owner_id=report.owner_id,
        dataset_id=dataset.id,
        metric_result_set_id=metric_set.id,
        draft_id=draft.id,
        request="Compare campaign performance",
        command_digest=sha256(b"command").digest(),
    )
    session.add(turn)
    await session.flush()
    step = ConversationStep(
        report_id=report.id,
        owner_id=report.owner_id,
        turn_id=turn.id,
        dataset_id=dataset.id,
        ordinal=1,
        accepted_turn_revision=1,
        command_digest=sha256(b"step").digest(),
        input_document={"fixture": "accepted immutable context"},
    )
    session.add(step)
    await session.flush()
    turn.latest_step_id = step.id
    job.execution_kind = "conversation"
    job.conversation_step_id = step.id
    await session.flush()
    return report, turn, step, job


def scope(report: Report) -> dict[str, object]:
    return {"report_id": report.id, "owner_id": report.owner_id}


@pytest.mark.asyncio
async def test_one_active_turn_and_positive_revisions(db_session: AsyncSession) -> None:
    report, turn, _, _ = await seed_conversation(db_session)
    overrides_list: list[dict[str, Any]] = [
        {},
        {"revision": 0},
        {"request": " "},
        {"command_digest": b"short"},
    ]
    for overrides in overrides_list:
        with pytest.raises(IntegrityError):
            async with db_session.begin_nested():
                db_session.add(
                    ConversationTurn(
                        **scope(report),
                        dataset_id=turn.dataset_id,
                        metric_result_set_id=turn.metric_result_set_id,
                        draft_id=turn.draft_id,
                        request=overrides.get("request", "another request"),
                        command_digest=overrides.get(
                            "command_digest", sha256(uuid4().bytes).digest()
                        ),
                        revision=overrides.get("revision", 1),
                    )
                )
                await db_session.flush()
    turn.status = "completed"
    await db_session.flush()
    db_session.add(
        ConversationTurn(
            **scope(report),
            dataset_id=turn.dataset_id,
            metric_result_set_id=turn.metric_result_set_id,
            draft_id=turn.draft_id,
            request="New intent",
            command_digest=sha256(b"next").digest(),
        )
    )
    await db_session.flush()


@pytest.mark.asyncio
async def test_scoped_foreign_keys_and_job_binding(db_session: AsyncSession) -> None:
    report, turn, step, job = await seed_conversation(db_session)
    other_report, other_turn, other_step, _ = await seed_conversation(db_session)
    changes_list: list[dict[str, Any]] = [
        {"owner_id": other_report.owner_id},
        {"report_id": other_report.id},
        {"turn_id": other_turn.id},
        {"step_id": other_step.id},
        {"ordinal": 0},
        {"role": "assistant", "kind": "request"},
        {"content": "x" * 10001},
    ]
    for changes in changes_list:
        values = (
            scope(report)
            | {
                "turn_id": turn.id,
                "step_id": step.id,
                "ordinal": 1,
                "role": "user",
                "kind": "request",
                "content": "Request",
            }
            | changes
        )
        with pytest.raises(IntegrityError):
            async with db_session.begin_nested():
                db_session.add(ConversationMessage(**values))
                await db_session.flush()
    for assignment in [
        "execution_kind = 'unknown'",
        "execution_kind = 'report_analysis'",
        "conversation_step_id = NULL",
        f"conversation_step_id = '{other_step.id}'",
    ]:
        with pytest.raises(IntegrityError):
            async with db_session.begin_nested():
                await db_session.execute(
                    text(f"UPDATE analysis_jobs SET {assignment} WHERE id = :id"),  # noqa: S608
                    {"id": job.id},
                )


@pytest.mark.asyncio
async def test_append_only_history_unique_ordinals_answers_results(
    db_session: AsyncSession,
) -> None:
    report, turn, step, job = await seed_conversation(db_session)
    message = ConversationMessage(
        **scope(report),
        turn_id=turn.id,
        step_id=step.id,
        ordinal=1,
        role="user",
        kind="request",
        content="Request",
    )
    question = ConversationQuestion(
        **scope(report),
        turn_id=turn.id,
        step_id=step.id,
        slot="campaign",
        answer_kind="multi_choice",
        prompt="Which campaigns?",
        reason="Choose the comparison pair",
        constraints_document={"minimum": 2, "maximum": 2},
    )
    db_session.add_all([message, question])
    await db_session.flush()
    answer = ConversationAnswer(
        **scope(report),
        turn_id=turn.id,
        question_id=question.id,
        value={"kind": "multi_choice", "choice_ids": [str(uuid4()), str(uuid4())]},
    )
    result = ConversationResult(
        **scope(report),
        turn_id=turn.id,
        step_id=step.id,
        job_id=job.id,
        dataset_id=step.dataset_id,
        outcome="unsupported",
        document={"requirements": ["Revenue unavailable"]},
        content_hash=sha256(b"result").digest(),
    )
    db_session.add_all([answer, result])
    await db_session.flush()
    for table, row in [
        ("conversation_messages", message),
        ("conversation_questions", question),
        ("conversation_answers", answer),
        ("conversation_results", result),
        ("conversation_steps", step),
        ("conversation_turns", turn),
    ]:
        for command in [
            f"DELETE FROM {table} WHERE id = :id",  # noqa: S608 - fixed fixture table names
            f"UPDATE {table} SET owner_id = owner_id WHERE id = :id",  # noqa: S608
        ]:
            if table in {"conversation_steps", "conversation_turns"} and command.startswith(
                "UPDATE"
            ):
                command = (
                    f"UPDATE {table} SET command_digest = "  # noqa: S608
                    "decode(repeat('ff', 32),'hex') WHERE id = :id"
                )
            with pytest.raises(DBAPIError, match="immutable"):
                async with db_session.begin_nested():
                    await db_session.execute(text(command), {"id": cast(ScopedRecord, row).id})
    for duplicate in [
        ConversationMessage(
            **scope(report),
            turn_id=turn.id,
            step_id=step.id,
            ordinal=1,
            role="assistant",
            kind="notice",
            content="Notice",
        ),
        ConversationQuestion(
            **scope(report),
            turn_id=turn.id,
            step_id=step.id,
            slot="campaign",
            answer_kind="text",
            prompt="Duplicate?",
            reason="Duplicate slot",
            constraints_document={},
        ),
        ConversationAnswer(
            **scope(report),
            turn_id=turn.id,
            question_id=question.id,
            value={"kind": "text", "text": "Again"},
        ),
        ConversationResult(
            **scope(report),
            turn_id=turn.id,
            step_id=step.id,
            job_id=job.id,
            dataset_id=step.dataset_id,
            outcome="unsupported",
            document={},
            content_hash=sha256(b"duplicate").digest(),
        ),
    ]:
        with pytest.raises(IntegrityError):
            async with db_session.begin_nested():
                db_session.add(duplicate)
                await db_session.flush()


@pytest.mark.asyncio
async def test_checkpoint_is_write_once_accepted_input_never_changes(
    db_session: AsyncSession,
) -> None:
    _, turn, step, _ = await seed_conversation(db_session)
    step.computation = {"plan": "frozen"}
    turn.revision += 1
    turn.status = "awaiting_answer"
    await db_session.flush()
    for assignment in [
        "input_document = '{}'::jsonb",
        "computation = NULL",
        "computation = '{}'::jsonb",
        "ordinal = 2",
    ]:
        with pytest.raises(DBAPIError, match="immutable"):
            async with db_session.begin_nested():
                await db_session.execute(
                    text(f"UPDATE conversation_steps SET {assignment} WHERE id = :id"),  # noqa: S608
                    {"id": step.id},
                )
