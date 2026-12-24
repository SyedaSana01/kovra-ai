from __future__ import annotations

import asyncio
import random
from collections.abc import AsyncIterator
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, Awaitable, Callable, Protocol, TypeVar

from openai import APIConnectionError, APITimeoutError, AsyncOpenAI, InternalServerError, RateLimitError

from app.core.config import get_settings
from app.core.logging import get_logger
from app.services.chunking import count_tokens

logger = get_logger("kovra.llm")
T = TypeVar("T")


async def _call_with_retry(fn: Callable[[], Awaitable[T]], max_attempts: int = 3) -> T:
    """Retry transient provider failures (429 rate limits, timeouts, 5xx) with exponential backoff + jitter."""
    last_exc: Exception | None = None
    for attempt in range(1, max_attempts + 1):
        try:
            return await fn()
        except (RateLimitError, APITimeoutError, APIConnectionError, InternalServerError) as exc:
            last_exc = exc
            if attempt == max_attempts:
                break
            delay = min(8.0, (0.75 * (2 ** (attempt - 1))) + random.uniform(0.05, 0.35))
            logger.warning("llm_provider_retry", attempt=attempt, delay_s=round(delay, 2), error=str(exc)[:140])
            await asyncio.sleep(delay)
    assert last_exc is not None
    raise last_exc


@dataclass
class LLMGenerationResult:
    content: str
    model: str
    input_tokens: int
    output_tokens: int
    estimated_cost_usd: Decimal


@dataclass
class EmbeddingResult:
    vectors: list[list[float]]
    model: str
    total_tokens: int
    estimated_cost_usd: Decimal


class LLMProviderProtocol(Protocol):
    def is_llm_configured(self) -> bool: ...
    def is_embedding_configured(self) -> bool: ...
    async def embed_texts(self, texts: list[str], model: str | None = None) -> EmbeddingResult: ...
    async def generate(
        self,
        messages: list[dict[str, str]],
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
    ) -> LLMGenerationResult: ...
    def stream(
        self,
        messages: list[dict[str, str]],
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
    ) -> AsyncIterator[dict]: ...


def calculate_chat_cost(input_tokens: int, output_tokens: int) -> Decimal:
    settings = get_settings()
    cost = (input_tokens / 1_000_000) * settings.llm_input_cost_per_1m + (
        output_tokens / 1_000_000
    ) * settings.llm_output_cost_per_1m
    return Decimal(f"{cost:.6f}")


def calculate_embedding_cost(total_tokens: int) -> Decimal:
    settings = get_settings()
    cost = (total_tokens / 1_000_000) * settings.embedding_cost_per_1m
    return Decimal(f"{cost:.6f}")


class OpenAICompatibleProvider:
    """Provider-agnostic OpenAI API / OpenAI-compatible (Ollama, vLLM, Groq, Azure proxy) client."""

    def __init__(self) -> None:
        self.settings = get_settings()

    def is_llm_configured(self) -> bool:
        return self.settings.llm_configured

    def is_embedding_configured(self) -> bool:
        return self.settings.embedding_configured

    def _chat_client(self) -> AsyncOpenAI:
        if not self.is_llm_configured():
            raise RuntimeError(
                "LLM provider is not configured. Set OPENAI_API_KEY (or OPENAI_BASE_URL for an OpenAI-compatible server)."
            )
        kwargs: dict = {"api_key": self.settings.openai_api_key or "not-needed", "timeout": 60.0}
        if self.settings.openai_base_url:
            kwargs["base_url"] = self.settings.openai_base_url
        return AsyncOpenAI(**kwargs)

    def _embedding_client(self) -> AsyncOpenAI:
        if not self.is_embedding_configured():
            raise RuntimeError(
                "Embedding provider is not configured. Set OPENAI_API_KEY (or OPENAI_EMBEDDING_BASE_URL)."
            )
        kwargs: dict = {"api_key": self.settings.openai_api_key or "not-needed", "timeout": 60.0}
        base_url = self.settings.openai_embedding_base_url or self.settings.openai_base_url
        if base_url:
            kwargs["base_url"] = base_url
        return AsyncOpenAI(**kwargs)

    async def embed_texts(self, texts: list[str], model: str | None = None) -> EmbeddingResult:
        if not texts:
            return EmbeddingResult(
                vectors=[],
                model=model or self.settings.embedding_model,
                total_tokens=0,
                estimated_cost_usd=Decimal("0.000000"),
            )

        client = self._embedding_client()
        emb_model = model or self.settings.embedding_model
        batch_size = 64
        all_vectors: list[list[float]] = []
        total_tokens = 0

        for i in range(0, len(texts), batch_size):
            batch = texts[i : i + batch_size]
            kwargs: dict[str, Any] = {"model": emb_model, "input": batch}
            if "text-embedding-3" in emb_model:
                kwargs["dimensions"] = self.settings.embedding_dimensions
            resp = await _call_with_retry(lambda kw=kwargs: client.embeddings.create(**kw))
            ordered = sorted(resp.data, key=lambda d: d.index)
            all_vectors.extend([item.embedding for item in ordered])
            if resp.usage and resp.usage.total_tokens:
                total_tokens += resp.usage.total_tokens
            else:
                total_tokens += sum(count_tokens(t) for t in batch)

        return EmbeddingResult(
            vectors=all_vectors,
            model=emb_model,
            total_tokens=total_tokens,
            estimated_cost_usd=calculate_embedding_cost(total_tokens),
        )

    async def generate(
        self,
        messages: list[dict[str, str]],
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
    ) -> LLMGenerationResult:
        client = self._chat_client()
        chosen_model = model or self.settings.llm_model
        temp = self.settings.llm_temperature if temperature is None else temperature
        mt = self.settings.llm_max_tokens if max_tokens is None else max_tokens
        resp = await _call_with_retry(
            lambda: client.chat.completions.create(
                model=chosen_model,
                messages=messages,  # type: ignore[arg-type]
                temperature=temp,
                max_tokens=mt,
            )
        )
        content = resp.choices[0].message.content or ""
        in_tok = resp.usage.prompt_tokens if resp.usage else sum(count_tokens(m["content"]) for m in messages)
        out_tok = resp.usage.completion_tokens if resp.usage else count_tokens(content)
        return LLMGenerationResult(
            content=content,
            model=chosen_model,
            input_tokens=in_tok,
            output_tokens=out_tok,
            estimated_cost_usd=calculate_chat_cost(in_tok, out_tok),
        )

    async def stream(
        self,
        messages: list[dict[str, str]],
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
    ) -> AsyncIterator[dict]:
        client = self._chat_client()
        chosen_model = model or self.settings.llm_model
        in_tok_est = sum(count_tokens(m["content"]) for m in messages)
        collected: list[str] = []
        usage_in: int | None = None
        usage_out: int | None = None

        stream_resp = await client.chat.completions.create(
            model=chosen_model,
            messages=messages,  # type: ignore[arg-type]
            temperature=self.settings.llm_temperature if temperature is None else temperature,
            max_tokens=self.settings.llm_max_tokens if max_tokens is None else max_tokens,
            stream=True,
            stream_options={"include_usage": True},
        )
        async for chunk in stream_resp:
            if chunk.choices:
                delta = chunk.choices[0].delta.content
                if delta:
                    collected.append(delta)
                    yield {"type": "token", "text": delta}
            if getattr(chunk, "usage", None):
                usage_in = chunk.usage.prompt_tokens
                usage_out = chunk.usage.completion_tokens

        full_text = "".join(collected)
        final_in = usage_in if usage_in is not None else in_tok_est
        final_out = usage_out if usage_out is not None else count_tokens(full_text)
        yield {
            "type": "done",
            "model": chosen_model,
            "content": full_text,
            "input_tokens": final_in,
            "output_tokens": final_out,
            "estimated_cost_usd": calculate_chat_cost(final_in, final_out),
        }


_provider_override: LLMProviderProtocol | None = None


def set_llm_provider_override(provider: LLMProviderProtocol | None) -> None:
    """Used in automated tests to inject deterministic mock providers without faking prod behavior."""
    global _provider_override
    _provider_override = provider


def get_llm_provider() -> LLMProviderProtocol:
    if _provider_override is not None:
        return _provider_override
    return OpenAICompatibleProvider()
