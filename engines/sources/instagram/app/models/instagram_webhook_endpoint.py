from datetime import datetime
from typing import Any

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, JSON, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.infrastructure.database import Base
from app.models.mixins import TimestampMixin


class InstagramWebhookEndpoint(TimestampMixin, Base):
    __tablename__ = "instagram_webhook_endpoints"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    endpoint_uid: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    client_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("instagram_api_clients.id"), nullable=False)
    url: Mapped[str] = mapped_column(Text, nullable=False)
    secret_encrypted: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="unverified")
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    verify_challenge: Mapped[str | None] = mapped_column(Text)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    metadata_: Mapped[dict[str, Any]] = mapped_column("metadata", JSON, nullable=False, default=dict)

    client = relationship("InstagramApiClient", back_populates="webhook_endpoints")
