from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.repositories.instagram_sessions import InstagramSessionRepository


class SessionService:
    def __init__(self) -> None:
        self.repository = InstagramSessionRepository()

    async def list_active(self, db: AsyncSession) -> list:
        return await self.repository.list_active(db)


session_service = SessionService()
