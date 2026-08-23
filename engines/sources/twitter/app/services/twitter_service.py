import asyncio
import json
import logging
import re
import time
from typing import Any

from twscrape import API, gather

from app.core.config import settings
from app.services.adaptive_comments import (
    evaluate,
    load_snapshot,
    save_snapshot,
    should_stop_adaptive,
)


logger = logging.getLogger("uvicorn.error")
DISCOVERY_TOTAL_TIMEOUT_SECONDS = 120.0
DISCOVERY_MIN_QUERY_TIMEOUT_SECONDS = 30.0
DISCOVERY_MAX_QUERY_TIMEOUT_SECONDS = 75.0
DISCOVERY_TIMEOUT_SECONDS_PER_CANDIDATE = 0.2

SEMANTIC_QUERY_ALIASES: dict[str, tuple[str, ...]] = {
    "karhutla": (
        "kebakaran hutan dan lahan",
        "kebakaran hutan",
        "kebakaran lahan",
    ),
    "kebakaran hutan dan lahan": (
        "karhutla",
        "kebakaran hutan",
        "kebakaran lahan",
    ),
}


_MANAGED_OPERATOR_PATTERN = re.compile(
    r"(?<!\S)(?:lang|since|until):[^\s)]+|(?<!\S)-filter:(?:retweets|replies)(?=\s|\)|$)",
    re.IGNORECASE,
)
_FROM_OPERATOR_PATTERN = re.compile(r"(?<![\w-])from:([0-9A-Za-z_]+)", re.IGNORECASE)
_BOOLEAN_SYNTAX_PATTERN = re.compile(r"\b(?:AND|OR|NOT)\b|[()]", re.IGNORECASE)


def _without_managed_operators(keyword: str) -> str:
    return re.sub(r"\s+", " ", _MANAGED_OPERATOR_PATTERN.sub(" ", keyword)).strip()


def _source_constraint(keyword: str) -> str:
    accounts = list(
        dict.fromkeys(match.casefold() for match in _FROM_OPERATOR_PATTERN.findall(keyword))
    )
    if not accounts:
        return ""
    operators = [f"from:{account}" for account in accounts]
    return operators[0] if len(operators) == 1 else f"({' OR '.join(operators)})"


def _intent_phrases(keyword: str) -> list[str]:
    without_managed = _without_managed_operators(keyword)
    quoted = [
        re.sub(r"\s+", " ", match).strip()
        for match in re.findall(r'["\u201c\u201d]([^"\u201c\u201d]+)["\u201c\u201d]', without_managed)
    ]
    quoted = [phrase for phrase in quoted if phrase and not _FROM_OPERATOR_PATTERN.search(phrase)]

    lexical = _FROM_OPERATOR_PATTERN.sub(" ", without_managed)
    lexical = re.sub(r'["\u201c\u201d]', " ", lexical)
    lexical = re.sub(r"\b(?:AND|OR|NOT)\b", " ", lexical, flags=re.IGNORECASE)
    lexical = lexical.replace("(", " ").replace(")", " ")
    lexical = re.sub(r"\s+", " ", lexical).strip()

    phrases: list[str] = []
    for phrase in [*quoted, lexical]:
        normalized = phrase.casefold()
        if not phrase or normalized in {item.casefold() for item in phrases}:
            continue
        phrases.append(phrase)
    return phrases


def _primary_intent_phrase(keyword: str) -> str:
    phrases = _intent_phrases(keyword)
    if not phrases:
        return ""
    # Boolean API queries put the canonical/full phrase first. Prefer it over
    # one-word aliases, while natural input remains unchanged.
    multi_word = next((phrase for phrase in phrases if len(phrase.split()) >= 2), None)
    return multi_word or phrases[0]


def _with_source_constraint(term: str, constraint: str) -> str:
    if not constraint or _FROM_OPERATOR_PATTERN.search(term):
        return term
    return f"{term} {constraint}"


def original_keyword_phrase(keyword: str) -> str:
    return _primary_intent_phrase(keyword)


def twitter_discovery_queries(
    keyword: str,
    lang: str = "id",
    since: str | None = None,
    until: str | None = None,
) -> list[str]:
    raw_query = _without_managed_operators(keyword)
    raw_phrase = re.sub(r"\s+", " ", original_keyword_phrase(keyword)).strip(' "')
    if not raw_phrase:
        return []
    normalized_phrase = raw_phrase.casefold()
    compact_hashtag = re.sub(r"[^0-9A-Za-z_]+", "", raw_phrase).casefold()
    tokens = re.findall(r"[0-9A-Za-z_]+", raw_phrase)
    source_constraint = _source_constraint(raw_query)
    has_query_syntax = bool(
        _BOOLEAN_SYNTAX_PATTERN.search(raw_query) or _FROM_OPERATOR_PATTERN.search(raw_query)
    )
    discovery_terms = [raw_query if has_query_syntax else raw_phrase]
    if has_query_syntax:
        discovery_terms.append(_with_source_constraint(raw_phrase, source_constraint))
    if compact_hashtag:
        discovery_terms.append(_with_source_constraint(f"#{compact_hashtag}", source_constraint))
    if len(tokens) >= 2 and not has_query_syntax:
        discovery_terms.append(f'"{raw_phrase}"')
    aliases = [
        _with_source_constraint(alias, source_constraint)
        for alias in SEMANTIC_QUERY_ALIASES.get(normalized_phrase, ())[:3]
    ]

    # X SearchTimeline still expects the legacy Indonesian language code `in`.
    # `lang:id` is accepted syntactically but has repeatedly produced empty
    # timelines for queries that have visible results in the X web search.
    search_lang = "in" if lang.lower() in {"id", "in"} else lang.lower()
    operators = [f"lang:{search_lang}"]
    if since:
        operators.append(f"since:{since}")
    if until:
        operators.append(f"until:{until}")
    operators.extend(["-filter:retweets", "-filter:replies"])
    strict_suffix = " ".join(operators)
    relaxed_suffix = "-filter:retweets -filter:replies"
    queries: list[str] = []
    for term in discovery_terms:
        queries.append(f"{term} {strict_suffix}")
        # Date and language operators are provider-side optimizations only. The
        # API normalizer validates language, relevance, and date before data is
        # persisted, so this fallback is safe and recovers SearchTimeline false
        # negatives without changing the requested report window.
        queries.append(f"{term} {relaxed_suffix}")
    if aliases:
        alias_expression = aliases[0] if len(aliases) == 1 else f"({' OR '.join(aliases)})"
        queries.append(f"{alias_expression} {strict_suffix}")
        queries.append(f"{alias_expression} {relaxed_suffix}")
    return list(dict.fromkeys(queries))


def bounded_query_budgets(limit: int, query_count: int) -> list[int]:
    maximum = max(1, int(limit))
    active_queries = max(1, min(int(query_count), maximum))
    base = maximum // active_queries
    remainder = maximum % active_queries
    return [base + (1 if index < remainder else 0) for index in range(active_queries)]


def discovery_query_timeout_seconds(limit: int) -> float:
    """Give larger discovery pools enough time to consume SearchTimeline pages."""
    requested = max(1, int(limit))
    return min(
        DISCOVERY_MAX_QUERY_TIMEOUT_SECONDS,
        max(
            DISCOVERY_MIN_QUERY_TIMEOUT_SECONDS,
            15.0 + requested * DISCOVERY_TIMEOUT_SECONDS_PER_CANDIDATE,
        ),
    )


def tweet_identities(tweet: Any) -> set[str]:
    identities: set[str] = set()
    if isinstance(tweet, dict):
        for key in ("id_str", "id", "url"):
            value = tweet.get(key)
            if value is not None and str(value).strip():
                identities.add(f"{key}:{value}")
    else:
        for key in ("id_str", "id", "url"):
            value = getattr(tweet, key, None)
            if value is not None and str(value).strip():
                identities.add(f"{key}:{value}")
    return identities or {f"object:{id(tweet)}"}


def object_to_dict(obj: Any) -> dict[str, Any]:
    """
    Convert object dari twscrape menjadi dict.
    Dibuat aman karena object bisa memakai dict(), model_dump(), atau json().
    """
    if obj is None:
        return {}

    if isinstance(obj, dict):
        return obj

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
        candidate_queries = twitter_discovery_queries(keyword, lang, since, until)
        collected: list[Any] = []
        seen: set[str] = set()
        query_funnel: list[dict[str, Any]] = []
        started_at = time.monotonic()
        for query in candidate_queries:
            query_started_at = time.monotonic()
            remaining_seconds = DISCOVERY_TOTAL_TIMEOUT_SECONDS - (
                time.monotonic() - started_at
            )
            if remaining_seconds <= 0:
                break
            budget = max(1, limit - len(collected))
            timeout_seconds = min(discovery_query_timeout_seconds(budget), remaining_seconds)
            timed_out = False
            try:
                tweets = await asyncio.wait_for(
                    self._search_query(query, budget, product),
                    timeout=timeout_seconds,
                )
            except TimeoutError:
                tweets = []
                timed_out = True
            duplicates = 0
            unique_added = 0
            # Each query is a progressive fallback. Giving it the remaining
            # budget allows a working query to finish the collection at once,
            # instead of spending the account quota on every variant.
            for tweet in tweets[:budget]:
                identities = tweet_identities(tweet)
                if identities & seen:
                    duplicates += 1
                    continue
                seen.update(identities)
                collected.append(tweet)
                unique_added += 1
                if len(collected) >= limit:
                    break
            query_funnel.append(
                {
                    "query": query,
                    "budget": budget,
                    "raw": len(tweets),
                    "unique_added": unique_added,
                    "duplicates": duplicates,
                    "timed_out": timed_out,
                    "duration_ms": round((time.monotonic() - query_started_at) * 1000, 2),
                }
            )
            # A SearchTimeline timeout normally means the single account pool
            # is cooling down. Further variants would wait on the same queue and
            # cannot produce candidates, so fail fast with the candidates that
            # were already collected.
            if timed_out:
                break
            if len(collected) >= limit:
                break
        logger.info(
            "twitter_general_discovery %s",
            json.dumps(
                {
                    "keyword": original_keyword_phrase(keyword),
                    "requested_pool": limit,
                    "queries": query_funnel,
                    "merged_unique": len(collected),
                    "duplicates": sum(item["duplicates"] for item in query_funnel),
                    "duration_ms": round((time.monotonic() - started_at) * 1000, 2),
                },
                ensure_ascii=False,
            ),
        )
        return [object_to_dict(tweet) for tweet in collected[:limit]]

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
