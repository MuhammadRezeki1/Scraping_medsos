from typing import Any

from pydantic import BaseModel, Field, HttpUrl


class ClientCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    scopes: list[str] = Field(default_factory=lambda: ["ACTORS:RUN", "JOBS:READ", "WEBHOOKS:RECEIVE"])
    rate_limit_per_minute: int = Field(default=60, ge=1)
    max_jobs_per_hour: int = Field(default=20, ge=1)
    max_concurrent_jobs: int = Field(default=1, ge=1)
    priority_weight: int = Field(default=1, ge=1)
    metadata: dict[str, Any] = Field(default_factory=dict)


class WebhookEndpointCreate(BaseModel):
    url: HttpUrl
    is_default: bool = True
    secret: str | None = Field(default=None, min_length=8)
    metadata: dict[str, Any] = Field(default_factory=dict)


class CredentialIssue(BaseModel):
    activate: bool = True


class VerifyWebhookEndpoint(BaseModel):
    verify_challenge: str | None = None
