from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from linkedin_wrapper.domain.job import JobRecord


class CrawlRequest(BaseModel):
    actor: str = Field(min_length=2)
    params: dict[str, Any] = Field(default_factory=dict)


class JobResponse(BaseModel):
    platform: str
    jobId: str
    status: str
    records: int
    actor: str
    createdAt: str
    startedAt: str | None = None
    finishedAt: str | None = None
    errorMessage: str | None = None
    result: Any | None = None

    @classmethod
    def from_record(cls, job: JobRecord, result: Any | None = None) -> JobResponse:
        return cls(
            platform=job.platform,
            jobId=job.job_id,
            status=job.status,
            records=job.records,
            actor=job.actor,
            createdAt=job.created_at.isoformat(),
            startedAt=job.started_at.isoformat() if job.started_at else None,
            finishedAt=job.finished_at.isoformat() if job.finished_at else None,
            errorMessage=job.error_message,
            result=result,
        )
