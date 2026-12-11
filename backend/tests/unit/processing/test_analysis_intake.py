"""Preflight semantic regression cases; no database or external services."""

from __future__ import annotations

from datetime import date

import pytest
from pydantic import ValidationError

from app.api.analysis_intake_schemas import IntakeOptions, IntakeRequest
from app.core.config import Settings
from app.domain.analysis_intake import AnalysisIntakeService
from app.domain.import_review import ReviewResponseTooLarge
from app.processing.analysis_intake import prepare_intake
from app.processing.source_envelope import parse_csv

CSV = b"date,campaign_name,currency,clicks\n2026-01-02,A,USD,0\n2026-01-01,B,EUR,2\n"


def test_full_request_extent_and_missing_measure_semantics(settings: Settings) -> None:
    command = IntakeRequest(request="  Explain  acquisition\n" + "x" * 250 + "  ")
    data = (
        AnalysisIntakeService(settings)
        .preview(CSV, "text/csv", "../sample.csv", command, IntakeOptions())
        .data
    )
    assert data.status == "ready_for_review" and data.confirmed is False
    assert data.request == command.request and data.metadata.name == command.request[:200].strip()
    assert data.metadata.period is not None
    assert data.metadata.period.start_date == date(2026, 1, 1)
    assert data.metadata.period.end_date == date(2026, 1, 2)
    assert data.metadata.period_provenance == "csv_date_extent"
    assert "/" not in data.display_filename
    assert data.validation and data.validation.normalized_preview
    row = data.validation.normalized_preview.rows[0]
    assert row.values["clicks"] == "0" and "spend" not in row.values
    assert data.validation.accepted_row_count == data.validation.rejected_row_count == 0
    assert {i.code for i in data.validation.issues} == {"mixed_currency"}


@pytest.mark.parametrize(
    "raw,code",
    [
        (b"date,campaign_name,currency,clicks\n", "empty_dataset"),
        (
            b"date,date,campaign_name,currency,clicks\n2026-01-01,2026-01-02,A,USD,1",
            "duplicate_mapping",
        ),
        (b"date,campaign,currency,clicks\n2026-01-01,A,USD,1", "missing_required_mapping"),
        (b"date,campaign_name,currency,other\n2026-01-01,A,USD,1", "missing_measure_mapping"),
        (b"date,campaign_name,currency,clicks\n01/02/2026,A,USD,1", "ambiguous_date"),
        (b"date,campaign_name,currency,clicks\n2026-01-01,A,USD,", "missing_value"),
        (b"date,campaign_name,currency,spend\n2026-01-01,A,USD,$10", "invalid_spend"),
        (b"date,campaign_name,currency,clicks\n2026-01-01,A,USD,10%", "invalid_count"),
    ],
)
def test_clarifications_block_without_repair(settings: Settings, raw: bytes, code: str) -> None:
    data = (
        AnalysisIntakeService(settings)
        .preview(raw, "text/csv", "a.csv", IntakeRequest(request="Explain this"), IntakeOptions())
        .data
    )
    assert data.status == "needs_clarification"
    assert code in {q.code for q in data.questions}
    assert data.validation is None or data.validation.confirmation_blocked
    assert not any("$10" in q.message or "10%" in q.message for q in data.questions)


def test_unique_headers_and_explicit_empty_override() -> None:
    envelope = parse_csv(
        CSV.replace(b"campaign_name", b" CAMPAIGN_NAME "), max_bytes=1000, max_records=20
    )
    assert (1, "campaign_name") in prepare_intake(envelope).mappings
    assert prepare_intake(envelope, mappings=[]).mappings == []
    assert prepare_intake(envelope, mappings=[]).processed is None
    for mappings in [[(0, "date"), (1, "date")], [(0, "date"), (0, "clicks")]]:
        assert "duplicate_mapping" in {
            i.code for i in prepare_intake(envelope, mappings=mappings).issues
        }


def test_all_records_date_failure_and_explicit_format(settings: Settings) -> None:
    raw = CSV + b"invalid,A,USD,4\n"
    local = settings.model_copy(update={"source_preview_max_rows": 1})
    data = (
        AnalysisIntakeService(local)
        .preview(raw, "text/csv", "a.csv", IntakeRequest(request="Explain"), IntakeOptions())
        .data
    )
    assert data.metadata.period is None and data.validation is None
    assert any(q.source_record_index == 3 and q.code == "invalid_date" for q in data.questions)
    slash = CSV.replace(b"2026-01-02", b"02/01/2026").replace(b"2026-01-01", b"01/01/2026")
    data = (
        AnalysisIntakeService(settings)
        .preview(
            slash,
            "text/csv",
            "a.csv",
            IntakeRequest(request="Explain"),
            IntakeOptions(date_format="%d/%m/%Y"),
        )
        .data
    )
    assert data.status == "ready_for_review"


def test_explicit_period_does_not_repair_invalid_or_outside_dates(settings: Settings) -> None:
    options = IntakeOptions.model_validate(
        {"period": {"start_date": "2026-01-01", "end_date": "2026-01-01"}}
    )
    for raw, code in [(CSV, "out_of_period"), (CSV.replace(b"2026-01-02", b""), "missing_value")]:
        data = (
            AnalysisIntakeService(settings)
            .preview(raw, "text/csv", "a.csv", IntakeRequest(request="Explain"), options)
            .data
        )
        assert data.status == "needs_clarification"
        assert data.metadata.period_provenance == "owner_period"
        assert code in {q.code for q in data.questions}


def test_duplicates_unknown_columns_and_budget(settings: Settings) -> None:
    raw = (
        b"date,campaign_name,currency,clicks,other\n2026-01-01,A,USD,0,99\n"
        + b"2026-01-01,A,USD,0,99\n"
    )
    data = (
        AnalysisIntakeService(settings)
        .preview(raw, "text/csv", "a.csv", IntakeRequest(request="Explain"), IntakeOptions())
        .data
    )
    assert data.validation and data.validation.normalized_preview
    assert len(data.validation.normalized_preview.rows) == 2
    assert {q.code for q in data.questions} == {"duplicate_row", "unmapped_column"}
    small = settings.model_copy(update={"source_preview_max_response_bytes": 1000})
    with pytest.raises(ReviewResponseTooLarge):
        AnalysisIntakeService(small).preview(
            raw, "text/csv", "a.csv", IntakeRequest(request="Explain"), IntakeOptions()
        )


@pytest.mark.parametrize("text", ["", "  ", "x" * 2001, " " + "x" * 2000])
def test_request_bounds_before_trim(text: str) -> None:
    with pytest.raises(ValidationError):
        IntakeRequest(request=text)
