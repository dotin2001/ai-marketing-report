"""Invalidate outstanding intent in the same report-locked input transaction."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.conversation_models import ConversationTurn, ReportConversation
from app.db.models import Report


async def stale_conversations(session: AsyncSession, owner_id: UUID, report_id: UUID) -> None:
    # Take the same outer lock even for repository callers without a service lock.
    await session.scalar(
        select(Report.id)
        .where(Report.id == report_id, Report.owner_id == owner_id)
        .with_for_update()
    )
    conversation = await session.scalar(
        select(ReportConversation)
        .where(ReportConversation.report_id == report_id, ReportConversation.owner_id == owner_id)
        .with_for_update()
    )
    if conversation is None:
        return
    turns = list(
        (
            await session.scalars(
                select(ConversationTurn)
                .where(
                    ConversationTurn.report_id == report_id,
                    ConversationTurn.owner_id == owner_id,
                    ConversationTurn.status.in_(["processing", "awaiting_answer", "failed"]),
                )
                .with_for_update()
            )
        ).all()
    )
    if turns:
        conversation.revision += 1
        for turn in turns:
            turn.revision += 1
            turn.status = "stale"
        await session.flush()
