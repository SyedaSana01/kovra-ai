"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FlaskConical, Info, Play, Plus, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/components/toast-provider";
import type { EvalDataset, EvalRun, RetrievalMode } from "@/lib/types";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import { formatCurrency, formatRelativeDate } from "@/lib/utils";

const pct = (v?: number | null) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(1)}%`);

export default function EvaluationsPage() {
  const { activeWorkspace } = useAuth();
  const { toast } = useToast();
  const canWrite = activeWorkspace?.role ? ["owner", "admin", "editor"].includes(activeWorkspace.role) : false;

  const [datasets, setDatasets] = useState<EvalDataset[]>([]);
  const [runs, setRuns] = useState<EvalRun[]>([]);
  const [selectedRun, setSelectedRun] = useState<EvalRun | null>(null);
  const [methodology, setMethodology] = useState<Record<string, string>>({});
  const [showMethod, setShowMethod] = useState(false);

  const [showNewDataset, setShowNewDataset] = useState(false);
  const [dsName, setDsName] = useState("");
  const [dsDesc, setDsDesc] = useState("");
  const [dsQuestion, setDsQuestion] = useState("");
  const [dsExpectedAnswer, setDsExpectedAnswer] = useState("");
  const [dsExpectedDocs, setDsExpectedDocs] = useState("");

  const [showAddItem, setShowAddItem] = useState(false);
  const [itemDatasetId, setItemDatasetId] = useState("");
  const [itemQuestion, setItemQuestion] = useState("");
  const [itemAnswer, setItemAnswer] = useState("");
  const [itemDocs, setItemDocs] = useState("");

  const [runName, setRunName] = useState("");
  const [runDatasetId, setRunDatasetId] = useState("");
  const [runMode, setRunMode] = useState<RetrievalMode>("hybrid");
  const [runTopK, setRunTopK] = useState(6);
  const [launching, setLaunching] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [ds, r, meth] = await Promise.all([
        apiFetch<EvalDataset[]>("/evaluations/datasets"),
        apiFetch<EvalRun[]>("/evaluations/runs"),
        apiFetch<{ metrics: Record<string, string> }>("/evaluations/methodology"),
      ]);
      setDatasets(ds);
      setRuns(r);
      setMethodology(meth.metrics || {});
      if (ds.length > 0 && !runDatasetId) setRunDatasetId(ds[0].id);
      if (ds.length > 0 && !itemDatasetId) setItemDatasetId(ds[0].id);
    } catch {
      // ignore
    }
  }, [runDatasetId, itemDatasetId]);

  useEffect(() => {
    if (activeWorkspace) void loadData();
  }, [activeWorkspace, loadData]);

  useEffect(() => {
    const active = runs.some((r) => r.status === "PENDING" || r.status === "RUNNING");
    if (!active) return;
    const t = setInterval(() => void loadData(), 2500);
    return () => clearInterval(t);
  }, [runs, loadData]);

  const handleCreateDataset = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const items = dsQuestion.trim()
        ? [
            {
              question: dsQuestion.trim(),
              expected_answer: dsExpectedAnswer.trim() || null,
              expected_document_titles: dsExpectedDocs.split(",").map((s) => s.trim()).filter(Boolean),
            },
          ]
        : [];
      await apiFetch<EvalDataset>("/evaluations/datasets", {
        method: "POST",
        body: JSON.stringify({ name: dsName.trim(), description: dsDesc.trim(), items }),
      });
      setDsName("");
      setDsDesc("");
      setDsQuestion("");
      setDsExpectedAnswer("");
      setDsExpectedDocs("");
      setShowNewDataset(false);
      toast("Dataset created", undefined, "success");
      await loadData();
    } catch (err) {
      toast("Failed to create dataset", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemDatasetId || !itemQuestion.trim()) return;
    try {
      await apiFetch(`/evaluations/datasets/${itemDatasetId}/items`, {
        method: "POST",
        body: JSON.stringify({
          question: itemQuestion.trim(),
          expected_answer: itemAnswer.trim() || null,
          expected_document_titles: itemDocs.split(",").map((s) => s.trim()).filter(Boolean),
        }),
      });
      setItemQuestion("");
      setItemAnswer("");
      setItemDocs("");
      setShowAddItem(false);
      toast("Test question added", undefined, "success");
      await loadData();
    } catch (err) {
      toast("Failed to add question", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleLaunchRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!runDatasetId || !runName.trim()) return;
    setLaunching(true);
    try {
      await apiFetch<EvalRun>("/evaluations/runs", {
        method: "POST",
        body: JSON.stringify({
          name: runName.trim(),
          dataset_id: runDatasetId,
          retrieval_mode: runMode,
          top_k: runTopK,
          generate_answers: true,
        }),
      });
      setRunName("");
      toast("Evaluation run started", "Measuring Precision@K, Recall@K, MRR, relevance, and faithfulness.", "success");
      await loadData();
    } catch (err) {
      toast("Launch failed", err instanceof Error ? err.message : undefined, "error");
    } finally {
      setLaunching(false);
    }
  };

  const openRunDetail = async (id: string) => {
    try {
      const detail = await apiFetch<EvalRun>(`/evaluations/runs/${id}`);
      setSelectedRun(detail);
    } catch (err) {
      toast("Failed to load results", err instanceof Error ? err.message : undefined, "error");
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">AI Evaluation &amp; Observability</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Benchmark Precision@K, Recall@K, MRR, context relevance, answer relevance, and faithfulness across RAG configurations.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setShowMethod((v) => !v)}>
            <Info className="h-4 w-4" /> Methodology
          </Button>
          {canWrite && datasets.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => setShowAddItem((v) => !v)}>
              <Plus className="h-4 w-4" /> Add Question
            </Button>
          )}
          {canWrite && (
            <Button variant="outline" size="sm" onClick={() => setShowNewDataset((v) => !v)}>
              <Plus className="h-4 w-4" /> New Dataset
            </Button>
          )}
        </div>
      </div>

      {showMethod && (
        <Card className="p-5 text-xs space-y-2 bg-muted/20">
          <h2 className="font-semibold text-sm">Evaluation Metric Methodology</h2>
          <ul className="space-y-1.5 text-muted-foreground">
            {Object.entries(methodology).map(([key, desc]) => (
              <li key={key}>
                <strong className="font-mono text-foreground">{key}:</strong> {desc}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {showNewDataset && (
        <Card className="p-5">
          <form onSubmit={handleCreateDataset} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input required placeholder="Dataset name (e.g. Security Q&A v1)" value={dsName} onChange={(e) => setDsName(e.target.value)} />
              <Input placeholder="Description" value={dsDesc} onChange={(e) => setDsDesc(e.target.value)} />
            </div>
            <Textarea placeholder="First test question (optional)" value={dsQuestion} onChange={(e) => setDsQuestion(e.target.value)} rows={2} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Input placeholder="Expected answer (optional)" value={dsExpectedAnswer} onChange={(e) => setDsExpectedAnswer(e.target.value)} />
              <Input placeholder="Expected doc titles (comma-separated)" value={dsExpectedDocs} onChange={(e) => setDsExpectedDocs(e.target.value)} />
            </div>
            <div className="flex gap-2">
              <Button type="submit" size="sm">Save Dataset</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowNewDataset(false)}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}

      {showAddItem && (
        <Card className="p-5">
          <form onSubmit={handleAddItem} className="space-y-3">
            <h2 className="text-sm font-semibold">Add Test Question to Dataset</h2>
            <Select value={itemDatasetId} onChange={(e) => setItemDatasetId(e.target.value)}>
              {datasets.map((ds) => (
                <option key={ds.id} value={ds.id}>{ds.name}</option>
              ))}
            </Select>
            <Textarea required placeholder="Test question" value={itemQuestion} onChange={(e) => setItemQuestion(e.target.value)} rows={2} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Input placeholder="Expected answer (optional)" value={itemAnswer} onChange={(e) => setItemAnswer(e.target.value)} />
              <Input placeholder="Expected doc titles (comma-separated)" value={itemDocs} onChange={(e) => setItemDocs(e.target.value)} />
            </div>
            <div className="flex gap-2">
              <Button type="submit" size="sm">Add Question</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowAddItem(false)}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}

      {canWrite && datasets.length > 0 && (
        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold">Launch Evaluation Run</h2>
          <form onSubmit={handleLaunchRun} className="flex flex-wrap items-center gap-3">
            <Input
              required
              placeholder="Run name (e.g. Hybrid k=6 Baseline)"
              value={runName}
              onChange={(e) => setRunName(e.target.value)}
              className="min-w-[200px] flex-1"
            />
            <Select value={runDatasetId} onChange={(e) => setRunDatasetId(e.target.value)}>
              {datasets.map((ds) => (
                <option key={ds.id} value={ds.id}>{ds.name} ({ds.item_count} Qs)</option>
              ))}
            </Select>
            <Select value={runMode} onChange={(e) => setRunMode(e.target.value as RetrievalMode)}>
              <option value="hybrid">Hybrid</option>
              <option value="semantic">Semantic</option>
              <option value="keyword">Keyword</option>
            </Select>
            <Select value={String(runTopK)} onChange={(e) => setRunTopK(Number(e.target.value))}>
              <option value="4">Top 4</option>
              <option value="6">Top 6</option>
              <option value="10">Top 10</option>
            </Select>
            <Button type="submit" size="sm" loading={launching}>
              <Play className="h-3.5 w-3.5" /> Run Eval
            </Button>
          </form>
        </Card>
      )}

      {runs.length === 0 ? (
        <EmptyState
          icon={FlaskConical}
          title="No evaluation runs yet"
          description="Create a test question dataset (or seed sample_data/eval_dataset.json) and launch a run to compare retrieval modes."
        />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Run</th>
                <th className="px-4 py-3 font-medium">Mode / K</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">P@K</th>
                <th className="px-4 py-3 font-medium">R@K</th>
                <th className="px-4 py-3 font-medium">MRR</th>
                <th className="px-4 py-3 font-medium">Ctx Rel</th>
                <th className="px-4 py-3 font-medium">Faithfulness</th>
                <th className="px-4 py-3 font-medium">Latency</th>
                <th className="px-4 py-3 font-medium">Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {runs.map((run) => (
                <tr key={run.id} className="cursor-pointer hover:bg-muted/20" onClick={() => void openRunDetail(run.id)}>
                  <td className="px-4 py-3">
                    <p className="font-medium text-foreground">{run.name}</p>
                    <p className="text-[11px] text-muted-foreground">{formatRelativeDate(run.created_at)}</p>
                  </td>
                  <td className="px-4 py-3 font-mono uppercase">{run.retrieval_mode} / k={run.top_k}</td>
                  <td className="px-4 py-3">
                    <Badge variant={run.status === "COMPLETED" ? "success" : run.status === "FAILED" ? "destructive" : "warning"}>
                      {run.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 font-mono">{pct(run.avg_precision)}</td>
                  <td className="px-4 py-3 font-mono">{pct(run.avg_recall)}</td>
                  <td className="px-4 py-3 font-mono">{pct(run.avg_mrr)}</td>
                  <td className="px-4 py-3 font-mono">{pct(run.avg_context_relevance)}</td>
                  <td className="px-4 py-3 font-mono">{pct(run.avg_faithfulness)}</td>
                  <td className="px-4 py-3 font-mono">{run.avg_latency_ms ? `${Math.round(run.avg_latency_ms)} ms` : "—"}</td>
                  <td className="px-4 py-3 font-mono">{formatCurrency(run.estimated_cost_usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {selectedRun && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold">{selectedRun.name}</h2>
                <p className="text-xs text-muted-foreground font-mono uppercase">
                  {selectedRun.retrieval_mode} • k={selectedRun.top_k} • {selectedRun.status}
                </p>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setSelectedRun(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-5 text-xs">
              {selectedRun.error_message && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-destructive">
                  {selectedRun.error_message}
                </div>
              )}
              {selectedRun.results.map((res) => (
                <div key={res.id} className="space-y-2 rounded-lg border p-4">
                  <p className="font-semibold text-foreground">{res.question}</p>
                  <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                    <Badge variant="outline">P@K: {pct(res.retrieval_precision)}</Badge>
                    <Badge variant="outline">R@K: {pct(res.retrieval_recall)}</Badge>
                    <Badge variant="outline">MRR: {pct(res.mrr)}</Badge>
                    <Badge variant="outline">Ctx: {pct(res.context_relevance)}</Badge>
                    <Badge variant="outline">Ans: {pct(res.answer_relevance)}</Badge>
                    <Badge variant="outline">Faith: {pct(res.faithfulness)}</Badge>
                    <Badge variant="outline">{res.latency_ms ?? 0} ms</Badge>
                  </div>
                  {res.generated_answer && (
                    <div className="rounded bg-muted/40 p-2.5 text-foreground/90">
                      <strong>Generated:</strong> {res.generated_answer}
                    </div>
                  )}
                  {res.expected_answer && (
                    <div className="text-muted-foreground">
                      <strong>Expected:</strong> {res.expected_answer}
                    </div>
                  )}
                  {res.error_message && <p className="text-amber-600 dark:text-amber-400">{res.error_message}</p>}
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
