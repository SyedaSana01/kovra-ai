from __future__ import annotations

from celery import Celery

from app.core.config import get_settings

settings = get_settings()

celery_app = Celery(
    "kovra_ai",
    broker=settings.redis_url,
    backend=settings.redis_url,
    include=["app.workers.tasks"],
)

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    task_default_queue="kovra_default",
    task_routes={
        "app.workers.tasks.process_document_task": {"queue": "kovra_ingestion"},
        "app.workers.tasks.run_evaluation_task": {"queue": "kovra_evaluation"},
    },
)
