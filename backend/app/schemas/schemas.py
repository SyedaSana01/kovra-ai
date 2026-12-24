from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field

RoleType = Literal["owner", "admin", "editor", "viewer"]
RetrievalMode = Literal["hybrid", "semantic", "keyword"]
DocumentStatus = Literal["UPLOADED", "PROCESSING", "COMPLETED", "FAILED"]


class ORMBase(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)


# --- Auth & Profile ---
class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=1, max_length=120)
    workspace_name: str | None = Field(default=None, max_length=120)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=16, max_length=256)
    new_password: str = Field(min_length=8, max_length=128)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class ProfileUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    job_title: str | None = Field(default=None, max_length=120)
    avatar_url: str | None = Field(default=None, max_length=500)


class ProfileResponse(ORMBase):
    id: UUID
    email: str
    full_name: str
    avatar_url: str | None = None
    job_title: str | None = None
    auth_provider: str
    created_at: datetime


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: ProfileResponse
    default_workspace_id: UUID | None = None


# --- Workspaces ---
class WorkspaceCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    description: str = Field(default="", max_length=500)
    default_chunk_size: int = Field(default=800, ge=200, le=4000)
    default_chunk_overlap: int = Field(default=120, ge=0, le=1000)
    default_top_k: int = Field(default=6, ge=1, le=30)
    default_retrieval_mode: RetrievalMode = "hybrid"
    default_temperature: float = Field(default=0.1, ge=0.0, le=2.0)


class WorkspaceUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=500)
    default_llm_model: str | None = Field(default=None, max_length=120)
    default_embedding_model: str | None = Field(default=None, max_length=120)
    default_chunk_size: int | None = Field(default=None, ge=200, le=4000)
    default_chunk_overlap: int | None = Field(default=None, ge=0, le=1000)
    default_top_k: int | None = Field(default=None, ge=1, le=30)
    default_retrieval_mode: RetrievalMode | None = None
    default_temperature: float | None = Field(default=None, ge=0.0, le=2.0)


class WorkspaceResponse(ORMBase):
    id: UUID
    name: str
    slug: str
    description: str
    default_llm_model: str | None = None
    default_embedding_model: str | None = None
    default_chunk_size: int
    default_chunk_overlap: int
    default_top_k: int
    default_retrieval_mode: RetrievalMode = "hybrid"
    default_temperature: float = 0.1
    role: RoleType | None = None
    member_count: int = 0
    document_count: int = 0
    created_at: datetime


class WorkspaceMemberResponse(BaseModel):
    id: UUID
    user_id: UUID
    email: str
    full_name: str
    job_title: str | None = None
    role: RoleType
    created_at: datetime


class InviteMemberRequest(BaseModel):
    email: EmailStr
    role: RoleType = "viewer"


class UpdateMemberRoleRequest(BaseModel):
    role: RoleType


class WorkspaceInviteResponse(ORMBase):
    id: UUID
    workspace_id: UUID
    email: str
    role: RoleType
    token: str
    expires_at: datetime
    accepted_at: datetime | None = None
    created_at: datetime


# --- Collections ---
class CollectionCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=500)
    color: str = Field(default="#3b82f6", max_length=20)


class CollectionUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=500)
    color: str | None = Field(default=None, max_length=20)


class CollectionResponse(ORMBase):
    id: UUID
    workspace_id: UUID
    name: str
    description: str
    color: str
    document_count: int = 0
    created_at: datetime


class AssignDocumentsRequest(BaseModel):
    document_ids: list[UUID] = Field(min_length=1)


# --- Documents ---
class DocumentResponse(ORMBase):
    id: UUID
    workspace_id: UUID
    uploaded_by: UUID | None = None
    title: str
    original_filename: str
    file_type: str
    mime_type: str
    file_size_bytes: int
    status: DocumentStatus
    error_message: str | None = None
    page_count: int | None = None
    chunk_count: int
    token_count: int
    chunk_size: int
    chunk_overlap: int
    embedding_model: str | None = None
    extracted_text_preview: str | None = None
    collection_ids: list[UUID] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)
    retry_count: int
    processed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class DocumentChunkResponse(ORMBase):
    id: UUID
    document_id: UUID
    chunk_index: int
    content: str
    page_number: int | None = None
    section_title: str | None = None
    token_count: int
    embedding_model: str | None = None
    has_embedding: bool = False
    metadata: dict[str, Any] = Field(default_factory=dict)


class ReprocessDocumentRequest(BaseModel):
    chunk_size: int | None = Field(default=None, ge=200, le=4000)
    chunk_overlap: int | None = Field(default=None, ge=0, le=1000)
    force_reembed: bool = False


# --- Search ---
class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=1000)
    mode: RetrievalMode | None = None
    collection_id: UUID | None = None
    document_ids: list[UUID] | None = None
    file_types: list[str] | None = None
    date_from: datetime | None = None
    date_to: datetime | None = None
    top_k: int = Field(default=8, ge=1, le=30)
    min_score: float = Field(default=0.0, ge=0.0, le=1.0)
    rerank: bool = True


class SearchHit(BaseModel):
    chunk_id: UUID
    document_id: UUID
    document_title: str
    original_filename: str
    file_type: str
    chunk_index: int
    page_number: int | None = None
    section_title: str | None = None
    content: str
    highlighted_excerpt: str
    vector_score: float
    keyword_score: float
    score: float
    created_at: datetime | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class SearchResponse(BaseModel):
    query: str
    mode: RetrievalMode
    total_hits: int
    latency_ms: int
    embedding_used: bool
    hits: list[SearchHit]
    warning: str | None = None


# --- Chat & Conversations ---
class CitationResponse(BaseModel):
    id: UUID | None = None
    citation_index: int
    document_id: UUID | None = None
    chunk_id: UUID | None = None
    document_title: str
    page_number: int | None = None
    excerpt: str
    score: float | None = None
    vector_score: float | None = None
    keyword_score: float | None = None


class MessageResponse(ORMBase):
    id: UUID
    conversation_id: UUID
    role: Literal["user", "assistant", "system"]
    content: str
    model: str | None = None
    input_tokens: int
    output_tokens: int
    latency_ms: int | None = None
    retrieval_mode: str | None = None
    insufficient_evidence: bool = False
    citations: list[CitationResponse] = Field(default_factory=list)
    user_feedback: int | None = None
    created_at: datetime


class ConversationResponse(ORMBase):
    id: UUID
    workspace_id: UUID
    user_id: UUID
    collection_id: UUID | None = None
    title: str
    message_count: int = 0
    created_at: datetime
    updated_at: datetime


class ConversationDetailResponse(ConversationResponse):
    messages: list[MessageResponse] = Field(default_factory=list)


class ConversationCreateRequest(BaseModel):
    title: str = Field(default="New conversation", min_length=1, max_length=240)
    collection_id: UUID | None = None


class ConversationUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    collection_id: UUID | None = None


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    conversation_id: UUID | None = None
    collection_id: UUID | None = None
    document_ids: list[UUID] | None = None
    retrieval_mode: RetrievalMode | None = None
    top_k: int | None = Field(default=None, ge=1, le=20)
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    stream: bool = True
    regenerate: bool = False


class FeedbackRequest(BaseModel):
    message_id: UUID
    rating: Literal[-1, 1]
    comment: str | None = Field(default=None, max_length=1000)


# --- Analytics ---
class DailyMetricPoint(BaseModel):
    date: str
    questions: int = 0
    tokens: int = 0
    uploads: int = 0
    cost_usd: float = 0.0
    avg_latency_ms: float = 0.0


class ModelUsagePoint(BaseModel):
    model: str
    requests: int
    tokens: int
    cost_usd: float


class AnalyticsOverviewResponse(BaseModel):
    total_documents: int
    completed_documents: int
    failed_documents: int
    processing_documents: int
    total_conversations: int
    total_questions: int
    total_chunks: int
    total_embeddings: int
    total_input_tokens: int
    total_output_tokens: int
    total_tokens: int
    estimated_cost_usd: float
    avg_latency_ms: float
    processing_success_rate: float
    positive_feedback_rate: float | None = None
    active_users: int
    daily_usage: list[DailyMetricPoint]
    model_usage: list[ModelUsagePoint]


# --- Evaluations ---
class EvalItemInput(BaseModel):
    question: str = Field(min_length=3, max_length=1000)
    expected_answer: str | None = None
    expected_document_titles: list[str] = Field(default_factory=list)


class EvalDatasetCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    description: str = Field(default="", max_length=500)
    items: list[EvalItemInput] = Field(default_factory=list)


class EvalItemResponse(ORMBase):
    id: UUID
    dataset_id: UUID
    question: str
    expected_answer: str | None = None
    expected_document_titles: list[str] = Field(default_factory=list)
    created_at: datetime


class EvalDatasetResponse(ORMBase):
    id: UUID
    workspace_id: UUID
    name: str
    description: str
    item_count: int = 0
    created_at: datetime


class EvalRunCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    dataset_id: UUID
    collection_id: UUID | None = None
    retrieval_mode: RetrievalMode = "hybrid"
    top_k: int = Field(default=6, ge=1, le=20)
    generate_answers: bool = True


class EvalResultResponse(ORMBase):
    id: UUID
    run_id: UUID
    question: str
    expected_answer: str | None = None
    generated_answer: str
    retrieved_sources: list[dict[str, Any]]
    retrieval_precision: float | None = None
    retrieval_recall: float | None = None
    mrr: float | None = None
    context_relevance: float | None = None
    answer_relevance: float | None = None
    faithfulness: float | None = None
    latency_ms: int | None = None
    input_tokens: int
    output_tokens: int
    estimated_cost_usd: Decimal
    error_message: str | None = None


class EvalRunResponse(ORMBase):
    id: UUID
    workspace_id: UUID
    dataset_id: UUID | None = None
    collection_id: UUID | None = None
    name: str
    status: Literal["PENDING", "RUNNING", "COMPLETED", "FAILED"]
    retrieval_mode: str
    top_k: int
    llm_model: str | None = None
    embedding_model: str | None = None
    avg_precision: float | None = None
    avg_recall: float | None = None
    avg_mrr: float | None = None
    avg_context_relevance: float | None = None
    avg_answer_relevance: float | None = None
    avg_faithfulness: float | None = None
    avg_latency_ms: float | None = None
    total_tokens: int
    estimated_cost_usd: Decimal
    error_message: str | None = None
    completed_at: datetime | None = None
    created_at: datetime
    results: list[EvalResultResponse] = Field(default_factory=list)
