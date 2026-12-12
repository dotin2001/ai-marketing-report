"""Validated data contracts; no expressions, source overrides or executable tools."""

from __future__ import annotations

import re
from datetime import date
from typing import Annotated, Final, Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

PLAN_VERSION: Final = "conversation-plan-v1"
CALCULATION_VERSION: Final = "conversation-calculation-v1"
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
Label = Annotated[str, StringConstraints(min_length=1, max_length=500)]
Measure = Literal["impressions", "clicks", "spend", "leads", "ctr", "cpc", "cpm", "cpl"]
Slot = Literal[
    "campaign", "metric", "date", "comparison_ranges", "grouping", "scope_reduction", "intent"
]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Period(Contract):
    start: date
    end: date

    @field_validator("start", "end", mode="before")
    @classmethod
    def iso_calendar_date(cls, value: object) -> object:
        if type(value) is date:
            return value
        if not isinstance(value, str) or re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) is None:
            raise ValueError("use an ISO calendar date")
        return value

    @model_validator(mode="after")
    def ordered(self) -> Self:
        if self.end < self.start:
            raise ValueError("end must follow start")
        return self


class AnalysisPlan(Contract):
    version: Literal["conversation-plan-v1"] = PLAN_VERSION
    operation: Literal["overview", "campaign_comparison", "weekly_trend", "period_comparison"]
    measures: Annotated[list[Measure], Field(min_length=1, max_length=8)]
    campaigns: Annotated[list[Label], Field(max_length=20)] = []
    currencies: Annotated[
        list[Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")]], Field(max_length=20)
    ] = []
    period: Period
    grouping: Literal["none", "campaign", "week", "campaign_week"] = "none"
    comparison: Annotated[list[Period], Field(max_length=2)] = []

    @model_validator(mode="after")
    def finite(self) -> Self:
        for values in (self.measures, self.campaigns, self.currencies):
            if len(values) != len(set(values)):
                raise ValueError("duplicate selection")
        if self.operation == "campaign_comparison" and len(self.campaigns) < 2:
            raise ValueError("select at least two campaigns")
        if (self.operation == "period_comparison") != (len(self.comparison) == 2):
            raise ValueError("period comparison requires two ranges")
        for period in self.comparison:
            if period.start < self.period.start or period.end > self.period.end:
                raise ValueError("comparison outside selected period")
        if len(self.comparison) == 2:
            left, right = self.comparison
            if not (left.end < right.start or right.end < left.start):
                raise ValueError("comparison ranges overlap")
        return self


class SingleChoice(Contract):
    kind: Literal["single_choice"]
    choice_id: UUID


class MultiChoice(Contract):
    kind: Literal["multi_choice"]
    choice_ids: Annotated[list[UUID], Field(min_length=1, max_length=20)]

    @model_validator(mode="after")
    def unique(self) -> Self:
        if len(self.choice_ids) != len(set(self.choice_ids)):
            raise ValueError("duplicate choice")
        return self


class DateAnswer(Period):
    kind: Literal["date_range"]


class TextAnswer(Contract):
    kind: Literal["text"]
    text: Text


AnswerValue = Annotated[
    SingleChoice | MultiChoice | DateAnswer | TextAnswer, Field(discriminator="kind")
]


class Answer(Contract):
    question_id: UUID
    value: AnswerValue


class UnresolvedSlot(Contract):
    slot: Slot
    reason: Text
    answer_kind: Literal["single_choice", "multi_choice", "date_range", "text"]
    minimum_selections: Annotated[int, Field(ge=1, le=20)] = 1
    maximum_selections: Annotated[int, Field(ge=1, le=20)] = 20

    @model_validator(mode="after")
    def valid_selection_bounds(self) -> Self:
        if self.minimum_selections > self.maximum_selections:
            raise ValueError("selection bounds are reversed")
        return self


class Question(UnresolvedSlot):
    id: UUID
    prompt: Text
    minimum_selections: Annotated[int, Field(ge=1, le=20)] = 1
    maximum_selections: Annotated[int, Field(ge=1, le=20)] = 20


class Ready(Contract):
    kind: Literal["ready"]
    plan: AnalysisPlan


class Clarification(Contract):
    kind: Literal["clarification"]
    unresolved_slots: Annotated[list[UnresolvedSlot], Field(min_length=1, max_length=5)]

    @model_validator(mode="after")
    def unique_slots(self) -> Self:
        if len({item.slot for item in self.unresolved_slots}) != len(self.unresolved_slots):
            raise ValueError("duplicate unresolved slot")
        return self


class Unsupported(Contract):
    kind: Literal["unsupported"]
    requirements: Annotated[list[Text], Field(min_length=1, max_length=8)]
    alternatives: Annotated[list[Measure], Field(max_length=8)]


class NeedsDataReview(Contract):
    kind: Literal["needs_data_review"]
    reason: Text


IntentOutcome = Annotated[
    Ready | Clarification | Unsupported | NeedsDataReview, Field(discriminator="kind")
]


class CapturedInput(Contract):
    report_id: UUID
    owner_id: UUID
    source_id: UUID
    source_checksum: Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
    dataset_id: UUID
    confirmation_id: UUID
    canonical_data_identity: Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
    configuration_id: UUID
    configuration_revision: Annotated[int, Field(ge=1)]
    normalization_policy_version: str = "normalize-v1"
    period_revision: Annotated[int, Field(ge=1)]
    period: Period
    metric_result_set_id: UUID
    draft_id: UUID
    draft_revision: Annotated[int, Field(ge=1)]
    objectives_revision: Annotated[int, Field(ge=1)]
    semantic_input_identity: Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
    request: Text
    answers: Annotated[list[Answer], Field(max_length=50)] = []
    context_turn_id: UUID | None = None
    context_plan: AnalysisPlan | None = None
    planner_version: Literal["conversation-plan-v1"] = PLAN_VERSION
    calculation_version: Literal["conversation-calculation-v1"] = CALCULATION_VERSION


ExactNumber = Annotated[
    str, StringConstraints(pattern=r"^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?$")
]


class Available(Contract):
    status: Literal["available"]
    value: ExactNumber
    unit: Annotated[str, StringConstraints(min_length=1, max_length=64)]


class Unavailable(Contract):
    status: Literal["unavailable"]
    reason: Literal[
        "missing_input",
        "zero_denominator",
        "no_matching_rows",
        "incomparable_period",
        "incompatible_currency",
    ]
    details: Annotated[list[Label], Field(max_length=20)] = []


class ComputedCell(Contract):
    id: UUID
    measure: Annotated[
        str,
        StringConstraints(
            pattern=r"^(impressions|clicks|spend|leads|ctr|cpc|cpm|cpl)(_(delta|relative_change))?$"
        ),
    ]
    dataset_id: UUID
    canonical_data_identity: Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
    period: Period
    campaigns: Annotated[list[Label], Field(max_length=20)]
    currencies: Annotated[list[str], Field(max_length=20)]
    represented_currencies: Annotated[list[str], Field(max_length=20)] = []
    campaign: Label | None
    currency: Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")] | None
    bucket: Period | None
    partial_week: bool = False
    comparison_cell_ids: Annotated[list[UUID], Field(max_length=2)] = []
    selected_row_count: Annotated[int, Field(ge=0)]
    totals: dict[Literal["impressions", "clicks", "spend", "leads"], ExactNumber | None]
    outcome: Annotated[Available | Unavailable, Field(discriminator="status")]
    calculation_version: Literal["conversation-calculation-v1"] = CALCULATION_VERSION
    kpi_version: Literal["kpi-v1"] = "kpi-v1"
