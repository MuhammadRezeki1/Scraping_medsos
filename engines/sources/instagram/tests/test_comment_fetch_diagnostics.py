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

    def test_security_diagnostic_stops_fallback_chain(self) -> None:
        for outcome in ("http_401", "http_403", "http_429", "non_json", "provider_fail"):
            with self.subTest(outcome=outcome):
                self.scraper._comment_fetch_diagnostics = {"graphql": outcome}
                with self.assertRaisesRegex(RuntimeError, rf"graphql:{outcome}"):
                    self.scraper._raise_for_comment_security_diagnostic("graphql")

    def test_empty_result_still_allows_next_fallback(self) -> None:
        self.scraper._comment_fetch_diagnostics = {"graphql": "empty_edges"}
        self.scraper._raise_for_comment_security_diagnostic("graphql")

    def test_reply_security_failure_does_not_fan_out_to_rest(self) -> None:
        def blocked_cdp(*_args):
            self.scraper._note_comment_fetch("replies_cdp", "http_403")
            raise RuntimeError("Instagram access blocked [replies_cdp:http_403]")

        self.scraper._fetch_replies_via_cdp = Mock(side_effect=blocked_cdp)
        self.scraper._fetch_replies_via_rest = Mock(return_value=[])

        with self.assertRaisesRegex(RuntimeError, "replies_cdp:http_403"):
            self.scraper._fetch_replies("media-id", "comment-id", 10)
        self.scraper._fetch_replies_via_rest.assert_not_called()

    def test_comment_only_skips_engagement_media_info_request(self) -> None:
        self.scraper.scrape_post_unified = Mock(return_value={"success": True})

        result = self.scraper.scrape_post_comments(
            "https://www.instagram.com/p/example/",
            max_comments=50,
            include_replies=False,
            max_replies_per_comment=0,
        )

        self.assertEqual(result, {"success": True})
        self.scraper.scrape_post_unified.assert_called_once_with(
            post_url="https://www.instagram.com/p/example/",
            max_comments=50,
            include_replies=False,
            max_replies_per_comment=0,
            scrape_likers=False,
            fetch_engagement_metrics=False,
        )


if __name__ == "__main__":
    unittest.main()
