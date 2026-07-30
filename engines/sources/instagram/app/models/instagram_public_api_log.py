from datetime import datetime
from typing import Any

from sqlalchemy import BigInteger, DateTime, ForeignKey, Integer, JSON, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database import Base


class InstagramPublicApiLog(Base):
    __tablename__ = "instagram_public_api_logs"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    request_uid: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    client_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("instagram_api_clients.id"))
    job_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("instagram_scrape_jobs.id"))
    method: Mapped[str] = mapped_column(Text, nullable=False)
    path: Mapped[str] = mapped_column(Text, nullable=False)
    status_code: Mapped[int | None] = mapped_column(Integer)
    ip_address: Mapped[str | None] = mapped_column(Text)
    user_agent: Mapped[str | None] = mapped_column(Text)
    request_body: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    response_body: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    error_code: Mapped[str | None] = mapped_column(Text)
    error_message: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
