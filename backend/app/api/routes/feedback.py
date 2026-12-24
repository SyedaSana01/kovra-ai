from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import WorkspaceContext, get_workspace_context
from app.core.exceptions import NotFoundError
from app.db.models import Message, UserFeedback
from app.db.session import get_db
from app.schemas.schemas import FeedbackRequest

router = APIRouter(tags=["Feedback"])


@router.post("/feedback", status_code=status.HTTP_201_CREATED)
async def submit_feedback(
    payload: FeedbackRequest,
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    msg = await session.get(Message, payload.message_id)
    if not msg or msg.workspace_id != ctx.workspace.id:
        raise NotFoundError("Message not found")

    existing = (
        await session.execute(
            select(UserFeedback).where(
                UserFeedback.message_id == payload.message_id,
                UserFeedback.user_id == ctx.user.id,
            )
        )
    ).scalar_one_or_none()

    if existing:
        existing.rating = payload.rating
        existing.comment = payload.comment
    else:
        existing = UserFeedback(
            workspace_id=ctx.workspace.id,
            message_id=payload.message_id,
            user_id=ctx.user.id,
            rating=payload.rating,
            comment=payload.comment,
        )
        session.add(existing)

    await session.commit()
    return {
        "id": str(existing.id),
        "message_id": str(payload.message_id),
        "rating": payload.rating,
        "comment": payload.comment,
    }
