"""Deterministic adaptive comment ranking and snapshot helpers for OMEGA."""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional


_URL_RE = re.compile(r"https?://|www\.", re.I)
_PROMO_RE = re.compile(
    r"\b(?:promo|diskon|voucher|follow\s+back|cek\s+bio|link\s+bio|jual|murah|whatsapp|wa\s*\d{6,})\b",
    re.I,
)
_SPACE_RE = re.compile(r"\s+")
FINAL_TOP_COMMENT_LIMIT = 10


def _number(value: Any) -> float:
    try:
        parsed = float(value or 0)
        return parsed if math.isfinite(parsed) else 0.0
    except (TypeError, ValueError):
        return 0.0


def comment_key(comment: Dict[str, Any]) -> str:
    explicit = str(comment.get("comment_id") or comment.get("id") or "").strip()
    if explicit:
        return explicit
    text = _SPACE_RE.sub(" ", str(comment.get("text") or "").strip().lower())
    author = str(comment.get("username") or comment.get("author") or "").strip().lower()
    author_id = str(comment.get("author_id") or comment.get("user_id") or "").strip()
    created = str(
        comment.get("created_at")
        or comment.get("create_time")
        or comment.get("timestamp")
        or comment.get("posted_at")
        or ""
    ).strip()
    return hashlib.sha256(f"{author_id}|{author}|{text}|{created}".encode("utf-8")).hexdigest()[:24]


def quality_reason(comment: Dict[str, Any]) -> Optional[str]:
    text = _SPACE_RE.sub(" ", str(comment.get("text") or "").strip())
    if len(text) < 3:
        return "too_short"
    if not any(character.isalnum() for character in text):
        return "emoji_only"
    if len(re.findall(r"@[\w.]+", text)) >= 5:
        return "mass_tag"
    if len(_URL_RE.findall(text)) >= 2 or (_URL_RE.search(text) and len(text) < 35):
        return "url_spam"
    if _PROMO_RE.search(text):
        return "promotion"
    compact = re.sub(r"[^\w]", "", text.lower())
    if compact and len(set(compact)) <= 2 and len(compact) >= 8:
        return "repetition"
    return None


def filter_quality(comments: Iterable[Dict[str, Any]]) -> tuple[List[Dict[str, Any]], Dict[str, int]]:
    accepted: List[Dict[str, Any]] = []
    rejected: Dict[str, int] = {}
    seen = set()
    for source in comments:
        if not isinstance(source, dict):
            continue
        reason = quality_reason(source)
        key = comment_key(source)
        if not reason and key in seen:
            reason = "duplicate"
        if reason:
            rejected[reason] = rejected.get(reason, 0) + 1
            continue
        seen.add(key)
        accepted.append(dict(source))
    return accepted, rejected


def _created_timestamp(comment: Dict[str, Any]) -> float:
    created_at = (
        comment.get("created_at")
        or comment.get("create_time")
        or comment.get("timestamp")
        or comment.get("published_at")
        or comment.get("posted_at")
    )
    if isinstance(created_at, str) and created_at.strip():
        try:
            created_at = datetime.fromisoformat(created_at.strip().replace("Z", "+00:00")).timestamp()
        except ValueError:
            return 0.0
    timestamp = _number(created_at)
    if timestamp > 1_000_000_000_000:
        timestamp /= 1000
    return max(0.0, timestamp)


def rank_comments(comments: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    ranked: List[Dict[str, Any]] = []
    for source in comments:
        item = dict(source)
        likes = _number(item.get("like_count", item.get("likes", 0)))
        replies = _number(item.get("reply_count", item.get("replies_count", 0)))
        item["ranking_score"] = likes
        item["comment_key"] = comment_key(item)
        ranked.append(item)
    return sorted(
        ranked,
        key=lambda item: (
            -_number(item.get("like_count", item.get("likes", 0))),
            -_number(item.get("reply_count", item.get("replies_count", 0))),
            -_created_timestamp(item),
            item.get("comment_key", ""),
        ),
    )


def _env_float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


def top_stability(current: List[str], previous: List[str]) -> Dict[str, Any]:
    """Return deterministic Top-K stability metrics between two batches."""
    if not previous or not current:
        return {
            "membership_overlap": 0.0,
            "rank_movement": 1.0,
            "new_entrant_ratio": 1.0,
            "stability_score": 0.0,
            "is_stable": False,
        }

    top_k = max(1, min(len(current), len(previous)))
    current = current[:top_k]
    previous = previous[:top_k]
    current_set = set(current)
    previous_set = set(previous)
    shared = current_set & previous_set
    overlap = len(shared) / top_k
    new_entrant_ratio = len(current_set - previous_set) / top_k

    previous_rank = {key: index for index, key in enumerate(previous)}
    maximum_displacement = max(1, top_k - 1)
    displacement = sum(
        abs(index - previous_rank[key]) / maximum_displacement
        for index, key in enumerate(current)
        if key in previous_rank
    ) / max(1, len(shared))

    score = min(1.0, overlap * 0.65 + (1.0 - displacement) * 0.25 + (1.0 - new_entrant_ratio) * 0.10)
    minimum_overlap = max(0.0, min(1.0, _env_float("TIKTOK_ADAPTIVE_MIN_OVERLAP", 0.80)))
    maximum_movement = max(0.0, min(1.0, _env_float("TIKTOK_ADAPTIVE_MAX_RANK_MOVEMENT", 0.20)))
    maximum_new_entrants = max(0.0, min(1.0, _env_float("TIKTOK_ADAPTIVE_MAX_NEW_ENTRANTS", 0.20)))

    return {
        "membership_overlap": round(overlap, 4),
        "rank_movement": round(displacement, 4),
        "new_entrant_ratio": round(new_entrant_ratio, 4),
        "stability_score": round(score, 4),
        "is_stable": (
            overlap >= minimum_overlap
            and displacement <= maximum_movement
            and new_entrant_ratio <= maximum_new_entrants
        ),
    }


def evaluate(
    comments: Iterable[Dict[str, Any]],
    *,
    previous_top_keys: Optional[List[str]],
    declared_total: int,
    max_total: int,
    batch_count: int,
) -> Dict[str, Any]:
    quality, rejected = filter_quality(comments)
    ranked = rank_comments(quality)
    top = ranked[:FINAL_TOP_COMMENT_LIMIT]
    keys = [str(item.get("comment_key") or comment_key(item)) for item in top]
    stability_metrics = top_stability(keys, previous_top_keys or [])
    stability = float(stability_metrics["stability_score"])
    expected = max(1, min(max_total, declared_total if declared_total > 0 else max_total))
    coverage = min(1.0, len(quality) / expected)
    likes = [_number(item.get("like_count", item.get("likes", 0))) for item in top]
    if len(likes) >= 2:
        mean = sum(likes) / len(likes)
        variance = sum((value - mean) ** 2 for value in likes) / len(likes)
        variance_score = 1.0 / (1.0 + math.sqrt(variance) / (mean + 1.0))
        distribution = sum(1 for value in likes if value > 0) / len(likes)
    else:
        variance_score = 0.5 if likes else 0.0
        distribution = 1.0 if likes and likes[0] > 0 else 0.0
    confidence = min(
        1.0,
        # Top-10 stability is the strongest signal for this use case. Coverage
        # remains useful, but must not force all 100 candidates to be fetched
        # when the same highly-liked comments are already stable by batch two.
        stability * 0.65 + coverage * 0.10 + variance_score * 0.15 + distribution * 0.10,
    )
    if batch_count <= 1 and not previous_top_keys:
        confidence = min(confidence, 0.74)

    representative = [{**item, "sample_type": "top_engagement"} for item in top]

    return {
        "ranked": ranked,
        "top_comments": top,
        "representative_comments": representative,
        "top_keys": keys,
        "confidence_score": round(confidence, 4),
        "top10_stability": round(stability, 4),
        "membership_overlap": stability_metrics["membership_overlap"],
        "rank_movement": stability_metrics["rank_movement"],
        "new_entrant_ratio": stability_metrics["new_entrant_ratio"],
        "is_stable": stability_metrics["is_stable"],
        "coverage": round(coverage, 4),
        "variance_score": round(variance_score, 4),
        "like_distribution": round(distribution, 4),
        "quality_count": len(quality),
        "quality_rejected": rejected,
    }


def should_stop_adaptive(
    state: Dict[str, Any],
    *,
    confidence_threshold: float,
    batch_count: int,
    stable_batch_count: int = 0,
) -> bool:
    """Stop after at least 40 candidates and stable Top-10 confidence.

    TikTok's declared comment count can be much larger than the sampling budget,
    which keeps the coverage component low even when the representative top-10
    has stopped changing. Two 20-row batches provide the first meaningful
    comparison; if that Top 10 is stable, the remaining 10-row tail is skipped.
    """
    threshold = max(0.5, min(1.0, float(confidence_threshold)))
    sustained_minimum = max(
        0.5,
        min(1.0, _env_float("TIKTOK_ADAPTIVE_SUSTAINED_CONFIDENCE", 0.84)),
    )
    minimum_coverage = max(
        0.0,
        min(1.0, _env_float("TIKTOK_ADAPTIVE_MIN_COVERAGE", 0.55)),
    )
    minimum_candidates = max(
        40,
        int(_env_float("TIKTOK_ADAPTIVE_MIN_CANDIDATES", 40)),
    )
    required_stable_batches = max(
        1,
        int(_env_float("TIKTOK_ADAPTIVE_STABLE_BATCHES", 1)),
    )
    confidence = float(state.get("confidence_score", 0) or 0)
    strict_confidence_reached = confidence >= threshold
    sustained_stability_reached = (
        stable_batch_count >= required_stable_batches
        and float(state.get("coverage", 0) or 0) >= minimum_coverage
        and confidence >= sustained_minimum
    )
    return (
        batch_count >= 2
        and int(state.get("quality_count", 0) or 0) >= minimum_candidates
        and bool(state.get("is_stable", False))
        and (strict_confidence_reached or sustained_stability_reached)
    )


def snapshot_path(directory: str, platform: str, post_url: str) -> str:
    digest = hashlib.sha256(post_url.strip().lower().encode("utf-8")).hexdigest()
    return os.path.join(directory, f"{platform}-{digest}.json")


def load_snapshot(directory: str, platform: str, post_url: str) -> Dict[str, Any]:
    path = snapshot_path(directory, platform, post_url)
    try:
        with open(path, "r", encoding="utf-8") as handle:
            value = json.load(handle)
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def save_snapshot(directory: str, platform: str, post_url: str, value: Dict[str, Any]) -> str:
    os.makedirs(directory, exist_ok=True)
    path = snapshot_path(directory, platform, post_url)
    temporary = f"{path}.tmp"
    payload = dict(value)
    payload["updated_at"] = datetime.now(timezone.utc).isoformat()
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2, default=str)
    os.replace(temporary, path)
    return path
