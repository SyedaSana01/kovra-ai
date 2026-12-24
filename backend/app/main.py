from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import (
    analytics,
    auth,
    chat,
    documents,
    evaluations,
    feedback,
    health,
    search,
    workspaces,
)
from app.core.config import get_settings
from app.core.logging import configure_logging, get_logger
from app.core.rate_limit import SlidingWindowRateLimiter

logger = get_logger("kovra.main")


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    configure_logging(settings.log_level)
    logger.info(
        "kovra_backend_starting",
        env=settings.app_env,
        auth_mode=settings.effective_auth_mode,
        storage_backend=settings.effective_storage_backend,
        task_mode=settings.task_execution_mode,
    )
    yield
    logger.info("kovra_backend_shutdown")


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Kovra AI API",
        description="Enterprise AI Knowledge Assistant — RAG Engine, Document Pipeline, Workspaces & Evaluation API.",
        version="1.0.0",
        docs_url="/api/docs",
        redoc_url="/api/redoc",
        openapi_url="/api/openapi.json",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-RateLimit-Limit", "X-RateLimit-Remaining"],
    )
    app.add_middleware(SlidingWindowRateLimiter)

    @app.middleware("http")
    async def trace_and_security_headers(request: Request, call_next):
        import uuid
        import structlog

        request_id = request.headers.get("X-Request-Id") or uuid.uuid4().hex
        structlog.contextvars.clear_contextvars()
        structlog.contextvars.bind_contextvars(request_id=request_id, path=request.url.path, method=request.method)
        response = await call_next(request)
        response.headers["X-Request-Id"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        return response

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        logger.error("unhandled_exception", path=request.url.path, error=str(exc)[:300])
        return JSONResponse(
            status_code=500,
            content={
                "error": {
                    "code": "INTERNAL_SERVER_ERROR",
                    "message": "An unexpected internal error occurred.",
                }
            },
        )

    prefix = "/api"
    app.include_router(health.router, prefix=prefix)
    app.include_router(auth.router, prefix=prefix)
    app.include_router(workspaces.router, prefix=prefix)
    app.include_router(documents.router, prefix=prefix)
    app.include_router(chat.router, prefix=prefix)
    app.include_router(search.router, prefix=prefix)
    app.include_router(analytics.router, prefix=prefix)
    app.include_router(evaluations.router, prefix=prefix)
    app.include_router(feedback.router, prefix=prefix)

    @app.get("/", include_in_schema=False)
    async def root():
        return {"service": "Kovra AI API", "docs": "/api/docs", "health": "/api/health"}

    return app


app = create_app()
