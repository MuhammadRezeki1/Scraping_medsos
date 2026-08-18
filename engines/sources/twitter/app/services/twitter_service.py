import json
from typing import Any

from twscrape import API, gather

from app.core.config import settings
from app.services.adaptive_comments import (
    evaluate,
    load_snapshot,
    save_snapshot,
    should_stop_adaptive,
)


def object_to_dict(obj: Any) -> dict[str, Any]:
    """
    Convert object dari twscrape menjadi dict.
    Dibuat aman karena object bisa memakai dict(), model_dump(), atau json().
    """
    if obj is None:
        return {}

    if hasattr(obj, "model_dump"):
        try:
            return obj.model_dump(mode="json")
        except TypeError:
            return obj.model_dump()

    if hasattr(obj, "dict"):
        return obj.dict()

    if hasattr(obj, "json"):
        return json.loads(obj.json())

    return obj.__dict__


class TwitterService:
    def __init__(self):
        self.api = API(settings.TWITTER_DB_PATH)

    async def search_tweets(
        self,
        keyword: str,
        lang: str = "id",
        limit: int = 20,
        product: str = "Latest",
        since: str | None = None,
        until: str | None = None,
    ) -> list[dict[str, Any]]:
        # X Search still uses the legacy language code "in" for Indonesian.
        # Using BCP-47 "id" silently returns stale/irrelevant search results.
        search_lang = "in" if lang.lower() == "id" else lang
        query_parts = [keyword, f"lang:{search_lang}"]
        if since:
            query_parts.append(f"since:{since}")
        if until:
            query_parts.append(f"until:{until}")
        dated_query = " ".join(query_parts)
        date_only_query = " ".join(
            part
            for part in [
                keyword,
                f"since:{since}" if since else None,
                f"until:{until}" if until else None,
            ]
            if part
        )
        # SearchTimeline occasionally returns an empty page for a valid query
        # when language/date operators are combined. Retry progressively broader
        # upstream queries; the API normalizer still enforces the requested date,
        # language, relevance, and result limit before persisting any post.
        candidate_queries = list(dict.fromkeys([dated_query, date_only_query, keyword]))
        for query in candidate_queries:
            tweets = await self._search_query(query, limit, product)
            if tweets:
                return [object_to_dict(tweet) for tweet in tweets[:limit]]
        return []

    async def _search_query(
        self,
        query: str,
        limit: int,
        product: str,
    ) -> list[Any]:
        if product in ["Top", "Media"]:
            return await gather(
                self.api.search(
                    query,
                    limit=limit,
                    kv={"product": product},
                )
            )
        return await gather(self.api.search(query, limit=limit))

    async def get_profile(self, username: str) -> dict[str, Any] | None:
        user = await self.api.user_by_login(username)

        if not user:
            return None

        return object_to_dict(user)

    async def get_tweet_replies(
        self,
        tweet_id: str,
        limit: int = 20,
        adaptive: bool = False,
        batch_size: int = 20,
        confidence_threshold: float = 0.92,
    ) -> list[dict[str, Any]]:
        if adaptive:
            maximum = max(1, int(limit))
            batch_size = 20
            snapshot = load_snapshot(settings.TWITTER_DB_PATH, tweet_id)
            previous_top_keys = list(snapshot.get("top_keys") or [])
            replies = [
                item
                for item in snapshot.get("representative_comments") or []
                if isinstance(item, dict)
            ][:maximum]
            seen = {str(item.get("id") or item.get("id_str") or "") for item in replies}
            state: dict[str, Any] = {}
            fetched = 0
            batch_count = 0
            evaluated_count = 0
            stop_reason = "source_exhausted"
            stream = self.api.tweet_replies(int(tweet_id), limit=maximum)
            async for reply in stream:
                if len(replies) >= maximum:
                    stop_reason = "candidate_limit_reached"
                    break
                item = object_to_dict(reply)
                key = str(item.get("id") or item.get("id_str") or "")
                if key and key in seen:
                    continue
                if key:
                    seen.add(key)
                replies.append(item)
                fetched += 1
                if fetched % batch_size != 0 and fetched < maximum:
                    continue
                batch_count += 1
                state = evaluate(
                    replies,
                    previous_top_keys=previous_top_keys,
                    max_total=maximum,
                    batch_count=batch_count,
                )
                evaluated_count = len(replies)
                previous_top_keys = list(state.get("top_keys") or [])
                save_snapshot(
                    settings.TWITTER_DB_PATH,
                    tweet_id,
                    {
                        "top_keys": state.get("top_keys", []),
                        "representative_comments": state.get("top_comments", []),
                        "confidence_score": state.get("confidence_score", 0),
                        "coverage": state.get("coverage", 0),
                        "retrieval_stage": batch_count,
                    },
                )
                if should_stop_adaptive(
                    state,
                    confidence_threshold=confidence_threshold,
                    batch_count=batch_count,
                ):
                    stop_reason = "confidence_reached"
                    break
                if len(replies) >= maximum:
                    stop_reason = "candidate_limit_reached"
                    break
            if len(replies) != evaluated_count:
                # The provider may exhaust the stream before filling a complete
                # 20-item batch. Evaluate that final partial batch so coverage,
                # confidence, and the representative sample describe everything
                # actually fetched instead of only the previous full batch.
                batch_count = max(1, batch_count + 1)
                state = evaluate(
                    replies,
                    previous_top_keys=previous_top_keys,
                    max_total=maximum,
                    batch_count=batch_count,
                )
                previous_top_keys = list(state.get("top_keys") or [])
            if not state:
                batch_count = max(1, batch_count)
                state = evaluate(
                    replies,
                    previous_top_keys=list(snapshot.get("top_keys") or []),
                    max_total=maximum,
                    batch_count=batch_count,
                )
            selected = list(state.get("top_comments") or [])[:10]
            metadata = {
                "confidence_score": state.get("confidence_score", 0),
                "coverage": state.get("coverage", 0),
                "top10_stability": state.get("top10_stability", 0),
                "retrieval_stage": batch_count,
                "batch_count": batch_count,
                "batch_size": batch_size,
                "maximum": maximum,
                "fetched_this_run": fetched,
                "quality_count": state.get("quality_count", 0),
                "quality_rejected": state.get("quality_rejected", {}),
                "candidate_count": len(replies),
                "duplicate_count": int(
                    (state.get("quality_rejected") or {}).get("duplicate", 0)
                ),
                "early_stop": stop_reason in {"source_exhausted", "confidence_reached"},
                "stop_reason": stop_reason,
                "incremental_refresh": bool(snapshot),
            }
            for item in selected:
                item["adaptive_retrieval"] = metadata
            save_snapshot(
                settings.TWITTER_DB_PATH,
                tweet_id,
                {
                    "top_keys": state.get("top_keys", []),
                    "representative_comments": selected,
                    "confidence_score": state.get("confidence_score", 0),
                    "coverage": state.get("coverage", 0),
                    "retrieval_stage": batch_count,
                },
            )
            return selected
        replies = await gather(
            self.api.tweet_replies(
                int(tweet_id),
                limit=limit
            )
        )

        return [object_to_dict(reply) for reply in replies]

    async def get_tweet_detail(self, tweet_id: str) -> dict[str, Any] | None:
        tweet = await self.api.tweet_details(int(tweet_id))

        if not tweet:
            return None

        return object_to_dict(tweet)

    async def get_user_tweets(
        self,
        username: str,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        user = await self.api.user_by_login(username)

        if not user:
            return []

        tweets = await gather(
            self.api.user_tweets(
                user.id,
                limit=limit
            )
        )

        return [object_to_dict(tweet) for tweet in tweets]

    async def get_user_media(
        self,
        username: str,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        user = await self.api.user_by_login(username)

        if not user:
            return []

        tweets = await gather(
            self.api.user_media(
                user.id,
                limit=limit
            )
        )

        return [object_to_dict(tweet) for tweet in tweets]

    async def get_followers(
        self,
        username: str,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        user = await self.api.user_by_login(username)

        if not user:
            return []

        users = await gather(
            self.api.followers(
                user.id,
                limit=limit
            )
        )

        return [object_to_dict(item) for item in users]

    async def get_following(
        self,
        username: str,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        user = await self.api.user_by_login(username)

        if not user:
            return []

        users = await gather(
            self.api.following(
                user.id,
                limit=limit
            )
        )

        return [object_to_dict(item) for item in users]

    async def get_retweeters(
        self,
        tweet_id: str,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        users = await gather(
            self.api.retweeters(
                int(tweet_id),
                limit=limit
            )
        )

        return [object_to_dict(item) for item in users]

    async def get_trends(
        self,
        category: str = "news",
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        trends = await gather(
            self.api.trends(
                category,
                limit=limit
            )
        )

        return [object_to_dict(item) for item in trends]
