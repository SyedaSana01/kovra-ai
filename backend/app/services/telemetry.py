from __future__ import annotations

from contextlib import contextmanager
from typing import Any, Iterator

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger("kovra.telemetry")

_langfuse_client: Any = None


def _get_langfuse() -> Any:
    global _langfuse_client
    settings = get_settings()
    if not (settings.langfuse_enabled and settings.langfuse_public_key and settings.langfuse_secret_key):
        return None
    if _langfuse_client is None:
        try:
            from langfuse import Langfuse

            _langfuse_client = Langfuse(
                public_key=settings.langfuse_public_key,
                secret_key=settings.langfuse_secret_key,
                host=settings.langfuse_host,
            )
        except Exception as exc:
            logger.warning("langfuse_init_failed", error=str(exc))
            return None
    return _langfuse_client


@contextmanager
def trace_rag_call(name: str, user_id: str | None = None, workspace_id: str | None = None, metadata: dict | None = None) -> Iterator[Any]:
    client = _get_langfuse()
    if client is None:
        yield None
        return
    trace = None
    try:
        trace = client.trace(
            name=name,
            user_id=user_id,
            session_id=workspace_id,
            metadata=metadata or {},
        )
        yield trace
    except Exception as exc:
        logger.warning("langfuse_trace_error", error=str(exc))
        yield None
    finally:
        try:
            client.flush()
        except Exception:
            pass
