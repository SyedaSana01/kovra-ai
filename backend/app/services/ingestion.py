from __future__ import annotations

import hashlib
import time
from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.logging import get_logger
from app.db.models import Document, DocumentChunk, UsageLog, Workspace
from app.services.chunking import chunk_pages
from app.services.extraction import extract_document
from app.services.llm import get_llm_provider
from app.services.storage import StorageService

logger = get_logger("kovra.ingestion")


async def ingest_document(
    session: AsyncSession,
    document_id: UUID,
    *,
    chunk_size: int | None = None,
    chunk_overlap: int | None = None,
    force_reembed: bool = False,
) -> Document:
    """
    Execute the full document ingestion pipeline:
    1. Load document & workspace settings
    2. Transition status to PROCESSING
    3. Fetch original binary from storage
    4. Extract & clean text preserving page numbers and sections
    5. Split into configurable overlapping chunks with content hashes
    6. Reuse existing embeddings for unchanged chunk hashes + model (avoid redundant API calls)
    7. Generate embeddings for new/changed chunks via configured provider
    8. Persist chunks + vectors atomically
    9. Record usage logs for embedding operations
    10. Transition status to COMPLETED (or FAILED with actionable error)
    """
    settings = get_settings()
    storage = StorageService()
    llm = get_llm_provider()

    doc = await session.get(Document, document_id)
    if doc is None:
        raise ValueError(f"Document {document_id} not found")

    if doc.status == "PROCESSING":
        logger.info("document_ingestion_skipped_already_processing", document_id=str(document_id))
        return doc

    workspace = await session.get(Workspace, doc.workspace_id)
    target_chunk_size = chunk_size or doc.chunk_size or (workspace.default_chunk_size if workspace else settings.default_chunk_size)
    target_chunk_overlap = chunk_overlap if chunk_overlap is not None else (
        doc.chunk_overlap if doc.chunk_overlap is not None else (workspace.default_chunk_overlap if workspace else settings.default_chunk_overlap)
    )
    target_embedding_model = (workspace.default_embedding_model if workspace and workspace.default_embedding_model else settings.embedding_model)

    doc.status = "PROCESSING"
    doc.error_message = None
    doc.chunk_size = target_chunk_size
    doc.chunk_overlap = target_chunk_overlap
    await session.commit()

    start_time = time.monotonic()
    try:
        # Step 3: Read original file from storage
        raw_bytes = await storage.download_bytes(doc.storage_path)
        doc.content_hash = hashlib.sha256(raw_bytes).hexdigest()

        # Step 4: Extract text preserving page numbers and metadata
        extraction = extract_document(raw_bytes, doc.file_type)
        if not extraction.pages:
            raise ValueError(
                f"No extractable text found in '{doc.original_filename}'. "
                "If this is a scanned PDF, OCR preprocessing is required before ingestion."
            )

        doc.page_count = extraction.page_count
        doc.extracted_text_preview = extraction.full_text_preview
        doc.metadata_ = {**(doc.metadata_ or {}), **extraction.metadata}

        # Step 5: Split into configurable overlapping chunks
        chunks = chunk_pages(
            extraction.pages,
            chunk_size=target_chunk_size,
            chunk_overlap=target_chunk_overlap,
            base_metadata={
                "document_title": doc.title,
                "original_filename": doc.original_filename,
                "file_type": doc.file_type,
            },
        )
        if not chunks:
            raise ValueError("Document extraction produced zero text chunks.")

        # Step 6: Cache lookup to avoid regenerating unchanged embeddings
        existing_vectors: dict[str, list[float]] = {}
        if not force_reembed:
            hashes = list({c.content_hash for c in chunks})
            existing_rows = (
                await session.execute(
                    select(DocumentChunk.content_hash, DocumentChunk.embedding)
                    .where(
                        DocumentChunk.workspace_id == doc.workspace_id,
                        DocumentChunk.embedding_model == target_embedding_model,
                        DocumentChunk.content_hash.in_(hashes),
                        DocumentChunk.embedding.is_not(None),
                    )
                )
            ).all()
            for c_hash, vec in existing_rows:
                if vec is not None:
                    existing_vectors[c_hash] = list(vec)

        chunks_to_embed = [c for c in chunks if c.content_hash not in existing_vectors]
        total_emb_tokens = 0
        emb_cost = 0
        embedded_model_used: str | None = target_embedding_model

        # Step 7: Generate embeddings using configured provider
        if chunks_to_embed:
            if not llm.is_embedding_configured():
                raise RuntimeError(
                    "Embedding provider is not configured. Set OPENAI_API_KEY "
                    "(or OPENAI_EMBEDDING_BASE_URL) in backend environment variables to generate vector embeddings."
                )
            emb_result = await llm.embed_texts(
                [c.content for c in chunks_to_embed],
                model=target_embedding_model,
            )
            embedded_model_used = emb_result.model
            total_emb_tokens = emb_result.total_tokens
            emb_cost = emb_result.estimated_cost_usd
            for chunk_obj, vector in zip(chunks_to_embed, emb_result.vectors, strict=True):
                existing_vectors[chunk_obj.content_hash] = vector

        # Step 8: Replace existing chunks atomically
        await session.execute(delete(DocumentChunk).where(DocumentChunk.document_id == doc.id))

        total_tokens = 0
        for c in chunks:
            total_tokens += c.token_count
            session.add(
                DocumentChunk(
                    workspace_id=doc.workspace_id,
                    document_id=doc.id,
                    chunk_index=c.chunk_index,
                    content=c.content,
                    content_hash=c.content_hash,
                    page_number=c.page_number,
                    section_title=c.section_title,
                    token_count=c.token_count,
                    embedding_model=embedded_model_used,
                    embedding=existing_vectors.get(c.content_hash),
                    metadata_=c.metadata,
                )
            )

        latency_ms = int((time.monotonic() - start_time) * 1000)

        # Step 9: Record real embedding usage log
        if total_emb_tokens > 0:
            session.add(
                UsageLog(
                    workspace_id=doc.workspace_id,
                    user_id=doc.uploaded_by,
                    event_type="embedding",
                    model=embedded_model_used,
                    provider=settings.embedding_provider,
                    input_tokens=total_emb_tokens,
                    output_tokens=0,
                    total_tokens=total_emb_tokens,
                    estimated_cost_usd=emb_cost,
                    latency_ms=latency_ms,
                    status="success",
                    metadata_={
                        "document_id": str(doc.id),
                        "chunks_embedded": len(chunks_to_embed),
                        "chunks_reused": len(chunks) - len(chunks_to_embed),
                    },
                )
            )

        # Step 10: Mark COMPLETED
        doc.chunk_count = len(chunks)
        doc.token_count = total_tokens
        doc.embedding_model = embedded_model_used
        doc.status = "COMPLETED"
        doc.error_message = None
        doc.processed_at = datetime.now(timezone.utc)
        await session.commit()
        await session.refresh(doc)

        logger.info(
            "document_ingestion_completed",
            document_id=str(doc.id),
            workspace_id=str(doc.workspace_id),
            chunks=len(chunks),
            embedded=len(chunks_to_embed),
            reused=len(chunks) - len(chunks_to_embed),
            latency_ms=latency_ms,
        )
        return doc

    except Exception as exc:
        await session.rollback()
        # Reload document in clean transaction to persist FAILED state
        failed_doc = await session.get(Document, document_id)
        if failed_doc is not None:
            failed_doc.status = "FAILED"
            failed_doc.retry_count = (failed_doc.retry_count or 0) + 1
            failed_doc.error_message = str(exc)[:1000]
            await session.commit()
            await session.refresh(failed_doc)
            logger.error(
                "document_ingestion_failed",
                document_id=str(document_id),
                error=str(exc)[:300],
            )
            return failed_doc
        raise
