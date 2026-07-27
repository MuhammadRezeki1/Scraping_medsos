from __future__ import annotations

import hmac
import os
import sys
from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI, HTTPException, Request, status
from pydantic import BaseModel, Field

ENGINE_SOURCE_PATH = os.getenv("NEWS_ENGINE_SOURCE_PATH", "/app/engine")
ENGINE_MODULE_PATH = os.path.join(ENGINE_SOURCE_PATH, "engine")
if ENGINE_MODULE_PATH not in sys.path:
    sys.path.insert(0, ENGINE_MODULE_PATH)

from job_manager import (  # noqa: E402
    JobStatus,
    cancel_job,
    create_job,
    get_articles,
    get_job,
)

SUPPORTED_ACTORS = {"keyword_search"}


class CrawlRequest(BaseModel):
    actor: str = Field(min_length=2)
    params: dict[str, Any] = Field(default_factory=dict)


def authorize(request: Request) -> None:
    expected = os.getenv("ENGINE_API_KEY", "")
    supplied = request.headers.get("x-api-key")
    authorization = request.headers.get("authorization")
    if authorization and authorization.lower().startswith("bearer "):
        supplied = authorization.split(" ", 1)[1].strip()
    if not expected:
        raise HTTPException(status_code=503, detail="ENGINE_API_KEY is not configured")
    if not supplied or not hmac.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail="Invalid engine API key")


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def canonical_status(value: str | None) -> str:
    return {
        JobStatus.PENDING: "queued",
        JobStatus.RUNNING: "running",
        JobStatus.COMPLETED: "completed",
        JobStatus.CANCELLED: "cancelled",
        JobStatus.ERROR: "failed",
    }.get(value or "", "failed")


def response_for(job_id: str, include_result: bool = True) -> dict[str, Any]:
    job = get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    actor = str(job.get("actor") or "keyword_search")
    articles = get_articles(job_id) if include_result and job.get("status") == JobStatus.COMPLETED else []
    result = None
    if articles:
        result = {
            "items": articles,
            "articles": articles,
            "sources": job.get("sources_used", []),
            "query": job.get("query", ""),
        }

    return {
        "platform": "news",
        "jobId": job_id,
        "status": canonical_status(job.get("status")),
        "records": int(job.get("total_fetched") or len(articles)),
        "actor": actor,
        "createdAt": job.get("created_at") or utc_now(),
        "startedAt": job.get("created_at") if job.get("status") != JobStatus.PENDING else None,
        "finishedAt": (
            job.get("updated_at")
            if job.get("status") in {JobStatus.COMPLETED, JobStatus.ERROR, JobStatus.CANCELLED}
            else None
        ),
        "errorMessage": job.get("error"),
        "result": result,
    }


app = FastAPI(
    title="SIOS News Engine API",
    version="0.1.0",
    description="Thin canonical adapter around the imported news-scraper backend.",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


@app.get("/health")
def health() -> dict[str, str | bool]:
    return {
        "platform": "news",
        "status": "healthy",
        "ready": True,
        "sessionConfigured": True,
    }


@app.post("/crawl", status_code=status.HTTP_202_ACCEPTED)
def crawl(payload: CrawlRequest, request: Request) -> dict[str, Any]:
    authorize(request)
    if payload.actor not in SUPPORTED_ACTORS:
        raise HTTPException(status_code=400, detail=f"Unsupported News actor: {payload.actor}")

    keyword = str(payload.params.get("keyword") or payload.params.get("query") or "").strip()
    if not keyword:
        raise HTTPException(status_code=400, detail="keyword is required")

    max_articles = int(payload.params.get("max_articles") or payload.params.get("limit") or 20)
    if max_articles < 1 or max_articles > 500:
        raise HTTPException(status_code=400, detail="max_articles must be between 1 and 500")

    config = {
        "actor": payload.actor,
        "max_articles": max_articles,
        "use_playwright": bool(payload.params.get("use_playwright", False)),
        "fetch_full_text": bool(payload.params.get("fetch_full_text", False)),
    }
    job_id = create_job("keyword", keyword, config)
    return response_for(job_id, include_result=False)


@app.get("/status/{job_id}")
def job_status(job_id: str, request: Request) -> dict[str, Any]:
    authorize(request)
    return response_for(job_id)


@app.post("/cancel/{job_id}")
def cancel(job_id: str, request: Request) -> dict[str, Any]:
    authorize(request)
    if not get_job(job_id):
        raise HTTPException(status_code=404, detail="Job not found")
    cancel_job(job_id)
    return response_for(job_id, include_result=False)
