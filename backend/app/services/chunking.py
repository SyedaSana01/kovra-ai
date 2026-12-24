from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass, field
from typing import Any

from app.services.extraction import ExtractedPage

try:
    import tiktoken

    _ENCODER = tiktoken.get_encoding("cl100k_base")
except Exception:  # pragma: no cover
    _ENCODER = None


def count_tokens(text: str) -> int:
    if not text:
        return 0
    if _ENCODER is not None:
        try:
            return len(_ENCODER.encode(text, disallowed_special=()))
        except Exception:
            pass
    # Conservative fallback: ~4 chars per token
    return max(1, math.ceil(len(text) / 4))


def content_sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


@dataclass
class TextChunk:
    chunk_index: int
    content: str
    content_hash: str
    page_number: int | None
    section_title: str | None
    token_count: int
    metadata: dict[str, Any] = field(default_factory=dict)


def _split_recursive(text: str, max_chars: int, separators: tuple[str, ...]) -> list[str]:
    if len(text) <= max_chars:
        return [text] if text.strip() else []

    sep = separators[0] if separators else ""
    rest = separators[1:] if len(separators) > 1 else ()

    if sep == "":
        return [text[i : i + max_chars] for i in range(0, len(text), max_chars) if text[i : i + max_chars].strip()]

    parts = text.split(sep)
    chunks: list[str] = []
    current = ""
    for part in parts:
        candidate = f"{current}{sep}{part}" if current else part
        if len(candidate) <= max_chars:
            current = candidate
        else:
            if current.strip():
                chunks.append(current.strip())
            if len(part) > max_chars:
                chunks.extend(_split_recursive(part, max_chars, rest))
                current = ""
            else:
                current = part
    if current.strip():
        chunks.append(current.strip())
    return chunks


def chunk_pages(
    pages: list[ExtractedPage],
    chunk_size: int = 800,
    chunk_overlap: int = 120,
    base_metadata: dict[str, Any] | None = None,
) -> list[TextChunk]:
    """
    Split extracted pages into overlapping chunks while preserving page numbers,
    section titles, token counts, and deterministic content hashes for dedup/re-embed caching.
    chunk_size / chunk_overlap are interpreted as character counts (default 800 / 120).
    """
    chunk_size = max(200, min(chunk_size, 4000))
    chunk_overlap = max(0, min(chunk_overlap, chunk_size // 2))
    separators = ("\n\n", "\n", ". ", " ", "")

    result: list[TextChunk] = []
    chunk_idx = 0
    base_meta = dict(base_metadata or {})

    for page in pages:
        text = page.text.strip()
        if not text:
            continue

        raw_pieces = _split_recursive(text, chunk_size, separators)
        merged: list[str] = []
        for i, piece in enumerate(raw_pieces):
            if i > 0 and chunk_overlap > 0:
                prev = raw_pieces[i - 1]
                overlap = prev[-chunk_overlap:].strip()
                # Start overlap on a word boundary when possible
                if " " in overlap:
                    overlap = overlap.split(" ", 1)[1].strip()
                if overlap and not piece.startswith(overlap):
                    piece = f"{overlap}\n{piece}"
            merged.append(piece.strip())

        for piece in merged:
            if not piece:
                continue
            tokens = count_tokens(piece)
            c_hash = content_sha256(piece)
            meta = {
                **base_meta,
                "char_length": len(piece),
                "page_number": page.page_number,
            }
            if page.section_title:
                meta["section_title"] = page.section_title
            if page.metadata:
                meta.update(page.metadata)

            result.append(
                TextChunk(
                    chunk_index=chunk_idx,
                    content=piece,
                    content_hash=c_hash,
                    page_number=page.page_number,
                    section_title=page.section_title,
                    token_count=tokens,
                    metadata=meta,
                )
            )
            chunk_idx += 1

    return result
