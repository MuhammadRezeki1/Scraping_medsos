from datetime import datetime
from typing import Any

from sqlalchemy import BigInteger, DateTime, ForeignKey, JSON, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.infrastructure.database import Base


class InstagramScrapeResult(Base):
    __tablename__ = "instagram_scrape_results"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    result_uid: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    job_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("instagram_scrape_jobs.id"), nullable=False)
    client_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("instagram_api_clients.id"), nullable=False)
    actor: Mapped[str] = mapped_column(Text, nullable=False)
    item_type: Mapped[str] = mapped_column(Text, nullable=False, default="generic")
    external_id: Mapped[str | None] = mapped_column(Text)
    url: Mapped[str | None] = mapped_column(Text)
    author_username: Mapped[str | None] = mapped_column(Text)
    raw_item: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    mapped_item: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    scraped_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    job = relationship("InstagramScrapeJob", back_populates="results")
