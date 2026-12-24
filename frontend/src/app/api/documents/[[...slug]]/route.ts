import crypto from "crypto";
import { NextResponse } from "next/server";
import { detectFileType, extractDocument } from "@/lib/server/extraction";
import { apiError, requireWorkspace } from "@/lib/server/http";
import { chunkPages, embedTexts, sha256 } from "@/lib/server/rag";
import { deleteFileBytes, readFileBytes, saveDb, saveFileBytes } from "@/lib/server/store";
import type { DBDocument } from "@/lib/server/types";

export const runtime = "nodejs";
type RouteCtx = { params: Promise<{ slug?: string[] }> };
const MAX_BYTES = 25 * 1024 * 1024;

export async function GET(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;
  const wsCtx = await requireWorkspace(req);
  if (!wsCtx.ok) return wsCtx.response;
  const { db, workspace } = wsCtx;

  if (slug.length === 0) {
    const url = new URL(req.url);
    const q = (url.searchParams.get("q") || "").toLowerCase().trim();
    const status = (url.searchParams.get("status") || "").toUpperCase();
    const fileType = (url.searchParams.get("file_type") || "").toLowerCase();
    const colId = url.searchParams.get("collection_id") || "";
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") || 100)));

    let docs = db.documents.filter((d) => d.workspace_id === workspace.id);
    if (status) docs = docs.filter((d) => d.status === status);
    if (fileType) docs = docs.filter((d) => d.file_type === fileType);
    if (colId) docs = docs.filter((d) => d.collection_ids.includes(colId));
    if (q) docs = docs.filter((d) => d.title.toLowerCase().includes(q) || d.original_filename.toLowerCase().includes(q));
    docs.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    return NextResponse.json(docs.slice(0, limit));
  }

  const [docId, sub] = slug;
  const doc = db.documents.find((d) => d.id === docId && d.workspace_id === workspace.id);
  if (!doc) return apiError("Document not found", 404, "NOT_FOUND");

  if (!sub) return NextResponse.json(doc);

  if (sub === "chunks") {
    const url = new URL(req.url);
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") || 50)));
    const chunks = db.chunks
      .filter((c) => c.document_id === doc.id && c.workspace_id === workspace.id)
      .sort((a, b) => a.chunk_index - b.chunk_index)
      .slice(0, limit)
      .map((c) => ({
        id: c.id,
        document_id: c.document_id,
        chunk_index: c.chunk_index,
        content: c.content,
        page_number: c.page_number,
        section_title: c.section_title,
        token_count: c.token_count,
        embedding_model: c.embedding_model,
        has_embedding: Array.isArray(c.embedding) && c.embedding.length > 0,
        metadata: c.metadata,
      }));
    return NextResponse.json(chunks);
  }

  if (sub === "download") {
    const bytes = readFileBytes(doc.storage_path);
    if (!bytes) return apiError("Stored file unavailable", 404, "NOT_FOUND");
    const safeName = doc.original_filename.replace(/["\r\n]/g, "");
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": doc.mime_type || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeName}"`,
      },
    });
  }

  return apiError("Not found", 404);
}

export async function POST(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;
  const wsCtx = await requireWorkspace(req, ["owner", "admin", "editor"]);
  if (!wsCtx.ok) return wsCtx.response;
  const { db, workspace, user } = wsCtx;

  if (slug[0] === "upload") {
    const form = await req.formData();
    const files = form.getAll("files").filter((f): f is File => f instanceof File);
    if (files.length === 0) return apiError("At least one file is required", 400);

    const collectionId = form.get("collection_id") ? String(form.get("collection_id")) : null;
    if (collectionId && !db.collections.some((c) => c.id === collectionId && c.workspace_id === workspace.id)) {
      return apiError("Selected collection not found", 404);
    }

    const created: DBDocument[] = [];
    for (const file of files) {
      const ftype = detectFileType(file.name);
      if (!ftype) return apiError(`Unsupported file type for '${file.name}'. Allowed: PDF, DOCX, TXT, CSV, MD.`, 400);
      if (file.size === 0) return apiError(`File '${file.name}' is empty.`, 400);
      if (file.size > MAX_BYTES) return apiError(`File '${file.name}' exceeds 25 MB limit.`, 413);

      const buffer = Buffer.from(await file.arrayBuffer());
      const docId = crypto.randomUUID();
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 140);
      const spath = `${workspace.id}/${docId}/${safeName}`;
      saveFileBytes(spath, buffer);

      const title = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || file.name;
      const now = new Date().toISOString();
      const doc: DBDocument = {
        id: docId,
        workspace_id: workspace.id,
        uploaded_by: user.id,
        title,
        original_filename: file.name,
        file_type: ftype,
        mime_type: file.type || "application/octet-stream",
        file_size_bytes: buffer.length,
        content_hash: sha256(buffer),
        storage_path: spath,
        status: "PROCESSING",
        page_count: 0,
        chunk_count: 0,
        token_count: 0,
        chunk_size: workspace.default_chunk_size || 800,
        chunk_overlap: workspace.default_chunk_overlap || 120,
        embedding_model: "kovra-hybrid-ngram-v1",
        extracted_text_preview: "",
        collection_ids: collectionId ? [collectionId] : [],
        metadata: {},
        retry_count: 0,
        created_at: now,
        updated_at: now,
      };

      const start = Date.now();
      try {
        const extracted = await extractDocument(buffer, ftype);
        if (extracted.pages.length === 0) {
          throw new Error("No extractable text found in file. Scanned PDFs require OCR preprocessing.");
        }
        const chunks = chunkPages(extracted.pages, workspace.id, docId, title, file.name, ftype, doc.chunk_size, doc.chunk_overlap);
        const emb = await embedTexts(chunks.map((c) => c.content), workspace.default_embedding_model);
        chunks.forEach((c, idx) => {
          c.embedding = emb.vectors[idx] || c.embedding;
          c.embedding_model = emb.model;
        });
        doc.page_count = extracted.page_count;
        doc.chunk_count = chunks.length;
        doc.token_count = chunks.reduce((a, c) => a + c.token_count, 0);
        doc.embedding_model = emb.model;
        doc.extracted_text_preview = extracted.preview;
        doc.metadata = extracted.metadata;
        doc.status = "COMPLETED";
        doc.processed_at = new Date().toISOString();
        db.chunks.push(...chunks);
        db.usage_logs.push(
          { id: crypto.randomUUID(), workspace_id: workspace.id, user_id: user.id, event_type: "upload", provider: "embedded", input_tokens: 0, output_tokens: 0, total_tokens: 0, estimated_cost_usd: 0, latency_ms: Date.now() - start, status: "success", created_at: now },
          { id: crypto.randomUUID(), workspace_id: workspace.id, user_id: user.id, event_type: "embedding", model: emb.model, provider: emb.provider, input_tokens: emb.totalTokens, output_tokens: 0, total_tokens: emb.totalTokens, estimated_cost_usd: emb.costUsd, latency_ms: Date.now() - start, status: "success", created_at: now }
        );
      } catch (err) {
        doc.status = "FAILED";
        doc.retry_count = 1;
        doc.error_message = err instanceof Error ? err.message : "Ingestion failed";
      }

      db.documents.push(doc);
      created.push(doc);
    }

    saveDb(db);
    return NextResponse.json(created, { status: 201 });
  }

  const [docId, sub] = slug;
  if (docId && sub === "reprocess") {
    const doc = db.documents.find((d) => d.id === docId && d.workspace_id === workspace.id);
    if (!doc) return apiError("Document not found", 404);
    const bytes = readFileBytes(doc.storage_path);
    if (!bytes) return apiError("Original file missing from storage", 404);

    try {
      const extracted = await extractDocument(bytes, doc.file_type);
      db.chunks = db.chunks.filter((c) => c.document_id !== doc.id);
      const chunks = chunkPages(extracted.pages, workspace.id, doc.id, doc.title, doc.original_filename, doc.file_type, workspace.default_chunk_size, workspace.default_chunk_overlap);
      const emb = await embedTexts(chunks.map((c) => c.content), workspace.default_embedding_model);
      chunks.forEach((c, idx) => {
        c.embedding = emb.vectors[idx] || c.embedding;
        c.embedding_model = emb.model;
      });
      db.chunks.push(...chunks);
      doc.chunk_count = chunks.length;
      doc.token_count = chunks.reduce((a, c) => a + c.token_count, 0);
      doc.embedding_model = emb.model;
      doc.status = "COMPLETED";
      doc.error_message = null;
      doc.processed_at = new Date().toISOString();
      doc.updated_at = doc.processed_at;
    } catch (err) {
      doc.status = "FAILED";
      doc.retry_count += 1;
      doc.error_message = err instanceof Error ? err.message : "Reprocess failed";
    }
    saveDb(db);
    return NextResponse.json(doc);
  }

  return apiError("Not found", 404);
}

export async function DELETE(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;
  const wsCtx = await requireWorkspace(req, ["owner", "admin", "editor"]);
  if (!wsCtx.ok) return wsCtx.response;
  const docId = slug[0];
  const doc = wsCtx.db.documents.find((d) => d.id === docId && d.workspace_id === wsCtx.workspace.id);
  if (!doc) return apiError("Document not found", 404);
  deleteFileBytes(doc.storage_path);
  wsCtx.db.documents = wsCtx.db.documents.filter((d) => d.id !== docId);
  wsCtx.db.chunks = wsCtx.db.chunks.filter((c) => c.document_id !== docId);
  saveDb(wsCtx.db);
  return new NextResponse(null, { status: 204 });
}
