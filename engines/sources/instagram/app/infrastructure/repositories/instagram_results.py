from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.repositories.base import BaseRepository
from app.models.instagram_scrape_result import InstagramScrapeResult


class InstagramResultRepository(BaseRepository[InstagramScrapeResult]):
    def __init__(self) -> None:
        super().__init__(InstagramScrapeResult)

    async def list_for_job(self, db: AsyncSession, job_id: int) -> list[InstagramScrapeResult]:
        result = await db.execute(
            select(self.model).where(self.model.job_id == job_id).order_by(self.model.created_at.asc())
        )
        return list(result.scalars().all())
