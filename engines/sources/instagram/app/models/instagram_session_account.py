from datetime import datetime
from typing import Any

from sqlalchemy import BigInteger, DateTime, Integer, JSON, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database import Base
from app.models.mixins import TimestampMixin


class InstagramSessionAccount(TimestampMixin, Base):
    __tablename__ = "instagram_session_accounts"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    session_uid: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    label: Mapped[str] = mapped_column(Text, nullable=False)
    username: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="active")
    cookie_storage_path: Mapped[str | None] = mapped_column(Text)
    cookie_encrypted: Mapped[str | None] = mapped_column(Text)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cooldown_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    failure_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    success_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    metadata_: Mapped[dict[str, Any]] = mapped_column("metadata", JSON, nullable=False, default=dict)
