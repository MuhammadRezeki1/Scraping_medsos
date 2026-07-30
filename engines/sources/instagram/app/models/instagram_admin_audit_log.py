from datetime import datetime
from typing import Any

from sqlalchemy import BigInteger, DateTime, JSON, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database import Base


class InstagramAdminAuditLog(Base):
    __tablename__ = "instagram_admin_audit_logs"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    audit_uid: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    admin_identifier: Mapped[str | None] = mapped_column(Text)
    action: Mapped[str] = mapped_column(Text, nullable=False)
    target_type: Mapped[str | None] = mapped_column(Text)
    target_uid: Mapped[str | None] = mapped_column(Text)
    metadata_: Mapped[dict[str, Any]] = mapped_column("metadata", JSON, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
