from __future__ import annotations

import asyncio
from uuid import UUID

from app.core.logging import get_logger
from app.db.session import get_session_factory, reset_engine
from app.services.evaluation import execute_evaluation_run
from app.services.ingestion import ingest_document
from app.workers.celery_app import celery_app

logger = get_logger("kovra.workers")


def _run_async(coro):
    loop = asyncio.new_event_loop()
    try:
        asyncio.set_event_loop(loop)
        return loop.run_until_complete(coro)
    finally:
        loop.close()


@celery_app.task(bind=True, max_retries=2, default_retry_delay=15)
def process_document_task(
    self,
    document_id: str,
    chunk_size: int | None = None,
    chunk_overlap: int | None = None,
    force_reembed: bool = False,
) -> dict:
    reset_engine()
    doc_uuid = UUID(document_id)

    async def _execute():
        factory = get_session_factory()
        async with factory() as session:
            doc = await ingest_document(
                session,
                doc_uuid,
                chunk_size=chunk_size,
                chunk_overlap=chunk_overlap,
                force_reembed=force_reembed,
            )
            return {"document_id": str(doc.id), "status": doc.status, "chunks": doc.chunk_count}

    try:
        return _run_async(_execute())
    except Exception as exc:
        logger.error("celery_document_task_error", document_id=document_id, error=str(exc)[:200])
        raise self.retry(exc=exc)


@celery_app.task(bind=True, max_retries=1, default_retry_delay=10)
def run_evaluation_task(self, run_id: str) -> dict:
    reset_engine()
    run_uuid = UUID(run_id)

    async def _execute():
        factory = get_session_factory()
        async with factory() as session:
            run = await execute_evaluation_run(session, run_uuid)
            return {"run_id": str(run.id), "status": run.status}

    return _run_async(_execute())
