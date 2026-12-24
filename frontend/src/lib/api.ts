import type { Citation, RetrievalMode } from "./types";

export const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");

export const TOKEN_KEY = "kovra_access_token";
export const WORKSPACE_KEY = "kovra_workspace_id";

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code = "API_ERROR") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function getStoredWorkspaceId(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(WORKSPACE_KEY);
}

function buildHeaders(extra?: HeadersInit, skipJsonContentType = false): Headers {
  const headers = new Headers(extra);
  const token = getStoredToken();
  const wsId = getStoredWorkspaceId();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (wsId && !headers.has("X-Workspace-Id")) {
    headers.set("X-Workspace-Id", wsId);
  }
  if (!skipJsonContentType && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return headers;
}

async function parseErrorMessage(resp: Response): Promise<{ message: string; code: string }> {
  try {
    const data = await resp.json();
    const err = data?.detail?.error || data?.error;
    if (err?.message) return { message: err.message, code: err.code || "API_ERROR" };
    if (typeof data?.detail === "string") return { message: data.detail, code: "API_ERROR" };
  } catch {
    // ignore JSON parse errors
  }
  return { message: resp.statusText || `Request failed (${resp.status})`, code: "HTTP_ERROR" };
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { skipJsonContentType?: boolean } = {}
): Promise<T> {
  const { skipJsonContentType, headers, ...rest } = options;
  const resp = await fetch(`${API_BASE_URL}/api${path}`, {
    ...rest,
    headers: buildHeaders(headers, skipJsonContentType || rest.body instanceof FormData),
  });

  if (!resp.ok) {
    const { message, code } = await parseErrorMessage(resp);
    throw new ApiError(message, resp.status, code);
  }
  if (resp.status === 204) {
    return undefined as T;
  }
  return resp.json() as Promise<T>;
}

export interface StreamChatHandlers {
  onMeta?: (meta: { conversation_id: string; retrieval_mode: string; retrieval_latency_ms: number; warning?: string | null }) => void;
  onCitations?: (citations: Citation[]) => void;
  onToken?: (text: string) => void;
  onError?: (err: { message: string; code?: string }) => void;
  onDone?: (done: {
    conversation_id: string;
    message_id?: string;
    model?: string;
    input_tokens?: number;
    output_tokens?: number;
    latency_ms?: number;
    insufficient_evidence?: boolean;
  }) => void;
}

export async function streamChat(
  body: {
    message: string;
    conversation_id?: string | null;
    collection_id?: string | null;
    retrieval_mode?: RetrievalMode;
    top_k?: number;
    regenerate?: boolean;
  },
  handlers: StreamChatHandlers,
  signal?: AbortSignal
): Promise<void> {
  const resp = await fetch(`${API_BASE_URL}/api/chat`, {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  });

  if (!resp.ok) {
    const { message, code } = await parseErrorMessage(resp);
    throw new ApiError(message, resp.status, code);
  }
  if (!resp.body) {
    throw new ApiError("Streaming response body missing", 500, "STREAM_ERROR");
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() || "";

    for (const block of blocks) {
      let eventName = "message";
      let dataStr = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataStr += line.slice(5).trim();
        }
      }
      if (!dataStr) continue;
      try {
        const parsed = JSON.parse(dataStr);
        if (eventName === "meta") handlers.onMeta?.(parsed);
        else if (eventName === "citations") handlers.onCitations?.(parsed.citations || []);
        else if (eventName === "token") handlers.onToken?.(parsed.text || "");
        else if (eventName === "error") handlers.onError?.(parsed);
        else if (eventName === "done") handlers.onDone?.(parsed);
      } catch {
        // Ignore malformed frame
      }
    }
  }
}

export async function downloadDocument(documentId: string, filename: string): Promise<void> {
  const resp = await fetch(`${API_BASE_URL}/api/documents/${documentId}/download`, {
    method: "GET",
    headers: buildHeaders(undefined, true),
  });
  if (!resp.ok) {
    const { message, code } = await parseErrorMessage(resp);
    throw new ApiError(message, resp.status, code);
  }
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
