import crypto from "crypto";
import { NextResponse } from "next/server";
import { apiError, requireWorkspace } from "@/lib/server/http";
import { retrieveChunks } from "@/lib/server/rag";
import { saveDb } from "@/lib/server/store";
import type { RetrievalMode } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const wsCtx = await requireWorkspace(req);
  if (!wsCtx.ok) return wsCtx.response;
  const body = await req.json().catch(() => ({}));
  const query = String(body.query || "").trim();
  if (!query) return apiError("Query is required", 400);

  const mode: RetrievalMode = body.mode || wsCtx.workspace.default_retrieval_mode || "hybrid";
  const docs = wsCtx.db.documents.filter((d) => d.workspace_id === wsCtx.workspace.id);
  const chunks = wsCtx.db.chunks.filter((c) => c.workspace_id === wsCtx.workspace.id);

  const result = await retrieveChunks(docs, chunks, query, {
    mode,
    collectionId: body.collection_id || null,
    fileTypes: Array.isArray(body.file_types) ? body.file_types : null,
    dateFrom: body.date_from || null,
    dateTo: body.date_to || null,
    topK: Number(body.top_k) || 8,
    rerank: body.rerank !== false,
  });

  wsCtx.db.usage_logs.push({
    id: crypto.randomUUID(),
    workspace_id: wsCtx.workspace.id,
    user_id: wsCtx.user.id,
    event_type: "search",
    provider: "embedded",
    input_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
    estimated_cost_usd: 0,
    latency_ms: result.latencyMs,
    status: "success",
    created_at: new Date().toISOString(),
  });
  saveDb(wsCtx.db);

  return NextResponse.json({
    query,
    mode,
    total_hits: result.hits.length,
    latency_ms: result.latencyMs,
    embedding_used: result.embeddingUsed,
    warning: result.warning,
    hits: result.hits,
  });
}
