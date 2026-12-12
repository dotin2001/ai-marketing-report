"""Conversation-specific completion over the shared durable analysis attempts."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any, Protocol
from uuid import UUID, uuid4, uuid5

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.ai.context import ContextBudgetExceeded
from app.ai.conversation import (
    INTENT_PROMPT,
    NARRATIVE_PROMPT,
    SCHEMA_VERSION,
    IntentExecution,
    NarrativeExecution,
    bounded_payload,
    narrative_projection,
    validate_narrative,
)
from app.ai.errors import AnalysisExecutionFailure
from app.conversation.contracts import (
    CapturedInput,
    Clarification,
    DateAnswer,
    MultiChoice,
    Ready,
    SingleChoice,
    TextAnswer,
    Unsupported,
)
from app.db.conversation_models import (
    ConversationMessage,
    ConversationQuestion,
    ConversationResult,
    ConversationStep,
    ConversationTurn,
    ReportConversation,
)
from app.db.models import AnalysisJob, AnalysisJobAttempt, CanonicalDataset, CanonicalRow
from app.db.repositories import (
    ConcurrencyConflict,
    claim_analysis_job,
    fail_analysis_job,
    finalize_idempotency,
    resolve_idempotency,
)
from app.db.session import transaction
from app.domain.assets import ResourceNotFound
from app.domain.conversations import (
    ConversationConflict,
    captured_input,
    digest,
    report_for_conversation,
)
from app.processing.conversation_analysis import (
    Computation,
    DatasetCapabilities,
    PlanSelection,
    available_measures,
    capabilities,
    compute,
    resolve_plan,
)


class ConversationRunner(Protocol):
    @property
    def model(self) -> str: ...

    async def intent(self, payload: str, digest: str) -> IntentExecution: ...
    async def narrative(self, payload: str, digest: str) -> NarrativeExecution: ...


async def _locked(
    session: AsyncSession, owner: UUID, report_id: UUID, job_id: UUID
) -> tuple[ReportConversation, ConversationTurn, ConversationStep, AnalysisJob]:
    await report_for_conversation(session, owner, report_id, lock=True)
    job = await session.scalar(
        select(AnalysisJob).where(
            AnalysisJob.id == job_id,
            AnalysisJob.owner_id == owner,
            AnalysisJob.report_id == report_id,
            AnalysisJob.execution_kind == "conversation",
        )
    )
    if job is None or job.conversation_step_id is None:
        raise ConcurrencyConflict("conversation job is unavailable")
    step = await session.get(ConversationStep, job.conversation_step_id)
    assert step is not None
    conversation = await session.scalar(
        select(ReportConversation)
        .where(ReportConversation.report_id == report_id, ReportConversation.owner_id == owner)
        .with_for_update()
    )
    turn = await session.scalar(
        select(ConversationTurn)
        .where(
            ConversationTurn.id == step.turn_id,
            ConversationTurn.report_id == report_id,
            ConversationTurn.owner_id == owner,
        )
        .with_for_update()
    )
    assert conversation is not None and turn is not None
    await session.refresh(job, with_for_update=True)
    return conversation, turn, step, job


async def _fresh(
    session: AsyncSession,
    owner: UUID,
    report_id: UUID,
    turn: ConversationTurn,
    step: ConversationStep,
    job: AnalysisJob,
    ordinal: int,
    revision: int | None = None,
) -> CapturedInput:
    captured = CapturedInput.model_validate(step.input_document)
    if (
        job.state != "running"
        or job.attempt_count != ordinal
        or turn.status != "processing"
        or turn.latest_step_id != step.id
        or (revision is not None and turn.revision != revision)
    ):
        raise ConcurrencyConflict("conversation attempt or step is stale")
    report = await report_for_conversation(session, owner, report_id)
    try:
        current = await captured_input(session, report, captured.draft_revision, captured.request)
    except ConversationConflict:
        raise ConcurrencyConflict("conversation data is stale") from None
    if (
        current.semantic_input_identity != captured.semantic_input_identity
        or current.configuration_revision != captured.configuration_revision
    ):
        raise ConcurrencyConflict("conversation data is stale")
    return captured


async def fail_conversation(
    sessions: async_sessionmaker[AsyncSession],
    owner: UUID,
    report_id: UUID,
    job_id: UUID,
    ordinal: int,
    code: str,
    retryable: bool,
) -> bool:
    try:
        async with transaction(sessions) as session:
            conversation, turn, _step, job = await _locked(session, owner, report_id, job_id)
            if job.state != "running" or job.attempt_count != ordinal:
                return False
            await fail_analysis_job(
                session,
                owner_id=owner,
                report_id=report_id,
                job_id=job_id,
                expected_attempt_count=ordinal,
                failure_code=code,
                failure_message="Conversation analysis could not be completed.",
                retryable=retryable,
            )
            turn.status = "stale" if code == "stale_result" or turn.status == "stale" else "failed"
            turn.revision += 1
            conversation.revision += 1
        return True
    except (ConcurrencyConflict, ResourceNotFound):
        return False


async def _resolved(
    session: AsyncSession, captured: CapturedInput, caps: DatasetCapabilities
) -> dict[str, Any]:
    resolved: dict[str, Any] = {}
    for answer in captured.answers:
        question = await session.get(ConversationQuestion, answer.question_id)
        if (
            question is None
            or question.report_id != captured.report_id
            or question.owner_id != captured.owner_id
        ):
            raise ConcurrencyConflict("question provenance is unavailable")
        prior = await session.get(ConversationStep, question.step_id)
        if prior and prior.computation and "selection" in prior.computation:
            resolved["_prior_selection"] = prior.computation["selection"]
        value = answer.value
        if isinstance(value, (SingleChoice, MultiChoice)):
            catalog = (
                caps.campaigns
                if question.slot == "campaign"
                else ("impressions", "clicks", "spend", "leads", "ctr", "cpc", "cpm", "cpl")
                if question.slot == "metric"
                else ("none", "campaign", "week", "campaign_week")
            )
            by_id = {uuid5(question.id, label): label for label in catalog}
            identifiers = value.choice_ids if isinstance(value, MultiChoice) else [value.choice_id]
            if any(identifier not in by_id for identifier in identifiers):
                raise ConcurrencyConflict("choice provenance is stale")
            resolved[question.slot] = [by_id[identifier] for identifier in identifiers]
        elif isinstance(value, DateAnswer):
            resolved[question.slot] = {
                "start": value.start.isoformat(),
                "end": value.end.isoformat(),
            }
        elif isinstance(value, TextAnswer):
            resolved[question.slot] = value.text
    return resolved


async def _provider_call(
    sessions: async_sessionmaker[AsyncSession],
    owner: UUID,
    report_id: UUID,
    job_id: UUID,
    ordinal: int,
    revision: int,
    runner: ConversationRunner,
    phase: str,
    payload: str,
    request_digest: str,
) -> IntentExecution | NarrativeExecution:
    prompt = INTENT_PROMPT if phase == "intent" else NARRATIVE_PROMPT
    # Existing owner-scoped receipts retain bounded safe call provenance, including
    # pending/failed requests. They never contain customer text or provider payloads.
    trace: dict[str, Any] = {
        "phase": phase,
        "attempt": ordinal,
        "model_identifier": runner.model,
        "prompt_version": prompt,
        "schema_version": SCHEMA_VERSION,
        "request_digest": request_digest,
        "status": "pending",
    }
    async with transaction(sessions) as session:
        _, turn, step, job = await _locked(session, owner, report_id, job_id)
        await _fresh(session, owner, report_id, turn, step, job, ordinal, revision)
        record = await resolve_idempotency(
            session,
            principal_id=owner,
            operation="conversation-provider-" + phase,
            scope_kind="analysis_job",
            scope_id=job_id,
            raw_key=f"{ordinal}:{phase}",
            command_fingerprint=bytes.fromhex(request_digest),
        )
        if record.result_snapshot is not None:
            raise ConcurrencyConflict("provider call already registered")
        record.result_snapshot = json.dumps(trace, sort_keys=True)
    try:
        raw = (
            await runner.intent(payload, request_digest)
            if phase == "intent"
            else await runner.narrative(payload, request_digest)
        )
        execution = (
            IntentExecution.model_validate(raw)
            if phase == "intent"
            else NarrativeExecution.model_validate(raw)
        )
        if (
            execution.metadata.prompt_version != prompt
            or execution.metadata.request_digest != request_digest
        ):
            raise AnalysisExecutionFailure("invalid_structured_output", retryable=False)
        trace.update(status="completed", **execution.metadata.model_dump(mode="json"))
        return execution
    except Exception as error:
        failure = (
            error
            if isinstance(error, AnalysisExecutionFailure)
            else AnalysisExecutionFailure("provider_timeout")
            if isinstance(error, TimeoutError)
            else AnalysisExecutionFailure("invalid_structured_output", retryable=False)
            if isinstance(error, (ValueError, TypeError))
            else AnalysisExecutionFailure("provider_unavailable")
        )
        trace.update(
            status="failed",
            failure_code=failure.code,
        )
        if failure is error:
            raise
        raise failure from error
    finally:
        async with transaction(sessions) as session:
            record = await resolve_idempotency(
                session,
                principal_id=owner,
                operation="conversation-provider-" + phase,
                scope_kind="analysis_job",
                scope_id=job_id,
                raw_key=f"{ordinal}:{phase}",
                command_fingerprint=bytes.fromhex(request_digest),
            )
            await finalize_idempotency(
                session,
                record=record,
                result_type="conversation_provider_call",
                result_id=job_id,
                success_status=200,
                result_snapshot=json.dumps(trace, sort_keys=True),
            )


def _selection(selection: PlanSelection | None, resolved: dict[str, Any]) -> PlanSelection:
    data = dict(resolved.get("_prior_selection", {}))
    if selection:
        data.update(
            {
                key: value
                for key, value in selection.model_dump().items()
                if value is not None and (key != "comparison" or value)
            }
        )
    for slot, field in [("campaign", "campaigns"), ("metric", "measures"), ("date", "period")]:
        if slot in resolved:
            data[field] = resolved[slot]
    if "grouping" in resolved:
        data["grouping"] = resolved["grouping"][0]
    return PlanSelection.model_validate(data)


async def execute_conversation(
    sessions: async_sessionmaker[AsyncSession],
    owner: UUID,
    report_id: UUID,
    job_id: UUID,
    ordinal: int,
    runner: ConversationRunner,
) -> bool:
    claimed = False
    try:
        async with transaction(sessions) as session:
            _conversation, turn, step, job = await _locked(session, owner, report_id, job_id)
            claimed = await claim_analysis_job(
                session,
                owner_id=owner,
                report_id=report_id,
                job_id=job_id,
                expected_attempt_count=ordinal,
            )
            if not claimed:
                return False
            revision = turn.revision
            captured = await _fresh(session, owner, report_id, turn, step, job, ordinal)
            checkpoint = step.computation
        async with sessions() as session:
            rows = list(
                (
                    await session.scalars(
                        select(CanonicalRow)
                        .where(
                            CanonicalRow.dataset_id == captured.dataset_id,
                            CanonicalRow.report_id == report_id,
                            CanonicalRow.owner_id == owner,
                        )
                        .order_by(CanonicalRow.source_record_index)
                        .limit(1_000_001)
                    )
                ).all()
            )
            dataset = await session.get(CanonicalDataset, captured.dataset_id)
            if dataset is None or dataset.row_count != len(rows):
                raise ConcurrencyConflict("canonical row count differs")
            caps = capabilities(rows, captured)
            resolved = await _resolved(session, captured, caps)
        questions = []
        document: dict[str, Any]
        if checkpoint and "computation" in checkpoint:
            computation = Computation.model_validate(checkpoint["computation"])
            if computation.provenance != captured:
                raise ConcurrencyConflict("checkpoint input differs")
            intent_call = checkpoint["intent_call"]
        else:
            payload, request_digest = bounded_payload(
                {
                    "request": captured.request,
                    "answers": {
                        key: value for key, value in resolved.items() if not key.startswith("_")
                    },
                    "unresolved_intent": resolved.get("_prior_selection"),
                    "period": captured.period.model_dump(mode="json"),
                    "fields": sorted(caps.fields),
                    "campaigns": list(caps.campaigns) if len(caps.campaigns) <= 20 else [],
                    "campaign_count": len(caps.campaigns),
                    "catalog_complete": len(caps.campaigns) <= 20,
                    "currencies": list(caps.currencies),
                    "previous_plan": captured.context_plan.model_dump(mode="json")
                    if captured.context_plan
                    else None,
                }
            )
            executed = await _provider_call(
                sessions,
                owner,
                report_id,
                job_id,
                ordinal,
                revision,
                runner,
                "intent",
                payload,
                request_digest,
            )
            assert isinstance(executed, IntentExecution)
            directive, intent_call = executed.directive, executed.metadata.model_dump(mode="json")
            selection = _selection(directive.selection, resolved)
            planned = resolve_plan(selection, caps, captured.context_plan)
            if directive.kind == "needs_data_review":
                document = {
                    "plan": None,
                    "cells": [],
                    "limitations": [
                        "Review or replace the CSV, validate mapping and explicitly confirm it."
                    ],
                    "calls": [intent_call],
                }
                outcome = "needs_data_review"
            elif directive.kind == "unsupported" or isinstance(planned, Unsupported):
                alternatives = available_measures(caps)
                document = {
                    "plan": None,
                    "cells": [],
                    "limitations": [
                        "ROAS is unsupported because revenue is absent from the canonical contract."
                        if "roas" in captured.request.lower()
                        else "Unsupported operation or measure. Missing inputs cannot be invented."
                    ],
                    "alternatives": alternatives,
                    "calls": [intent_call],
                }
                outcome = "unsupported"
            else:
                pending = (
                    planned.unresolved_slots
                    if isinstance(planned, Clarification)
                    else [slot for slot in directive.unresolved_slots if slot.slot not in resolved]
                    if directive.kind == "clarification"
                    else []
                )
                if directive.kind == "clarification":
                    supplied = {slot.slot: slot for slot in directive.unresolved_slots}
                    pending = [supplied.get(slot.slot, slot) for slot in pending]
                if directive.kind == "clarification" and not pending:
                    if not isinstance(planned, Ready):
                        raise AnalysisExecutionFailure("invalid_structured_output", retryable=False)
                # Missing canonical measures yield unavailable cells, never invented inputs.
                if (
                    isinstance(planned, Ready)
                    and selection.measures
                    and any(
                        measure in {"cpl", "cpc", "cpm", "ctr"} for measure in selection.measures
                    )
                ):
                    pending = [slot for slot in pending if slot.slot != "metric"]
                if any(slot.slot in resolved for slot in pending):
                    raise AnalysisExecutionFailure("invalid_structured_output", retryable=False)
                for slot in pending:
                    minimum = max(
                        slot.minimum_selections,
                        2
                        if slot.slot == "campaign" and selection.operation == "campaign_comparison"
                        else 1,
                    )
                    if slot.slot == "campaign" and len(caps.campaigns) < minimum:
                        document = {
                            "plan": None,
                            "cells": [],
                            "limitations": [
                                "This dataset has too few distinct campaigns for comparison."
                            ],
                            "alternatives": available_measures(caps),
                            "calls": [intent_call],
                        }
                        outcome = "unsupported"
                        break
                    prompts = {
                        "campaign": "Which dataset campaigns should be analyzed?",
                        "metric": "Which supported measures should be analyzed?",
                        "date": "Which inclusive date range should be analyzed?",
                        "comparison_ranges": "Which two non-overlapping ranges should be compared?",
                        "grouping": "How should the data be grouped?",
                        "scope_reduction": "How should the requested scope be narrowed?",
                        "intent": "What analysis should this request perform?",
                    }
                    answer_kind = (
                        "single_choice"
                        if slot.slot == "grouping"
                        else "date_range"
                        if slot.slot == "date"
                        else "text"
                        if slot.slot in {"scope_reduction", "intent", "comparison_ranges"}
                        else "multi_choice"
                        if minimum > 1 or slot.answer_kind not in {"single_choice", "multi_choice"}
                        else slot.answer_kind
                    )
                    questions.append(
                        ConversationQuestion(
                            id=uuid4(),
                            owner_id=owner,
                            report_id=report_id,
                            turn_id=step.turn_id,
                            step_id=step.id,
                            slot=slot.slot,
                            answer_kind=answer_kind,
                            prompt=prompts[slot.slot],
                            reason="This choice is unresolved for the current confirmed dataset.",
                            constraints_document={
                                "minimum_selections": minimum,
                                "maximum_selections": max(minimum, slot.maximum_selections),
                            },
                        )
                    )
                else:
                    if questions:
                        document, outcome = (
                            {
                                "selection": selection.model_dump(mode="json"),
                                "intent_call": intent_call,
                            },
                            "questions",
                        )
                    else:
                        if not isinstance(planned, Ready):
                            raise AnalysisExecutionFailure(
                                "invalid_structured_output", retryable=False
                            )
                        computation = compute(planned.plan, rows, captured)
                        document, outcome = {}, "results"
            if outcome == "results":
                async with transaction(sessions) as session:
                    _, turn, current_step, job = await _locked(session, owner, report_id, job_id)
                    await _fresh(
                        session, owner, report_id, turn, current_step, job, ordinal, revision
                    )
                    if current_step.computation is None:
                        current_step.computation = {
                            "computation": computation.model_dump(mode="json"),
                            "intent_call": intent_call,
                        }
        if checkpoint and "computation" in checkpoint:
            outcome = "results"
        if outcome == "results":
            payload, request_digest, allowed = narrative_projection(computation)
            narrated = await _provider_call(
                sessions,
                owner,
                report_id,
                job_id,
                ordinal,
                revision,
                runner,
                "narrative",
                payload,
                request_digest,
            )
            assert isinstance(narrated, NarrativeExecution)
            narrative = validate_narrative(narrated, computation, allowed)
            document = computation.model_dump(mode="json") | {
                "narrative": narrative.model_dump(mode="json"),
                "calls": [intent_call, narrated.metadata.model_dump(mode="json")],
            }
            if any(
                cell.outcome.status == "unavailable" and cell.outcome.reason == "missing_input"
                for cell in computation.cells
            ):
                document["alternatives"] = [
                    measure
                    for measure in available_measures(caps)
                    if measure not in computation.plan.measures
                ]
                document["limitations"] = [
                    *computation.limitations,
                    "Replace the CSV, validate its mapping and explicitly confirm "
                    "missing inputs before analysis.",
                ]
        async with transaction(sessions) as session:
            conversation, turn, current_step, job = await _locked(session, owner, report_id, job_id)
            await _fresh(session, owner, report_id, turn, current_step, job, ordinal, revision)
            if outcome == "questions":
                session.add_all(questions)
                if current_step.computation is None:
                    current_step.computation = document
                content, kind, turn.status = (
                    "\n".join(question.prompt for question in questions),
                    "question",
                    "awaiting_answer",
                )
            else:
                session.add(
                    ConversationResult(
                        owner_id=owner,
                        report_id=report_id,
                        turn_id=turn.id,
                        step_id=current_step.id,
                        job_id=job_id,
                        dataset_id=captured.dataset_id,
                        outcome=outcome,
                        document=document,
                        content_hash=digest(document),
                    )
                )
                content, kind, turn.status = (
                    "Analysis completed. Review the dataset-bound results and limitations.",
                    "result",
                    "completed",
                )
            session.add(
                ConversationMessage(
                    owner_id=owner,
                    report_id=report_id,
                    turn_id=turn.id,
                    step_id=current_step.id,
                    ordinal=conversation.next_message_ordinal,
                    role="assistant",
                    kind=kind,
                    content=content,
                )
            )
            conversation.next_message_ordinal += 1
            conversation.revision += 1
            turn.revision += 1
            job.state = "succeeded"
            attempt = await session.scalar(
                select(AnalysisJobAttempt).where(
                    AnalysisJobAttempt.job_id == job_id,
                    AnalysisJobAttempt.attempt_ordinal == ordinal,
                    AnalysisJobAttempt.owner_id == owner,
                    AnalysisJobAttempt.report_id == report_id,
                )
            )
            assert attempt is not None and attempt.state == "running"
            attempt.state, attempt.finished_at = "succeeded", datetime.now(UTC)
        return True
    except Exception as error:
        if not claimed:
            return False
        if isinstance(error, AnalysisExecutionFailure):
            code, retryable = error.code, error.retryable
        elif isinstance(error, ConcurrencyConflict):
            code, retryable = "stale_result", False
        elif isinstance(error, ContextBudgetExceeded):
            code, retryable = "provider_unavailable", False
        elif isinstance(error, (ValueError, TypeError)):
            code, retryable = "invalid_structured_output", False
        else:
            code, retryable = "provider_unavailable", True
        return await fail_conversation(sessions, owner, report_id, job_id, ordinal, code, retryable)
