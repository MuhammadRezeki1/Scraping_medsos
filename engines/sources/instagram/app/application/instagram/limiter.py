from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.repositories.instagram_limiter import InstagramLimiterRepository


class LimiterService:
    def __init__(self) -> None:
        self.repository = InstagramLimiterRepository()

    async def is_global_active(self, db: AsyncSession) -> bool:
        state = await self.repository.get_scope(db, "global", "instagram")
        return not state or state.status == "active"


limiter_service = LimiterService()
