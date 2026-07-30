from datetime import datetime
from typing import Any

from pydantic import BaseModel


class WebhookEndpointOut(BaseModel):
    endpoint_uid: str
    url: str
    status: str
    is_default: bool
    verify_challenge: str | None
    verified_at: datetime | None


class WebhookDeliveryOut(BaseModel):
    delivery_uid: str
    event: str
    callback_url: str
    payload: dict[str, Any]
    status: str
    http_status: int | None
    attempt_count: int
    max_attempts: int
    next_retry_at: datetime | None
    error_code: str | None
    error_message: str | None
