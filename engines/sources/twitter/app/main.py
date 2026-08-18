from importlib.metadata import PackageNotFoundError, version

from fastapi import FastAPI

from app.api.v1.public.actors import router as public_actor_router
from app.api.v1.public.jobs import router as public_job_router
from app.core.database import database_health, initialize_runtime_database
from app.routers.session import account_pool_summary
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


@app.get("/")
async def root():
    return {
        "success": True,
        "message": "Tweeter Actor API is running",
        "public_actor_api": "/api/v1/public/twitter/actors",
    }


@app.get("/health")
async def health():
    dependency = twscrape_runtime()
    try:
        account_pool = await account_pool_summary()
        account_pool_error = None
    except Exception as exc:
        account_pool = {"total": 0, "active": 0, "logged_in": 0}
        account_pool_error = type(exc).__name__
    scraper_ready = account_pool["active"] > 0 and dependency["compatible"] is True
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
