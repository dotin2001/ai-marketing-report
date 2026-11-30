"""Bounded display serialization of already normalized canonical rows."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field

from app.processing.csv_import import MEASURES, CanonicalRowCandidate


@dataclass
class PreviewRow:
    source_record_index: int
    values: dict[str, str]
    truncated_fields: list[str]


@dataclass
class Preview:
    total_records: int
    rows: list[PreviewRow] = field(default_factory=list)
    returned_records: int = 0
    truncated: bool = False

    def byte_size(self) -> int:
        return len(json.dumps(asdict(self), ensure_ascii=False, separators=(",", ":")).encode())


def normalized_preview(
    rows: tuple[CanonicalRowCandidate, ...],
    *,
    max_rows: int,
    max_cell_chars: int,
    max_response_bytes: int,
) -> Preview:
    preview = Preview(total_records=len(rows), truncated=bool(rows))
    if preview.byte_size() > max_response_bytes:
        raise ValueError("normalized preview metadata exceeds response bound")
    shortened = False
    for row in rows[:max_rows]:
        values = {
            "date": row.row_date.isoformat(),
            "campaign_name": row.campaign_name,
            "currency": row.currency,
        }
        for name in MEASURES:
            value = getattr(row, name)
            if value is not None:
                values[name] = format(value, "f") if name == "spend" else str(value)
        truncated_fields = [name for name, value in values.items() if len(value) > max_cell_chars]
        sample = PreviewRow(
            row.source_record_index,
            {name: value[:max_cell_chars] for name, value in values.items()},
            truncated_fields,
        )
        preview.rows.append(sample)
        preview.returned_records = len(preview.rows)
        preview.truncated = shortened or bool(truncated_fields) or len(preview.rows) < len(rows)
        if preview.byte_size() > max_response_bytes:
            preview.rows.pop()
            preview.returned_records = len(preview.rows)
            preview.truncated = True
            break
        shortened = shortened or bool(truncated_fields)
    return preview
