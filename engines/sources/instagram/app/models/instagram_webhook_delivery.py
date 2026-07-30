from datetime import datetime
from typing import Any

from sqlalchemy import BigInteger, DateTime, ForeignKey, Integer, JSON, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database import Base
from app.models.mixins import TimestampMixin


class InstagramWebhookDelivery(TimestampMixin, Base):
    __tablename__ = "instagram_webhook_deliveries"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    delivery_uid: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    client_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("instagram_api_clients.id"), nullable=False)
    job_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("instagram_scrape_jobs.id"), nullable=False)
    webhook_endpoint_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("instagram_webhook_endpoints.id"))
    event: Mapped[str] = mapped_column(Text, nullable=False)
    callback_url: Mapped[str] = mapped_column(Text, nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="pending")
    http_status: Mapped[int | None] = mapped_column(Integer)
    response_body: Mapped[str | None] = mapped_column(Text)
    attempt_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    next_retry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error_code: Mapped[str | None] = mapped_column(Text)
    error_message: Mapped[str | None] = mapped_column(Text)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
