from __future__ import annotations

from fastapi import APIRouter

from app.core.config import get_settings
from app.db.session import check_db_health
from app.services.llm import get_llm_provider

router = APIRouter(tags=["Health"])


@router.get("/health")
async def health_check():
    settings = get_settings()
    db_ok, db_msg = await check_db_health()
    llm = get_llm_provider()

    redis_ok = False
    if settings.task_execution_mode == "celery":
        try:
            import redis.asyncio as aioredis

            client = aioredis.from_url(settings.redis_url, socket_connect_timeout=1.5)
            await client.ping()
            await client.aclose()
            redis_ok = True
        except Exception:
            redis_ok = False

    return {
        "status": "healthy" if db_ok else "degraded",
        "service": settings.app_name,
        "environment": settings.app_env,
        "auth_mode": settings.effective_auth_mode,
        "storage_backend": settings.effective_storage_backend,
        "task_execution_mode": settings.task_execution_mode,
        "database": {"connected": db_ok, "detail": db_msg},
        "redis": {"connected": redis_ok},
        "ai_providers": {
            "llm_provider": settings.llm_provider,
            "llm_model": settings.llm_model,
            "llm_configured": llm.is_llm_configured(),
            "embedding_provider": settings.embedding_provider,
            "embedding_model": settings.embedding_model,
            "embedding_configured": llm.is_embedding_configured(),
        },
        "langfuse_enabled": settings.langfuse_enabled,
    }
