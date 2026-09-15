from __future__ import annotations

import os
import sys
import unittest
from unittest.mock import patch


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

    def test_kkb_search_prioritizes_exact_and_expanded_concepts(self) -> None:
        queries = self.scraper._keyword_direct_queries(
            "KKB Papua",
            False,
            [],
            300,
            require_all_terms=True,
        )

        self.assertEqual(queries[0], "KKB Papua")
        self.assertEqual(queries.count("KKB Papua"), 1)
        normalized = [query.lower() for query in queries]
        self.assertIn("kelompok kriminal bersenjata papua", normalized[:4])
        self.assertIn("kelompok separatis bersenjata papua", normalized[:4])
        self.assertLess(queries.index("#kkbpapua"), queries.index("papua"))

    def test_search_pagination_reuses_response_tokens(self) -> None:
        calls = []
        pages = [
            {
                "item_list": [{"id": "video-1", "author": {}, "stats": {}}],
                "has_more": 1,
                "cursor": 20,
                "search_id": "search-token",
            },
            {
                "item_list": [{"id": "video-2", "author": {}, "stats": {}}],
                "has_more": 0,
            },
        ]

        def fetch(path, deadline=None):
            calls.append(path)
            return pages.pop(0)

        self.scraper._cdp_get_with_retry = fetch
        with patch("builtins.print"):
            posts = self.scraper._fetch_via_search_api("KKB Papua", 20)

        self.assertEqual([post["video_id"] for post in posts], ["video-1", "video-2"])
        self.assertIn("offset=20", calls[1])
        self.assertIn("search_id=search-token", calls[1])

    def test_search_pagination_resumes_from_saved_nested_cursor(self) -> None:
        calls = []
        state = {"offset": 40, "search_id": "saved-token", "pages": 2}
        pages = [
            {
                "item_list": [{"id": "video-41", "author": {}, "stats": {}}],
                "extra": {
                    "has_more": 1,
                    "cursor": 60,
                    "search_id": "next-token",
                },
            },
            {
                "item_list": [{"id": "video-61", "author": {}, "stats": {}}],
                "pagination": {"hasMore": 0, "cursor": 80},
            },
        ]

        def fetch(path, deadline=None):
            calls.append(path)
            return pages.pop(0)

        self.scraper._cdp_get_with_retry = fetch
        with patch("builtins.print"):
            posts = self.scraper._fetch_via_search_api(
                "KKB Papua",
                20,
                continuation_state=state,
            )

        self.assertIn("offset=40", calls[0])
        self.assertIn("search_id=saved-token", calls[0])
        self.assertIn("offset=60", calls[1])
        self.assertEqual([post["video_id"] for post in posts], ["video-41", "video-61"])
        self.assertEqual(state["offset"], 80)
        self.assertEqual(state["search_id"], "next-token")
        self.assertEqual(state["pages"], 4)
        self.assertTrue(state["exhausted"])

    def test_search_without_has_more_metadata_probes_the_next_offset(self) -> None:
        calls = []
        pages = [
            {"item_list": [{"id": "video-1", "author": {}, "stats": {}}]},
            {"item_list": []},
        ]

        def fetch(path, deadline=None):
            calls.append(path)
            return pages.pop(0)

        self.scraper._cdp_get_with_retry = fetch
        state = {}
        with patch("builtins.print"):
            posts = self.scraper._fetch_via_search_api(
                "KKB Papua",
                20,
                continuation_state=state,
            )

        self.assertEqual([post["video_id"] for post in posts], ["video-1"])
        self.assertEqual(len(calls), 2)
        self.assertIn("offset=1", calls[1])
        self.assertTrue(state["exhausted"])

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

    def test_keyword_search_checkpoints_result_before_browser_teardown(self) -> None:
        self.scraper.initialize_browser = lambda: None
        self.scraper._fetch_via_search_api = lambda *_args, **_kwargs: [
            {
                "video_id": "video-checkpoint",
                "username": "detikcom",
                "create_time": 1,
                "play_count": 1,
                "comment_count": 1,
                "like_count": 1,
            }
        ]

        with (
            patch("tiktok_search_scraper._write_search_checkpoint") as checkpoint,
            patch("tiktok_search_scraper.time.sleep"),
            patch("builtins.print"),
        ):
            result = self.scraper.search_keyword(
                "KKB Papua",
                max_posts=1,
                media_only=True,
                official_media_accounts=["detikcom"],
            )

        self.assertTrue(result["success"])
        self.assertEqual(result["posts"][0]["video_id"], "video-checkpoint")
        self.assertGreaterEqual(checkpoint.call_count, 2)
        self.assertTrue(checkpoint.call_args.args[0]["success"])

    def test_general_keyword_search_does_not_filter_public_accounts(self) -> None:
        self.scraper.initialize_browser = lambda: None

        def fetch(_query, _limit, **kwargs):
            kwargs["continuation_state"].update(
                {"offset": 20, "search_id": "next", "exhausted": True, "pages": 1}
            )
            return [
                {
                    "video_id": "public-video",
                    "username": "warga_biasa",
                    "create_time": 1,
                    "play_count": 1,
                    "comment_count": 1,
                    "like_count": 1,
                }
            ]

        self.scraper._fetch_via_search_api = fetch
        self.scraper._discover_hashtags = lambda _query: {"hashtags": []}
        self.scraper._collect_hashtag_posts = lambda *_args: {"posts": []}

        with (
            patch("tiktok_search_scraper._write_search_checkpoint"),
            patch("tiktok_search_scraper.time.sleep"),
            patch("builtins.print"),
        ):
            result = self.scraper.search_keyword(
                "KKB Papua",
                max_posts=1,
                media_only=False,
                official_media_accounts=["detikcom"],
            )

        self.assertTrue(result["success"])
        self.assertEqual(result["posts"][0]["username"], "warga_biasa")
        self.assertEqual(
            result["search_diagnostics"]["cursor_watermarks"]["KKB Papua"]["offset"],
            20,
        )


if __name__ == "__main__":
    unittest.main()
