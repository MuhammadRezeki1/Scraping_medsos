from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Integer, JSON, Numeric, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.infrastructure.database import Base
from app.models.mixins import TimestampMixin


class InstagramScrapeJob(TimestampMixin, Base):
    __tablename__ = "instagram_scrape_jobs"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    job_uid: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    client_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("instagram_api_clients.id"), nullable=False)
    webhook_endpoint_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("instagram_webhook_endpoints.id"))
    actor: Mapped[str] = mapped_column(Text, nullable=False)
    canonical_actor: Mapped[str] = mapped_column(Text, nullable=False)
    mode: Mapped[str] = mapped_column(Text, nullable=False, default="async")
    status: Mapped[str] = mapped_column(Text, nullable=False, default="queued")
    params: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    requested_fields: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    callback_url: Mapped[str | None] = mapped_column(Text)
    cache_key: Mapped[str | None] = mapped_column(Text)
    cache_hit: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    source_job_uid: Mapped[str | None] = mapped_column(Text)
    celery_task_id: Mapped[str | None] = mapped_column(Text)
    queue_name: Mapped[str] = mapped_column(Text, nullable=False, default="instagram_public")
    progress_total: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    progress_current: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    progress_percentage: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False, default=0)
    error_code: Mapped[str | None] = mapped_column(Text)
    error_message: Mapped[str | None] = mapped_column(Text)
    error_details: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    results = relationship("InstagramScrapeResult", back_populates="job")
