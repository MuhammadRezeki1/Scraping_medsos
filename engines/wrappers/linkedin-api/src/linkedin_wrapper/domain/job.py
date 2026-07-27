from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

JobStatus = Literal["queued", "running", "completed", "failed", "cancelled"]


def utc_now() -> datetime:
    return datetime.now(UTC)


class CrawlCommand(BaseModel):
    actor: str = Field(min_length=2)
    params: dict[str, Any] = Field(default_factory=dict)


class JobRecord(BaseModel):
    job_id: str
    platform: Literal["linkedin"] = "linkedin"
    actor: str
    params: dict[str, Any]
    status: JobStatus = "queued"
    records: int = 0
    created_at: datetime = Field(default_factory=utc_now)
    started_at: datetime | None = None
    finished_at: datetime | None = None
    error_message: str | None = None
    result_path: str | None = None
