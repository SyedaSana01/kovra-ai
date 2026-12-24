"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Edit2,
  FileText,
  MessageSquarePlus,
  MessageSquareText,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from "lucide-react";
import { apiFetch, downloadDocument, streamChat } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/components/toast-provider";
import type {
  ChatMessage,
  Citation,
  Conversation,
  ConversationDetail,
  DocumentCollection,
  RetrievalMode,
} from "@/lib/types";
import { Badge, Button, Input, Select, Textarea } from "@/components/ui/primitives";
import { cn, formatRelativeDate } from "@/lib/utils";

export default function ChatPage() {
  const { activeWorkspace } = useAuth();
  const { toast } = useToast();

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [collections, setCollections] = useState<DocumentCollection[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selectedCollection, setSelectedCollection] = useState<string>("");
  const [retrievalMode, setRetrievalMode] = useState<RetrievalMode>(activeWorkspace?.default_retrieval_mode || "hybrid");

  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedCitations, setExpandedCitations] = useState<Record<string, boolean>>({});
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadSidebarData = useCallback(async () => {
    try {
      const [convs, cols] = await Promise.all([
        apiFetch<Conversation[]>("/conversations"),
        apiFetch<DocumentCollection[]>("/collections"),
      ]);
      setConversations(convs);
      setCollections(cols);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (activeWorkspace) {
      if (activeWorkspace.default_retrieval_mode) setRetrievalMode(activeWorkspace.default_retrieval_mode);
      void loadSidebarData();
    }
  }, [activeWorkspace, loadSidebarData]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming]);

  const loadConversation = async (convId: string) => {
    try {
      const detail = await apiFetch<ConversationDetail>(`/conversations/${convId}`);
      setActiveConvId(detail.id);
      setMessages(detail.messages);
      setSelectedCollection(detail.collection_id || "");
      setWarning(null);
    } catch (err) {
      toast("Failed to load conversation", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleNewConversation = () => {
    abortRef.current?.abort();
    setActiveConvId(null);
    setMessages([]);
    setWarning(null);
    setStreaming(false);
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await apiFetch(`/conversations/${id}`, { method: "DELETE" });
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConvId === id) handleNewConversation();
      toast("Conversation deleted", undefined, "success");
    } catch (err) {
      toast("Delete failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleClearChat = async () => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    try {
      await apiFetch(`/conversations/${activeConvId}/messages`, { method: "DELETE" });
      setMessages([]);
      toast("Chat history cleared", undefined, "success");
    } catch (err) {
      toast("Failed to clear chat", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleRenameSubmit = async (id: string) => {
    if (!renameText.trim()) {
      setRenamingId(null);
      return;
    }
    try {
      const updated = await apiFetch<Conversation>(`/conversations/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ title: renameText.trim() }),
      });
      setConversations((prev) => prev.map((c) => (c.id === id ? updated : c)));
      setRenamingId(null);
    } catch (err) {
      toast("Rename failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const sendMessage = async (textToSend: string, regenerate = false) => {
    const trimmed = textToSend.trim();
    if (!trimmed || streaming) return;

    setWarning(null);
    setStreaming(true);

    const tempUserId = `user-${Date.now()}`;
    const tempAssistantId = `asst-${Date.now()}`;

    if (!regenerate) {
      setMessages((prev) => [
        ...prev,
        {
          id: tempUserId,
          conversation_id: activeConvId || "pending",
          role: "user",
          content: trimmed,
          input_tokens: 0,
          output_tokens: 0,
          insufficient_evidence: false,
          citations: [],
          created_at: new Date().toISOString(),
        },
        {
          id: tempAssistantId,
          conversation_id: activeConvId || "pending",
          role: "assistant",
          content: "",
          input_tokens: 0,
          output_tokens: 0,
          insufficient_evidence: false,
          citations: [],
          created_at: new Date().toISOString(),
        },
      ]);
      setInput("");
    } else {
      setMessages((prev) => [
        ...prev,
        {
          id: tempAssistantId,
          conversation_id: activeConvId || "pending",
          role: "assistant",
          content: "",
          input_tokens: 0,
          output_tokens: 0,
          insufficient_evidence: false,
          citations: [],
          created_at: new Date().toISOString(),
        },
      ]);
    }

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamChat(
        {
          message: trimmed,
          conversation_id: activeConvId,
          collection_id: selectedCollection || null,
          retrieval_mode: retrievalMode,
          regenerate,
        },
        {
          onMeta: (meta) => {
            if (meta.conversation_id) setActiveConvId(meta.conversation_id);
            if (meta.warning) setWarning(meta.warning);
          },
          onCitations: (cits: Citation[]) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === tempAssistantId ? { ...m, citations: cits } : m))
            );
          },
          onToken: (delta: string) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId ? { ...m, content: m.content + delta } : m
              )
            );
          },
          onError: (err) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? { ...m, content: err.message || "Error generating answer." }
                  : m
              )
            );
            toast("Assistant Notice", err.message, "error");
          },
          onDone: (done) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? {
                      ...m,
                      id: done.message_id || m.id,
                      model: done.model,
                      input_tokens: done.input_tokens || 0,
                      output_tokens: done.output_tokens || 0,
                      latency_ms: done.latency_ms,
                      insufficient_evidence: Boolean(done.insufficient_evidence),
                    }
                  : m
              )
            );
            void loadSidebarData();
          },
        },
        controller.signal
      );
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        const msg = err instanceof Error ? err.message : "Failed to reach chat endpoint";
        setMessages((prev) =>
          prev.map((m) => (m.id === tempAssistantId ? { ...m, content: msg } : m))
        );
        toast("Chat error", msg, "error");
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const handleFeedback = async (messageId: string, rating: 1 | -1) => {
    if (messageId.startsWith("asst-")) return;
    try {
      await apiFetch("/feedback", {
        method: "POST",
        body: JSON.stringify({ message_id: messageId, rating }),
      });
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, user_feedback: rating } : m))
      );
      toast(rating === 1 ? "Feedback saved (helpful)" : "Feedback saved", undefined, "success");
    } catch (err) {
      toast("Feedback error", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleRegenerate = () => {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (lastUser) void sendMessage(lastUser.content, true);
  };

  return (
    <div className="flex h-[calc(100vh-3.5rem)] lg:h-screen">
      {/* Conversation History Panel */}
      <aside className="hidden w-64 shrink-0 flex-col border-r bg-muted/10 md:flex">
        <div className="flex items-center justify-between border-b p-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Conversations
          </span>
          <Button size="icon" variant="ghost" onClick={handleNewConversation} aria-label="New conversation" className="h-7 w-7">
            <MessageSquarePlus className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {conversations.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-muted-foreground">
              No conversations yet. Ask a question to begin.
            </p>
          ) : (
            conversations.map((conv) => (
              <div
                key={conv.id}
                className={cn(
                  "group flex items-center justify-between gap-1 rounded-md px-2.5 py-2 text-xs transition-colors",
                  conv.id === activeConvId ? "bg-accent text-foreground font-medium" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                )}
              >
                {renamingId === conv.id ? (
                  <Input
                    value={renameText}
                    onChange={(e) => setRenameText(e.target.value)}
                    onBlur={() => void handleRenameSubmit(conv.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleRenameSubmit(conv.id);
                      if (e.key === "Escape") setRenamingId(null);
                    }}
                    autoFocus
                    className="h-6 text-xs"
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void loadConversation(conv.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate">{conv.title}</p>
                      <p className="text-[10px] opacity-70">{formatRelativeDate(conv.updated_at)}</p>
                    </button>
                    <div className="hidden items-center gap-0.5 group-hover:flex">
                      <button
                        type="button"
                        aria-label="Rename conversation"
                        onClick={() => {
                          setRenamingId(conv.id);
                          setRenameText(conv.title);
                        }}
                        className="rounded p-1 hover:bg-background"
                      >
                        <Edit2 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete conversation"
                        onClick={() => void handleDeleteConversation(conv.id)}
                        className="rounded p-1 hover:bg-background hover:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Main Chat Pane */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-background px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="md:hidden" onClick={handleNewConversation}>
              <MessageSquarePlus className="h-3.5 w-3.5" /> New
            </Button>
            <Select
              aria-label="Select knowledge collection"
              value={selectedCollection}
              onChange={(e) => setSelectedCollection(e.target.value)}
              className="h-8 text-xs"
            >
              <option value="">All Collections</option>
              {collections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.document_count})
                </option>
              ))}
            </Select>
            <Select
              aria-label="Select retrieval mode"
              value={retrievalMode}
              onChange={(e) => setRetrievalMode(e.target.value as RetrievalMode)}
              className="h-8 text-xs"
            >
              <option value="hybrid">Hybrid (Vector + FTS)</option>
              <option value="semantic">Semantic (pgvector)</option>
              <option value="keyword">Keyword (FTS)</option>
            </Select>
          </div>
          <div className="flex items-center gap-1">
            {messages.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => void handleClearChat()} disabled={streaming}>
                <Trash2 className="h-3.5 w-3.5" /> Clear
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={handleNewConversation}>
              <MessageSquarePlus className="h-3.5 w-3.5" /> New Chat
            </Button>
          </div>
        </div>

        {warning && (
          <div className="flex items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-700 dark:text-amber-300">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{warning}</span>
          </div>
        )}

        {/* Message List */}
        <div className="flex-1 overflow-y-auto px-4 py-6">
          {messages.length === 0 ? (
            <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border bg-card shadow-sm">
                <Sparkles className="h-6 w-6 text-primary" />
              </div>
              <h2 className="text-lg font-semibold tracking-tight">Ask Kovra AI</h2>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                Answers are grounded in your workspace documents with inline citations, page numbers, and expandable source passages.
              </p>
              <div className="mt-6 grid w-full gap-2 sm:grid-cols-2">
                {[
                  "What is our Severity 1 incident response SLA?",
                  "Summarize the workspace RBAC roles and permissions.",
                  "What chunking and hybrid retrieval defaults do we use?",
                  "What is our remote work and annual leave policy?",
                ].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendMessage(prompt)}
                    className="rounded-lg border bg-card p-3 text-left text-xs transition-colors hover:border-primary/40 hover:bg-accent/40"
                  >
                    <MessageSquareText className="mb-1.5 h-3.5 w-3.5 text-primary" />
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-6">
              {messages.map((msg, idx) => (
                <div key={msg.id} className={cn("flex gap-3", msg.role === "user" && "justify-end")}>
                  {msg.role === "assistant" && (
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-foreground text-background">
                      <Sparkles className="h-3.5 w-3.5" />
                    </div>
                  )}
                  <div
                    className={cn(
                      "min-w-0 max-w-[88%] space-y-3",
                      msg.role === "user" && "rounded-2xl bg-primary px-4 py-2.5 text-sm text-primary-foreground"
                    )}
                  >
                    {msg.role === "user" ? (
                      <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                    ) : (
                      <>
                        {msg.insufficient_evidence && (
                          <Badge variant="warning">Insufficient Evidence in Knowledge Base</Badge>
                        )}
                        <div className="kovra-prose text-sm">
                          {msg.content ? (
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                          ) : streaming && idx === messages.length - 1 ? (
                            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                              Retrieving context and generating answer…
                            </span>
                          ) : null}
                        </div>

                        {/* Citations */}
                        {msg.citations && msg.citations.length > 0 && (
                          <div className="space-y-2 pt-1">
                            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                              <BookOpen className="h-3 w-3" /> Sources ({msg.citations.length})
                            </p>
                            <div className="grid gap-2 sm:grid-cols-2">
                              {msg.citations.map((cit) => {
                                const cKey = `${msg.id}-${cit.citation_index}`;
                                const expanded = Boolean(expandedCitations[cKey]);
                                return (
                                  <div
                                    key={cKey}
                                    className="rounded-lg border bg-card p-2.5 text-left transition-colors hover:border-primary/40"
                                  >
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedCitations((prev) => ({ ...prev, [cKey]: !prev[cKey] }))
                                      }
                                      className="w-full text-left"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
                                          <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-primary/15 font-mono text-[10px] font-semibold text-primary">
                                            {cit.citation_index}
                                          </span>
                                          <FileText className="h-3 w-3 shrink-0 text-muted-foreground" />
                                          <span className="truncate">{cit.document_title}</span>
                                        </span>
                                        {expanded ? (
                                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                        ) : (
                                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                        )}
                                      </div>
                                      <div className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground">
                                        <span>{cit.page_number ? `Page ${cit.page_number}` : "Section"}</span>
                                        {cit.score !== undefined && cit.score !== null && (
                                          <span className="font-mono">score {cit.score.toFixed(2)}</span>
                                        )}
                                      </div>
                                    </button>
                                    {expanded && (
                                      <div className="mt-2 space-y-2 border-t pt-2">
                                        <p className="text-[11px] leading-relaxed text-muted-foreground">
                                          {cit.excerpt}
                                        </p>
                                        {cit.document_id && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              downloadDocument(cit.document_id as string, cit.document_title).catch((err) =>
                                                toast("Download failed", err instanceof Error ? err.message : undefined, "error")
                                              )
                                            }
                                            className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                                          >
                                            <Download className="h-3 w-3" /> Open original document
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Actions & Telemetry */}
                        {msg.content && (
                          <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-muted-foreground">
                            <button
                              type="button"
                              onClick={() => handleCopy(msg.id, msg.content)}
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-muted hover:text-foreground"
                            >
                              {copiedId === msg.id ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                              Copy
                            </button>
                            {idx === messages.length - 1 && !streaming && (
                              <button
                                type="button"
                                onClick={handleRegenerate}
                                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-muted hover:text-foreground"
                              >
                                <RefreshCw className="h-3 w-3" /> Regenerate
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label="Thumbs up"
                              onClick={() => void handleFeedback(msg.id, 1)}
                              className={cn(
                                "rounded p-1 hover:bg-muted",
                                msg.user_feedback === 1 && "text-emerald-500"
                              )}
                            >
                              <ThumbsUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              aria-label="Thumbs down"
                              onClick={() => void handleFeedback(msg.id, -1)}
                              className={cn(
                                "rounded p-1 hover:bg-muted",
                                msg.user_feedback === -1 && "text-destructive"
                              )}
                            >
                              <ThumbsDown className="h-3 w-3" />
                            </button>
                            {msg.latency_ms ? (
                              <span className="ml-auto font-mono text-[10px]">
                                {msg.model || ""} • {msg.latency_ms}ms • {msg.input_tokens + msg.output_tokens} tok
                              </span>
                            ) : null}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ))}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {/* Composer */}
        <div className="border-t bg-background p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            className="mx-auto flex max-w-3xl items-end gap-2"
          >
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage(input);
                }
              }}
              placeholder="Ask a question about your documents… (Enter to send, Shift+Enter for newline)"
              className="min-h-[44px] max-h-36 resize-none"
              rows={1}
            />
            {streaming ? (
              <Button type="button" variant="destructive" size="icon" className="h-11 w-11 shrink-0" onClick={() => abortRef.current?.abort()} aria-label="Stop generating">
                <Square className="h-4 w-4" />
              </Button>
            ) : (
              <Button type="submit" size="icon" className="h-11 w-11 shrink-0" disabled={!input.trim()} aria-label="Send message">
                <Send className="h-4 w-4" />
              </Button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
