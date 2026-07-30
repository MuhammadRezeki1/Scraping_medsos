from datetime import datetime
from typing import Any

from sqlalchemy import BigInteger, DateTime, Integer, JSON, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.infrastructure.database import Base
from app.models.mixins import TimestampMixin


class InstagramApiClient(TimestampMixin, Base):
    __tablename__ = "instagram_api_clients"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    client_uid: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    api_key_hash: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="pending")
    scopes: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    rate_limit_per_minute: Mapped[int] = mapped_column(Integer, nullable=False, default=60)
    max_jobs_per_hour: Mapped[int] = mapped_column(Integer, nullable=False, default=20)
    max_concurrent_jobs: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    priority_weight: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    metadata_: Mapped[dict[str, Any]] = mapped_column("metadata", JSON, nullable=False, default=dict)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    webhook_endpoints = relationship("InstagramWebhookEndpoint", back_populates="client")
