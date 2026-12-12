from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any, cast
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.jobs import analysis_worker
from tests.conversation_support import DeterministicConversationRunner


class DispatchSession:
    def __init__(self, kind: str | None) -> None:
        self.kind = kind

    async def scalar(self, query: Any) -> str | None:
        return self.kind


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["conversation", None])
async def test_dispatch_happens_before_legacy_claim_or_context(
    monkeypatch: pytest.MonkeyPatch, kind: str | None
) -> None:
    @asynccontextmanager
    async def sessions() -> AsyncIterator[DispatchSession]:
        yield DispatchSession(kind)

    execute = AsyncMock(return_value=True)
    legacy_claim = AsyncMock(side_effect=AssertionError("legacy claim must not run"))
    monkeypatch.setattr(analysis_worker, "execute_conversation", execute)
    monkeypatch.setattr(analysis_worker, "claim_analysis_job", legacy_claim)
    owner, report, job = uuid4(), uuid4(), uuid4()
    runner = DeterministicConversationRunner()
    result = await analysis_worker.execute_analysis(
        cast(async_sessionmaker[AsyncSession], sessions),
        owner,
        report,
        job,
        1,
        conversation_runner=runner,
    )
    assert result is (kind == "conversation")
    assert execute.await_count == int(kind == "conversation") and legacy_claim.await_count == 0
