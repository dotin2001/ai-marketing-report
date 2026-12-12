"""Scoped conversation records and immutable accepted input/result documents."""

from __future__ import annotations

from typing import Any, cast
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    ForeignKeyConstraint,
    Index,
    Integer,
    LargeBinary,
    String,
    Table,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, CreatedAtMixin, TimestampMixin, UUIDPrimaryKeyMixin
from app.db.models import UUID_TYPE, AnalysisJob


def scoped_fk(
    column: str, table: str, name: str, *, extra: tuple[str, ...] = ()
) -> ForeignKeyConstraint:
    columns = [column, *extra, "report_id", "owner_id"]
    return ForeignKeyConstraint(
        columns,
        [f"{table}.{item}" for item in ("id", *extra, "report_id", "owner_id")],
        name=name,
        ondelete="RESTRICT",
    )


def report_fk(name: str) -> ForeignKeyConstraint:
    return ForeignKeyConstraint(
        ["report_id", "owner_id"],
        ["reports.id", "reports.owner_id"],
        name=name,
        ondelete="RESTRICT",
    )


class ScopedRecord(UUIDPrimaryKeyMixin, CreatedAtMixin):
    owner_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    report_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)


class ReportConversation(TimestampMixin, Base):
    __tablename__ = "report_conversations"
    report_id: Mapped[UUID] = mapped_column(UUID_TYPE, primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    next_message_ordinal: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    __table_args__ = (
        report_fk("fk_conversation_report"),
        UniqueConstraint("report_id", "owner_id", name="uq_conversation_scope"),
        CheckConstraint("revision > 0 AND next_message_ordinal > 0", name="positive_counters"),
    )


class ConversationTurn(ScopedRecord, Base):
    __tablename__ = "conversation_turns"
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    request: Mapped[str] = mapped_column(Text, nullable=False)
    command_digest: Mapped[bytes] = mapped_column(LargeBinary(32), nullable=False)
    dataset_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    metric_result_set_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    draft_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    context_turn_id: Mapped[UUID | None] = mapped_column(UUID_TYPE)
    latest_step_id: Mapped[UUID | None] = mapped_column(UUID_TYPE)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="processing")
    __table_args__ = (
        ForeignKeyConstraint(
            ["report_id", "owner_id"],
            ["report_conversations.report_id", "report_conversations.owner_id"],
            name="fk_turn_conversation",
            ondelete="RESTRICT",
        ),
        scoped_fk("dataset_id", "canonical_datasets", "fk_turn_dataset"),
        scoped_fk("metric_result_set_id", "metric_result_sets", "fk_turn_metrics"),
        scoped_fk("draft_id", "report_drafts", "fk_turn_draft"),
        scoped_fk("context_turn_id", "conversation_turns", "fk_turn_context"),
        UniqueConstraint("id", "report_id", "owner_id", name="uq_turn_scope"),
        UniqueConstraint("id", "dataset_id", "report_id", "owner_id", name="uq_turn_dataset_scope"),
        UniqueConstraint("report_id", "command_digest", name="uq_turn_command"),
        CheckConstraint("revision > 0", name="positive_revision"),
        CheckConstraint("char_length(btrim(request)) BETWEEN 1 AND 2000", name="request_bounds"),
        CheckConstraint("octet_length(command_digest) = 32", name="digest_size"),
        CheckConstraint(
            "status IN ('processing','awaiting_answer','completed','failed','abandoned','stale')",
            name="status_allowed",
        ),
        Index(
            "uq_conversation_active_turn",
            "report_id",
            unique=True,
            postgresql_where=text("status IN ('processing','awaiting_answer')"),
        ),
    )


class ConversationStep(ScopedRecord, Base):
    __tablename__ = "conversation_steps"
    turn_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    dataset_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False)
    accepted_turn_revision: Mapped[int] = mapped_column(Integer, nullable=False)
    question_set_revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    input_document: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    command_digest: Mapped[bytes] = mapped_column(LargeBinary(32), nullable=False)
    # Write-once checkpoint for same-input retry; accepted input is never rewritten.
    computation: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    __table_args__ = (
        scoped_fk("turn_id", "conversation_turns", "fk_step_turn", extra=("dataset_id",)),
        UniqueConstraint("id", "report_id", "owner_id", name="uq_step_scope"),
        UniqueConstraint("id", "turn_id", "report_id", "owner_id", name="uq_step_turn_scope"),
        UniqueConstraint("id", "dataset_id", "report_id", "owner_id", name="uq_step_dataset_scope"),
        UniqueConstraint("turn_id", "ordinal", name="uq_step_ordinal"),
        UniqueConstraint("turn_id", "command_digest", name="uq_step_command"),
        CheckConstraint(
            "ordinal > 0 AND accepted_turn_revision > 0 AND question_set_revision > 0",
            name="positive_counters",
        ),
        CheckConstraint(
            "jsonb_typeof(input_document) = 'object' "
            "AND octet_length(input_document::text) <= 131072",
            name="input_bound",
        ),
        CheckConstraint(
            "computation IS NULL OR (jsonb_typeof(computation) = 'object' "
            "AND octet_length(computation::text) <= 16777216)",
            name="computation_bound",
        ),
        CheckConstraint("octet_length(command_digest) = 32", name="digest_size"),
    )


class ConversationMessage(ScopedRecord, Base):
    __tablename__ = "conversation_messages"
    turn_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    step_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    __table_args__ = (
        scoped_fk("step_id", "conversation_steps", "fk_message_step", extra=("turn_id",)),
        UniqueConstraint("report_id", "ordinal", name="uq_message_ordinal"),
        UniqueConstraint("step_id", "kind", name="uq_message_step_kind"),
        CheckConstraint("ordinal > 0", name="positive_ordinal"),
        CheckConstraint("char_length(btrim(content)) BETWEEN 1 AND 10000", name="content_bound"),
        CheckConstraint(
            "(role = 'user' AND kind IN ('request','answer')) OR "
            "(role = 'assistant' AND kind IN ('question','result','notice'))",
            name="role_kind",
        ),
        Index("ix_conversation_history", "owner_id", "report_id", "ordinal"),
    )


class ConversationQuestion(ScopedRecord, Base):
    __tablename__ = "conversation_questions"
    turn_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    step_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    slot: Mapped[str] = mapped_column(String(32), nullable=False)
    answer_kind: Mapped[str] = mapped_column(String(24), nullable=False)
    prompt: Mapped[str] = mapped_column(Text, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    constraints_document: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    __table_args__ = (
        scoped_fk("step_id", "conversation_steps", "fk_question_step", extra=("turn_id",)),
        UniqueConstraint("id", "turn_id", "report_id", "owner_id", name="uq_question_turn_scope"),
        UniqueConstraint("step_id", "slot", name="uq_question_slot"),
        CheckConstraint(
            "slot IN ('campaign','metric','date','comparison_ranges',"
            "'grouping','scope_reduction','intent')",
            name="slot_allowed",
        ),
        CheckConstraint(
            "answer_kind IN ('single_choice','multi_choice','date_range','text')",
            name="answer_kind_allowed",
        ),
        CheckConstraint(
            "char_length(btrim(prompt)) BETWEEN 1 AND 2000 "
            "AND char_length(btrim(reason)) BETWEEN 1 AND 2000",
            name="text_bound",
        ),
        CheckConstraint(
            "jsonb_typeof(constraints_document) = 'object' "
            "AND octet_length(constraints_document::text) <= 16384",
            name="constraints_bound",
        ),
    )


class ConversationAnswer(ScopedRecord, Base):
    __tablename__ = "conversation_answers"
    turn_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    question_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    value: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    __table_args__ = (
        scoped_fk(
            "question_id", "conversation_questions", "fk_answer_question", extra=("turn_id",)
        ),
        UniqueConstraint("question_id", name="uq_question_answer"),
        CheckConstraint(
            "jsonb_typeof(value) = 'object' AND octet_length(value::text) <= 16384",
            name="value_bound",
        ),
    )


class ConversationResult(ScopedRecord, Base):
    __tablename__ = "conversation_results"
    turn_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    step_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    job_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    dataset_id: Mapped[UUID] = mapped_column(UUID_TYPE, nullable=False)
    outcome: Mapped[str] = mapped_column(String(24), nullable=False)
    document: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    content_hash: Mapped[bytes] = mapped_column(LargeBinary(32), nullable=False)
    __table_args__ = (
        scoped_fk("step_id", "conversation_steps", "fk_result_step_turn", extra=("turn_id",)),
        scoped_fk("step_id", "conversation_steps", "fk_result_step_dataset", extra=("dataset_id",)),
        ForeignKeyConstraint(
            ["job_id", "step_id", "report_id", "owner_id"],
            [
                "analysis_jobs.id",
                "analysis_jobs.conversation_step_id",
                "analysis_jobs.report_id",
                "analysis_jobs.owner_id",
            ],
            name="fk_result_job",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("step_id", name="uq_conversation_result_step"),
        UniqueConstraint("job_id", name="uq_conversation_result_job"),
        CheckConstraint(
            "outcome IN ('results','unsupported','needs_data_review')", name="outcome_allowed"
        ),
        CheckConstraint(
            "jsonb_typeof(document) = 'object' AND octet_length(document::text) <= 16777216",
            name="document_bound",
        ),
        CheckConstraint("octet_length(content_hash) = 32", name="hash_size"),
    )


cast(Table, ConversationTurn.__table__).append_constraint(
    ForeignKeyConstraint(
        ["latest_step_id", "id", "report_id", "owner_id"],
        [
            "conversation_steps.id",
            "conversation_steps.turn_id",
            "conversation_steps.report_id",
            "conversation_steps.owner_id",
        ],
        name="fk_turn_latest_step",
        use_alter=True,
        deferrable=True,
        initially="DEFERRED",
        ondelete="RESTRICT",
    )
)
cast(Table, AnalysisJob.__table__).append_constraint(
    scoped_fk(
        "conversation_step_id",
        "conversation_steps",
        "fk_analysis_job_conversation_step",
        extra=("dataset_id",),
    )
)
cast(Table, AnalysisJob.__table__).append_constraint(
    UniqueConstraint(
        "id", "conversation_step_id", "report_id", "owner_id", name="uq_job_conversation_scope"
    )
)

CONVERSATION_TABLES = (
    "report_conversations",
    "conversation_turns",
    "conversation_steps",
    "conversation_messages",
    "conversation_questions",
    "conversation_answers",
    "conversation_results",
)
IMMUTABLE_CONVERSATION_TABLES = (
    "conversation_messages",
    "conversation_questions",
    "conversation_answers",
    "conversation_results",
)
