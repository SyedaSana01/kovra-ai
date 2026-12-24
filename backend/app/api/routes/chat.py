from __future__ import annotations

import json
import time
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, status
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import WorkspaceContext, get_workspace_context
from app.core.config import get_settings
from app.core.exceptions import NotFoundError, ServiceUnavailableError
from app.core.logging import get_logger
from app.db.models import (
    Conversation,
    DocumentCollection,
    Message,
    MessageCitation,
    UsageLog,
    UserFeedback,
)
from app.db.session import get_db, get_session_factory
from app.schemas.schemas import (
    ChatRequest,
    CitationResponse,
    ConversationCreateRequest,
    ConversationDetailResponse,
    ConversationResponse,
    ConversationUpdateRequest,
    MessageResponse,
)
from app.services.llm import get_llm_provider
from app.services.rag import (
    build_rag_messages,
    detect_insufficient_evidence,
    retrieve_chunks,
)
from app.services.telemetry import trace_rag_call

logger = get_logger("kovra.routes.chat")
router = APIRouter(tags=["Chat & Conversations"])


def _sse_event(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


async def _load_conversation_for_user(
    session: AsyncSession, conversation_id: UUID, ctx: WorkspaceContext
) -> Conversation:
    conv = await session.get(Conversation, conversation_id)
    if not conv or conv.workspace_id != ctx.workspace.id:
        raise NotFoundError("Conversation not found")
    if conv.user_id != ctx.user.id and ctx.role not in ("owner", "admin"):
        raise NotFoundError("Conversation not found")
    return conv


@router.get("/conversations", response_model=list[ConversationResponse])
async def list_conversations(
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    stmt = select(Conversation).where(
        Conversation.workspace_id == ctx.workspace.id,
        Conversation.user_id == ctx.user.id,
    )
    convs = (await session.execute(stmt.order_by(Conversation.updated_at.desc()).limit(100))).scalars().all()
    results: list[ConversationResponse] = []
    for c in convs:
        m_cnt = int(
            (
                await session.execute(
                    select(func.count(Message.id)).where(Message.conversation_id == c.id)
                )
            ).scalar_one()
        )
        results.append(
            ConversationResponse(
                id=c.id,
                workspace_id=c.workspace_id,
                user_id=c.user_id,
                collection_id=c.collection_id,
                title=c.title,
                message_count=m_cnt,
                created_at=c.created_at,
                updated_at=c.updated_at,
            )
        )
    return results


@router.post("/conversations", response_model=ConversationResponse, status_code=status.HTTP_201_CREATED)
async def create_conversation(
    payload: ConversationCreateRequest,
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    if payload.collection_id:
        col = await session.get(DocumentCollection, payload.collection_id)
        if not col or col.workspace_id != ctx.workspace.id:
            raise NotFoundError("Collection not found")
    conv = Conversation(
        workspace_id=ctx.workspace.id,
        user_id=ctx.user.id,
        collection_id=payload.collection_id,
        title=payload.title.strip(),
    )
    session.add(conv)
    await session.commit()
    await session.refresh(conv)
    return ConversationResponse(
        id=conv.id,
        workspace_id=conv.workspace_id,
        user_id=conv.user_id,
        collection_id=conv.collection_id,
        title=conv.title,
        message_count=0,
        created_at=conv.created_at,
        updated_at=conv.updated_at,
    )


@router.get("/conversations/{conversation_id}", response_model=ConversationDetailResponse)
async def get_conversation(
    conversation_id: UUID,
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    conv = await _load_conversation_for_user(session, conversation_id, ctx)
    msgs = (
        await session.execute(
            select(Message)
            .where(Message.conversation_id == conv.id)
            .order_by(Message.created_at.asc())
        )
    ).scalars().all()

    msg_responses: list[MessageResponse] = []
    for m in msgs:
        cits = (
            await session.execute(
                select(MessageCitation)
                .where(MessageCitation.message_id == m.id)
                .order_by(MessageCitation.citation_index.asc())
            )
        ).scalars().all()
        fb = (
            await session.execute(
                select(UserFeedback.rating).where(
                    UserFeedback.message_id == m.id,
                    UserFeedback.user_id == ctx.user.id,
                )
            )
        ).scalar_one_or_none()
        msg_responses.append(
            MessageResponse(
                id=m.id,
                conversation_id=m.conversation_id,
                role=m.role,  # type: ignore[arg-type]
                content=m.content,
                model=m.model,
                input_tokens=m.input_tokens,
                output_tokens=m.output_tokens,
                latency_ms=m.latency_ms,
                retrieval_mode=m.retrieval_mode,
                insufficient_evidence=m.insufficient_evidence,
                citations=[
                    CitationResponse(
                        id=c.id,
                        citation_index=c.citation_index,
                        document_id=c.document_id,
                        chunk_id=c.chunk_id,
                        document_title=c.document_title,
                        page_number=c.page_number,
                        excerpt=c.excerpt,
                        score=c.score,
                        vector_score=c.vector_score,
                        keyword_score=c.keyword_score,
                    )
                    for c in cits
                ],
                user_feedback=int(fb) if fb is not None else None,
                created_at=m.created_at,
            )
        )

    return ConversationDetailResponse(
        id=conv.id,
        workspace_id=conv.workspace_id,
        user_id=conv.user_id,
        collection_id=conv.collection_id,
        title=conv.title,
        message_count=len(msg_responses),
        created_at=conv.created_at,
        updated_at=conv.updated_at,
        messages=msg_responses,
    )


@router.patch("/conversations/{conversation_id}", response_model=ConversationResponse)
async def update_conversation(
    conversation_id: UUID,
    payload: ConversationUpdateRequest,
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    conv = await _load_conversation_for_user(session, conversation_id, ctx)
    if payload.title is not None:
        conv.title = payload.title.strip()
    if payload.collection_id is not None:
        col = await session.get(DocumentCollection, payload.collection_id)
        if not col or col.workspace_id != ctx.workspace.id:
            raise NotFoundError("Collection not found")
        conv.collection_id = payload.collection_id
    await session.commit()
    await session.refresh(conv)
    m_cnt = int(
        (
            await session.execute(
                select(func.count(Message.id)).where(Message.conversation_id == conv.id)
            )
        ).scalar_one()
    )
    return ConversationResponse(
        id=conv.id,
        workspace_id=conv.workspace_id,
        user_id=conv.user_id,
        collection_id=conv.collection_id,
        title=conv.title,
        message_count=m_cnt,
        created_at=conv.created_at,
        updated_at=conv.updated_at,
    )


@router.delete("/conversations/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(
    conversation_id: UUID,
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    conv = await _load_conversation_for_user(session, conversation_id, ctx)
    await session.delete(conv)
    await session.commit()


@router.delete("/conversations/{conversation_id}/messages", status_code=status.HTTP_204_NO_CONTENT)
async def clear_conversation_messages(
    conversation_id: UUID,
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    from sqlalchemy import delete as sql_delete

    conv = await _load_conversation_for_user(session, conversation_id, ctx)
    await session.execute(sql_delete(Message).where(Message.conversation_id == conv.id))
    await session.commit()


@router.post("/chat")
async def chat_endpoint(
    payload: ChatRequest,
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    settings = get_settings()
    llm = get_llm_provider()

    if payload.collection_id:
        col = await session.get(DocumentCollection, payload.collection_id)
        if not col or col.workspace_id != ctx.workspace.id:
            raise NotFoundError("Selected collection not found in this workspace")

    # Resolve or create conversation
    if payload.conversation_id:
        conv = await _load_conversation_for_user(session, payload.conversation_id, ctx)
        if payload.collection_id is not None:
            conv.collection_id = payload.collection_id
    else:
        title = payload.message.strip().replace("\n", " ")[:64]
        conv = Conversation(
            workspace_id=ctx.workspace.id,
            user_id=ctx.user.id,
            collection_id=payload.collection_id,
            title=title or "New conversation",
        )
        session.add(conv)
        await session.flush()

    # Load prior history for follow-up continuity
    prior_msgs = (
        await session.execute(
            select(Message)
            .where(Message.conversation_id == conv.id)
            .order_by(Message.created_at.asc())
        )
    ).scalars().all()
    history = [{"role": m.role, "content": m.content} for m in prior_msgs if m.role in ("user", "assistant")]

    chosen_mode = payload.retrieval_mode or ctx.workspace.default_retrieval_mode or "hybrid"
    chosen_temp = payload.temperature if payload.temperature is not None else (
        float(ctx.workspace.default_temperature) if ctx.workspace.default_temperature is not None else settings.llm_temperature
    )

    # Persist user message unless regenerating
    if not payload.regenerate:
        user_msg = Message(
            workspace_id=ctx.workspace.id,
            conversation_id=conv.id,
            role="user",
            content=payload.message.strip(),
            retrieval_mode=chosen_mode,
        )
        session.add(user_msg)
    await session.commit()
    await session.refresh(conv)

    top_k = payload.top_k or ctx.workspace.default_top_k or settings.default_top_k
    chosen_collection_id = payload.collection_id if payload.collection_id is not None else conv.collection_id
    model_name = ctx.workspace.default_llm_model or settings.llm_model

    # Run retrieval
    t0 = time.monotonic()
    hits, ret_latency_ms, _, warning = await retrieve_chunks(
        session,
        ctx.workspace.id,
        payload.message,
        mode=chosen_mode,
        collection_id=chosen_collection_id,
        document_ids=payload.document_ids,
        top_k=top_k,
        rerank=True,
    )
    prompt_messages, selected_chunks = build_rag_messages(payload.message, hits, history=history)

    citations_payload = [
        {
            "citation_index": idx,
            "document_id": str(c.document_id),
            "chunk_id": str(c.chunk_id),
            "document_title": c.document_title,
            "page_number": c.page_number,
            "excerpt": c.content[:480],
            "score": c.score,
            "vector_score": c.vector_score,
            "keyword_score": c.keyword_score,
        }
        for idx, c in enumerate(selected_chunks, start=1)
    ]

    # Non-streaming response path
    if not payload.stream:
        if not llm.is_llm_configured():
            raise ServiceUnavailableError(
                "LLM provider is not configured. Set OPENAI_API_KEY (or OPENAI_BASE_URL) in backend environment variables."
            )
        with trace_rag_call("rag_chat", str(ctx.user.id), str(ctx.workspace.id), {"mode": chosen_mode}):
            gen = await llm.generate(prompt_messages, model=model_name, temperature=chosen_temp)
        total_latency_ms = int((time.monotonic() - t0) * 1000)
        insufficient = detect_insufficient_evidence(gen.content, selected_chunks)

        assistant_msg = Message(
            workspace_id=ctx.workspace.id,
            conversation_id=conv.id,
            role="assistant",
            content=gen.content,
            model=gen.model,
            input_tokens=gen.input_tokens,
            output_tokens=gen.output_tokens,
            latency_ms=total_latency_ms,
            retrieval_mode=chosen_mode,
            insufficient_evidence=insufficient,
        )
        session.add(assistant_msg)
        await session.flush()

        saved_citations: list[CitationResponse] = []
        for idx, c in enumerate(selected_chunks, start=1):
            cit = MessageCitation(
                workspace_id=ctx.workspace.id,
                message_id=assistant_msg.id,
                document_id=c.document_id,
                chunk_id=c.chunk_id,
                citation_index=idx,
                document_title=c.document_title,
                page_number=c.page_number,
                excerpt=c.content[:480],
                score=c.score,
                vector_score=c.vector_score,
                keyword_score=c.keyword_score,
            )
            session.add(cit)
            saved_citations.append(
                CitationResponse(
                    id=cit.id,
                    citation_index=idx,
                    document_id=c.document_id,
                    chunk_id=c.chunk_id,
                    document_title=c.document_title,
                    page_number=c.page_number,
                    excerpt=c.content[:480],
                    score=c.score,
                    vector_score=c.vector_score,
                    keyword_score=c.keyword_score,
                )
            )

        session.add(
            UsageLog(
                workspace_id=ctx.workspace.id,
                user_id=ctx.user.id,
                event_type="chat",
                model=gen.model,
                provider=settings.llm_provider,
                input_tokens=gen.input_tokens,
                output_tokens=gen.output_tokens,
                total_tokens=gen.input_tokens + gen.output_tokens,
                estimated_cost_usd=gen.estimated_cost_usd,
                latency_ms=total_latency_ms,
                status="success",
                metadata_={"conversation_id": str(conv.id), "citations": len(saved_citations)},
            )
        )
        await session.commit()
        await session.refresh(assistant_msg)

        return {
            "conversation_id": str(conv.id),
            "warning": warning,
            "message": MessageResponse(
                id=assistant_msg.id,
                conversation_id=conv.id,
                role="assistant",
                content=assistant_msg.content,
                model=assistant_msg.model,
                input_tokens=assistant_msg.input_tokens,
                output_tokens=assistant_msg.output_tokens,
                latency_ms=assistant_msg.latency_ms,
                retrieval_mode=assistant_msg.retrieval_mode,
                insufficient_evidence=assistant_msg.insufficient_evidence,
                citations=saved_citations,
                created_at=assistant_msg.created_at,
            ),
        }

    # Streaming SSE response path
    conv_id = conv.id
    ws_id = ctx.workspace.id
    user_id = ctx.user.id
    retrieval_mode = chosen_mode

    async def event_generator():
        yield _sse_event(
            "meta",
            {
                "conversation_id": str(conv_id),
                "retrieval_mode": retrieval_mode,
                "retrieval_latency_ms": ret_latency_ms,
                "warning": warning,
            },
        )
        yield _sse_event("citations", {"citations": citations_payload})

        if not llm.is_llm_configured():
            err_msg = (
                "LLM provider is not configured. Set OPENAI_API_KEY "
                "(or OPENAI_BASE_URL for an OpenAI-compatible model server) on the backend to stream AI answers."
            )
            if selected_chunks:
                err_msg += f"\n\nHowever, retrieval succeeded and found {len(selected_chunks)} matching passage(s) shown in Sources below."
            yield _sse_event("error", {"message": err_msg, "code": "LLM_NOT_CONFIGURED"})
            yield _sse_event("done", {"conversation_id": str(conv_id), "latency_ms": int((time.monotonic() - t0) * 1000)})
            return

        full_text = ""
        in_tok = 0
        out_tok = 0
        cost = Decimal("0.000000")
        used_model = model_name

        try:
            with trace_rag_call("rag_chat_stream", str(user_id), str(ws_id), {"mode": retrieval_mode}):
                async for evt in llm.stream(prompt_messages, model=model_name, temperature=chosen_temp):
                    if evt["type"] == "token":
                        full_text += evt["text"]
                        yield _sse_event("token", {"text": evt["text"]})
                    elif evt["type"] == "done":
                        full_text = evt["content"]
                        used_model = evt["model"]
                        in_tok = evt["input_tokens"]
                        out_tok = evt["output_tokens"]
                        cost = evt["estimated_cost_usd"]
        except Exception as exc:
            logger.error("chat_stream_error", error=str(exc)[:240])
            yield _sse_event("error", {"message": f"Generation failed: {str(exc)[:240]}", "code": "LLM_ERROR"})
            yield _sse_event("done", {"conversation_id": str(conv_id)})
            return

        total_latency_ms = int((time.monotonic() - t0) * 1000)
        insufficient = detect_insufficient_evidence(full_text, selected_chunks)

        # Persist assistant message, citations, and usage log in fresh session
        factory = get_session_factory()
        async with factory() as db_sess:
            assistant_msg = Message(
                workspace_id=ws_id,
                conversation_id=conv_id,
                role="assistant",
                content=full_text,
                model=used_model,
                input_tokens=in_tok,
                output_tokens=out_tok,
                latency_ms=total_latency_ms,
                retrieval_mode=retrieval_mode,
                insufficient_evidence=insufficient,
            )
            db_sess.add(assistant_msg)
            await db_sess.flush()

            for idx, c in enumerate(selected_chunks, start=1):
                db_sess.add(
                    MessageCitation(
                        workspace_id=ws_id,
                        message_id=assistant_msg.id,
                        document_id=c.document_id,
                        chunk_id=c.chunk_id,
                        citation_index=idx,
                        document_title=c.document_title,
                        page_number=c.page_number,
                        excerpt=c.content[:480],
                        score=c.score,
                        vector_score=c.vector_score,
                        keyword_score=c.keyword_score,
                    )
                )

            db_sess.add(
                UsageLog(
                    workspace_id=ws_id,
                    user_id=user_id,
                    event_type="chat",
                    model=used_model,
                    provider=settings.llm_provider,
                    input_tokens=in_tok,
                    output_tokens=out_tok,
                    total_tokens=in_tok + out_tok,
                    estimated_cost_usd=cost,
                    latency_ms=total_latency_ms,
                    status="success",
                    metadata_={"conversation_id": str(conv_id), "citations": len(selected_chunks)},
                )
            )
            await db_sess.commit()
            saved_msg_id = str(assistant_msg.id)

        yield _sse_event(
            "done",
            {
                "conversation_id": str(conv_id),
                "message_id": saved_msg_id,
                "model": used_model,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "latency_ms": total_latency_ms,
                "insufficient_evidence": insufficient,
            },
        )

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
