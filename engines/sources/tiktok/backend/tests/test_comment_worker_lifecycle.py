from __future__ import annotations

import os
import sys
import unittest
from unittest.mock import patch


BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, BACKEND_DIR)

import tiktok_comment_worker as worker  # noqa: E402


class FakeScraper:
    def __init__(self, healthy: bool = True) -> None:
        self.healthy = healthy
        self.initialize_calls = 0
        self.close_calls = 0
        self.warm_up_calls = 0
        self.scrape_calls = 0
        self.page = None

    def session_health(self) -> dict:
        return {"healthy": self.healthy, "reason": "test"}

    def initialize_browser(self) -> None:
        self.initialize_calls += 1
        self.healthy = True

    def _warm_up_session(self) -> None:
        self.warm_up_calls += 1

    def scrape_all_checkpointed(self, _url: str, **_kwargs) -> dict:
        self.scrape_calls += 1
        return {"comments_count": 1, "batches": 1}

    def close(self) -> None:
        self.close_calls += 1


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

        with patch.object(worker, "_log") as log:
            for _ in range(10):
                worker._handle(payload)

        self.assertEqual(fake.initialize_calls, 1)
        self.assertEqual(fake.warm_up_calls, 1)
        self.assertEqual(fake.scrape_calls, 10)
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


if __name__ == "__main__":
    unittest.main()
