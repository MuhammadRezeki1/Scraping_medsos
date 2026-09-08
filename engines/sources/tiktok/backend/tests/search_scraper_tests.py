from __future__ import annotations

import os
import sys
import unittest


ENGINE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "engine"))
sys.path.insert(0, ENGINE_DIR)

from tiktok_search_scraper import TikTokSearchScraper  # noqa: E402


class TikTokSearchScraperTests(unittest.TestCase):
    def setUp(self) -> None:
        self.scraper = TikTokSearchScraper.__new__(TikTokSearchScraper)

    def test_sigi_item_keeps_nested_cover_url(self) -> None:
        parsed = self.scraper._parse_sigi_item(
            {
                "id": "video-1",
                "author": {"uniqueId": "kompascom"},
                "desc": "DPR membahas RUU Perampasan Aset",
                "video": {
                    "cover": {"url_list": ["https://cdn.test/video-1.jpg"]},
                    "duration": 30,
                },
                "stats": {},
            },
            "sigi_test",
            1,
        )

        self.assertIsNotNone(parsed)
        self.assertEqual(parsed["thumbnail_url"], "https://cdn.test/video-1.jpg")

    def test_official_search_keeps_phrase_and_caps_account_queries(self) -> None:
        queries = self.scraper._keyword_direct_queries(
            "RUU Perampasan Aset",
            True,
            ["detikcom", "kompascom", "cnnindonesia", "tempodotco", "liputan6"],
            5,
        )

        self.assertEqual(queries[0], "RUU Perampasan Aset")
        self.assertNotIn("ruu", queries)
        self.assertNotIn("perampasan", queries)
        self.assertLessEqual(len(queries), 5)

    def test_all_terms_search_prioritizes_context_before_single_words(self) -> None:
        queries = self.scraper._keyword_direct_queries(
            "erupsi anak krakatau",
            False,
            [],
            350,
            require_all_terms=True,
        )

        self.assertEqual(queries[0], "erupsi anak krakatau")
        self.assertIn("erupsi krakatau", queries[:4])
        self.assertIn("anak krakatau", queries[:4])
        self.assertIn("#erupsianakkrakatau", queries)
        self.assertLess(queries.index("krakatau"), queries.index("anak"))

    def test_cdp_fetch_has_a_browser_side_abort_timeout(self) -> None:
        calls = []

        class FakePage:
            def evaluate(self, script, payload):
                calls.append((script, payload))
                return {"status": 200, "data": {"items": []}}

        self.scraper.page = FakePage()
        data, status = self.scraper._cdp_get("/api/search/item/full/")

        self.assertEqual(status, 200)
        self.assertEqual(data, {"items": []})
        self.assertIn("AbortController", calls[0][0])
        self.assertGreaterEqual(calls[0][1]["timeoutMs"], 5_000)


if __name__ == "__main__":
    unittest.main()
