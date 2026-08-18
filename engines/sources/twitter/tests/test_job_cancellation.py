from __future__ import annotations

import asyncio
import os
import sys
import unittest
from unittest.mock import AsyncMock, MagicMock

SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_DIR)

from app.jobs.job_runner import TwitterJobRunner  # noqa: E402


class TwitterJobCancellationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        TwitterJobRunner._active_tasks.clear()

    async def asyncTearDown(self) -> None:
        pending = list(TwitterJobRunner._active_tasks.values())
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        TwitterJobRunner._active_tasks.clear()

    async def test_cancel_stops_active_scraper_and_preserves_cancelled_status(self) -> None:
        job = {
            "id": "internal-id",
            "job_uid": "tw_job_cancel",
            "client_id": "client-id",
            "actor_id": "twitter_search_tweets",
            "status": "queued",
            "params": {"keyword": "prabowo", "lang": "id", "limit": 5},
            "requested_fields": [],
            "callback_url": None,
        }
        repository = MagicMock()
        repository.get_job.side_effect = lambda _uid: dict(job)

        def update_status(_uid: str, status: str, **_kwargs) -> None:
            job["status"] = status

        repository.update_status.side_effect = update_status
        service = MagicMock()
        blocker = asyncio.Event()

        async def block_scraper(**_kwargs):
            await blocker.wait()
            return []

        service.search_tweets = AsyncMock(side_effect=block_scraper)
        runner = TwitterJobRunner(repository, service)

        task = runner.enqueue(job["job_uid"])
        for _ in range(10):
            if job["status"] == "running":
                break
            await asyncio.sleep(0)
        repository.update_status(job["job_uid"], "cancelled")

        stopped = await runner.cancel(job["job_uid"])

        self.assertTrue(stopped)
        self.assertTrue(task.done())
        self.assertEqual(job["status"], "cancelled")
        repository.replace_results.assert_not_called()


if __name__ == "__main__":
    unittest.main()
