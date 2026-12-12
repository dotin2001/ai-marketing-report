from __future__ import annotations

from dataclasses import replace
from datetime import date, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.conversation.contracts import (
    Available,
    CapturedInput,
    Clarification,
    Period,
    Ready,
    Unavailable,
    Unsupported,
)
from app.processing.conversation_analysis import (
    Computation,
    PlanSelection,
    capabilities,
    cell_budget,
    compute,
    resolve_plan,
    weeks,
)
from app.processing.csv_import import CanonicalRowCandidate


def captured() -> CapturedInput:
    return CapturedInput(
        report_id=uuid4(),
        owner_id=uuid4(),
        source_id=uuid4(),
        source_checksum="a" * 64,
        dataset_id=uuid4(),
        confirmation_id=uuid4(),
        canonical_data_identity="b" * 64,
        configuration_id=uuid4(),
        configuration_revision=1,
        period_revision=1,
        period=Period(start=date(2026, 1, 1), end=date(2026, 1, 31)),
        metric_result_set_id=uuid4(),
        draft_id=uuid4(),
        draft_revision=1,
        objectives_revision=1,
        semantic_input_identity="c" * 64,
        request="Analyze the confirmed data",
    )


def row(
    index: int,
    *,
    day: int = 5,
    campaign: str = "A",
    currency: str = "USD",
    clicks: int | None = 1,
    impressions: int | None = 10,
    spend: str | None = "0.10",
    leads: int | None = None,
) -> CanonicalRowCandidate:
    return CanonicalRowCandidate(
        index,
        date(2026, 1, day),
        campaign,
        currency,
        impressions,
        clicks,
        Decimal(spend) if spend is not None else None,
        leads,
    )


def analyze(
    rows: list[CanonicalRowCandidate],
    selection: PlanSelection,
    context: CapturedInput | None = None,
) -> Computation:
    context = context or captured()
    outcome = resolve_plan(selection, capabilities(rows, context))
    assert isinstance(outcome, Ready)
    return compute(outcome.plan, rows, context)


def test_sufficient_request_defaults_and_same_dataset_followup() -> None:
    context = captured()
    rows = [row(1), row(2, campaign="B")]
    caps = capabilities(rows, context)
    initial = resolve_plan(
        PlanSelection(operation="campaign_comparison", campaigns=["A", "B"], measures=["ctr"]), caps
    )
    assert isinstance(initial, Ready) and initial.plan.period == context.period
    followup = resolve_plan(PlanSelection(operation="weekly_trend"), caps, initial.plan)
    assert isinstance(followup, Ready)
    assert followup.plan.campaigns == ["A", "B"] and followup.plan.measures == ["ctr"]
    assert followup.plan.grouping == "campaign_week"
    default = resolve_plan(PlanSelection(), caps)
    assert isinstance(default, Ready) and {"clicks", "ctr", "cpl"} <= set(default.plan.measures)


@pytest.mark.parametrize(
    "selection,slot",
    [
        (PlanSelection(operation="campaign_comparison"), "campaign"),
        (PlanSelection(campaigns=["fuzzy A"]), "campaign"),
        (PlanSelection(currencies=["EUR"]), "scope_reduction"),
        (PlanSelection(period=Period(start=date(2025, 1, 1), end=date(2026, 1, 5))), "date"),
        (PlanSelection(operation="period_comparison"), "comparison_ranges"),
        (PlanSelection(operation="weekly_trend", grouping="none"), "intent"),
    ],
)
def test_genuine_unresolved_choices_are_typed(selection: PlanSelection, slot: str) -> None:
    result = resolve_plan(selection, capabilities([row(1)], captured()))
    assert isinstance(result, Clarification) and result.unresolved_slots[0].slot == slot


@pytest.mark.parametrize(
    "selection", [PlanSelection(measures=["roas"]), PlanSelection(operation="eval(request)")]
)
def test_unsupported_requests_have_truthful_available_alternatives(
    selection: PlanSelection,
) -> None:
    result = resolve_plan(selection, capabilities([row(1)], captured()))
    assert isinstance(result, Unsupported) and "ctr" in result.alternatives
    assert "cpl" not in result.alternatives and "leads" not in result.alternatives
    with pytest.raises(ValidationError):
        PlanSelection.model_validate({"expression": "rows.sum()"})


def test_aggregate_ratio_exact_decimal_totals_and_zero_numerator() -> None:
    result = analyze(
        [row(1), row(2, impressions=100, spend="0.20")],
        PlanSelection(measures=["ctr", "spend", "cpc"]),
    )
    ctr, spend, cpc = result.cells
    assert isinstance(ctr.outcome, Available) and ctr.outcome.value.startswith("1.818181818181")
    assert ctr.totals["clicks"] == "2" and ctr.totals["impressions"] == "110"
    assert isinstance(spend.outcome, Available) and Decimal(spend.outcome.value) == Decimal("0.30")
    assert isinstance(cpc.outcome, Available) and Decimal(cpc.outcome.value) == Decimal("0.15")
    zero = analyze([row(1, clicks=0, impressions=100)], PlanSelection(measures=["ctr", "cpc"]))
    assert (
        isinstance(zero.cells[0].outcome, Available) and Decimal(zero.cells[0].outcome.value) == 0
    )
    assert (
        isinstance(zero.cells[1].outcome, Unavailable)
        and zero.cells[1].outcome.reason == "zero_denominator"
    )


def test_missing_measures_remain_unavailable_and_currency_partitions_never_combine() -> None:
    rows = [row(1), row(2, currency="EUR", spend="9.00"), row(3, spend="0.20")]
    result = analyze(rows, PlanSelection(measures=["spend", "cpl", "ctr"]))
    money = [cell for cell in result.cells if cell.measure == "spend"]
    assert {
        cell.currency: cell.outcome.value for cell in money if isinstance(cell.outcome, Available)
    } == {"EUR": "9.00", "USD": "0.30"}
    cpl = [cell for cell in result.cells if cell.measure == "cpl"]
    assert all(
        isinstance(cell.outcome, Unavailable) and cell.outcome.reason == "missing_input"
        for cell in cpl
    )
    ctr = result.cells[-1]
    assert ctr.represented_currencies == ["EUR", "USD"] and ctr.totals["spend"] is None
    assert not any(cell.currency is None and cell.measure == "spend" for cell in result.cells)


def test_weekly_groups_include_partial_and_empty_buckets_without_zero_imputation() -> None:
    rows = [row(1, day=2), row(2, day=12, campaign="B")]
    result = analyze(
        rows,
        PlanSelection(operation="weekly_trend", campaigns=["A", "B"], measures=["ctr", "spend"]),
    )
    assert len(result.cells) == 20
    assert result.cells[0].bucket == Period(start=date(2026, 1, 1), end=date(2026, 1, 4))
    assert result.cells[0].partial_week
    empty = [cell for cell in result.cells if cell.selected_row_count == 0]
    assert empty and all(
        isinstance(cell.outcome, Unavailable)
        and cell.outcome.reason == "no_matching_rows"
        and set(cell.totals.values()) == {None}
        for cell in empty
    )
    assert result.views[0].cell_ids == [cell.id for cell in result.cells]
    assert set(result.views[1].cell_ids) == {
        cell.id for cell in result.cells if isinstance(cell.outcome, Available)
    }


def comparison_selection(*, end: int = 18, right_start: int = 12) -> PlanSelection:
    return PlanSelection(
        operation="period_comparison",
        measures=["ctr"],
        comparison=[
            Period(start=date(2026, 1, 5), end=date(2026, 1, 11)),
            Period(start=date(2026, 1, right_start), end=date(2026, 1, end)),
        ],
    )


def test_compatible_comparison_uses_exact_delta_percentage_points_and_cell_references() -> None:
    result = analyze([row(1), row(2, day=12, clicks=3)], comparison_selection())
    delta, relative = result.cells[-2:]
    assert (
        isinstance(delta.outcome, Available)
        and delta.outcome.value == "20"
        and delta.outcome.unit == "percentage_points"
    )
    assert isinstance(relative.outcome, Available) and relative.outcome.value == "200"
    assert delta.comparison_cell_ids == [result.cells[0].id, result.cells[1].id]
    zero = analyze([row(1, clicks=0), row(2, day=12, clicks=3)], comparison_selection())
    assert (
        isinstance(zero.cells[-1].outcome, Unavailable)
        and zero.cells[-1].outcome.reason == "zero_denominator"
    )


@pytest.mark.parametrize(
    "selection,attribute",
    [
        (comparison_selection(end=19), "duration"),
        (comparison_selection(end=19, right_start=13), "boundary_policy"),
    ],
)
def test_incomparable_periods_have_no_comparative_values(
    selection: PlanSelection, attribute: str
) -> None:
    result = analyze([row(1), row(2, day=13)], selection)
    assert all(
        isinstance(cell.outcome, Unavailable) and attribute in cell.outcome.details
        for cell in result.cells[-2:]
    )


def test_complete_scope_budgets_are_checked_before_execution() -> None:
    context = captured()
    caps = capabilities([row(1)], context)
    many = replace(caps, campaigns=tuple(f"Campaign {index}" for index in range(21)))
    assert isinstance(resolve_plan(PlanSelection(), many), Clarification)
    long = replace(caps, period=Period(start=date(2020, 1, 1), end=date(2026, 1, 31)))
    assert isinstance(resolve_plan(PlanSelection(operation="weekly_trend"), long), Clarification)
    dense = replace(
        caps,
        period=Period(start=date(2025, 1, 1), end=date(2026, 1, 31)),
        campaigns=tuple(f"C{index}" for index in range(20)),
        currencies=("EUR", "USD"),
        fields=frozenset({"impressions", "clicks", "spend", "leads"}),
    )
    outcome = resolve_plan(PlanSelection(operation="weekly_trend", grouping="campaign_week"), dense)
    assert (
        isinstance(outcome, Clarification) and outcome.unresolved_slots[0].slot == "scope_reduction"
    )


def test_frozen_input_reproduces_cells_hash_and_provenance_without_row_order_dependence() -> None:
    context = captured()
    rows = [row(1), row(2, campaign="B", spend="0.20")]
    selection = PlanSelection(grouping="campaign", measures=["ctr", "spend"])
    first = analyze(rows, selection, context)
    second = analyze(list(reversed(rows)), selection, context)
    assert first == second and first.numeric_source_hash == second.numeric_source_hash
    assert first.provenance.source_checksum == context.source_checksum
    assert all(
        cell.canonical_data_identity == context.canonical_data_identity for cell in first.cells
    )
    assert cell_budget(first.plan, capabilities(rows, context)) == len(first.cells)


def test_calendar_edges_and_invalid_canonical_values() -> None:
    assert weeks(Period(start=date(9999, 12, 30), end=date.max))[-1].end == date.max
    for invalid in [Decimal("NaN"), Decimal("Infinity"), Decimal("-1")]:
        with pytest.raises(ValueError, match="canonical measure"):
            capabilities([replace(row(1), spend=invalid)], captured())


def test_exact_week_and_cell_budget_boundaries() -> None:
    context = captured()
    base = capabilities([row(1)], context)
    start = date(2024, 1, 1)
    hundred = Period(start=start, end=start + timedelta(days=699))
    dense = replace(
        base,
        period=hundred,
        campaigns=tuple(f"C{index}" for index in range(10)),
        currencies=("EUR", "USD"),
        fields=frozenset({"impressions", "clicks", "spend", "leads"}),
    )
    selection = PlanSelection(
        operation="weekly_trend", grouping="campaign_week", measures=["ctr", "spend", "cpc"]
    )
    exact = resolve_plan(selection, dense)
    assert isinstance(exact, Ready) and cell_budget(exact.plan, dense) == 5000
    larger = replace(dense, period=Period(start=start, end=hundred.end + timedelta(days=7)))
    assert isinstance(resolve_plan(selection, larger), Clarification)
    boundaries: list[tuple[int, type[Ready] | type[Clarification]]] = [
        (104, Ready),
        (105, Clarification),
    ]
    for count, expected in boundaries:
        caps = replace(base, period=Period(start=start, end=start + timedelta(days=7 * count - 1)))
        assert isinstance(
            resolve_plan(PlanSelection(operation="weekly_trend", measures=["ctr"]), caps), expected
        )


def test_filtered_subset_has_exact_effective_period_and_large_decimal_totals() -> None:
    spend = "1234567890123456789012345678901234567890.01"
    rows = [
        row(1, spend=spend),
        row(2, spend="0.02"),
        row(3, campaign="B", spend="900"),
        row(4, day=12, spend="800"),
    ]
    result = analyze(
        rows,
        PlanSelection(
            measures=["spend", "cpc"],
            campaigns=["A"],
            currencies=["USD"],
            period=Period(start=date(2026, 1, 5), end=date(2026, 1, 11)),
        ),
    )
    spend_cell = result.cells[0]
    assert spend_cell.totals["spend"] == "1234567890123456789012345678901234567890.03"
    assert spend_cell.selected_row_count == 2 and spend_cell.campaigns == ["A"]
    assert spend_cell.period == result.plan.period and spend_cell.currencies == ["USD"]
