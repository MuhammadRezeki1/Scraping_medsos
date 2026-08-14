from fastapi import FastAPI

from app.api.v1.public.actors import router as public_actor_router
from app.api.v1.public.jobs import router as public_job_router
from app.core.database import database_health, initialize_runtime_database
from app.routers.twitter import router as twitter_router
from app.routers.session import router as session_router
from app.routers.session import account_pool_summary

app = FastAPI(
    title="Tweeter Actor API",
    version="1.0.0",
    description="Twitter/X scraper actor using twscrape",
)

app.include_router(twitter_router)
app.include_router(session_router)
app.include_router(public_actor_router)
app.include_router(public_job_router)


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
    try:
        account_pool = await account_pool_summary()
        account_pool_error = None
    except Exception as exc:
        account_pool = {"total": 0, "active": 0, "logged_in": 0}
        account_pool_error = type(exc).__name__
    return {
        "success": True,
        "status": "healthy" if account_pool["active"] > 0 else "degraded",
        "database": database_health(),
        "account_pool": account_pool,
        "session_ready": account_pool["active"] > 0,
        "account_pool_error": account_pool_error,
    }
