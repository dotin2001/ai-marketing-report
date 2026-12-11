"""Stateless orchestration: no persistence, storage or job dependencies."""

from __future__ import annotations

from dataclasses import asdict
from hashlib import sha256

from app.api.analysis_intake_schemas import (
    IntakeIssue,
    IntakeMetadata,
    IntakeOptions,
    IntakePreview,
    IntakePreviewEnvelope,
    IntakeQuestion,
    IntakeRequest,
    IntakeValidation,
)
from app.api.report_schemas import Period
from app.api.source_schemas import ColumnMapping, NormalizedPreview, SourcePreview
from app.core.config import Settings
from app.domain.import_review import ReviewResponseTooLarge
from app.processing.analysis_intake import prepare_intake
from app.processing.normalized_preview import normalized_preview
from app.processing.source_envelope import SourceEnvelopeError, csv_preview, parse_csv
from app.storage.names import safe_filename


class AnalysisIntakeService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def preview(
        self,
        content: bytes,
        media_type: str,
        filename: str,
        command: IntakeRequest,
        options: IntakeOptions,
    ) -> IntakePreviewEnvelope:
        settings = self.settings
        envelope = parse_csv(
            content,
            max_bytes=settings.source_csv_max_bytes,
            max_records=settings.source_csv_max_records,
            media_type=media_type,
        )
        selected: list[tuple[int, str]] | None = (
            [(m.source_column_ordinal, m.canonical_field) for m in options.mappings]
            if "mappings" in options.model_fields_set
            else None
        )
        period = (options.period.start_date, options.period.end_date) if options.period else None
        result = prepare_intake(
            envelope, mappings=selected, date_format=options.date_format, period=period
        )
        questions = []
        for item in result.issues:
            action = "replace_csv"
            if item.code in {
                "missing_required_mapping",
                "missing_measure_mapping",
                "duplicate_mapping",
                "unmapped_column",
            }:
                action = "choose_mapping"
            elif item.code == "ambiguous_date":
                action = "choose_date_format"
            elif item.code == "out_of_period":
                action = "enter_period"
            questions.append(
                IntakeQuestion.model_validate(
                    {
                        **item.as_dict(),
                        "action": action,
                        "candidate_ordinals": result.candidates.get(item.canonical_field or "", []),
                        "supported_date_formats": ["%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y"]
                        if action == "choose_date_format"
                        else [],
                    }
                )
            )
        errors = sum(i.severity == "error" for i in result.issues)
        validation = None
        try:
            raw = SourcePreview.model_validate(
                csv_preview(
                    envelope,
                    max_rows=settings.source_preview_max_rows,
                    max_cell_chars=settings.source_preview_max_cell_chars,
                    max_response_bytes=settings.source_preview_max_response_bytes,
                )
            )
            if result.processed is not None:
                explanation = (
                    "Blocking errors reject the whole revision for confirmation."
                    if errors
                    else "The whole revision awaits confirmation."
                )
                normalized = None
                if not errors:
                    normalized = NormalizedPreview.model_validate(
                        asdict(
                            normalized_preview(
                                result.processed.rows,
                                max_rows=settings.source_preview_max_rows,
                                max_cell_chars=settings.source_preview_max_cell_chars,
                                max_response_bytes=settings.source_preview_max_response_bytes,
                            )
                        )
                    )
                validation = IntakeValidation(
                    total_records=len(envelope.records),
                    rejected_row_count=len(envelope.records) if errors else 0,
                    row_count_explanation=explanation,
                    error_count=errors,
                    warning_count=len(result.issues) - errors,
                    confirmation_blocked=bool(errors),
                    issues=[IntakeIssue.model_validate(i.as_dict()) for i in result.issues],
                    normalized_preview=normalized,
                )
        except (SourceEnvelopeError, ValueError):
            raise ReviewResponseTooLarge from None
        derived_period = (
            Period(start_date=result.period[0], end_date=result.period[1])
            if result.period
            else None
        )
        response = IntakePreviewEnvelope(
            data=IntakePreview(
                status="ready_for_review"
                if validation is not None and not errors
                else "needs_clarification",
                request=command.request,
                file_checksum_sha256=sha256(content).hexdigest(),
                display_filename=safe_filename(filename, default_stem="source", extension=".csv"),
                total_records=len(envelope.records),
                raw_preview=raw,
                mappings=[
                    ColumnMapping.model_validate(
                        {"source_column_ordinal": ordinal, "canonical_field": field}
                    )
                    for ordinal, field in result.mappings
                ],
                date_format=options.date_format,
                metadata=IntakeMetadata(
                    name=command.request[:200].strip(),
                    period=derived_period,
                    period_provenance=("owner_period" if options.period else "csv_date_extent")
                    if derived_period
                    else None,
                ),
                questions=questions,
                validation=validation,
            )
        )
        if (
            len(response.model_dump_json().encode("utf-8"))
            > settings.source_preview_max_response_bytes
        ):
            raise ReviewResponseTooLarge
        return response
