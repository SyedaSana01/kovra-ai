"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  Eye,
  FileText,
  FolderPlus,
  RefreshCw,
  Search,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { apiFetch, downloadDocument } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/components/toast-provider";
import type { DocumentChunk, DocumentCollection, DocumentRecord } from "@/lib/types";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Select,
  Skeleton,
} from "@/components/ui/primitives";
import { cn, formatBytes, formatRelativeDate } from "@/lib/utils";

const ALLOWED_EXT = [".pdf", ".docx", ".txt", ".csv", ".md", ".markdown"];
const MAX_SIZE_BYTES = 25 * 1024 * 1024;

export default function DocumentsPage() {
  const { activeWorkspace } = useAuth();
  const { toast } = useToast();
  const canWrite = activeWorkspace?.role ? ["owner", "admin", "editor"].includes(activeWorkspace.role) : false;

  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [collections, setCollections] = useState<DocumentCollection[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [selectedCollection, setSelectedCollection] = useState("");

  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadColId, setUploadColId] = useState("");

  const [showNewCol, setShowNewCol] = useState(false);
  const [newColName, setNewColName] = useState("");
  const [newColDesc, setNewColDesc] = useState("");

  const [previewDoc, setPreviewDoc] = useState<DocumentRecord | null>(null);
  const [previewChunks, setPreviewChunks] = useState<DocumentChunk[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadData = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (searchQuery.trim()) params.set("q", searchQuery.trim());
      if (statusFilter) params.set("status", statusFilter);
      if (typeFilter) params.set("file_type", typeFilter);
      if (selectedCollection) params.set("collection_id", selectedCollection);

      const [dList, cList] = await Promise.all([
        apiFetch<DocumentRecord[]>(`/documents?${params.toString()}`),
        apiFetch<DocumentCollection[]>("/collections"),
      ]);
      setDocs(dList);
      setCollections(cList);
    } catch (err) {
      toast("Failed to load documents", err instanceof Error ? err.message : undefined, "error");
    } finally {
      setLoading(false);
    }
  }, [searchQuery, statusFilter, typeFilter, selectedCollection, toast]);

  useEffect(() => {
    if (activeWorkspace) void loadData();
  }, [activeWorkspace, loadData]);

  // Auto-poll while any document is actively processing
  useEffect(() => {
    const hasPending = docs.some((d) => d.status === "UPLOADED" || d.status === "PROCESSING");
    if (!hasPending) return;
    const timer = setInterval(() => void loadData(), 3000);
    return () => clearInterval(timer);
  }, [docs, loadData]);

  const handleFiles = async (fileList: FileList | File[]) => {
    if (!canWrite) {
      toast("Read-only access", "Viewers cannot upload documents.", "error");
      return;
    }
    const files = Array.from(fileList);
    if (files.length === 0) return;

    for (const f of files) {
      const lower = f.name.toLowerCase();
      if (!ALLOWED_EXT.some((ext) => lower.endsWith(ext))) {
        toast("Unsupported file type", `${f.name} must be PDF, DOCX, TXT, CSV, or MD.`, "error");
        return;
      }
      if (f.size > MAX_SIZE_BYTES) {
        toast("File too large", `${f.name} exceeds 25 MB.`, "error");
        return;
      }
    }

    const formData = new FormData();
    files.forEach((f) => formData.append("files", f));
    if (uploadColId) formData.append("collection_id", uploadColId);

    setUploading(true);
    setUploadProgress(25);
    try {
      const interval = setInterval(() => setUploadProgress((p) => Math.min(85, p + 15)), 250);
      await apiFetch<DocumentRecord[]>("/documents/upload", {
        method: "POST",
        body: formData,
        skipJsonContentType: true,
      });
      clearInterval(interval);
      setUploadProgress(100);
      toast("Upload queued", `${files.length} document(s) queued for background ingestion.`, "success");
      await loadData();
    } catch (err) {
      toast("Upload failed", err instanceof Error ? err.message : undefined, "error");
    } finally {
      setTimeout(() => {
        setUploading(false);
        setUploadProgress(0);
      }, 400);
    }
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName.trim()) return;
    try {
      await apiFetch<DocumentCollection>("/collections", {
        method: "POST",
        body: JSON.stringify({ name: newColName.trim(), description: newColDesc.trim() }),
      });
      setNewColName("");
      setNewColDesc("");
      setShowNewCol(false);
      toast("Collection created", undefined, "success");
      await loadData();
    } catch (err) {
      toast("Failed to create collection", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleDeleteDoc = async (doc: DocumentRecord) => {
    try {
      await apiFetch(`/documents/${doc.id}`, { method: "DELETE" });
      setDocs((prev) => prev.filter((d) => d.id !== doc.id));
      toast("Document deleted", doc.original_filename, "success");
    } catch (err) {
      toast("Delete failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleReprocess = async (doc: DocumentRecord) => {
    try {
      await apiFetch(`/documents/${doc.id}/reprocess`, {
        method: "POST",
        body: JSON.stringify({ force_reembed: true }),
      });
      toast("Reprocessing started", doc.original_filename, "info");
      await loadData();
    } catch (err) {
      toast("Reprocess failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleAssignCollection = async (docId: string, collectionId: string) => {
    if (!collectionId) return;
    try {
      await apiFetch(`/collections/${collectionId}/documents`, {
        method: "POST",
        body: JSON.stringify({ document_ids: [docId] }),
      });
      toast("Assigned to collection", undefined, "success");
      await loadData();
    } catch (err) {
      toast("Assignment failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleRemoveFromCollection = async (docId: string, collectionId: string) => {
    try {
      await apiFetch(`/collections/${collectionId}/documents/${docId}`, { method: "DELETE" });
      toast("Removed from collection", undefined, "success");
      await loadData();
    } catch (err) {
      toast("Remove failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleDeleteCollection = async (col: DocumentCollection) => {
    try {
      await apiFetch(`/collections/${col.id}`, { method: "DELETE" });
      if (selectedCollection === col.id) setSelectedCollection("");
      toast("Collection deleted", col.name, "success");
      await loadData();
    } catch (err) {
      toast("Delete failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const openPreview = async (doc: DocumentRecord) => {
    setPreviewDoc(doc);
    setLoadingChunks(true);
    setPreviewChunks([]);
    try {
      const chunks = await apiFetch<DocumentChunk[]>(`/documents/${doc.id}/chunks?limit=50`);
      setPreviewChunks(chunks);
    } catch {
      // show text preview only
    } finally {
      setLoadingChunks(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Documents &amp; Collections</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload PDF, DOCX, TXT, CSV, or Markdown files to extract, chunk, and index into pgvector.
          </p>
        </div>
        {canWrite && (
          <Button variant="outline" size="sm" onClick={() => setShowNewCol((v) => !v)}>
            <FolderPlus className="h-4 w-4" /> New Collection
          </Button>
        )}
      </div>

      {/* Create Collection inline form */}
      {showNewCol && (
        <Card className="p-4">
          <form onSubmit={handleCreateCollection} className="flex flex-wrap items-end gap-3">
            <div className="min-w-[200px] flex-1 space-y-1">
              <label className="text-xs font-medium">Collection Name</label>
              <Input required placeholder="e.g. Security Policies" value={newColName} onChange={(e) => setNewColName(e.target.value)} />
            </div>
            <div className="min-w-[240px] flex-1 space-y-1">
              <label className="text-xs font-medium">Description</label>
              <Input placeholder="Optional description" value={newColDesc} onChange={(e) => setNewColDesc(e.target.value)} />
            </div>
            <Button type="submit" size="sm">Create</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setShowNewCol(false)}>Cancel</Button>
          </form>
        </Card>
      )}

      {/* Drag-and-drop uploader */}
      {canWrite && (
        <Card
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            if (e.dataTransfer.files) void handleFiles(e.dataTransfer.files);
          }}
          className={cn(
            "border-dashed p-8 text-center transition-colors",
            dragActive ? "border-primary bg-primary/5" : "bg-muted/10"
          )}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.txt,.csv,.md,.markdown"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void handleFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <UploadCloud className="mx-auto h-9 w-9 text-primary" />
          <p className="mt-3 text-sm font-medium">Drag and drop files here, or click to browse</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Supported: PDF, DOCX, TXT, CSV, Markdown • Max 25 MB per file
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <Select
              aria-label="Target collection for uploads"
              value={uploadColId}
              onChange={(e) => setUploadColId(e.target.value)}
              className="h-8 text-xs"
            >
              <option value="">No default collection</option>
              {collections.map((c) => (
                <option key={c.id} value={c.id}>Assign to: {c.name}</option>
              ))}
            </Select>
            <Button size="sm" loading={uploading} onClick={() => fileInputRef.current?.click()}>
              Select Files
            </Button>
          </div>
          {uploading && (
            <div className="mx-auto mt-4 h-1.5 w-64 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-all duration-300"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          )}
        </Card>
      )}

      {/* Collections strip */}
      {collections.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedCollection("")}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
              !selectedCollection ? "bg-foreground text-background" : "bg-card hover:bg-muted"
            )}
          >
            All Documents ({docs.length})
          </button>
          {collections.map((c) => (
            <span
              key={c.id}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                selectedCollection === c.id ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted"
              )}
            >
              <button type="button" onClick={() => setSelectedCollection(c.id)}>
                {c.name} ({c.document_count})
              </button>
              {canWrite && (
                <button
                  type="button"
                  aria-label={`Delete collection ${c.name}`}
                  onClick={() => void handleDeleteCollection(c)}
                  className="ml-0.5 rounded-full opacity-70 hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search by title or filename…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
          <option value="">All Statuses</option>
          <option value="COMPLETED">Completed</option>
          <option value="PROCESSING">Processing</option>
          <option value="UPLOADED">Uploaded</option>
          <option value="FAILED">Failed</option>
        </Select>
        <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Filter by file type">
          <option value="">All Formats</option>
          <option value="pdf">PDF</option>
          <option value="docx">DOCX</option>
          <option value="md">Markdown</option>
          <option value="txt">TXT</option>
          <option value="csv">CSV</option>
        </Select>
      </div>

      {/* Document Table */}
      {loading ? (
        <div className="space-y-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : docs.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No documents match your view"
          description="Upload documents above or clear your filters to inspect indexed files."
        />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Document</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Size</th>
                <th className="px-4 py-3 font-medium">Chunks / Tokens</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Uploaded</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {docs.map((doc) => (
                <tr key={doc.id} className="hover:bg-muted/20">
                  <td className="px-4 py-3">
                    <p className="font-medium text-foreground">{doc.title}</p>
                    <p className="text-[11px] text-muted-foreground">{doc.original_filename}</p>
                    {doc.collection_ids.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {doc.collection_ids.map((cid) => {
                          const col = collections.find((c) => c.id === cid);
                          if (!col) return null;
                          return (
                            <Badge key={cid} variant="outline" className="text-[10px]">
                              {col.name}
                              {canWrite && (
                                <button
                                  type="button"
                                  aria-label={`Remove from ${col.name}`}
                                  onClick={() => void handleRemoveFromCollection(doc.id, cid)}
                                  className="ml-1 hover:text-destructive"
                                >
                                  ×
                                </button>
                              )}
                            </Badge>
                          );
                        })}
                      </div>
                    )}
                    {doc.error_message && (
                      <p className="mt-1 max-w-md text-[11px] text-destructive">{doc.error_message}</p>
                    )}
                  </td>
                  <td className="px-4 py-3 uppercase font-mono">{doc.file_type}</td>
                  <td className="px-4 py-3">{formatBytes(doc.file_size_bytes)}</td>
                  <td className="px-4 py-3 font-mono">
                    {doc.chunk_count} / {doc.token_count}
                  </td>
                  <td className="px-4 py-3">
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
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{formatRelativeDate(doc.created_at)}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      {canWrite && collections.length > 0 && (
                        <Select
                          className="h-7 px-2 text-[11px]"
                          value=""
                          aria-label={`Assign ${doc.title} to collection`}
                          onChange={(e) => void handleAssignCollection(doc.id, e.target.value)}
                        >
                          <option value="">+ Collection</option>
                          {collections.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </Select>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        onClick={() =>
                          downloadDocument(doc.id, doc.original_filename).catch((err) =>
                            toast("Download failed", err instanceof Error ? err.message : undefined, "error")
                          )
                        }
                        aria-label="Download original document"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => void openPreview(doc)} aria-label="Preview document">
                        <Eye className="h-3.5 w-3.5" />
                      </Button>
                      {canWrite && (
                        <>
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => void handleReprocess(doc)} aria-label="Reprocess document">
                            <RefreshCw className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7 hover:text-destructive" onClick={() => void handleDeleteDoc(doc)} aria-label="Delete document">
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* Preview / Chunks Modal */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold">{previewDoc.title}</h2>
                <p className="text-xs text-muted-foreground">
                  {previewDoc.original_filename} • {previewDoc.chunk_count} chunks • Model: {previewDoc.embedding_model || "—"}
                </p>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setPreviewDoc(null)} aria-label="Close preview">
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {previewDoc.extracted_text_preview && (
                <div>
                  <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Extracted Text Preview
                  </h3>
                  <pre className="whitespace-pre-wrap rounded-lg border bg-muted/30 p-3 font-mono text-[11px] leading-relaxed">
                    {previewDoc.extracted_text_preview}
                  </pre>
                </div>
              )}
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Indexed Chunks ({previewChunks.length})
                </h3>
                {loadingChunks ? (
                  <Skeleton className="h-20 w-full" />
                ) : previewChunks.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No chunks stored yet for this document.</p>
                ) : (
                  <div className="space-y-2.5">
                    {previewChunks.map((ch) => (
                      <div key={ch.id} className="rounded-lg border p-3 text-xs">
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                          <span className="font-mono font-semibold text-foreground">
                            Chunk #{ch.chunk_index}
                            {ch.page_number ? ` • Page ${ch.page_number}` : ""}
                            {ch.section_title ? ` • ${ch.section_title}` : ""}
                          </span>
                          <Badge variant={ch.has_embedding ? "success" : "warning"}>
                            {ch.has_embedding ? "Embedded" : "No Vector"} • {ch.token_count} tok
                          </Badge>
                        </div>
                        <p className="whitespace-pre-wrap text-muted-foreground">{ch.content}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
