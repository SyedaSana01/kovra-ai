import crypto from "crypto";
import { NextResponse } from "next/server";
import { apiError, requireWorkspace } from "@/lib/server/http";
import { EVAL_METHODOLOGY, computeEvalMetrics, countTokens, retrieveChunks, synthesizeGroundedAnswer } from "@/lib/server/rag";
import { saveDb } from "@/lib/server/store";
import type { DBEvalResult } from "@/lib/server/types";
import type { RetrievalMode } from "@/lib/types";

export const runtime = "nodejs";
type RouteCtx = { params: Promise<{ slug?: string[] }> };

export async function GET(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;
  if (slug[0] === "methodology") {
    return NextResponse.json({ metrics: EVAL_METHODOLOGY });
  }
  const wsCtx = await requireWorkspace(req);
  if (!wsCtx.ok) return wsCtx.response;
  const { db, workspace } = wsCtx;

  const [section, id, sub] = slug;
  if (section === "datasets") {
    if (!id) {
      const list = db.eval_datasets
        .filter((d) => d.workspace_id === workspace.id)
        .map((d) => ({ ...d, item_count: db.eval_items.filter((i) => i.dataset_id === d.id).length }));
      return NextResponse.json(list);
    }
    if (sub === "items") {
      return NextResponse.json(db.eval_items.filter((i) => i.dataset_id === id && i.workspace_id === workspace.id));
    }
  }

  if (section === "runs") {
    if (!id) {
      const runs = db.eval_runs
        .filter((r) => r.workspace_id === workspace.id)
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        .map((r) => ({ ...r, results: [] }));
      return NextResponse.json(runs);
    }
    const run = db.eval_runs.find((r) => r.id === id && r.workspace_id === workspace.id);
    if (!run) return apiError("Evaluation run not found", 404);
    const results = db.eval_results.filter((res) => res.run_id === id);
    return NextResponse.json({ ...run, results });
  }

  return apiError("Not found", 404);
}

export async function POST(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;
  const wsCtx = await requireWorkspace(req, ["owner", "admin", "editor"]);
  if (!wsCtx.ok) return wsCtx.response;
  const { db, workspace, user } = wsCtx;
  const body = await req.json().catch(() => ({}));
  const [section, id, sub] = slug;

  if (section === "datasets") {
    if (!id) {
      const name = String(body.name || "").trim();
      if (!name) return apiError("Dataset name required", 400);
      const dsId = crypto.randomUUID();
      const now = new Date().toISOString();
      const ds = { id: dsId, workspace_id: workspace.id, name, description: String(body.description || "").trim(), created_by: user.id, created_at: now };
      db.eval_datasets.push(ds);
      const items = Array.isArray(body.items) ? body.items : [];
      for (const item of items) {
        if (!item?.question) continue;
        db.eval_items.push({
          id: crypto.randomUUID(),
          workspace_id: workspace.id,
          dataset_id: dsId,
          question: String(item.question).trim(),
          expected_answer: item.expected_answer || null,
          expected_document_titles: Array.isArray(item.expected_document_titles) ? item.expected_document_titles : [],
          created_at: now,
        });
      }
      saveDb(db);
      return NextResponse.json({ ...ds, item_count: items.length }, { status: 201 });
    }
    if (sub === "items") {
      const ds = db.eval_datasets.find((d) => d.id === id && d.workspace_id === workspace.id);
      if (!ds) return apiError("Dataset not found", 404);
      const item = {
        id: crypto.randomUUID(),
        workspace_id: workspace.id,
        dataset_id: id,
        question: String(body.question || "").trim(),
        expected_answer: body.expected_answer || null,
        expected_document_titles: Array.isArray(body.expected_document_titles) ? body.expected_document_titles : [],
        created_at: new Date().toISOString(),
      };
      db.eval_items.push(item);
      saveDb(db);
      return NextResponse.json(item, { status: 201 });
    }
  }

  if (section === "runs") {
    const dsId = String(body.dataset_id || "");
    const ds = db.eval_datasets.find((d) => d.id === dsId && d.workspace_id === workspace.id);
    if (!ds) return apiError("Evaluation dataset not found", 404);
    const items = db.eval_items.filter((i) => i.dataset_id === dsId);
    if (items.length === 0) return apiError("Evaluation dataset has no test questions", 400);

    const mode: RetrievalMode = body.retrieval_mode || "hybrid";
    const topK = Number(body.top_k) || 6;
    const runId = crypto.randomUUID();
    const wsDocs = db.documents.filter((d) => d.workspace_id === workspace.id);
    const wsChunks = db.chunks.filter((c) => c.workspace_id === workspace.id);

    const results: Array<DBEvalResult> = [];
    for (const item of items) {
      const t0 = Date.now();
      const ret = await retrieveChunks(wsDocs, wsChunks, item.question, { mode, collectionId: body.collection_id || null, topK });
      const syn = synthesizeGroundedAnswer(item.question, ret.hits);
      const m = computeEvalMetrics(
        ret.hits.map((h) => h.document_title),
        item.expected_document_titles,
        item.question,
        syn.content,
        item.expected_answer,
        ret.hits.map((h) => h.content)
      );
      results.push({
        id: crypto.randomUUID(),
        workspace_id: workspace.id,
        run_id: runId,
        question: item.question,
        expected_answer: item.expected_answer,
        generated_answer: syn.content,
        retrieved_sources: ret.hits.map((h) => ({ document_id: h.document_id, document_title: h.document_title, page_number: h.page_number, score: h.score })),
        retrieval_precision: m.precision,
        retrieval_recall: m.recall,
        mrr: m.mrr,
        context_relevance: m.ctxRel,
        answer_relevance: m.ansRel,
        faithfulness: m.faith,
        latency_ms: Math.max(1, Date.now() - t0),
        input_tokens: countTokens(item.question),
        output_tokens: countTokens(syn.content),
        estimated_cost_usd: 0,
        error_message: null,
      });
    }

    const avg = (arr: Array<number | null>) => {
      const valid = arr.filter((v): v is number => v !== null);
      return valid.length ? Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 10000) / 10000 : null;
    };
    const now = new Date().toISOString();
    const run = {
      id: runId,
      workspace_id: workspace.id,
      dataset_id: dsId,
      collection_id: body.collection_id || null,
      name: String(body.name || `${mode} Eval Run`).trim(),
      status: "COMPLETED" as const,
      retrieval_mode: mode,
      top_k: topK,
      llm_model: "kovra-grounded-synthesizer",
      embedding_model: "kovra-hybrid-ngram-v1",
      avg_precision: avg(results.map((r) => r.retrieval_precision)),
      avg_recall: avg(results.map((r) => r.retrieval_recall)),
      avg_mrr: avg(results.map((r) => r.mrr)),
      avg_context_relevance: avg(results.map((r) => r.context_relevance)),
      avg_answer_relevance: avg(results.map((r) => r.answer_relevance)),
      avg_faithfulness: avg(results.map((r) => r.faithfulness)),
      avg_latency_ms: avg(results.map((r) => r.latency_ms)),
      total_tokens: results.reduce((a, r) => a + r.input_tokens + r.output_tokens, 0),
      estimated_cost_usd: 0,
      completed_at: now,
      created_at: now,
    };
    db.eval_runs.push(run);
    db.eval_results.push(...results);
    db.usage_logs.push({
      id: crypto.randomUUID(),
      workspace_id: workspace.id,
      user_id: user.id,
      event_type: "evaluation",
      model: run.llm_model,
      provider: "embedded",
      input_tokens: run.total_tokens,
      output_tokens: 0,
      total_tokens: run.total_tokens,
      estimated_cost_usd: 0,
      latency_ms: Math.round((run.avg_latency_ms || 1) * results.length),
      status: "success",
      created_at: now,
    });
    saveDb(db);
    return NextResponse.json({ ...run, results }, { status: 201 });
  }

  return apiError("Not found", 404);
}
