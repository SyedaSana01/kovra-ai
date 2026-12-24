from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import WorkspaceContext, get_workspace_context
from app.db.session import get_db
from app.schemas.schemas import AnalyticsOverviewResponse
from app.services.analytics import get_workspace_analytics

router = APIRouter(prefix="/analytics", tags=["Analytics"])


@router.get("/overview", response_model=AnalyticsOverviewResponse)
async def analytics_overview(
    days: int = Query(default=14, ge=1, le=90),
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    return await get_workspace_analytics(session, ctx.workspace.id, days=days)
