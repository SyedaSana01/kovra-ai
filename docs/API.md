# Kovra AI — API Reference

Base URL: `http://localhost:8000/api`  
Interactive OpenAPI Docs: `http://localhost:8000/api/docs`

All protected endpoints accept:
- `Authorization: Bearer <access_token>`
- `X-Workspace-Id: <workspace_uuid>` (defaults to user's primary workspace if omitted)

## Health
- `GET /health` — Live database, Redis, auth mode, storage backend, and AI provider readiness.

## Authentication
- `POST /auth/register` — Register user, hash password (bcrypt), provision default Owner workspace, return JWT.
- `POST /auth/login` — Authenticate and return JWT + default workspace ID.
- `POST /auth/logout` — Confirm logout (client clears session/token).
- `POST /auth/forgot-password` — Create expiring password reset token.
- `POST /auth/reset-password` — Consume reset token and update password hash.
- `GET /auth/me` — Fetch current user profile.
- `PATCH /auth/me` — Update current user profile (`full_name`, `job_title`, `avatar_url`).

## Workspaces & RBAC
- `GET /workspaces` — List workspaces user belongs to with role & counts.
- `POST /workspaces` — Create workspace (caller becomes `owner`).
- `PATCH /workspaces/{workspace_id}` — Update workspace name & RAG defaults (`owner`/`admin`).
- `GET /workspaces/{workspace_id}/members` — List members and roles.
- `POST /workspaces/{workspace_id}/invites` — Invite member (`owner`/`admin`); auto-attaches if account exists.
- `GET /workspaces/{workspace_id}/invites` — List workspace invites (`owner`/`admin`).
- `PATCH /workspaces/{workspace_id}/members/{member_id}` — Update member role (`owner`/`admin`).
- `DELETE /workspaces/{workspace_id}/members/{member_id}` — Remove non-owner member (`owner`/`admin`).

## Documents & Collections
- `POST /documents/upload` — Multipart multi-file upload (`files[]`, optional `collection_id`, `chunk_size`, `chunk_overlap`). Queues async ingestion.
- `GET /documents` — List/filter workspace documents (`q`, `status`, `file_type`, `collection_id`, `limit`, `offset`).
- `GET /documents/{document_id}` — Fetch document metadata, status, and text preview.
- `GET /documents/{document_id}/chunks` — Inspect indexed chunks & embedding status.
- `POST /documents/{document_id}/reprocess` — Re-run chunking & embedding (`force_reembed`, `chunk_size`, `chunk_overlap`).
- `DELETE /documents/{document_id}` — Delete document, chunks, and stored binary.
- `GET /collections` / `POST /collections` / `PATCH /collections/{id}` / `DELETE /collections/{id}`
- `POST /collections/{id}/documents` — Assign documents to a collection.
- `DELETE /collections/{id}/documents/{document_id}` — Unassign document.

## Search Explorer
- `POST /search` — Execute `hybrid`, `semantic`, or `keyword` retrieval with metadata filters and score breakdown.

## Chat & Conversations (SSE)
- `POST /chat` — Execute RAG chat. When `stream=true`, streams Server-Sent Events:
  - `event: meta` — `{ conversation_id, retrieval_mode, retrieval_latency_ms, warning }`
  - `event: citations` — `{ citations: [...] }`
  - `event: token` — `{ text }`
  - `event: error` — `{ message, code }`
  - `event: done` — `{ conversation_id, message_id, model, input_tokens, output_tokens, latency_ms, insufficient_evidence }`
- `GET /conversations` / `POST /conversations` / `GET /conversations/{id}` / `PATCH /conversations/{id}` / `DELETE /conversations/{id}`

## Feedback & Analytics
- `POST /feedback` — Upsert thumbs-up (`1`) or thumbs-down (`-1`) feedback with optional comment.
- `GET /analytics/overview?days=14` — Aggregated KPIs, daily usage time series, and model breakdown.

## Evaluations
- `GET /evaluations/datasets` / `POST /evaluations/datasets`
- `GET /evaluations/datasets/{id}/items` / `POST /evaluations/datasets/{id}/items`
- `GET /evaluations/runs` / `GET /evaluations/runs/{id}` / `POST /evaluations/runs`
