from __future__ import annotations

import hashlib
import math
import os
import tempfile
from collections.abc import AsyncIterator
from decimal import Decimal

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

# Configure isolated test environment BEFORE importing app modules
_TMP_STORAGE = tempfile.mkdtemp(prefix="kovra_test_storage_")
_TMP_DB = os.path.join(_TMP_STORAGE, "test_kovra.db")
os.environ["APP_ENV"] = "test"
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_TMP_DB}"
os.environ["AUTH_MODE"] = "local"
os.environ["STORAGE_BACKEND"] = "local"
os.environ["LOCAL_STORAGE_DIR"] = _TMP_STORAGE
os.environ["TASK_EXECUTION_MODE"] = "background"
os.environ["SECRET_KEY"] = "test-secret-key-for-unit-and-integration-tests-32chars"

from app.core.config import get_settings  # noqa: E402
from app.db.session import Base, get_engine, reset_engine  # noqa: E402
from app.main import app  # noqa: E402
from app.services.llm import EmbeddingResult, LLMGenerationResult, set_llm_provider_override  # noqa: E402


class DeterministicTestLLMProvider:
    """Test-only deterministic provider (injected solely via pytest fixture)."""

    def is_llm_configured(self) -> bool:
        return True

    def is_embedding_configured(self) -> bool:
        return True

    @staticmethod
    def _vec(text: str) -> list[float]:
        # Produce normalized 16-dim bag-of-words hashed embedding for semantic test scoring
        dims = [0.0] * 16
        for token in text.lower().split():
            h = int(hashlib.md5(token.encode("utf-8")).hexdigest()[:8], 16)
            dims[h % 16] += 1.0
        norm = math.sqrt(sum(v * v for v in dims)) or 1.0
        return [round(v / norm, 6) for v in dims]

    async def embed_texts(self, texts: list[str], model: str | None = None) -> EmbeddingResult:
        vecs = [self._vec(t) for t in texts]
        return EmbeddingResult(
            vectors=vecs,
            model=model or "test-embed-v1",
            total_tokens=sum(max(1, len(t.split())) for t in texts),
            estimated_cost_usd=Decimal("0.000100"),
        )

    async def generate(
        self,
        messages: list[dict[str, str]],
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
    ) -> LLMGenerationResult:
        last_user = next((m["content"] for m in reversed(messages) if m["role"] == "user"), "")
        if "No relevant passages found" in last_user:
            ans = "I don't have enough information in the uploaded knowledge base to answer that question reliably."
        else:
            ans = "Based on the uploaded documents, AES-256-GCM encryption is used at rest and Severity 1 incidents are acknowledged within 15 minutes [1]."
        return LLMGenerationResult(
            content=ans,
            model=model or "test-llm-v1",
            input_tokens=120,
            output_tokens=28,
            estimated_cost_usd=Decimal("0.000035"),
        )

    async def stream(
        self,
        messages: list[dict[str, str]],
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
    ) -> AsyncIterator[dict]:
        res = await self.generate(messages, model=model, temperature=temperature, max_tokens=max_tokens)
        words = res.content.split(" ")
        for i, w in enumerate(words):
            yield {"type": "token", "text": w + ("" if i == len(words) - 1 else " ")}
        yield {
            "type": "done",
            "model": res.model,
            "content": res.content,
            "input_tokens": res.input_tokens,
            "output_tokens": res.output_tokens,
            "estimated_cost_usd": res.estimated_cost_usd,
        }


@pytest_asyncio.fixture(scope="session", autouse=True)
async def setup_database():
    get_settings.cache_clear()
    reset_engine()
    engine = get_engine()
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    set_llm_provider_override(DeterministicTestLLMProvider())
    yield
    set_llm_provider_override(None)
    await engine.dispose()


@pytest_asyncio.fixture
async def client():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
