"use client";

import React, { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import { AlertCircle, Download, FileSearch, FileText } from "lucide-react";
import { apiFetch, downloadDocument } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/components/toast-provider";
import type { DocumentCollection, RetrievalMode, SearchResponse } from "@/lib/types";
import { Badge, Button, Card, EmptyState, Input, Select } from "@/components/ui/primitives";
import { formatRelativeDate } from "@/lib/utils";

export default function SearchExplorerPage() {
  const { activeWorkspace } = useAuth();
  const { toast } = useToast();

  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<RetrievalMode>(activeWorkspace?.default_retrieval_mode || "hybrid");
  const [collectionId, setCollectionId] = useState("");
  const [fileType, setFileType] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [topK, setTopK] = useState(8);
  const [collections, setCollections] = useState<DocumentCollection[]>([]);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!activeWorkspace) return;
    if (activeWorkspace.default_retrieval_mode) setMode(activeWorkspace.default_retrieval_mode);
    apiFetch<DocumentCollection[]>("/collections").then(setCollections).catch(() => {});
  }, [activeWorkspace]);

  const runSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    try {
      const res = await apiFetch<SearchResponse>("/search", {
        method: "POST",
        body: JSON.stringify({
          query: query.trim(),
          mode,
          collection_id: collectionId || null,
          file_types: fileType ? [fileType] : null,
          date_from: dateFrom ? new Date(dateFrom).toISOString() : null,
          date_to: dateTo ? new Date(`${dateTo}T23:59:59Z`).toISOString() : null,
          top_k: topK,
          rerank: true,
        }),
      });
      setResult(res);
    } catch (err) {
      toast("Search failed", err instanceof Error ? err.message : undefined, "error");
    } finally {
      setSearching(false);
    }
  };

  const handleOpenSource = async (docId: string, filename: string) => {
    try {
      await downloadDocument(docId, filename);
    } catch (err) {
      toast("Download failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Search Explorer</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Inspect raw passages retrieved by semantic vector search, PostgreSQL full-text search, or Reciprocal Rank Fusion hybrid retrieval.
        </p>
      </div>

      <Card className="p-5">
        <form onSubmit={runSearch} className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search across all workspace knowledge (e.g. 'Severity 1 RCA timeline', 'encryption standard')…"
              className="min-w-[240px] flex-1"
            />
            <Button type="submit" loading={searching}>
              <FileSearch className="h-4 w-4" /> Search
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <Select value={mode} onChange={(e) => setMode(e.target.value as RetrievalMode)} aria-label="Search mode">
              <option value="hybrid">Hybrid (RRF Vector + Keyword)</option>
              <option value="semantic">Semantic (pgvector)</option>
              <option value="keyword">Keyword (Full-Text Search)</option>
            </Select>
            <Select value={collectionId} onChange={(e) => setCollectionId(e.target.value)} aria-label="Collection filter">
              <option value="">All Collections</option>
              {collections.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
            <Select value={fileType} onChange={(e) => setFileType(e.target.value)} aria-label="File type filter">
              <option value="">All File Types</option>
              <option value="pdf">PDF</option>
              <option value="docx">DOCX</option>
              <option value="md">Markdown</option>
              <option value="txt">TXT</option>
              <option value="csv">CSV</option>
            </Select>
            <Input type="date" aria-label="Uploaded from date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-36 h-9 text-xs" />
            <Input type="date" aria-label="Uploaded to date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-36 h-9 text-xs" />
            <Select value={String(topK)} onChange={(e) => setTopK(Number(e.target.value))} aria-label="Top K results">
              <option value="4">Top 4</option>
              <option value="8">Top 8</option>
              <option value="12">Top 12</option>
              <option value="20">Top 20</option>
            </Select>
          </div>
        </form>
      </Card>

      {result?.warning && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{result.warning}</span>
        </div>
      )}

      {!result ? (
        <EmptyState
          icon={FileSearch}
          title="Run a retrieval query"
          description="Compare vector cosine similarity, keyword ranking, and hybrid RRF scores directly against your indexed document chunks."
        />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              <strong className="text-foreground">{result.total_hits}</strong> passage(s) found in{" "}
              <strong className="font-mono text-foreground">{result.latency_ms} ms</strong>
            </span>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="uppercase">{result.mode}</Badge>
              <Badge variant={result.embedding_used ? "success" : "warning"}>
                {result.embedding_used ? "Vector + FTS" : "Keyword Only"}
              </Badge>
            </div>
          </div>

          {result.hits.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="No matching passages"
              description="Try broadening your query terms, switching retrieval mode, or clearing metadata filters."
            />
          ) : (
            <div className="space-y-3">
              {result.hits.map((hit, i) => (
                <Card key={hit.chunk_id} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-primary/15 font-mono text-[11px] font-semibold text-primary">
                          {i + 1}
                        </span>
                        <h3 className="text-sm font-semibold">{hit.document_title}</h3>
                        <Badge variant="secondary" className="uppercase text-[10px]">{hit.file_type}</Badge>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {hit.original_filename}
                        {hit.page_number ? ` • Page ${hit.page_number}` : ""}
                        {hit.section_title ? ` • ${hit.section_title}` : ""}
                        {` • Chunk #${hit.chunk_index}`}
                        {hit.created_at ? ` • Uploaded ${formatRelativeDate(hit.created_at)}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                      <Badge>Score {hit.score.toFixed(3)}</Badge>
                      <Badge variant="outline">Vec {hit.vector_score.toFixed(3)}</Badge>
                      <Badge variant="outline">KW {hit.keyword_score.toFixed(3)}</Badge>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => void handleOpenSource(hit.document_id, hit.original_filename)}
                      >
                        <Download className="h-3 w-3" /> Source
                      </Button>
                    </div>
                  </div>
                  <div className="kovra-prose mt-3 rounded-lg bg-muted/30 p-3.5 text-xs leading-relaxed text-foreground/90">
                    <ReactMarkdown>{hit.highlighted_excerpt}</ReactMarkdown>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
