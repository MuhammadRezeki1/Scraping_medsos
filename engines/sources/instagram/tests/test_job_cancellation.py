from __future__ import annotations

import os
import asyncio
import multiprocessing
import sys
import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_DIR)

from app.application.instagram.public_api import PublicApiService  # noqa: E402
from app.scraping.instagram.engine import (  # noqa: E402
    InstagramScrapingEngine,
    _configure_isolated_session_environment,
)


def _sleeping_scraper_process() -> None:
    time.sleep(30)


class InstagramJobCancellationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.environment = patch.dict(os.environ, {
            "INSTAGRAM_COMMENT_START_STAGGER_MIN_SECONDS": "0",
            "INSTAGRAM_COMMENT_START_STAGGER_MAX_SECONDS": "0",
            "INSTAGRAM_COMMENT_SESSION_GAP_MIN_SECONDS": "0",
            "INSTAGRAM_COMMENT_SESSION_GAP_MAX_SECONDS": "0",
            "INSTAGRAM_SESSION_GAP_MIN_SECONDS": "0",
            "INSTAGRAM_SESSION_GAP_MAX_SECONDS": "0",
            "INSTAGRAM_ACCOUNT_FAILOVER_MIN_SECONDS": "0",
            "INSTAGRAM_ACCOUNT_FAILOVER_MAX_SECONDS": "0",
            "INSTAGRAM_REQUEST_GAP_MIN_SECONDS": "0",
            "INSTAGRAM_REQUEST_GAP_MAX_SECONDS": "0",
        })
        self.environment.start()

    async def asyncTearDown(self) -> None:
        self.environment.stop()

    async def test_comment_lane_uses_isolated_cookie_and_browser_profile(self) -> None:
        params = {
            "_session_file": "C:/sessions/ig-2/ig_session.json",
            "_session_lane": "ig-2",
        }
        with patch.dict(os.environ, {}, clear=False):
            _configure_isolated_session_environment(params)
            self.assertEqual(os.environ["SESSION_FILE"], "C:/sessions/ig-2/ig_session.json")
            self.assertTrue(os.environ["SESSION_DIR"].replace("\\", "/").endswith("/sessions/ig-2"))
            self.assertEqual(os.environ["PROFILE_DIR"], "chrome_profile_comment_lane_ig-2")
            self.assertEqual(os.environ["SEARCH_PROFILE_DIR"], "chrome_profile_search_lane_ig-2")
        self.assertNotIn("_session_file", params)
        self.assertNotIn("_session_lane", params)

    async def test_comment_jobs_start_with_one_then_promote_to_two_sessions(self) -> None:
        engine = InstagramScrapingEngine()
        active_sessions: set[str] = set()
        observed_sessions: list[str] = []
        both_started = asyncio.Event()
        release = asyncio.Event()

        async def run_process(_session, _actor, params, **_kwargs):
            session_id = params["_session_lane"]
            if params["post_url"] == "warmup":
                observed_sessions.append(session_id)
                return {"comments": [{"text": "ok"}]}
            active_sessions.add(session_id)
            observed_sessions.append(session_id)
            if len(active_sessions) == 2:
                both_started.set()
            await release.wait()
            active_sessions.discard(session_id)
            return {"comments": [{"text": "ok"}]}

        engine._run_persistent_comment_process = AsyncMock(side_effect=run_process)
        sessions = [
            {"id": "ig-1", "path": "session-1.json"},
            {"id": "ig-2", "path": "session-2.json"},
        ]
        with patch(
            "app.application.instagram.session_cookies.cookie_session_service.prepare_parallel_sessions",
            return_value=sessions,
        ), patch(
            "app.application.instagram.session_cookies.cookie_session_service.mark_session_verified"
        ):
            await engine._run_comment_with_session(
                "post_comments_only", {"post_url": "warmup"}, job_uid="job-warmup"
            )
            self.assertEqual(engine._comment_session_limit, 2)
            jobs = [
                asyncio.create_task(
                    engine._run_comment_with_session(
                        "post_comments_only", {"post_url": f"post-{index}"}, job_uid=f"job-{index}"
                    )
                )
                for index in range(2)
            ]
            await asyncio.wait_for(both_started.wait(), timeout=1)
            self.assertEqual(active_sessions, {"ig-1", "ig-2"})
            release.set()
            await asyncio.gather(*jobs)

        self.assertEqual(set(observed_sessions), {"ig-1", "ig-2"})

    async def test_comment_lane_never_exceeds_two_active_sessions(self) -> None:
        engine = InstagramScrapingEngine()
        engine._comment_session_limit = 2
        active_sessions: set[str] = set()
        observed_sessions: list[str] = []
        two_started = asyncio.Event()
        third_started = asyncio.Event()
        release = asyncio.Event()

        async def run_process(_session, _actor, params, **_kwargs):
            session_id = params["_session_lane"]
            active_sessions.add(session_id)
            observed_sessions.append(session_id)
            if len(observed_sessions) == 2:
                two_started.set()
            if len(observed_sessions) == 3:
                third_started.set()
            await release.wait()
            active_sessions.discard(session_id)
            return {"comments": [{"text": "ok"}]}

        engine._run_persistent_comment_process = AsyncMock(side_effect=run_process)
        sessions = [
            {"id": f"ig-{index}", "path": f"session-{index}.json"}
            for index in range(1, 4)
        ]
        with patch(
            "app.application.instagram.session_cookies.cookie_session_service.prepare_parallel_sessions",
            return_value=sessions,
        ), patch(
            "app.application.instagram.session_cookies.cookie_session_service.mark_session_verified"
        ):
            jobs = [
                asyncio.create_task(
                    engine._run_comment_with_session(
                        "post_comments_only", {"post_url": f"post-{index}"}, job_uid=f"job-{index}"
                    )
                )
                for index in range(3)
            ]
            await asyncio.wait_for(two_started.wait(), timeout=2)
            await asyncio.sleep(0)
            self.assertEqual(len(active_sessions), 2)
            self.assertFalse(third_started.is_set())
            release.set()
            await asyncio.gather(*jobs)

        self.assertEqual(len(observed_sessions), 3)
        self.assertTrue(set(observed_sessions).issubset({"ig-1", "ig-2", "ig-3"}))

    async def test_comment_job_runs_with_only_one_usable_session(self) -> None:
        engine = InstagramScrapingEngine()
        engine._run_persistent_comment_process = AsyncMock(
            return_value={"comments": [{"text": "ok"}]}
        )
        with patch(
            "app.application.instagram.session_cookies.cookie_session_service.prepare_parallel_sessions",
            return_value=[{"id": "ig-1", "path": "session-1.json"}],
        ), patch(
            "app.application.instagram.session_cookies.cookie_session_service.mark_session_verified"
        ):
            result = await engine._run_comment_with_session(
                "post_comments_only", {"post_url": "post-1"}, job_uid="job-1"
            )

        self.assertEqual(len(result["comments"]), 1)
        self.assertEqual(
            engine._run_persistent_comment_process.call_args.args[2]["_session_lane"],
            "ig-1",
        )

    async def test_comment_stagger_applies_again_when_lane_is_reused(self) -> None:
        engine = InstagramScrapingEngine()
        session = {"id": "ig-1", "path": "session-1.json"}

        with patch.dict(os.environ, {
            "INSTAGRAM_COMMENT_START_STAGGER_MIN_SECONDS": "0.04",
            "INSTAGRAM_COMMENT_START_STAGGER_MAX_SECONDS": "0.04",
        }), patch(
            "app.application.instagram.session_cookies.cookie_session_service.prepare_parallel_sessions",
            return_value=[session],
        ), patch.object(engine, "_session_reuse_gap_seconds", return_value=0.0):
            first = await engine._acquire_comment_session()
            await engine._release_comment_session(first["id"])
            started = time.monotonic()
            second = await engine._acquire_comment_session()
            elapsed = time.monotonic() - started
            await engine._release_comment_session(second["id"])

        self.assertEqual(second["id"], "ig-1")
        self.assertGreaterEqual(elapsed, 0.03)

    async def test_repeated_access_failures_quarantine_only_the_failed_session(self) -> None:
        engine = InstagramScrapingEngine()
        sessions = [
            {"id": f"ig-{index}", "path": f"session-{index}.json"}
            for index in range(1, 5)
        ]
        with patch(
            "app.application.instagram.session_cookies.cookie_session_service.prepare_parallel_sessions",
            return_value=sessions,
        ):
            await engine._record_comment_session_access_failure("ig-1")
            self.assertNotIn("ig-1", engine._comment_session_quarantine_until)
            await engine._record_comment_session_access_failure("ig-1")
            self.assertGreater(engine._comment_session_quarantine_until["ig-1"], time.monotonic())
            selected = await engine._acquire_comment_session()
            self.assertEqual(selected["id"], "ig-2")
            await engine._release_comment_session(selected["id"])

    async def test_two_distinct_security_failures_pause_provider(self) -> None:
        engine = InstagramScrapingEngine()
        await engine._record_comment_session_access_failure(
            "ig-1", immediate=True, reason="access_denied", security_signal=True,
        )
        self.assertEqual(engine._provider_state, "amber")
        await engine._record_comment_session_access_failure(
            "ig-2", immediate=True, reason="access_denied", security_signal=True,
        )
        self.assertEqual(engine._provider_state, "red")
        with self.assertRaisesRegex(RuntimeError, "provider_cooldown"):
            engine._raise_if_provider_cooling_down()

    async def test_all_quarantined_comment_sessions_stop_without_rapid_retries(self) -> None:
        engine = InstagramScrapingEngine()
        sessions = [{"id": "ig-1", "path": "session-1.json"}]
        with patch(
            "app.application.instagram.session_cookies.cookie_session_service.prepare_parallel_sessions",
            return_value=sessions,
        ):
            await engine._record_comment_session_access_failure("ig-1", immediate=True)
            with self.assertRaisesRegex(RuntimeError, "dikarantina"):
                await engine._acquire_comment_session()

    async def test_comment_job_fails_over_once_to_a_healthy_session(self) -> None:
        engine = InstagramScrapingEngine()
        engine._run_persistent_comment_process = AsyncMock(
            side_effect=[
                RuntimeError("Redirect login - session expired"),
                {"success": True, "comments": [{"text": "ok"}], "method": "graphql"},
            ]
        )
        sessions = [
            {"id": "ig-1", "path": "session-1.json"},
            {"id": "ig-2", "path": "session-2.json"},
            {"id": "ig-3", "path": "session-3.json"},
        ]
        with patch(
            "app.application.instagram.session_cookies.cookie_session_service.prepare_parallel_sessions",
            return_value=sessions,
        ), patch(
            "app.application.instagram.session_cookies.cookie_session_service.mark_session_blocked"
        ) as blocked, patch(
            "app.application.instagram.session_cookies.cookie_session_service.mark_session_verified"
        ) as verified:
            result = await engine._run_comment_with_session(
                "post_comments_only", {"post_url": "https://instagram.com/p/test/"}, job_uid="failover"
            )

        self.assertEqual(result["method"], "graphql")
        self.assertEqual(engine._run_persistent_comment_process.await_count, 2)
        self.assertEqual(
            [call.args[0]["id"] for call in engine._run_persistent_comment_process.await_args_list],
            ["ig-1", "ig-2"],
        )
        blocked.assert_called_once()
        verified.assert_called_once_with("ig-2", "Lane komentar Instagram berhasil.")

    async def test_comment_failure_code_separates_access_and_unverified_empty(self) -> None:
        self.assertEqual(
            InstagramScrapingEngine._comment_failure_code(
                "hasil parsial tidak diterima [diagnostic=graphql:http_401,cdp:non_json]"
            ),
            "access_denied",
        )
        self.assertEqual(
            InstagramScrapingEngine._comment_failure_code("[diagnostic=cdp:non_json]"),
            "malformed_response",
        )
        self.assertEqual(
            InstagramScrapingEngine._comment_failure_code("[graphql:provider_fail]"),
            "access_denied",
        )
        self.assertEqual(
            InstagramScrapingEngine._comment_failure_code("hasil parsial tidak diterima"),
            "unverified_empty",
        )
        self.assertEqual(
            InstagramScrapingEngine._comment_failure_code("Checkpoint terdeteksi"),
            "session_checkpoint",
        )
        self.assertEqual(
            InstagramScrapingEngine._comment_failure_code("HTTP 429 rate limit"),
            "rate_limited",
        )

    async def test_first_malformed_response_puts_only_that_session_on_probation(self) -> None:
        engine = InstagramScrapingEngine()
        before = time.monotonic()

        await engine._record_comment_session_access_failure(
            "ig-1", reason="malformed_response",
        )

        self.assertEqual(engine._comment_session_health["ig-1"], "comment_suspected")
        self.assertGreater(engine._comment_session_available_after["ig-1"], before)
        self.assertNotIn("ig-1", engine._comment_session_quarantine_until)

    async def test_explicit_access_denial_quarantines_session_immediately(self) -> None:
        engine = InstagramScrapingEngine()

        await engine._record_comment_session_access_failure(
            "ig-1", immediate=True, reason="access_denied",
        )

        self.assertEqual(engine._comment_session_health["ig-1"], "comment_quarantined")
        self.assertGreater(engine._comment_session_quarantine_until["ig-1"], time.monotonic())

    async def test_comment_job_exposes_waiting_and_scraping_stage(self) -> None:
        engine = InstagramScrapingEngine()
        allow_session = asyncio.Event()
        scraping_started = asyncio.Event()
        allow_finish = asyncio.Event()
        session = {"id": "ig-1", "path": "session-1.json"}

        async def acquire_session(_excluded_session_ids=None):
            await allow_session.wait()
            return session

        async def run_process(*_args, **_kwargs):
            scraping_started.set()
            await allow_finish.wait()
            return {"comments": [{"text": "ok"}]}

        engine._acquire_comment_session = AsyncMock(side_effect=acquire_session)
        engine._run_persistent_comment_process = AsyncMock(side_effect=run_process)
        with patch(
            "app.application.instagram.session_cookies.cookie_session_service.mark_session_verified"
        ):
            task = asyncio.create_task(
                engine._run_comment_with_session(
                    "post_comments_only", {"post_url": "post-1"}, job_uid="job-stage"
                )
            )
            await asyncio.sleep(0)
            self.assertEqual(
                engine.comment_job_state("job-stage"),
                {"execution_stage": "waiting_session"},
            )
            allow_session.set()
            await asyncio.wait_for(scraping_started.wait(), timeout=1)
            self.assertEqual(
                engine.comment_job_state("job-stage"),
                {"execution_stage": "scraping", "session_id": "ig-1", "attempt": "1"},
            )
            allow_finish.set()
            await task

        self.assertIsNone(engine.comment_job_state("job-stage"))

    async def test_public_api_allows_two_comments_but_search_waits(self) -> None:
        service = PublicApiService()
        release_comments = asyncio.Event()
        both_comments_started = asyncio.Event()
        active_comments = 0
        search_started = False

        async def comment_slot() -> None:
            nonlocal active_comments
            async with service._execution_slot("post_comments_only"):
                active_comments += 1
                if active_comments == 2:
                    both_comments_started.set()
                await release_comments.wait()
                active_comments -= 1

        async def search_slot() -> None:
            nonlocal search_started
            async with service._execution_slot("keyword_search"):
                search_started = True

        with patch(
            "app.application.instagram.public_api.cookie_session_service.available_session_count",
            return_value=2,
        ):
            comments = [asyncio.create_task(comment_slot()) for _ in range(2)]
            await asyncio.wait_for(both_comments_started.wait(), timeout=1)
            search = asyncio.create_task(search_slot())
            await asyncio.sleep(0)
            self.assertFalse(search_started)
            release_comments.set()
            await asyncio.gather(*comments, search)
            self.assertTrue(search_started)

    async def test_waiting_search_stops_new_comments_until_search_finishes(self) -> None:
        service = PublicApiService()
        release_active_comment = asyncio.Event()
        active_comment_started = asyncio.Event()
        search_started = asyncio.Event()
        release_search = asyncio.Event()
        queued_comment_started = asyncio.Event()

        async def active_comment_slot() -> None:
            async with service._execution_slot("post_comments_only"):
                active_comment_started.set()
                await release_active_comment.wait()

        async def search_slot() -> None:
            async with service._execution_slot("keyword_search"):
                search_started.set()
                await release_search.wait()

        async def queued_comment_slot() -> None:
            async with service._execution_slot("post_comments_only"):
                queued_comment_started.set()

        with patch(
            "app.application.instagram.public_api.cookie_session_service.available_session_count",
            return_value=2,
        ):
            active_comment = asyncio.create_task(active_comment_slot())
            await asyncio.wait_for(active_comment_started.wait(), timeout=1)

            search = asyncio.create_task(search_slot())
            await asyncio.sleep(0)
            self.assertEqual(service._waiting_exclusive_executions, 1)

            queued_comment = asyncio.create_task(queued_comment_slot())
            await asyncio.sleep(0)
            self.assertFalse(queued_comment_started.is_set())

            release_active_comment.set()
            await asyncio.wait_for(search_started.wait(), timeout=1)
            self.assertFalse(queued_comment_started.is_set())

            release_search.set()
            await asyncio.gather(active_comment, search, queued_comment)
            self.assertTrue(queued_comment_started.is_set())

    async def test_public_api_comment_capacity_tracks_one_or_two_sessions(self) -> None:
        for session_count in (1, 2):
            service = PublicApiService()
            entered = 0
            release = asyncio.Event()
            all_started = asyncio.Event()

            async def comment_slot() -> None:
                nonlocal entered
                async with service._execution_slot("post_comments_only"):
                    entered += 1
                    if entered == session_count:
                        all_started.set()
                    await release.wait()

            with patch(
                "app.application.instagram.public_api.cookie_session_service.available_session_count",
                return_value=session_count,
            ):
                jobs = [asyncio.create_task(comment_slot()) for _ in range(session_count + 1)]
                await asyncio.wait_for(all_started.wait(), timeout=2)
                await asyncio.sleep(0)
                self.assertEqual(entered, session_count)
                release.set()
                await asyncio.gather(*jobs)

    async def test_search_caps_active_sessions_at_one(self) -> None:
        engine = InstagramScrapingEngine()
        engine._run_process = AsyncMock(return_value={"posts": [{"id": "post-1"}]})
        sessions = [
            {"id": "ig-1", "path": "session-1.json"},
            {"id": "ig-2", "path": "session-2.json"},
            {"id": "ig-3", "path": "session-3.json"},
        ]

        with patch(
            "app.application.instagram.session_cookies.cookie_session_service.prepare_search_sessions",
            return_value=sessions,
        ), patch(
            "app.application.instagram.session_cookies.cookie_session_service.mark_search_session_verified"
        ) as verified:
            result = await engine._run_parallel_search(
                "keyword_search",
                {"keyword": "Gempa NTT", "max_posts": 60},
                job_uid="ig-parallel",
                concurrency=5,
                use_all_sessions=True,
            )

        self.assertEqual(engine._run_process.await_count, 1)
        self.assertEqual(result["session_parallel"]["requested_lanes"], 1)
        self.assertEqual(result["session_parallel"]["max_concurrent_lanes"], 1)
        self.assertEqual(result["session_parallel"]["aggregate_candidate_limit"], 60)
        self.assertEqual(result["session_parallel"]["per_session_limits"], [60])
        self.assertEqual(
            [call.args[1]["max_posts"] for call in engine._run_process.await_args_list],
            [60],
        )
        self.assertEqual(verified.call_count, 1)

    async def test_comment_and_post_sessions_share_same_reuse_gap(self) -> None:
        engine = InstagramScrapingEngine()
        before = time.monotonic()

        with patch.object(engine, "_session_reuse_gap_seconds", return_value=60.0):
            engine._leased_comment_sessions.add("ig-comment")
            await engine._release_comment_session("ig-comment")
            engine._leased_search_sessions.add("ig-post")
            await engine._release_search_sessions(["ig-post"])

        self.assertGreaterEqual(engine._comment_session_available_after["ig-comment"], before + 60)
        self.assertGreaterEqual(engine._comment_session_available_after["ig-post"], before + 60)

    async def test_search_runs_with_one_session_when_only_one_is_healthy(self) -> None:
        engine = InstagramScrapingEngine()
        engine._run_process = AsyncMock(return_value={"posts": [{"id": "post-1"}]})
        with patch(
            "app.application.instagram.session_cookies.cookie_session_service.prepare_search_sessions",
            return_value=[{"id": "ig-1", "path": "session-1.json"}],
        ), patch(
            "app.application.instagram.session_cookies.cookie_session_service.mark_search_session_verified"
        ):
            result = await engine._run_parallel_search(
                "keyword_search",
                {"keyword": "Gempa NTT", "max_posts": 60},
                job_uid="ig-one",
                concurrency=2,
                use_all_sessions=False,
            )

        self.assertEqual(engine._run_process.await_count, 1)
        self.assertEqual(result["session_parallel"]["requested_lanes"], 1)

    async def test_search_rate_limit_returns_to_one_lane_and_pauses_provider(self) -> None:
        engine = InstagramScrapingEngine()
        engine._search_session_limit = 2
        engine._run_process = AsyncMock(
            side_effect=[
                RuntimeError("Instagram HTTP 429 rate limit"),
                {"posts": [{"id": "post-2"}]},
            ]
        )
        sessions = [
            {"id": "ig-1", "path": "session-1.json"},
            {"id": "ig-2", "path": "session-2.json"},
        ]

        with patch(
            "app.application.instagram.session_cookies.cookie_session_service.prepare_search_sessions",
            return_value=sessions,
        ), patch(
            "app.application.instagram.session_cookies.cookie_session_service.mark_search_session_verified"
        ):
            result = await engine._run_parallel_search(
                "keyword_search",
                {"keyword": "Gempa NTT", "max_posts": 60},
                job_uid="ig-rate-limit",
                concurrency=2,
            )

        self.assertEqual(result["session_parallel"]["successful_lanes"], 1)
        self.assertEqual(engine._search_session_limit, 1)
        with self.assertRaisesRegex(RuntimeError, "provider_cooldown"):
            engine._raise_if_provider_cooling_down()

    async def test_parallel_search_replaces_rejected_session_with_healthy_spare(self) -> None:
        engine = InstagramScrapingEngine()
        engine._run_process = AsyncMock(
            side_effect=[
                RuntimeError("Session Instagram ditolak."),
                {"posts": [{"id": "post-2"}]},
                {"posts": [{"id": "post-3"}]},
            ]
        )
        sessions = [
            {"id": "ig-1", "path": "session-1.json"},
            {"id": "ig-2", "path": "session-2.json"},
            {"id": "ig-3", "path": "session-3.json"},
        ]

        with patch(
            "app.application.instagram.session_cookies.cookie_session_service.prepare_search_sessions",
            return_value=sessions,
        ), patch(
            "app.application.instagram.session_cookies.cookie_session_service.mark_search_session_blocked"
        ) as blocked, patch(
            "app.application.instagram.session_cookies.cookie_session_service.mark_search_session_verified"
        ) as verified:
            result = await engine._run_parallel_search(
                "keyword_search",
                {"keyword": "Gempa NTT", "max_posts": 60},
                job_uid="ig-failover-parallel",
                concurrency=2,
            )

        self.assertEqual(engine._run_process.await_count, 2)
        blocked.assert_called_once_with("ig-1", "Session Instagram ditolak.")
        self.assertEqual(verified.call_count, 1)
        self.assertEqual(result["session_parallel"]["successful_lanes"], 1)
        self.assertEqual(
            engine._run_process.await_args_list[1].args[1]["_session_lane"],
            "ig-2",
        )

    async def test_search_fails_over_serially_after_session_rejection(self) -> None:
        engine = InstagramScrapingEngine()
        engine._run_process = AsyncMock(
            side_effect=[
                RuntimeError("Session Instagram ditolak."),
                {"posts": [{"id": "post-2"}]},
            ]
        )
        sessions = [
            {"id": "ig-1", "path": "session-1.json"},
            {"id": "ig-2", "path": "session-2.json"},
        ]

        with patch(
            "app.application.instagram.session_cookies.cookie_session_service.prepare_search_sessions",
            return_value=sessions,
        ), patch(
            "app.application.instagram.session_cookies.cookie_session_service.mark_search_session_blocked"
        ) as blocked, patch(
            "app.application.instagram.session_cookies.cookie_session_service.mark_search_session_verified"
        ) as verified:
            result = await engine._run_serial_search_with_failover(
                "keyword_search",
                {"keyword": "Gempa NTT", "max_posts": 60},
                job_uid="ig-failover",
            )

        self.assertEqual(engine._run_process.await_count, 2)
        blocked.assert_called_once_with("ig-1", "Session Instagram ditolak.")
        verified.assert_called_once_with("ig-2", "Lane pencarian Instagram berhasil.")
        self.assertEqual(result["session_failover"]["attempted_sessions"], 2)

    def test_historical_and_lane_duplicates_do_not_consume_new_target(self) -> None:
        result = InstagramScrapingEngine._apply_dedupe_contract(
            {
                "posts": [
                    {"shortcode": "cached", "url": "https://instagram.com/p/cached"},
                    {"shortcode": "fresh", "url": "https://instagram.com/p/fresh"},
                    {"shortcode": "fresh", "url": "https://instagram.com/p/fresh"},
                ]
            },
            {
                "exclude_post_ids": ["cached"],
                "unique_candidate_target": 300,
                "new_candidate_target": 1,
            },
        )

        self.assertEqual([post["shortcode"] for post in result["posts"]], ["fresh"])
        self.assertEqual(result["dedupeDiagnostics"]["duplicateSkipped"], 2)
        self.assertEqual(result["dedupeDiagnostics"]["stopReason"], "target_reached")

    async def test_cancel_terminates_active_scraper_process(self) -> None:
        engine = InstagramScrapingEngine()
        process = multiprocessing.get_context("spawn").Process(
            target=_sleeping_scraper_process,
        )
        process.start()
        engine._active_processes["ig_job_cancel_process"] = process

        stopped = await engine.cancel("ig_job_cancel_process")
        await engine.shutdown()

        self.assertTrue(stopped)
        self.assertFalse(process.is_alive())
        self.assertEqual(engine._active_processes, {})

    async def test_isolated_scraper_process_exits_after_returning_result(self) -> None:
        engine = InstagramScrapingEngine()
        result = await engine.run(
            "actor_not_implemented",
            {},
            job_uid="ig_job_process_lifecycle",
        )
        await engine.shutdown()

        self.assertTrue(result["success"])
        self.assertEqual(engine._active_processes, {})

    async def test_scraper_error_cannot_overwrite_cancelled_status(self) -> None:
        service = PublicApiService()
        job = SimpleNamespace(
            job_uid="ig_job_cancel",
            canonical_actor="keyword_search",
            actor="keyword_search",
            params={"keyword": "prabowo"},
            status="queued",
            started_at=None,
            finished_at=None,
            progress_current=0,
            progress_percentage=0,
            error_code=None,
            error_message=None,
        )
        db = AsyncMock()

        async def refresh_cancelled(_job) -> None:
            job.status = "cancelled"

        db.refresh.side_effect = refresh_cancelled
        with patch(
            "app.application.instagram.public_api.instagram_scraping_engine.run",
            new=AsyncMock(side_effect=RuntimeError("browser terminated")),
        ):
            await service._execute_inline(db, job, None, None)

        self.assertEqual(job.status, "cancelled")
        self.assertIsNone(job.error_code)
        self.assertIsNone(job.error_message)


if __name__ == "__main__":
    unittest.main()
