"""Public conversation commands and bounded owner-authorized read models."""

from datetime import datetime
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import ConfigDict, Field, StrictInt, model_validator

from app.ai.conversation import CallMetadata, ConversationNarrative
from app.api.analysis_job_schemas import AnalysisJobDetail
from app.api.report_schemas import Page, PublicModel, StrictModel
from app.conversation.contracts import AnalysisPlan, Answer, ComputedCell, Measure, Question, Text
from app.processing.conversation_analysis import CellView

EXAMPLE_ID = "10000000-0000-4000-8000-000000000001"


class CreateTurn(StrictModel):
    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "expected_conversation_revision": 0,
                    "expected_draft_revision": 1,
                    "dataset_id": EXAMPLE_ID,
                    "canonical_data_identity": "a" * 64,
                    "request": "Compare CTR by campaign over the confirmed period.",
                    "context_turn_id": None,
                }
            ]
        }
    )
    expected_conversation_revision: StrictInt = Field(ge=0)
    expected_draft_revision: StrictInt = Field(ge=1)
    dataset_id: UUID
    canonical_data_identity: str = Field(pattern=r"^[a-f0-9]{64}$")
    request: Text
    context_turn_id: UUID | None = None


class TurnCommand(StrictModel):
    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "expected_conversation_revision": 2,
                    "expected_turn_revision": 2,
                }
            ]
        }
    )
    expected_conversation_revision: StrictInt = Field(ge=1)
    expected_turn_revision: StrictInt = Field(ge=1)


class AnswerTurn(TurnCommand):
    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "expected_conversation_revision": 2,
                    "expected_turn_revision": 2,
                    "question_set_id": EXAMPLE_ID,
                    "question_set_revision": 1,
                    "answers": [
                        {
                            "question_id": EXAMPLE_ID,
                            "value": {
                                "kind": "single_choice",
                                "choice_id": EXAMPLE_ID,
                            },
                        }
                    ],
                }
            ]
        }
    )
    question_set_id: UUID
    question_set_revision: StrictInt = Field(ge=1)
    answers: Annotated[list[Answer], Field(min_length=1, max_length=5)]

    @model_validator(mode="after")
    def unique_questions(self) -> Self:
        if len({answer.question_id for answer in self.answers}) != len(self.answers):
            raise ValueError("duplicate question")
        return self


class RetryTurn(TurnCommand):
    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "expected_conversation_revision": 2,
                    "expected_turn_revision": 2,
                    "step_id": EXAMPLE_ID,
                    "expected_attempt_count": 1,
                }
            ]
        }
    )
    step_id: UUID
    expected_attempt_count: StrictInt = Field(ge=1, le=3)


class CommandReceipt(StrictModel):
    id: UUID
    report_id: UUID
    turn_id: UUID
    step_id: UUID
    job_id: UUID
    conversation_revision: StrictInt = Field(ge=1)
    turn_revision: StrictInt = Field(ge=1)
    attempt_count: StrictInt = Field(ge=1, le=3)


class ReceiptEnvelope(StrictModel):
    data: CommandReceipt


TurnStatus = Literal["processing", "awaiting_answer", "completed", "failed", "abandoned", "stale"]


class TurnSummary(PublicModel):
    id: UUID
    report_id: UUID
    dataset_id: UUID
    revision: StrictInt = Field(ge=1)
    request: Text
    status: TurnStatus
    latest_step_id: UUID
    created_at: datetime


class ConversationDetail(StrictModel):
    report_id: UUID
    session_id: UUID
    revision: StrictInt = Field(ge=0)
    current_dataset_id: UUID | None
    readiness: Literal["ready", "needs_data_review"]
    active_turn: TurnSummary | None
    latest_context_turn_id: UUID | None


class ConversationEnvelope(StrictModel):
    data: ConversationDetail


class MessagePublic(PublicModel):
    id: UUID
    report_id: UUID
    turn_id: UUID
    step_id: UUID
    ordinal: StrictInt = Field(ge=1)
    role: Literal["user", "assistant"]
    kind: Literal["request", "question", "answer", "result", "notice"]
    content: str
    created_at: datetime


class MessagesEnvelope(StrictModel):
    data: list[MessagePublic]
    page: Page


class Choice(StrictModel):
    id: UUID
    label: str


class ChoicesEnvelope(StrictModel):
    data: list[Choice]
    page: Page


class ResultPublic(PublicModel):
    id: UUID
    dataset_id: UUID
    outcome: Literal["results", "unsupported", "needs_data_review"]
    plan: AnalysisPlan | None
    cells: list[ComputedCell] = Field(max_length=5000)
    limitations: list[str]
    content_hash: str
    created_at: datetime
    narrative: ConversationNarrative | None = None
    views: list[CellView] = Field(default_factory=list)
    calls: list[CallMetadata] = Field(default_factory=list, max_length=6)
    numeric_source_hash: str | None = None
    alternatives: list[Measure] = Field(default_factory=list, max_length=8)


class StepPublic(StrictModel):
    id: UUID
    ordinal: StrictInt = Field(ge=1)
    question_set_revision: StrictInt = Field(ge=1)
    questions: list[Question] = Field(max_length=5)
    answers: list[Answer] = Field(max_length=5)
    job: AnalysisJobDetail
    result: ResultPublic | None


class TurnDetail(TurnSummary):
    context_turn_id: UUID | None
    question_set_id: UUID | None
    question_set_revision: int | None
    steps: list[StepPublic]


class TurnEnvelope(StrictModel):
    data: TurnDetail
