"""Backend-only provider lifecycle for each bounded conversational call."""

from typing import cast

from openai import AsyncOpenAI
from pydantic import ValidationError

from app.ai.conversation import IntentExecution, NarrativeExecution, OpenAIConversationAdapter
from app.ai.errors import AnalysisExecutionFailure
from app.ai.openai_adapter import OpenAIClient
from app.core.config import Settings


class ProductionConversationRunner:
    @property
    def model(self) -> str:
        try:
            return Settings().openai_model
        except ValidationError as error:
            raise AnalysisExecutionFailure("provider_unavailable", retryable=False) from error

    async def _run(
        self, phase: str, payload: str, digest: str
    ) -> IntentExecution | NarrativeExecution:
        try:
            settings = Settings()
        except ValidationError as error:
            raise AnalysisExecutionFailure("provider_unavailable", retryable=False) from error
        client = AsyncOpenAI(
            api_key=settings.openai_api_key.get_secret_value(),
            timeout=settings.openai_timeout_seconds,
            max_retries=0,
        )
        try:
            adapter = OpenAIConversationAdapter(settings, cast(OpenAIClient, client))
            return (
                await adapter.intent(payload, digest)
                if phase == "intent"
                else await adapter.narrative(payload, digest)
            )
        finally:
            await client.close()

    async def intent(self, payload: str, digest: str) -> IntentExecution:
        result = await self._run("intent", payload, digest)
        assert isinstance(result, IntentExecution)
        return result

    async def narrative(self, payload: str, digest: str) -> NarrativeExecution:
        result = await self._run("narrative", payload, digest)
        assert isinstance(result, NarrativeExecution)
        return result
