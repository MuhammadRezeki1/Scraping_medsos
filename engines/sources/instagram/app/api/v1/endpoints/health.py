from fastapi import APIRouter

from app.core.config import get_settings
from app.core.responses import ok
from app.scraping.instagram.engine import instagram_scraping_engine

router = APIRouter()


@router.get("/health")
async def health_check() -> dict:
    settings = get_settings()
    return ok(
        "Instagram Engine is ready",
        {
            "engine": "instagram",
            "app": settings.app_name,
            "env": settings.app_env,
            "comment_session": instagram_scraping_engine.session_health(),
        },
    )
