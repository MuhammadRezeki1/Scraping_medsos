from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.repositories.base import BaseRepository
from app.models.instagram_api_client import InstagramApiClient


class InstagramClientRepository(BaseRepository[InstagramApiClient]):
    def __init__(self) -> None:
        super().__init__(InstagramApiClient)

    async def get_by_uid(self, db: AsyncSession, client_uid: str) -> InstagramApiClient | None:
        return await self.first(db, select(self.model).where(self.model.client_uid == client_uid))

    async def get_by_api_key_hash(self, db: AsyncSession, api_key_hash: str) -> InstagramApiClient | None:
        return await self.first(db, select(self.model).where(self.model.api_key_hash == api_key_hash))

    async def list_clients(self, db: AsyncSession, *, offset: int = 0, limit: int = 100) -> list[InstagramApiClient]:
        result = await db.execute(
            select(self.model).order_by(self.model.created_at.desc()).offset(offset).limit(limit)
        )
        return list(result.scalars().all())
