from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

import pytest
from pydantic import TypeAdapter, ValidationError

from app.api.conversation_schemas import AnswerTurn, CreateTurn, MessagePublic, RetryTurn
from app.conversation.contracts import AnalysisPlan, AnswerValue, ComputedCell, IntentOutcome


def plan() -> dict[str, object]:
    return {
        "operation": "overview",
        "measures": ["ctr"],
        "period": {"start": "2026-01-01", "end": "2026-01-31"},
    }


@pytest.mark.parametrize(
    "outcome",
    [
        {"kind": "ready", "plan": plan()},
        {
            "kind": "clarification",
            "unresolved_slots": [
                {
                    "slot": "campaign",
                    "reason": "Select the pair to compare",
                    "answer_kind": "multi_choice",
                }
            ],
        },
        {
            "kind": "unsupported",
            "requirements": ["Revenue is unavailable"],
            "alternatives": ["ctr"],
        },
        {"kind": "needs_data_review", "reason": "Correct the mapping and confirm the import"},
    ],
)
def test_intent_discriminators(outcome: dict[str, object]) -> None:
    adapter: TypeAdapter[Any] = TypeAdapter(IntentOutcome)
    parsed = adapter.validate_python(outcome)
    assert adapter.validate_json(parsed.model_dump_json()) == parsed


@pytest.mark.parametrize(
    "changes",
    [
        {"operation": "python", "expression": "eval(request)"},
        {"measures": ["roas"]},
        {"measures": ["ctr", "ctr"]},
        {"formula": "clicks / impressions"},
        {"numeric_override": "100"},
        {"campaigns": ["x"] * 21},
        {"currencies": ["usd"]},
        {"operation": "campaign_comparison", "campaigns": ["one"]},
        {"operation": "period_comparison", "comparison": []},
        {"period": {"start": "2026-02-01", "end": "2026-01-01"}},
    ],
)
def test_plans_reject_executable_or_invalid_choices(changes: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        AnalysisPlan.model_validate(plan() | changes)


def test_answers_cannot_supply_numeric_overrides_or_duplicate_choices() -> None:
    choice = str(uuid4())
    adapter: TypeAdapter[Any] = TypeAdapter(AnswerValue)
    for value in [
        {"kind": "number", "value": 100},
        {"kind": "single_choice", "choice_id": choice, "override": 100},
        {"kind": "multi_choice", "choice_ids": [choice, choice]},
        {"kind": "text", "text": " "},
        {"kind": "date_range", "start": "2026-02-01", "end": "2026-01-01"},
    ]:
        with pytest.raises(ValidationError):
            adapter.validate_python(value)


def test_computed_cells_require_exact_numbers_and_exclusive_unavailability() -> None:
    cell: dict[str, Any] = {
        "id": str(uuid4()),
        "dataset_id": str(uuid4()),
        "measure": "ctr",
        "canonical_data_identity": "a" * 64,
        "period": {"start": "2026-01-01", "end": "2026-01-31"},
        "campaigns": [],
        "currencies": [],
        "campaign": None,
        "currency": None,
        "bucket": None,
        "selected_row_count": 0,
        "totals": {"clicks": None},
        "outcome": {"status": "unavailable", "reason": "missing_input", "details": ["clicks"]},
    }
    assert ComputedCell.model_validate(cell).outcome.status == "unavailable"
    for outcome in [
        {"status": "unavailable", "reason": "missing_input", "value": "0"},
        {"status": "available", "value": 0.1, "unit": "percent"},
        {"status": "available", "value": "NaN", "unit": "percent"},
        {"status": "available", "value": "Infinity", "unit": "percent"},
    ]:
        with pytest.raises(ValidationError):
            ComputedCell.model_validate(cell | {"outcome": outcome})


@pytest.mark.parametrize(
    "field,value",
    [
        ("expected_conversation_revision", -1),
        ("expected_conversation_revision", "1"),
        ("expected_draft_revision", True),
        ("expected_draft_revision", 0),
        ("request", " " * 20),
        ("request", "x" * 2001),
        ("canonical_data_identity", "A" * 64),
        ("context_turn_id", "foreign-invalid-id"),
    ],
)
def test_create_command_scalar_bounds(field: str, value: object) -> None:
    example = CreateTurn.model_json_schema()["examples"][0]
    with pytest.raises(ValidationError):
        CreateTurn.model_validate(example | {field: value})


def test_answer_set_and_retry_limits() -> None:
    example = AnswerTurn.model_json_schema()["examples"][0]
    for answers in [[], example["answers"] * 2, example["answers"] * 6]:
        with pytest.raises(ValidationError):
            AnswerTurn.model_validate(example | {"answers": answers})
    question = str(uuid4())
    for value in [
        {"kind": "multi_choice", "choice_ids": [str(uuid4()) for _ in range(21)]},
        {"kind": "date_range", "start": "2026-01-01T00:00:00Z", "end": "2026-01-02"},
        {"kind": "date_range", "start": 1767225600, "end": "2026-01-02"},
        {"kind": "text", "text": "x" * 2001},
    ]:
        with pytest.raises(ValidationError):
            AnswerTurn.model_validate(
                example | {"answers": [{"question_id": question, "value": value}]}
            )
    retry = RetryTurn.model_json_schema()["examples"][0]
    for attempts in [0, 4, "1", True]:
        with pytest.raises(ValidationError):
            RetryTurn.model_validate(retry | {"expected_attempt_count": attempts})


def test_message_instants_serialize_in_utc() -> None:
    message = MessagePublic(
        id=uuid4(),
        report_id=uuid4(),
        turn_id=uuid4(),
        step_id=uuid4(),
        ordinal=1,
        role="user",
        kind="request",
        content="Analyze CTR",
        created_at=datetime(2026, 1, 1, 7, tzinfo=timezone(timedelta(hours=7))),
    )
    assert message.model_dump(mode="json")["created_at"] == "2026-01-01T00:00:00Z"
