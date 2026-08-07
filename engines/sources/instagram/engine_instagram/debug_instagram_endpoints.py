#!/usr/bin/env python3
"""Diagnose Instagram source endpoints without exposing cookie values.

The web endpoints used here are empirically probed and may change without
notice. Authenticated discovery and the public feed transport are intentionally
separate because Instagram can redirect a valid cookie session while serving
the same feed to a cookie-free request.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, time as day_time, timedelta, timezone
from pathlib import Path
from typing import Any

import requests


APP_ID = "936619743392459"
DEFAULT_SOURCES = ("detikcom", "tvonenews", "kompascom", "cnnindonesia")
PROFILE_ENDPOINT = "https://www.instagram.com/api/v1/users/web_profile_info/"
TOP_SEARCH_ENDPOINT = "https://www.instagram.com/web/search/topsearch/"
PUBLIC_FEED_TEMPLATE = "https://i.instagram.com/api/v1/feed/user/{user_id}/"
JAKARTA = timezone(timedelta(hours=7))


def normalize(value: object) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", str(value or "").lower())).strip()


def session_path(raw: str | None) -> Path:
    if raw:
        return Path(raw).expanduser().resolve()
    configured = os.getenv("INSTAGRAM_SESSION_FILE") or os.getenv("SESSION_FILE")
    if configured:
        return Path(configured).expanduser().resolve()
    return (Path(__file__).parent / "session" / "ig_session.json").resolve()


def load_cookies(path: Path) -> list[dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    cookies = data.get("cookies", []) if isinstance(data, dict) else data
    if not isinstance(cookies, list):
        raise ValueError("Format session tidak memiliki array cookies")
    required = {"sessionid", "csrftoken", "ds_user_id"}
    names = {str(cookie.get("name") or "") for cookie in cookies if isinstance(cookie, dict)}
    missing = sorted(required - names)
    if missing:
        raise ValueError(f"Cookie wajib tidak lengkap: {', '.join(missing)}")
    return [cookie for cookie in cookies if isinstance(cookie, dict)]


def headers() -> dict[str, str]:
    return {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 Chrome/140 Safari/537.36"
        ),
        "Accept": "*/*",
        "Accept-Language": "id-ID,id;q=0.9,en;q=0.8",
        "X-IG-App-ID": APP_ID,
        "X-ASBD-ID": "129477",
        "Referer": "https://www.instagram.com/",
    }


def authenticated_session(cookies: list[dict[str, Any]]) -> requests.Session:
    session = requests.Session()
    session.headers.update(headers())
    for cookie in cookies:
        name, value = cookie.get("name"), cookie.get("value")
        if name and value:
            session.cookies.set(str(name), str(value), domain=cookie.get("domain", ".instagram.com"))
    csrf = next((str(cookie.get("value")) for cookie in cookies if cookie.get("name") == "csrftoken"), "")
    session.headers.update({"X-CSRFToken": csrf, "X-Requested-With": "XMLHttpRequest"})
    return session


def public_session() -> requests.Session:
    session = requests.Session()
    session.headers.update(headers())
    return session


def registry() -> dict[str, str]:
    path = Path(__file__).parent / "engine" / "instagram_source_registry.json"
    rows = json.loads(path.read_text(encoding="utf-8"))
    return {
        str(row.get("username") or "").lower().lstrip("@"): str(row.get("user_id") or "")
        for row in rows
        if row.get("username") and row.get("user_id")
    }


def probe(response: requests.Response) -> dict[str, Any]:
    content_type = response.headers.get("content-type", "").split(";", 1)[0]
    return {
        "status": response.status_code,
        "content_type": content_type,
        "bytes": len(response.content),
        "final_url": response.url,
        "ok": response.status_code == 200 and content_type == "application/json",
    }


def request_probe(
    session: requests.Session,
    url: str,
    *,
    params: dict[str, Any],
    timeout: int,
) -> tuple[requests.Response | None, dict[str, Any]]:
    try:
        response = session.get(url, params=params, timeout=timeout)
        return response, probe(response)
    except requests.RequestException as exc:
        return None, {
            "status": None,
            "content_type": None,
            "bytes": 0,
            "final_url": url,
            "ok": False,
            "error": f"{type(exc).__name__}: {exc}",
        }


def exact_user_id(payload: dict[str, Any], username: str) -> str:
    target = username.lower().lstrip("@")
    profile = payload.get("data", {}).get("user", {})
    if str(profile.get("username") or "").lower() == target:
        return str(profile.get("id") or profile.get("pk") or "")
    for entry in payload.get("users", []):
        user = entry.get("user", {})
        if str(user.get("username") or "").lower() == target:
            return str(user.get("pk") or user.get("id") or "")
    return ""


def timestamp(item: dict[str, Any]) -> int:
    return int(item.get("taken_at") or item.get("device_timestamp") or 0)


def caption(item: dict[str, Any]) -> str:
    raw = item.get("caption")
    return str(raw.get("text") or "") if isinstance(raw, dict) else str(raw or "")


def engagement(item: dict[str, Any]) -> int:
    return (
        int(item.get("like_count") or 0)
        + int(item.get("comment_count") or 0) * 2
        + int(item.get("play_count") or item.get("view_count") or 0) // 100
    )


def date_bounds(date_from: str | None, date_to: str | None) -> tuple[int, int]:
    lower = 0
    upper = int(time.time()) + 86400
    if date_from:
        lower = int(
            datetime.combine(
                datetime.fromisoformat(date_from).date(), day_time.min, tzinfo=JAKARTA
            ).timestamp()
        )
    if date_to:
        upper = int(
            datetime.combine(
                datetime.fromisoformat(date_to).date(), day_time.max, tzinfo=JAKARTA
            ).timestamp()
        )
    return lower, upper


def run_source(
    username: str,
    known_id: str,
    auth: requests.Session,
    public: requests.Session,
    terms: list[str],
    lower: int,
    upper: int,
) -> dict[str, Any]:
    started = datetime.now(JAKARTA)
    endpoints: dict[str, Any] = {}
    user_id = known_id

    profile_response, endpoints["profile_authenticated"] = request_probe(
        auth, PROFILE_ENDPOINT, params={"username": username}, timeout=20
    )
    if profile_response is not None and endpoints["profile_authenticated"]["ok"]:
        user_id = exact_user_id(profile_response.json(), username) or user_id

    if not user_id:
        search_response, endpoints["top_search_authenticated"] = request_probe(
            auth, TOP_SEARCH_ENDPOINT, params={"query": username}, timeout=20
        )
        if search_response is not None and endpoints["top_search_authenticated"]["ok"]:
            user_id = exact_user_id(search_response.json(), username)

    items: list[dict[str, Any]] = []
    if user_id:
        feed_url = PUBLIC_FEED_TEMPLATE.format(user_id=user_id)
        cookie_response, endpoints["feed_authenticated"] = request_probe(
            auth, feed_url, params={"count": 35}, timeout=25
        )
        public_response, endpoints["feed_public_cookie_free"] = request_probe(
            public, feed_url, params={"count": 35}, timeout=25
        )
        if public_response is not None and endpoints["feed_public_cookie_free"]["ok"]:
            items = public_response.json().get("items") or []
        elif cookie_response is not None and endpoints["feed_authenticated"]["ok"]:
            items = cookie_response.json().get("items") or []

    in_date = [item for item in items if lower <= timestamp(item) <= upper]
    matched = [
        item
        for item in in_date
        if not terms or any(term in normalize(caption(item)) for term in terms)
    ]
    ranked = sorted(matched, key=engagement, reverse=True)
    feed_ok = bool(
        endpoints.get("feed_public_cookie_free", {}).get("ok")
        or endpoints.get("feed_authenticated", {}).get("ok")
    )
    status = "MATCHED" if ranked else "NO_MATCH" if feed_ok else "SOURCE_ERROR"
    latest = max((timestamp(item) for item in items), default=0)
    finished = datetime.now(JAKARTA)
    pipeline = {
        "fetch_feed": len(items),
        "filter_date": len(in_date),
        "filter_keyword": len(matched),
        "sort_engagement": len(ranked),
        "save_database_ready": len(ranked),
    }
    print(
        f"[{username}] Fetch Feed ({len(items)} post) -> Filter Tanggal ({len(in_date)} post) "
        f"-> Filter Keyword ({len(matched)} post) -> Sort Engagement ({len(ranked)} post) "
        "-> Simpan Database",
        file=sys.stderr,
    )
    return {
        "username": username,
        "user_id_resolved": bool(user_id),
        "cookie_injected": True,
        "status": status,
        "feed_accessible": feed_ok,
        "latest_posts": len(items),
        "matched_posts": len(ranked),
        "latest_post_at": datetime.fromtimestamp(latest, JAKARTA).isoformat() if latest else None,
        "synchronized_at": finished.isoformat(),
        "duration_ms": round((finished - started).total_seconds() * 1000),
        "endpoints": endpoints,
        "pipeline": pipeline,
        "top_matches": [
            {
                "shortcode": item.get("code") or item.get("shortcode"),
                "caption": caption(item)[:240],
                "taken_at": datetime.fromtimestamp(timestamp(item), JAKARTA).isoformat(),
                "engagement": engagement(item),
            }
            for item in ranked[:10]
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Validasi endpoint dan pipeline Instagram per media")
    parser.add_argument("--session-file")
    parser.add_argument("--sources", default=",".join(DEFAULT_SOURCES))
    parser.add_argument("--keyword", default="")
    parser.add_argument("--date-from")
    parser.add_argument("--date-to")
    parser.add_argument("--output")
    args = parser.parse_args()

    path = session_path(args.session_file)
    cookies = load_cookies(path)
    auth = authenticated_session(cookies)
    public = public_session()
    source_ids = registry()
    sources = [value.strip().lower().lstrip("@") for value in args.sources.split(",") if value.strip()]
    terms = [normalize(value) for value in re.split(r"[,\n]+", args.keyword) if normalize(value)]
    lower, upper = date_bounds(args.date_from, args.date_to)
    results = [run_source(source, source_ids.get(source, ""), auth, public, terms, lower, upper) for source in sources]
    report = {
        "checked_at": datetime.now(JAKARTA).isoformat(),
        "session": {
            "file_found": path.exists(),
            "cookie_count": len(cookies),
            "required_cookies_present": True,
            "values_redacted": True,
        },
        "keyword_terms": terms,
        "sources": results,
        "summary": {
            "healthy": sum(result["feed_accessible"] for result in results),
            "source_error": sum(result["status"] == "SOURCE_ERROR" for result in results),
            "no_match": sum(result["status"] == "NO_MATCH" for result in results),
            "matched": sum(result["status"] == "MATCHED" for result in results),
        },
    }
    serialized = json.dumps(report, ensure_ascii=False, indent=2)
    print(serialized)
    if args.output:
        Path(args.output).write_text(serialized + "\n", encoding="utf-8")
    return 2 if report["summary"]["source_error"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
