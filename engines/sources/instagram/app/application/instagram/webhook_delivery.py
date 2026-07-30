from app.application.instagram.credentials import issue_uid
from app.core.config import get_settings
from app.infrastructure.repositories.instagram_deliveries import InstagramDeliveryRepository
from app.models.instagram_scrape_job import InstagramScrapeJob
from app.models.instagram_webhook_endpoint import InstagramWebhookEndpoint
from sqlalchemy.ext.asyncio import AsyncSession


class WebhookDeliveryService:
    def __init__(self) -> None:
        self.repository = InstagramDeliveryRepository()

    async def enqueue_job_completed(
        self,
        db: AsyncSession,
        job: InstagramScrapeJob,
        endpoint: InstagramWebhookEndpoint | None,
        callback_url: str | None,
    ) -> None:
        url = callback_url or (endpoint.url if endpoint else None)
        if not url:
            return
        await self.repository.create(
            db,
            {
                "delivery_uid": issue_uid("ig_wd"),
                "client_id": job.client_id,
                "job_id": job.id,
                "webhook_endpoint_id": endpoint.id if endpoint else None,
                "event": "instagram.job.completed",
                "callback_url": url,
                "payload": {"job_uid": job.job_uid, "status": job.status, "actor": job.actor},
                "status": "pending",
                "max_attempts": get_settings().instagram_max_webhook_attempts,
            },
        )


webhook_delivery_service = WebhookDeliveryService()
