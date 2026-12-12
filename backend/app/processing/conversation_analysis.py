"""Finite plans and exact calculation over confirmed canonical rows only."""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal, localcontext
from hashlib import sha256
from typing import Annotated, Literal, cast
from uuid import UUID, uuid5

import pandas as pd
from pydantic import Field

from app.conversation.contracts import (
    AnalysisPlan,
    Available,
    CapturedInput,
    Clarification,
    ComputedCell,
    Contract,
    Label,
    Measure,
    Period,
    Ready,
    Text,
    Unavailable,
    UnresolvedSlot,
    Unsupported,
)
from app.processing.kpi_calculation import (
    CanonicalInput,
    ComparableResult,
    _exact_sum,
    _one,
    compare_periods,
)

MEASURES: tuple[Measure, ...] = (
    "impressions",
    "clicks",
    "spend",
    "leads",
    "ctr",
    "cpc",
    "cpm",
    "cpl",
)
FIELDS = MEASURES[:4]
MONETARY = {"spend", "cpc", "cpm", "cpl"}
REQUIRED = {
    "ctr": {"clicks", "impressions"},
    "cpc": {"spend", "clicks"},
    "cpm": {"spend", "impressions"},
    "cpl": {"spend", "leads"},
}
MAX_CELLS = 5000
MAX_WEEKS = 104
MAX_CAMPAIGNS = 20


class PlanSelection(Contract):
    """Untrusted finite choices before defaults and exact dataset checks."""

    operation: Annotated[str, Field(min_length=1, max_length=64)] = "overview"
    measures: (
        Annotated[list[Annotated[str, Field(min_length=1, max_length=64)]], Field(max_length=20)]
        | None
    ) = None
    campaigns: Annotated[list[Label], Field(max_length=20)] | None = None
    currencies: Annotated[list[str], Field(max_length=20)] | None = None
    period: Period | None = None
    grouping: Literal["none", "campaign", "week", "campaign_week"] | None = None
    comparison: Annotated[list[Period], Field(max_length=2)] = Field(default_factory=list)


@dataclass(frozen=True)
class DatasetCapabilities:
    dataset_id: UUID
    canonical_data_identity: str
    period: Period
    campaigns: tuple[str, ...]
    currencies: tuple[str, ...]
    fields: frozenset[str]
    row_count: int


def capabilities(
    rows: Sequence[CanonicalInput], captured: CapturedInput, *, max_rows: int = 1_000_000
) -> DatasetCapabilities:
    if not rows or len(rows) > max_rows:
        raise ValueError("canonical row count is outside the processing contract")
    for row in rows:
        if not captured.period.start <= row.row_date <= captured.period.end:
            raise ValueError("canonical row is outside the confirmed period")
        for name in FIELDS:
            value = getattr(row, name)
            if value is None:
                continue
            if isinstance(value, Decimal) and not value.is_finite():
                raise ValueError("canonical measure is invalid")
            if isinstance(value, bool) or not isinstance(value, (int, Decimal)) or value < 0:
                raise ValueError("canonical measure is invalid")
            if isinstance(value, Decimal) and (not value.is_finite() or name != "spend"):
                raise ValueError("canonical measure is invalid")
    return DatasetCapabilities(
        captured.dataset_id,
        captured.canonical_data_identity,
        captured.period,
        tuple(sorted({row.campaign_name for row in rows})),
        tuple(sorted({row.currency for row in rows})),
        frozenset(name for name in FIELDS if any(getattr(row, name) is not None for row in rows)),
        len(rows),
    )


def question(
    slot: Literal["campaign", "date", "comparison_ranges", "scope_reduction", "intent"], reason: str
) -> Clarification:
    return Clarification(
        kind="clarification",
        unresolved_slots=[
            UnresolvedSlot(
                slot=slot,
                reason=reason,
                answer_kind="multi_choice"
                if slot == "campaign"
                else "date_range"
                if slot == "date"
                else "text",
            )
        ],
    )


def weeks(period: Period) -> list[Period]:
    start = period.start - timedelta(days=period.start.weekday())
    result = []
    while start <= period.end:
        end = date.fromordinal(min(start.toordinal() + 6, date.max.toordinal()))
        result.append(Period(start=max(start, period.start), end=min(end, period.end)))
        if end >= period.end:
            break
        start += timedelta(days=7)
    return result


def week_count(period: Period) -> int:
    return ((period.end - period.start).days + period.start.weekday()) // 7 + 1


def cell_budget(plan: AnalysisPlan, caps: DatasetCapabilities) -> int:
    campaigns = plan.campaigns or list(caps.campaigns)
    currencies = plan.currencies or list(caps.currencies)
    group_count = len(campaigns) if plan.grouping in {"campaign", "campaign_week"} else 1
    ranges = plan.comparison or [plan.period]
    weekly = plan.grouping in {"week", "campaign_week"}
    bucket_counts = [week_count(period) if weekly else 1 for period in ranges]
    per_group = sum(len(currencies) if measure in MONETARY else 1 for measure in plan.measures)
    cells = group_count * sum(bucket_counts) * per_group
    if plan.operation == "period_comparison":
        cells += group_count * max(bucket_counts) * per_group * 2
    return cells


def available_measures(caps: DatasetCapabilities) -> list[Measure]:
    return [
        measure
        for measure in MEASURES
        if ({measure} if measure in FIELDS else REQUIRED[measure]) <= caps.fields
    ]


def resolve_plan(
    selection: PlanSelection, caps: DatasetCapabilities, previous: AnalysisPlan | None = None
) -> Ready | Clarification | Unsupported:
    available = available_measures(caps)
    if selection.operation not in {
        "overview",
        "campaign_comparison",
        "weekly_trend",
        "period_comparison",
    }:
        return Unsupported(
            kind="unsupported",
            requirements=[
                "Choose supported totals, campaign/weekly analysis or compatible period comparison."
            ],
            alternatives=available,
        )
    measures: list[str] = (
        selection.measures
        if selection.measures is not None
        else list(previous.measures)
        if previous
        else [*sorted(caps.fields), "ctr", "cpc", "cpm", "cpl"]
    )
    if not measures or any(measure not in MEASURES for measure in measures):
        return Unsupported(
            kind="unsupported",
            requirements=[
                "Only canonical totals and CTR/CPC/CPM/CPL are supported. "
                "Missing inputs stay unavailable."
            ],
            alternatives=available,
        )
    campaigns = (
        selection.campaigns
        if selection.campaigns is not None
        else list(previous.campaigns)
        if previous
        else []
    )
    currencies = (
        selection.currencies
        if selection.currencies is not None
        else list(previous.currencies)
        if previous
        else []
    )
    if any(name not in caps.campaigns for name in campaigns):
        return question(
            "campaign",
            "Select exact campaigns present in this dataset to resolve the selection.",
        )
    if any(currency not in caps.currencies for currency in currencies):
        return question(
            "scope_reduction",
            "Choose dataset currency codes; currencies cannot be converted or combined.",
        )
    if selection.operation == "campaign_comparison" and len(campaigns) < 2:
        return question("campaign", "Select the distinct campaigns to compare from this dataset.")
    period = selection.period or (previous.period if previous else caps.period)
    if period.start < caps.period.start or period.end > caps.period.end:
        return question(
            "date", "Choose an inclusive date range inside the confirmed dataset period."
        )
    grouping = selection.grouping or (
        "campaign"
        if selection.operation == "campaign_comparison"
        else "campaign_week"
        if selection.operation == "weekly_trend" and campaigns
        else "week"
        if selection.operation == "weekly_trend"
        else "none"
    )
    if selection.operation == "weekly_trend" and grouping not in {"week", "campaign_week"}:
        return question("intent", "Weekly analysis requires week or campaign/week grouping.")
    if selection.operation == "campaign_comparison" and grouping not in {
        "campaign",
        "campaign_week",
    }:
        return question(
            "intent", "Campaign comparison requires campaign or campaign/week grouping."
        )
    if selection.operation == "period_comparison" and len(selection.comparison) != 2:
        return question(
            "comparison_ranges",
            "Specify two non-overlapping inclusive ranges inside the confirmed period.",
        )
    try:
        plan = AnalysisPlan(
            operation=cast(
                Literal["overview", "campaign_comparison", "weekly_trend", "period_comparison"],
                selection.operation,
            ),
            measures=cast(list[Measure], measures),
            campaigns=campaigns,
            currencies=currencies,
            period=period,
            grouping=grouping,
            comparison=selection.comparison,
        )
    except ValueError:
        return question(
            "comparison_ranges" if selection.operation == "period_comparison" else "intent",
            "Resolve duplicate choices, overlapping ranges or out-of-period selections.",
        )
    selected_campaigns = campaigns or list(caps.campaigns)
    if len(selected_campaigns) > MAX_CAMPAIGNS:
        return question("campaign", "Select no more than twenty campaigns for this result.")
    ranges = plan.comparison or [plan.period]
    if (
        grouping in {"week", "campaign_week"}
        and sum(week_count(item) for item in ranges) > MAX_WEEKS
    ):
        return question(
            "date",
            "Choose a shorter period spanning no more than one hundred and four weekly buckets.",
        )
    if len(currencies or caps.currencies) > 20 or cell_budget(plan, caps) > MAX_CELLS:
        return question(
            "scope_reduction",
            "Choose fewer groups/measures/currencies or a shorter period to fit the result budget.",
        )
    return Ready(kind="ready", plan=plan)


class CellView(Contract):
    kind: Literal["table", "chart"]
    cell_ids: Annotated[list[UUID], Field(max_length=MAX_CELLS)]


class Computation(Contract):
    plan: AnalysisPlan
    provenance: CapturedInput
    cells: Annotated[list[ComputedCell], Field(max_length=MAX_CELLS)]
    limitations: Annotated[list[Text], Field(max_length=128)]
    views: list[CellView]
    numeric_source_hash: str


def semantic_hash(value: object) -> str:
    return sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    ).hexdigest()


def _totals(rows: Sequence[CanonicalInput]) -> dict[str, str | None]:
    result: dict[str, str | None] = {}
    for field in FIELDS:
        values = [getattr(row, field) for row in rows]
        result[field] = (
            None
            if not values
            or any(value is None for value in values)
            or (field == "spend" and len({row.currency for row in rows}) > 1)
            else format(_exact_sum(values), "f")
        )
    return result


def _cell(
    plan: AnalysisPlan,
    captured: CapturedInput,
    rows: Sequence[CanonicalInput],
    period: Period,
    bucket: Period | None,
    campaign: str | None,
    currency: str | None,
    measure: str,
) -> ComputedCell:
    totals = _totals(rows)
    if not rows:
        outcome: Available | Unavailable = Unavailable(
            status="unavailable", reason="no_matching_rows"
        )
    elif measure in FIELDS:
        value = totals[measure]
        outcome = (
            Available(
                status="available",
                value=value,
                unit=currency if measure == "spend" and currency else "count",
            )
            if value is not None
            else Unavailable(status="unavailable", reason="missing_input", details=[measure])
        )
    else:
        metric = _one(
            rows, measure, "report", "report", campaign, currency, period.start, period.end
        )
        outcome = (
            Available(status="available", value=metric.value, unit=metric.unit)
            if metric.value is not None and metric.unit is not None
            else Unavailable(
                status="unavailable",
                reason=metric.unavailable_reason,
                details=[metric.supporting_field] if metric.supporting_field else [],
            )
        )
    values = {
        "dataset_id": captured.dataset_id,
        "canonical_data_identity": captured.canonical_data_identity,
        "measure": measure,
        "period": period,
        "campaigns": plan.campaigns,
        "currencies": plan.currencies,
        "represented_currencies": sorted({row.currency for row in rows}),
        "campaign": campaign,
        "currency": currency,
        "bucket": bucket,
        "partial_week": bucket is not None
        and (bucket.start.weekday() != 0 or bucket.end.weekday() != 6),
        "selected_row_count": len(rows),
        "totals": totals,
        "outcome": outcome,
    }
    provisional = ComputedCell(id=UUID(int=0), **values)
    return provisional.model_copy(
        update={
            "id": uuid5(
                captured.dataset_id,
                semantic_hash(provisional.model_dump(mode="json", exclude={"id"})),
            )
        }
    )


def _comparison(
    left: ComputedCell | None, right: ComputedCell, captured: CapturedInput, relative: bool
) -> ComputedCell:
    outcome: Available | Unavailable
    if left is None:
        outcome = Unavailable(
            status="unavailable", reason="incomparable_period", details=["boundary_policy"]
        )
    else:

        def comparable(cell: ComputedCell) -> ComparableResult:
            period = cell.bucket or cell.period
            return ComparableResult(
                str(cell.id),
                cell.measure,
                cell.outcome.value if isinstance(cell.outcome, Available) else None,
                cell.outcome.unit if isinstance(cell.outcome, Available) else None,
                period.start,
                period.end,
                f"inclusive:{period.start.weekday()}:{period.end.weekday()}:{cell.partial_week}",
                "kpi-v1",
                cell.measure,
                captured.configuration_revision,
                captured.normalization_policy_version,
                "campaign" if cell.campaign else "report",
                cell.campaign or "report",
                cell.currency,
            )

        compatibility = compare_periods(comparable(left), comparable(right))
        if compatibility["availability"] != "available":
            outcome = Unavailable(
                status="unavailable",
                reason="incomparable_period",
                details=cast(list[str], compatibility["details"]),
            )
        else:
            assert isinstance(left.outcome, Available) and isinstance(right.outcome, Available)
            baseline, current = Decimal(left.outcome.value), Decimal(right.outcome.value)
            with localcontext() as context:
                context.prec = max(
                    38, len(baseline.as_tuple().digits) + len(current.as_tuple().digits) + 10
                )
                delta = current - baseline
                outcome = (
                    Unavailable(
                        status="unavailable", reason="zero_denominator", details=["baseline"]
                    )
                    if relative and baseline == 0
                    else Available(
                        status="available",
                        value=format(delta / baseline * 100 if relative else delta, "f"),
                        unit="percent_change"
                        if relative
                        else "percentage_points"
                        if right.measure == "ctr"
                        else right.outcome.unit,
                    )
                )
    values = right.model_dump(mode="json", exclude={"id", "outcome"}) | {
        "measure": right.measure + ("_relative_change" if relative else "_delta"),
        "outcome": outcome.model_dump(mode="json"),
        "comparison_cell_ids": [str(left.id), str(right.id)] if left else [str(right.id)],
    }
    return ComputedCell(id=uuid5(captured.dataset_id, semantic_hash(values)), **values)


def compute(
    plan: AnalysisPlan, rows: Sequence[CanonicalInput], captured: CapturedInput
) -> Computation:
    caps = capabilities(rows, captured)
    verified = resolve_plan(
        PlanSelection.model_validate(plan.model_dump(exclude={"version"})), caps
    )
    if not isinstance(verified, Ready):
        raise ValueError("plan requires clarification before calculation")
    # Object dtype prevents pandas from converting missing integers/Decimals into floats.
    frame = pd.DataFrame(
        {
            "date": [row.row_date for row in rows],
            "campaign": [row.campaign_name for row in rows],
            "currency": [row.currency for row in rows],
        },
        dtype=object,
    )
    mask = frame["date"].ge(plan.period.start) & frame["date"].le(plan.period.end)
    if plan.campaigns:
        mask &= frame["campaign"].isin(plan.campaigns)
    if plan.currencies:
        mask &= frame["currency"].isin(plan.currencies)
    selected = frame.loc[mask]
    campaigns: list[str | None] = (
        list(plan.campaigns or caps.campaigns)
        if plan.grouping in {"campaign", "campaign_week"}
        else [None]
    )
    currencies = plan.currencies or list(caps.currencies)
    ranges = plan.comparison or [plan.period]
    weekly = plan.grouping in {"week", "campaign_week"}
    cells: list[ComputedCell] = []
    range_cells: list[list[ComputedCell]] = []
    for period in ranges:
        scoped_cells = []
        for bucket in weeks(period) if weekly else [period]:
            dated = selected.loc[
                selected["date"].ge(bucket.start) & selected["date"].le(bucket.end)
            ]
            for campaign in campaigns:
                grouped = (
                    dated.loc[dated["campaign"].eq(campaign)] if campaign is not None else dated
                )
                for measure in plan.measures:
                    partitions: list[str | None] = (
                        list(currencies) if measure in MONETARY else [None]
                    )
                    for currency in partitions:
                        partition = (
                            grouped.loc[grouped["currency"].eq(currency)] if currency else grouped
                        )
                        canonical = [rows[int(index)] for index in partition.index]
                        scoped_cells.append(
                            _cell(
                                plan,
                                captured,
                                canonical,
                                period,
                                bucket if weekly else None,
                                campaign,
                                currency,
                                measure,
                            )
                        )
        range_cells.append(scoped_cells)
        cells.extend(scoped_cells)
    if len(range_cells) == 2:
        left_buckets = weeks(ranges[0]) if weekly else [ranges[0]]
        right_buckets = weeks(ranges[1]) if weekly else [ranges[1]]
        left_index = {
            (
                left_buckets.index(cell.bucket or cell.period),
                cell.campaign,
                cell.currency,
                cell.measure,
            ): cell
            for cell in range_cells[0]
        }
        right_index = {
            (
                right_buckets.index(right.bucket or right.period),
                right.campaign,
                right.currency,
                right.measure,
            ): right
            for right in range_cells[1]
        }
        for key in sorted(left_index.keys() | right_index.keys(), key=str):
            left = left_index.get(key)
            right = right_index.get(key)
            if right is None:
                assert left is not None
                right, left = left, None
            cells.extend(
                [
                    _comparison(left, right, captured, False),
                    _comparison(left, right, captured, True),
                ]
            )
    if len(cells) > MAX_CELLS:
        raise ValueError("computed result exceeds the complete result budget")
    limitations = sorted(
        {
            f"{cell.measure}: {cell.outcome.reason}"
            + (
                f"; required inputs: {', '.join(cell.outcome.details)}"
                if cell.outcome.reason == "missing_input"
                else ""
            )
            for cell in cells
            if isinstance(cell.outcome, Unavailable)
        }
    )
    numeric_hash = semantic_hash(
        {
            "plan": plan.model_dump(mode="json"),
            "source": captured.source_checksum,
            "configuration": str(captured.configuration_id),
            "revision": captured.configuration_revision,
            "cells": [cell.model_dump(mode="json") for cell in cells],
        }
    )
    ids = [cell.id for cell in cells]
    return Computation(
        plan=plan,
        provenance=captured,
        cells=cells,
        limitations=limitations,
        views=[
            CellView(kind="table", cell_ids=ids),
            CellView(
                kind="chart",
                cell_ids=[cell.id for cell in cells if isinstance(cell.outcome, Available)],
            ),
        ],
        numeric_source_hash=numeric_hash,
    )
