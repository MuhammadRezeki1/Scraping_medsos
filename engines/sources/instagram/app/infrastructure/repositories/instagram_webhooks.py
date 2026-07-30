from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.repositories.base import BaseRepository
from app.models.instagram_webhook_endpoint import InstagramWebhookEndpoint


class InstagramWebhookRepository(BaseRepository[InstagramWebhookEndpoint]):
    def __init__(self) -> None:
        super().__init__(InstagramWebhookEndpoint)

    async def get_by_uid(self, db: AsyncSession, endpoint_uid: str) -> InstagramWebhookEndpoint | None:
        return await self.first(db, select(self.model).where(self.model.endpoint_uid == endpoint_uid))

    async def get_default_for_client(self, db: AsyncSession, client_id: int) -> InstagramWebhookEndpoint | None:
        return await self.first(
            db,
            select(self.model).where(
                self.model.client_id == client_id,
                self.model.is_default.is_(True),
                self.model.status.in_(["verified", "unverified"]),
            ),
        )

    async def list_for_client(self, db: AsyncSession, client_id: int) -> list[InstagramWebhookEndpoint]:
        result = await db.execute(
            select(self.model).where(self.model.client_id == client_id).order_by(self.model.created_at.desc())
        )
        return list(result.scalars().all())
