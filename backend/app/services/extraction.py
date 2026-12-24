from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field
from typing import Any

from docx import Document as DocxDocument
from pypdf import PdfReader

SUPPORTED_EXTENSIONS: dict[str, str] = {
    ".pdf": "pdf",
    ".docx": "docx",
    ".txt": "txt",
    ".csv": "csv",
    ".md": "md",
    ".markdown": "md",
}

ALLOWED_MIME_TYPES: set[str] = {
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "text/plain",
    "text/csv",
    "application/csv",
    "text/markdown",
    "text/x-markdown",
    "application/octet-stream",  # Some browsers send this for .md/.csv
}


@dataclass
class ExtractedPage:
    page_number: int | None
    text: str
    section_title: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class ExtractionResult:
    pages: list[ExtractedPage]
    page_count: int
    full_text_preview: str
    metadata: dict[str, Any] = field(default_factory=dict)


def detect_file_type(filename: str) -> str | None:
    lower = (filename or "").lower().strip()
    for ext, ftype in SUPPORTED_EXTENSIONS.items():
        if lower.endswith(ext):
            return ftype
    return None


def clean_text(raw: str) -> str:
    if not raw:
        return ""
    # Normalize line endings and strip null bytes / control chars except newlines & tabs
    text = raw.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)
    # Collapse trailing whitespace per line
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.split("\n")]
    # Collapse 3+ consecutive blank lines into 2
    cleaned = "\n".join(lines)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def _extract_pdf(content: bytes) -> ExtractionResult:
    reader = PdfReader(io.BytesIO(content))
    pages: list[ExtractedPage] = []
    for idx, page in enumerate(reader.pages, start=1):
        extracted = clean_text(page.extract_text() or "")
        if extracted:
            pages.append(ExtractedPage(page_number=idx, text=extracted))
    meta = {}
    if reader.metadata:
        for k in ("/Title", "/Author", "/Subject", "/Creator"):
            val = reader.metadata.get(k)
            if val:
                meta[k.lstrip("/").lower()] = str(val)[:200]
    preview = "\n\n".join(p.text for p in pages[:2])[:2000]
    return ExtractionResult(
        pages=pages,
        page_count=len(reader.pages),
        full_text_preview=preview,
        metadata=meta,
    )


def _extract_docx(content: bytes) -> ExtractionResult:
    doc = DocxDocument(io.BytesIO(content))
    sections: list[ExtractedPage] = []
    current_heading: str | None = None
    buffer: list[str] = []
    section_num = 1

    def flush() -> None:
        nonlocal buffer, section_num
        text = clean_text("\n\n".join(buffer))
        if text:
            sections.append(
                ExtractedPage(
                    page_number=section_num,
                    text=text,
                    section_title=current_heading,
                )
            )
            section_num += 1
        buffer = []

    for para in doc.paragraphs:
        text = para.text.strip()
        if not text:
            continue
        style_name = (para.style.name if para.style else "") or ""
        if style_name.lower().startswith("heading"):
            flush()
            current_heading = text[:200]
            buffer.append(text)
        else:
            buffer.append(text)

    # Extract table rows as structured text
    for t_idx, table in enumerate(doc.tables, start=1):
        rows_text: list[str] = []
        for row in table.rows:
            cells = [c.text.strip().replace("\n", " ") for c in row.cells]
            if any(cells):
                rows_text.append(" | ".join(cells))
        if rows_text:
            buffer.append(f"Table {t_idx}:\n" + "\n".join(rows_text))

    flush()
    meta = {}
    if doc.core_properties:
        if doc.core_properties.author:
            meta["author"] = str(doc.core_properties.author)[:200]
        if doc.core_properties.title:
            meta["title"] = str(doc.core_properties.title)[:200]

    preview = "\n\n".join(p.text for p in sections[:3])[:2000]
    return ExtractionResult(
        pages=sections,
        page_count=max(1, len(sections)),
        full_text_preview=preview,
        metadata=meta,
    )


def _extract_markdown(content: bytes) -> ExtractionResult:
    raw = content.decode("utf-8", errors="replace")
    raw = clean_text(raw)
    if not raw:
        return ExtractionResult(pages=[], page_count=0, full_text_preview="")

    # Split by top-level or second-level markdown headings while keeping context
    parts = re.split(r"(?m)^(?=#{1,2}\s+)", raw)
    pages: list[ExtractedPage] = []
    for idx, part in enumerate(parts, start=1):
        part = part.strip()
        if not part:
            continue
        first_line = part.split("\n", 1)[0]
        heading = first_line.lstrip("#").strip()[:200] if first_line.startswith("#") else None
        pages.append(ExtractedPage(page_number=idx, text=part, section_title=heading))

    preview = raw[:2000]
    return ExtractionResult(
        pages=pages,
        page_count=len(pages),
        full_text_preview=preview,
        metadata={"sections": len(pages)},
    )


def _extract_csv(content: bytes) -> ExtractionResult:
    raw = content.decode("utf-8-sig", errors="replace")
    reader = csv.reader(io.StringIO(raw))
    rows = list(reader)
    if not rows:
        return ExtractionResult(pages=[], page_count=0, full_text_preview="")

    headers = [h.strip() for h in rows[0]]
    data_rows = rows[1:]
    formatted_rows: list[str] = []
    for row in data_rows:
        if not any(cell.strip() for cell in row):
            continue
        pairs = [
            f"{headers[i] if i < len(headers) else f'col_{i+1}'}: {cell.strip()}"
            for i, cell in enumerate(row)
        ]
        formatted_rows.append(" | ".join(pairs))

    # Group rows into logical pages of 25 rows each
    rows_per_page = 25
    pages: list[ExtractedPage] = []
    for page_idx, start in enumerate(range(0, max(1, len(formatted_rows)), rows_per_page), start=1):
        slice_rows = formatted_rows[start : start + rows_per_page]
        if slice_rows:
            pages.append(
                ExtractedPage(
                    page_number=page_idx,
                    text="\n".join(slice_rows),
                    section_title=f"Rows {start + 1}-{start + len(slice_rows)}",
                    metadata={"headers": headers},
                )
            )
    preview = "\n".join(formatted_rows[:12])[:2000]
    return ExtractionResult(
        pages=pages,
        page_count=len(pages),
        full_text_preview=preview,
        metadata={"row_count": len(formatted_rows), "columns": headers},
    )


def _extract_txt(content: bytes) -> ExtractionResult:
    raw = clean_text(content.decode("utf-8", errors="replace"))
    if not raw:
        return ExtractionResult(pages=[], page_count=0, full_text_preview="")
    # Paginate large text files into ~3500 char logical pages for citation references
    page_size = 3500
    pages: list[ExtractedPage] = []
    paragraphs = raw.split("\n\n")
    buf: list[str] = []
    buf_len = 0
    page_num = 1
    for para in paragraphs:
        if buf and buf_len + len(para) > page_size:
            pages.append(ExtractedPage(page_number=page_num, text="\n\n".join(buf)))
            page_num += 1
            buf = [para]
            buf_len = len(para)
        else:
            buf.append(para)
            buf_len += len(para) + 2
    if buf:
        pages.append(ExtractedPage(page_number=page_num, text="\n\n".join(buf)))
    return ExtractionResult(
        pages=pages,
        page_count=len(pages),
        full_text_preview=raw[:2000],
    )


def extract_document(content: bytes, file_type: str) -> ExtractionResult:
    ft = file_type.lower().lstrip(".")
    if ft == "pdf":
        return _extract_pdf(content)
    if ft == "docx":
        return _extract_docx(content)
    if ft in ("md", "markdown"):
        return _extract_markdown(content)
    if ft == "csv":
        return _extract_csv(content)
    if ft == "txt":
        return _extract_txt(content)
    raise ValueError(f"Unsupported file type: {file_type}")
