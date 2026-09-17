from __future__ import annotations

import os
import sys
import threading
import time
import unittest
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch


BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, BACKEND_DIR)

import tiktok_comment_worker as worker  # noqa: E402
import main as bridge  # noqa: E402
from adaptive_comments import evaluate, should_stop_adaptive  # noqa: E402
from tiktok_comment_lanes import CommentJobCancelled  # noqa: E402
from tiktok_scraper_checkpoint import TikTokCheckpointMixin  # noqa: E402


class FakeScraper:
    def __init__(self, healthy: bool = True) -> None:
        self.healthy = healthy
        self.initialize_calls = 0
        self.close_calls = 0
        self.warm_up_calls = 0
        self.scrape_calls = 0
        self.page = None
        self.last_kwargs = {}

    def session_health(self) -> dict:
        return {"healthy": self.healthy, "reason": "test"}

    def initialize_browser(self) -> None:
        self.initialize_calls += 1
        self.healthy = True

    def _warm_up_session(self) -> None:
        self.warm_up_calls += 1

    def scrape_all_checkpointed(self, _url: str, **_kwargs) -> dict:
        self.scrape_calls += 1
        self.last_kwargs = _kwargs
        return {"comments_count": 1, "batches": 1}

    def close(self) -> None:
        self.close_calls += 1


class FakePage:
    def __init__(self, url: str = "about:blank") -> None:
        self.url = url
        self.goto_calls: list[str] = []

    def goto(self, *_args, **_kwargs) -> None:
        if _args:
            self.url = str(_args[0])
            self.goto_calls.append(self.url)
        return None

    def evaluate(self, *_args, **_kwargs) -> None:
        return None


class EmptyDeadlineScraper(TikTokCheckpointMixin):
    def __init__(self) -> None:
        self.page = FakePage()
        self.sentiment = SimpleNamespace(mode="rule_only")

    def initialize_browser(self) -> None:
        return None

    def _parse_url(self, _url: str) -> dict:
        return {"is_shortlink": False, "video_id": "123", "username": "example"}

    def _warm_up_session(self) -> None:
        return None

    def _detect_captcha(self) -> bool:
        return False

    def _close_popups(self) -> None:
        return None

    def _resolve_metadata(self, parsed: dict) -> dict:
        return dict(parsed)

    def _extract_caption_multi_strategy(self) -> str:
        return "Posting TikTok valid"

    def _fetch_batch_cdp_tiktok(
        self,
        _video_id: str,
        _batch_size: int,
        _start_cursor: int | None,
        _sort_type: int,
        _request_deadline: float | None = None,
        _page_limit: int = 200,
    ) -> tuple[list[dict], int | None, bool]:
        self._checkpoint_interrupted_reason = "request_deadline"
        return [], None, True


class StableCheckpointScraper(EmptyDeadlineScraper):
    def __init__(self) -> None:
        super().__init__()
        self.fetch_calls = 0

    def _resolve_metadata(self, parsed: dict) -> dict:
        return {**parsed, "comment_count": 100}

    def _fetch_batch_cdp_tiktok(
        self,
        _video_id: str,
        _batch_size: int,
        _start_cursor: int | None,
        _sort_type: int,
        _request_deadline: float | None = None,
        _page_limit: int = 200,
    ) -> tuple[list[dict], int | None, bool]:
        self.fetch_calls += 1
        offset = (self.fetch_calls - 1) * 20
        comments = [
            {
                "comment_id": f"comment-{offset + index:03d}",
                "username": f"user-{offset + index:03d}",
                "text": f"Komentar substantif nomor {offset + index}",
                "like_count": 0,
                "reply_count": 0,
                "created_at": 10_000 - offset - index,
            }
            for index in range(20)
        ]
        self._checkpoint_interrupted_reason = None
        return comments, self.fetch_calls * 20, True


class DirectCheckpointScraper(StableCheckpointScraper):
    def __init__(
        self,
        *,
        fail_direct_once: bool = False,
        direct_failure_reason: str = "request_timeout_exhausted",
    ) -> None:
        super().__init__()
        self.page = FakePage("https://www.tiktok.com/")
        self.fail_direct_once = fail_direct_once
        self.direct_failure_reason = direct_failure_reason
        self.navigation_calls = 0
        self.request_deadlines: list[float | None] = []

    def _warm_up_session(self) -> None:
        self.navigation_calls += 1

    def _fetch_batch_cdp_tiktok(
        self,
        video_id: str,
        batch_size: int,
        start_cursor: int | None,
        sort_type: int,
        request_deadline: float | None = None,
        page_limit: int = 200,
    ) -> tuple[list[dict], int | None, bool]:
        self.request_deadlines.append(request_deadline)
        if self.fail_direct_once and self.fetch_calls == 0:
            self.fetch_calls += 1
            self._checkpoint_interrupted_reason = self.direct_failure_reason
            return [], None, True
        return super()._fetch_batch_cdp_tiktok(
            video_id,
            batch_size,
            start_cursor,
            sort_type,
            request_deadline,
            page_limit,
        )


class ShortFirstPageScraper(DirectCheckpointScraper):
    def __init__(self) -> None:
        super().__init__()
        self.page_limits: list[int] = []
        self.cursors: list[int | None] = []

    def _fetch_batch_cdp_tiktok(
        self,
        _video_id: str,
        _batch_size: int,
        start_cursor: int | None,
        _sort_type: int,
        _request_deadline: float | None = None,
        page_limit: int = 200,
    ) -> tuple[list[dict], int | None, bool]:
        self.page_limits.append(page_limit)
        self.cursors.append(start_cursor)
        count = 18 if not start_cursor else 20
        comments = [
            {
                "comment_id": f"short-{(start_cursor or 0) + index}",
                "username": f"user-{index}",
                "text": f"Komentar valid nomor {index}",
                "like_count": index,
            }
            for index in range(count)
        ]
        self._checkpoint_interrupted_reason = None
        return comments, (start_cursor or 0) + 20, True


class InterruptedAfterPageScraper(ShortFirstPageScraper):
    def _fetch_batch_cdp_tiktok(
        self,
        video_id: str,
        batch_size: int,
        start_cursor: int | None,
        sort_type: int,
        request_deadline: float | None = None,
        page_limit: int = 200,
    ) -> tuple[list[dict], int | None, bool]:
        if start_cursor:
            self._checkpoint_interrupted_reason = "request_timeout_exhausted"
            return [], start_cursor, True
        return super()._fetch_batch_cdp_tiktok(
            video_id, batch_size, start_cursor, sort_type, request_deadline, page_limit
        )


class RetryingRequestPage:
    def __init__(self, responses: list[dict]) -> None:
        self.responses = list(responses)
        self.timeouts: list[int] = []

    def evaluate(self, _script: str, payload: dict) -> dict:
        self.timeouts.append(int(payload["timeoutMs"]))
        return self.responses.pop(0)


class RequestRetryScraper(TikTokCheckpointMixin):
    def __init__(self, responses: list[dict]) -> None:
        self.page = RetryingRequestPage(responses)

    def _detect_captcha(self) -> bool:
        return False


class PersistentSessionLifecycleTests(unittest.TestCase):
    def setUp(self) -> None:
        worker._scraper = None
        worker._session_ready = False

    def tearDown(self) -> None:
        worker._close_scraper()

    def test_healthy_existing_session_is_reused(self) -> None:
        fake = FakeScraper(healthy=True)
        worker._scraper = fake
        worker._session_ready = True
        result, reused = worker._get_healthy_scraper()
        self.assertIs(result, fake)
        self.assertTrue(reused)
        self.assertEqual(fake.initialize_calls, 0)

    def test_unhealthy_existing_session_recovers_once(self) -> None:
        fake = FakeScraper(healthy=False)
        worker._scraper = fake
        worker._session_ready = True
        result, reused = worker._get_healthy_scraper()
        self.assertIs(result, fake)
        self.assertFalse(reused)
        self.assertEqual(fake.initialize_calls, 1)

    def test_ten_jobs_reuse_one_initialized_browser(self) -> None:
        fake = FakeScraper(healthy=True)
        worker._scraper = fake
        worker._initialize_session(recovery=False)
        payload = {
            "url": "https://www.tiktok.com/@example/video/1",
            "batch_size": 20,
            "max_total": 100,
        }

        with patch.dict(
            os.environ,
            {
                "TIKTOK_MIN_GAP_SECONDS": "0",
                "TIKTOK_COMMENT_INTER_POST_MIN": "0",
                "TIKTOK_COMMENT_INTER_POST_MAX": "0",
            },
        ), patch.object(worker, "_log") as log:
            for _ in range(10):
                worker._handle(payload)

        self.assertEqual(fake.initialize_calls, 1)
        self.assertEqual(fake.warm_up_calls, 1)
        self.assertEqual(fake.scrape_calls, 10)
        self.assertEqual(fake.last_kwargs["soft_timeout_seconds"], 150.0)
        self.assertEqual(fake.last_kwargs["hard_timeout_seconds"], 180.0)
        self.assertEqual(
            sum(call.args == ("job start; session_reused=true",) for call in log.call_args_list),
            10,
        )

    def test_healthy_job_failure_does_not_discard_session(self) -> None:
        fake = FakeScraper(healthy=True)
        worker._scraper = fake
        worker._session_ready = True

        worker._recover_after_failure()

        self.assertIs(worker._scraper, fake)
        self.assertEqual(fake.initialize_calls, 0)
        self.assertEqual(fake.close_calls, 0)

    def test_completed_job_parks_browser_page(self) -> None:
        class FakePage:
            def __init__(self) -> None:
                self.calls = []

            def goto(self, url: str, **kwargs) -> None:
                self.calls.append((url, kwargs))

        fake = FakeScraper(healthy=True)
        fake.page = FakePage()
        worker._scraper = fake
        worker._session_ready = True

        worker._handle(
            {
                "url": "https://www.tiktok.com/@example/video/1",
                "batch_size": 20,
                "max_total": 100,
            }
        )

        self.assertEqual(fake.page.calls[0][0], "about:blank")

    def test_completed_job_retains_tiktok_origin_for_next_direct_fetch(self) -> None:
        class TikTokPage:
            url = "https://www.tiktok.com/@example/video/1"

            def __init__(self) -> None:
                self.goto_calls = []
                self.evaluate_calls = 0

            def goto(self, url: str, **_kwargs) -> None:
                self.goto_calls.append(url)

            def evaluate(self, *_args, **_kwargs) -> None:
                self.evaluate_calls += 1

        fake = FakeScraper(healthy=True)
        fake.page = TikTokPage()
        worker._scraper = fake
        worker._session_ready = True

        with patch.dict(os.environ, {"TIKTOK_COMMENT_DIRECT_FETCH": "True"}):
            worker._handle(
                {
                    "url": "https://www.tiktok.com/@example/video/1",
                    "batch_size": 20,
                    "max_total": 100,
                    "expected_comment_count": 50,
                }
            )

        self.assertEqual(fake.page.goto_calls, [])
        self.assertEqual(fake.page.evaluate_calls, 1)
        self.assertTrue(fake.last_kwargs["prefer_direct_fetch"])
        self.assertEqual(fake.last_kwargs["expected_comment_count"], 50)

    def test_headless_captcha_fails_fast_without_waiting_for_operator(self) -> None:
        import tiktok_scraper

        scraper = tiktok_scraper.TikTokScraperV58.__new__(tiktok_scraper.TikTokScraperV58)
        with patch.dict(os.environ, {"TIKTOK_HEADLESS": "True"}), patch("builtins.print"):
            started = time.monotonic()
            solved = scraper._wait_for_captcha_solve(timeout_seconds=180)

        self.assertFalse(solved)
        self.assertLess(time.monotonic() - started, 1)


class CommentBridgeConfigurationTests(unittest.TestCase):
    def test_checkpoint_worker_receives_owning_job_cancel_event(self) -> None:
        event = threading.Event()
        bridge._job_context.cancel_event = event
        try:
            with patch.object(
                bridge._comment_lanes,
                "run",
                return_value={"comments_count": 1},
            ) as run:
                bridge._run_persistent_comment_worker({"url": "video-1"}, 30)
        finally:
            bridge._job_context.cancel_event = None

        cancel_check = run.call_args.kwargs["cancel_check"]
        self.assertFalse(cancel_check())
        event.set()
        self.assertTrue(cancel_check())

    def test_cancel_endpoint_sets_event_without_stopping_other_lanes(self) -> None:
        job_id = "cancel-test-job"
        event = threading.Event()
        with bridge._jobs_lock:
            bridge._jobs[job_id] = {
                "job_id": job_id,
                "kind": "checkpoint",
                "label": "video-1",
                "status": "running",
                "created_at": "2026-09-17T00:00:00",
                "started_at": "2026-09-17T00:00:01",
                "finished_at": None,
                "result": None,
                "error": None,
                "saved_file": None,
            }
            bridge._job_cancel_events[job_id] = event
        try:
            with patch.object(bridge, "_stop_comment_worker") as stop_all:
                bridge.cancel_job(job_id)
            self.assertTrue(event.is_set())
            self.assertEqual(bridge._get_job(job_id)["status"], "cancelled")
            stop_all.assert_not_called()
        finally:
            with bridge._jobs_lock:
                bridge._jobs.pop(job_id, None)
                bridge._job_cancel_events.pop(job_id, None)
                bridge._cancelled_jobs.discard(job_id)

    def test_lane_manager_rejects_cancelled_job_before_reservation(self) -> None:
        event = threading.Event()
        event.set()
        with self.assertRaises(CommentJobCancelled):
            bridge._comment_lanes.run(
                {"url": "video-1"},
                30,
                cancel_check=event.is_set,
            )

    def test_cdp_request_timeout_retries_same_cursor_before_stopping(self) -> None:
        scraper = RequestRetryScraper(
            [
                {"error": "request_timeout", "raw": "AbortError"},
                {
                    "comments": [
                        {
                            "cid": "comment-1",
                            "text": "Komentar tersedia",
                            "digg_count": 4,
                            "create_time": 1,
                            "reply_comment_total": 0,
                            "user": {"unique_id": "user-1", "nickname": "User 1"},
                        }
                    ],
                    "cursor": 20,
                    "has_more": False,
                },
            ]
        )

        with patch.dict(
            os.environ,
            {
                "TIKTOK_COMMENT_REQUEST_TIMEOUT_SECONDS": "25",
                "TIKTOK_COMMENT_REQUEST_TIMEOUT_RETRIES": "3",
            },
        ), patch("builtins.print"), patch("tiktok_scraper_checkpoint.time.sleep"):
            comments, cursor, has_more = scraper._fetch_batch_cdp_tiktok(
                "123",
                20,
                0,
                0,
                time.monotonic() + 100,
            )

        self.assertEqual(len(comments), 1)
        self.assertEqual(cursor, 20)
        self.assertFalse(has_more)
        self.assertEqual(len(scraper.page.timeouts), 2)
        self.assertGreater(scraper.page.timeouts[0], 12_000)
        self.assertLessEqual(scraper.page.timeouts[0], 25_000)
        self.assertIsNone(scraper._checkpoint_interrupted_reason)

    def test_cdp_request_timeout_exhaustion_is_distinct_from_deadline(self) -> None:
        scraper = RequestRetryScraper(
            [
                {"error": "request_timeout", "raw": "AbortError"},
                {"error": "request_timeout", "raw": "AbortError"},
            ]
        )

        with patch.dict(
            os.environ,
            {"TIKTOK_COMMENT_REQUEST_TIMEOUT_RETRIES": "2"},
        ), patch("builtins.print"), patch("tiktok_scraper_checkpoint.time.sleep"):
            comments, _, _ = scraper._fetch_batch_cdp_tiktok(
                "123",
                20,
                0,
                0,
                time.monotonic() + 100,
            )

        self.assertEqual(comments, [])
        self.assertEqual(len(scraper.page.timeouts), 2)
        self.assertEqual(
            scraper._checkpoint_interrupted_reason,
            "request_timeout_exhausted",
        )

    def test_one_page_probe_keeps_short_valid_page_and_cursor(self) -> None:
        first_page = {
            "comments": [
                {
                    "cid": f"comment-{index}",
                    "text": f"Komentar valid nomor {index}",
                    "digg_count": index,
                    "user": {"unique_id": f"user-{index}"},
                }
                for index in range(18)
            ],
            "cursor": 20,
            "has_more": True,
        }
        scraper = RequestRetryScraper([first_page, {"error": "request_timeout"}])
        with patch("builtins.print"), patch("tiktok_scraper_checkpoint.time.sleep"):
            comments, cursor, has_more = scraper._fetch_batch_cdp_tiktok(
                "123", 20, 0, 0, time.monotonic() + 15, page_limit=1
            )

        self.assertEqual(len(comments), 18)
        self.assertEqual(cursor, 20)
        self.assertTrue(has_more)
        self.assertEqual(len(scraper.page.responses), 1)
        self.assertIsNone(scraper._checkpoint_interrupted_reason)

    def test_direct_cdp_rate_limit_and_challenge_are_guarded(self) -> None:
        for response, expected_reason in (
            ({"error": "rate_limit", "raw": "Too Many Requests"}, "rate_limit_guard"),
            ({"error": "not_json", "raw": "captcha challenge required"}, "captcha_unresolved"),
        ):
            with self.subTest(expected_reason=expected_reason):
                scraper = RequestRetryScraper([response])
                with patch("builtins.print"):
                    comments, _, _ = scraper._fetch_batch_cdp_tiktok(
                        "123",
                        20,
                        0,
                        0,
                        time.monotonic() + 30,
                    )
                self.assertEqual(comments, [])
                self.assertEqual(scraper._checkpoint_interrupted_reason, expected_reason)

    def test_expected_comments_turn_false_empty_deadline_into_retryable_failure(self) -> None:
        result = {
            "video_id": "123",
            "username": "example",
            "comment_count": 250,
            "comments_count": 0,
            "comments": [],
            "retrieval": {
                "complete": True,
                "stop_reason": "EMPTY_DEADLINE_REACHED",
                "interrupted_reason": "request_deadline",
            },
        }
        with patch.object(bridge, "_scrape_video_checkpoint_engine", return_value=result):
            with self.assertRaisesRegex(RuntimeError, "harus dicoba ulang"):
                bridge._job_scrape_video_checkpoint(
                    "https://www.tiktok.com/@example/video/123",
                    20,
                    100,
                    0,
                    4,
                    8,
                    False,
                    True,
                    0.92,
                    250,
                )

    def test_interrupted_partial_is_retryable_with_saved_cursor_not_complete(self) -> None:
        result = {
            "video_id": "123",
            "username": "example",
            "comment_count": 80,
            "comments_count": 18,
            "comments": [{"text": "valid"}] * 18,
            "retrieval": {
                "complete": False,
                "stop_reason": "SOURCE_INTERRUPTED",
                "interrupted_reason": "request_timeout_exhausted",
                "resume_cursor": 20,
            },
        }
        with patch.object(bridge, "_scrape_video_checkpoint_engine", return_value=result):
            with self.assertRaisesRegex(RuntimeError, "18 kandidat parsial.*cursor 20"):
                bridge._job_scrape_video_checkpoint(
                    "https://www.tiktok.com/@example/video/123",
                    20, 50, 0, 0, 0, False, False, 0.92, 80,
                )

    def test_checkpoint_uses_safe_fixed_batch_confidence_and_deadlines(self) -> None:
        captured = {}

        def run(payload: dict, timeout: int) -> dict:
            captured.update(payload)
            captured["bridge_timeout"] = timeout
            return {"comments_count": 1}

        with patch.dict(
            os.environ,
            {
                "TIKTOK_COMMENT_SOFT_TIMEOUT_SECONDS": "55",
                "TIKTOK_COMMENT_HARD_TIMEOUT_SECONDS": "75",
                "TIKTOK_COMMENT_BRIDGE_GRACE_SECONDS": "20",
            },
        ), patch.object(bridge, "_run_persistent_comment_worker", side_effect=run):
            bridge._scrape_video_checkpoint_engine(
                "https://www.tiktok.com/@example/video/1",
                300,
                200,
                0,
                10,
                20,
                False,
                True,
                0.5,
            )

        self.assertEqual(captured["batch_size"], 20)
        self.assertEqual(captured["max_total"], 100)
        self.assertEqual(captured["confidence_threshold"], 0.92)
        self.assertEqual(captured["soft_timeout_seconds"], 55)
        self.assertEqual(captured["hard_timeout_seconds"], 240)
        self.assertEqual(captured["bridge_timeout"], 260)
        self.assertEqual(captured["expected_comment_count"], 0)

    def test_direct_fetch_skips_per_video_navigation(self) -> None:
        scraper = DirectCheckpointScraper()
        with patch("builtins.print"), patch("tiktok_scraper_checkpoint.time.sleep"), patch(
            "tiktok_scraper_checkpoint.load_snapshot", return_value={}
        ), patch("tiktok_scraper_checkpoint.save_snapshot", return_value="snapshot.json"):
            result = scraper.scrape_all_checkpointed(
                "https://www.tiktok.com/@example/video/123",
                batch_size=20,
                max_total=20,
                analyze_sentiment=False,
                cooldown_min=0,
                cooldown_max=0,
                prefer_direct_fetch=True,
                expected_comment_count=80,
            )

        self.assertEqual(scraper.navigation_calls, 0)
        self.assertEqual(scraper.page.goto_calls, [])
        self.assertTrue(result["retrieval"]["direct_fetch_attempted"])
        self.assertTrue(result["retrieval"]["direct_fetch_succeeded"])
        self.assertFalse(result["retrieval"]["navigation_fallback_used"])
        self.assertEqual(result["comment_count"], 80)

    def test_short_first_page_continues_with_full_deadline_from_cursor(self) -> None:
        scraper = ShortFirstPageScraper()
        with patch("builtins.print"), patch("tiktok_scraper_checkpoint.time.sleep"), patch(
            "tiktok_scraper_checkpoint.load_snapshot", return_value={}
        ), patch("tiktok_scraper_checkpoint.save_snapshot", return_value="snapshot.json"):
            result = scraper.scrape_all_checkpointed(
                "https://www.tiktok.com/@example/video/123",
                batch_size=20,
                max_total=38,
                analyze_sentiment=False,
                cooldown_min=0,
                cooldown_max=0,
                prefer_direct_fetch=True,
            )

        self.assertEqual(scraper.page_limits[:2], [1, 200])
        self.assertEqual(scraper.cursors[:2], [0, 20])
        self.assertEqual(scraper.page.goto_calls, [])
        self.assertEqual(result["comments_count"], 38)
        self.assertTrue(result["retrieval"]["complete"])

    def test_interrupted_post_retry_resumes_only_from_saved_cursor(self) -> None:
        url = "https://www.tiktok.com/@example/video/123"
        with TemporaryDirectory() as snapshots, patch("builtins.print"), patch(
            "tiktok_scraper_checkpoint.time.sleep"
        ):
            first = InterruptedAfterPageScraper()
            interrupted = first.scrape_all_checkpointed(
                url,
                batch_size=20,
                max_total=38,
                analyze_sentiment=False,
                cooldown_min=0,
                cooldown_max=0,
                prefer_direct_fetch=True,
                snapshot_dir=snapshots,
            )
            second = ShortFirstPageScraper()
            completed = second.scrape_all_checkpointed(
                url,
                batch_size=20,
                max_total=38,
                analyze_sentiment=False,
                cooldown_min=0,
                cooldown_max=0,
                prefer_direct_fetch=True,
                snapshot_dir=snapshots,
            )

        self.assertEqual(interrupted["comments_count"], 18)
        self.assertTrue(completed["retrieval"]["resumed_from_cursor"])
        self.assertEqual(second.cursors[0], 20)
        self.assertEqual(completed["comments_count"], 38)

    def test_invalid_direct_fetch_falls_back_to_one_navigation(self) -> None:
        scraper = DirectCheckpointScraper(fail_direct_once=True)
        with patch("builtins.print"), patch("tiktok_scraper_checkpoint.time.sleep"), patch(
            "tiktok_scraper_checkpoint.load_snapshot", return_value={}
        ), patch("tiktok_scraper_checkpoint.save_snapshot", return_value="snapshot.json"):
            result = scraper.scrape_all_checkpointed(
                "https://www.tiktok.com/@example/video/123",
                batch_size=20,
                max_total=20,
                analyze_sentiment=False,
                cooldown_min=0,
                cooldown_max=0,
                prefer_direct_fetch=True,
            )

        self.assertEqual(scraper.navigation_calls, 1)
        self.assertEqual(
            scraper.page.goto_calls,
            ["https://www.tiktok.com/@example/video/123"],
        )
        self.assertTrue(result["retrieval"]["direct_fetch_attempted"])
        self.assertFalse(result["retrieval"]["direct_fetch_succeeded"])
        self.assertTrue(result["retrieval"]["navigation_fallback_used"])
        self.assertGreater(result["comments_count"], 0)
        self.assertGreater(
            float(scraper.request_deadlines[1] or 0)
            - float(scraper.request_deadlines[0] or 0),
            20,
        )

    def test_rate_limited_direct_fetch_never_navigates_to_bypass_guard(self) -> None:
        scraper = DirectCheckpointScraper(
            fail_direct_once=True,
            direct_failure_reason="rate_limit_guard",
        )
        with patch("builtins.print"), patch("tiktok_scraper_checkpoint.time.sleep"), patch(
            "tiktok_scraper_checkpoint.load_snapshot", return_value={}
        ), patch("tiktok_scraper_checkpoint.save_snapshot", return_value="snapshot.json"):
            result = scraper.scrape_all_checkpointed(
                "https://www.tiktok.com/@example/video/123",
                batch_size=20,
                max_total=20,
                analyze_sentiment=False,
                prefer_direct_fetch=True,
            )

        self.assertEqual(scraper.page.goto_calls, [])
        self.assertFalse(result["retrieval"]["navigation_fallback_used"])
        self.assertEqual(result["retrieval"]["interrupted_reason"], "rate_limit_guard")

    def test_fifty_candidates_can_finish_at_high_confidence_and_publish_top_ten(self) -> None:
        first_batch = [
            {
                "comment_id": str(index),
                "username": f"user-{index}",
                "text": f"Komentar substantif nomor {index}",
                "like_count": 1_000 - index,
                "reply_count": index % 4,
            }
            for index in range(25)
        ]
        first = evaluate(
            first_batch,
            previous_top_keys=None,
            declared_total=100,
            max_total=50,
            batch_count=1,
        )
        low_engagement = [
            {
                "comment_id": f"low-{index}",
                "username": f"low-user-{index}",
                "text": f"Komentar tambahan berkualitas nomor {index}",
                "like_count": 0,
                "reply_count": 0,
            }
            for index in range(25)
        ]
        second = evaluate(
            first_batch + low_engagement,
            previous_top_keys=first["top_keys"],
            declared_total=100,
            max_total=50,
            batch_count=2,
        )

        self.assertEqual(second["quality_count"], 50)
        self.assertEqual(
            [item["comment_id"] for item in second["top_comments"]],
            [str(index) for index in range(10)],
        )
        self.assertGreaterEqual(second["confidence_score"], 0.92)
        self.assertTrue(
            should_stop_adaptive(second, confidence_threshold=0.92, batch_count=2)
        )

    def test_valid_post_without_comments_finishes_empty_not_partial(self) -> None:
        scraper = EmptyDeadlineScraper()
        with patch("builtins.print"), patch("tiktok_scraper_checkpoint.time.sleep"), patch(
            "tiktok_scraper_checkpoint.load_snapshot", return_value={}
        ), patch("tiktok_scraper_checkpoint.save_snapshot", return_value="snapshot.json"):
            result = scraper.scrape_all_checkpointed(
                "https://www.tiktok.com/@example/video/123",
                batch_size=20,
                max_total=100,
                analyze_sentiment=False,
                adaptive=True,
                confidence_threshold=0.92,
                soft_timeout_seconds=55,
                hard_timeout_seconds=75,
            )

        self.assertEqual(result["comments_count"], 0)
        self.assertEqual(result["retrieval"]["stop_reason"], "EMPTY_DEADLINE_REACHED")
        self.assertTrue(result["retrieval"]["complete"])
        self.assertFalse(result["retrieval"]["partial"])
        self.assertNotIn("error", result)

    def test_checkpoint_stops_after_two_batches_when_top_ten_is_stable(self) -> None:
        scraper = StableCheckpointScraper()
        with patch("builtins.print"), patch("tiktok_scraper_checkpoint.time.sleep"), patch(
            "tiktok_scraper_checkpoint.load_snapshot", return_value={}
        ), patch("tiktok_scraper_checkpoint.save_snapshot", return_value="snapshot.json"):
            result = scraper.scrape_all_checkpointed(
                "https://www.tiktok.com/@example/video/123",
                batch_size=20,
                max_total=50,
                analyze_sentiment=False,
                adaptive=True,
                confidence_threshold=0.92,
                cooldown_min=0,
                cooldown_max=0,
                soft_timeout_seconds=55,
                hard_timeout_seconds=75,
            )

        self.assertEqual(scraper.fetch_calls, 2)
        self.assertEqual(result["comments_count"], 40)
        self.assertEqual(len(result["representative_comments"]), 10)
        self.assertEqual(result["retrieval"]["stop_reason"], "CONFIDENCE_REACHED")
        self.assertEqual(result["adaptive_retrieval"]["candidate_count"], 40)
        self.assertEqual(result["adaptive_retrieval"]["stable_batch_count"], 1)

    def test_sustained_stability_can_stop_before_full_candidate_budget(self) -> None:
        state = {
            "quality_count": 60,
            "is_stable": True,
            "confidence_score": 0.86,
            "coverage": 0.60,
        }
        self.assertTrue(
            should_stop_adaptive(
                state,
                confidence_threshold=0.92,
                batch_count=3,
                stable_batch_count=1,
            )
        )
        self.assertFalse(
            should_stop_adaptive(
                {**state, "quality_count": 39},
                confidence_threshold=0.92,
                batch_count=3,
                stable_batch_count=1,
            )
        )

    def test_sustained_stability_still_requires_minimum_coverage(self) -> None:
        state = {
            "quality_count": 40,
            "is_stable": True,
            "confidence_score": 0.86,
            "coverage": 0.40,
        }
        self.assertFalse(
            should_stop_adaptive(
                state,
                confidence_threshold=0.92,
                batch_count=2,
                stable_batch_count=2,
            )
        )


if __name__ == "__main__":
    unittest.main()
