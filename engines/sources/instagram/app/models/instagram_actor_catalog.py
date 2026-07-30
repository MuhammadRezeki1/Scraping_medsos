from typing import Any

from sqlalchemy import BigInteger, Integer, JSON, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database import Base
from app.models.mixins import TimestampMixin


class InstagramActorCatalog(TimestampMixin, Base):
    __tablename__ = "instagram_actor_catalog"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    actor_id: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    canonical_actor_id: Mapped[str] = mapped_column(Text, nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    category: Mapped[str] = mapped_column(Text, nullable=False, default="general")
    status: Mapped[str] = mapped_column(Text, nullable=False, default="active")
    required_params: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    optional_params: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    default_fields: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    output_schema: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    min_gap_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    max_concurrent: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    cache_ttl_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=300)
    metadata_: Mapped[dict[str, Any]] = mapped_column("metadata", JSON, nullable=False, default=dict)
