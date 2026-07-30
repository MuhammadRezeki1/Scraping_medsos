from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.repositories.base import BaseRepository
from app.models.instagram_webhook_delivery import InstagramWebhookDelivery


class InstagramDeliveryRepository(BaseRepository[InstagramWebhookDelivery]):
    def __init__(self) -> None:
        super().__init__(InstagramWebhookDelivery)

    async def get_by_uid(self, db: AsyncSession, delivery_uid: str) -> InstagramWebhookDelivery | None:
        return await self.first(db, select(self.model).where(self.model.delivery_uid == delivery_uid))

    async def list_deliveries(self, db: AsyncSession, *, offset: int = 0, limit: int = 100) -> list[InstagramWebhookDelivery]:
        result = await db.execute(
            select(self.model).order_by(self.model.created_at.desc()).offset(offset).limit(limit)
        )
        return list(result.scalars().all())
