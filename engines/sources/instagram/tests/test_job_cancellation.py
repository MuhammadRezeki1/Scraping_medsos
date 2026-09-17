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

    async def test_comment_jobs_lease_two_distinct_sessions(self) -> None:
        engine = InstagramScrapingEngine()
        active_sessions: set[str] = set()
        observed_sessions: list[str] = []
        both_started = asyncio.Event()
        release = asyncio.Event()

        async def run_process(_session, _actor, params, **_kwargs):
            session_id = params["_session_lane"]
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

    async def test_three_comment_jobs_lease_three_distinct_sessions(self) -> None:
        engine = InstagramScrapingEngine()
        active_sessions: set[str] = set()
        all_started = asyncio.Event()
        release = asyncio.Event()

        async def run_process(_session, _actor, params, **_kwargs):
            session_id = params["_session_lane"]
            active_sessions.add(session_id)
            if len(active_sessions) == 3:
                all_started.set()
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
            await asyncio.wait_for(all_started.wait(), timeout=2)
            self.assertEqual(active_sessions, {"ig-1", "ig-2", "ig-3"})
            release.set()
            await asyncio.gather(*jobs)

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

    async def test_public_api_comment_capacity_tracks_one_or_three_sessions(self) -> None:
        for session_count in (1, 3):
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

    async def test_search_caps_active_sessions_at_two(self) -> None:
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
                job_uid="ig-serial",
                concurrency=5,
                use_all_sessions=True,
            )

        self.assertEqual(engine._run_process.await_count, 2)
        self.assertEqual(result["session_parallel"]["requested_lanes"], 2)
        self.assertEqual(result["session_parallel"]["max_concurrent_lanes"], 2)
        self.assertEqual(verified.call_count, 2)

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
