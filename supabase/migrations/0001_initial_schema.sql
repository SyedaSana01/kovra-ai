-- =============================================================================
-- Kovra AI — Initial PostgreSQL + pgvector + Full-Text Search + RLS Schema
-- Compatible with Supabase PostgreSQL and self-hosted PostgreSQL 16 + pgvector
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- Helper schema check: support both Supabase auth.uid() and self-hosted app.current_user_id
CREATE OR REPLACE FUNCTION public.current_app_user_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_sub TEXT;
BEGIN
  -- First try explicit session variable set by FastAPI backend per request
  v_sub := NULLIF(current_setting('app.current_user_id', true), '');
  IF v_sub IS NOT NULL THEN
    RETURN v_sub::uuid;
  END IF;

  -- Fallback to Supabase JWT claim if present
  v_sub := NULLIF(current_setting('request.jwt.claim.sub', true), '');
  IF v_sub IS NOT NULL THEN
    RETURN v_sub::uuid;
  END IF;

  RETURN NULL;
EXCEPTION
  WHEN OTHERS THEN
    RETURN NULL;
END;
$$;

-- Trigger helper to keep updated_at fresh
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- =============================================================================
-- 1. USERS / PROFILES
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  job_title TEXT,
  password_hash TEXT, -- NULL when managed externally by Supabase Auth
  auth_provider TEXT NOT NULL DEFAULT 'local', -- 'local' | 'supabase'
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles(email);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Password reset tokens (for local auth mode)
CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_user ON public.password_reset_tokens(user_id);

-- =============================================================================
-- 2. WORKSPACES & RBAC MEMBERSHIP
-- =============================================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'workspace_role') THEN
    CREATE TYPE workspace_role AS ENUM ('owner', 'admin', 'editor', 'viewer');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'document_status') THEN
    CREATE TYPE document_status AS ENUM ('UPLOADED', 'PROCESSING', 'COMPLETED', 'FAILED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'message_role') THEN
    CREATE TYPE message_role AS ENUM ('user', 'assistant', 'system');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'evaluation_status') THEN
    CREATE TYPE evaluation_status AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED');
  END IF;
END$$;

CREATE TABLE IF NOT EXISTS public.workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  default_llm_model TEXT,
  default_embedding_model TEXT,
  default_chunk_size INT NOT NULL DEFAULT 800 CHECK (default_chunk_size BETWEEN 200 AND 4000),
  default_chunk_overlap INT NOT NULL DEFAULT 120 CHECK (default_chunk_overlap BETWEEN 0 AND 1000),
  default_top_k INT NOT NULL DEFAULT 6 CHECK (default_top_k BETWEEN 1 AND 30),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_workspaces_updated_at
  BEFORE UPDATE ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.workspace_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role workspace_role NOT NULL DEFAULT 'viewer',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON public.workspace_members(user_id);
CREATE INDEX IF NOT EXISTS idx_workspace_members_workspace ON public.workspace_members(workspace_id);

CREATE TRIGGER trg_workspace_members_updated_at
  BEFORE UPDATE ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.workspace_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role workspace_role NOT NULL DEFAULT 'viewer',
  token TEXT NOT NULL UNIQUE,
  invited_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  accepted_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workspace_invites_ws ON public.workspace_invites(workspace_id);
CREATE INDEX IF NOT EXISTS idx_workspace_invites_email ON public.workspace_invites(email);

-- RLS Helper Functions
CREATE OR REPLACE FUNCTION public.is_workspace_member(ws_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.workspace_members
    WHERE workspace_id = ws_id AND user_id = public.current_app_user_id()
  );
$$;

CREATE OR REPLACE FUNCTION public.has_workspace_role(ws_id UUID, allowed_roles workspace_role[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.workspace_members
    WHERE workspace_id = ws_id
      AND user_id = public.current_app_user_id()
      AND role = ANY(allowed_roles)
  );
$$;

-- =============================================================================
-- 3. DOCUMENT COLLECTIONS & DOCUMENTS
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.document_collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#3b82f6',
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, name)
);

CREATE INDEX IF NOT EXISTS idx_doc_collections_ws ON public.document_collections(workspace_id);

CREATE TRIGGER trg_document_collections_updated_at
  BEFORE UPDATE ON public.document_collections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  file_type TEXT NOT NULL, -- 'pdf' | 'docx' | 'txt' | 'csv' | 'md'
  mime_type TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes >= 0),
  content_hash TEXT,
  storage_path TEXT NOT NULL,
  storage_backend TEXT NOT NULL DEFAULT 'local',
  status document_status NOT NULL DEFAULT 'UPLOADED',
  error_message TEXT,
  page_count INT,
  chunk_count INT NOT NULL DEFAULT 0,
  token_count INT NOT NULL DEFAULT 0,
  chunk_size INT NOT NULL DEFAULT 800,
  chunk_overlap INT NOT NULL DEFAULT 120,
  embedding_model TEXT,
  extracted_text_preview TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  retry_count INT NOT NULL DEFAULT 0,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_documents_ws_status ON public.documents(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_documents_ws_created ON public.documents(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_content_hash ON public.documents(workspace_id, content_hash);

CREATE TRIGGER trg_documents_updated_at
  BEFORE UPDATE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.collection_documents (
  collection_id UUID NOT NULL REFERENCES public.document_collections(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  added_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (collection_id, document_id)
);

CREATE INDEX IF NOT EXISTS idx_collection_documents_doc ON public.collection_documents(document_id);

-- =============================================================================
-- 4. DOCUMENT CHUNKS (pgvector + PostgreSQL Full-Text Search)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.document_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  chunk_index INT NOT NULL,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  page_number INT,
  section_title TEXT,
  token_count INT NOT NULL DEFAULT 0,
  embedding_model TEXT,
  embedding vector(1536),
  search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(section_title, '') || ' ' || content)) STORED,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (document_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_chunks_ws_doc ON public.document_chunks(workspace_id, document_id);
CREATE INDEX IF NOT EXISTS idx_chunks_content_hash ON public.document_chunks(workspace_id, content_hash);
CREATE INDEX IF NOT EXISTS idx_chunks_search_vector ON public.document_chunks USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_chunks_embedding_hnsw ON public.document_chunks USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- =============================================================================
-- 5. CONVERSATIONS, MESSAGES, CITATIONS & FEEDBACK
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  collection_id UUID REFERENCES public.document_collections(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT 'New conversation',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_ws_user ON public.conversations(workspace_id, user_id, updated_at DESC);

CREATE TRIGGER trg_conversations_updated_at
  BEFORE UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  role message_role NOT NULL,
  content TEXT NOT NULL,
  model TEXT,
  input_tokens INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  latency_ms INT,
  retrieval_mode TEXT,
  insufficient_evidence BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON public.messages(conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_messages_ws_created ON public.messages(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.message_citations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  message_id UUID NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  document_id UUID REFERENCES public.documents(id) ON DELETE SET NULL,
  chunk_id UUID REFERENCES public.document_chunks(id) ON DELETE SET NULL,
  citation_index INT NOT NULL,
  document_title TEXT NOT NULL,
  page_number INT,
  excerpt TEXT NOT NULL,
  score DOUBLE PRECISION,
  vector_score DOUBLE PRECISION,
  keyword_score DOUBLE PRECISION,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_citations_message ON public.message_citations(message_id, citation_index ASC);

CREATE TABLE IF NOT EXISTS public.user_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  message_id UUID NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  rating SMALLINT NOT NULL CHECK (rating IN (-1, 1)),
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_feedback_ws_created ON public.user_feedback(workspace_id, created_at DESC);

-- =============================================================================
-- 6. USAGE LOGS & ANALYTICS
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.usage_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL, -- 'chat' | 'embedding' | 'search' | 'upload' | 'evaluation'
  model TEXT,
  provider TEXT,
  input_tokens INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  total_tokens INT NOT NULL DEFAULT 0,
  estimated_cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0,
  latency_ms INT,
  status TEXT NOT NULL DEFAULT 'success',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_usage_logs_ws_created ON public.usage_logs(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_logs_ws_event ON public.usage_logs(workspace_id, event_type, created_at DESC);

-- =============================================================================
-- 7. AI EVALUATION DATASETS, RUNS & RESULTS
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.evaluation_datasets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, name)
);

CREATE TABLE IF NOT EXISTS public.evaluation_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  dataset_id UUID NOT NULL REFERENCES public.evaluation_datasets(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  expected_answer TEXT,
  expected_document_titles JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_eval_items_dataset ON public.evaluation_items(dataset_id);

CREATE TABLE IF NOT EXISTS public.evaluation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  dataset_id UUID REFERENCES public.evaluation_datasets(id) ON DELETE SET NULL,
  collection_id UUID REFERENCES public.document_collections(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  status evaluation_status NOT NULL DEFAULT 'PENDING',
  retrieval_mode TEXT NOT NULL DEFAULT 'hybrid',
  top_k INT NOT NULL DEFAULT 6,
  llm_model TEXT,
  embedding_model TEXT,
  avg_precision DOUBLE PRECISION,
  avg_recall DOUBLE PRECISION,
  avg_context_relevance DOUBLE PRECISION,
  avg_answer_relevance DOUBLE PRECISION,
  avg_faithfulness DOUBLE PRECISION,
  avg_latency_ms DOUBLE PRECISION,
  total_tokens INT NOT NULL DEFAULT 0,
  estimated_cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_eval_runs_ws_created ON public.evaluation_runs(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.evaluation_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  run_id UUID NOT NULL REFERENCES public.evaluation_runs(id) ON DELETE CASCADE,
  item_id UUID REFERENCES public.evaluation_items(id) ON DELETE SET NULL,
  question TEXT NOT NULL,
  expected_answer TEXT,
  generated_answer TEXT NOT NULL DEFAULT '',
  retrieved_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  retrieval_precision DOUBLE PRECISION,
  retrieval_recall DOUBLE PRECISION,
  context_relevance DOUBLE PRECISION,
  answer_relevance DOUBLE PRECISION,
  faithfulness DOUBLE PRECISION,
  latency_ms INT,
  input_tokens INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  estimated_cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_eval_results_run ON public.evaluation_results(run_id);

-- =============================================================================
-- 8. ROW LEVEL SECURITY (RLS) POLICIES
-- =============================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_citations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluation_datasets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluation_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluation_results ENABLE ROW LEVEL SECURITY;

-- Profiles: users read/update their own profile, or view co-members
CREATE POLICY profiles_select ON public.profiles FOR SELECT
  USING (
    id = public.current_app_user_id()
    OR EXISTS (
      SELECT 1 FROM public.workspace_members wm1
      JOIN public.workspace_members wm2 ON wm1.workspace_id = wm2.workspace_id
      WHERE wm1.user_id = public.current_app_user_id() AND wm2.user_id = profiles.id
    )
  );
CREATE POLICY profiles_update_self ON public.profiles FOR UPDATE
  USING (id = public.current_app_user_id());

-- Workspaces
CREATE POLICY workspaces_select ON public.workspaces FOR SELECT
  USING (public.is_workspace_member(id));
CREATE POLICY workspaces_insert ON public.workspaces FOR INSERT
  WITH CHECK (created_by = public.current_app_user_id());
CREATE POLICY workspaces_update ON public.workspaces FOR UPDATE
  USING (public.has_workspace_role(id, ARRAY['owner', 'admin']::workspace_role[]));
CREATE POLICY workspaces_delete ON public.workspaces FOR DELETE
  USING (public.has_workspace_role(id, ARRAY['owner']::workspace_role[]));

-- Workspace Members
CREATE POLICY workspace_members_select ON public.workspace_members FOR SELECT
  USING (public.is_workspace_member(workspace_id));
CREATE POLICY workspace_members_manage ON public.workspace_members FOR ALL
  USING (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin']::workspace_role[]))
  WITH CHECK (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin']::workspace_role[]));

-- Workspace Invites
CREATE POLICY workspace_invites_select ON public.workspace_invites FOR SELECT
  USING (public.is_workspace_member(workspace_id));
CREATE POLICY workspace_invites_manage ON public.workspace_invites FOR ALL
  USING (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin']::workspace_role[]))
  WITH CHECK (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin']::workspace_role[]));

-- Collections
CREATE POLICY doc_collections_select ON public.document_collections FOR SELECT
  USING (public.is_workspace_member(workspace_id));
CREATE POLICY doc_collections_write ON public.document_collections FOR ALL
  USING (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]))
  WITH CHECK (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]));

-- Documents
CREATE POLICY documents_select ON public.documents FOR SELECT
  USING (public.is_workspace_member(workspace_id));
CREATE POLICY documents_insert ON public.documents FOR INSERT
  WITH CHECK (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]));
CREATE POLICY documents_update ON public.documents FOR UPDATE
  USING (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]));
CREATE POLICY documents_delete ON public.documents FOR DELETE
  USING (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]));

-- Collection Documents
CREATE POLICY collection_documents_select ON public.collection_documents FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.document_collections dc
    WHERE dc.id = collection_documents.collection_id AND public.is_workspace_member(dc.workspace_id)
  ));
CREATE POLICY collection_documents_write ON public.collection_documents FOR ALL
  USING (EXISTS (
    SELECT 1 FROM public.document_collections dc
    WHERE dc.id = collection_documents.collection_id
      AND public.has_workspace_role(dc.workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[])
  ));

-- Document Chunks
CREATE POLICY document_chunks_select ON public.document_chunks FOR SELECT
  USING (public.is_workspace_member(workspace_id));
CREATE POLICY document_chunks_write ON public.document_chunks FOR ALL
  USING (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]))
  WITH CHECK (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]));

-- Conversations (members see their own conversations; admins/owners can inspect workspace conversations)
CREATE POLICY conversations_select ON public.conversations FOR SELECT
  USING (
    public.is_workspace_member(workspace_id)
    AND (user_id = public.current_app_user_id() OR public.has_workspace_role(workspace_id, ARRAY['owner', 'admin']::workspace_role[]))
  );
CREATE POLICY conversations_insert ON public.conversations FOR INSERT
  WITH CHECK (public.is_workspace_member(workspace_id) AND user_id = public.current_app_user_id());
CREATE POLICY conversations_update ON public.conversations FOR UPDATE
  USING (user_id = public.current_app_user_id() OR public.has_workspace_role(workspace_id, ARRAY['owner', 'admin']::workspace_role[]));
CREATE POLICY conversations_delete ON public.conversations FOR DELETE
  USING (user_id = public.current_app_user_id() OR public.has_workspace_role(workspace_id, ARRAY['owner', 'admin']::workspace_role[]));

-- Messages & Citations
CREATE POLICY messages_select ON public.messages FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id
      AND public.is_workspace_member(c.workspace_id)
      AND (c.user_id = public.current_app_user_id() OR public.has_workspace_role(c.workspace_id, ARRAY['owner', 'admin']::workspace_role[]))
  ));
CREATE POLICY messages_insert ON public.messages FOR INSERT
  WITH CHECK (public.is_workspace_member(workspace_id));

CREATE POLICY citations_select ON public.message_citations FOR SELECT
  USING (public.is_workspace_member(workspace_id));
CREATE POLICY citations_insert ON public.message_citations FOR INSERT
  WITH CHECK (public.is_workspace_member(workspace_id));

-- User Feedback
CREATE POLICY feedback_select ON public.user_feedback FOR SELECT
  USING (public.is_workspace_member(workspace_id));
CREATE POLICY feedback_write ON public.user_feedback FOR ALL
  USING (public.is_workspace_member(workspace_id) AND user_id = public.current_app_user_id())
  WITH CHECK (public.is_workspace_member(workspace_id) AND user_id = public.current_app_user_id());

-- Usage Logs
CREATE POLICY usage_logs_select ON public.usage_logs FOR SELECT
  USING (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor', 'viewer']::workspace_role[]));
CREATE POLICY usage_logs_insert ON public.usage_logs FOR INSERT
  WITH CHECK (public.is_workspace_member(workspace_id));

-- Evaluation Tables
CREATE POLICY eval_datasets_select ON public.evaluation_datasets FOR SELECT
  USING (public.is_workspace_member(workspace_id));
CREATE POLICY eval_datasets_write ON public.evaluation_datasets FOR ALL
  USING (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]))
  WITH CHECK (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]));

CREATE POLICY eval_items_select ON public.evaluation_items FOR SELECT
  USING (public.is_workspace_member(workspace_id));
CREATE POLICY eval_items_write ON public.evaluation_items FOR ALL
  USING (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]))
  WITH CHECK (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]));

CREATE POLICY eval_runs_select ON public.evaluation_runs FOR SELECT
  USING (public.is_workspace_member(workspace_id));
CREATE POLICY eval_runs_write ON public.evaluation_runs FOR ALL
  USING (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]))
  WITH CHECK (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]));

CREATE POLICY eval_results_select ON public.evaluation_results FOR SELECT
  USING (public.is_workspace_member(workspace_id));
CREATE POLICY eval_results_write ON public.evaluation_results FOR ALL
  USING (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]))
  WITH CHECK (public.has_workspace_role(workspace_id, ARRAY['owner', 'admin', 'editor']::workspace_role[]));

-- =============================================================================
-- 9. HYBRID SEARCH SQL FUNCTION (Reciprocal Rank Fusion over pgvector + FTS)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.hybrid_search_chunks(
  p_workspace_id UUID,
  p_query_text TEXT,
  p_query_embedding vector(1536) DEFAULT NULL,
  p_collection_id UUID DEFAULT NULL,
  p_document_ids UUID[] DEFAULT NULL,
  p_top_k INT DEFAULT 6,
  p_rrf_k INT DEFAULT 60
)
RETURNS TABLE (
  chunk_id UUID,
  document_id UUID,
  document_title TEXT,
  original_filename TEXT,
  file_type TEXT,
  chunk_index INT,
  page_number INT,
  section_title TEXT,
  content TEXT,
  metadata JSONB,
  vector_score DOUBLE PRECISION,
  keyword_score DOUBLE PRECISION,
  rrf_score DOUBLE PRECISION
)
LANGUAGE sql
STABLE
AS $$
  WITH base_chunks AS (
    SELECT
      c.id,
      c.document_id,
      d.title AS document_title,
      d.original_filename,
      d.file_type,
      c.chunk_index,
      c.page_number,
      c.section_title,
      c.content,
      c.metadata,
      c.embedding,
      c.search_vector
    FROM public.document_chunks c
    JOIN public.documents d ON d.id = c.document_id
    WHERE c.workspace_id = p_workspace_id
      AND d.status = 'COMPLETED'
      AND (p_document_ids IS NULL OR c.document_id = ANY(p_document_ids))
      AND (
        p_collection_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.collection_documents cd
          WHERE cd.collection_id = p_collection_id AND cd.document_id = c.document_id
        )
      )
  ),
  vec_ranked AS (
    SELECT
      bc.id,
      CASE WHEN p_query_embedding IS NOT NULL AND bc.embedding IS NOT NULL
        THEN (1 - (bc.embedding <=> p_query_embedding))::double precision
        ELSE 0.0
      END AS v_score,
      ROW_NUMBER() OVER (
        ORDER BY (bc.embedding <=> p_query_embedding) ASC
      ) AS v_rank
    FROM base_chunks bc
    WHERE p_query_embedding IS NOT NULL AND bc.embedding IS NOT NULL
    ORDER BY (bc.embedding <=> p_query_embedding) ASC
    LIMIT GREATEST(p_top_k * 5, 30)
  ),
  kw_ranked AS (
    SELECT
      bc.id,
      ts_rank_cd(bc.search_vector, websearch_to_tsquery('english', p_query_text))::double precision AS k_score,
      ROW_NUMBER() OVER (
        ORDER BY ts_rank_cd(bc.search_vector, websearch_to_tsquery('english', p_query_text)) DESC
      ) AS k_rank
    FROM base_chunks bc
    WHERE NULLIF(trim(p_query_text), '') IS NOT NULL
      AND bc.search_vector @@ websearch_to_tsquery('english', p_query_text)
    ORDER BY k_score DESC
    LIMIT GREATEST(p_top_k * 5, 30)
  ),
  fused AS (
    SELECT
      COALESCE(v.id, k.id) AS id,
      COALESCE(v.v_score, 0.0) AS vector_score,
      COALESCE(k.k_score, 0.0) AS keyword_score,
      (COALESCE(1.0 / (p_rrf_k + v.v_rank), 0.0) + COALESCE(1.0 / (p_rrf_k + k.k_rank), 0.0))::double precision AS rrf_score
    FROM vec_ranked v
    FULL OUTER JOIN kw_ranked k ON v.id = k.id
  )
  SELECT
    bc.id AS chunk_id,
    bc.document_id,
    bc.document_title,
    bc.original_filename,
    bc.file_type,
    bc.chunk_index,
    bc.page_number,
    bc.section_title,
    bc.content,
    bc.metadata,
    f.vector_score,
    f.keyword_score,
    f.rrf_score
  FROM fused f
  JOIN base_chunks bc ON bc.id = f.id
  ORDER BY f.rrf_score DESC
  LIMIT p_top_k;
$$;
