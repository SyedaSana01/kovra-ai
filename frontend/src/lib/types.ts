export type RoleType = "owner" | "admin" | "editor" | "viewer";
export type RetrievalMode = "hybrid" | "semantic" | "keyword";
export type DocumentStatus = "UPLOADED" | "PROCESSING" | "COMPLETED" | "FAILED";

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  avatar_url?: string | null;
  job_title?: string | null;
  auth_provider: string;
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: Profile;
  default_workspace_id?: string | null;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  description: string;
  default_llm_model?: string | null;
  default_embedding_model?: string | null;
  default_chunk_size: number;
  default_chunk_overlap: number;
  default_top_k: number;
  default_retrieval_mode?: RetrievalMode;
  default_temperature?: number;
  role?: RoleType | null;
  member_count: number;
  document_count: number;
  created_at: string;
}

export interface WorkspaceMember {
  id: string;
  user_id: string;
  email: string;
  full_name: string;
  job_title?: string | null;
  role: RoleType;
  created_at: string;
}

export interface WorkspaceInvite {
  id: string;
  workspace_id: string;
  email: string;
  role: RoleType;
  token: string;
  expires_at: string;
  accepted_at?: string | null;
  created_at: string;
}

export interface DocumentCollection {
  id: string;
  workspace_id: string;
  name: string;
  description: string;
  color: string;
  document_count: number;
  created_at: string;
}

export interface DocumentRecord {
  id: string;
  workspace_id: string;
  uploaded_by?: string | null;
  title: string;
  original_filename: string;
  file_type: string;
  mime_type: string;
  file_size_bytes: number;
  status: DocumentStatus;
  error_message?: string | null;
  page_count?: number | null;
  chunk_count: number;
  token_count: number;
  chunk_size: number;
  chunk_overlap: number;
  embedding_model?: string | null;
  extracted_text_preview?: string | null;
  collection_ids: string[];
  metadata: Record<string, unknown>;
  retry_count: number;
  processed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DocumentChunk {
  id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  page_number?: number | null;
  section_title?: string | null;
  token_count: number;
  embedding_model?: string | null;
  has_embedding: boolean;
  metadata: Record<string, unknown>;
}

export interface Citation {
  id?: string | null;
  citation_index: number;
  document_id?: string | null;
  chunk_id?: string | null;
  document_title: string;
  page_number?: number | null;
  excerpt: string;
  score?: number | null;
  vector_score?: number | null;
  keyword_score?: number | null;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  model?: string | null;
  input_tokens: number;
  output_tokens: number;
  latency_ms?: number | null;
  retrieval_mode?: string | null;
  insufficient_evidence: boolean;
  citations: Citation[];
  user_feedback?: number | null;
  created_at: string;
}

export interface Conversation {
  id: string;
  workspace_id: string;
  user_id: string;
  collection_id?: string | null;
  title: string;
  message_count: number;
  created_at: string;
  updated_at: string;
}

export interface ConversationDetail extends Conversation {
  messages: ChatMessage[];
}

export interface SearchHit {
  chunk_id: string;
  document_id: string;
  document_title: string;
  original_filename: string;
  file_type: string;
  chunk_index: number;
  page_number?: number | null;
  section_title?: string | null;
  content: string;
  highlighted_excerpt: string;
  vector_score: number;
  keyword_score: number;
  score: number;
  created_at?: string | null;
  metadata: Record<string, unknown>;
}

export interface SearchResponse {
  query: string;
  mode: RetrievalMode;
  total_hits: number;
  latency_ms: number;
  embedding_used: boolean;
  hits: SearchHit[];
  warning?: string | null;
}

export interface DailyMetricPoint {
  date: string;
  questions: number;
  tokens: number;
  uploads: number;
  cost_usd: number;
  avg_latency_ms: number;
}

export interface ModelUsagePoint {
  model: string;
  requests: number;
  tokens: number;
  cost_usd: number;
}

export interface AnalyticsOverview {
  total_documents: number;
  completed_documents: number;
  failed_documents: number;
  processing_documents: number;
  total_conversations: number;
  total_questions: number;
  total_chunks: number;
  total_embeddings: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  avg_latency_ms: number;
  processing_success_rate: number;
  positive_feedback_rate?: number | null;
  active_users: number;
  daily_usage: DailyMetricPoint[];
  model_usage: ModelUsagePoint[];
}

export interface EvalDataset {
  id: string;
  workspace_id: string;
  name: string;
  description: string;
  item_count: number;
  created_at: string;
}

export interface EvalItem {
  id: string;
  dataset_id: string;
  question: string;
  expected_answer?: string | null;
  expected_document_titles: string[];
  created_at: string;
}

export interface EvalResult {
  id: string;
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
  retrieval_precision?: number | null;
  retrieval_recall?: number | null;
  mrr?: number | null;
  context_relevance?: number | null;
  answer_relevance?: number | null;
  faithfulness?: number | null;
  latency_ms?: number | null;
  input_tokens: number;
  output_tokens: number;
  estimated_cost_usd: number | string;
  error_message?: string | null;
}

export interface EvalRun {
  id: string;
  workspace_id: string;
  dataset_id?: string | null;
  collection_id?: string | null;
  name: string;
  status: "PENDING" | "RUNNING" | "COMPLETED" | "FAILED";
  retrieval_mode: string;
  top_k: number;
  llm_model?: string | null;
  embedding_model?: string | null;
  avg_precision?: number | null;
  avg_recall?: number | null;
  avg_mrr?: number | null;
  avg_context_relevance?: number | null;
  avg_answer_relevance?: number | null;
  avg_faithfulness?: number | null;
  avg_latency_ms?: number | null;
  total_tokens: number;
  estimated_cost_usd: number | string;
  error_message?: string | null;
  completed_at?: string | null;
  created_at: string;
  results: EvalResult[];
}

export interface HealthStatus {
  status: string;
  service: string;
  environment: string;
  auth_mode: string;
  storage_backend: string;
  task_execution_mode: string;
  database: { connected: boolean; detail: string };
  redis: { connected: boolean };
  ai_providers: {
    llm_provider: string;
    llm_model: string;
    llm_configured: boolean;
    embedding_provider: string;
    embedding_model: string;
    embedding_configured: boolean;
  };
  langfuse_enabled: boolean;
}
