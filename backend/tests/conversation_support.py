"""Deterministic provider fake; all arithmetic remains in production processing."""

import json
from typing import Any

from app.ai.conversation import (
    INTENT_PROMPT,
    NARRATIVE_PROMPT,
    CallMetadata,
    ConversationNarrative,
    IntentDirective,
    IntentExecution,
    NarrativeExecution,
)
from app.ai.errors import AnalysisExecutionFailure
from app.conversation.contracts import UnresolvedSlot
from app.processing.conversation_analysis import PlanSelection


def data_block(payload: str) -> dict[str, Any]:
    return json.loads(payload.split("\n", 1)[1].rsplit("\n", 1)[0])  # type: ignore[no-any-return]


def metadata(prompt: str, digest: str) -> CallMetadata:
    return CallMetadata(
        model_identifier="deterministic-conversation",
        prompt_version=prompt,
        request_digest=digest,
        response_id="resp_deterministic",
    )


def narrative_for(data: dict[str, Any]) -> ConversationNarrative:
    cells = data["cells"]
    available = [cell for cell in cells if cell["outcome"]["status"] == "available"]
    summary: dict[str, Any] = {
        "ordinal": 1,
        "classification": "hypothesis",
        "content": "Additional confirmed data may clarify this analysis.",
        "cell_ids": [],
        "numeric_assertions": [],
        "unavailable_reasons": [],
    }
    if available:
        cell = available[0]
        assertion = {
            key: cell[key]
            for key in (
                "period",
                "bucket",
                "campaign",
                "currency",
                "campaigns",
                "currencies",
                "represented_currencies",
                "comparison_cell_ids",
            )
        }
        assertion.update(
            cell_id=cell["id"], value=cell["outcome"]["value"], unit=cell["outcome"]["unit"]
        )
        summary.update(
            classification="observation",
            content="The confirmed dataset supports the displayed metric.",
            cell_ids=[cell["id"]],
            numeric_assertions=[assertion],
        )
    gaps = []
    for cell in cells:
        if cell["outcome"]["status"] == "unavailable":
            gaps.append(
                {
                    "ordinal": 1,
                    "classification": "observation",
                    "content": "This metric is unavailable from the confirmed inputs.",
                    "cell_ids": [cell["id"]],
                    "numeric_assertions": [],
                    "unavailable_reasons": [
                        {"cell_id": cell["id"], "reason": cell["outcome"]["reason"]}
                    ],
                }
            )
            break
    return ConversationNarrative.model_validate(
        {
            "summary": [summary],
            "findings": [],
            "anomalies": [],
            "recommendations": [],
            "data_gaps": gaps,
        }
    )


class DeterministicConversationRunner:
    model = "deterministic-conversation"

    def __init__(self) -> None:
        self.intent_calls = 0
        self.narrative_calls = 0
        self.fail_narrative_once = False
        self.fail_intent: str | None = None

    async def intent(self, payload: str, digest: str) -> IntentExecution:
        self.intent_calls += 1
        if self.fail_intent:
            raise AnalysisExecutionFailure(
                self.fail_intent,
                retryable=self.fail_intent
                in {"provider_timeout", "provider_unavailable", "incomplete_response"},
            )
        data = data_block(payload)
        request = data["request"].lower()
        kind = "ready"
        slots: list[UnresolvedSlot] = []
        requirements = []
        reason = None
        selection = PlanSelection(measures=["cpl"] if "cpl" in request else ["ctr"])
        if "roas" in request:
            kind, requirements = "unsupported", ["Revenue is absent from the canonical contract."]
        elif "minor units" in request or "wrong column" in request:
            kind, reason = "needs_data_review", "Correct and confirm the imported mapping."
        elif "week" in request:
            selection = PlanSelection(operation="weekly_trend")
        elif "compare" in request:
            campaigns = [label for label in data.get("campaigns", []) if label.lower() in request]
            if (
                not campaigns
                and not data["answers"].get("campaign")
                and not data.get("previous_plan")
            ):
                kind = "clarification"
                slots = [
                    UnresolvedSlot(
                        slot="campaign",
                        reason="Select the comparison campaigns.",
                        answer_kind="multi_choice",
                        minimum_selections=2,
                        maximum_selections=2,
                    )
                ]
            selection = PlanSelection(
                operation="campaign_comparison", campaigns=campaigns or None, measures=["ctr"]
            )
        return IntentExecution(
            directive=IntentDirective(
                kind=kind,
                selection=selection,
                unresolved_slots=slots,
                requirements=requirements,
                alternatives=[],
                reason=reason,
            ),
            metadata=metadata(INTENT_PROMPT, digest),
        )

    async def narrative(self, payload: str, digest: str) -> NarrativeExecution:
        self.narrative_calls += 1
        if self.fail_narrative_once:
            self.fail_narrative_once = False
            raise AnalysisExecutionFailure("provider_timeout")
        return NarrativeExecution(
            narrative=narrative_for(data_block(payload)),
            metadata=metadata(NARRATIVE_PROMPT, digest),
        )
