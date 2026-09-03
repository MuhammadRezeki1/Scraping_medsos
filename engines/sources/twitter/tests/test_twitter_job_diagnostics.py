from __future__ import annotations

import asyncio
import os
import sys
import unittest
from unittest.mock import MagicMock

SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_DIR)

from app.core.config import settings  # noqa: E402
from app.jobs.job_runner import TwitterJobRunner  # noqa: E402
from app.services.twitter_service import TwitterSearchResult  # noqa: E402


class TwitterJobDiagnosticsTests(unittest.IsolatedAsyncioTestCase):
    async def test_reply_job_timeout_is_terminal_and_retryable_by_core(self) -> None:
        job = {
            "id": "internal-id",
            "job_uid": "tw_reply_timeout",
            "client_id": "client-id",
            "actor_id": "twitter_tweet_replies",
            "status": "queued",
            "params": {"tweet_id": "123", "limit": 20},
            "requested_fields": [],
            "callback_url": None,
        }
        repository = MagicMock()
        repository.get_job.side_effect = lambda _uid: dict(job)

        def update_status(_uid: str, status: str, **kwargs) -> None:
            job["status"] = status
            job["error_code"] = kwargs.get("error_code")
            job["error_message"] = kwargs.get("error_message")

        repository.update_status.side_effect = update_status

        class Service:
            async def get_tweet_replies(self, **_kwargs):
                await asyncio.Event().wait()

        original_timeout = settings.TWITTER_COMMENT_TIMEOUT_SECONDS
        settings.TWITTER_COMMENT_TIMEOUT_SECONDS = 0.01
        try:
            with self.assertLogs("uvicorn.error", level="WARNING") as logs:
                result = await TwitterJobRunner(repository, Service()).run(job["job_uid"])
        finally:
            settings.TWITTER_COMMENT_TIMEOUT_SECONDS = original_timeout

        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["error_code"], "TIME_BUDGET_EXCEEDED")
        self.assertIn("timed out", result["error_message"])
        self.assertIn("twitter_comment_job_timeout", "\n".join(logs.output))

    async def test_completed_partial_search_keeps_results_and_exposes_transient_status(self) -> None:
        job = {
            "id": "internal-id",
            "job_uid": "tw_partial",
            "client_id": "client-id",
            "actor_id": "twitter_search_tweets",
            "status": "queued",
            "params": {"keyword": "karhutla riau", "lang": "id", "limit": 5},
            "requested_fields": [],
            "callback_url": None,
        }
        repository = MagicMock()
        repository.get_job.side_effect = lambda _uid: dict(job)

        def update_status(_uid: str, status: str, **kwargs) -> None:
            job["status"] = status
            job["error_code"] = kwargs.get("error_code")
            job["error_message"] = kwargs.get("error_message")

        repository.update_status.side_effect = update_status
        class Service:
            async def search_tweets_with_diagnostics(self, **_kwargs) -> TwitterSearchResult:
                return TwitterSearchResult(
                items=[
                    {
                        "id_str": "1",
                        "rawContent": "Karhutla di Riau",
                        "date": "2026-08-24T08:00:00+00:00",
                    }
                ],
                diagnostics={"stopReason": "SEARCH_TIMEOUT"},
            )
        runner = TwitterJobRunner(repository, Service())

        result = await runner.run(job["job_uid"])

        repository.replace_results.assert_called_once()
        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["error_code"], "SEARCH_TIMEOUT")
        self.assertNotIn("karhutla riau", result["error_message"].casefold())

    async def test_successful_discovery_exposes_terminal_reason_without_error_message(self) -> None:
        job = {
            "id": "internal-id",
            "job_uid": "tw_success",
            "client_id": "client-id",
            "actor_id": "twitter_search_tweets",
            "status": "queued",
            "params": {"keyword": "karhutla riau", "lang": "id", "limit": 1},
            "requested_fields": [],
            "callback_url": None,
        }
        repository = MagicMock()
        repository.get_job.side_effect = lambda _uid: dict(job)

        def update_status(_uid: str, status: str, **kwargs) -> None:
            job["status"] = status
            job["error_code"] = kwargs.get("error_code")
            job["error_message"] = kwargs.get("error_message")

        repository.update_status.side_effect = update_status

        class Service:
            async def search_tweets_with_diagnostics(self, **_kwargs) -> TwitterSearchResult:
                return TwitterSearchResult(
                    items=[{"id_str": "1", "rawContent": "Karhutla di Riau"}],
                    diagnostics={"stopReason": "SUCCESS"},
                )

        result = await TwitterJobRunner(repository, Service()).run(job["job_uid"])

        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["error_code"], "SUCCESS")
        self.assertIsNone(result["error_message"])

    async def test_provider_incompatibility_fails_instead_of_completing_with_zero(self) -> None:
        job = {
            "id": "internal-id",
            "job_uid": "tw_incompatible",
            "client_id": "client-id",
            "actor_id": "twitter_search_tweets",
            "status": "queued",
            "params": {"keyword": "karhutla riau", "lang": "id", "limit": 5},
            "requested_fields": [],
            "callback_url": None,
        }
        repository = MagicMock()
        repository.get_job.side_effect = lambda _uid: dict(job)

        def update_status(_uid: str, status: str, **kwargs) -> None:
            job["status"] = status
            job["error_code"] = kwargs.get("error_code")
            job["error_message"] = kwargs.get("error_message")

        repository.update_status.side_effect = update_status

        class Service:
            async def search_tweets_with_diagnostics(self, **_kwargs) -> TwitterSearchResult:
                return TwitterSearchResult(
                    items=[],
                    diagnostics={"stopReason": "PROVIDER_INCOMPATIBLE"},
                )

        result = await TwitterJobRunner(repository, Service()).run(job["job_uid"])

        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["error_code"], "SCRAPER_FAILED")
        self.assertIn("incompatible", result["error_message"].casefold())

    async def test_empty_provider_cooldown_is_exposed_for_scheduler_retry(self) -> None:
        job = {
            "id": "internal-id",
            "job_uid": "tw_cooldown",
            "client_id": "client-id",
            "actor_id": "twitter_search_tweets",
            "status": "queued",
            "params": {"keyword": "ruu perampasan aset", "lang": "id", "limit": 20},
            "requested_fields": [],
            "callback_url": None,
        }
        repository = MagicMock()
        repository.get_job.side_effect = lambda _uid: dict(job)

        def update_status(_uid: str, status: str, **kwargs) -> None:
            job["status"] = status
            job["error_code"] = kwargs.get("error_code")
            job["error_message"] = kwargs.get("error_message")

        repository.update_status.side_effect = update_status

        class Service:
            async def search_tweets_with_diagnostics(self, **_kwargs) -> TwitterSearchResult:
                return TwitterSearchResult(
                    items=[],
                    diagnostics={
                        "stopReason": "PROVIDER_COOLDOWN",
                        "cooldownUntil": "14:18:08",
                    },
                )

        result = await TwitterJobRunner(repository, Service()).run(job["job_uid"])

        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["error_code"], "PROVIDER_COOLDOWN")
        self.assertIn("zero results are transient", result["error_message"])
        self.assertIn("cooldown until 14:18:08", result["error_message"])


if __name__ == "__main__":
    unittest.main()
