"""Adaptive ranking primitives for Twitter/X reply collection."""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
from datetime import datetime, timezone
from typing import Any


_URL_RE = re.compile(r"https?://|www\.", re.I)
_PROMO_RE = re.compile(
    r"\b(?:promo|diskon|voucher|follow\s+back|cek\s+bio|link\s+bio|jual|murah|whatsapp|wa\s*\d{6,})\b",
    re.I,
)


def _number(value: Any) -> float:
    try:
        result = float(value or 0)
        return result if math.isfinite(result) else 0.0
    except (TypeError, ValueError):
        return 0.0


def _key(item: dict[str, Any]) -> str:
    explicit = str(item.get("id") or item.get("id_str") or item.get("tweet_id") or "").strip()
    if explicit:
        return explicit
    user = item.get("user") if isinstance(item.get("user"), dict) else {}
    author = str(user.get("username") or item.get("username") or "").strip().lower()
    text = " ".join(str(item.get("rawContent") or item.get("text") or "").lower().split())
    return hashlib.sha256(f"{author}|{text}".encode()).hexdigest()[:24]


def _text(item: dict[str, Any]) -> str:
    return " ".join(str(item.get("rawContent") or item.get("fullText") or item.get("text") or "").split())


def _created_timestamp(item: dict[str, Any]) -> float:
    value = item.get("date") or item.get("created_at") or item.get("createdAt")
    if isinstance(value, (int, float)):
        return float(value) / 1000 if value > 1_000_000_000_000 else float(value)
    if isinstance(value, str) and value.strip():
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
        except ValueError:
            return 0.0
    return 0.0


def evaluate(
    items: list[dict[str, Any]],
    *,
    previous_top_keys: list[str],
    max_total: int,
    batch_count: int,
) -> dict[str, Any]:
    accepted: list[dict[str, Any]] = []
    rejected: dict[str, int] = {}
    seen: set[str] = set()
    seen_content: set[str] = set()
    now = datetime.now(timezone.utc).timestamp()
    for source in items:
        text = _text(source)
        user = source.get("user") if isinstance(source.get("user"), dict) else {}
        content_key = f"{str(user.get('username') or '').lower()}|{text.lower()}"
        reason = None
        if len(text) < 3:
            reason = "too_short"
        elif not any(character.isalnum() for character in text):
            reason = "emoji_only"
        elif len(re.findall(r"@[\w.]+", text)) >= 5:
            reason = "mass_tag"
        elif len(_URL_RE.findall(text)) >= 2 or (_URL_RE.search(text) and len(text) < 35):
            reason = "url_spam"
        elif _PROMO_RE.search(text):
            reason = "promotion"
        elif _key(source) in seen or content_key in seen_content:
            reason = "duplicate"
        if reason:
            rejected[reason] = rejected.get(reason, 0) + 1
            continue
        seen.add(_key(source))
        seen_content.add(content_key)
        item = dict(source)
        likes = _number(item.get("likeCount", item.get("like_count", 0)))
        replies = _number(item.get("replyCount", item.get("reply_count", 0)))
        user = item.get("user") if isinstance(item.get("user"), dict) else {}
        created = _created_timestamp(item)
        recency = math.exp(-max(0.0, now - created) / (30 * 86_400)) if created else 0.0
        score = (
            math.log1p(max(0.0, likes)) * 0.45
            + math.log1p(max(0.0, replies)) * 0.25
            + (0.15 if item.get("pinned") or item.get("is_pinned") else 0.0)
            + (0.10 if item.get("creator_reply") or item.get("is_creator_reply") else 0.0)
            + (0.03 if user.get("verified") or user.get("blue") else 0.0)
            + recency * 0.02
        )
        item["ranking_score"] = round(score, 6)
        item["comment_key"] = _key(item)
        accepted.append(item)

    ranked = sorted(
        accepted,
        key=lambda item: (
            -_number(item.get("ranking_score")),
            -_number(item.get("likeCount", item.get("like_count", 0))),
            str(item.get("comment_key") or ""),
        ),
    )
    top = ranked[:10]
    top_keys = [str(item.get("comment_key")) for item in top]
    if top_keys and previous_top_keys:
        overlap = len(set(top_keys) & set(previous_top_keys)) / max(
            1, len(set(top_keys) | set(previous_top_keys))
        )
        positional = sum(
            1
            for index, key in enumerate(top_keys)
            if index < len(previous_top_keys) and previous_top_keys[index] == key
        ) / len(top_keys)
        stability = overlap * 0.7 + positional * 0.3
    else:
        stability = 0.0
    coverage = min(1.0, len(accepted) / max(1, max_total))
    likes = [_number(item.get("likeCount", item.get("like_count", 0))) for item in top]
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

    representatives: list[dict[str, Any]] = []
    representative_keys: set[str] = set()

    def add(candidates: list[dict[str, Any]], sample_type: str, maximum: int) -> None:
        added = 0
        for source in candidates:
            key = str(source.get("comment_key"))
            if key in representative_keys:
                continue
            item = dict(source)
            item["sample_type"] = sample_type
            representatives.append(item)
            representative_keys.add(key)
            added += 1
            if added >= maximum:
                break

    add(top, "top_engagement", 10)
    add(
        sorted(ranked, key=lambda item: -_number(item.get("replyCount", item.get("reply_count", 0)))),
        "top_reply",
        2,
    )
    add([item for item in ranked if item.get("pinned") or item.get("is_pinned")], "pinned", 1)
    add([item for item in ranked if item.get("creator_reply") or item.get("is_creator_reply")], "creator_reply", 1)
    add(
        [
            item
            for item in ranked
            if isinstance(item.get("user"), dict)
            and (item["user"].get("verified") or item["user"].get("blue"))
        ],
        "verified",
        1,
    )
    add(sorted(ranked, key=_created_timestamp, reverse=True), "recent", 2)
    return {
        "top_keys": top_keys,
        "representative_comments": representatives[:15],
        "confidence_score": round(confidence, 4),
        "top10_stability": round(stability, 4),
        "coverage": round(coverage, 4),
        "quality_count": len(accepted),
        "quality_rejected": rejected,
    }


def snapshot_path(database_path: str, tweet_id: str) -> str:
    directory = os.path.join(os.path.dirname(os.path.abspath(database_path)), "adaptive-comments")
    return os.path.join(directory, f"twitter-{hashlib.sha256(tweet_id.encode()).hexdigest()}.json")


def load_snapshot(database_path: str, tweet_id: str) -> dict[str, Any]:
    try:
        with open(snapshot_path(database_path, tweet_id), encoding="utf-8") as handle:
            value = json.load(handle)
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def save_snapshot(database_path: str, tweet_id: str, value: dict[str, Any]) -> None:
    path = snapshot_path(database_path, tweet_id)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    temporary = f"{path}.tmp"
    payload = {**value, "updated_at": datetime.now(timezone.utc).isoformat()}
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2, default=str)
    os.replace(temporary, path)
