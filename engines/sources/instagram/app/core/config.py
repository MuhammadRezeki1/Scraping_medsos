from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Instagram Engine"
    app_env: str = "local"
    api_v1_prefix: str = "/api/v1"
    cors_origins: list[str] = Field(default_factory=lambda: ["*"])

    database_url: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/instagram"
    redis_url: str = "redis://localhost:6379/1"

    instagram_public_admin_key: str = "admin_instagram_local_123456789"
    engine_instagram_api_key: str = ""
    instagram_public_client_name: str = "result-instagram"
    instagram_public_webhook_secret: str = "instagram_webhook_secret_local"

    instagram_public_job_dispatch_mode: Literal["inline", "queued"] = "inline"
    instagram_webhook_dispatch_mode: Literal["inline", "queued"] = "inline"
    instagram_local_scraper_enabled: bool = True
    instagram_engine_dir: str = "engine_instagram/engine"
    instagram_session_file: str = "engine_instagram/session/ig_session.json"

    instagram_global_max_concurrent_jobs: int = 1
    instagram_global_min_job_gap_seconds: int = 30
    instagram_global_max_jobs_per_hour: int = 60
    instagram_default_job_timeout_seconds: int = 300
    instagram_max_webhook_attempts: int = 5

    app_encryption_key: str = "change_me_for_production"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()
