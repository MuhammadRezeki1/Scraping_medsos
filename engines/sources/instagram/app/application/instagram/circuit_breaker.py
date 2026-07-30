from sqlalchemy.ext.asyncio import AsyncSession

from app.application.instagram.limiter import limiter_service


async def ensure_instagram_available(db: AsyncSession) -> None:
    if not await limiter_service.is_global_active(db):
        raise RuntimeError("Instagram Engine is paused by limiter state")
