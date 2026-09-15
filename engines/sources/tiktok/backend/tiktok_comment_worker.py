"""Persistent single-owner process for TikTok checkpoint comment jobs.

The bridge communicates with this process over JSON lines.  The process owns
the Playwright objects for their full lifecycle, so authenticated browser state
can safely be reused without sharing thread-bound Playwright objects.
"""

from __future__ import annotations

import contextlib
import json
import os
import random
import sys
import time
import traceback
from typing import Any, Dict, Optional


ENGINE_DIR = os.environ.get(
    "TIKTOK_ENGINE_DIR",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "engine"),
)
sys.path.insert(0, ENGINE_DIR)

_scraper: Optional[Any] = None
_session_ready = False
_last_job_finished = 0.0
LANE_ID = os.getenv("TIKTOK_COMMENT_LANE_ID", "1")


def _log(message: str) -> None:
    print(f"[persistent-comment-worker lane={LANE_ID}] {message}", file=sys.stderr, flush=True)


def _close_scraper(*, shutdown: bool = False) -> None:
    global _scraper, _session_ready
    closed = _scraper is not None
    if _scraper is not None:
        with contextlib.suppress(Exception):
            _scraper.close()
    _scraper = None
    _session_ready = False
    if shutdown and closed:
        _log("browser_closed")


def _create_scraper() -> Any:
    global _scraper
    import tiktok_scraper

    if os.getenv("TIKTOK_COMMENT_FAST_MODE", "False").lower() == "true":
        os.environ["TIKTOK_WARMUP_SECONDS"] = os.getenv(
            "TIKTOK_COMMENT_WARMUP_SECONDS", "4"
        )
    class_name = os.getenv("TIKTOK_SCRAPER_CLASS", "TikTokScraperV58")
    scraper_class = getattr(tiktok_scraper, class_name)
    _scraper = scraper_class()
    return _scraper


def _initialize_session(*, recovery: bool) -> Any:
    """Create or recover the one browser owned by this worker process."""
    global _session_ready
    scraper = _scraper or _create_scraper()
    if recovery:
        _log("session_recovery=true")
    scraper.initialize_browser()
    warm_up = getattr(scraper, "_warm_up_session", None)
    if callable(warm_up):
        warm_up()
    health = scraper.session_health()
    if not health.get("healthy"):
        _session_ready = False
        raise RuntimeError(
            f"TikTok session unhealthy after initialization: {health.get('reason')}"
        )
    _session_ready = True
    _log("browser_created")
    _log("session_authenticated")
    return scraper


def _get_healthy_scraper() -> tuple[Any, bool]:
    """Return the single healthy scraper, rebuilding it at most once."""
    global _session_ready
    if _scraper is None or not _session_ready:
        return _initialize_session(recovery=False), False
    health = _scraper.session_health()
    if health.get("healthy"):
        return _scraper, True
    _session_ready = False
    _log(f"session unhealthy ({health.get('reason', 'unknown')})")
    return _initialize_session(recovery=True), False


def _recover_after_failure() -> None:
    """Recover only when a failed job also invalidated the browser session."""
    global _session_ready
    if _scraper is None:
        return
    health = _scraper.session_health()
    if health.get("healthy"):
        return
    _session_ready = False
    try:
        _initialize_session(recovery=True)
    except Exception as error:
        _log(f"session recovery failed: {error}")
        _close_scraper()


def _park_browser(scraper: Any) -> None:
    """Keep cookies/profile alive while stopping TikTok's idle page workload."""
    page = getattr(scraper, "page", None)
    if page is None:
        return
    direct_fetch_enabled = (
        os.getenv("TIKTOK_COMMENT_DIRECT_FETCH", "True").lower() == "true"
    )
    current_url = str(getattr(page, "url", "") or "")
    if direct_fetch_enabled and current_url.lower().startswith(
        ("https://www.tiktok.com/", "https://tiktok.com/")
    ):
        with contextlib.suppress(Exception):
            page.evaluate(
                """() => {
                    window.stop();
                    document.querySelectorAll('video').forEach((video) => video.pause());
                }"""
            )
        _log("browser_origin_retained")
        return
    with contextlib.suppress(Exception):
        page.goto("about:blank", wait_until="commit", timeout=5_000)
        _log("browser_parked")


def _pace_comment_jobs() -> None:
    if _last_job_finished <= 0:
        return
    minimum = max(0.0, float(os.getenv("TIKTOK_MIN_GAP_SECONDS", "8")))
    inter_min = max(0.0, float(os.getenv("TIKTOK_COMMENT_INTER_POST_MIN", "3")))
    inter_max = max(inter_min, float(os.getenv("TIKTOK_COMMENT_INTER_POST_MAX", "5")))
    target_gap = max(minimum, random.uniform(inter_min, inter_max))
    remaining = target_gap - (time.monotonic() - _last_job_finished)
    if remaining > 0:
        _log(f"inter_post_pacing={remaining:.1f}s")
        time.sleep(remaining)


def _handle(payload: Dict[str, Any]) -> Dict[str, Any]:
    global _last_job_finished
    _pace_comment_jobs()
    scraper, reused = _get_healthy_scraper()
    _log(f"job start; session_reused={str(reused).lower()}")
    result = scraper.scrape_all_checkpointed(
        str(payload["url"]),
        batch_size=int(payload["batch_size"]),
        max_total=int(payload["max_total"]),
        analyze_sentiment=bool(payload.get("analyze_sentiment", False)),
        sort_type=int(payload.get("sort_type", 0)),
        cooldown_min=int(payload.get("cooldown_min", 10)),
        cooldown_max=int(payload.get("cooldown_max", 20)),
        adaptive=bool(payload.get("adaptive", False)),
        confidence_threshold=float(payload.get("confidence_threshold", 0.92)),
        soft_timeout_seconds=float(payload.get("soft_timeout_seconds", 150)),
        hard_timeout_seconds=float(payload.get("hard_timeout_seconds", 180)),
        prefer_direct_fetch=(
            os.getenv("TIKTOK_COMMENT_DIRECT_FETCH", "True").lower() == "true"
        ),
        expected_comment_count=int(payload.get("expected_comment_count", 0) or 0),
    )
    _log(
        "job complete; "
        f"session_reused={str(reused).lower()} "
        f"comments={result.get('comments_count', 0)} "
        f"batches={result.get('batches', 0)}"
    )
    _park_browser(scraper)
    _last_job_finished = time.monotonic()
    return result


def main() -> None:
    _log("Worker startup")
    try:
        with contextlib.redirect_stdout(sys.stderr):
            _initialize_session(recovery=False)
        _log("ready")
        for raw_line in sys.stdin:
            raw_line = raw_line.strip()
            if not raw_line:
                continue
            try:
                payload = json.loads(raw_line)
                with contextlib.redirect_stdout(sys.stderr):
                    response = _handle(payload)
            except Exception as error:
                _log(f"job failed: {error}")
                with contextlib.redirect_stdout(sys.stderr):
                    _recover_after_failure()
                response = {
                    "error": str(error),
                    "traceback": traceback.format_exc()[-1000:],
                    "success": False,
                    "comments": [],
                    "comments_count": 0,
                }
            print(json.dumps(response, ensure_ascii=False, default=str), flush=True)
    finally:
        _close_scraper(shutdown=True)


if __name__ == "__main__":
    main()
