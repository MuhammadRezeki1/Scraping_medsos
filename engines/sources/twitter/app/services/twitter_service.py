import asyncio
import json
import logging
import re
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from app.services.twscrape_compat import install_twscrape_xclid_compatibility

install_twscrape_xclid_compatibility()

from twscrape import API, gather

from app.core.config import settings
from app.services.adaptive_comments import (
    evaluate,
    load_snapshot,
    save_snapshot,
    should_stop_adaptive,
)


logger = logging.getLogger("uvicorn.error")
DISCOVERY_TOTAL_TIMEOUT_SECONDS = 180.0
DISCOVERY_QUERY_TIMEOUT_SECONDS = 60.0

SEMANTIC_QUERY_ALIASES: dict[str, tuple[str, ...]] = {
    "demonstrasi": ("demo",),
    "demo": ("demonstrasi",),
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
    "perampasan": ("perampas", "merampas", "dirampas", "rampas"),
    "perampas": ("perampasan", "merampas", "dirampas", "rampas"),
    "merampas": ("perampasan", "perampas", "dirampas", "rampas"),
    "dirampas": ("perampasan", "perampas", "merampas", "rampas"),
}


_MANAGED_OPERATOR_PATTERN = re.compile(
    r"(?<!\S)(?:lang|since|until):[^\s)]+|(?<!\S)-filter:(?:retweets|replies)(?=\s|\)|$)",
    re.IGNORECASE,
)
_FROM_OPERATOR_PATTERN = re.compile(r"(?<![\w-])from:([0-9A-Za-z_]+)", re.IGNORECASE)
_BOOLEAN_SYNTAX_PATTERN = re.compile(r"\b(?:AND|OR|NOT)\b|[()]", re.IGNORECASE)


@dataclass(frozen=True)
class TwitterQueryIntent:
    kind: str
    phrase: str
    concept_groups: tuple[tuple[str, ...], ...]


@dataclass(frozen=True)
class TwitterDiscoveryQuery:
    stage: str
    variant: str
    query: str


@dataclass(frozen=True)
class TwitterSearchResult:
    items: list[dict[str, Any]]
    diagnostics: dict[str, Any]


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


def _normalized_words(value: str) -> list[str]:
    return re.findall(r"[0-9a-z_]+", value.casefold())


def _unique_phrases(values: list[str] | tuple[str, ...]) -> tuple[str, ...]:
    unique: list[str] = []
    seen: set[str] = set()
    for value in values:
        normalized = " ".join(_normalized_words(value))
        if not normalized or normalized in seen:
            continue
        seen.add(normalized)
        unique.append(normalized)
    return tuple(unique)


def _looks_like_person_phrase(phrase: str) -> bool:
    raw_tokens = phrase.strip().split()
    if not 2 <= len(raw_tokens) <= 5:
        return False
    if any(len(token) >= 2 and token.isupper() for token in raw_tokens):
        return False
    return all(re.fullmatch(r"[A-Z][A-Za-z.\-']*", token) for token in raw_tokens)


def resolve_twitter_query_intent(keyword: str) -> TwitterQueryIntent:
    phrase = original_keyword_phrase(keyword).strip()
    words = _normalized_words(phrase)
    if not words:
        return TwitterQueryIntent("SINGLE_TOPIC", "", ())

    normalized_phrase = " ".join(words)
    if set(words) == {"ruu", "perampasan", "aset"} and len(words) == 3:
        return TwitterQueryIntent(
            "MULTI_CONCEPT",
            phrase,
            (
                ("ruu",),
                (
                    "perampasan aset",
                    "perampasan",
                    "perampas",
                    "merampas",
                    "dirampas",
                    "rampas aset",
                ),
            ),
        )
    direct_aliases = SEMANTIC_QUERY_ALIASES.get(normalized_phrase, ())
    if len(words) == 1 or direct_aliases:
        return TwitterQueryIntent(
            "SINGLE_TOPIC",
            phrase,
            (_unique_phrases([normalized_phrase, *direct_aliases]),),
        )

    # This mirrors the API's conservative title-case entity evidence. A known
    # topic prefix wins first, so `Karhutla Riau` remains topic + place.
    semantic_prefix: tuple[str, tuple[str, ...]] | None = None
    for candidate, aliases in sorted(
        SEMANTIC_QUERY_ALIASES.items(),
        key=lambda item: len(_normalized_words(item[0])),
        reverse=True,
    ):
        prefix_words = _normalized_words(candidate)
        if words[: len(prefix_words)] == prefix_words and len(words) > len(prefix_words):
            semantic_prefix = (candidate, aliases)
            break

    if semantic_prefix is None and _looks_like_person_phrase(phrase):
        return TwitterQueryIntent(
            "SINGLE_ENTITY",
            phrase,
            (_unique_phrases([normalized_phrase]),),
        )

    groups: list[tuple[str, ...]] = []
    consumed = 0
    if semantic_prefix is not None:
        candidate, aliases = semantic_prefix
        groups.append(_unique_phrases([candidate, *aliases]))
        consumed = len(_normalized_words(candidate))
    groups.extend(
        _unique_phrases([word, *SEMANTIC_QUERY_ALIASES.get(word, ())])
        for word in words[consumed:]
    )
    return TwitterQueryIntent("MULTI_CONCEPT", phrase, tuple(groups))


def _quoted(value: str) -> str:
    return f'"{value.replace(chr(34), " ").strip()}"'


def _concept_expression(group: tuple[str, ...]) -> str:
    terms = [_quoted(term) for term in group]
    return terms[0] if len(terms) == 1 else f"({' OR '.join(terms)})"


def twitter_discovery_plan(
    keyword: str,
    lang: str = "id",
    since: str | None = None,
    until: str | None = None,
    search_scope: str = "strict",
    query_variants: list[str] | tuple[str, ...] | None = None,
) -> list[TwitterDiscoveryQuery]:
    intent = resolve_twitter_query_intent(keyword)
    if not intent.phrase or not intent.concept_groups:
        return []

    raw_query = _without_managed_operators(keyword)
    source_constraint = _source_constraint(raw_query)
    search_lang = "in" if lang.lower() in {"id", "in"} else lang.lower()
    strict_operators = [f"lang:{search_lang}"]
    if since:
        strict_operators.append(f"since:{since}")
    if until:
        strict_operators.append(f"until:{until}")
    strict_operators.extend(["-filter:retweets", "-filter:replies"])
    suffixes = {
        "STRICT": " ".join(strict_operators),
        "RELAXED": "-filter:retweets -filter:replies",
    }

    exact = _with_source_constraint(_quoted(intent.phrase), source_constraint)
    strict_and = " AND ".join(
        _concept_expression((group[0],)) for group in intent.concept_groups
    )
    strict_and = _with_source_constraint(strict_and, source_constraint)
    alias_and = " AND ".join(_concept_expression(group) for group in intent.concept_groups)
    alias_and = _with_source_constraint(alias_and, source_constraint)
    if _BOOLEAN_SYNTAX_PATTERN.search(raw_query):
        broad = raw_query
    elif intent.kind == "SINGLE_ENTITY" and len(_normalized_words(intent.phrase)) > 1:
        broad = " ".join(_normalized_words(intent.phrase))
    else:
        broad = " OR ".join(_quoted(group[0]) for group in intent.concept_groups)
    broad = _with_source_constraint(broad, source_constraint)

    compact = re.sub(r"[^0-9A-Za-z_]+", "", intent.phrase).casefold()
    stage_terms: list[tuple[str, str]] = [("EXACT", exact)]
    if compact:
        stage_terms.append(
            ("HASHTAG", _with_source_constraint(f"#{compact}", source_constraint))
        )
    if intent.kind == "MULTI_CONCEPT":
        stage_terms.extend([("STRICT_AND", strict_and), ("ALIAS_AND", alias_and)])
    else:
        if alias_and != exact:
            stage_terms.append(("VALIDATED_ALIAS", alias_and))

    compact_variants = [""]
    for group in intent.concept_groups:
        compact_variants = [
            f"{prefix}{''.join(_normalized_words(term))}"
            for prefix in compact_variants
            for term in group
        ][:8]
    for compact_variant in compact_variants:
        if compact_variant and compact_variant != compact:
            stage_terms.append(
                (
                    "HASHTAG_VARIANT",
                    _with_source_constraint(f"#{compact_variant}", source_constraint),
                )
            )

    for raw_variant in query_variants or ():
        variant = _FROM_OPERATOR_PATTERN.sub(" ", _without_managed_operators(str(raw_variant)))
        variant = re.sub(r"\bNOT\b", " ", variant, flags=re.IGNORECASE)
        variant = re.sub(r"[^0-9A-Za-z_#\s\"()\-]+", " ", variant)
        variant = re.sub(r"\s+", " ", variant).strip()[:180]
        if not variant or not tweet_matches_intent({"text": variant}, intent):
            continue
        stage_terms.append(
            ("AI_EXPANSION", _with_source_constraint(variant, source_constraint))
        )

    plan: list[TwitterDiscoveryQuery] = []
    if search_scope.lower() == "broad":
        plan.append(TwitterDiscoveryQuery("BROAD_PRIMARY", "STRICT", f"{broad} {suffixes['STRICT']}"))
    for variant in ("STRICT", "RELAXED"):
        for stage, term in stage_terms:
            plan.append(
                TwitterDiscoveryQuery(stage, variant, f"{term} {suffixes[variant]}")
            )
    if raw_query:
        plan.append(TwitterDiscoveryQuery("RAW_DISCOVERY", "UNFILTERED", raw_query))
    plan.extend(
        TwitterDiscoveryQuery("BROAD_FALLBACK", variant, f"{broad} {suffixes[variant]}")
        for variant in ("STRICT", "RELAXED")
    )
    unique: list[TwitterDiscoveryQuery] = []
    seen: set[str] = set()
    for item in plan:
        if item.query.casefold() in seen:
            continue
        seen.add(item.query.casefold())
        unique.append(item)
    return unique


def twitter_discovery_queries(
    keyword: str,
    lang: str = "id",
    since: str | None = None,
    until: str | None = None,
    search_scope: str = "strict",
) -> list[str]:
    return [
        item.query
        for item in twitter_discovery_plan(keyword, lang, since, until, search_scope)
    ]


def bounded_query_budgets(limit: int, query_count: int) -> list[int]:
    maximum = max(1, int(limit))
    active_queries = max(1, min(int(query_count), maximum))
    base = maximum // active_queries
    remainder = maximum % active_queries
    return [base + (1 if index < remainder else 0) for index in range(active_queries)]


def discovery_query_timeout_seconds(limit: int) -> float:
    """Maximum wait per query; fast provider responses continue immediately."""
    del limit
    return DISCOVERY_QUERY_TIMEOUT_SECONDS


def effective_query_timeout_seconds(limit: int, remaining_seconds: float) -> float:
    return min(discovery_query_timeout_seconds(limit), max(0.0, remaining_seconds))


def _tweet_text(tweet: dict[str, Any]) -> str:
    values = [
        tweet.get("rawContent"),
        tweet.get("fullText"),
        tweet.get("text"),
        tweet.get("content"),
    ]
    hashtags = tweet.get("hashtags")
    if isinstance(hashtags, list):
        values.extend(
            item.get("text") if isinstance(item, dict) else item for item in hashtags
        )
    return " ".join(str(value) for value in values if value)


def _contains_phrase(source: str, phrase: str) -> bool:
    normalized_source = f" {' '.join(_normalized_words(source))} "
    normalized_phrase = " ".join(_normalized_words(phrase))
    return bool(normalized_phrase) and f" {normalized_phrase} " in normalized_source


def tweet_matches_intent(
    tweet: dict[str, Any],
    intent: TwitterQueryIntent,
    search_scope: str = "strict",
) -> bool:
    source = _tweet_text(tweet)
    if search_scope.lower() == "broad" and intent.kind == "SINGLE_ENTITY":
        return all(_contains_phrase(source, word) for word in _normalized_words(intent.phrase))
    if all(
        any(_contains_phrase(source, term) for term in group)
        for group in intent.concept_groups
    ):
        return True

    # Hashtags concatenate every required concept (for example
    # #ruuperampasanaset). Validate the complete compact combination instead
    # of weakening individual required groups to arbitrary substring matches.
    compact_source = "".join(_normalized_words(source))
    compact_variants = [""]
    for group in intent.concept_groups:
        compact_variants = [
            f"{prefix}{''.join(_normalized_words(term))}"
            for prefix in compact_variants
            for term in group
        ][:32]
    return any(
        len(variant) >= 4 and variant in compact_source for variant in compact_variants
    )


def _tweet_datetime(tweet: dict[str, Any]) -> datetime | None:
    value = next(
        (tweet.get(key) for key in ("date", "created_at", "createdAt") if tweet.get(key)),
        None,
    )
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)
    except ValueError:
        return None


def tweet_matches_date(tweet: dict[str, Any], since: str | None, until: str | None) -> bool:
    if not since and not until:
        return True
    observed = _tweet_datetime(tweet)
    if observed is None:
        return False
    if since and observed < datetime.fromisoformat(since).replace(tzinfo=timezone.utc):
        return False
    if until and observed >= datetime.fromisoformat(until).replace(tzinfo=timezone.utc):
        return False
    return True


def _provider_failure_reason(error: Exception) -> str | None:
    message = str(error).casefold()
    if re.search(r"xclid|x web scripts|signing script|transaction.?id", message):
        return "PROVIDER_INCOMPATIBLE"
    if re.search(r"unauthori[sz]ed|login|required|invalid cookie|expired session", message):
        return "SESSION_REQUIRED"
    if re.search(r"rate.?limit|too many requests|\b429\b", message):
        return "RATE_LIMITED"
    if re.search(r"cooldown|locked|no active account|account.*wait", message):
        return "PROVIDER_COOLDOWN"
    return None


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

    async def _queue_cooldown(self, queue: str) -> str | None:
        try:
            stats = await self.api.pool.stats()
            active = int(stats.get("active", 0))
            locked = int(stats.get(f"locked_{queue}", 0))
            if active <= 0 or locked < active:
                return None
            next_available = await self.api.pool.next_available_at(queue)
            return str(next_available or "pending")
        except Exception:
            # Older compatible twscrape builds may not expose queue statistics.
            return None

    async def _search_queue_cooldown(self) -> str | None:
        return await self._queue_cooldown("SearchTimeline")

    async def _candidate_session_lanes(
        self,
        requested_concurrency: int,
        use_all_sessions: bool,
    ) -> int:
        # Keep remaining accounts as provider-managed reserves while one
        # request uses at most two conservative search lanes.
        requested = max(1, min(2, int(requested_concurrency or 1)))
        if not use_all_sessions:
            return requested
        try:
            stats = await self.api.pool.stats()
            active = max(0, int(stats.get("active", 0)))
            return max(1, min(requested, active)) if active > 0 else requested
        except Exception:
            # Compatibility fallback for older twscrape pool implementations.
            return requested

    async def search_tweets(
        self,
        keyword: str,
        lang: str = "id",
        limit: int = 20,
        product: str = "Latest",
        since: str | None = None,
        until: str | None = None,
        search_scope: str = "strict",
        session_concurrency: int = 1,
        use_all_sessions: bool = False,
        query_variants: list[str] | tuple[str, ...] | None = None,
        unique_candidate_target: int = 300,
        new_candidate_target: int = 300,
        exclude_post_ids: list[str] | tuple[str, ...] | None = None,
        continuation: dict[str, Any] | None = None,
    ) -> list[dict[str, Any]]:
        result = await self.search_tweets_with_diagnostics(
            keyword=keyword,
            lang=lang,
            limit=limit,
            product=product,
            since=since,
            until=until,
            search_scope=search_scope,
            session_concurrency=session_concurrency,
            use_all_sessions=use_all_sessions,
            query_variants=query_variants,
            unique_candidate_target=unique_candidate_target,
            new_candidate_target=new_candidate_target,
            exclude_post_ids=exclude_post_ids,
            continuation=continuation,
        )
        return result.items

    async def search_tweets_with_diagnostics(
        self,
        keyword: str,
        lang: str = "id",
        limit: int = 20,
        product: str = "Latest",
        since: str | None = None,
        until: str | None = None,
        search_scope: str = "strict",
        session_concurrency: int = 1,
        use_all_sessions: bool = False,
        query_variants: list[str] | tuple[str, ...] | None = None,
        unique_candidate_target: int = 300,
        new_candidate_target: int = 300,
        exclude_post_ids: list[str] | tuple[str, ...] | None = None,
        continuation: dict[str, Any] | None = None,
    ) -> TwitterSearchResult:
        started_at = time.monotonic()
        intent = resolve_twitter_query_intent(keyword)
        query_plan = twitter_discovery_plan(
            keyword,
            lang,
            since,
            until,
            search_scope,
            query_variants,
        )
        continuation_state = continuation if isinstance(continuation, dict) else {}
        continuation_round = max(0, int(continuation_state.get("round") or 0))
        if query_plan and continuation_round:
            offset = continuation_round % len(query_plan)
            query_plan = [*query_plan[offset:], *query_plan[:offset]]
        cooldown_until = await self._search_queue_cooldown()
        if cooldown_until:
            diagnostics = {
                "rawQuery": original_keyword_phrase(keyword),
                "queryIntent": intent.kind,
                "searchScope": search_scope,
                "conceptGroups": [list(group) for group in intent.concept_groups],
                "queryPlan": [],
                "perQueryTimeoutMs": round(DISCOVERY_QUERY_TIMEOUT_SECONDS * 1000),
                "totalDiscoveryBudgetMs": round(DISCOVERY_TOTAL_TIMEOUT_SECONDS * 1000),
                "rawFetched": 0,
                "normalizedCount": 0,
                "dateRejectedCount": 0,
                "duplicateRejectedCount": 0,
                "termRejectedCount": 0,
                "multiConceptRejectedCount": 0,
                "qualifiedCount": 0,
                "timedOut": False,
                "providerCooldown": True,
                "cooldownUntil": cooldown_until,
                "sourceExhausted": False,
                "stopReason": "PROVIDER_COOLDOWN",
                "durationMs": round((time.monotonic() - started_at) * 1000, 2),
            }
            logger.info(
                "twitter_general_discovery %s",
                json.dumps(diagnostics, ensure_ascii=False),
            )
            return TwitterSearchResult([], diagnostics)

        qualified: list[dict[str, Any]] = []
        excluded = {
            str(value).strip()
            for value in (exclude_post_ids or [])[:1000]
            if str(value).strip()
        }
        seen: set[str] = set()
        for value in excluded:
            seen.update({value, f"id:{value}", f"id_str:{value}", f"url:{value}"})
        query_funnel: list[dict[str, Any]] = []
        total_raw = 0
        total_normalized = 0
        date_rejected = 0
        term_rejected = 0
        duplicate_rejected = 0
        timed_out_count = 0
        provider_reason: str | None = None
        stop_reason: str | None = None
        requested_per_session_limit = max(1, int(limit))
        parallelism = await self._candidate_session_lanes(
            session_concurrency,
            use_all_sessions,
        )
        requested_unique_target = max(1, min(500, int(unique_candidate_target or 300)))
        requested_new_target = max(0, min(500, int(new_candidate_target or 0)))
        aggregate_limit = min(
            requested_per_session_limit * parallelism,
            max(requested_new_target, requested_unique_target - len(excluded), 1),
        )
        safety_cap = max(
            requested_per_session_limit * parallelism,
            min(
                10_000,
                (aggregate_limit + len(excluded)) * max(4, len(query_plan)),
            ),
        )
        query_cursor = 0
        while query_cursor < len(query_plan):
            remaining_seconds = DISCOVERY_TOTAL_TIMEOUT_SECONDS - (
                time.monotonic() - started_at
            )
            if remaining_seconds <= 0:
                stop_reason = "TIME_BUDGET_EXCEEDED"
                break
            remaining_raw_budget = safety_cap - total_raw
            if remaining_raw_budget <= 0:
                stop_reason = "SAFETY_CAP"
                break
            batch = query_plan[query_cursor : query_cursor + parallelism]
            query_cursor += len(batch)
            per_query_budget = max(
                1,
                min(
                    requested_per_session_limit,
                    max(1, remaining_raw_budget // len(batch)),
                ),
            )
            timeout_seconds = effective_query_timeout_seconds(
                per_query_budget,
                remaining_seconds,
            )

            async def execute(planned: TwitterDiscoveryQuery):
                query_started_at = time.monotonic()
                try:
                    tweets = await asyncio.wait_for(
                        self._search_query(planned.query, per_query_budget, product),
                        timeout=timeout_seconds,
                    )
                    return planned, tweets, False, None, query_started_at
                except TimeoutError:
                    return planned, [], True, None, query_started_at
                except Exception as error:
                    reason = _provider_failure_reason(error)
                    if reason is None:
                        raise
                    return planned, [], False, reason, query_started_at

            batch_results = await asyncio.gather(*(execute(planned) for planned in batch))
            for planned, tweets, timed_out, query_reason, query_started_at in batch_results:
                if timed_out:
                    timed_out_count += 1
                if query_reason:
                    provider_reason = query_reason
                duplicates = 0
                unique_added = 0
                query_date_rejected = 0
                query_term_rejected = 0
                query_qualified = 0
                total_raw += len(tweets)
                for tweet in tweets:
                    identities = tweet_identities(tweet)
                    if identities & seen:
                        duplicates += 1
                        duplicate_rejected += 1
                        continue
                    seen.update(identities)
                    unique_added += 1
                    normalized = object_to_dict(tweet)
                    if not normalized:
                        continue
                    total_normalized += 1
                    if not tweet_matches_date(normalized, since, until):
                        date_rejected += 1
                        query_date_rejected += 1
                        continue
                    if not tweet_matches_intent(normalized, intent, search_scope):
                        term_rejected += 1
                        query_term_rejected += 1
                        continue
                    qualified.append(normalized)
                    query_qualified += 1
                    if len(qualified) >= aggregate_limit:
                        break
                query_funnel.append(
                    {
                        "queryStage": planned.stage,
                        "queryVariant": planned.variant,
                        "normalizedQuery": planned.query,
                        "budget": per_query_budget,
                        "perQueryTimeoutMs": round(timeout_seconds * 1000),
                        "remainingBudgetMs": round(max(0, remaining_seconds) * 1000),
                        "rawFetched": len(tweets),
                        "normalizedCount": unique_added,
                        "dateRejectedCount": query_date_rejected,
                        "duplicateRejectedCount": duplicates,
                        "multiConceptRejectedCount": query_term_rejected,
                        "qualifiedCount": query_qualified,
                        "timedOut": timed_out,
                        "providerCooldown": query_reason == "PROVIDER_COOLDOWN",
                        "sourceExhausted": not timed_out and query_reason is None and len(tweets) == 0,
                        "durationMs": round((time.monotonic() - query_started_at) * 1000, 2),
                    }
                )
            if provider_reason in {
                "SESSION_REQUIRED",
                "RATE_LIMITED",
                "PROVIDER_COOLDOWN",
                "PROVIDER_INCOMPATIBLE",
            }:
                break
            if len(qualified) >= aggregate_limit:
                stop_reason = "SUCCESS"
                break
            cooldown_until = await self._search_queue_cooldown()
            if cooldown_until:
                provider_reason = "PROVIDER_COOLDOWN"
                break
            if total_raw >= safety_cap:
                stop_reason = "SAFETY_CAP"
                break

        elapsed = time.monotonic() - started_at
        if provider_reason == "PROVIDER_COOLDOWN" and not cooldown_until:
            cooldown_until = await self._search_queue_cooldown()
        if stop_reason is None:
            if provider_reason:
                stop_reason = provider_reason
            elif elapsed >= DISCOVERY_TOTAL_TIMEOUT_SECONDS:
                stop_reason = "TIME_BUDGET_EXCEEDED"
            elif timed_out_count > 0:
                stop_reason = "SEARCH_TIMEOUT"
            elif qualified:
                stop_reason = "SUCCESS"
            elif query_funnel and all(item["sourceExhausted"] for item in query_funnel):
                stop_reason = "SOURCE_EXHAUSTED"
            else:
                stop_reason = "QUERY_PLAN_EXHAUSTED"

        diagnostics = {
            "rawQuery": original_keyword_phrase(keyword),
            "queryIntent": intent.kind,
            "searchScope": search_scope,
            "conceptGroups": [list(group) for group in intent.concept_groups],
            "queryPlan": query_funnel,
            "sessionConcurrency": parallelism,
            "useAllSessions": bool(use_all_sessions),
            "perSessionCandidateLimit": requested_per_session_limit,
            "aggregateCandidateLimit": aggregate_limit,
            "perQueryTimeoutMs": round(DISCOVERY_QUERY_TIMEOUT_SECONDS * 1000),
            "totalDiscoveryBudgetMs": round(DISCOVERY_TOTAL_TIMEOUT_SECONDS * 1000),
            "rawFetched": total_raw,
            "normalizedCount": total_normalized,
            "dateRejectedCount": date_rejected,
            "duplicateRejectedCount": duplicate_rejected,
            "historicalExcludedCount": len(excluded),
            "newCandidateTarget": requested_new_target,
            "newCandidateCount": len(qualified),
            "uniqueCandidateTarget": requested_unique_target,
            "continuation": continuation_state,
            "termRejectedCount": term_rejected,
            "multiConceptRejectedCount": term_rejected if intent.kind == "MULTI_CONCEPT" else 0,
            "qualifiedCount": len(qualified),
            "timedOut": timed_out_count > 0,
            "providerCooldown": stop_reason == "PROVIDER_COOLDOWN",
            "cooldownUntil": cooldown_until if stop_reason == "PROVIDER_COOLDOWN" else None,
            "sourceExhausted": stop_reason == "SOURCE_EXHAUSTED",
            "stopReason": stop_reason,
            "durationMs": round(elapsed * 1000, 2),
        }
        logger.info(
            "twitter_general_discovery %s",
            json.dumps(diagnostics, ensure_ascii=False),
        )
        return TwitterSearchResult(qualified[:aggregate_limit], diagnostics)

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
        cooldown_until = await self._queue_cooldown("TweetDetail")
        if cooldown_until:
            logger.warning(
                "twitter_reply_queue_cooldown tweet_id=%s cooldown_until=%s",
                tweet_id,
                cooldown_until,
            )
            raise RuntimeError(
                f"PROVIDER_COOLDOWN: Twitter reply queue is locked until {cooldown_until}"
            )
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
