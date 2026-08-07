"""Instagram scrape timing — fast mode tanpa mengorbankan load metadata."""
from __future__ import annotations

import os
import random

SKIP_WARMUP = os.getenv("IG_SKIP_WARMUP", os.getenv("TIKTOK_SKIP_WARMUP", "false")).lower() == "true"
FAST_SEARCH = os.getenv("IG_FAST_SEARCH", os.getenv("TIKTOK_FAST_SEARCH", "false")).lower() == "true" or SKIP_WARMUP
FAST_POST = os.getenv("IG_FAST_POST", os.getenv("TIKTOK_FAST_POST", "false")).lower() == "true" or SKIP_WARMUP


def homepage_sleep() -> float:
    if FAST_POST:
        return random.uniform(4.5, 5.5)
    if FAST_SEARCH:
        return random.uniform(0.8, 1.4)
    return 5.0


def after_nav_sleep() -> float:
    return random.uniform(3.5, 5.0) if FAST_POST else (random.uniform(1.5, 2.5) if FAST_SEARCH else 6.0)


def comment_fetch_settle_sleep() -> float:
    # Search/comment workers already performed a real navigation and retain the
    # rate-limit backoff below. A shorter settle is enough in fast search mode.
    return random.uniform(2.5, 3.8) if FAST_POST or FAST_SEARCH else random.uniform(4.0, 6.0)


def profile_nav_sleep() -> float:
    return random.uniform(1.0, 1.8) if FAST_SEARCH else random.uniform(4, 6)


def page_gap_sleep() -> float:
    return random.uniform(0.7, 1.2) if FAST_SEARCH else random.uniform(1.5, 3.0)


def rate_limit_wait(default: int = 60, extended: int = 90) -> int:
    if FAST_SEARCH or FAST_POST:
        return min(25, default // 2)
    return default


def goto_wait_until() -> str:
    return "domcontentloaded" if FAST_POST else ("commit" if FAST_SEARCH else "domcontentloaded")


def goto_timeout_ms() -> int:
    return 25000 if FAST_POST else (15000 if FAST_SEARCH else 30000)


def likers_page_delay() -> tuple[float, float]:
    if FAST_POST:
        return (0.6, 1.1)
    return (float(os.getenv("LIKERS_PAGE_DELAY_MIN", "1.5")), float(os.getenv("LIKERS_PAGE_DELAY_MAX", "3.0")))
