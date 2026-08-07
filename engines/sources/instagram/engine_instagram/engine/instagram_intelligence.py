import json
import math
import os
import re
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timezone
from difflib import SequenceMatcher
from pathlib import Path
from time import perf_counter
from typing import Dict, Iterable, List, Optional, Sequence, Tuple
from zoneinfo import ZoneInfo

try:
    from scrapling.parser import Selector as ScraplingSelector
except ImportError:  # Keep ranking usable during a rolling image deployment.
    ScraplingSelector = None


CATEGORY_PRIORITY = {
    "MEDIA_NASIONAL": 100,
    "PEMERINTAH": 95,
    "KEMENTERIAN": 95,
    "BUMN": 90,
    "MEDIA_DAERAH": 90,
    "JURNALIS": 85,
    "PEJABAT": 85,
    "AKADEMISI": 80,
    "ORGANISASI": 75,
    "INFLUENCER": 60,
    "PUBLIC": 30,
    "UNKNOWN": 5,
}

REJECT_TERMS = {
    "affiliate", "giveaway", "diskon", "promo", "checkout", "keranjang kuning",
    "jual murah", "jualan", "kode referral", "quotes", "meme", "open endorse",
}

SEMANTIC_RELEVANCE_THRESHOLD = 0.70

SOURCE_PRIORITY_ORDER = (
    "detikcom", "kompascom", "cnnindonesia", "tempodotco", "tvonenews",
    "metrotv", "liputan6", "kompastv", "beritasatu", "antara.news",
    "infobmkg", "kemenkomdigi", "sekretariat.kabinet", "kemhanri", "puspentni",
)
SOURCE_PRIORITY_INDEX = {
    username: index for index, username in enumerate(SOURCE_PRIORITY_ORDER)
}

OFFICIAL_USERNAME_ALIASES = {
    "antaranewscom": "antara.news",
    "kumparancom": "kumparan",
}


def normalize_text(value: object) -> str:
    """Normalize search text without destroying hashtags, mentions, or numbers."""
    text = unicodedata.normalize("NFKC", str(value or ""))
    text = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", text)
    normalized: List[str] = []
    previous_symbol = ""
    for character in text.lower():
        category = unicodedata.category(character)
        if character.isalnum() or character in {"_", "#", "@"}:
            normalized.append(character)
            previous_symbol = ""
        elif category.startswith("S"):
            # Keep one representative emoji/symbol, but collapse emoji spam.
            if character != previous_symbol:
                normalized.extend((" ", character, " "))
            previous_symbol = character
        else:
            normalized.append(" ")
            previous_symbol = ""
    return re.sub(r"\s+", " ", "".join(normalized)).strip()


def _lexical_tokens(value: object) -> List[str]:
    return [
        token.lstrip("#@")
        for token in normalize_text(value).split()
        if token.lstrip("#@") and any(char.isalnum() for char in token)
    ]


def _term_in_text(term: str, text: str) -> bool:
    normalized = normalize_text(term)
    if not normalized:
        return False
    return bool(re.search(rf"(?:^|\s){re.escape(normalized)}(?:$|\s)", normalize_text(text)))


def keyword_expansion(keyword: str) -> List[str]:
    normalized = normalize_text(keyword)
    phrases = [normalized]
    tokens = _lexical_tokens(normalized)
    for size in range(len(tokens) - 1, 1, -1):
        phrases.extend(" ".join(tokens[index:index + size]) for index in range(len(tokens) - size + 1))
    phrases.extend(token for token in tokens if len(token) >= 2)
    return list(dict.fromkeys(normalize_text(item) for item in phrases if normalize_text(item)))[:24]


@dataclass(frozen=True)
class Source:
    username: str
    user_id: str
    category: str
    authority_score: int
    verified: bool
    official_website: str
    region: str
    media_type: str
    topics: tuple[str, ...]

    @property
    def badges(self) -> List[str]:
        badges = []
        if self.category.startswith("MEDIA_"):
            badges.append("MEDIA")
        if self.category in {"PEMERINTAH", "KEMENTERIAN", "BUMN", "PEJABAT"}:
            badges.append("OFFICIAL")
        if self.verified:
            badges.append("VERIFIED")
        return badges or ["PUBLIC"]


class SourceRegistry:
    def __init__(
        self,
        path: Optional[str] = None,
        allowed_usernames: Optional[Iterable[str]] = None,
    ):
        registry_path = Path(
            path
            or os.getenv("INSTAGRAM_SOURCE_REGISTRY_PATH", "")
            or Path(__file__).with_name("instagram_source_registry.json")
        )
        rows = json.loads(registry_path.read_text(encoding="utf-8"))
        allowed = (
            {str(username).lower().lstrip("@") for username in allowed_usernames}
            if allowed_usernames is not None
            else None
        )
        self.sources = [
            Source(
                username=str(row["username"]).lower().lstrip("@"),
                user_id=str(row.get("user_id") or ""),
                category=str(row.get("category") or "UNKNOWN").upper(),
                authority_score=int(row.get("authority_score") or 5),
                verified=bool(row.get("verified")),
                official_website=str(row.get("official_website") or ""),
                region=str(row.get("region") or "ID"),
                media_type=str(row.get("media_type") or ""),
                topics=tuple(normalize_text(item) for item in row.get("topics", [])),
            )
            for row in rows
            if (
                row.get("username")
                and row.get("enabled", True)
                and (
                    allowed is None
                    or str(row["username"]).lower().lstrip("@") in allowed
                )
            )
        ]
        self.by_username = {source.username: source for source in self.sources}
        for alias, registered_username in OFFICIAL_USERNAME_ALIASES.items():
            source = self.by_username.get(registered_username)
            if source:
                self.by_username[alias] = source

    @property
    def usernames(self) -> List[str]:
        return [source.username for source in self.sources]

    def prioritized(self, keyword: str) -> List[Source]:
        query_terms = set(normalize_text(keyword).split())

        def score(source: Source):
            topic_tokens = set(" ".join(source.topics).split())
            topic_match = len(query_terms & topic_tokens)
            return (
                SOURCE_PRIORITY_INDEX.get(source.username, len(SOURCE_PRIORITY_INDEX)),
                -topic_match,
                -source.authority_score,
                -CATEGORY_PRIORITY.get(source.category, 5),
            )

        return sorted(self.sources, key=score)


def _list_text(value: object) -> str:
    if isinstance(value, list):
        parts = []
        for item in value:
            if isinstance(item, dict):
                parts.append(str(item.get("text") or item.get("caption") or ""))
            else:
                parts.append(str(item or ""))
        return " ".join(parts)
    return str(value or "")


def _candidate_text(value: object) -> str:
    """Extract embedded markup with Scrapling without performing any network request."""
    raw = _list_text(value)
    if not raw or not re.search(r"<\s*[a-zA-Z][^>]*>", raw):
        return raw
    if ScraplingSelector is None:
        return re.sub(r"<[^>]+>", " ", raw)
    try:
        return str(ScraplingSelector(raw).get_all_text(separator=" ", strip=True))
    except Exception:
        # Candidate parsing must never make the existing collector fail.
        return re.sub(r"<[^>]+>", " ", raw)


def _candidate_fields(post: Dict) -> Dict[str, str]:
    caption = _candidate_text(
        post.get("caption") or post.get("description") or post.get("text") or ""
    )
    hashtags = _candidate_text(post.get("hashtags"))
    if not hashtags:
        hashtags = " ".join(re.findall(r"#[\w]+", str(caption), flags=re.UNICODE))
    comments = " ".join(
        (
            _list_text(post.get("pinned_comments")),
            _list_text(post.get("top_comments")),
            _list_text(post.get("comments")),
        )
    )
    return {
        "caption": normalize_text(caption),
        "hashtag": normalize_text(hashtags),
        "username": normalize_text(
            str(
                post.get("owner_username")
                or post.get("ownerUsername")
                or post.get("username")
                or ""
            ).replace("_", " ")
        ),
        "display_name": normalize_text(
            post.get("owner_full_name")
            or post.get("ownerFullName")
            or post.get("display_name")
            or post.get("full_name")
        ),
        "ocr": normalize_text(_candidate_text(post.get("ocr_text") or post.get("ocrText"))),
        "alt": normalize_text(
            _candidate_text(post.get("alt_text") or post.get("accessibility_caption"))
        ),
        "speech": normalize_text(
            _candidate_text(
                post.get("speech_text") or post.get("speech_to_text") or post.get("transcript")
            )
        ),
        "comment": normalize_text(_candidate_text(comments)),
        "location": normalize_text(post.get("location") or post.get("location_name")),
    }


def _content_text(post: Dict) -> str:
    return normalize_text(" ".join(_candidate_fields(post).values()))


def _contains_tokens_in_order(text: str, tokens: Sequence[str]) -> bool:
    if not text or not tokens:
        return False
    position = -1
    haystack = _lexical_tokens(text)
    for token in tokens:
        try:
            position = haystack.index(token, position + 1)
        except ValueError:
            return False
    return True


def _timestamp(post: Dict) -> int:
    value = post.get("taken_at") or post.get("timestamp") or post.get("posted_at") or 0
    try:
        timestamp = int(float(value))
        return int(timestamp / 1000) if timestamp > 1_000_000_000_000 else timestamp
    except (TypeError, ValueError):
        try:
            return int(datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp())
        except (TypeError, ValueError):
            return 0


FRESHNESS_CURVE = ((0, 100), (1, 99), (3, 97), (7, 94), (14, 90), (30, 82), (60, 70), (90, 55))


def _freshness_score(post: Dict, now: Optional[datetime] = None) -> float:
    timestamp = _timestamp(post)
    if not timestamp:
        return 55.0
    current = now or datetime.now(timezone.utc)
    age_days = max(0.0, (current.timestamp() - timestamp) / 86400)
    for index, (day, score) in enumerate(FRESHNESS_CURVE):
        if age_days <= day:
            if index == 0:
                return float(score)
            previous_day, previous_score = FRESHNESS_CURVE[index - 1]
            ratio = (age_days - previous_day) / max(1, day - previous_day)
            return previous_score + (score - previous_score) * ratio
    return max(20.0, 55.0 - (age_days - 90.0) * 0.15)


def _number(post: Dict, *keys: str) -> float:
    for key in keys:
        try:
            value = float(post.get(key, 0) or 0)
            if value:
                return max(0.0, value)
        except (TypeError, ValueError):
            continue
    return 0.0


def _engagement_score(post: Dict) -> float:
    comments = _number(post, "comment_count", "comments_count")
    shares = _number(post, "share_count", "shares_count")
    saves = _number(post, "save_count", "bookmark_count")
    likes = _number(post, "like_count", "likes_count")
    views = _number(post, "view_count", "play_count", "video_view_count")
    weighted = comments * 5 + shares * 6 + saves * 5 + likes + views * 0.02
    absolute_score = min(100.0, math.log10(weighted + 1) / 7 * 100)
    followers = _number(post, "follower_count", "followers_count", "owner_follower_count")
    if followers <= 0:
        return absolute_score
    rate = (comments * 3 + shares * 4 + saves * 4 + likes) / max(1.0, followers)
    normalized_score = min(100.0, math.log1p(rate * 1000) / math.log1p(1000) * 100)
    return absolute_score * 0.45 + normalized_score * 0.55


def _quality_score(post: Dict, fields: Dict[str, str]) -> float:
    score = 100.0
    raw_caption = str(post.get("caption") or post.get("description") or post.get("text") or "")
    if not fields["caption"]:
        score -= 30
    hashtags = re.findall(r"#[\w]+", raw_caption, flags=re.UNICODE)
    if len(hashtags) > 30:
        score -= min(30, len(hashtags) - 30)
    if hashtags and len(set(tag.lower() for tag in hashtags)) < len(hashtags) * 0.6:
        score -= 15
    symbols = [char for char in raw_caption if unicodedata.category(char).startswith("S")]
    if len(symbols) > 12:
        score -= min(20, len(symbols) - 12)
    normalized_caption = fields["caption"]
    if normalized_caption and len(_lexical_tokens(normalized_caption)) <= 4 and any(
        phrase in normalized_caption
        for phrase in ("klik link bio", "wajib lihat", "viral banget", "jangan skip", "cek bio")
    ):
        score -= 25
    username = fields["username"]
    if username and (len(username) > 45 or re.search(r"(?:follow|promo|sale|shop){2,}", username)):
        score -= 20
    if post.get("is_repost") or post.get("low_quality_repost"):
        score -= 20
    return max(0.0, score)


def _matching_evidence(
    fields: Dict[str, str],
    query: str,
    expanded_terms: Iterable[str],
) -> Tuple[float, str, int, bool]:
    tokens = _lexical_tokens(query)
    primary_text = " ".join((fields["caption"], fields["alt"], fields["location"]))
    if query and _term_in_text(query, primary_text):
        return 100.0, "EXACT_PHRASE", len(tokens), True
    if len(tokens) > 1 and _contains_tokens_in_order(primary_text, tokens):
        return 92.0, "ORDERED_PHRASE", len(tokens), True
    joined_hashtag = "#" + "".join(tokens)
    if tokens and (
        _term_in_text("#" + "_".join(tokens), fields["hashtag"])
        or _term_in_text(joined_hashtag, fields["hashtag"])
        or _term_in_text("#" + tokens[0], fields["hashtag"]) and len(tokens) == 1
    ):
        return 88.0, "EXACT_HASHTAG", len(tokens), True
    field_ranking = (
        ("ocr", 84.0, "OCR"),
        ("speech", 80.0, "SPEECH"),
        ("display_name", 76.0, "DISPLAY_NAME"),
        ("username", 72.0, "USERNAME"),
        ("comment", 68.0, "COMMENT"),
    )
    for field, score, label in field_ranking:
        if query and (_term_in_text(query, fields[field]) or _contains_tokens_in_order(fields[field], tokens)):
            return score, label, len(tokens), True

    all_text = " ".join(fields.values())
    matched = sum(_term_in_text(token, all_text) for token in tokens)
    if tokens and matched == len(tokens):
        return 60.0, "ALL_TOKENS", matched, True

    # A full multi-word alias is valid; a lone token from a multi-word entity is not.
    for term in expanded_terms:
        alias_tokens = _lexical_tokens(term)
        if len(alias_tokens) >= 2 and _term_in_text(term, all_text):
            return 78.0, "SEMANTIC_ALIAS", len(tokens), True
    coverage = matched / max(1, len(tokens))
    return 35.0 * coverage, "PARTIAL_TOKEN", matched, len(tokens) <= 1 and matched == 1


def _language_matches(post: Dict, requested_language: Optional[str]) -> bool:
    requested = str(requested_language or "").strip().lower().split("-")[0]
    actual = str(post.get("language") or post.get("lang") or "").strip().lower().split("-")[0]
    return not requested or not actual or requested == actual


def _inside_time_window(post: Dict, date_from: Optional[str], date_to: Optional[str]) -> bool:
    if not date_from and not date_to:
        return True
    timestamp = _timestamp(post)
    if not timestamp:
        return False
    # Scheduler and Search Issue date inputs are interpreted in the workspace's
    # operational timezone, so posts near midnight must be filtered in WIB too.
    posted = datetime.fromtimestamp(timestamp, ZoneInfo("Asia/Jakarta")).date()
    try:
        return (not date_from or posted >= datetime.fromisoformat(date_from).date()) and (
            not date_to or posted <= datetime.fromisoformat(date_to).date()
        )
    except ValueError:
        return True


def _has_semantic_context(fields: Dict[str, str], query: str, match_type: str) -> bool:
    """Prevent an account name alone from making an unrelated post relevant."""
    if match_type not in {"DISPLAY_NAME", "USERNAME"}:
        return True
    context = " ".join(
        fields[field]
        for field in ("caption", "hashtag", "ocr", "alt", "speech", "comment", "location")
    )
    tokens = _lexical_tokens(query)
    return bool(tokens) and all(_term_in_text(token, context) for token in tokens)


def validate_and_rank(
    post: Dict,
    keyword: str,
    expanded_terms: Iterable[str],
    registry: SourceRegistry,
    require_relevance: bool = True,
    requested_language: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
) -> Tuple[bool, Dict]:
    fields = _candidate_fields(post)
    text = " ".join(fields.values())
    if not text or any(_term_in_text(term, text) for term in REJECT_TERMS):
        return False, {**post, "semantic_validation": "REJECT"}
    if not _language_matches(post, requested_language) or not _inside_time_window(post, date_from, date_to):
        return False, {**post, "semantic_validation": "REJECT", "rejection_reason": "FILTER_MISMATCH"}

    query = normalize_text(keyword)
    original_tokens = _lexical_tokens(query)
    relevance, match_type, matched_tokens, semantic_match = _matching_evidence(
        fields, query, expanded_terms
    )
    semantic_match = semantic_match and _has_semantic_context(fields, query, match_type)
    semantic_score = relevance / 100.0
    if require_relevance and (not original_tokens or not semantic_match):
        return False, {
            **post,
            "semantic_validation": "REJECT",
            "semantic_score": round(semantic_score, 4),
            "semantic_threshold": SEMANTIC_RELEVANCE_THRESHOLD,
            "match_type": match_type,
            "matched_query_tokens": matched_tokens,
            "rejection_reason": (
                "INCIDENTAL_PROFILE_MATCH"
                if match_type in {"DISPLAY_NAME", "USERNAME"}
                else "LOW_QUALITY_PARTIAL_MATCH"
            ),
        }

    username = str(
        post.get("owner_username") or post.get("ownerUsername") or ""
    ).strip().lower().lstrip("@")
    source = registry.by_username.get(username)

    category = source.category if source else "UNKNOWN"
    authority = source.authority_score if source else 5
    verified = bool(
        post.get("owner_is_verified")
        or post.get("ownerIsVerified")
        or (source and source.verified)
    )

    engagement = _engagement_score(post)
    verified_score = 100.0 if verified else 0.0
    official_media_score = 100.0 if source and (
        source.category.startswith("MEDIA_")
        or source.category in {"PEMERINTAH", "KEMENTERIAN", "BUMN", "ORGANISASI"}
    ) else 0.0
    freshness = _freshness_score(post)
    quality = _quality_score(post, fields)
    final_score = relevance * 0.45 + engagement * 0.30 + freshness * 0.15 + quality * 0.10

    return True, {
        **post,
        "source_category": category,
        "source_authority_score": authority,
        "source_badges": source.badges if source else ["PUBLIC"],
        "source_official_website": source.official_website if source else "",
        "source_region": source.region if source else "ID",
        "semantic_validation": "ACCEPT",
        "semantic_score": round(semantic_score, 4),
        "semantic_threshold": SEMANTIC_RELEVANCE_THRESHOLD,
        "match_type": match_type,
        "matched_query_tokens": matched_tokens,
        "relevance_score": round(relevance, 2),
        "engagement_score": round(engagement, 2),
        "verified_score": round(verified_score, 2),
        "official_media_score": round(official_media_score, 2),
        "freshness_score": round(freshness, 2),
        "quality_score": round(quality, 2),
        "authority_score": round(authority, 2),
        "final_score": round(final_score, 2),
        "intelligence_score": round(final_score, 2),
    }


def _creator_key(post: Dict) -> str:
    return normalize_text(
        post.get("owner_id")
        or post.get("owner_username")
        or post.get("ownerUsername")
        or post.get("username")
        or "unknown"
    )


def _duplicate_signature(post: Dict) -> Tuple[str, ...]:
    signatures = []
    for key in ("media_hash", "video_hash", "image_hash", "audio_fingerprint", "content_hash"):
        value = normalize_text(post.get(key))
        if value:
            signatures.append(f"{key}:{value}")
    external_id = normalize_text(post.get("media_id") or post.get("shortcode") or post.get("id"))
    if external_id:
        signatures.append(f"id:{external_id}")
    return tuple(signatures)


def _similar_content(left: Dict, right: Dict) -> bool:
    left_fields = _candidate_fields(left)
    right_fields = _candidate_fields(right)
    for field, threshold in (("caption", 0.93), ("ocr", 0.95)):
        first, second = left_fields[field], right_fields[field]
        if len(first) >= 24 and len(second) >= 24 and SequenceMatcher(None, first, second).ratio() >= threshold:
            return True
    return False


def deduplicate_candidates(posts: Iterable[Dict]) -> List[Dict]:
    """Cluster exact media hashes/IDs and near-identical caption or OCR copies."""
    sorted_posts = sorted(
        (dict(post) for post in posts),
        key=lambda post: float(post.get("final_score", post.get("intelligence_score", 0)) or 0),
        reverse=True,
    )
    deduplicated: List[Dict] = []
    seen_signatures: set[str] = set()
    for post in sorted_posts:
        signatures = _duplicate_signature(post)
        if any(signature in seen_signatures for signature in signatures):
            continue
        if any(_similar_content(post, retained) for retained in deduplicated):
            continue
        deduplicated.append(post)
        seen_signatures.update(signatures)
    return deduplicated


def process_candidate_pipeline(
    posts: Iterable[Dict],
    keyword: str,
    expanded_terms: Iterable[str],
    registry: SourceRegistry,
    limit: int,
    requested_language: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
) -> Tuple[List[Dict], Dict[str, object]]:
    """Run the post-collector Instagram pipeline without changing its API contract."""
    started = perf_counter()
    candidates = [dict(post) for post in posts]

    date_candidates = [
        post for post in candidates if _inside_time_window(post, date_from, date_to)
    ]

    query = normalize_text(keyword)
    phrase_candidates: List[Dict] = []
    phrase_rejected = 0
    for post in date_candidates:
        fields = _candidate_fields(post)
        _, match_type, _, semantic_match = _matching_evidence(fields, query, expanded_terms)
        if semantic_match and match_type != "PARTIAL_TOKEN":
            phrase_candidates.append(post)
        else:
            phrase_rejected += 1

    semantic_candidates: List[Dict] = []
    semantic_rejected = 0
    quality_rejected = 0
    for post in phrase_candidates:
        accepted, ranked = validate_and_rank(
            post,
            keyword,
            expanded_terms,
            registry,
            requested_language=requested_language,
        )
        if not accepted:
            if not ranked.get("rejection_reason"):
                quality_rejected += 1
            else:
                semantic_rejected += 1
            continue
        semantic_candidates.append(ranked)

    deduplicated = deduplicate_candidates(semantic_candidates)
    quality_candidates = [
        post for post in deduplicated if float(post.get("quality_score", 0) or 0) > 0
    ]
    quality_rejected += len(deduplicated) - len(quality_candidates)
    ranked_posts = rank_candidates(quality_candidates, limit=limit)
    timestamps = [_timestamp(post) for post in ranked_posts if _timestamp(post)]
    engagements = [float(post.get("engagement_score", 0) or 0) for post in ranked_posts]
    stats: Dict[str, object] = {
        "total_candidate": len(candidates),
        "after_date": len(date_candidates),
        "after_exact_phrase": len(phrase_candidates),
        "after_semantic": len(semantic_candidates),
        "after_duplicate": len(deduplicated),
        "after_quality": len(quality_candidates),
        "returned": len(ranked_posts),
        "rejected_date": len(candidates) - len(date_candidates),
        "rejected_exact_phrase": phrase_rejected,
        "rejected_semantic": semantic_rejected,
        "rejected_duplicate": len(semantic_candidates) - len(deduplicated),
        "rejected_quality": quality_rejected,
        "average_engagement": round(sum(engagements) / max(1, len(engagements)), 2),
        "highest_engagement": round(max(engagements, default=0.0), 2),
        "newest_post": max(timestamps, default=0),
        "oldest_post": min(timestamps, default=0),
        "duration_seconds": round(perf_counter() - started, 3),
    }
    return ranked_posts, stats


def log_candidate_pipeline(keyword: str, batch: int, stats: Dict[str, object]) -> None:
    """Emit bounded stage diagnostics; no payload or endpoint changes."""
    print("\n" + "─" * 62)
    print("Instagram Search Pipeline")
    print(f"Keyword: {keyword}")
    print(f"Collector: existing CDP / REST | Batch {batch}")
    print("─" * 62)
    print(f"Total Candidate      {stats['total_candidate']}")
    print(f"Date Filter          {stats['after_date']} (-{stats['rejected_date']})")
    print(
        f"Exact/Ordered Phrase {stats['after_exact_phrase']} "
        f"(-{stats['rejected_exact_phrase']})"
    )
    print(f"Semantic Validation  {stats['after_semantic']} (-{stats['rejected_semantic']})")
    print(f"Duplicate Removal    {stats['after_duplicate']} (-{stats['rejected_duplicate']})")
    print(f"Quality Filter       {stats['after_quality']} (-{stats['rejected_quality']})")
    print(f"Returned             {stats['returned']}")
    print(f"Average Engagement   {stats['average_engagement']}")
    print(f"Highest Engagement   {stats['highest_engagement']}")
    print(f"Pipeline Duration    {stats['duration_seconds']} seconds")
    print("─" * 62)


def rank_candidates(
    posts: Iterable[Dict],
    limit: Optional[int] = None,
    creator_limit: int = 2,
    first_page_size: int = 20,
) -> List[Dict]:
    """Deduplicate and rank candidates while preserving creator diversity."""
    deduplicated = deduplicate_candidates(posts)

    requested = len(deduplicated) if limit is None else max(0, limit)
    diverse: List[Dict] = []
    deferred: List[Dict] = []
    creator_counts: Dict[str, int] = {}
    diversity_window = min(first_page_size, requested)
    for post in deduplicated:
        creator = _creator_key(post)
        if len(diverse) < diversity_window and creator_counts.get(creator, 0) >= creator_limit:
            deferred.append(post)
            continue
        if len(diverse) >= diversity_window:
            deferred.append(post)
            continue
        diverse.append(post)
        creator_counts[creator] = creator_counts.get(creator, 0) + 1
    if requested > first_page_size and len(diverse) < requested:
        diverse.extend(deferred[: requested - len(diverse)])
    for rank, post in enumerate(diverse, 1):
        post["rank"] = rank
    return diverse[:requested]
