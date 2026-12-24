# Kovra AI — Production Deployment Guide

This repository is pre-configured for production deployment across:
- **Database, Auth & Storage**: Supabase (PostgreSQL 16 + `pgvector`)
- **Frontend**: Vercel (Next.js 15)
- **Backend & Celery Workers**: Render (via `render.yaml`) or Railway
- **Queue / Broker**: Managed Redis (Upstash / Render Key Value / Redis Cloud)

> **Important**: External credentials (`SUPABASE_*`, `OPENAI_API_KEY`, Vercel/Render tokens) were not configured in this sandbox environment. Follow the steps below to deploy to your live accounts.

---

## 1. Set Up Supabase (PostgreSQL + pgvector + Storage + Auth)

1. Create a new Supabase project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** and run both migration files in order:
   - [`supabase/migrations/0001_initial_schema.sql`](../supabase/migrations/0001_initial_schema.sql)
   - [`supabase/migrations/0002_phase2_enhancements.sql`](../supabase/migrations/0002_phase2_enhancements.sql)
   This enables `pgvector`, `pg_trgm`, creates all tables, HNSW/GIN indexes, hybrid search SQL function, workspace AI defaults, MRR evaluation columns, and Row Level Security (RLS) policies.
3. Under **Storage**, create a private bucket named `kovra-documents`.
4. Under **Authentication → URL Configuration**, add:
   - Site URL: `https://<your-vercel-domain>`
   - Redirect URLs: `https://<your-vercel-domain>/reset-password`, `http://localhost:3000/reset-password`
5. Record these values (keep service role & JWT secret server-side only):
   - `DATABASE_URL` (`postgresql+asyncpg://...` connection string)
   - `DATABASE_SYNC_URL` (`postgresql+psycopg://...`)
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SUPABASE_JWT_SECRET`

---

## 2. Deploy Backend + Celery Worker + Redis (Render or Railway)

### Option A: Render Blueprint
1. Push this repository to GitHub.
2. In Render, click **New → Blueprint** and select the repository (auto-reads `render.yaml`).
3. Populate the secret environment variables (`DATABASE_URL`, `DATABASE_SYNC_URL`, `SUPABASE_*`, `OPENAI_API_KEY`, `CORS_ORIGINS`, `FRONTEND_URL`).
4. Verify `GET https://<your-backend-url>/api/health` returns `"status": "healthy"` with `database.connected: true`, `redis.connected: true`, `ai_providers.llm_configured: true`, and `ai_providers.embedding_configured: true`.

### Option B: Railway
1. Create a project with **Redis** and two services pointing to `./backend/Dockerfile`:
   - Web service command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
   - Worker service command: `celery -A app.workers.celery_app worker --loglevel=info -Q kovra_default,kovra_ingestion,kovra_evaluation`
2. Set the same environment variables from `.env.example`.

---

## 3. Deploy Frontend (Vercel)

1. Import the GitHub repository in Vercel.
2. Set **Root Directory** to `frontend`.
3. Configure environment variables:
   - `NEXT_PUBLIC_API_URL=https://<your-backend-url>`
   - `NEXT_PUBLIC_SUPABASE_URL=https://<your-project>.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-anon-key>`
4. Deploy and update backend `CORS_ORIGINS` & `FRONTEND_URL` to match your live Vercel domain.

---

## 4. Post-Deployment Verification Checklist

- [ ] Visit `https://<your-vercel-domain>` and confirm landing page loads with light/dark toggle.
- [ ] Sign up and confirm workspace creation with `owner` role.
- [ ] Upload `sample_data/security_handbook.md` and confirm status transitions `UPLOADED → PROCESSING → COMPLETED`.
- [ ] Test **Search Explorer** in `hybrid`, `semantic`, and `keyword` modes.
- [ ] Test **AI Chat** streaming response with inline `[1]` citation cards and expandable excerpts.
- [ ] Submit thumbs-up feedback and verify **Analytics** updates from live PostgreSQL records.
- [ ] Import `sample_data/eval_dataset.json` and run an evaluation job.
