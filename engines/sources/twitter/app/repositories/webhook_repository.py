from typing import Any
from uuid import uuid4

from app.core.database import execute
from app.repositories.job_repository import json_dump, utc_now


class WebhookRepository:
    def create_delivery(
        self,
        *,
        delivery_uid: str,
        client_id: str | None,
        job_id: str,
        event: str,
        callback_url: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        now = utc_now()
        delivery_id = str(uuid4())
        execute(
            """
            INSERT INTO twitter_webhook_deliveries (
                id, delivery_uid, client_id, job_id, event, callback_url,
                payload, status, attempt_count, max_attempts, created_at, updated_at
            )
            VALUES (
                CAST(:id AS uuid), :delivery_uid, CAST(:client_id AS uuid),
                CAST(:job_id AS uuid), :event, :callback_url,
                CAST(:payload AS jsonb), :status, :attempt_count,
                :max_attempts, CAST(:created_at AS timestamp),
                CAST(:updated_at AS timestamp)
            )
            """,
            {
                "id": delivery_id,
                "delivery_uid": delivery_uid,
                "client_id": client_id,
                "job_id": job_id,
                "event": event,
                "callback_url": callback_url,
                "payload": json_dump(payload),
                "status": "pending",
                "attempt_count": 0,
                "max_attempts": 5,
                "created_at": now,
                "updated_at": now,
            },
        )
        return {"id": delivery_id, "delivery_uid": delivery_uid, "status": "pending"}
