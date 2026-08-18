from __future__ import annotations

import os
import multiprocessing
import sys
import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_DIR)

from app.application.instagram.public_api import PublicApiService  # noqa: E402
from app.scraping.instagram.engine import InstagramScrapingEngine  # noqa: E402


def _sleeping_scraper_process() -> None:
    time.sleep(30)


class InstagramJobCancellationTests(unittest.IsolatedAsyncioTestCase):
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
