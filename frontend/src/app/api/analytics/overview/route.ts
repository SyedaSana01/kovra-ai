import { NextResponse } from "next/server";
import { requireWorkspace } from "@/lib/server/http";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const wsCtx = await requireWorkspace(req);
  if (!wsCtx.ok) return wsCtx.response;
  const { db, workspace } = wsCtx;

  const url = new URL(req.url);
  const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days") || 14)));
  const now = new Date();
  const startDt = new Date(now.getTime() - (days - 1) * 86400_000);

  const docs = db.documents.filter((d) => d.workspace_id === workspace.id);
  const completedDocs = docs.filter((d) => d.status === "COMPLETED").length;
  const failedDocs = docs.filter((d) => d.status === "FAILED").length;
  const processingDocs = docs.filter((d) => d.status === "PROCESSING" || d.status === "UPLOADED").length;
  const finished = completedDocs + failedDocs;

  const convs = db.conversations.filter((c) => c.workspace_id === workspace.id);
  const wsMsgs = db.messages.filter((m) => m.workspace_id === workspace.id);
  const totalQuestions = wsMsgs.filter((m) => m.role === "user").length;
  const totalChunks = db.chunks.filter((c) => c.workspace_id === workspace.id).length;

  const wsLogs = db.usage_logs.filter((l) => l.workspace_id === workspace.id);
  const totalEmbeddings = wsLogs.filter((l) => l.event_type === "embedding").length;
  const totalIn = wsLogs.reduce((a, l) => a + (l.input_tokens || 0), 0);
  const totalOut = wsLogs.reduce((a, l) => a + (l.output_tokens || 0), 0);
  const totalTokens = wsLogs.reduce((a, l) => a + (l.total_tokens || 0), 0);
  const estCost = wsLogs.reduce((a, l) => a + (l.estimated_cost_usd || 0), 0);
  const activeUsers = new Set(wsLogs.map((l) => l.user_id).filter(Boolean)).size;

  const asstLatencies = wsMsgs.filter((m) => m.role === "assistant" && m.latency_ms).map((m) => m.latency_ms as number);
  const avgLatency = asstLatencies.length ? Math.round((asstLatencies.reduce((a, b) => a + b, 0) / asstLatencies.length) * 10) / 10 : 0;

  const wsFb = db.feedback.filter((f) => f.workspace_id === workspace.id);
  const posRate = wsFb.length ? Math.round((wsFb.filter((f) => f.rating === 1).length / wsFb.length) * 1000) / 10 : null;

  const daily = new Map<string, { questions: number; tokens: number; uploads: number; cost_usd: number; latSum: number; latCnt: number }>();
  for (let i = 0; i < days; i++) {
    const key = new Date(startDt.getTime() + i * 86400_000).toISOString().slice(0, 10);
    daily.set(key, { questions: 0, tokens: 0, uploads: 0, cost_usd: 0, latSum: 0, latCnt: 0 });
  }

  const modelMap = new Map<string, { requests: number; tokens: number; cost_usd: number }>();
  for (const log of wsLogs) {
    if (new Date(log.created_at) < startDt) continue;
    const key = log.created_at.slice(0, 10);
    const bucket = daily.get(key);
    if (bucket) {
      bucket.tokens += log.total_tokens || 0;
      bucket.cost_usd += log.estimated_cost_usd || 0;
      if (log.event_type === "chat") {
        bucket.questions += 1;
        bucket.latSum += log.latency_ms || 0;
        bucket.latCnt += 1;
      } else if (log.event_type === "upload") {
        bucket.uploads += 1;
      }
    }
    const mKey = log.model || log.event_type;
    const mEntry = modelMap.get(mKey) || { requests: 0, tokens: 0, cost_usd: 0 };
    mEntry.requests += 1;
    mEntry.tokens += log.total_tokens || 0;
    mEntry.cost_usd += log.estimated_cost_usd || 0;
    modelMap.set(mKey, mEntry);
  }

  return NextResponse.json({
    total_documents: docs.length,
    completed_documents: completedDocs,
    failed_documents: failedDocs,
    processing_documents: processingDocs,
    total_conversations: convs.length,
    total_questions: totalQuestions,
    total_chunks: totalChunks,
    total_embeddings: totalEmbeddings,
    total_input_tokens: totalIn,
    total_output_tokens: totalOut,
    total_tokens: totalTokens,
    estimated_cost_usd: Math.round(estCost * 1_000_000) / 1_000_000,
    avg_latency_ms: avgLatency,
    processing_success_rate: finished > 0 ? Math.round((completedDocs / finished) * 1000) / 10 : 0,
    positive_feedback_rate: posRate,
    active_users: activeUsers,
    daily_usage: [...daily.entries()].map(([date, v]) => ({
      date,
      questions: v.questions,
      tokens: v.tokens,
      uploads: v.uploads,
      cost_usd: Math.round(v.cost_usd * 1_000_000) / 1_000_000,
      avg_latency_ms: v.latCnt ? Math.round((v.latSum / v.latCnt) * 10) / 10 : 0,
    })),
    model_usage: [...modelMap.entries()]
      .map(([model, v]) => ({ model, requests: v.requests, tokens: v.tokens, cost_usd: Math.round(v.cost_usd * 1_000_000) / 1_000_000 }))
      .sort((a, b) => b.tokens - a.tokens),
  });
}
