-- =============================================================================
-- Kovra AI — Phase 2 Migration Enhancements
-- Adds workspace AI defaults (retrieval_mode, temperature) and MRR eval metrics
-- =============================================================================

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS default_retrieval_mode TEXT NOT NULL DEFAULT 'hybrid'
    CHECK (default_retrieval_mode IN ('hybrid', 'semantic', 'keyword')),
  ADD COLUMN IF NOT EXISTS default_temperature DOUBLE PRECISION NOT NULL DEFAULT 0.1
    CHECK (default_temperature BETWEEN 0.0 AND 2.0);

ALTER TABLE public.evaluation_runs
  ADD COLUMN IF NOT EXISTS avg_mrr DOUBLE PRECISION;

ALTER TABLE public.evaluation_results
  ADD COLUMN IF NOT EXISTS mrr DOUBLE PRECISION;

-- Add delete policy on messages for authorized clear-chat-history action
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE policyname = 'messages_delete' AND tablename = 'messages'
  ) THEN
    CREATE POLICY messages_delete ON public.messages FOR DELETE
      USING (EXISTS (
        SELECT 1 FROM public.conversations c
        WHERE c.id = messages.conversation_id
          AND (c.user_id = public.current_app_user_id() OR public.has_workspace_role(c.workspace_id, ARRAY['owner', 'admin']::workspace_role[]))
      ));
  END IF;
END$$;
