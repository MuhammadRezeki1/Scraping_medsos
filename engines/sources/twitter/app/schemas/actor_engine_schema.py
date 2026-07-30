from typing import Literal

from pydantic import BaseModel, Field, HttpUrl


class ActorRunRequest(BaseModel):
    actor: str = Field(..., examples=["twitter_search_tweets"])
    mode: Literal["sync", "async"] = "async"
    params: dict = Field(default_factory=dict)
    fields: list[str] = Field(default_factory=list)
    callback_url: HttpUrl | None = None


class ApiResponse(BaseModel):
    success: bool
    message: str | None = None
    data: dict | list | None = None
