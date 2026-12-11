"""Stateless, unconfirmed CSV preflight contracts."""

from __future__ import annotations

from typing import Literal, Self

from pydantic import Field, StrictStr, field_validator, model_validator

from app.api.report_schemas import Period, StrictModel
from app.api.source_schemas import ColumnMapping, NormalizedPreview, SourcePreview

DateFormat = Literal["%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y"]


class IntakeOptions(StrictModel):
    mappings: list[ColumnMapping] = Field(default_factory=list, max_length=7)
    date_format: DateFormat | None = None
    period: Period | None = None

    @model_validator(mode="after")
    def unique_mappings(self) -> Self:
        if len({m.source_column_ordinal for m in self.mappings}) != len(self.mappings) or len(
            {m.canonical_field for m in self.mappings}
        ) != len(self.mappings):
            raise ValueError("Mapping fields and ordinals must be unique.")
        return self


class IntakeRequest(StrictModel):
    request: StrictStr = Field(min_length=1, max_length=2000)

    @field_validator("request")
    @classmethod
    def nonblank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Enter an analysis request.")
        return value.strip()


class IntakeIssue(StrictModel):
    code: str
    severity: Literal["error", "warning"]
    message: str
    canonical_field: str | None = None
    source_column_ordinal: int | None = None
    source_record_index: int | None = None
    related_record_index: int | None = None


class IntakeQuestion(IntakeIssue):
    action: Literal["choose_mapping", "choose_date_format", "enter_period", "replace_csv"]
    candidate_ordinals: list[int] = Field(default_factory=list)
    supported_date_formats: list[DateFormat] = Field(default_factory=list)


class IntakeMetadata(StrictModel):
    name: str
    period: Period | None
    name_provenance: Literal["request_prefix"] = "request_prefix"
    period_provenance: Literal["csv_date_extent", "owner_period"] | None


class IntakeValidation(StrictModel):
    total_records: int
    accepted_row_count: Literal[0] = 0
    rejected_row_count: int
    row_count_explanation: str
    error_count: int
    warning_count: int
    confirmation_blocked: bool
    confirmed: Literal[False] = False
    issues: list[IntakeIssue]
    normalized_preview: NormalizedPreview | None


class IntakePreview(StrictModel):
    status: Literal["needs_clarification", "ready_for_review"]
    confirmed: Literal[False] = False
    request: str
    file_checksum_sha256: str
    display_filename: str
    total_records: int
    raw_preview: SourcePreview
    mappings: list[ColumnMapping]
    date_format: DateFormat | None
    normalization_policy_version: Literal["normalize-v1"] = "normalize-v1"
    metadata: IntakeMetadata
    questions: list[IntakeQuestion]
    validation: IntakeValidation | None


class IntakePreviewEnvelope(StrictModel):
    data: IntakePreview
