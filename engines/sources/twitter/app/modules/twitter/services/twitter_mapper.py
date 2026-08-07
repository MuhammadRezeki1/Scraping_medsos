from datetime import datetime, timezone
from typing import Any


def normalize_result(actor_id: str, raw_item: dict[str, Any]) -> dict[str, Any]:
    if actor_id in {"twitter_profile", "twitter_followers", "twitter_following", "twitter_retweeters"}:
        return normalize_profile(raw_item)
    if actor_id == "twitter_trends":
        return normalize_trend(raw_item)
    if actor_id == "twitter_tweet_replies":
        item = normalize_tweet(raw_item)
        return {
            "parent_tweet_id": _stringify(_first(raw_item, "inReplyToTweetId", "conversationId", "conversation_id")),
            "reply_tweet_id": item["tweet_id"],
            **{key: value for key, value in item.items() if key not in {"tweet_id", "conversation_id", "url", "lang", "media", "hashtags", "mentions"}},
            "ranking_score": _first(raw_item, "ranking_score"),
            "sample_type": _first(raw_item, "sample_type"),
            "adaptive_retrieval": _first(raw_item, "adaptive_retrieval"),
        }
    return normalize_tweet(raw_item)


def normalize_tweet(raw_item: dict[str, Any]) -> dict[str, Any]:
    user = _as_dict(_first(raw_item, "user", "author")) or {}
    tweet_id = _stringify(_first(raw_item, "id", "id_str", "tweet_id"))
    username = _first(user, "username", "screen_name")
    created_at = _isoformat(_first(raw_item, "date", "created_at", "createdAt"))

    return {
        "tweet_id": tweet_id,
        "conversation_id": _stringify(_first(raw_item, "conversationId", "conversation_id")),
        "url": _first(raw_item, "url") or _tweet_url(username, tweet_id),
        "content": _first(raw_item, "rawContent", "fullText", "text", "content"),
        "lang": _first(raw_item, "lang"),
        "author": {
            "user_id": _stringify(_first(user, "id", "id_str", "user_id")),
            "username": username,
            "display_name": _first(user, "displayname", "display_name", "name"),
            "verified": bool(_first(user, "verified", "blue")),
            "followers_count": _first(user, "followersCount", "followers_count"),
        },
        "stats": {
            "like_count": _first(raw_item, "likeCount", "like_count"),
            "reply_count": _first(raw_item, "replyCount", "reply_count"),
            "retweet_count": _first(raw_item, "retweetCount", "retweet_count"),
            "quote_count": _first(raw_item, "quoteCount", "quote_count"),
            "view_count": _first(raw_item, "viewCount", "view_count"),
        },
        "media": _first(raw_item, "media") or [],
        "hashtags": _first(raw_item, "hashtags") or [],
        "mentions": _first(raw_item, "mentionedUsers", "mentions") or [],
        "created_at": created_at,
        "scraped_at": _now(),
        "raw": _json_safe(raw_item),
    }


def normalize_profile(raw_item: dict[str, Any]) -> dict[str, Any]:
    username = _first(raw_item, "username", "screen_name")
    return {
        "user_id": _stringify(_first(raw_item, "id", "id_str", "user_id")),
        "username": username,
        "display_name": _first(raw_item, "displayname", "display_name", "name"),
        "description": _first(raw_item, "rawDescription", "description"),
        "location": _first(raw_item, "location"),
        "url": _first(raw_item, "url") or (f"https://x.com/{username}" if username else None),
        "profile_image_url": _first(raw_item, "profileImageUrl", "profile_image_url"),
        "banner_url": _first(raw_item, "profileBannerUrl", "banner_url"),
        "verified": bool(_first(raw_item, "verified", "blue")),
        "followers_count": _first(raw_item, "followersCount", "followers_count"),
        "following_count": _first(raw_item, "friendsCount", "following_count"),
        "statuses_count": _first(raw_item, "statusesCount", "statuses_count"),
        "created_at": _isoformat(_first(raw_item, "created", "created_at", "createdAt")),
        "scraped_at": _now(),
        "raw": _json_safe(raw_item),
    }


def normalize_trend(raw_item: dict[str, Any]) -> dict[str, Any]:
    name = _first(raw_item, "name", "trend_name", "query")
    return {
        "name": name,
        "url": _first(raw_item, "url") or (f"https://x.com/search?q={name}" if name else None),
        "tweet_count": _first(raw_item, "tweet_count", "tweetCount", "volume"),
        "category": _first(raw_item, "category", "trend_id"),
        "scraped_at": _now(),
        "raw": _json_safe(raw_item),
    }


def infer_item_type(actor_id: str) -> str:
    if actor_id in {"twitter_profile", "twitter_followers", "twitter_following", "twitter_retweeters"}:
        return "profile"
    if actor_id == "twitter_trends":
        return "trend"
    if actor_id == "twitter_tweet_replies":
        return "reply"
    if actor_id == "twitter_tweet_detail":
        return "tweet_detail"
    return "tweet"


def infer_item_uid(actor_id: str, item: dict[str, Any]) -> str | None:
    if actor_id in {"twitter_profile", "twitter_followers", "twitter_following", "twitter_retweeters"}:
        return item.get("user_id") or item.get("username")
    if actor_id == "twitter_trends":
        return item.get("name")
    if actor_id == "twitter_tweet_replies":
        return item.get("reply_tweet_id")
    return item.get("tweet_id")


def _first(data: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        value = data.get(key)
        if value is not None:
            return value
    return None


def _as_dict(value: Any) -> dict[str, Any] | None:
    return value if isinstance(value, dict) else None


def _stringify(value: Any) -> str | None:
    return None if value is None else str(value)


def _tweet_url(username: Any, tweet_id: str | None) -> str | None:
    if not username or not tweet_id:
        return None
    return f"https://x.com/{username}/status/{tweet_id}"


def _isoformat(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.astimezone(timezone.utc).isoformat()
    return str(value)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _json_safe(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_json_safe(item) for item in value]
    if isinstance(value, tuple):
        return [_json_safe(item) for item in value]
    if isinstance(value, datetime):
        return value.astimezone(timezone.utc).isoformat()
    return value
