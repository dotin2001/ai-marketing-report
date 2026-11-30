"""Exact and bounded normalized display, independent of full-input identity."""

from dataclasses import asdict
from datetime import date
from decimal import Decimal

import pytest

from app.api.source_schemas import NormalizedPreview
from app.processing.csv_import import CanonicalRowCandidate
from app.processing.normalized_preview import normalized_preview


def rows() -> tuple[CanonicalRowCandidate, ...]:
    return tuple(
        CanonicalRowCandidate(
            source_record_index=index,
            row_date=date(2026, 1, 1),
            campaign_name="=SUM(1,2)<script>你好</script>",
            currency="USD",
            impressions=9007199254740993,
            clicks=0,
            spend=Decimal("0.100000000000000001"),
        )
        for index in range(1, 4)
    )


def test_exact_display_and_duplicate_record_identity() -> None:
    preview = normalized_preview(rows(), max_rows=50, max_cell_chars=500, max_response_bytes=65536)
    model = NormalizedPreview.model_validate(asdict(preview))
    assert [row.source_record_index for row in model.rows] == [1, 2, 3]
    assert model.rows[0].values == {
        "date": "2026-01-01",
        "campaign_name": "=SUM(1,2)<script>你好</script>",
        "currency": "USD",
        "impressions": "9007199254740993",
        "clicks": "0",
        "spend": "0.100000000000000001",
    }
    assert not model.truncated and model.returned_records == model.total_records == 3


@pytest.mark.parametrize(
    "max_rows,max_cell_chars,byte_limit",
    [(1, 500, 65536), (50, 4, 65536), (50, 500, 400), (50, 500, 80)],
)
def test_nested_bounds(max_rows: int, max_cell_chars: int, byte_limit: int) -> None:
    preview = normalized_preview(
        rows(), max_rows=max_rows, max_cell_chars=max_cell_chars, max_response_bytes=byte_limit
    )
    model = NormalizedPreview.model_validate(asdict(preview))
    assert len(model.model_dump_json().encode()) <= byte_limit
    assert model.truncated and model.total_records == 3
    assert model.returned_records == len(model.rows) <= max_rows
    for row in model.rows:
        assert all(len(value) <= max_cell_chars for value in row.values.values())
        if max_cell_chars == 4:
            assert "campaign_name" in row.truncated_fields
    if byte_limit == 80:
        assert model.rows == []


def test_impossibly_small_metadata_bound_fails_explicitly() -> None:
    with pytest.raises(ValueError, match="metadata"):
        normalized_preview(rows(), max_rows=1, max_cell_chars=1, max_response_bytes=1)
