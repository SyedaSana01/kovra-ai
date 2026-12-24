"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Database,
  FileSearch,
  Files,
  FlaskConical,
  MessageSquareText,
  UploadCloud,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import type { AnalyticsOverview, DocumentRecord, HealthStatus } from "@/lib/types";
import { Badge, Button, Card, Skeleton } from "@/components/ui/primitives";
import { formatBytes, formatCurrency, formatNumber, formatRelativeDate } from "@/lib/utils";

export default function DashboardPage() {
  const { activeWorkspace, user } = useAuth();
  const [analytics, setAnalytics] = useState<AnalyticsOverview | null>(null);
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    async function load() {
      setLoading(true);
      try {
        const [a, d, h] = await Promise.all([
          apiFetch<AnalyticsOverview>("/analytics/overview?days=14"),
          apiFetch<DocumentRecord[]>("/documents?limit=5"),
          apiFetch<HealthStatus>("/health"),
        ]);
        if (!mounted) return;
        setAnalytics(a);
        setDocs(d);
        setHealth(h);
      } catch {
        // Keep safe empty state
      } finally {
        if (mounted) setLoading(false);
      }
    }
    if (activeWorkspace) void load();
    return () => {
      mounted = false;
    };
  }, [activeWorkspace]);

  const kpis = [
    { label: "Total Documents", value: formatNumber(analytics?.total_documents), sub: `${analytics?.completed_documents ?? 0} indexed` },
    { label: "Indexed Chunks", value: formatNumber(analytics?.total_chunks), sub: `${analytics?.processing_success_rate ?? 0}% success rate` },
    { label: "Questions Asked", value: formatNumber(analytics?.total_questions), sub: `${analytics?.total_conversations ?? 0} conversations` },
    { label: "Estimated AI Spend", value: formatCurrency(analytics?.estimated_cost_usd), sub: `${formatNumber(analytics?.total_tokens)} tokens` },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Welcome back, {user?.full_name?.split(" ")[0]}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Workspace: <span className="font-medium text-foreground">{activeWorkspace?.name}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/documents">
            <Button variant="outline" size="sm">
              <UploadCloud className="h-4 w-4" /> Upload Docs
            </Button>
          </Link>
          <Link href="/chat">
            <Button size="sm">
              <MessageSquareText className="h-4 w-4" /> Open AI Chat
            </Button>
          </Link>
        </div>
      </div>

      {/* Real System & Provider Health Banner */}
      {health && (!health.ai_providers.llm_configured || !health.ai_providers.embedding_configured) && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <div className="space-y-1">
            <p className="font-semibold text-foreground">AI Provider Key Not Configured</p>
            <p className="text-muted-foreground">
              Set <code className="rounded bg-muted px-1 font-mono">OPENAI_API_KEY</code> (or{" "}
              <code className="rounded bg-muted px-1 font-mono">OPENAI_BASE_URL</code> for Ollama/vLLM/OpenAI-compatible APIs) in the backend environment to enable vector embeddings and streaming LLM answers. Keyword full-text search remains available.
            </p>
          </div>
        </div>
      )}

      {/* KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((kpi) => (
          <Card key={kpi.label} className="p-5">
            {loading ? (
              <div className="space-y-2">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-7 w-16" />
                <Skeleton className="h-3 w-28" />
              </div>
            ) : (
              <>
                <p className="text-xs font-medium text-muted-foreground">{kpi.label}</p>
                <p className="mt-2 text-2xl font-semibold tracking-tight">{kpi.value}</p>
                <p className="mt-1 text-xs text-muted-foreground">{kpi.sub}</p>
              </>
            )}
          </Card>
        ))}
      </div>

      {/* Quick Actions & System Status */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-6 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Recent Documents</h2>
            <Link href="/documents" className="text-xs text-primary hover:underline">
              View all <ArrowRight className="inline h-3 w-3" />
            </Link>
          </div>
          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : docs.length === 0 ? (
            <div className="rounded-lg border border-dashed py-10 text-center">
              <Files className="mx-auto h-7 w-7 text-muted-foreground" />
              <p className="mt-2 text-sm font-medium">No documents yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Upload PDF, DOCX, TXT, CSV, or Markdown files to build your knowledge base.
              </p>
              <Link href="/documents" className="mt-4 inline-block">
                <Button size="sm">Upload First Document</Button>
              </Link>
            </div>
          ) : (
            <div className="divide-y">
              {docs.map((doc) => (
                <div key={doc.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{doc.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {doc.file_type.toUpperCase()} • {formatBytes(doc.file_size_bytes)} • {doc.chunk_count} chunks • {formatRelativeDate(doc.created_at)}
                    </p>
                  </div>
                  <Badge
                    variant={
                      doc.status === "COMPLETED"
                        ? "success"
                        : doc.status === "FAILED"
                        ? "destructive"
                        : "warning"
                    }
                  >
                    {doc.status}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-6">
          <h2 className="mb-4 text-sm font-semibold">Platform Status</h2>
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between rounded-lg border bg-muted/20 p-3">
              <span className="flex items-center gap-2 font-medium">
                <Database className="h-4 w-4 text-primary" /> PostgreSQL
              </span>
              <Badge variant={health?.database.connected ? "success" : "destructive"}>
                {health?.database.connected ? "Connected" : "Offline"}
              </Badge>
            </div>
            <div className="flex items-center justify-between rounded-lg border bg-muted/20 p-3">
              <span className="flex items-center gap-2 font-medium">
                <Cpu className="h-4 w-4 text-primary" /> LLM ({health?.ai_providers.llm_model || "—"})
              </span>
              <Badge variant={health?.ai_providers.llm_configured ? "success" : "warning"}>
                {health?.ai_providers.llm_configured ? "Ready" : "Key Missing"}
              </Badge>
            </div>
            <div className="flex items-center justify-between rounded-lg border bg-muted/20 p-3">
              <span className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 text-primary" /> Storage Backend
              </span>
              <Badge variant="outline" className="uppercase">
                {health?.storage_backend || "—"}
              </Badge>
            </div>
            <div className="flex items-center justify-between rounded-lg border bg-muted/20 p-3">
              <span className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 text-primary" /> Auth Mode
              </span>
              <Badge variant="outline" className="uppercase">
                {health?.auth_mode || "—"}
              </Badge>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-2">
            <Link href="/search">
              <Button variant="outline" size="sm" className="w-full justify-start">
                <FileSearch className="h-3.5 w-3.5" /> Search
              </Button>
            </Link>
            <Link href="/evaluations">
              <Button variant="outline" size="sm" className="w-full justify-start">
                <FlaskConical className="h-3.5 w-3.5" /> Evals
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
