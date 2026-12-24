import type { RoleType, RetrievalMode, DocumentStatus } from "../types";

export interface DBProfile {
  id: string;
  email: string;
  full_name: string;
  avatar_url?: string | null;
  job_title?: string | null;
  password_hash: string;
  auth_provider: "local" | "supabase";
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface DBResetToken {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  used_at?: string | null;
  created_at: string;
}

export interface DBWorkspace {
  id: string;
  name: string;
  slug: string;
  description: string;
  default_llm_model?: string | null;
  default_embedding_model?: string | null;
  default_chunk_size: number;
  default_chunk_overlap: number;
  default_top_k: number;
  default_retrieval_mode: RetrievalMode;
  default_temperature: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface DBWorkspaceMember {
  id: string;
  workspace_id: string;
  user_id: string;
  role: RoleType;
  created_at: string;
}

export interface DBWorkspaceInvite {
  id: string;
  workspace_id: string;
  email: string;
  role: RoleType;
  token: string;
  invited_by: string;
  accepted_at?: string | null;
  expires_at: string;
  created_at: string;
}

export interface DBCollection {
  id: string;
  workspace_id: string;
  name: string;
  description: string;
  color: string;
  created_by: string;
  created_at: string;
}

export interface DBDocument {
  id: string;
  workspace_id: string;
  uploaded_by: string;
  title: string;
  original_filename: string;
  file_type: string;
  mime_type: string;
  file_size_bytes: number;
  content_hash: string;
  storage_path: string;
  status: DocumentStatus;
  error_message?: string | null;
  page_count: number;
  chunk_count: number;
  token_count: number;
  chunk_size: number;
  chunk_overlap: number;
  embedding_model: string;
  extracted_text_preview: string;
  collection_ids: string[];
  metadata: Record<string, unknown>;
  retry_count: number;
  processed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DBChunk {
  id: string;
  workspace_id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  content_hash: string;
  page_number: number | null;
  section_title: string | null;
  token_count: number;
  embedding_model: string;
  embedding: number[];
  metadata: Record<string, unknown>;
}

export interface DBConversation {
  id: string;
  workspace_id: string;
  user_id: string;
  collection_id?: string | null;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface DBCitation {
  id: string;
  citation_index: number;
  document_id: string;
  chunk_id: string;
  document_title: string;
  page_number: number | null;
  excerpt: string;
  score: number;
  vector_score: number;
  keyword_score: number;
}

export interface DBMessage {
  id: string;
  workspace_id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  model?: string | null;
  input_tokens: number;
  output_tokens: number;
  latency_ms?: number | null;
  retrieval_mode?: string | null;
  insufficient_evidence: boolean;
  citations: DBCitation[];
  created_at: string;
}

export interface DBFeedback {
  id: string;
  workspace_id: string;
  message_id: string;
  user_id: string;
  rating: 1 | -1;
  comment?: string | null;
  created_at: string;
}

export interface DBUsageLog {
  id: string;
  workspace_id: string;
  user_id?: string | null;
  event_type: "chat" | "embedding" | "search" | "upload" | "evaluation";
  model?: string | null;
  provider?: string | null;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  latency_ms: number;
  status: string;
  created_at: string;
}

export interface DBEvalDataset {
  id: string;
  workspace_id: string;
  name: string;
  description: string;
  created_by: string;
  created_at: string;
}

export interface DBEvalItem {
  id: string;
  workspace_id: string;
  dataset_id: string;
  question: string;
  expected_answer?: string | null;
  expected_document_titles: string[];
  created_at: string;
}

export interface DBEvalResult {
  id: string;
  workspace_id: string;
  run_id: string;
  question: string;
  expected_answer?: string | null;
  generated_answer: string;
  retrieved_sources: Array<{
    document_id: string;
    document_title: string;
    page_number?: number | null;
    score: number;
  }>;
  retrieval_precision: number | null;
  retrieval_recall: number | null;
  mrr: number | null;
  context_relevance: number | null;
  answer_relevance: number | null;
  faithfulness: number | null;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  estimated_cost_usd: number;
  error_message?: string | null;
}

export interface DBEvalRun {
  id: string;
  workspace_id: string;
  dataset_id?: string | null;
  collection_id?: string | null;
  name: string;
  status: "PENDING" | "RUNNING" | "COMPLETED" | "FAILED";
  retrieval_mode: RetrievalMode;
  top_k: number;
  llm_model: string;
  embedding_model: string;
  avg_precision: number | null;
  avg_recall: number | null;
  avg_mrr: number | null;
  avg_context_relevance: number | null;
  avg_answer_relevance: number | null;
  avg_faithfulness: number | null;
  avg_latency_ms: number | null;
  total_tokens: number;
  estimated_cost_usd: number;
  error_message?: string | null;
  completed_at?: string | null;
  created_at: string;
}

export interface KovraDatabase {
  profiles: DBProfile[];
  reset_tokens: DBResetToken[];
  workspaces: DBWorkspace[];
  members: DBWorkspaceMember[];
  invites: DBWorkspaceInvite[];
  collections: DBCollection[];
  documents: DBDocument[];
  chunks: DBChunk[];
  conversations: DBConversation[];
  messages: DBMessage[];
  feedback: DBFeedback[];
  usage_logs: DBUsageLog[];
  eval_datasets: DBEvalDataset[];
  eval_items: DBEvalItem[];
  eval_runs: DBEvalRun[];
  eval_results: DBEvalResult[];
}
