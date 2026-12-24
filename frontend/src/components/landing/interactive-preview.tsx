"use client";

import React, { useState } from "react";
import { BookOpen, Check, CornerDownLeft, FileText, ShieldCheck, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/primitives";

const DEMO_QUERIES = [
  {
    id: "sla",
    label: "Incident SLA",
    question: "What is our Severity 1 incident response SLA and when is the RCA published?",
    answer:
      "Severity 1 security incidents involving suspected unauthorized access or data exposure must be **acknowledged within 15 minutes** and escalated to the Security Engineering Lead [1]. Containment begins within **30 minutes**, and post-incident Root Cause Analysis (RCA) reports are published to affected customers within **72 hours** [1].",
    sources: [
      { idx: 1, doc: "security_handbook.md", page: "Section 3", score: "0.94", excerpt: "Critical security incidents (Severity 1) must be acknowledged within 15 minutes... RCA reports are published within 72 hours." },
    ],
    latency: "412 ms",
    mode: "Hybrid (RRF)",
  },
  {
    id: "rag",
    label: "RAG Pipeline",
    question: "How does Kovra AI configure chunking and hybrid retrieval by default?",
    answer:
      "The default ingestion profile splits extracted text into **800-character chunks** with a **120-character overlap**, preserving document ID, filename, page numbers, and headings [1]. At query time, **hybrid retrieval** fuses `pgvector` cosine similarity and PostgreSQL `tsvector` full-text search using Reciprocal Rank Fusion (`k=60`) [1].",
    sources: [
      { idx: 1, doc: "engineering_onboarding.md", page: "Section 3", score: "0.91", excerpt: "Default chunking profile uses 800-character chunks with 120 characters of overlap... Reciprocal Rank Fusion (RRF, k=60)." },
    ],
    latency: "368 ms",
    mode: "Hybrid (RRF)",
  },
  {
    id: "rbac",
    label: "RBAC & Access",
    question: "What permissions do Editors have compared to Viewers?",
    answer:
      "**Editors** can upload, edit, reprocess, and delete documents, as well as create document collections and evaluation datasets [1]. **Viewers** have read-only access to the AI chat assistant, hybrid search explorer, analytics overview, and indexed documents [1]. Both roles are strictly scoped by PostgreSQL Row Level Security [2].",
    sources: [
      { idx: 1, doc: "security_handbook.md", page: "Section 2", score: "0.93", excerpt: "Editor: Uploads, edits, reprocesses, and deletes documents... Viewer: Read-only access to chat, search, analytics." },
      { idx: 2, doc: "security_handbook.md", page: "Section 2", score: "0.86", excerpt: "PostgreSQL Row Level Security (RLS) policies enforce strict isolation on all tenant tables." },
    ],
    latency: "445 ms",
    mode: "Hybrid (RRF)",
  },
];

export function InteractiveAssistantPreview() {
  const [selectedId, setSelectedId] = useState(DEMO_QUERIES[0].id);
  const [activeCitation, setActiveCitation] = useState<number | null>(1);
  const active = DEMO_QUERIES.find((q) => q.id === selectedId) || DEMO_QUERIES[0];

  return (
    <div className="mx-auto w-full max-w-4xl overflow-hidden rounded-2xl border bg-card shadow-2xl shadow-black/10 dark:shadow-black/40">
      {/* Window chrome */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-red-400/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-amber-400/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
          <span className="ml-2 text-xs font-medium text-muted-foreground">
            Kovra AI — Interactive Sample Preview
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {DEMO_QUERIES.map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => {
                setSelectedId(q.id);
                setActiveCitation(1);
              }}
              className={cn(
                "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors",
                selectedId === q.id
                  ? "bg-background text-foreground shadow-sm border"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {q.label}
            </button>
          ))}
        </div>
      </div>

      {/* Preview Body */}
      <div className="grid grid-cols-1 md:grid-cols-12">
        <div className="space-y-5 p-6 md:col-span-8">
          <div className="flex items-start gap-3">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-secondary text-xs font-semibold">
              U
            </div>
            <div className="rounded-xl bg-secondary/70 px-4 py-2.5 text-sm leading-relaxed">
              {active.question}
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-foreground text-background">
              <Sparkles className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0 flex-1 space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                <Badge variant="success">
                  <ShieldCheck className="h-3 w-3" /> Grounded
                </Badge>
                <span>{active.mode}</span>
                <span>•</span>
                <span>{active.latency}</span>
              </div>
              <p
                className="text-sm leading-relaxed text-foreground/95"
                dangerouslySetInnerHTML={{
                  __html: active.answer
                    .replace(/\*\*(.*?)\*\*/g, "<strong class='font-semibold text-foreground'>$1</strong>")
                    .replace(/`(.*?)`/g, "<code class='rounded bg-muted px-1 py-0.5 font-mono text-xs'>$1</code>")
                    .replace(
                      /\[(\d+)\]/g,
                      "<sup class='ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded bg-primary/15 font-mono text-[10px] font-semibold text-primary'>$1</sup>"
                    ),
                }}
              />
              <div className="flex items-center gap-2 pt-1 text-[11px] text-muted-foreground">
                <Check className="h-3.5 w-3.5 text-emerald-500" />
                <span>Sample response illustrating cited output from <code className="font-mono">sample_data/</code></span>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border bg-background px-3 py-2 text-xs text-muted-foreground">
            <span>Ask a follow-up question across your workspace collections…</span>
            <CornerDownLeft className="h-3.5 w-3.5" />
          </div>
        </div>

        {/* Citations pane */}
        <div className="border-t bg-muted/20 p-5 md:col-span-4 md:border-l md:border-t-0">
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <BookOpen className="h-3.5 w-3.5" />
            Retrieved Evidence ({active.sources.length})
          </div>
          <div className="space-y-2.5">
            {active.sources.map((src) => (
              <button
                key={src.idx}
                type="button"
                onClick={() => setActiveCitation(src.idx)}
                className={cn(
                  "w-full rounded-lg border p-3 text-left transition-colors",
                  activeCitation === src.idx
                    ? "border-primary/40 bg-background shadow-sm"
                    : "bg-background/50 hover:bg-background"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-primary/15 font-mono text-[10px] font-semibold text-primary">
                      {src.idx}
                    </span>
                    <FileText className="h-3 w-3 text-muted-foreground" />
                    <span className="truncate">{src.doc}</span>
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>{src.page}</span>
                  <span className="font-mono">score {src.score}</span>
                </div>
                <p className="mt-2 line-clamp-3 text-[11px] leading-relaxed text-muted-foreground">
                  {src.excerpt}
                </p>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
