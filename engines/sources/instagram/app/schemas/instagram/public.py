from typing import Any, Literal

from pydantic import BaseModel, Field


class ActorRunRequest(BaseModel):
    actor: str = Field(min_length=2)
    params: dict[str, Any] = Field(default_factory=dict)
    requested_fields: list[str] = Field(default_factory=list)
    mode: Literal["sync", "async"] = "async"
    callback_url: str | None = None
    webhook_endpoint_id: str | None = None


class ActorCatalogItem(BaseModel):
    actor_id: str
    canonical_actor_id: str
    name: str
    description: str | None = None
    category: str
    required_params: list[str]
    optional_params: list[str]
    default_fields: list[str]
    min_gap_seconds: int
    max_concurrent: int
    cache_ttl_seconds: int
