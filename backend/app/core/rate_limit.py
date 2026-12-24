from __future__ import annotations

import time
from collections import defaultdict, deque
from typing import Callable

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import get_settings


class SlidingWindowRateLimiter(BaseHTTPMiddleware):
    """In-memory sliding-window rate limiter (use Redis-backed limiter in multi-replica prod)."""

    def __init__(self, app: Callable) -> None:
        super().__init__(app)
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        settings = get_settings()
        if settings.app_env == "test" or request.url.path in ("/api/health", "/docs", "/openapi.json", "/redoc"):
            return await call_next(request)

        now = time.monotonic()
        window_seconds = 60.0
        client_ip = request.client.host if request.client else "unknown"
        is_chat = request.url.path.startswith("/api/chat")
        limit = settings.chat_rate_limit_per_minute if is_chat else settings.rate_limit_per_minute
        bucket_key = f"{client_ip}:{'chat' if is_chat else 'api'}"

        dq = self._buckets[bucket_key]
        cutoff = now - window_seconds
        while dq and dq[0] < cutoff:
            dq.popleft()

        if len(dq) >= limit:
            retry_after = int(max(1, window_seconds - (now - dq[0])))
            return JSONResponse(
                status_code=429,
                content={
                    "error": {
                        "code": "RATE_LIMITED",
                        "message": "Too many requests. Please slow down and try again.",
                    }
                },
                headers={"Retry-After": str(retry_after)},
            )

        dq.append(now)
        response = await call_next(request)
        response.headers["X-RateLimit-Limit"] = str(limit)
        response.headers["X-RateLimit-Remaining"] = str(max(0, limit - len(dq)))
        return response
