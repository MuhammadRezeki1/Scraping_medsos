from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.repositories.base import BaseRepository
from app.models.instagram_scrape_job import InstagramScrapeJob


class InstagramJobRepository(BaseRepository[InstagramScrapeJob]):
    def __init__(self) -> None:
        super().__init__(InstagramScrapeJob)

    async def get_by_uid(self, db: AsyncSession, job_uid: str) -> InstagramScrapeJob | None:
        return await self.first(db, select(self.model).where(self.model.job_uid == job_uid))

    async def list_for_client(
        self,
        db: AsyncSession,
        client_id: int | None = None,
        *,
        offset: int = 0,
        limit: int = 100,
    ) -> list[InstagramScrapeJob]:
        query = select(self.model).order_by(self.model.created_at.desc()).offset(offset).limit(limit)
        if client_id is not None:
            query = query.where(self.model.client_id == client_id)
        result = await db.execute(query)
        return list(result.scalars().all())
