from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import (
    Conversation,
    Document,
    DocumentChunk,
    Message,
    UsageLog,
    UserFeedback,
)
from app.schemas.schemas import (
    AnalyticsOverviewResponse,
    DailyMetricPoint,
    ModelUsagePoint,
)


async def get_workspace_analytics(
    session: AsyncSession,
    workspace_id: UUID,
    days: int = 14,
) -> AnalyticsOverviewResponse:
    days = max(1, min(days, 90))
    now = datetime.now(timezone.utc)
    start_dt = now - timedelta(days=days - 1)

    # Document counts by status
    doc_rows = (
        await session.execute(
            select(Document.status, func.count(Document.id))
            .where(Document.workspace_id == workspace_id)
            .group_by(Document.status)
        )
    ).all()
    doc_counts = {str(s): int(c) for s, c in doc_rows}
    completed_docs = doc_counts.get("COMPLETED", 0)
    failed_docs = doc_counts.get("FAILED", 0)
    processing_docs = doc_counts.get("PROCESSING", 0) + doc_counts.get("UPLOADED", 0)
    total_docs = sum(doc_counts.values())
    finished_docs = completed_docs + failed_docs
    success_rate = round((completed_docs / finished_docs) * 100, 1) if finished_docs > 0 else 0.0

    # Conversations & Questions
    total_conversations = int(
        (
            await session.execute(
                select(func.count(Conversation.id)).where(Conversation.workspace_id == workspace_id)
            )
        ).scalar_one()
    )
    total_questions = int(
        (
            await session.execute(
                select(func.count(Message.id)).where(
                    Message.workspace_id == workspace_id, Message.role == "user"
                )
            )
        ).scalar_one()
    )

    # Chunks & Embeddings
    total_chunks = int(
        (
            await session.execute(
                select(func.count(DocumentChunk.id)).where(DocumentChunk.workspace_id == workspace_id)
            )
        ).scalar_one()
    )
    total_embeddings = int(
        (
            await session.execute(
                select(func.count(UsageLog.id)).where(
                    UsageLog.workspace_id == workspace_id, UsageLog.event_type == "embedding"
                )
            )
        ).scalar_one()
    )

    # Usage totals
    usage_totals = (
        await session.execute(
            select(
                func.coalesce(func.sum(UsageLog.input_tokens), 0),
                func.coalesce(func.sum(UsageLog.output_tokens), 0),
                func.coalesce(func.sum(UsageLog.total_tokens), 0),
                func.coalesce(func.sum(UsageLog.estimated_cost_usd), 0),
                func.count(func.distinct(UsageLog.user_id)),
            ).where(UsageLog.workspace_id == workspace_id)
        )
    ).one()

    total_in_tok = int(usage_totals[0] or 0)
    total_out_tok = int(usage_totals[1] or 0)
    total_tok = int(usage_totals[2] or 0)
    total_cost = round(float(usage_totals[3] or 0.0), 6)
    active_users = int(usage_totals[4] or 0)

    # Average chat response latency
    avg_latency_raw = (
        await session.execute(
            select(func.avg(Message.latency_ms)).where(
                Message.workspace_id == workspace_id,
                Message.role == "assistant",
                Message.latency_ms.is_not(None),
            )
        )
    ).scalar_one()
    avg_latency_ms = round(float(avg_latency_raw or 0.0), 1)

    # Feedback positivity
    fb_rows = (
        await session.execute(
            select(UserFeedback.rating, func.count(UserFeedback.id))
            .where(UserFeedback.workspace_id == workspace_id)
            .group_by(UserFeedback.rating)
        )
    ).all()
    fb_map = {int(r): int(c) for r, c in fb_rows}
    fb_total = sum(fb_map.values())
    pos_rate = round((fb_map.get(1, 0) / fb_total) * 100, 1) if fb_total > 0 else None

    # Build day buckets across requested window
    daily: dict[str, dict] = {}
    for offset in range(days):
        d_str = (start_dt + timedelta(days=offset)).strftime("%Y-%m-%d")
        daily[d_str] = {
            "questions": 0,
            "tokens": 0,
            "uploads": 0,
            "cost_usd": 0.0,
            "lat_sum": 0.0,
            "lat_cnt": 0,
        }

    recent_logs = (
        await session.execute(
            select(UsageLog).where(
                UsageLog.workspace_id == workspace_id, UsageLog.created_at >= start_dt
            )
        )
    ).scalars().all()

    model_agg: dict[str, dict] = defaultdict(lambda: {"requests": 0, "tokens": 0, "cost": 0.0})
    for log in recent_logs:
        key = log.created_at.strftime("%Y-%m-%d")
        if key in daily:
            daily[key]["tokens"] += int(log.total_tokens or 0)
            daily[key]["cost_usd"] += float(log.estimated_cost_usd or 0.0)
            if log.event_type == "chat":
                daily[key]["questions"] += 1
                if log.latency_ms is not None:
                    daily[key]["lat_sum"] += log.latency_ms
                    daily[key]["lat_cnt"] += 1
            elif log.event_type == "upload":
                daily[key]["uploads"] += 1
        m_name = log.model or log.event_type
        model_agg[m_name]["requests"] += 1
        model_agg[m_name]["tokens"] += int(log.total_tokens or 0)
        model_agg[m_name]["cost"] += float(log.estimated_cost_usd or 0.0)

    # Also capture uploads directly from documents table in case logs predated events
    recent_docs = (
        await session.execute(
            select(Document.created_at).where(
                Document.workspace_id == workspace_id, Document.created_at >= start_dt
            )
        )
    ).scalars().all()
    upload_seen: dict[str, int] = defaultdict(int)
    for dt in recent_docs:
        upload_seen[dt.strftime("%Y-%m-%d")] += 1
    for d_str, cnt in upload_seen.items():
        if d_str in daily:
            daily[d_str]["uploads"] = max(daily[d_str]["uploads"], cnt)

    daily_series = [
        DailyMetricPoint(
            date=d_str,
            questions=v["questions"],
            tokens=v["tokens"],
            uploads=v["uploads"],
            cost_usd=round(v["cost_usd"], 6),
            avg_latency_ms=round(v["lat_sum"] / v["lat_cnt"], 1) if v["lat_cnt"] else 0.0,
        )
        for d_str, v in sorted(daily.items())
    ]

    model_series = sorted(
        [
            ModelUsagePoint(
                model=m,
                requests=v["requests"],
                tokens=v["tokens"],
                cost_usd=round(v["cost"], 6),
            )
            for m, v in model_agg.items()
        ],
        key=lambda x: x.tokens,
        reverse=True,
    )

    return AnalyticsOverviewResponse(
        total_documents=total_docs,
        completed_documents=completed_docs,
        failed_documents=failed_docs,
        processing_documents=processing_docs,
        total_conversations=total_conversations,
        total_questions=total_questions,
        total_chunks=total_chunks,
        total_embeddings=total_embeddings,
        total_input_tokens=total_in_tok,
        total_output_tokens=total_out_tok,
        total_tokens=total_tok,
        estimated_cost_usd=total_cost,
        avg_latency_ms=avg_latency_ms,
        processing_success_rate=success_rate,
        positive_feedback_rate=pos_rate,
        active_users=active_users,
        daily_usage=daily_series,
        model_usage=model_series,
    )
