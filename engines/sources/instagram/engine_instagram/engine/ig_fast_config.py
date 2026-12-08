"""Instagram scrape timing — fast mode tanpa mengorbankan load metadata."""
from __future__ import annotations

import os
import random
import time
from typing import Any

SKIP_WARMUP = os.getenv("IG_SKIP_WARMUP", os.getenv("TIKTOK_SKIP_WARMUP", "false")).lower() == "true"
FAST_SEARCH = os.getenv("IG_FAST_SEARCH", os.getenv("TIKTOK_FAST_SEARCH", "false")).lower() == "true" or SKIP_WARMUP
FAST_POST = os.getenv("IG_FAST_POST", os.getenv("TIKTOK_FAST_POST", "false")).lower() == "true" or SKIP_WARMUP


def homepage_sleep() -> float:
    if SKIP_WARMUP:
        return random.uniform(0.8, 1.4)
    if FAST_POST or FAST_SEARCH:
        return random.uniform(4.5, 6.5)
    return random.uniform(5.0, 8.0)


def after_nav_sleep() -> float:
    if SKIP_WARMUP:
        return random.uniform(1.5, 2.5)
    if FAST_POST or FAST_SEARCH:
        return random.uniform(3.5, 5.5)
    return random.uniform(4.0, 7.0)


def comment_fetch_settle_sleep() -> float:
    # Search/comment workers already performed a real navigation and retain the
    # rate-limit backoff below. A shorter settle is enough in fast search mode.
    return random.uniform(2.5, 3.8) if SKIP_WARMUP else random.uniform(4.0, 7.0)


def profile_nav_sleep() -> float:
    return random.uniform(1.0, 1.8) if SKIP_WARMUP else random.uniform(4.0, 7.0)


def page_gap_sleep() -> float:
    try:
        minimum = max(0.0, float(os.getenv("INSTAGRAM_PAGE_GAP_MIN_SECONDS", "8")))
    except (TypeError, ValueError):
        minimum = 8.0
    try:
        maximum = max(0.0, float(os.getenv("INSTAGRAM_PAGE_GAP_MAX_SECONDS", "15")))
    except (TypeError, ValueError):
        maximum = 15.0
    lower, upper = sorted((minimum, maximum))
    return random.uniform(lower, upper)


def rate_limit_wait(default: int = 60, extended: int = 90) -> int:
    if SKIP_WARMUP:
        return min(25, default // 2)
    return default


def goto_wait_until() -> str:
    return "domcontentloaded" if FAST_POST else ("commit" if FAST_SEARCH else "domcontentloaded")


def goto_timeout_ms() -> int:
    return 25000 if FAST_POST else (15000 if FAST_SEARCH else 30000)


def navigation_retry_attempts() -> int:
    """Bound transient homepage retries without multiplying scheduler retries."""
    try:
        configured = int(os.getenv("IG_NAVIGATION_RETRY_ATTEMPTS", "3"))
    except ValueError:
        configured = 3
    return min(5, max(1, configured))


def navigation_retry_delay_seconds(attempt: int) -> float:
    try:
        base = max(0.1, float(os.getenv("IG_NAVIGATION_RETRY_DELAY_SECONDS", "1.5")))
    except ValueError:
        base = 1.5
    return min(8.0, base * max(1, attempt) + random.uniform(0.1, 0.5))


def is_transient_navigation_error(error: BaseException) -> bool:
    message = str(error).lower()
    return any(
        marker in message
        for marker in (
            "err_connection_refused",
            "err_connection_reset",
            "err_connection_closed",
            "err_name_not_resolved",
            "err_network_changed",
            "err_timed_out",
            "timeout",
            "timed out",
        )
    )


def navigate_instagram_home(page: Any) -> Any:
    """Open Instagram with a bounded fallback from DOM-ready to response commit.

    The first attempt preserves the configured behavior. A transient transport
    failure retries on the same browser page and waits only for the response
    commit, preventing optional Instagram resources from turning an otherwise
    usable page into a 25-second startup failure.
    """
    attempts = navigation_retry_attempts()
    timeout_ms = goto_timeout_ms()
    for attempt in range(1, attempts + 1):
        try:
            return page.goto(
                "https://www.instagram.com/",
                wait_until=goto_wait_until() if attempt == 1 else "commit",
                timeout=timeout_ms if attempt == 1 else max(30_000, timeout_ms),
            )
        except Exception as error:
            if not is_transient_navigation_error(error) or attempt >= attempts:
                raise
            try:
                page.goto("about:blank", wait_until="commit", timeout=5_000)
            except Exception:
                pass
            time.sleep(navigation_retry_delay_seconds(attempt))


def likers_page_delay() -> tuple[float, float]:
    if FAST_POST:
        return (0.6, 1.1)
    return (float(os.getenv("LIKERS_PAGE_DELAY_MIN", "1.5")), float(os.getenv("LIKERS_PAGE_DELAY_MAX", "3.0")))
