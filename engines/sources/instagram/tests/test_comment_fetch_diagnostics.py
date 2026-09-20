from __future__ import annotations

import os
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import Mock


ENGINE_ROOT = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "engine_instagram", "engine")
)
sys.path.insert(0, ENGINE_ROOT)

from scraper_post import InstagramScraperV16  # noqa: E402


class InstagramCommentFetchDiagnosticsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.scraper = InstagramScraperV16.__new__(InstagramScraperV16)
        self.scraper._comment_fetch_diagnostics = {}

    def test_graphql_401_is_recorded_without_response_body(self) -> None:
        self.scraper.session = SimpleNamespace(
            get=Mock(return_value=SimpleNamespace(status_code=401, headers={}, text="secret"))
        )

        self.assertEqual(self.scraper._fetch_via_graphql("shortcode", 50), [])
        self.assertEqual(self.scraper._comment_fetch_diagnostics, {"graphql": "http_401"})

    def test_cdp_non_json_is_recorded_with_http_status(self) -> None:
        self.scraper.page = SimpleNamespace(
            evaluate=Mock(return_value={
                "ok": False, "error": "SyntaxError", "status": 401,
                "content_type": "text/html",
            })
        )

        self.assertEqual(self.scraper._fetch_via_cdp("media-id", 50), [])
        self.assertEqual(self.scraper._comment_fetch_diagnostics, {"cdp": "http_401"})

    def test_rest_non_json_is_recorded_without_response_body(self) -> None:
        self.scraper.session = SimpleNamespace(
            get=Mock(return_value=SimpleNamespace(
                status_code=200, headers={"content-type": "text/html"}, text="secret",
            ))
        )

        self.assertEqual(self.scraper._fetch_via_rest("media-id", 50), [])
        self.assertEqual(self.scraper._comment_fetch_diagnostics, {"rest": "non_json"})


if __name__ == "__main__":
    unittest.main()
