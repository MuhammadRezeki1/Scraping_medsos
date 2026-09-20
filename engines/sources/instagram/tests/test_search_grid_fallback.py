from __future__ import annotations

import os
import sys
import unittest


ENGINE_ROOT = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "engine_instagram", "engine")
)
sys.path.insert(0, ENGINE_ROOT)

from search_scraper import InstagramSearchScraper, parse_search_grid_cards  # noqa: E402


class SearchGridFallbackTests(unittest.TestCase):
    def test_http_429_is_exposed_as_provider_rate_limit(self) -> None:
        scraper = InstagramSearchScraper.__new__(InstagramSearchScraper)
        scraper.session_blocked_reason = ""

        scraper._detect_session_block(429, {"message": "Please wait"}, None)

        self.assertIn("HTTP 429", scraper.session_blocked_reason)
        self.assertIn("provider cooldown", scraper.session_blocked_reason)

    def test_maps_current_keyword_grid_cards_and_deduplicates_shortcodes(self) -> None:
        posts = parse_search_grid_cards(
            [
                {
                    "href": "https://www.instagram.com/p/ABC123/?img_index=1",
                    "alt": "Photo by Media on August 31, 2026. Habib Bahar bertemu Hercules.",
                    "src": "https://cdn.example/abc.jpg",
                },
                {"href": "https://www.instagram.com/p/ABC123/", "alt": "duplicate"},
                {
                    "href": "https://www.instagram.com/reel/REEL456/",
                    "alt": "Habib Bahar menyampaikan pernyataan.",
                },
                {"href": "https://www.instagram.com/accounts/login/"},
            ],
            10,
        )

        self.assertEqual([post["shortcode"] for post in posts], ["ABC123", "REEL456"])
        self.assertEqual(posts[0]["taken_at_iso"], "2026-08-31T00:00:00+00:00")
        self.assertEqual(posts[0]["source"], "search_grid")
        self.assertTrue(posts[1]["is_video"])


if __name__ == "__main__":
    unittest.main()
