from typing import Any

from app.models.instagram_actor_catalog import InstagramActorCatalog
from app.models.instagram_api_client import InstagramApiClient
from app.models.instagram_scrape_job import InstagramScrapeJob
from app.models.instagram_scrape_result import InstagramScrapeResult
from app.models.instagram_webhook_delivery import InstagramWebhookDelivery
from app.models.instagram_webhook_endpoint import InstagramWebhookEndpoint

COMMENT_ACTORS = {
    "post_comments",
    "post_comments_only",
    "post_comments_with_replies",
    "reels_comments",
    "reels_comments_with_replies",
}

MEDIA_ACTORS = {"post_stats", "post_detail", "reels_stats", "reels_detail"}


def actor_to_dict(actor: InstagramActorCatalog) -> dict:
    optional_params = list(actor.optional_params)
    default_fields = list(actor.default_fields)
    description = actor.description

    comment_actor_fields = [
        "summary.returned_comments",
        "summary.returned_replies",
        "comments[].comment_id",
        "comments[].text",
        "comments[].author.username",
        "comments[].like_count",
        "comments[].reply_count",
        "comments[].replies",
    ]

    if actor.actor_id in {"post_comments", "post_comments_only", "post_comments_with_replies"}:
        optional_params = [name for name in optional_params if name != "include_replies"]
        if "max_replies_per_comment" not in optional_params:
            optional_params.append("max_replies_per_comment")
        if actor.actor_id == "post_comments_only":
            optional_params = [name for name in optional_params if name != "max_replies_per_comment"]
        default_fields = ["post.post_id", "post.url", "post.like_count", "post.comment_count", *comment_actor_fields]
        description = description or "Mengambil komentar postingan Instagram."

    if actor.actor_id in {"reels_comments", "reels_comments_with_replies"}:
        optional_params = [name for name in optional_params if name != "include_replies"]
        if actor.actor_id == "reels_comments_with_replies" and "max_replies_per_comment" not in optional_params:
            optional_params.append("max_replies_per_comment")
        default_fields = [
            "reel.reel_id",
            "reel.url",
            "reel.like_count",
            "reel.comment_count",
            "reel.view_count",
            "reel.play_count",
            *comment_actor_fields,
        ]
        description = description or "Mengambil komentar Reels Instagram."

    return {
        "actor_id": actor.actor_id,
        "canonical_actor_id": actor.canonical_actor_id,
        "name": actor.name,
        "description": description,
        "category": actor.category,
        "required_params": actor.required_params,
        "optional_params": optional_params,
        "default_fields": default_fields,
        "min_gap_seconds": actor.min_gap_seconds,
        "max_concurrent": actor.max_concurrent,
        "cache_ttl_seconds": actor.cache_ttl_seconds,
    }


def client_to_dict(client: InstagramApiClient) -> dict:
    return {
        "client_uid": client.client_uid,
        "name": client.name,
        "status": client.status,
        "scopes": client.scopes,
        "rate_limit_per_minute": client.rate_limit_per_minute,
        "max_jobs_per_hour": client.max_jobs_per_hour,
        "max_concurrent_jobs": client.max_concurrent_jobs,
        "priority_weight": client.priority_weight,
        "metadata": client.metadata_,
        "last_used_at": client.last_used_at,
        "created_at": client.created_at,
        "updated_at": client.updated_at,
    }


def webhook_to_dict(endpoint: InstagramWebhookEndpoint) -> dict:
    return {
        "endpoint_uid": endpoint.endpoint_uid,
        "url": endpoint.url,
        "status": endpoint.status,
        "is_default": endpoint.is_default,
        "verify_challenge": endpoint.verify_challenge,
        "verified_at": endpoint.verified_at,
        "created_at": endpoint.created_at,
        "updated_at": endpoint.updated_at,
    }


def job_to_dict(job: InstagramScrapeJob) -> dict:
    error = None
    if job.error_code or job.error_message:
        error = {
            "code": job.error_code,
            "message": job.error_message,
        }

    return {
        "job_uid": job.job_uid,
        "actor": job.actor,
        "canonical_actor": job.canonical_actor,
        "mode": job.mode,
        "status": job.status,
        "progress": {
            "total": job.progress_total,
            "current": job.progress_current,
            "percentage": job.progress_percentage,
        },
        "error": error,
        "timestamps": {
            "created_at": job.created_at,
            "started_at": job.started_at,
            "finished_at": job.finished_at,
        },
    }


def result_to_dict(result: InstagramScrapeResult) -> dict:
    return {
        "result_uid": result.result_uid,
        "actor": result.actor,
        "item_type": result.item_type,
        "item": _clean_result_item(result.actor, result.mapped_item, result.raw_item),
        "timestamps": {
            "created_at": result.created_at,
        },
    }


def normalize_result_item(actor: str, item: Any) -> Any:
    if not isinstance(item, dict):
        return item
    if actor in COMMENT_ACTORS or _looks_like_comment_result(item):
        return _clean_comment_result(actor, item)
    if actor in MEDIA_ACTORS:
        return _clean_media_result(actor, item)
    if actor == "profile_summary":
        return _clean_profile_summary(actor, item)
    if actor == "profile_posts":
        return _clean_profile_posts(actor, item)
    if actor in {"hashtag_search", "keyword_search"}:
        return _clean_search_result(actor, item)
    if actor == "post_likes":
        return _clean_likes_result(actor, item)
    if isinstance(item.get("data"), dict):
        return normalize_result_item(actor, item["data"])
    if isinstance(item.get("profile"), dict):
        return normalize_result_item(actor, item["profile"])
    return item


def delivery_to_dict(delivery: InstagramWebhookDelivery) -> dict:
    return {
        "delivery_uid": delivery.delivery_uid,
        "event": delivery.event,
        "callback_url": delivery.callback_url,
        "payload": delivery.payload,
        "status": delivery.status,
        "http_status": delivery.http_status,
        "attempt_count": delivery.attempt_count,
        "max_attempts": delivery.max_attempts,
        "next_retry_at": delivery.next_retry_at,
        "error_code": delivery.error_code,
        "error_message": delivery.error_message,
        "created_at": delivery.created_at,
        "updated_at": delivery.updated_at,
    }


def _clean_result_item(actor: str, mapped_item: Any, raw_item: Any) -> Any:
    source = mapped_item if isinstance(mapped_item, dict) else {}
    raw = raw_item if isinstance(raw_item, dict) else {}

    return normalize_result_item(actor, source or raw)


def _looks_like_comment_result(item: dict[str, Any]) -> bool:
    return any(key in item for key in ("comments", "items", "latestComments")) and (
        "post" in item or "reel" in item or "summary" in item
    )


def _clean_media_result(actor: str, item: dict[str, Any]) -> dict[str, Any]:
    is_reel = _is_reel_media(actor, item)
    media_key = "reel" if is_reel else "post"
    return {
        "actor": actor,
        "type": "reel_stats" if is_reel else "post_stats",
        media_key: _clean_media_payload(item, media_key),
        "scraped_at": item.get("scraped_at"),
    }


def _clean_profile_summary(actor: str, item: dict[str, Any]) -> dict[str, Any]:
    if item.get("type") == "profile_summary" and isinstance(item.get("profile"), dict):
        return item
    recent_posts = item.get("recent_posts") if isinstance(item.get("recent_posts"), list) else []
    return {
        "actor": actor,
        "type": "profile_summary",
        "profile": {
            "user_id": item.get("user_id") or item.get("id", ""),
            "username": item.get("username", ""),
            "full_name": item.get("full_name") or item.get("fullName", ""),
            "biography": item.get("biography") or item.get("bio", ""),
            "external_url": item.get("external_url", ""),
            "category": item.get("category", ""),
            "is_verified": bool(item.get("is_verified") or item.get("verified", False)),
            "is_private": bool(item.get("is_private") or item.get("private", False)),
            "is_business": bool(item.get("is_business") or item.get("is_business_account", False)),
            "profile_pic_url": item.get("profile_pic_url", ""),
            "profile_pic_url_hd": item.get("profile_pic_url_hd", ""),
        },
        "statistics": {
            "followers_count": _int_value(item.get("followers") or item.get("followers_count") or item.get("followersCount")),
            "following_count": _int_value(item.get("following") or item.get("following_count") or item.get("followsCount")),
            "posts_count": _int_value(item.get("posts_count") or item.get("media_count") or item.get("postsCount")),
        },
        "engagement": item.get("engagement_summary") or {},
        "recent_posts": [_clean_post_item(post) for post in recent_posts if isinstance(post, dict)],
        "scraped_at": item.get("scraped_at"),
        "success": bool(item.get("success", True)),
        "error": item.get("error") or None,
    }


def _clean_profile_posts(actor: str, item: dict[str, Any]) -> dict[str, Any]:
    if item.get("type") == "profile_posts" and isinstance(item.get("profile"), dict):
        return item
    posts = item.get("posts") if isinstance(item.get("posts"), list) else []
    return {
        "actor": actor,
        "type": "profile_posts",
        "profile": {
            "username": item.get("username", ""),
        },
        "date_range": {
            "from": item.get("date_from"),
            "to": item.get("date_to"),
        },
        "summary": {
            "returned_posts": _int_value(item.get("total_posts"), len(posts)),
        },
        "posts": [_clean_post_item(post) for post in posts if isinstance(post, dict)],
        "scraped_at": item.get("scraped_at"),
        "success": bool(item.get("success", True)),
        "error": item.get("error") or None,
    }


def _clean_search_result(actor: str, item: dict[str, Any]) -> dict[str, Any]:
    posts = item.get("posts") if isinstance(item.get("posts"), list) else []
    raw_query = item.get("query", "")
    if isinstance(raw_query, dict):
        raw_query = raw_query.get("keyword") or raw_query.get("hashtag") or ""
    query: dict[str, Any] = {"keyword": raw_query}
    if actor == "hashtag_search":
        query = {"hashtag": item.get("hashtag") or str(raw_query).lstrip("#")}

    payload = {
        "actor": actor,
        "type": actor,
        "query": query,
        "summary": {
            "returned_posts": _int_value(item.get("total_fetched"), len(posts)),
            "method": item.get("method", ""),
        },
        "posts": [_clean_post_item(post) for post in posts if isinstance(post, dict)],
        "scraped_at": item.get("scraped_at"),
        "success": bool(item.get("success", True)),
        "error": item.get("error") or None,
        "message": item.get("message") or None,
        "match_status": item.get("match_status") or None,
        "error_type": item.get("error_type") or None,
        "source_health": item.get("source_health") if isinstance(item.get("source_health"), list) else [],
        "session_parallel": (
            item.get("session_parallel")
            if isinstance(item.get("session_parallel"), dict)
            else None
        ),
        "dedupeDiagnostics": (
            item.get("dedupeDiagnostics")
            if isinstance(item.get("dedupeDiagnostics"), dict)
            else None
        ),
    }
    if actor == "hashtag_search":
        payload["summary"].update(
            {
                "media_count": _int_value(item.get("media_count")),
                "top_count": _int_value(item.get("top_count")),
                "recent_count": _int_value(item.get("recent_count")),
            }
        )
        payload["related_hashtags"] = _clean_suggestion_list(item.get("related_hashtags"))
    else:
        payload["searched_sources"] = _clean_suggestion_list(item.get("searched_sources"))
        payload["retrieval_architecture"] = item.get("retrieval_architecture", "")
        payload["media_accounts_found"] = _clean_suggestion_list(item.get("media_accounts_found"))
        payload["retrieval_layers"] = item.get("retrieval_layers", [])
        payload["confidence_score"] = item.get("confidence_score", 0)
    return payload


def _clean_likes_result(actor: str, item: dict[str, Any]) -> dict[str, Any]:
    likers = item.get("likers") if isinstance(item.get("likers"), list) else []
    return {
        "actor": actor,
        "type": "post_likes",
        "post": {
            "post_id": item.get("media_id") or item.get("id") or item.get("shortcode"),
            "shortcode": item.get("shortcode") or item.get("shortCode"),
            "url": item.get("url") or item.get("inputUrl"),
            "owner": {"username": item.get("owner_username") or item.get("ownerUsername", "")},
            "like_count": _int_value(item.get("likes_count") or item.get("likesCount")),
        },
        "summary": {
            "returned_likers": _int_value(item.get("likers_fetched"), len(likers)),
            "method": item.get("method", ""),
            "mode": item.get("likers_mode", ""),
        },
        "likers": [_clean_liker(liker) for liker in likers if isinstance(liker, dict)],
        "scraped_at": item.get("scraped_at"),
        "error": item.get("error") or None,
    }


def _clean_comment_result(actor: str, item: dict[str, Any]) -> dict[str, Any]:
    is_reel = _is_reel_comment(actor, item)
    media_key = "reel" if is_reel else "post"
    comments = item.get("comments") or item.get("items") or item.get("latestComments") or []
    comments = [_clean_comment(comment) for comment in comments if isinstance(comment, dict)]

    summary = item.get("summary") if isinstance(item.get("summary"), dict) else {}
    returned_replies = summary.get("returned_replies")
    if returned_replies is None:
        returned_replies = sum(len(comment.get("replies", [])) for comment in comments)

    return {
        "actor": actor,
        "type": "reel_comments" if is_reel else "post_comments",
        media_key: _clean_media_payload(item, media_key),
        "summary": {
            "requested_comments": summary.get("requested_comments", item.get("comments_count", len(comments))),
            "returned_comments": summary.get("returned_comments", len(comments)),
            "returned_replies": returned_replies,
            "has_replies": summary.get("has_replies", any(bool(comment.get("replies")) for comment in comments)),
            "fetch_note": summary.get("fetch_note", item.get("comment_fetch_note", "")),
        },
        "comments": comments,
        "adaptive_retrieval": item.get("adaptive_retrieval"),
        "comment_ranking": item.get("comment_ranking"),
        "ai_sentiment_ready": bool(item.get("ai_sentiment_ready", comments)),
        "scraped_at": item.get("scraped_at"),
    }


def _clean_comment(comment: dict[str, Any]) -> dict[str, Any]:
    author = comment.get("author") if isinstance(comment.get("author"), dict) else {}
    replies = [_clean_comment(reply) for reply in comment.get("replies", []) if isinstance(reply, dict)]
    payload = {
        "comment_id": comment.get("comment_id") or comment.get("id"),
        "text": comment.get("text", ""),
        "author": {
            "user_id": author.get("user_id") or comment.get("owner_id", ""),
            "username": author.get("username") or comment.get("username", ""),
            "full_name": author.get("full_name") or comment.get("full_name", ""),
            "profile_pic_url": author.get("profile_pic_url") or comment.get("profile_pic_url", ""),
        },
        "like_count": comment.get("like_count", 0),
        "reply_count": comment.get("reply_count", len(replies)),
        "created_at": comment.get("created_at"),
        "created_at_iso": comment.get("created_at_iso"),
        "replies": replies,
    }
    if comment.get("is_reply"):
        payload["is_reply"] = True
    if comment.get("parent_comment_id"):
        payload["parent_comment_id"] = comment["parent_comment_id"]
    for key in (
        "ranking_score",
        "sample_type",
        "comment_key",
        "pinned",
        "is_pinned",
        "creator_reply",
        "is_creator_reply",
        "verified",
        "is_verified",
        "adaptive_retrieval",
    ):
        if key in comment:
            payload[key] = comment[key]
    return payload


def _clean_post_item(post: dict[str, Any]) -> dict[str, Any]:
    owner = post.get("owner") if isinstance(post.get("owner"), dict) else {}
    comments = post.get("comments") if isinstance(post.get("comments"), list) else []
    comment_count = post.get("comment_count") or post.get("commentsCount")
    payload = {
        "post_id": post.get("post_id") or post.get("media_id") or post.get("id"),
        "shortcode": post.get("shortcode") or post.get("shortCode"),
        "url": post.get("url") or post.get("inputUrl"),
        "caption": post.get("caption", ""),
        "media_type": post.get("media_type") or post.get("type", "UNKNOWN"),
        "product_type": post.get("product_type") or post.get("productType", ""),
        "like_count": _int_value(post.get("like_count") or post.get("likes") or post.get("likesCount")),
        "comment_count": _int_value(comment_count, len(comments)),
        "view_count": _int_value(post.get("view_count") or post.get("views") or post.get("videoViewCount")),
        "play_count": _int_value(post.get("play_count") or post.get("videoPlayCount")),
        "taken_at": post.get("taken_at"),
        "taken_at_iso": post.get("taken_at_iso") or post.get("timestamp"),
        "thumbnail_url": post.get("thumbnail_url") or post.get("displayUrl"),
        "is_video": bool(post.get("is_video", False)),
        "owner": {
            "user_id": owner.get("user_id") or post.get("owner_id") or post.get("ownerId", ""),
            "username": owner.get("username") or post.get("owner_username") or post.get("ownerUsername", ""),
            "full_name": owner.get("full_name") or post.get("owner_full_name") or post.get("ownerFullName", ""),
            "is_verified": bool(owner.get("is_verified") or post.get("owner_is_verified", False)),
            "profile_pic_url": owner.get("profile_pic_url") or post.get("owner_profile_pic_url", ""),
        },
    }
    if post.get("rank") is not None:
        payload["rank"] = post.get("rank")
    if post.get("source"):
        payload["source"] = post.get("source")
    if isinstance(post.get("hashtags"), list):
        payload["hashtags"] = post["hashtags"]
    if isinstance(post.get("mentions"), list):
        payload["mentions"] = post["mentions"]
    if comments:
        payload["comments"] = [_clean_comment(comment) for comment in comments if isinstance(comment, dict)]
    return payload


def _clean_liker(liker: dict[str, Any]) -> dict[str, Any]:
    return {
        "user_id": liker.get("user_id") or liker.get("pk") or liker.get("id", ""),
        "username": liker.get("username", ""),
        "full_name": liker.get("full_name", ""),
        "is_verified": bool(liker.get("is_verified", False)),
        "profile_pic_url": liker.get("profile_pic_url", ""),
    }


def _clean_suggestion_list(value: Any) -> list:
    if not isinstance(value, list):
        return []
    cleaned = []
    for item in value:
        if isinstance(item, dict):
            cleaned.append({key: item[key] for key in item.keys() if key not in {"raw", "debug"}})
        else:
            cleaned.append(item)
    return cleaned


def _clean_media_payload(item: dict[str, Any], media_key: str) -> dict[str, Any]:
    media = item.get(media_key)
    if not isinstance(media, dict):
        fallback_key = "post" if media_key == "reel" else "reel"
        media = item.get(fallback_key) if isinstance(item.get(fallback_key), dict) else item

    media_id = media.get(f"{media_key}_id") or media.get("post_id") or media.get("reel_id") or media.get("media_id") or media.get("id")
    return {
        f"{media_key}_id": media_id,
        "shortcode": media.get("shortcode") or media.get("shortCode"),
        "url": media.get("url") or media.get("inputUrl"),
        "caption": media.get("caption", ""),
        "media_type": media.get("media_type") or media.get("type", "UNKNOWN"),
        "product_type": media.get("product_type") or media.get("productType", ""),
        "like_count": media.get("like_count", media.get("likes_count", media.get("likesCount", 0))),
        "comment_count": media.get("comment_count", media.get("comments_count", media.get("commentsCount", 0))),
        "reply_count": media.get("reply_count", media.get("replies_count", 0)),
        "view_count": media.get("view_count", media.get("video_views", media.get("videoViewCount", 0))),
        "play_count": media.get("play_count", media.get("video_play_count", media.get("videoPlayCount", 0))),
        "share_count": media.get("share_count", media.get("shares_count", 0)),
        "save_count": media.get("save_count", media.get("saves_count", 0)),
        "owner": _clean_owner(media),
    }


def _clean_owner(media: dict[str, Any]) -> dict[str, Any]:
    owner = media.get("owner") if isinstance(media.get("owner"), dict) else {}
    return {
        "user_id": owner.get("user_id") or media.get("owner_id") or media.get("ownerId", ""),
        "username": owner.get("username") or media.get("owner_username") or media.get("ownerUsername", ""),
        "full_name": owner.get("full_name") or media.get("owner_full_name") or media.get("ownerFullName", ""),
    }


def _is_reel_comment(actor: str, item: dict[str, Any]) -> bool:
    media = item.get("reel") if isinstance(item.get("reel"), dict) else item
    url = str(media.get("url") or media.get("inputUrl") or item.get("url") or "")
    if actor.startswith("reels"):
        return True
    if actor.startswith("post"):
        return False
    return item.get("type") == "reel_comments" or "/reel/" in url


def _is_reel_media(actor: str, item: dict[str, Any]) -> bool:
    media = item.get("reel") if isinstance(item.get("reel"), dict) else item
    url = str(media.get("url") or media.get("inputUrl") or item.get("url") or "")
    if actor.startswith("reels"):
        return True
    if actor.startswith("post"):
        return False
    return "/reel/" in url or media.get("product_type") == "clips" or media.get("productType") == "clips"


def _int_value(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default
