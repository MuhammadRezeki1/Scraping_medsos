from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class TwitterSearchTweetsInput(BaseModel):
    keyword: str = Field(..., min_length=1)
    lang: str = Field(default="id", min_length=1, max_length=12)
    limit: int = Field(default=20, ge=1, le=500)
    product: Literal["Latest", "Top", "Media"] = "Latest"
    since: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    until: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    session_concurrency: int = Field(default=1, ge=1, le=5)
    use_all_sessions: bool = False
    search_scope: Literal["strict", "broad"] = "strict"
    query_variants: list[str] = Field(default_factory=list, max_length=8)
    unique_candidate_target: int = Field(default=300, ge=1, le=500)
    new_candidate_target: int = Field(default=300, ge=0, le=500)
    exclude_post_ids: list[str] = Field(default_factory=list, max_length=1000)
    continuation: dict[str, Any] = Field(default_factory=dict)

    @field_validator("query_variants")
    @classmethod
    def clean_query_variants(cls, values: list[str]) -> list[str]:
        unique: list[str] = []
        seen: set[str] = set()
        for value in values:
            normalized = " ".join(str(value).split()).strip()[:180]
            key = normalized.casefold()
            if not normalized or key in seen:
                continue
            seen.add(key)
            unique.append(normalized)
        return unique


class TwitterProfileInput(BaseModel):
    username: str = Field(..., min_length=1, max_length=150)

    @field_validator("username")
    @classmethod
    def clean_username(cls, value: str) -> str:
        return value.strip().lstrip("@")


class TwitterTweetDetailInput(BaseModel):
    tweet_id: str = Field(..., min_length=1)


class TwitterTweetRepliesInput(BaseModel):
    tweet_id: str = Field(..., min_length=1)
    limit: int = Field(default=20, ge=1, le=500)
    adaptive: bool = True
    batch_size: int = Field(default=20, ge=20, le=20)
    confidence_threshold: float = Field(default=0.92, ge=0.5, le=1.0)


class TwitterUserTweetsInput(BaseModel):
    username: str = Field(..., min_length=1, max_length=150)
    limit: int = Field(default=20, ge=1, le=500)

    @field_validator("username")
    @classmethod
    def clean_username(cls, value: str) -> str:
        return value.strip().lstrip("@")


class TwitterUserMediaInput(TwitterUserTweetsInput):
    pass


class TwitterFollowersInput(TwitterUserTweetsInput):
    pass


class TwitterFollowingInput(TwitterUserTweetsInput):
    pass


class TwitterRetweetersInput(BaseModel):
    tweet_id: str = Field(..., min_length=1)
    limit: int = Field(default=20, ge=1, le=500)


class TwitterTrendsInput(BaseModel):
    category: Literal["trending", "news", "sport", "entertainment"] = "news"
    limit: int = Field(default=20, ge=1, le=100)


ACTOR_INPUT_MODELS = {
    "twitter_search_tweets": TwitterSearchTweetsInput,
    "twitter_profile": TwitterProfileInput,
    "twitter_tweet_detail": TwitterTweetDetailInput,
    "twitter_tweet_replies": TwitterTweetRepliesInput,
    "twitter_user_tweets": TwitterUserTweetsInput,
    "twitter_user_media": TwitterUserMediaInput,
    "twitter_followers": TwitterFollowersInput,
    "twitter_following": TwitterFollowingInput,
    "twitter_retweeters": TwitterRetweetersInput,
    "twitter_trends": TwitterTrendsInput,
}
