"""Conservative preflight inference using existing full-record CSV normalization."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import cast

from app.processing.csv_import import (
    FIELDS,
    MEASURES,
    REQUIRED,
    CsvImportResult,
    Issue,
    issue,
    process_csv,
)
from app.processing.normalization import NormalizationIssue, normalize
from app.processing.source_envelope import CsvEnvelope


@dataclass(frozen=True)
class IntakeResult:
    mappings: list[tuple[int, str]]
    period: tuple[date, date] | None
    issues: tuple[Issue, ...]
    processed: CsvImportResult | None
    candidates: dict[str, list[int]]


def prepare_intake(
    envelope: CsvEnvelope,
    *,
    mappings: list[tuple[int, str]] | None = None,
    date_format: str | None = None,
    period: tuple[date, date] | None = None,
) -> IntakeResult:
    candidates = {
        field: [
            c.ordinal for c in envelope.columns if c.original_header.strip().casefold() == field
        ]
        for field in FIELDS
    }
    selected = (
        [(ordinals[0], field) for field, ordinals in candidates.items() if len(ordinals) == 1]
        if mappings is None
        else mappings
    )
    problems: list[Issue] = []
    by_field: dict[str, int] = {}
    used: set[int] = set()
    for ordinal, field in selected:
        if (
            field not in FIELDS
            or not 0 <= ordinal < len(envelope.columns)
            or field in by_field
            or ordinal in used
        ):
            problems.append(issue("duplicate_mapping", field=field, column=ordinal))
        else:
            by_field[field] = ordinal
            used.add(ordinal)
    for field in REQUIRED:
        if field not in by_field:
            problems.append(issue("missing_required_mapping", field=field))
    if not any(f in by_field for f in MEASURES):
        problems.append(issue("missing_measure_mapping"))
    if not envelope.records:
        problems.append(issue("empty_dataset"))
    if mappings is None:
        problems.extend(
            issue("duplicate_mapping", field=field)
            for field, ordinals in candidates.items()
            if len(ordinals) > 1
        )
    dates: list[date] = []
    if period is None and "date" in by_field:
        ordinal = by_field["date"]
        for record in envelope.records:
            raw = record.values[ordinal] if ordinal < len(record.values) else ""
            try:
                dates.append(
                    cast(
                        date,
                        normalize(
                            "date",
                            raw,
                            date_format=date_format,
                            period_start=date.min,
                            period_end=date.max,
                        ),
                    )
                )
            except NormalizationIssue as exc:
                problems.append(
                    issue(exc.code, field="date", column=ordinal, record=record.record_index)
                )
        if dates and len(dates) == len(envelope.records):
            period = (min(dates), max(dates))
    if problems or period is None:
        # Retain excluded/unknown columns as located warnings even before full validation.
        problems.extend(
            issue("unmapped_column", column=c.ordinal)
            for c in envelope.columns
            if c.ordinal not in used
        )
        return IntakeResult(selected, period, tuple(problems), None, candidates)
    processed = process_csv(
        envelope, selected, date_format=date_format, period_start=period[0], period_end=period[1]
    )
    return IntakeResult(selected, period, processed.issues, processed, candidates)
