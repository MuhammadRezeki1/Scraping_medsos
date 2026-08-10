from contextlib import asynccontextmanager
import hashlib
import os
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.core.responses import fail
from app.infrastructure.database import engine
from app.scraping.instagram.engine import instagram_scraping_engine


async def ensure_local_api_client() -> None:
    api_key = os.getenv("ENGINE_INSTAGRAM_API_KEY", "").strip()
    if not api_key:
        return
    api_key_hash = hashlib.sha256(api_key.encode("utf-8")).hexdigest()
    async with engine.begin() as connection:
        await connection.execute(
            text(
                """
                INSERT INTO instagram_api_clients (client_uid, name, api_key_hash, status)
                VALUES ('sios-core-api', 'SIOS Core API', :api_key_hash, 'active')
                ON CONFLICT (client_uid) DO UPDATE
                SET api_key_hash = EXCLUDED.api_key_hash,
                    status = 'active',
                    updated_at = NOW()
                """
            ),
            {"api_key_hash": api_key_hash},
        )


async def ensure_actor_catalog() -> None:
    migration = Path(__file__).resolve().parents[1] / "sql" / "002_instagram_reels_comment_actors.sql"
    if not migration.exists():
        return
    statements = [statement.strip() for statement in migration.read_text().split(";") if statement.strip()]
    async with engine.begin() as connection:
        for statement in statements:
            await connection.execute(text(statement))


async def fail_interrupted_inline_jobs() -> None:
    """Release jobs whose in-process asyncio task was lost on a restart.

    Inline-dispatch jobs have no external worker that can resume them after the
    API process exits. Leaving them queued/running would make the core worker
    poll forever and block every higher-priority mission behind it.
    """
    async with engine.begin() as connection:
        await connection.execute(
            text(
                """
                UPDATE instagram_scrape_jobs
                SET status = 'failed',
                    error_code = 'SOURCE_ERROR',
                    error_message = 'SOURCE_ERROR: Instagram worker restarted before the job completed; safe retry required',
                    finished_at = NOW(),
                    updated_at = NOW()
                WHERE status IN ('queued', 'running')
                """
            )
        )


@asynccontextmanager
async def lifespan(app: FastAPI):
    await ensure_actor_catalog()
    await ensure_local_api_client()
    await fail_interrupted_inline_jobs()
    yield
    await instagram_scraping_engine.shutdown()
    await engine.dispose()


settings = get_settings()

app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(status_code=422, content=fail("Validation error", exc.errors()))


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content=fail(str(exc.detail), {"status_code": exc.status_code}))


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    return JSONResponse(status_code=500, content=fail("Internal server error", str(exc)))


app.include_router(api_router, prefix=settings.api_v1_prefix)


@app.get("/")
async def root() -> dict:
    return {
        "success": True,
        "message": "Instagram Engine",
        "data": {"docs": "/docs", "health": f"{settings.api_v1_prefix}/health"},
        "error": None,
        "meta": {},
    }
