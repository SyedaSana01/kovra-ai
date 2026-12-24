from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import WorkspaceContext, get_workspace_context
from app.db.models import UsageLog
from app.db.session import get_db
from app.schemas.schemas import SearchHit, SearchRequest, SearchResponse
from app.services.rag import retrieve_chunks

router = APIRouter(tags=["Search"])


@router.post("/search", response_model=SearchResponse)
async def search_knowledge_base(
    payload: SearchRequest,
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    chosen_mode = payload.mode or ctx.workspace.default_retrieval_mode or "hybrid"
    hits, latency_ms, embedding_used, warning = await retrieve_chunks(
        session,
        ctx.workspace.id,
        payload.query,
        mode=chosen_mode,
        collection_id=payload.collection_id,
        document_ids=payload.document_ids,
        file_types=payload.file_types,
        date_from=payload.date_from,
        date_to=payload.date_to,
        top_k=payload.top_k,
        min_score=payload.min_score,
        rerank=payload.rerank,
    )

    session.add(
        UsageLog(
            workspace_id=ctx.workspace.id,
            user_id=ctx.user.id,
            event_type="search",
            latency_ms=latency_ms,
            status="success",
            metadata_={
                "mode": chosen_mode,
                "hits": len(hits),
                "embedding_used": embedding_used,
            },
        )
    )
    await session.commit()

    return SearchResponse(
        query=payload.query,
        mode=chosen_mode,  # type: ignore[arg-type]
        total_hits=len(hits),
        latency_ms=latency_ms,
        embedding_used=embedding_used,
        warning=warning,
        hits=[
            SearchHit(
                chunk_id=h.chunk_id,
                document_id=h.document_id,
                document_title=h.document_title,
                original_filename=h.original_filename,
                file_type=h.file_type,
                chunk_index=h.chunk_index,
                page_number=h.page_number,
                section_title=h.section_title,
                content=h.content,
                highlighted_excerpt=h.highlighted_excerpt,
                vector_score=h.vector_score,
                keyword_score=h.keyword_score,
                score=h.score,
                created_at=h.created_at,
                metadata=h.metadata,
            )
            for h in hits
        ],
    )
