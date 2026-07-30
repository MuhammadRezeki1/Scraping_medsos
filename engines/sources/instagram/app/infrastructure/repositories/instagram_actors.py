from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.repositories.base import BaseRepository
from app.models.instagram_actor_catalog import InstagramActorCatalog


class InstagramActorRepository(BaseRepository[InstagramActorCatalog]):
    def __init__(self) -> None:
        super().__init__(InstagramActorCatalog)

    async def get_by_actor_id(self, db: AsyncSession, actor_id: str) -> InstagramActorCatalog | None:
        return await self.first(db, select(self.model).where(self.model.actor_id == actor_id))

    async def list_active(self, db: AsyncSession) -> list[InstagramActorCatalog]:
        result = await db.execute(
            select(self.model).where(self.model.status == "active").order_by(self.model.category.asc(), self.model.id.asc())
        )
        return list(result.scalars().all())
