from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI

from linkedin_wrapper.api.routes import router
from linkedin_wrapper.application.job_service import JobService
from linkedin_wrapper.infrastructure.file_job_repository import FileJobRepository
from linkedin_wrapper.infrastructure.linkedin_library_adapter import LinkedInLibraryAdapter

load_dotenv()


def as_bool(value: str | None, default: bool) -> bool:
    return default if value is None else value.lower() == "true"


def create_service() -> JobService:
    session_path = Path(os.getenv("LINKEDIN_SESSION_PATH", "./data/linkedin_session.json"))
    job_directory = Path(os.getenv("LINKEDIN_JOB_DIRECTORY", "./data/jobs"))
    concurrency = int(os.getenv("LINKEDIN_MAX_CONCURRENT_JOBS", "1"))
    engine = LinkedInLibraryAdapter(
        session_path=session_path,
        headless=as_bool(os.getenv("LINKEDIN_HEADLESS"), True),
    )
    return JobService(engine, FileJobRepository(job_directory), concurrency)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.job_service = create_service()
    await app.state.job_service.startup()
    yield
    await app.state.job_service.shutdown()


app = FastAPI(
    title="SIOS LinkedIn Engine API",
    version="0.1.0",
    description="Thin API wrapper around the existing linkedin_scraper library.",
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)
app.include_router(router)
