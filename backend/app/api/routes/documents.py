from __future__ import annotations

import hashlib
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Query, UploadFile, status
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import WorkspaceContext, get_workspace_context, require_roles
from app.core.config import get_settings
from app.core.exceptions import (
    BadRequestError,
    ConflictError,
    NotFoundError,
    PayloadTooLargeError,
)
from app.core.logging import get_logger
from app.db.models import (
    CollectionDocument,
    Document,
    DocumentChunk,
    DocumentCollection,
    UsageLog,
)
from app.db.session import get_db, get_session_factory
from app.schemas.schemas import (
    AssignDocumentsRequest,
    CollectionCreateRequest,
    CollectionResponse,
    CollectionUpdateRequest,
    DocumentChunkResponse,
    DocumentResponse,
    ReprocessDocumentRequest,
)
from app.services.extraction import ALLOWED_MIME_TYPES, detect_file_type
from app.services.ingestion import ingest_document
from app.services.storage import StorageService

logger = get_logger("kovra.routes.documents")
router = APIRouter(tags=["Documents & Collections"])


async def _run_ingestion_background(
    document_id: UUID,
    chunk_size: int | None = None,
    chunk_overlap: int | None = None,
    force_reembed: bool = False,
) -> None:
    factory = get_session_factory()
    async with factory() as session:
        await ingest_document(
            session,
            document_id,
            chunk_size=chunk_size,
            chunk_overlap=chunk_overlap,
            force_reembed=force_reembed,
        )


def _dispatch_ingestion(
    background_tasks: BackgroundTasks,
    document_id: UUID,
    chunk_size: int | None = None,
    chunk_overlap: int | None = None,
    force_reembed: bool = False,
) -> None:
    settings = get_settings()
    if settings.task_execution_mode == "celery":
        try:
            from app.workers.tasks import process_document_task

            process_document_task.delay(str(document_id), chunk_size, chunk_overlap, force_reembed)
            return
        except Exception as exc:
            logger.warning("celery_dispatch_fallback_to_background", error=str(exc)[:180])
    background_tasks.add_task(
        _run_ingestion_background, document_id, chunk_size, chunk_overlap, force_reembed
    )


async def _doc_to_response(session: AsyncSession, doc: Document) -> DocumentResponse:
    col_ids = (
        await session.execute(
            select(CollectionDocument.collection_id).where(CollectionDocument.document_id == doc.id)
        )
    ).scalars().all()
    return DocumentResponse(
        id=doc.id,
        workspace_id=doc.workspace_id,
        uploaded_by=doc.uploaded_by,
        title=doc.title,
        original_filename=doc.original_filename,
        file_type=doc.file_type,
        mime_type=doc.mime_type,
        file_size_bytes=doc.file_size_bytes,
        status=doc.status,  # type: ignore[arg-type]
        error_message=doc.error_message,
        page_count=doc.page_count,
        chunk_count=doc.chunk_count,
        token_count=doc.token_count,
        chunk_size=doc.chunk_size,
        chunk_overlap=doc.chunk_overlap,
        embedding_model=doc.embedding_model,
        extracted_text_preview=doc.extracted_text_preview,
        collection_ids=list(col_ids),
        metadata=dict(doc.metadata_ or {}),
        retry_count=doc.retry_count,
        processed_at=doc.processed_at,
        created_at=doc.created_at,
        updated_at=doc.updated_at,
    )


# -----------------------------------------------------------------------------
# Documents CRUD + Upload + Reprocess
# -----------------------------------------------------------------------------
@router.post("/documents/upload", response_model=list[DocumentResponse], status_code=status.HTTP_201_CREATED)
async def upload_documents(
    background_tasks: BackgroundTasks,
    files: list[UploadFile] = File(...),
    collection_id: str | None = Form(default=None),
    chunk_size: int | None = Form(default=None),
    chunk_overlap: int | None = Form(default=None),
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin", "editor"])),
    session: AsyncSession = Depends(get_db),
):
    if not files:
        raise BadRequestError("At least one file is required")

    settings = get_settings()
    storage = StorageService()

    target_collection_id: UUID | None = None
    if collection_id:
        try:
            target_collection_id = UUID(collection_id)
        except ValueError as exc:
            raise BadRequestError("Invalid collection_id") from exc
        col = await session.get(DocumentCollection, target_collection_id)
        if not col or col.workspace_id != ctx.workspace.id:
            raise NotFoundError("Target collection not found in this workspace")

    created_docs: list[Document] = []
    for upload in files:
        filename = upload.filename or "untitled"
        file_type = detect_file_type(filename)
        if not file_type:
            raise BadRequestError(
                f"Unsupported file type for '{filename}'. Allowed formats: PDF, DOCX, TXT, CSV, MD."
            )

        mime = (upload.content_type or "application/octet-stream").lower()
        if mime not in ALLOWED_MIME_TYPES and not mime.startswith("text/"):
            raise BadRequestError(f"Invalid MIME type '{mime}' for '{filename}'.")

        content = await upload.read()
        if len(content) == 0:
            raise BadRequestError(f"Uploaded file '{filename}' is empty.")
        if len(content) > settings.max_upload_size_bytes:
            raise PayloadTooLargeError(
                f"File '{filename}' exceeds the {settings.max_upload_size_mb} MB limit."
            )

        title = filename.rsplit(".", 1)[0].replace("_", " ").replace("-", " ").strip() or filename
        doc = Document(
            workspace_id=ctx.workspace.id,
            uploaded_by=ctx.user.id,
            title=title[:280],
            original_filename=filename[:280],
            file_type=file_type,
            mime_type=mime,
            file_size_bytes=len(content),
            content_hash=hashlib.sha256(content).hexdigest(),
            storage_path="pending",
            storage_backend=storage.backend,
            status="UPLOADED",
            chunk_size=chunk_size or ctx.workspace.default_chunk_size,
            chunk_overlap=chunk_overlap if chunk_overlap is not None else ctx.workspace.default_chunk_overlap,
        )
        session.add(doc)
        await session.flush()

        path = storage.build_storage_path(ctx.workspace.id, doc.id, filename)
        await storage.upload_bytes(path, content, mime)
        doc.storage_path = path

        if target_collection_id:
            session.add(
                CollectionDocument(
                    collection_id=target_collection_id,
                    document_id=doc.id,
                    added_by=ctx.user.id,
                )
            )

        session.add(
            UsageLog(
                workspace_id=ctx.workspace.id,
                user_id=ctx.user.id,
                event_type="upload",
                provider=storage.backend,
                status="success",
                metadata_={"document_id": str(doc.id), "file_type": file_type, "size_bytes": len(content)},
            )
        )
        created_docs.append(doc)

    await session.commit()

    responses: list[DocumentResponse] = []
    for doc in created_docs:
        await session.refresh(doc)
        _dispatch_ingestion(background_tasks, doc.id, chunk_size, chunk_overlap, False)
        responses.append(await _doc_to_response(session, doc))

    return responses


@router.get("/documents", response_model=list[DocumentResponse])
async def list_documents(
    q: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    file_type: str | None = Query(default=None),
    collection_id: UUID | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    stmt = select(Document).where(Document.workspace_id == ctx.workspace.id)
    if status_filter:
        stmt = stmt.where(Document.status == status_filter.upper())
    if file_type:
        stmt = stmt.where(Document.file_type == file_type.lower())
    if collection_id:
        stmt = stmt.join(CollectionDocument, CollectionDocument.document_id == Document.id).where(
            CollectionDocument.collection_id == collection_id
        )
    if q and q.strip():
        like_pat = f"%{q.strip()}%"
        stmt = stmt.where((Document.title.ilike(like_pat)) | (Document.original_filename.ilike(like_pat)))

    docs = (
        await session.execute(stmt.order_by(Document.created_at.desc()).offset(offset).limit(limit))
    ).scalars().all()

    return [await _doc_to_response(session, doc) for doc in docs]


@router.get("/documents/{document_id}", response_model=DocumentResponse)
async def get_document(
    document_id: UUID,
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    doc = await session.get(Document, document_id)
    if not doc or doc.workspace_id != ctx.workspace.id:
        raise NotFoundError("Document not found")
    return await _doc_to_response(session, doc)


@router.get("/documents/{document_id}/chunks", response_model=list[DocumentChunkResponse])
async def get_document_chunks(
    document_id: UUID,
    limit: int = Query(default=50, ge=1, le=200),
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    doc = await session.get(Document, document_id)
    if not doc or doc.workspace_id != ctx.workspace.id:
        raise NotFoundError("Document not found")

    chunks = (
        await session.execute(
            select(DocumentChunk)
            .where(DocumentChunk.document_id == document_id, DocumentChunk.workspace_id == ctx.workspace.id)
            .order_by(DocumentChunk.chunk_index.asc())
            .limit(limit)
        )
    ).scalars().all()

    return [
        DocumentChunkResponse(
            id=c.id,
            document_id=c.document_id,
            chunk_index=c.chunk_index,
            content=c.content,
            page_number=c.page_number,
            section_title=c.section_title,
            token_count=c.token_count,
            embedding_model=c.embedding_model,
            has_embedding=c.embedding is not None,
            metadata=dict(c.metadata_ or {}),
        )
        for c in chunks
    ]


from fastapi.responses import Response


@router.get("/documents/{document_id}/download")
async def download_document(
    document_id: UUID,
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    doc = await session.get(Document, document_id)
    if not doc or doc.workspace_id != ctx.workspace.id:
        raise NotFoundError("Document not found")
    storage = StorageService()
    try:
        raw = await storage.download_bytes(doc.storage_path)
    except FileNotFoundError as exc:
        raise NotFoundError("Original file not found in storage") from exc
    safe_name = doc.original_filename.replace('"', "").replace("\n", "")
    return Response(
        content=raw,
        media_type=doc.mime_type or "application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


@router.post("/documents/{document_id}/reprocess", response_model=DocumentResponse)
async def reprocess_document(
    document_id: UUID,
    background_tasks: BackgroundTasks,
    payload: ReprocessDocumentRequest | None = None,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin", "editor"])),
    session: AsyncSession = Depends(get_db),
):
    doc = await session.get(Document, document_id)
    if not doc or doc.workspace_id != ctx.workspace.id:
        raise NotFoundError("Document not found")

    req = payload or ReprocessDocumentRequest()
    doc.status = "UPLOADED"
    doc.error_message = None
    await session.commit()
    await session.refresh(doc)

    _dispatch_ingestion(background_tasks, doc.id, req.chunk_size, req.chunk_overlap, req.force_reembed)
    return await _doc_to_response(session, doc)


@router.delete("/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(
    document_id: UUID,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin", "editor"])),
    session: AsyncSession = Depends(get_db),
):
    doc = await session.get(Document, document_id)
    if not doc or doc.workspace_id != ctx.workspace.id:
        raise NotFoundError("Document not found")

    storage = StorageService()
    storage_path = doc.storage_path
    await session.delete(doc)
    await session.commit()
    await storage.delete(storage_path)


# -----------------------------------------------------------------------------
# Collections CRUD + Document Assignment
# -----------------------------------------------------------------------------
@router.get("/collections", response_model=list[CollectionResponse])
async def list_collections(
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    cols = (
        await session.execute(
            select(DocumentCollection)
            .where(DocumentCollection.workspace_id == ctx.workspace.id)
            .order_by(DocumentCollection.created_at.asc())
        )
    ).scalars().all()
    results: list[CollectionResponse] = []
    for c in cols:
        cnt = int(
            (
                await session.execute(
                    select(func.count(CollectionDocument.document_id)).where(
                        CollectionDocument.collection_id == c.id
                    )
                )
            ).scalar_one()
        )
        results.append(
            CollectionResponse(
                id=c.id,
                workspace_id=c.workspace_id,
                name=c.name,
                description=c.description,
                color=c.color,
                document_count=cnt,
                created_at=c.created_at,
            )
        )
    return results


@router.post("/collections", response_model=CollectionResponse, status_code=status.HTTP_201_CREATED)
async def create_collection(
    payload: CollectionCreateRequest,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin", "editor"])),
    session: AsyncSession = Depends(get_db),
):
    existing = (
        await session.execute(
            select(DocumentCollection).where(
                DocumentCollection.workspace_id == ctx.workspace.id,
                DocumentCollection.name == payload.name.strip(),
            )
        )
    ).scalar_one_or_none()
    if existing:
        raise ConflictError("A collection with this name already exists")

    col = DocumentCollection(
        workspace_id=ctx.workspace.id,
        name=payload.name.strip(),
        description=payload.description.strip(),
        color=payload.color,
        created_by=ctx.user.id,
    )
    session.add(col)
    await session.commit()
    await session.refresh(col)
    return CollectionResponse(
        id=col.id,
        workspace_id=col.workspace_id,
        name=col.name,
        description=col.description,
        color=col.color,
        document_count=0,
        created_at=col.created_at,
    )


@router.patch("/collections/{collection_id}", response_model=CollectionResponse)
async def update_collection(
    collection_id: UUID,
    payload: CollectionUpdateRequest,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin", "editor"])),
    session: AsyncSession = Depends(get_db),
):
    col = await session.get(DocumentCollection, collection_id)
    if not col or col.workspace_id != ctx.workspace.id:
        raise NotFoundError("Collection not found")
    if payload.name is not None:
        col.name = payload.name.strip()
    if payload.description is not None:
        col.description = payload.description.strip()
    if payload.color is not None:
        col.color = payload.color
    await session.commit()
    await session.refresh(col)
    cnt = int(
        (
            await session.execute(
                select(func.count(CollectionDocument.document_id)).where(
                    CollectionDocument.collection_id == col.id
                )
            )
        ).scalar_one()
    )
    return CollectionResponse(
        id=col.id,
        workspace_id=col.workspace_id,
        name=col.name,
        description=col.description,
        color=col.color,
        document_count=cnt,
        created_at=col.created_at,
    )


@router.delete("/collections/{collection_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_collection(
    collection_id: UUID,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin", "editor"])),
    session: AsyncSession = Depends(get_db),
):
    col = await session.get(DocumentCollection, collection_id)
    if not col or col.workspace_id != ctx.workspace.id:
        raise NotFoundError("Collection not found")
    await session.delete(col)
    await session.commit()


@router.post("/collections/{collection_id}/documents")
async def assign_documents_to_collection(
    collection_id: UUID,
    payload: AssignDocumentsRequest,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin", "editor"])),
    session: AsyncSession = Depends(get_db),
):
    col = await session.get(DocumentCollection, collection_id)
    if not col or col.workspace_id != ctx.workspace.id:
        raise NotFoundError("Collection not found")

    assigned = 0
    for doc_id in payload.document_ids:
        doc = await session.get(Document, doc_id)
        if not doc or doc.workspace_id != ctx.workspace.id:
            continue
        exists = await session.get(CollectionDocument, (collection_id, doc_id))
        if not exists:
            session.add(
                CollectionDocument(collection_id=collection_id, document_id=doc_id, added_by=ctx.user.id)
            )
            assigned += 1
    await session.commit()
    return {"collection_id": str(collection_id), "assigned_count": assigned}


@router.delete("/collections/{collection_id}/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_document_from_collection(
    collection_id: UUID,
    document_id: UUID,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin", "editor"])),
    session: AsyncSession = Depends(get_db),
):
    col = await session.get(DocumentCollection, collection_id)
    if not col or col.workspace_id != ctx.workspace.id:
        raise NotFoundError("Collection not found")
    await session.execute(
        delete(CollectionDocument).where(
            CollectionDocument.collection_id == collection_id,
            CollectionDocument.document_id == document_id,
        )
    )
    await session.commit()
