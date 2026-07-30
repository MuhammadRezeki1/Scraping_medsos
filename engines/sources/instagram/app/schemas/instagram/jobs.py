from datetime import datetime
from decimal import Decimal
from typing import Any

from pydantic import BaseModel


class JobOut(BaseModel):
    job_uid: str
    actor: str
    canonical_actor: str
    mode: str
    status: str
    params: dict[str, Any]
    requested_fields: list[str]
    progress_total: int
    progress_current: int
    progress_percentage: Decimal
    error_code: str | None
    error_message: str | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


class ResultOut(BaseModel):
    result_uid: str
    actor: str
    item_type: str
    external_id: str | None
    url: str | None
    author_username: str | None
    raw_item: dict[str, Any]
    mapped_item: dict[str, Any]
    scraped_at: datetime
