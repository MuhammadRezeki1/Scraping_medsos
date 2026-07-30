from typing import Literal

from pydantic import BaseModel, Field


class TwitterSearchRequest(BaseModel):
    keyword: str = Field(..., examples=["prabowo"])
    lang: str = Field(default="id", examples=["id"])
    limit: int = Field(default=20, ge=1, le=500)
    product: Literal["Latest", "Top", "Media"] = "Latest"


class TwitterProfileRequest(BaseModel):
    username: str = Field(..., examples=["xdevelopers"])


class TweetRepliesRequest(BaseModel):
    tweet_id: str = Field(..., examples=["1234567890123456789"])
    limit: int = Field(default=20, ge=1, le=500)


class TweetDetailRequest(BaseModel):
    tweet_id: str = Field(..., examples=["1234567890123456789"])
