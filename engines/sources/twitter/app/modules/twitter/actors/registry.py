from dataclasses import asdict, dataclass
from typing import Any


@dataclass(frozen=True)
class ActorDefinition:
    actor_id: str
    name: str
    description: str
    input_schema: dict[str, Any]
    output_schema: dict[str, Any]
    allowed_fields: list[str]
    supported_modes: list[str]
    recommended_mode: str
    default_limit: int | None
    max_limit: int | None
    min_gap_seconds: int
    max_concurrent: int
    cache_ttl_seconds: int
    is_active: bool = True
    category: str = "twitter"

    def public_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["actor"] = data.pop("actor_id")
        return data


TWEET_FIELDS = [
    "tweet_id",
    "conversation_id",
    "url",
    "content",
    "lang",
    "author.user_id",
    "author.username",
    "author.display_name",
    "author.verified",
    "author.followers_count",
    "stats.like_count",
    "stats.reply_count",
    "stats.retweet_count",
    "stats.quote_count",
    "stats.view_count",
    "media",
    "hashtags",
    "mentions",
    "created_at",
    "scraped_at",
    "raw",
]

PROFILE_FIELDS = [
    "user_id",
    "username",
    "display_name",
    "description",
    "location",
    "url",
    "profile_image_url",
    "banner_url",
    "verified",
    "followers_count",
    "following_count",
    "statuses_count",
    "created_at",
    "scraped_at",
    "raw",
]

TREND_FIELDS = [
    "name",
    "url",
    "tweet_count",
    "category",
    "scraped_at",
    "raw",
]


ACTOR_REGISTRY: dict[str, ActorDefinition] = {
    "twitter_search_tweets": ActorDefinition(
        actor_id="twitter_search_tweets",
        name="Twitter Search Tweets",
        description="Scrape tweets by keyword/search query using twscrape search.",
        input_schema={
            "keyword": {"type": "string", "required": True},
            "lang": {"type": "string", "required": False, "default": "id"},
            "limit": {"type": "integer", "required": False, "default": 20, "min": 1, "max": 500},
            "product": {"type": "enum", "required": False, "default": "Latest", "values": ["Latest", "Top", "Media"]},
            "since": {"type": "string", "required": False, "format": "date"},
            "until": {"type": "string", "required": False, "format": "date"},
            "session_concurrency": {"type": "integer", "required": False, "default": 1, "min": 1, "max": 5},
            "use_all_sessions": {"type": "boolean", "required": False, "default": False},
            "search_scope": {"type": "enum", "required": False, "default": "strict", "values": ["strict", "broad"]},
            "query_variants": {"type": "array", "required": False, "max_items": 8, "items": {"type": "string"}},
            "unique_candidate_target": {"type": "integer", "required": False, "default": 300, "min": 1, "max": 500},
            "new_candidate_target": {"type": "integer", "required": False, "default": 300, "min": 0, "max": 500},
            "exclude_post_ids": {"type": "array", "required": False, "max_items": 1000, "items": {"type": "string"}},
            "continuation": {"type": "object", "required": False},
        },
        output_schema={"type": "tweet_list"},
        allowed_fields=TWEET_FIELDS,
        supported_modes=["sync", "async"],
        recommended_mode="async",
        default_limit=20,
        max_limit=500,
        min_gap_seconds=10,
        max_concurrent=1,
        cache_ttl_seconds=300,
    ),
    "twitter_profile": ActorDefinition(
        actor_id="twitter_profile",
        name="Twitter Profile",
        description="Scrape X/Twitter profile by username.",
        input_schema={"username": {"type": "string", "required": True}},
        output_schema={"type": "profile"},
        allowed_fields=PROFILE_FIELDS,
        supported_modes=["sync", "async"],
        recommended_mode="sync",
        default_limit=1,
        max_limit=1,
        min_gap_seconds=3,
        max_concurrent=3,
        cache_ttl_seconds=600,
    ),
    "twitter_tweet_detail": ActorDefinition(
        actor_id="twitter_tweet_detail",
        name="Twitter Tweet Detail",
        description="Scrape one tweet detail by tweet_id.",
        input_schema={"tweet_id": {"type": "string", "required": True}},
        output_schema={"type": "tweet_detail"},
        allowed_fields=TWEET_FIELDS,
        supported_modes=["sync", "async"],
        recommended_mode="sync",
        default_limit=1,
        max_limit=1,
        min_gap_seconds=3,
        max_concurrent=2,
        cache_ttl_seconds=600,
    ),
    "twitter_tweet_replies": ActorDefinition(
        actor_id="twitter_tweet_replies",
        name="Twitter Tweet Replies",
        description="Scrape replies/comments from a tweet.",
        input_schema={
            "tweet_id": {"type": "string", "required": True},
            "limit": {"type": "integer", "required": False, "default": 20, "min": 1, "max": 500},
        },
        output_schema={"type": "reply_list"},
        allowed_fields=[
            "parent_tweet_id",
            "reply_tweet_id",
            "content",
            "author.user_id",
            "author.username",
            "author.display_name",
            "stats.like_count",
            "stats.reply_count",
            "stats.retweet_count",
            "created_at",
            "scraped_at",
            "raw",
        ],
        supported_modes=["sync", "async"],
        recommended_mode="async",
        default_limit=20,
        max_limit=500,
        min_gap_seconds=15,
        max_concurrent=1,
        cache_ttl_seconds=300,
    ),
    "twitter_user_tweets": ActorDefinition(
        actor_id="twitter_user_tweets",
        name="Twitter User Tweets",
        description="Scrape tweets from a specific username timeline.",
        input_schema={
            "username": {"type": "string", "required": True},
            "limit": {"type": "integer", "required": False, "default": 20, "min": 1, "max": 500},
        },
        output_schema={"type": "tweet_list"},
        allowed_fields=TWEET_FIELDS,
        supported_modes=["sync", "async"],
        recommended_mode="async",
        default_limit=20,
        max_limit=500,
        min_gap_seconds=10,
        max_concurrent=1,
        cache_ttl_seconds=300,
    ),
    "twitter_user_media": ActorDefinition(
        actor_id="twitter_user_media",
        name="Twitter User Media",
        description="Scrape media tweets from a specific username.",
        input_schema={
            "username": {"type": "string", "required": True},
            "limit": {"type": "integer", "required": False, "default": 20, "min": 1, "max": 500},
        },
        output_schema={"type": "tweet_list"},
        allowed_fields=TWEET_FIELDS,
        supported_modes=["sync", "async"],
        recommended_mode="async",
        default_limit=20,
        max_limit=500,
        min_gap_seconds=10,
        max_concurrent=1,
        cache_ttl_seconds=300,
    ),
    "twitter_followers": ActorDefinition(
        actor_id="twitter_followers",
        name="Twitter Followers",
        description="Scrape followers from a user profile.",
        input_schema={
            "username": {"type": "string", "required": True},
            "limit": {"type": "integer", "required": False, "default": 20, "min": 1, "max": 500},
        },
        output_schema={"type": "profile_list"},
        allowed_fields=PROFILE_FIELDS,
        supported_modes=["async"],
        recommended_mode="async",
        default_limit=20,
        max_limit=500,
        min_gap_seconds=30,
        max_concurrent=1,
        cache_ttl_seconds=600,
    ),
    "twitter_following": ActorDefinition(
        actor_id="twitter_following",
        name="Twitter Following",
        description="Scrape following accounts from a user profile.",
        input_schema={
            "username": {"type": "string", "required": True},
            "limit": {"type": "integer", "required": False, "default": 20, "min": 1, "max": 500},
        },
        output_schema={"type": "profile_list"},
        allowed_fields=PROFILE_FIELDS,
        supported_modes=["async"],
        recommended_mode="async",
        default_limit=20,
        max_limit=500,
        min_gap_seconds=30,
        max_concurrent=1,
        cache_ttl_seconds=600,
    ),
    "twitter_retweeters": ActorDefinition(
        actor_id="twitter_retweeters",
        name="Twitter Retweeters",
        description="Scrape accounts that retweeted a tweet.",
        input_schema={
            "tweet_id": {"type": "string", "required": True},
            "limit": {"type": "integer", "required": False, "default": 20, "min": 1, "max": 500},
        },
        output_schema={"type": "profile_list"},
        allowed_fields=PROFILE_FIELDS,
        supported_modes=["async"],
        recommended_mode="async",
        default_limit=20,
        max_limit=500,
        min_gap_seconds=30,
        max_concurrent=1,
        cache_ttl_seconds=600,
    ),
    "twitter_trends": ActorDefinition(
        actor_id="twitter_trends",
        name="Twitter Trends",
        description="Scrape X/Twitter trends category.",
        input_schema={
            "category": {"type": "enum", "required": False, "default": "news", "values": ["trending", "news", "sport", "entertainment"]},
            "limit": {"type": "integer", "required": False, "default": 20, "min": 1, "max": 100},
        },
        output_schema={"type": "trend_list"},
        allowed_fields=TREND_FIELDS,
        supported_modes=["sync", "async"],
        recommended_mode="sync",
        default_limit=20,
        max_limit=100,
        min_gap_seconds=10,
        max_concurrent=2,
        cache_ttl_seconds=300,
    ),
}


def list_actors() -> list[ActorDefinition]:
    return list(ACTOR_REGISTRY.values())


def get_actor(actor_id: str) -> ActorDefinition | None:
    return ACTOR_REGISTRY.get(actor_id)
