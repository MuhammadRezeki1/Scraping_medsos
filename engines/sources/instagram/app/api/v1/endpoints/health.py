from fastapi import APIRouter

from app.core.config import get_settings
from app.core.responses import ok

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
        },
    )
