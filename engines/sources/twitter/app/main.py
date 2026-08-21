from importlib.metadata import PackageNotFoundError, version

from fastapi import FastAPI, Response, status

from app.api.v1.public.actors import router as public_actor_router
from app.api.v1.public.jobs import router as public_job_router
from app.core.database import database_health, execute, initialize_runtime_database
from app.jobs.job_runner import TwitterJobRunner
from app.routers.session import _read, _status
from app.routers.session import router as session_router
from app.routers.twitter import router as twitter_router

app = FastAPI(
    title="Tweeter Actor API",
    version="1.0.0",
    description="Twitter/X scraper actor using twscrape",
)

app.include_router(twitter_router)
app.include_router(session_router)
app.include_router(public_actor_router)
app.include_router(public_job_router)

MINIMUM_TWSCRAPE_VERSION = (0, 20, 0)


def twscrape_runtime() -> dict[str, object]:
    try:
        installed = version("twscrape")
    except PackageNotFoundError:
        installed = "0.0.0"
    parsed = tuple(
        int(part) if part.isdigit() else 0 for part in installed.split(".")[:3]
    )
    compatible = parsed >= MINIMUM_TWSCRAPE_VERSION
    return {
        "version": installed,
        "minimum_version": ".".join(str(part) for part in MINIMUM_TWSCRAPE_VERSION),
        "compatible": compatible,
    }


@app.on_event("startup")
async def startup():
    initialize_runtime_database()
    fail_interrupted_jobs()


@app.on_event("shutdown")
async def shutdown():
    await TwitterJobRunner.shutdown_all()


def fail_interrupted_jobs() -> None:
    """Tandai job in-process yang task-nya hilang setelah restart container."""
    execute(
        """
        UPDATE twitter_jobs
           SET status = 'failed',
               progress_message = 'Job stopped because the Twitter worker restarted',
               error_code = 'WORKER_RESTARTED',
               error_message = 'Twitter worker restarted before the job completed; safe retry required',
               finished_at = NOW(),
               updated_at = NOW()
         WHERE status IN ('queued', 'running')
        """
    )


@app.get("/")
async def root():
    return {
        "success": True,
        "message": "Tweeter Actor API is running",
        "public_actor_api": "/api/v1/public/twitter/actors",
    }


@app.get("/health")
async def health(response: Response):
    dependency = twscrape_runtime()
    session = (await _status(_read()))["data"]
    account_pool = {
        "total": session["account_pool_total"],
        "active": session["account_pool_active"],
        "logged_in": session["account_pool_logged_in"],
    }
    account_pool_error = session["account_pool_error"]
    scraper_ready = account_pool["active"] > 0 and dependency["compatible"] is True
    if not scraper_ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return {
        "success": True,
        "status": "healthy" if scraper_ready else "degraded",
        "database": database_health(),
        "account_pool": account_pool,
        "session_ready": account_pool["active"] > 0,
        "scraper_ready": scraper_ready,
        "dependencies": {"twscrape": dependency},
        "account_pool_error": account_pool_error,
    }
