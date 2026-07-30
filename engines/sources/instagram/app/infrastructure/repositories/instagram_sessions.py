from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.repositories.base import BaseRepository
from app.models.instagram_session_account import InstagramSessionAccount


class InstagramSessionRepository(BaseRepository[InstagramSessionAccount]):
    def __init__(self) -> None:
        super().__init__(InstagramSessionAccount)

    async def get_by_uid(self, db: AsyncSession, session_uid: str) -> InstagramSessionAccount | None:
        return await self.first(db, select(self.model).where(self.model.session_uid == session_uid))

    async def list_active(self, db: AsyncSession) -> list[InstagramSessionAccount]:
        result = await db.execute(select(self.model).where(self.model.status == "active"))
        return list(result.scalars().all())
