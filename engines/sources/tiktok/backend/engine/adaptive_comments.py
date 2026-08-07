"""Deterministic adaptive comment ranking and snapshot helpers for OMEGA."""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional


_URL_RE = re.compile(r"https?://|www\.", re.I)
_PROMO_RE = re.compile(
    r"\b(?:promo|diskon|voucher|follow\s+back|cek\s+bio|link\s+bio|jual|murah|whatsapp|wa\s*\d{6,})\b",
    re.I,
)
_SPACE_RE = re.compile(r"\s+")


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
    return hashlib.sha256(f"{author}|{text}".encode("utf-8")).hexdigest()[:24]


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
    seen_content = set()
    for source in comments:
        if not isinstance(source, dict):
            continue
        reason = quality_reason(source)
        key = comment_key(source)
        text_fingerprint = _SPACE_RE.sub(" ", str(source.get("text") or "").strip().lower())
        author_fingerprint = str(source.get("username") or source.get("author") or "").strip().lower()
        content_key = f"{author_fingerprint}|{text_fingerprint}"
        if not reason and (key in seen or content_key in seen_content):
            reason = "duplicate"
        if reason:
            rejected[reason] = rejected.get(reason, 0) + 1
            continue
        seen.add(key)
        seen_content.add(content_key)
        accepted.append(dict(source))
    return accepted, rejected


def _recency(created_at: Any) -> float:
    if isinstance(created_at, str) and created_at.strip():
        try:
            created_at = datetime.fromisoformat(created_at.strip().replace("Z", "+00:00")).timestamp()
        except ValueError:
            created_at = 0
    timestamp = _number(created_at)
    if timestamp > 1_000_000_000_000:
        timestamp /= 1000
    if timestamp <= 0:
        return 0.0
    age_days = max(0.0, (time.time() - timestamp) / 86_400)
    return math.exp(-age_days / 30.0)


def rank_comments(comments: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    ranked: List[Dict[str, Any]] = []
    for source in comments:
        item = dict(source)
        likes = _number(item.get("like_count", item.get("likes", 0)))
        replies = _number(item.get("reply_count", item.get("replies_count", 0)))
        pinned = 1.0 if item.get("is_pinned") or item.get("pinned") else 0.0
        creator_reply = 1.0 if item.get("is_creator_reply") or item.get("creator_reply") else 0.0
        verified = 1.0 if item.get("is_verified") or item.get("verified") else 0.0
        score = (
            math.log1p(max(0.0, likes)) * 0.45
            + math.log1p(max(0.0, replies)) * 0.25
            + pinned * 0.15
            + creator_reply * 0.10
            + verified * 0.03
            + _recency(
                item.get("created_at")
                or item.get("create_time")
                or item.get("timestamp")
                or item.get("published_at")
            )
            * 0.02
        )
        item["ranking_score"] = round(score, 6)
        item["comment_key"] = comment_key(item)
        ranked.append(item)
    return sorted(
        ranked,
        key=lambda item: (
            -_number(item.get("ranking_score")),
            -_number(item.get("like_count", item.get("likes", 0))),
            -_number(item.get("reply_count", 0)),
            item.get("comment_key", ""),
        ),
    )


def _top_stability(current: List[str], previous: List[str]) -> float:
    if not previous or not current:
        return 0.0
    current_set = set(current)
    previous_set = set(previous)
    overlap = len(current_set & previous_set) / max(1, len(current_set | previous_set))
    positional = sum(
        1 for index, key in enumerate(current) if index < len(previous) and previous[index] == key
    ) / max(1, len(current))
    return min(1.0, overlap * 0.7 + positional * 0.3)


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
    top = ranked[:10]
    keys = [str(item.get("comment_key") or comment_key(item)) for item in top]
    stability = _top_stability(keys, previous_top_keys or [])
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
        stability * 0.55 + coverage * 0.20 + variance_score * 0.15 + distribution * 0.10,
    )
    if batch_count <= 1 and not previous_top_keys:
        confidence = min(confidence, 0.74)

    representative: List[Dict[str, Any]] = []
    representative_keys = set()

    def add(items: Iterable[Dict[str, Any]], sample_type: str, maximum: int) -> None:
        added = 0
        for source in items:
            key = str(source.get("comment_key") or comment_key(source))
            if key in representative_keys:
                continue
            item = dict(source)
            item["sample_type"] = sample_type
            representative.append(item)
            representative_keys.add(key)
            added += 1
            if added >= maximum:
                break

    add(top, "top_engagement", 10)
    add(sorted(ranked, key=lambda item: -_number(item.get("reply_count", 0))), "top_reply", 2)
    add((item for item in ranked if item.get("is_pinned") or item.get("pinned")), "pinned", 1)
    add(
        (item for item in ranked if item.get("is_creator_reply") or item.get("creator_reply")),
        "creator_reply",
        1,
    )
    add((item for item in ranked if item.get("is_verified") or item.get("verified")), "verified", 1)
    add(sorted(ranked, key=lambda item: -_number(item.get("created_at"))), "recent", 2)

    return {
        "ranked": ranked,
        "top_comments": top,
        "representative_comments": representative[:15],
        "top_keys": keys,
        "confidence_score": round(confidence, 4),
        "top10_stability": round(stability, 4),
        "coverage": round(coverage, 4),
        "variance_score": round(variance_score, 4),
        "like_distribution": round(distribution, 4),
        "quality_count": len(quality),
        "quality_rejected": rejected,
    }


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
