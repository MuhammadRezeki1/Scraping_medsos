import asyncio
from contextlib import contextmanager
import os
import re
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from app.core.config import get_settings


class InstagramScrapingEngine:
    async def run(self, actor: str, params: dict[str, Any]) -> dict[str, Any]:
        settings = get_settings()
        if not settings.instagram_local_scraper_enabled:
            return self._placeholder(actor, params)
        return await asyncio.to_thread(self._run_sync, actor, params)

    def _run_sync(self, actor: str, params: dict[str, Any]) -> dict[str, Any]:
        engine_dir = Path(get_settings().instagram_engine_dir).resolve()
        if not engine_dir.exists():
            return self._placeholder(actor, params, reason=f"Engine dir not found: {engine_dir}")

        old_cwd = os.getcwd()
        if str(engine_dir) not in sys.path:
            sys.path.insert(0, str(engine_dir))
        os.chdir(engine_dir)
        try:
            with self._fast_scraper_env():
                if actor == "profile_summary":
                    from profile_scraper import InstagramProfileScraper

                    username = self._normalize_username(params.get("username"))
                    with InstagramProfileScraper() as scraper:
                        return scraper.scrape_profile(username)

                if actor == "profile_posts":
                    from profile_scraper import InstagramProfileScraper

                    username = self._normalize_username(params.get("username"))
                    max_posts = self._bounded_int(params.get("max_posts"), default=24, minimum=1, maximum=100)
                    include_comments = self._truthy(params.get("include_comments"), default=False)
                    max_comments = self._bounded_int(params.get("max_comments_per_post"), default=10, minimum=0, maximum=100)
                    max_replies = self._bounded_int(params.get("max_replies_per_comment"), default=5, minimum=0, maximum=50)
                    with InstagramProfileScraper() as scraper:
                        return scraper.scrape_profile_posts(
                            username,
                            date_from=params.get("date_from"),
                            date_to=params.get("date_to"),
                            max_posts=max_posts,
                            include_comments=include_comments,
                            max_comments_per_post=max_comments,
                            max_replies_per_comment=max_replies,
                        )

                if actor == "hashtag_search":
                    from search_scraper import InstagramSearchScraper

                    hashtag = str(params.get("hashtag") or "").strip().lstrip("#")
                    max_posts = self._bounded_int(params.get("max_posts"), default=60, minimum=1, maximum=300)
                    recent_pages = self._bounded_int(
                        params.get("recent_pages"),
                        default=2 if max_posts <= 100 else 5,
                        minimum=1,
                        maximum=8,
                    )
                    include_top = self._truthy(params.get("include_top"), default=True)
                    include_recent = self._truthy(params.get("include_recent"), default=True)
                    with InstagramSearchScraper() as scraper:
                        return scraper.search_hashtag(
                            hashtag,
                            max_posts=max_posts,
                            include_top=include_top,
                            include_recent=include_recent,
                            recent_pages=recent_pages,
                        )

                if actor == "keyword_search":
                    from search_scraper import InstagramSearchScraper

                    keyword = str(params.get("keyword") or "").strip()
                    required_groups = params.get("required_term_groups")
                    if isinstance(required_groups, list):
                        focused_terms = [
                            str(group[0]).strip()
                            for group in required_groups[:3]
                            if isinstance(group, list) and group and str(group[0]).strip()
                        ]
                        if len(focused_terms) >= 2:
                            keyword = ", ".join(focused_terms)
                    max_posts = self._bounded_int(params.get("max_posts"), default=60, minimum=1, maximum=300)
                    max_hashtags = self._bounded_int(params.get("max_hashtags"), default=3, minimum=1, maximum=6)
                    per_hashtag_pages = self._bounded_int(
                        params.get("per_hashtag_pages"),
                        default=1 if max_posts <= 100 else 2,
                        minimum=1,
                        maximum=5,
                    )
                    include_recent = self._truthy(params.get("include_recent"), default=True)
                    with InstagramSearchScraper() as scraper:
                        return scraper.search_keyword(
                            keyword,
                            max_posts=max_posts,
                            max_hashtags=max_hashtags,
                            per_hashtag_pages=per_hashtag_pages,
                            include_recent=include_recent,
                        )

                if actor in {"post_stats", "reels_stats"}:
                    from scraper_post import InstagramScraperV16

                    post_url = self._normalize_instagram_url(
                        params.get("post_url") or params.get("reel_url") or params.get("url")
                    )
                    with InstagramScraperV16() as scraper:
                        return scraper.scrape_post_unified(
                            post_url,
                            max_comments=1,
                            include_replies=False,
                            scrape_likers=False,
                            max_likers=0,
                            page_delay_min=0.8,
                            page_delay_max=1.4,
                        )

                if actor in {
                    "post_comments",
                    "post_comments_only",
                    "post_comments_with_replies",
                    "reels_comments",
                    "reels_comments_with_replies",
                }:
                    from scraper_post import InstagramScraperV16

                    post_url = self._normalize_instagram_url(
                        params.get("post_url") or params.get("reel_url") or params.get("url")
                    )
                    max_comments = self._bounded_int(params.get("max_comments"), default=80, minimum=1, maximum=1000)
                    max_replies = self._bounded_int(params.get("max_replies_per_comment"), default=20, minimum=0, maximum=100)
                    include_replies = actor in {"post_comments", "post_comments_with_replies", "reels_comments_with_replies"}
                    with InstagramScraperV16() as scraper:
                        return scraper.scrape_post_comments(
                            post_url,
                            max_comments,
                            include_replies=include_replies,
                            max_replies_per_comment=max_replies,
                        )

                if actor == "post_likes":
                    from scraper_post import InstagramScraperV16

                    post_url = self._normalize_instagram_url(params.get("post_url") or params.get("url"))
                    max_likes = self._bounded_int(params.get("max_likes"), default=1000, minimum=1, maximum=10000)
                    aggressive_likers = self._truthy(params.get("aggressive_likers"), default=False)
                    with InstagramScraperV16() as scraper:
                        return scraper.scrape_post_likers(
                            post_url,
                            max_likers=max_likes,
                            aggressive_likers=aggressive_likers,
                        )

            return self._placeholder(actor, params, reason="Actor adapter is not implemented yet")
        finally:
            os.chdir(old_cwd)

    @contextmanager
    def _fast_scraper_env(self):
        fast_values = {
            "IG_SKIP_WARMUP": "true",
            "IG_FAST_SEARCH": "true",
            "IG_FAST_POST": "true",
            "SESSION_FILE": str(Path(get_settings().instagram_session_file).resolve()),
            "SESSION_DIR": str(Path(get_settings().instagram_session_file).resolve().parent),
        }
        old_values = {key: os.environ.get(key) for key in fast_values}
        os.environ.update(fast_values)
        try:
            yield
        finally:
            for key, value in old_values.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value

    def _bounded_int(self, raw: Any, *, default: int, minimum: int, maximum: int) -> int:
        try:
            value = int(raw)
        except (TypeError, ValueError):
            value = default
        return max(minimum, min(value, maximum))

    def _truthy(self, raw: Any, *, default: bool) -> bool:
        if raw is None:
            return default
        if isinstance(raw, bool):
            return raw
        return str(raw).strip().lower() in {"1", "true", "yes", "y", "on"}

    def _normalize_username(self, raw: Any) -> str:
        value = str(raw or "").strip()
        if not value:
            return ""
        value = value.split("?", 1)[0].split("#", 1)[0].rstrip("/")
        if "instagram.com" in value.lower():
            parsed = urlparse(value if re.match(r"^https?://", value, re.I) else f"https://{value}")
            parts = [part for part in parsed.path.split("/") if part]
            if parts and parts[0].lower() not in {"p", "reel", "reels", "tv", "stories", "explore", "accounts"}:
                return parts[0].lstrip("@").lower()
        return value.lstrip("@").lower()

    def _normalize_instagram_url(self, raw: Any) -> str:
        value = str(raw or "").strip()
        if not value:
            return ""
        value = re.sub(r"^https?:https?://", "https://", value, flags=re.I)
        value = value.replace("https://https://", "https://").replace("http://http://", "http://")
        if "instagram.com" in value.lower() and not re.match(r"^https?://", value, re.I):
            value = f"https://{value.lstrip('/')}"
        return value

    def _placeholder(self, actor: str, params: dict[str, Any], reason: str = "Local scraper disabled") -> dict[str, Any]:
        return {
            "success": True,
            "actor": actor,
            "params": params,
            "items": [],
            "message": reason,
        }


instagram_scraping_engine = InstagramScrapingEngine()
