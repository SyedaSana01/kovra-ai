# Kovra AI — System Architecture

## High-Level Overview

```mermaid
flowchart LR
  User["Browser (Next.js 15)"] --> API["FastAPI Backend"]
  User --> SBAuth["Supabase Auth (Optional)"]
  API --> PG["PostgreSQL 16 + pgvector + FTS (RLS)"]
  API --> Storage["Supabase Storage / Local Disk"]
  API --> Redis["Redis Broker"]
  Redis --> Worker["Celery Worker (Ingestion / Evals)"]
  Worker --> PG
  Worker --> Storage
  Worker --> LLM["OpenAI-Compatible LLM & Embeddings"]
  API --> LLM
  API -.-> LF["Langfuse Observability (Optional)"]
```

## Multi-Tenant Isolation & Security

1. **Authentication**:
   - `AUTH_MODE=auto`: Uses Supabase Auth (`RS256`/`ES256` JWKS or `HS256` JWT secret) when `SUPABASE_URL` is configured; otherwise uses local bcrypt + HS256 JWT authentication.
2. **Authorization & RBAC**:
   - Every workspace-scoped API request resolves `X-Workspace-Id`, validates membership in `workspace_members`, and enforces role permissions (`owner`, `admin`, `editor`, `viewer`).
3. **PostgreSQL Row Level Security (RLS)**:
   - Every request calls `set_config('app.current_user_id', '<uuid>', true)`.
   - All tenant tables enforce RLS policies verifying membership/role via `is_workspace_member(workspace_id)` and `has_workspace_role(...)`.

## Document Ingestion Pipeline

1. HTTP upload validates file extension (`pdf`, `docx`, `txt`, `csv`, `md`), MIME type, non-empty size, and `MAX_UPLOAD_SIZE_MB`.
2. Raw file binary is stored in Supabase Storage or path-safe local storage under `{workspace_id}/{document_id}/{sanitized_name}`.
3. Document record is saved as `UPLOADED`, and a Celery task (`process_document_task`) is dispatched to `kovra_ingestion` (falling back to FastAPI `BackgroundTasks` when `TASK_EXECUTION_MODE=background`).
4. Worker transitions status to `PROCESSING`, extracts page-aware text, cleans control characters, splits into configurable overlapping chunks, and computes deterministic SHA-256 content hashes.
5. Existing embeddings matching `(workspace_id, embedding_model, content_hash)` are reused without re-calling the embedding API.
6. New chunks are embedded in batches, inserted atomically into `document_chunks`, usage tokens/costs are recorded in `usage_logs`, and status transitions to `COMPLETED` (or `FAILED` with an actionable error message).

## Hybrid RAG Engine

1. **Retrieval**:
   - **Vector search**: `pgvector` cosine distance (`<=>`) accelerated by an HNSW index (`m=16, ef_construction=64`).
   - **Keyword search**: PostgreSQL `tsvector` generated column with `GIN` index queried via `websearch_to_tsquery('english', query)` and ranked with `ts_rank_cd`.
   - **Fusion**: `public.hybrid_search_chunks(...)` combines vector and keyword rankings with Reciprocal Rank Fusion (`1 / (60 + rank)`).
2. **Post-Processing**:
   - Jaccard near-duplicate suppression removes redundant passages.
   - Lightweight lexical + document-title + exact-phrase reranker boosts high-precision chunks.
3. **Context Construction & Prompt-Injection Defense**:
   - Passages are truncated strictly to `DEFAULT_CONTEXT_TOKEN_BUDGET`.
   - Any literal `<context>` or `</context>` tags inside uploaded files are neutralized before wrapping inside XML `<context>...</context>`.
   - System instructions enforce inline `[n]` citations referencing only provided sources and forbid fabricated facts.
4. **Streaming & Persistence**:
   - `/api/chat` streams `meta`, `citations`, `token`, `error`, and `done` Server-Sent Events (SSE).
   - Completed answers, citations, latency, token counts, and estimated API cost are persisted to PostgreSQL.
