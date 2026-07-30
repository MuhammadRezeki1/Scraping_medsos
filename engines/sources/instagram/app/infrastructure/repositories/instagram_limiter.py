from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.repositories.base import BaseRepository
from app.models.instagram_limiter_state import InstagramLimiterState


class InstagramLimiterRepository(BaseRepository[InstagramLimiterState]):
    def __init__(self) -> None:
        super().__init__(InstagramLimiterState)

    async def get_scope(self, db: AsyncSession, scope: str, scope_key: str) -> InstagramLimiterState | None:
        return await self.first(
            db,
            select(self.model).where(
                self.model.scope == scope,
                self.model.scope_key == scope_key,
            ),
        )
