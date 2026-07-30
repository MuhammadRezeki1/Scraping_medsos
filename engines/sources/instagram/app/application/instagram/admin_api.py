from datetime import datetime, timezone

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.instagram.credentials import issue_client_api_key, issue_uid, issue_webhook_secret
from app.application.instagram.serializers import client_to_dict, delivery_to_dict, job_to_dict, webhook_to_dict
from app.core.crypto import encrypt_secret
from app.infrastructure.repositories.instagram_clients import InstagramClientRepository
from app.infrastructure.repositories.instagram_deliveries import InstagramDeliveryRepository
from app.infrastructure.repositories.instagram_jobs import InstagramJobRepository
from app.infrastructure.repositories.instagram_webhooks import InstagramWebhookRepository
from app.models.instagram_webhook_endpoint import InstagramWebhookEndpoint
from app.schemas.instagram.admin import ClientCreate, CredentialIssue, VerifyWebhookEndpoint, WebhookEndpointCreate


class AdminService:
    def __init__(self) -> None:
        self.clients = InstagramClientRepository()
        self.webhooks = InstagramWebhookRepository()
        self.jobs = InstagramJobRepository()
        self.deliveries = InstagramDeliveryRepository()

    async def create_client(self, db: AsyncSession, payload: ClientCreate) -> dict:
        client = await self.clients.create(
            db,
            {
                "client_uid": issue_uid("ig_client"),
                "name": payload.name,
                "status": "pending",
                "scopes": payload.scopes,
                "rate_limit_per_minute": payload.rate_limit_per_minute,
                "max_jobs_per_hour": payload.max_jobs_per_hour,
                "max_concurrent_jobs": payload.max_concurrent_jobs,
                "priority_weight": payload.priority_weight,
                "metadata_": payload.metadata,
            },
        )
        return client_to_dict(client)

    async def list_clients(self, db: AsyncSession, *, offset: int = 0, limit: int = 100) -> list[dict]:
        clients = await self.clients.list_clients(db, offset=offset, limit=limit)
        return [client_to_dict(client) for client in clients]

    async def get_client(self, db: AsyncSession, client_uid: str) -> dict | None:
        client = await self.clients.get_by_uid(db, client_uid)
        return client_to_dict(client) if client else None

    async def create_webhook_endpoint(
        self,
        db: AsyncSession,
        client_uid: str,
        payload: WebhookEndpointCreate,
    ) -> dict | None:
        client = await self.clients.get_by_uid(db, client_uid)
        if not client:
            return None

        if payload.is_default:
            await db.execute(
                update(InstagramWebhookEndpoint)
                .where(InstagramWebhookEndpoint.client_id == client.id)
                .values(is_default=False)
            )

        secret = payload.secret or issue_webhook_secret()
        endpoint = await self.webhooks.create(
            db,
            {
                "endpoint_uid": issue_uid("ig_wep"),
                "client_id": client.id,
                "url": str(payload.url),
                "secret_encrypted": encrypt_secret(secret),
                "status": "unverified",
                "is_default": payload.is_default,
                "verify_challenge": issue_uid("ig_verify"),
                "metadata_": payload.metadata,
            },
        )
        data = webhook_to_dict(endpoint)
        data["webhook_secret"] = secret
        return data

    async def verify_webhook_endpoint(
        self,
        db: AsyncSession,
        endpoint_uid: str,
        payload: VerifyWebhookEndpoint,
    ) -> dict | None:
        endpoint = await self.webhooks.get_by_uid(db, endpoint_uid)
        if not endpoint:
            return None
        if payload.verify_challenge and payload.verify_challenge != endpoint.verify_challenge:
            raise ValueError("Invalid verify challenge")
        endpoint.status = "verified"
        endpoint.verified_at = datetime.now(timezone.utc)
        await db.flush()
        await db.refresh(endpoint)
        return webhook_to_dict(endpoint)

    async def issue_credentials(self, db: AsyncSession, client_uid: str, payload: CredentialIssue) -> dict | None:
        client = await self.clients.get_by_uid(db, client_uid)
        if not client:
            return None
        api_key, api_key_hash = issue_client_api_key()
        client.api_key_hash = api_key_hash
        if payload.activate:
            client.status = "active"
        await db.flush()
        await db.refresh(client)
        return {**client_to_dict(client), "api_key": api_key}

    async def list_jobs(self, db: AsyncSession, *, offset: int = 0, limit: int = 100) -> list[dict]:
        jobs = await self.jobs.list_for_client(db, None, offset=offset, limit=limit)
        return [job_to_dict(job) for job in jobs]

    async def list_webhook_deliveries(self, db: AsyncSession, *, offset: int = 0, limit: int = 100) -> list[dict]:
        deliveries = await self.deliveries.list_deliveries(db, offset=offset, limit=limit)
        return [delivery_to_dict(delivery) for delivery in deliveries]

    async def retry_delivery(self, db: AsyncSession, delivery_uid: str) -> dict | None:
        delivery = await self.deliveries.get_by_uid(db, delivery_uid)
        if not delivery:
            return None
        delivery.status = "pending"
        delivery.error_code = None
        delivery.error_message = None
        delivery.next_retry_at = None
        await db.flush()
        await db.refresh(delivery)
        return delivery_to_dict(delivery)


admin_service = AdminService()
