from __future__ import annotations

import os
import sys
import unittest
from unittest.mock import MagicMock, patch


ENGINE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "engine"))
sys.path.insert(0, ENGINE_DIR)

from tiktok_search_scraper import TikTokSearchScraper  # noqa: E402


class TikTokSearchScraperTests(unittest.TestCase):
    def setUp(self) -> None:
        self.scraper = TikTokSearchScraper.__new__(TikTokSearchScraper)

    def test_unattended_worker_dismisses_optional_verification_prompt(self) -> None:
        close_button = MagicMock()
        close_button.count.return_value = 1
        close_button.first.is_visible.return_value = True
        page = MagicMock()
        page.locator.return_value = close_button
        self.scraper.page = page
        self.scraper._detect_captcha = MagicMock(return_value=False)

        with (
            patch("tiktok_search_scraper.HEADLESS", False),
            patch("tiktok_search_scraper.INTERACTIVE_CAPTCHA", False),
        ):
            dismissed = self.scraper._wait_captcha()

        self.assertTrue(dismissed)
        close_button.first.click.assert_called_once()

    def test_verification_with_zero_results_is_error_not_no_match(self) -> None:
        self.scraper.initialize_browser = lambda: None
        self.scraper._keyword_query_plan = lambda *_args, **_kwargs: (
            "special_phrase",
            [
                {
                    "query": "gempa megathrust",
                    "mode": "Top",
                    "level": 1,
                    "classification": "special_phrase",
                }
            ],
        )

        def verification_page(*_args, **_kwargs):
            self.scraper._search_verification_seen = True
            return []

        self.scraper._fetch_via_search_page = verification_page
        self.scraper._fetch_via_search_api = lambda *_args, **_kwargs: []

        with (
            patch("tiktok_search_scraper._write_search_checkpoint") as checkpoint,
            patch("tiktok_search_scraper.time.sleep"),
            patch("builtins.print"),
        ):
            result = self.scraper.search_keyword(
                "gempa megathrust",
                max_posts=10,
                media_only=False,
                tiered_keyword_variants=True,
            )

        self.assertFalse(result["success"])
        self.assertIn("bukan berarti tidak ada video", result["error"])
        checkpoint.assert_not_called()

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

    def test_haji_isam_uses_entity_specific_tiered_query_plan(self) -> None:
        expected = [
            (["Haji Isam", "hajiisam", "#hajiisam"], ["Top", "Top", "Top"]),
            (["Haji Isam", "Andi Syamsuddin Arsyad"], ["Latest", "Latest"]),
            (["Haji Isam Jhonlin", "Haji Isam BYAN"], ["Latest", "Latest"]),
        ]
        for round_index, (queries, modes) in enumerate(expected):
            classification, plan = self.scraper._keyword_query_plan(
                "Haji Isam",
                False,
                [],
                300,
                require_all_terms=True,
                tiered_keyword_variants=True,
                tiered_keyword_variant_round=round_index,
            )
            self.assertEqual(classification, "entity")
            self.assertEqual([item["query"] for item in plan], queries)
            self.assertEqual([item["mode"] for item in plan], modes)

    def test_keyword_classifier_distinguishes_all_supported_kinds(self) -> None:
        self.assertEqual(self.scraper._classify_keyword("Haji Isam")["kind"], "entity")
        self.assertEqual(
            self.scraper._classify_keyword("KKB PAPUA")["kind"],
            "issue_location",
        )
        self.assertEqual(
            self.scraper._classify_keyword("BANJIR DEMAK")["kind"],
            "issue_location",
        )
        self.assertEqual(
            self.scraper._classify_keyword("karhutla riau")["kind"],
            "issue_location",
        )
        self.assertEqual(
            self.scraper._classify_keyword("Prabowo MBG")["kind"],
            "issue_entity",
        )
        self.assertEqual(
            self.scraper._classify_keyword("BUDI SANTOSO")["kind"],
            "possible_entity",
        )

    def test_kkb_papua_has_bounded_context_preserving_recovery(self) -> None:
        plans = [
            self.scraper._keyword_query_plan(
                "KKB PAPUA",
                False,
                [],
                300,
                require_all_terms=True,
                tiered_keyword_variants=True,
                tiered_keyword_variant_round=round_index,
            )[1]
            for round_index in range(3)
        ]
        self.assertEqual([item["query"] for item in plans[0]], [
            "KKB PAPUA",
            "kkbpapua",
            "#kkbpapua",
        ])
        self.assertEqual([item["query"] for item in plans[1]], [
            "KKB PAPUA",
            "kelompok kriminal bersenjata papua",
            "kelompok separatis bersenjata papua",
        ])
        self.assertEqual([item["query"] for item in plans[2]], [
            "kkb Nduga papua",
            "kkb Yahukimo papua",
            "kkb Puncak papua",
        ])
        self.assertTrue(all(len(plan) <= 3 for plan in plans))

    def test_banjir_demak_builds_dynamic_bounded_variants(self) -> None:
        plans = [
            self.scraper._keyword_query_plan(
                "banjir Demak",
                False,
                [],
                300,
                require_all_terms=True,
                tiered_keyword_variants=True,
                tiered_keyword_variant_round=round_index,
            )[1]
            for round_index in range(3)
        ]
        self.assertEqual([item["query"] for item in plans[0]], [
            "banjir Demak",
            "banjirdemak",
            "#banjirdemak",
        ])
        self.assertEqual([item["query"] for item in plans[1]], [
            "banjir Demak",
            "banjir di demak",
            "banjir Kabupaten demak",
        ])
        self.assertEqual([item["query"] for item in plans[2]], [
            "banjir Sayung demak",
            "banjir Karanganyar demak",
            "banjir Mranggen demak",
        ])
        self.assertTrue(all(len(plan) <= 3 for plan in plans))

    def test_karhutla_riau_never_drops_issue_or_location(self) -> None:
        plans = [
            self.scraper._keyword_query_plan(
                "karhutla riau",
                False,
                [],
                300,
                require_all_terms=True,
                tiered_keyword_variants=True,
                tiered_keyword_variant_round=round_index,
            )[1]
            for round_index in range(3)
        ]
        self.assertEqual([item["query"] for item in plans[0]], [
            "karhutla riau",
            "karhutlariau",
            "#karhutlariau",
        ])
        self.assertEqual([item["query"] for item in plans[1]], [
            "karhutla riau",
            "kebakaran hutan dan lahan riau",
            "kebakaran hutan riau",
        ])
        self.assertTrue(
            all(
                "karhutla" in str(item["query"]).lower()
                and "riau" in str(item["query"]).lower()
                for item in plans[2]
            )
        )
        flattened = [str(item["query"]).lower() for plan in plans for item in plan]
        self.assertNotIn("karhutla", flattened)
        self.assertNotIn("riau", flattened)

    def test_tiered_keyword_search_uses_top_api_first_without_opening_page_fallback(self) -> None:
        self.scraper.initialize_browser = lambda: None
        self.scraper._keyword_query_plan = lambda *_args, **_kwargs: (
            "special_phrase",
            [
                {
                    "query": "gempa megathrust",
                    "mode": "Top",
                    "level": 1,
                    "classification": "special_phrase",
                }
            ],
        )
        self.scraper._fetch_via_search_api = MagicMock(
            return_value=[
                {
                    "video_id": "video-1",
                    "username": "creator",
                    "create_time": 1,
                    "play_count": 10,
                    "comment_count": 1,
                    "like_count": 2,
                }
            ]
        )
        self.scraper._fetch_via_search_page = MagicMock(return_value=[])

        with (
            patch("tiktok_search_scraper._write_search_checkpoint"),
            patch("tiktok_search_scraper.time.sleep"),
            patch("tiktok_search_scraper.RECOVERY_RETRIEVAL_MODE", "hybrid"),
            patch("builtins.print"),
        ):
            result = self.scraper.search_keyword(
                "gempa megathrust",
                max_posts=1,
                media_only=False,
                tiered_keyword_variants=True,
            )

        self.assertTrue(result["success"])
        self.assertEqual(result["total_fetched"], 1)
        self.scraper._fetch_via_search_api.assert_called_once()
        self.scraper._fetch_via_search_page.assert_not_called()

    def test_recovery_query_supplements_api_with_human_top_page_scroll(self) -> None:
        self.scraper.initialize_browser = lambda: None
        self.scraper._keyword_query_plan = lambda *_args, **_kwargs: (
            "entity",
            [
                {
                    "query": "Haji Isam",
                    "mode": "Latest",
                    "level": 2,
                    "classification": "entity",
                }
            ],
        )
        self.scraper._fetch_via_search_api = MagicMock(
            return_value=[
                {
                    "video_id": "video-api",
                    "username": "creator-api",
                    "create_time": 2,
                }
            ]
        )
        self.scraper._fetch_via_search_page = MagicMock(
            return_value=[
                {
                    "video_id": "video-page",
                    "username": "creator-page",
                    "create_time": 1,
                }
            ]
        )

        with (
            patch("tiktok_search_scraper._write_search_checkpoint"),
            patch("tiktok_search_scraper.time.sleep"),
            patch("tiktok_search_scraper.RECOVERY_RETRIEVAL_MODE", "hybrid"),
            patch("builtins.print"),
        ):
            result = self.scraper.search_keyword(
                "Haji Isam",
                max_posts=5,
                media_only=False,
                tiered_keyword_variants=True,
                tiered_keyword_variant_round=1,
            )

        self.assertTrue(result["success"])
        self.assertEqual(
            {post["video_id"] for post in result["posts"]},
            {"video-api", "video-page"},
        )
        self.scraper._fetch_via_search_api.assert_called_once()
        self.scraper._fetch_via_search_page.assert_called_once()
        page_state = self.scraper._fetch_via_search_page.call_args.kwargs[
            "continuation_state"
        ]
        self.assertIs(
            page_state,
            result["search_diagnostics"]["cursor_watermarks"]
            ["Haji Isam | latest"]["top_page_scroll"],
        )
        self.assertEqual(
            result["searched_sources"][0]["method"],
            "latest_search_api+top_page_scroll",
        )
        self.assertEqual(result["searched_sources"][0]["api_fetched"], 1)
        self.assertEqual(result["searched_sources"][0]["page_fetched"], 1)
        self.assertTrue(result["searched_sources"][0]["page_scroll_used"])

    def test_page_only_recovery_skips_api_and_uses_long_human_scroll_lane(self) -> None:
        self.scraper.initialize_browser = lambda: None
        self.scraper._keyword_query_plan = lambda *_args, **_kwargs: (
            "entity",
            [
                {
                    "query": "Haji Isam",
                    "mode": "Latest",
                    "level": 2,
                    "classification": "entity",
                }
            ],
        )
        self.scraper._fetch_via_search_api = MagicMock(return_value=[])
        self.scraper._fetch_via_search_page = MagicMock(
            return_value=[
                {
                    "video_id": "video-page-1",
                    "username": "creator-page",
                    "create_time": 2,
                },
                {
                    "video_id": "video-page-2",
                    "username": "creator-page",
                    "create_time": 1,
                },
            ]
        )

        with (
            patch("tiktok_search_scraper._write_search_checkpoint"),
            patch("tiktok_search_scraper.time.sleep"),
            patch("tiktok_search_scraper.RECOVERY_RETRIEVAL_MODE", "page_only"),
            patch("builtins.print"),
        ):
            result = self.scraper.search_keyword(
                "Haji Isam",
                max_posts=5,
                media_only=False,
                tiered_keyword_variants=True,
                tiered_keyword_variant_round=1,
            )

        self.assertTrue(result["success"])
        self.assertEqual(result["total_fetched"], 2)
        self.scraper._fetch_via_search_api.assert_not_called()
        self.scraper._fetch_via_search_page.assert_called_once()
        self.assertEqual(
            result["searched_sources"][0]["method"],
            "top_page_human_scroll",
        )
        self.assertEqual(result["searched_sources"][0]["api_fetched"], 0)
        self.assertEqual(result["searched_sources"][0]["page_fetched"], 2)
        self.assertTrue(result["searched_sources"][0]["page_scroll_used"])
        self.assertEqual(
            result["search_diagnostics"]["recovery_retrieval_mode"],
            "page_only",
        )
        self.assertEqual(
            result["search_diagnostics"]["cursor_watermarks"]
            ["Haji Isam | latest"]["retrieval_scope"],
            "latest:page_only",
        )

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
        self.assertTrue(all("/api/search/general/full/" in path for path in calls))
        self.assertTrue(all("/api/search/item/full/" not in path for path in calls))
        self.assertIn("offset=20", calls[1])
        self.assertIn("search_id=search-token", calls[1])

    def test_top_and_latest_use_distinct_cursor_keys_and_sort_modes(self) -> None:
        calls = []

        def fetch(path, deadline=None):
            calls.append(path)
            return {
                "item_list": [{"id": f"video-{len(calls)}", "author": {}, "stats": {}}],
                "has_more": 0,
            }

        self.scraper._cdp_get_with_retry = fetch
        top_state = {}
        latest_state = {}
        with patch("builtins.print"):
            self.scraper._fetch_via_search_api(
                "Haji Isam",
                10,
                search_mode="Top",
                continuation_state=top_state,
            )
            self.scraper._fetch_via_search_api(
                "Haji Isam",
                10,
                search_mode="Latest",
                continuation_state=latest_state,
            )

        self.assertNotEqual(
            self.scraper._query_cursor_key("Haji Isam", "Top"),
            self.scraper._query_cursor_key("Haji Isam", "Latest"),
        )
        self.assertIn("sort_type=0", calls[0])
        self.assertIn("sort_type=2", calls[1])
        self.assertEqual(top_state["search_mode"], "Top")
        self.assertEqual(latest_state["search_mode"], "Latest")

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
        self.assertEqual(len(calls), 3)
        self.assertIn("offset=1", calls[1])
        self.assertIn("offset=21", calls[2])
        self.assertTrue(state["exhausted"])
        self.assertEqual(state["consecutive_empty_pages"], 2)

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

    def test_top_page_search_consumes_signed_batches_and_scrolls_main(self) -> None:
        state = {}

        class FakeResponse:
            def __init__(self, cursor, payload):
                self.url = (
                    "https://www.tiktok.com/api/search/general/full/"
                    f"?keyword=gempa%20megathrust&count=12&cursor={cursor}&offset={cursor}"
                )
                self._payload = payload

            def json(self):
                return self._payload

        class FakePage:
            def __init__(self):
                self.handler = None
                self.scrolls = 0
                self.goto_urls = []
                self.waits = []

            def on(self, event, handler):
                self.handler = handler

            def goto(self, url, **_kwargs):
                self.goto_urls.append(url)
                self.handler(
                    FakeResponse(
                        0,
                        {
                            "data": [{"item": {"id": "video-1", "author": {}, "stats": {}}}],
                            "has_more": 1,
                            "cursor": 12,
                        },
                    )
                )

            def reload(self, *_args, **_kwargs):
                raise AssertionError("a populated first page must not reload")

            def wait_for_timeout(self, timeout):
                self.waits.append(timeout)

            def evaluate(self, script):
                if "const main" in script:
                    return {
                        "found": True,
                        "before": 0,
                        "clientHeight": 900,
                        "x": 1000,
                        "y": 450,
                    }
                if "return {after:" in script:
                    return {"after": 1200, "clientHeight": 900}
                self.scrolls += 1
                self.handler(
                    FakeResponse(
                        12,
                        {
                            "data": [{"item": {"id": "video-2", "author": {}, "stats": {}}}],
                            "has_more": 0,
                            "cursor": 24,
                        },
                    )
                )
                return None

            def remove_listener(self, _event, handler):
                self.handler = None

        self.scraper.page = FakePage()
        self.scraper._close_popups = lambda: None
        self.scraper._detect_captcha = lambda: False

        with patch("builtins.print"):
            posts = self.scraper._fetch_via_search_page(
                "gempa megathrust",
                20,
                continuation_state=state,
            )

        self.assertEqual([post["video_id"] for post in posts], ["video-1", "video-2"])
        # An early has_more=false still gets bounded no-growth probes because
        # TikTok may delay the next video batch after a scroll.
        self.assertEqual(self.scraper.page.scrolls, 6)
        self.assertIn("/search?", self.scraper.page.goto_urls[0])
        self.assertNotIn("/search/video?", self.scraper.page.goto_urls[0])
        self.assertGreaterEqual(self.scraper.page.waits[0], 4000)
        self.assertLessEqual(self.scraper.page.waits[0], 6000)
        self.assertEqual(state["offset"], 24)
        self.assertEqual(state["retrieval_method"], "top_page")
        self.assertTrue(state["exhausted"])

    def test_top_page_reloads_once_after_an_empty_cold_response(self) -> None:
        state = {}

        class FakeResponse:
            url = (
                "https://www.tiktok.com/api/search/general/full/"
                "?keyword=gempa%20megathrust&count=12&cursor=0&offset=0"
            )

            def __init__(self, items):
                self.items = items

            def json(self):
                return {"data": self.items, "has_more": 0, "cursor": 12}

        class FakePage:
            def __init__(self):
                self.handler = None
                self.reloads = 0
                self.goto_urls = []

            def on(self, _event, handler):
                self.handler = handler

            def goto(self, url, **_kwargs):
                self.goto_urls.append(url)
                self.handler(FakeResponse([]))

            def reload(self, *_args, **_kwargs):
                self.reloads += 1
                self.handler(
                    FakeResponse(
                        [{"item": {"id": "video-after-reload", "author": {}, "stats": {}}}]
                    )
                )

            def wait_for_timeout(self, _timeout):
                return None

            def evaluate(self, _script):
                return {"found": True}

            def remove_listener(self, _event, _handler):
                return None

        self.scraper.page = FakePage()
        self.scraper._close_popups = lambda: None
        self.scraper._detect_captcha = lambda: False

        with patch("builtins.print"):
            posts = self.scraper._fetch_via_search_page(
                "gempa megathrust",
                20,
                continuation_state=state,
            )

        self.assertEqual([post["video_id"] for post in posts], ["video-after-reload"])
        self.assertIn("/search?", self.scraper.page.goto_urls[0])
        self.assertNotIn("/search/video?", self.scraper.page.goto_urls[0])
        self.assertEqual(self.scraper.page.reloads, 1)
        self.assertEqual(state["navigation_retries"], 1)

    def test_top_page_uses_document_fallback_for_five_empty_scrolls(self) -> None:
        state = {}

        class FakePage:
            def __init__(self):
                self.handler = None
                self.reloads = 0
                self.fallback_scrolls = 0

            def on(self, _event, handler):
                self.handler = handler

            def goto(self, _url, **_kwargs):
                return None

            def reload(self, *_args, **_kwargs):
                self.reloads += 1

            def wait_for_timeout(self, _timeout):
                return None

            def evaluate(self, script):
                if "const main" in script:
                    return {"found": False}
                if "const amount" in script:
                    self.fallback_scrolls += 1
                if "return {after:" in script:
                    return {"after": 1200, "clientHeight": 900}
                return None

            def remove_listener(self, _event, _handler):
                return None

        self.scraper.page = FakePage()
        self.scraper._close_popups = lambda: None
        self.scraper._detect_captcha = lambda: False

        with patch("builtins.print"):
            posts = self.scraper._fetch_via_search_page(
                "gempa megathrust",
                20,
                continuation_state=state,
            )

        self.assertEqual(posts, [])
        self.assertEqual(self.scraper.page.reloads, 1)
        self.assertEqual(self.scraper.page.fallback_scrolls, 5)
        self.assertEqual(state["consecutive_empty_pages"], 5)

    def test_keyword_search_checkpoints_result_before_browser_teardown(self) -> None:
        self.scraper.initialize_browser = lambda: None
        self.scraper._fetch_via_search_page = lambda *_args, **_kwargs: [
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

        self.scraper._fetch_via_search_page = fetch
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
            result["search_diagnostics"]["cursor_watermarks"]["KKB Papua | top"]["offset"],
            20,
        )


if __name__ == "__main__":
    unittest.main()
