import json
from typing import Any

from twscrape import API, gather

from app.core.config import settings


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
        query = " ".join(query_parts)

        if product in ["Top", "Media"]:
            tweets = await gather(
                self.api.search(
                    query,
                    limit=limit,
                    kv={"product": product}
                )
            )
        else:
            tweets = await gather(
                self.api.search(
                    query,
                    limit=limit
                )
            )

        return [object_to_dict(tweet) for tweet in tweets]

    async def get_profile(self, username: str) -> dict[str, Any] | None:
        user = await self.api.user_by_login(username)

        if not user:
            return None

        return object_to_dict(user)

    async def get_tweet_replies(
        self,
        tweet_id: str,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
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
