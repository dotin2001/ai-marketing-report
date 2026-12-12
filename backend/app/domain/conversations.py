"""Report-first locking, immutable accepted commands and inert conversation reads."""

from __future__ import annotations

import base64
import hmac
import json
from datetime import UTC, datetime
from hashlib import sha256
from typing import Any, Literal, cast
from uuid import UUID, uuid4, uuid5

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.conversation_schemas import (
    AnswerTurn,
    Choice,
    CommandReceipt,
    ConversationDetail,
    CreateTurn,
    MessagePublic,
    ResultPublic,
    RetryTurn,
    StepPublic,
    TurnCommand,
    TurnDetail,
    TurnSummary,
)
from app.api.report_schemas import Page
from app.conversation.contracts import AnalysisPlan, Answer, CapturedInput, Period, Question
from app.db.conversation_models import (
    ConversationAnswer,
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
    CanonicalRow,
    ConfirmedImport,
    DraftObjective,
    IdempotencyRecord,
    ImportConfiguration,
    ImportValidation,
    Report,
    ReportDraft,
    ReportSource,
)
from app.db.repositories import (
    ConcurrencyConflict,
    finalize_idempotency,
    resolve_idempotency,
    retry_analysis_job,
)
from app.db.session import transaction
from app.domain.analysis_jobs import (
    Publisher,
    _detail,
    current_analysis_input,
    dispatch_analysis_attempt,
    publish_analysis_attempt,
)
from app.domain.assets import ResourceNotFound
from app.domain.reports import InvalidCursor, validate_idempotency_key


class ConversationConflict(Exception):
    def __init__(self, code: str) -> None:
        self.code = code


class InvalidAnswer(Exception):
    """No accepted state may survive an invalid question-set command."""

    def __init__(self, field: Literal["answers", "request"] = "answers") -> None:
        self.field = field


def digest(value: Any) -> bytes:
    return sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    ).digest()


def turn_summary(turn: ConversationTurn) -> TurnSummary:
    return TurnSummary.model_validate(turn, from_attributes=True)


async def report_for_conversation(
    session: AsyncSession, owner: UUID, report_id: UUID, *, lock: bool = False
) -> Report:
    query = select(Report).where(
        Report.id == report_id, Report.owner_id == owner, Report.removed_at.is_(None)
    )
    report = await session.scalar(query.with_for_update() if lock else query)
    if report is None:
        raise ResourceNotFound
    return report


async def captured_input(
    session: AsyncSession, report: Report, revision: int, request: str
) -> CapturedInput:
    try:
        draft, dataset, metrics, identity = await current_analysis_input(session, report, revision)
    except ConcurrencyConflict:
        raise ConversationConflict("stale_input") from None
    source = await session.get(ReportSource, dataset.source_id)
    confirmation = await session.get(ConfirmedImport, dataset.confirmation_id)
    configuration = (
        await session.get(ImportConfiguration, confirmation.configuration_id)
        if confirmation
        else None
    )
    validation = (
        await session.get(ImportValidation, confirmation.validation_id) if confirmation else None
    )
    if (
        source is None
        or source.source_type != "csv"
        or source.id != report.current_source_id
        or confirmation is None
        or configuration is None
        or configuration.current_revision != confirmation.revision
        or validation is None
        or validation.period_revision != report.period_revision
        or validation.source_checksum != source.checksum_sha256
        or confirmation.canonical_data_identity != dataset.canonical_data_identity
        or dataset.period_start != report.period_start
        or dataset.period_end != report.period_end
    ):
        raise ConversationConflict("stale_input")
    return CapturedInput(
        report_id=report.id,
        owner_id=report.owner_id,
        source_id=source.id,
        source_checksum=source.checksum_sha256.hex(),
        dataset_id=dataset.id,
        confirmation_id=confirmation.id,
        canonical_data_identity=dataset.canonical_data_identity.hex(),
        configuration_id=configuration.id,
        configuration_revision=confirmation.revision,
        normalization_policy_version=dataset.normalization_policy_version,
        period_revision=report.period_revision,
        period=Period(start=report.period_start, end=report.period_end),
        metric_result_set_id=metrics.id,
        draft_id=draft.id,
        draft_revision=draft.revision,
        objectives_revision=draft.objectives_revision,
        semantic_input_identity=identity.hex(),
        request=request,
    )


class ConversationServices:
    def __init__(
        self,
        sessions: async_sessionmaker[AsyncSession],
        cursor_secret: str,
        publisher: Publisher = publish_analysis_attempt,
    ) -> None:
        self.sessions, self.secret, self.publisher = sessions, cursor_secret.encode(), publisher

    async def authorize(self, owner: UUID, report_id: UUID) -> None:
        async with self.sessions() as session:
            await report_for_conversation(session, owner, report_id)

    async def _turn(self, session: AsyncSession, report: Report, turn_id: UUID) -> ConversationTurn:
        turn = await session.scalar(
            select(ConversationTurn).where(
                ConversationTurn.id == turn_id,
                ConversationTurn.report_id == report.id,
                ConversationTurn.owner_id == report.owner_id,
            )
        )
        if turn is None:
            raise ResourceNotFound
        return turn

    async def _conversation(
        self, session: AsyncSession, report: Report
    ) -> ReportConversation | None:
        return await session.scalar(
            select(ReportConversation).where(
                ReportConversation.report_id == report.id,
                ReportConversation.owner_id == report.owner_id,
            )
        )

    async def detail(self, owner: UUID, report_id: UUID) -> ConversationDetail:
        async with self.sessions() as session:
            await session.connection(execution_options={"isolation_level": "REPEATABLE READ"})
            report = await report_for_conversation(session, owner, report_id)
            conversation = await self._conversation(session, report)
            draft = await session.scalar(
                select(ReportDraft).where(
                    ReportDraft.report_id == report.id,
                    ReportDraft.owner_id == owner,
                    ReportDraft.is_active.is_(True),
                )
            )
            ready = False
            if draft:
                try:
                    await captured_input(session, report, draft.revision, "Read readiness")
                    ready = True
                except ConversationConflict:
                    pass
            active = await session.scalar(
                select(ConversationTurn).where(
                    ConversationTurn.report_id == report.id,
                    ConversationTurn.owner_id == owner,
                    ConversationTurn.status.in_(["processing", "awaiting_answer"]),
                )
            )
            context = await self._latest_context(session, report)
            return ConversationDetail(
                report_id=report.id,
                session_id=report.id,
                revision=conversation.revision if conversation else 0,
                current_dataset_id=report.current_dataset_id if ready else None,
                readiness="ready" if ready else "needs_data_review",
                active_turn=turn_summary(active) if active else None,
                latest_context_turn_id=context.id if context else None,
            )

    async def _latest_context(
        self, session: AsyncSession, report: Report
    ) -> ConversationTurn | None:
        return await session.scalar(
            select(ConversationTurn)
            .join(ConversationResult, ConversationResult.turn_id == ConversationTurn.id)
            .where(
                ConversationTurn.report_id == report.id,
                ConversationTurn.owner_id == report.owner_id,
                ConversationTurn.dataset_id == report.current_dataset_id,
                ConversationTurn.status == "completed",
                ConversationResult.outcome == "results",
            )
            .order_by(ConversationTurn.created_at.desc(), ConversationTurn.id.desc())
            .limit(1)
        )

    def _cursor(self, scope: dict[str, str], boundary: int | str) -> str:
        payload = json.dumps(
            {
                "scope": scope,
                "boundary": boundary,
                "expires": int(datetime.now(UTC).timestamp()) + 86400,
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
        return (
            base64.urlsafe_b64encode(payload + hmac.digest(self.secret, payload, "sha256"))
            .decode()
            .rstrip("=")
        )

    def _boundary(self, scope: dict[str, str], cursor: str) -> int | str:
        try:
            if len(cursor) > 2048:
                raise ValueError
            raw = base64.b64decode(cursor + "=" * (-len(cursor) % 4), altchars=b"-_", validate=True)
            if base64.urlsafe_b64encode(raw).decode().rstrip("=") != cursor:
                raise ValueError
            payload, signature = raw[:-32], raw[-32:]
            body = json.loads(payload)
            if (
                not hmac.compare_digest(signature, hmac.digest(self.secret, payload, "sha256"))
                or body["scope"] != scope
                or body["expires"] <= int(datetime.now(UTC).timestamp())
            ):
                raise ValueError
            boundary = body["boundary"]
            if type(boundary) not in (int, str):
                raise ValueError
            return cast(int | str, boundary)
        except (ValueError, KeyError, TypeError, UnicodeError):
            raise InvalidCursor from None

    async def messages(
        self, owner: UUID, report_id: UUID, limit: int = 25, cursor: str | None = None
    ) -> tuple[list[MessagePublic], Page]:
        async with self.sessions() as session:
            await report_for_conversation(session, owner, report_id)
            scope = {
                "owner": str(owner),
                "report": str(report_id),
                "route": "messages",
                "order": "ordinal:asc",
            }
            boundary = self._boundary(scope, cursor) if cursor else 0
            if type(boundary) is not int or boundary < 0:
                raise InvalidCursor
            rows = list(
                (
                    await session.scalars(
                        select(ConversationMessage)
                        .where(
                            ConversationMessage.owner_id == owner,
                            ConversationMessage.report_id == report_id,
                            ConversationMessage.ordinal > boundary,
                        )
                        .order_by(ConversationMessage.ordinal)
                        .limit(limit + 1)
                    )
                ).all()
            )
            selected = rows[:limit]
            return [
                MessagePublic.model_validate(row, from_attributes=True) for row in selected
            ], Page(
                limit=limit,
                has_more=len(rows) > limit,
                next_cursor=self._cursor(scope, selected[-1].ordinal)
                if len(rows) > limit
                else None,
            )

    async def _questions(
        self, session: AsyncSession, step: ConversationStep
    ) -> list[ConversationQuestion]:
        return list(
            (
                await session.scalars(
                    select(ConversationQuestion)
                    .where(
                        ConversationQuestion.step_id == step.id,
                        ConversationQuestion.owner_id == step.owner_id,
                        ConversationQuestion.report_id == step.report_id,
                    )
                    .order_by(ConversationQuestion.slot)
                )
            ).all()
        )

    async def turn(self, owner: UUID, report_id: UUID, turn_id: UUID) -> TurnDetail:
        async with self.sessions() as session:
            # A worker can commit between these related reads. Keep the turn,
            # job, attempts and immutable output in one coherent snapshot.
            await session.connection(execution_options={"isolation_level": "REPEATABLE READ"})
            report = await report_for_conversation(session, owner, report_id)
            turn = await self._turn(session, report, turn_id)
            steps = list(
                (
                    await session.scalars(
                        select(ConversationStep)
                        .where(
                            ConversationStep.turn_id == turn.id,
                            ConversationStep.report_id == report.id,
                            ConversationStep.owner_id == owner,
                        )
                        .order_by(ConversationStep.ordinal)
                    )
                ).all()
            )
            views = []
            for step in steps:
                job = await session.scalar(
                    select(AnalysisJob).where(
                        AnalysisJob.conversation_step_id == step.id,
                        AnalysisJob.owner_id == owner,
                        AnalysisJob.report_id == report.id,
                    )
                )
                assert job is not None
                questions = await self._questions(session, step)
                answers = list(
                    (
                        await session.scalars(
                            select(ConversationAnswer).where(
                                ConversationAnswer.question_id.in_([q.id for q in questions]),
                                ConversationAnswer.owner_id == owner,
                                ConversationAnswer.report_id == report.id,
                            )
                        )
                    ).all()
                )
                result = await session.scalar(
                    select(ConversationResult).where(
                        ConversationResult.step_id == step.id,
                        ConversationResult.owner_id == owner,
                        ConversationResult.report_id == report.id,
                    )
                )
                views.append(
                    StepPublic(
                        id=step.id,
                        ordinal=step.ordinal,
                        question_set_revision=step.question_set_revision,
                        questions=[
                            Question(
                                id=q.id,
                                slot=q.slot,
                                answer_kind=q.answer_kind,
                                reason=q.reason,
                                prompt=q.prompt,
                                **q.constraints_document,
                            )
                            for q in questions
                        ],
                        answers=[Answer(question_id=a.question_id, value=a.value) for a in answers],
                        job=await _detail(session, job),
                        result=ResultPublic(
                            id=result.id,
                            dataset_id=result.dataset_id,
                            outcome=result.outcome,
                            plan=result.document.get("plan"),
                            cells=result.document.get("cells", []),
                            limitations=result.document.get("limitations", []),
                            content_hash=result.content_hash.hex(),
                            created_at=result.created_at,
                            narrative=result.document.get("narrative"),
                            views=result.document.get("views", []),
                            calls=result.document.get("calls", []),
                            numeric_source_hash=result.document.get("numeric_source_hash"),
                            alternatives=result.document.get("alternatives", []),
                        )
                        if result
                        else None,
                    )
                )
            current = next((s for s in steps if s.id == turn.latest_step_id), None)
            return TurnDetail(
                **turn_summary(turn).model_dump(),
                context_turn_id=turn.context_turn_id,
                question_set_id=current.id
                if current and turn.status == "awaiting_answer"
                else None,
                question_set_revision=current.question_set_revision
                if current and turn.status == "awaiting_answer"
                else None,
                steps=views,
            )

    async def _choice_labels(
        self,
        session: AsyncSession,
        turn: ConversationTurn,
        question: ConversationQuestion,
        *,
        search: str | None = None,
        boundary: str = "",
        limit: int | None = None,
    ) -> list[str]:
        if question.slot == "campaign":
            label = CanonicalRow.campaign_name.collate("C")
            query = select(label).where(
                CanonicalRow.owner_id == turn.owner_id,
                CanonicalRow.report_id == turn.report_id,
                CanonicalRow.dataset_id == turn.dataset_id,
                label > boundary,
            )
            if search:
                query = query.where(CanonicalRow.campaign_name.startswith(search, autoescape=True))
            query = query.distinct().order_by(label)
            if limit is not None:
                query = query.limit(limit)
            return list((await session.scalars(query)).all())
        catalog = {
            "metric": ["impressions", "clicks", "spend", "leads", "ctr", "cpc", "cpm", "cpl"],
            "grouping": ["none", "campaign", "week", "campaign_week"],
            "scope_reduction": ["shorter_period", "fewer_campaigns", "fewer_measures"],
        }.get(question.slot, [])
        return [
            label
            for label in sorted(catalog)
            if label > boundary and (not search or label.startswith(search))
        ][:limit]

    async def choices(
        self,
        owner: UUID,
        report_id: UUID,
        turn_id: UUID,
        question_id: UUID,
        limit: int = 25,
        cursor: str | None = None,
        search: str | None = None,
    ) -> tuple[list[Choice], Page]:
        async with self.sessions() as session:
            report = await report_for_conversation(session, owner, report_id)
            turn = await self._turn(session, report, turn_id)
            question = await session.scalar(
                select(ConversationQuestion).where(
                    ConversationQuestion.id == question_id,
                    ConversationQuestion.turn_id == turn.id,
                    ConversationQuestion.owner_id == owner,
                    ConversationQuestion.report_id == report_id,
                )
            )
            if question is None:
                raise ResourceNotFound
            scope = {
                "owner": str(owner),
                "report": str(report_id),
                "turn": str(turn.id),
                "question": str(question.id),
                "dataset": str(turn.dataset_id),
                "route": "choices",
                "order": "label:C:asc",
                "search": search or "",
            }
            boundary = self._boundary(scope, cursor) if cursor else ""
            if not isinstance(boundary, str):
                raise InvalidCursor
            labels = await self._choice_labels(
                session, turn, question, search=search, boundary=boundary, limit=limit + 1
            )
            return [
                Choice(id=uuid5(question.id, label), label=label) for label in labels[:limit]
            ], Page(
                limit=limit,
                has_more=len(labels) > limit,
                next_cursor=self._cursor(scope, labels[limit - 1]) if len(labels) > limit else None,
            )

    async def _append(
        self,
        session: AsyncSession,
        conversation: ReportConversation,
        turn: ConversationTurn,
        step: ConversationStep,
        role: str,
        kind: str,
        content: str,
    ) -> None:
        session.add(
            ConversationMessage(
                owner_id=turn.owner_id,
                report_id=turn.report_id,
                turn_id=turn.id,
                step_id=step.id,
                ordinal=conversation.next_message_ordinal,
                role=role,
                kind=kind,
                content=content,
            )
        )
        conversation.next_message_ordinal += 1

    async def _receipt(
        self,
        session: AsyncSession,
        owner: UUID,
        report_id: UUID,
        operation: str,
        key: str,
        fingerprint: bytes,
    ) -> tuple[IdempotencyRecord, CommandReceipt | None]:
        record = await resolve_idempotency(
            session,
            principal_id=owner,
            operation=operation,
            scope_kind="report",
            scope_id=report_id,
            raw_key=key,
            command_fingerprint=fingerprint,
        )
        if record.result_snapshot:
            return record, CommandReceipt.model_validate_json(record.result_snapshot)
        equivalent = await session.scalar(
            select(IdempotencyRecord)
            .where(
                IdempotencyRecord.principal_id == owner,
                IdempotencyRecord.scope_kind == "report",
                IdempotencyRecord.scope_id == report_id,
                IdempotencyRecord.operation == operation,
                IdempotencyRecord.command_fingerprint == fingerprint,
                IdempotencyRecord.result_snapshot.is_not(None),
            )
            .order_by(IdempotencyRecord.created_at)
            .limit(1)
        )
        if equivalent and equivalent.result_snapshot:
            receipt = CommandReceipt.model_validate_json(equivalent.result_snapshot)
            await self._finalize(session, record, receipt)
            return record, receipt
        return record, None

    async def _finalize(
        self, session: AsyncSession, record: IdempotencyRecord, receipt: CommandReceipt
    ) -> None:
        await finalize_idempotency(
            session,
            record=record,
            result_type="conversation_turn",
            result_id=receipt.turn_id,
            success_status=200 if record.operation == "conversation-abandon" else 202,
            result_snapshot=receipt.model_dump_json(),
        )

    async def _step(
        self,
        session: AsyncSession,
        conversation: ReportConversation,
        turn: ConversationTurn,
        captured: CapturedInput,
        fingerprint: bytes,
        ordinal: int,
    ) -> tuple[ConversationStep, AnalysisJob]:
        step = ConversationStep(
            id=uuid4(),
            owner_id=turn.owner_id,
            report_id=turn.report_id,
            turn_id=turn.id,
            dataset_id=turn.dataset_id,
            ordinal=ordinal,
            accepted_turn_revision=turn.revision,
            command_digest=fingerprint,
            input_document=captured.model_dump(mode="json"),
        )
        session.add(step)
        await session.flush()
        job = AnalysisJob(
            id=uuid4(),
            owner_id=turn.owner_id,
            report_id=turn.report_id,
            execution_kind="conversation",
            conversation_step_id=step.id,
            semantic_input_identity=digest({"step": str(step.id), "input": step.input_document}),
            dataset_id=captured.dataset_id,
            metric_result_set_id=captured.metric_result_set_id,
            draft_id=captured.draft_id,
            draft_revision=captured.draft_revision,
            objectives_revision=captured.objectives_revision,
        )
        session.add(job)
        await session.flush()
        session.add(
            AnalysisJobAttempt(
                owner_id=turn.owner_id,
                report_id=turn.report_id,
                job_id=job.id,
                attempt_ordinal=1,
                state="queued",
                queued_at=datetime.now(UTC),
            )
        )
        turn.latest_step_id, turn.status = step.id, "processing"
        return step, job

    def _accepted(
        self, conversation: ReportConversation, turn: ConversationTurn, job: AnalysisJob
    ) -> CommandReceipt:
        assert turn.latest_step_id is not None
        return CommandReceipt(
            id=uuid4(),
            report_id=turn.report_id,
            turn_id=turn.id,
            step_id=turn.latest_step_id,
            job_id=job.id,
            conversation_revision=conversation.revision,
            turn_revision=turn.revision,
            attempt_count=job.attempt_count,
        )

    def _dispatch(self, owner: UUID, receipt: CommandReceipt) -> None:
        dispatch_analysis_attempt(
            self.publisher, owner, receipt.report_id, receipt.job_id, receipt.attempt_count
        )

    async def create(
        self, owner: UUID, report_id: UUID, command: CreateTurn, key: str
    ) -> tuple[CommandReceipt, bool]:
        fingerprint = digest(command.model_dump(mode="json"))
        async with transaction(self.sessions) as session:
            report = await report_for_conversation(session, owner, report_id, lock=True)
            validate_idempotency_key(key)
            record, replay = await self._receipt(
                session, owner, report_id, "conversation-create", key, fingerprint
            )
            if replay:
                return replay, True
            explicit_context = (
                await self._turn(session, report, command.context_turn_id)
                if command.context_turn_id
                else None
            )
            conversation = await self._conversation(session, report)
            if (
                conversation.revision if conversation else 0
            ) != command.expected_conversation_revision:
                raise ConversationConflict("revision_conflict")
            active = await session.scalar(
                select(ConversationTurn.id).where(
                    ConversationTurn.report_id == report_id,
                    ConversationTurn.owner_id == owner,
                    ConversationTurn.status.in_(["processing", "awaiting_answer"]),
                )
            )
            if active:
                raise ConversationConflict("lifecycle_conflict")
            captured = await captured_input(
                session, report, command.expected_draft_revision, command.request
            )
            if (
                captured.dataset_id != command.dataset_id
                or captured.canonical_data_identity != command.canonical_data_identity
            ):
                raise ConversationConflict("stale_input")
            if conversation is None:
                objectives = list(
                    (
                        await session.scalars(
                            select(DraftObjective.content)
                            .where(
                                DraftObjective.draft_id == captured.draft_id,
                                DraftObjective.owner_id == owner,
                                DraftObjective.report_id == report_id,
                            )
                            .order_by(DraftObjective.ordinal)
                        )
                    ).all()
                )
                # The submitted complete text is the owner's explicit selection.
                # Do not pick the first objective or combine several implicitly.
                if command.request not in objectives:
                    raise InvalidAnswer("request")
                conversation = ReportConversation(
                    report_id=report_id, owner_id=owner, revision=1, next_message_ordinal=1
                )
                session.add(conversation)
            else:
                conversation.revision += 1
            context = (
                explicit_context
                if explicit_context is not None
                else await self._latest_context(session, report)
            )
            if context:
                if context.dataset_id != captured.dataset_id or context.status != "completed":
                    raise ConversationConflict("stale_input")
                result = await session.scalar(
                    select(ConversationResult)
                    .where(
                        ConversationResult.turn_id == context.id,
                        ConversationResult.outcome == "results",
                        ConversationResult.report_id == report_id,
                        ConversationResult.owner_id == owner,
                    )
                    .order_by(ConversationResult.created_at.desc())
                    .limit(1)
                )
                if result is None or not result.document.get("plan"):
                    raise ConversationConflict("stale_input")
                captured = captured.model_copy(
                    update={
                        "context_turn_id": context.id,
                        "context_plan": AnalysisPlan.model_validate(result.document["plan"]),
                    }
                )
                captured = CapturedInput.model_validate(captured.model_dump())
            await session.flush()
            turn = ConversationTurn(
                id=uuid4(),
                owner_id=owner,
                report_id=report_id,
                revision=1,
                request=command.request,
                command_digest=fingerprint,
                dataset_id=captured.dataset_id,
                metric_result_set_id=captured.metric_result_set_id,
                draft_id=captured.draft_id,
                context_turn_id=context.id if context else None,
            )
            session.add(turn)
            await session.flush()
            step, job = await self._step(session, conversation, turn, captured, fingerprint, 1)
            await self._append(
                session, conversation, turn, step, "user", "request", command.request
            )
            receipt = self._accepted(conversation, turn, job)
            await self._finalize(session, record, receipt)
        self._dispatch(owner, receipt)
        return receipt, False

    async def mutate(
        self,
        owner: UUID,
        report_id: UUID,
        turn_id: UUID,
        command: AnswerTurn | RetryTurn | TurnCommand,
        key: str,
        operation: str,
    ) -> tuple[CommandReceipt, bool]:
        payload = command.model_dump(mode="json")
        if isinstance(command, AnswerTurn):
            payload["answers"] = sorted(
                payload["answers"], key=lambda answer: answer["question_id"]
            )
            for answer in payload["answers"]:
                if answer["value"]["kind"] == "multi_choice":
                    answer["value"]["choice_ids"].sort()
        fingerprint = digest({"turn_id": str(turn_id), "command": payload})
        async with transaction(self.sessions) as session:
            report = await report_for_conversation(session, owner, report_id, lock=True)
            turn = await self._turn(session, report, turn_id)
            validate_idempotency_key(key)
            record, replay = await self._receipt(
                session, owner, report_id, "conversation-" + operation, key, fingerprint
            )
            if replay:
                return replay, True
            if isinstance(command, AnswerTurn):
                for answer in command.answers:
                    question_owner = await session.scalar(
                        select(ConversationQuestion.id).where(
                            ConversationQuestion.id == answer.question_id,
                            ConversationQuestion.turn_id == turn.id,
                            ConversationQuestion.report_id == report.id,
                            ConversationQuestion.owner_id == owner,
                        )
                    )
                    if question_owner is None:
                        raise ResourceNotFound
            conversation = await self._conversation(session, report)
            assert conversation is not None
            if (
                conversation.revision != command.expected_conversation_revision
                or turn.revision != command.expected_turn_revision
            ):
                raise ConversationConflict("revision_conflict")
            step = await session.get(ConversationStep, turn.latest_step_id)
            assert step is not None
            job = await session.scalar(
                select(AnalysisJob).where(
                    AnalysisJob.conversation_step_id == step.id,
                    AnalysisJob.report_id == report_id,
                    AnalysisJob.owner_id == owner,
                )
            )
            assert job is not None
            if operation == "abandon":
                if turn.status not in {"awaiting_answer", "failed", "stale"}:
                    raise ConversationConflict("lifecycle_conflict")
                turn.status = "abandoned"
                await self._append(
                    session,
                    conversation,
                    turn,
                    step,
                    "assistant",
                    "notice",
                    "The request was abandoned.",
                )
            else:
                captured = CapturedInput.model_validate(step.input_document)
                current = await captured_input(
                    session, report, captured.draft_revision, turn.request
                )
                if current.semantic_input_identity != captured.semantic_input_identity:
                    raise ConversationConflict("stale_input")
                if isinstance(command, AnswerTurn):
                    if (
                        turn.status != "awaiting_answer"
                        or command.question_set_id != step.id
                        or command.question_set_revision != step.question_set_revision
                    ):
                        raise ConversationConflict("revision_conflict")
                    questions = await self._questions(session, step)
                    if {q.id for q in questions} != {a.question_id for a in command.answers}:
                        raise InvalidAnswer
                    for question in questions:
                        answer = next(a for a in command.answers if a.question_id == question.id)
                        if answer.value.kind != question.answer_kind:
                            raise InvalidAnswer
                        value = answer.value.model_dump(mode="json")
                        if answer.value.kind in {"single_choice", "multi_choice"}:
                            chosen = (
                                [value["choice_id"]]
                                if answer.value.kind == "single_choice"
                                else value["choice_ids"]
                            )
                            allowed = {
                                str(uuid5(question.id, label))
                                for label in await self._choice_labels(session, turn, question)
                            }
                            constraints = question.constraints_document
                            if not set(chosen) <= allowed or not constraints.get(
                                "minimum_selections", 1
                            ) <= len(chosen) <= constraints.get("maximum_selections", 20):
                                raise InvalidAnswer
                        if answer.value.kind == "date_range" and (
                            answer.value.start < captured.period.start
                            or answer.value.end > captured.period.end
                        ):
                            raise InvalidAnswer
                        session.add(
                            ConversationAnswer(
                                owner_id=owner,
                                report_id=report_id,
                                turn_id=turn.id,
                                question_id=question.id,
                                value=value,
                            )
                        )
                    turn.revision += 1
                    captured = captured.model_copy(
                        update={"answers": [*captured.answers, *command.answers]}
                    )
                    step, job = await self._step(
                        session, conversation, turn, captured, fingerprint, step.ordinal + 1
                    )
                    await self._append(
                        session,
                        conversation,
                        turn,
                        step,
                        "user",
                        "answer",
                        "Submitted answers to the outstanding clarification questions.",
                    )
                elif isinstance(command, RetryTurn):
                    if command.step_id != step.id:
                        raise ResourceNotFound
                    if turn.status != "failed":
                        raise ConversationConflict("job_not_retryable")
                    active_turn = await session.scalar(
                        select(ConversationTurn.id).where(
                            ConversationTurn.report_id == report_id,
                            ConversationTurn.owner_id == owner,
                            ConversationTurn.id != turn.id,
                            ConversationTurn.status.in_(["processing", "awaiting_answer"]),
                        )
                    )
                    if active_turn is not None:
                        raise ConversationConflict("lifecycle_conflict")
                    await retry_analysis_job(
                        session,
                        owner_id=owner,
                        report_id=report_id,
                        job_id=job.id,
                        expected_attempt_count=command.expected_attempt_count,
                    )
                    turn.status = "processing"
            if not isinstance(command, AnswerTurn):
                turn.revision += 1
            conversation.revision += 1
            receipt = self._accepted(conversation, turn, job)
            await self._finalize(session, record, receipt)
        if operation != "abandon":
            self._dispatch(owner, receipt)
        return receipt, False
