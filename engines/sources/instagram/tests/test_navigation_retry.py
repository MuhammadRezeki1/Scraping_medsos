from __future__ import annotations

import os
import sys
import unittest
from unittest.mock import patch


ENGINE_ROOT = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "engine_instagram", "engine")
)
sys.path.insert(0, ENGINE_ROOT)

from ig_fast_config import navigate_instagram_home, page_gap_sleep  # noqa: E402


class FakePage:
    def __init__(self, failures: list[Exception]) -> None:
        self.failures = list(failures)
        self.calls: list[tuple[str, str, int]] = []

    def goto(self, url: str, *, wait_until: str, timeout: int):
        self.calls.append((url, wait_until, timeout))
        if url == "about:blank":
            return None
        if self.failures:
            raise self.failures.pop(0)
        return {"status": 200}


class InstagramNavigationRetryTests(unittest.TestCase):
    @patch.dict(os.environ, {
        "INSTAGRAM_PAGE_GAP_MIN_SECONDS": "6",
        "INSTAGRAM_PAGE_GAP_MAX_SECONDS": "9",
    }, clear=False)
    @patch("ig_fast_config.random.uniform", return_value=7.5)
    def test_page_gap_uses_configured_safe_bounds(self, uniform) -> None:
        self.assertEqual(page_gap_sleep(), 7.5)
        uniform.assert_called_once_with(6.0, 9.0)

    @patch.dict(os.environ, {"IG_NAVIGATION_RETRY_ATTEMPTS": "3"}, clear=False)
    @patch("ig_fast_config.time.sleep", return_value=None)
    def test_retries_connection_refused_with_commit_fallback(self, _sleep) -> None:
        page = FakePage([RuntimeError("net::ERR_CONNECTION_REFUSED")])

        response = navigate_instagram_home(page)

        instagram_calls = [call for call in page.calls if "instagram.com" in call[0]]
        self.assertEqual(response, {"status": 200})
        self.assertEqual(len(instagram_calls), 2)
        self.assertEqual(instagram_calls[1][1], "commit")
        self.assertGreaterEqual(instagram_calls[1][2], 30_000)

    @patch.dict(os.environ, {"IG_NAVIGATION_RETRY_ATTEMPTS": "3"}, clear=False)
    @patch("ig_fast_config.time.sleep", return_value=None)
    def test_retries_page_goto_timeout_until_success(self, _sleep) -> None:
        page = FakePage(
            [
                RuntimeError("Page.goto: Timeout 25000ms exceeded"),
                RuntimeError("Page.goto: Timeout 30000ms exceeded"),
            ]
        )

        response = navigate_instagram_home(page)

        instagram_calls = [call for call in page.calls if "instagram.com" in call[0]]
        self.assertEqual(response, {"status": 200})
        self.assertEqual(len(instagram_calls), 3)

    @patch.dict(os.environ, {"IG_NAVIGATION_RETRY_ATTEMPTS": "3"}, clear=False)
    @patch("ig_fast_config.time.sleep", return_value=None)
    def test_does_not_retry_non_transport_failures(self, _sleep) -> None:
        page = FakePage([RuntimeError("Instagram session expired")])

        with self.assertRaisesRegex(RuntimeError, "session expired"):
            navigate_instagram_home(page)

        instagram_calls = [call for call in page.calls if "instagram.com" in call[0]]
        self.assertEqual(len(instagram_calls), 1)


if __name__ == "__main__":
    unittest.main()
