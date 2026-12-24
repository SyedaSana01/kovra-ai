# Kovra AI

**Your Organization's Intelligence, Unified.**

Kovra AI is a production-oriented Enterprise AI Knowledge Assistant built with Next.js, FastAPI, PostgreSQL (`pgvector`), Supabase Auth & Storage, Redis/Celery, and a custom hybrid Retrieval-Augmented Generation (RAG) engine.

---

## Key Capabilities

- **Public SaaS Landing Page**: 11-section enterprise landing page with an interactive RAG citation preview, architecture diagram, pricing, FAQ, and light/dark themes.
- **Multi-Tenant Auth & RBAC**: Supabase Auth (`RS256`/`HS256` JWT) with automatic profile sync, plus local JWT/bcrypt mode for self-hosting. Workspace creation, switching, invites, and four roles (`owner`, `admin`, `editor`, `viewer`) enforced in both FastAPI middleware and PostgreSQL Row Level Security (RLS).
- **Async Document Ingestion Pipeline**: Drag-and-drop multi-file upload (`PDF`, `DOCX`, `TXT`, `CSV`, `Markdown`), MIME/size validation, background Celery/Redis processing (`UPLOADED → PROCESSING → COMPLETED / FAILED`), page-aware extraction, configurable recursive chunking, SHA-256 hash caching to prevent redundant embedding calls, and collections management.
- **Hybrid RAG Engine**: Combines `pgvector` cosine similarity (HNSW index) and PostgreSQL `tsvector` full-text search (GIN index) via Reciprocal Rank Fusion (`k=60`), near-duplicate suppression, lexical+title reranking, token-budgeted context assembly, XML `<context>` prompt-injection isolation, SSE token streaming, and grounded `[1]` source citations.
- **Search Explorer**: Dedicated interface to compare semantic, keyword, and hybrid scores with highlighted matching passages and metadata filters.
- **Real Analytics Dashboard**: Live SQL aggregations and Recharts visualizations covering documents, chunks, conversations, questions, token consumption, estimated expenditure, latency, ingestion success rate, and feedback positivity.
- **AI Evaluation & Observability**: Ground-truth question datasets, configurable evaluation runs measuring retrieval precision, recall@K, context relevance, answer relevance, faithfulness, latency, and cost, plus optional Langfuse tracing.

---

## Repository Layout

```text
kovra-ai/
├── frontend/                   # Next.js 15 App Router, TypeScript, Tailwind CSS, Recharts
├── backend/                    # FastAPI modular API, RAG engine, Celery workers, pytest
├── supabase/migrations/        # PostgreSQL + pgvector + FTS + RLS SQL schema
├── sample_data/                # Sample enterprise handbook docs & eval dataset JSON
├── docs/                       # ARCHITECTURE.md, API.md, DEPLOYMENT.md
├── docker-compose.yml          # pgvector Postgres + Redis + Backend + Worker + Frontend
├── render.yaml                 # Render blueprint for backend, Celery worker, and Redis
├── .env.example                # Complete environment configuration template
└── README.md
```

---

## Quick Start (Local Development with Docker Compose)

1. **Copy environment template**:
   ```bash
   cp .env.example .env
   ```
   Set `OPENAI_API_KEY` (or `OPENAI_BASE_URL` for an OpenAI-compatible server such as Ollama, vLLM, Groq, or OpenRouter) to enable embeddings and LLM generation. Keyword full-text search works without an API key.

2. **Start all services**:
   ```bash
   docker compose up --build
   ```
   - Frontend: `http://localhost:3000`
   - Backend API: `http://localhost:8000`
   - Swagger Docs: `http://localhost:8000/api/docs`
   - Health Check: `http://localhost:8000/api/health`

3. **(Optional) Seed sample enterprise knowledge base & evaluation dataset**:
   ```bash
   docker compose exec backend python -m app.seed --email demo@kovra.ai --password ChangeMe123!
   ```

---

## Running Tests

### Backend (`pytest`)
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
pytest -v
```

### Frontend (`vitest` + TypeScript + Next.js build)
```bash
cd frontend
npm install
npm run typecheck
npm test
npm run build
```

---

## Documentation

- [System Architecture](docs/ARCHITECTURE.md)
- [REST & SSE API Reference](docs/API.md)
- [Production Deployment Guide](docs/DEPLOYMENT.md)

## Security Notes

- Never commit `.env` files or API keys to Git.
- All LLM and embedding calls run exclusively on the FastAPI backend.
- Structured JSON logs automatically redact tokens, credentials, and raw document contents.
- Uploaded documents are treated strictly as untrusted reference data inside escaped XML `<context>` delimiters.
