from __future__ import annotations

from functools import lru_cache
from typing import List, Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Application
    app_name: str = "Kovra AI"
    app_env: Literal["development", "staging", "production", "test"] = "development"
    debug: bool = False
    secret_key: str = Field(default="dev-only-change-me-in-production-min-32-chars")
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    frontend_url: str = "http://localhost:3000"
    log_level: str = "INFO"

    # Database
    database_url: str = "postgresql+asyncpg://kovra:kovra_dev_password@localhost:5432/kovra"
    database_sync_url: str = "postgresql+psycopg://kovra:kovra_dev_password@localhost:5432/kovra"

    # Supabase
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_secret: str = ""
    supabase_storage_bucket: str = "kovra-documents"

    # Auth & Storage
    auth_mode: Literal["auto", "supabase", "local"] = "auto"
    storage_backend: Literal["auto", "supabase", "local"] = "auto"
    local_storage_dir: str = "./storage_data"
    max_upload_size_mb: int = 25
    access_token_expire_minutes: int = 60
    password_reset_expire_minutes: int = 30
    rate_limit_per_minute: int = 120
    chat_rate_limit_per_minute: int = 30

    # AI Providers
    llm_provider: str = "openai"
    llm_model: str = "gpt-4o-mini"
    llm_temperature: float = 0.1
    llm_max_tokens: int = 1200
    embedding_provider: str = "openai"
    embedding_model: str = "text-embedding-3-small"
    embedding_dimensions: int = 1536
    openai_api_key: str = ""
    openai_base_url: str = ""
    openai_embedding_base_url: str = ""

    # Cost estimation (USD per 1M tokens)
    llm_input_cost_per_1m: float = 0.15
    llm_output_cost_per_1m: float = 0.60
    embedding_cost_per_1m: float = 0.02

    # RAG Configuration
    default_chunk_size: int = 800
    default_chunk_overlap: int = 120
    default_top_k: int = 6
    default_context_token_budget: int = 4500
    min_similarity_threshold: float = 0.20

    # Background Tasks
    redis_url: str = "redis://localhost:6379/0"
    task_execution_mode: Literal["celery", "background"] = "celery"

    # Observability
    langfuse_enabled: bool = False
    langfuse_public_key: str = ""
    langfuse_secret_key: str = ""
    langfuse_host: str = "https://cloud.langfuse.com"

    @field_validator("cors_origins")
    @classmethod
    def strip_cors(cls, v: str) -> str:
        return v.strip()

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def effective_auth_mode(self) -> Literal["supabase", "local"]:
        if self.auth_mode == "auto":
            return "supabase" if (self.supabase_url and (self.supabase_jwt_secret or self.supabase_anon_key)) else "local"
        return self.auth_mode

    @property
    def effective_storage_backend(self) -> Literal["supabase", "local"]:
        if self.storage_backend == "auto":
            return "supabase" if (self.supabase_url and self.supabase_service_role_key) else "local"
        return self.storage_backend

    @property
    def max_upload_size_bytes(self) -> int:
        return self.max_upload_size_mb * 1024 * 1024

    @property
    def llm_configured(self) -> bool:
        return bool(self.openai_api_key) or bool(self.openai_base_url)

    @property
    def embedding_configured(self) -> bool:
        return bool(self.openai_api_key) or bool(self.openai_embedding_base_url) or bool(self.openai_base_url)


@lru_cache
def get_settings() -> Settings:
    return Settings()
