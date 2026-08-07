import unittest
from unittest.mock import MagicMock, patch

from playwright.sync_api import Error as PlaywrightError

from profile_scraper import InstagramProfileScraper


class InstagramProfileFeedTest(unittest.TestCase):
    def scraper(self):
        scraper = InstagramProfileScraper.__new__(InstagramProfileScraper)
        scraper.page = MagicMock()
        scraper.session = MagicMock()
        scraper._profile_user_cache = {}
        return scraper

    def test_primed_official_profile_id_bypasses_unstable_lookup_endpoints(self):
        scraper = self.scraper()
        scraper.prime_profile_user("metrotv", "1700142894")

        self.assertEqual(scraper._get_user_id("metrotv"), "1700142894")
        scraper.session.get.assert_not_called()
        scraper.page.evaluate.assert_not_called()

    def test_user_id_comes_from_the_exact_requested_profile(self):
        scraper = self.scraper()
        response = MagicMock(status_code=200)
        response.json.return_value = {
            "data": {"user": {"id": "12345", "username": "metrotv"}}
        }
        scraper.session.get.return_value = response

        with patch("builtins.print"):
            user_id = scraper._get_user_id("metrotv")

        self.assertEqual(user_id, "12345")
        scraper.page.evaluate.assert_not_called()

    def test_user_id_falls_back_to_exact_top_search_match(self):
        scraper = self.scraper()
        profile_response = MagicMock(status_code=429)
        search_response = MagicMock(status_code=200)
        search_response.headers.get.return_value = "application/json"
        search_response.json.return_value = {
            "users": [
                {"user": {"pk": "999", "username": "metrotvcareer"}},
                {"user": {"pk": "12345", "username": "metrotv"}},
            ]
        }
        scraper.session.get.side_effect = [profile_response, search_response]

        self.assertEqual(scraper._get_user_id("metrotv"), "12345")
        scraper.page.evaluate.assert_not_called()

    def test_user_id_falls_back_to_authenticated_browser_request(self):
        scraper = self.scraper()
        profile_response = MagicMock(status_code=429)
        search_response = MagicMock(status_code=200)
        search_response.json.side_effect = ValueError("HTML response")
        scraper.session.get.side_effect = [profile_response, search_response]
        scraper.page.evaluate.return_value = {
            "ok": True,
            "status": 200,
            "user": {
                "id": "12345",
                "username": "metrotv",
                "profile_pic_url": "https://cdn.example/metrotv.jpg",
            },
        }

        with patch("builtins.print"):
            user_id = scraper._get_user_id("metrotv")

        self.assertEqual(user_id, "12345")
        self.assertEqual(
            scraper._profile_user_cache["metrotv"]["profile_pic_url"],
            "https://cdn.example/metrotv.jpg",
        )

    def test_user_id_rejects_wrong_browser_profile(self):
        scraper = self.scraper()
        profile_response = MagicMock(status_code=429)
        search_response = MagicMock(status_code=429)
        scraper.session.get.side_effect = [profile_response, search_response]
        scraper.page.evaluate.side_effect = [
            {
                "ok": True,
                "status": 200,
                "user": {"id": "999", "username": "metrotvcareer"},
            },
            "",
        ]

        with patch("builtins.print"):
            user_id = scraper._get_user_id("metrotv")

        self.assertEqual(user_id, "")

    def test_feed_404_is_returned_as_a_non_retryable_status(self):
        scraper = self.scraper()
        scraper.page.evaluate.return_value = {"ok": True, "status": 404, "data": None}

        with patch("builtins.print"):
            self.assertEqual(
                scraper._fetch_user_feed_page("12345"),
                {"_http_status": 404},
            )

        self.assertTrue(scraper._feed_endpoint_unavailable)
        self.assertEqual(
            scraper._fetch_user_feed_page("67890", username="kompascom"),
            {"_http_status": 404, "_endpoint_blacklisted": True},
        )
        scraper.page.evaluate.assert_called_once()

    def test_cdp_404_does_not_disable_rest_feed_fallback(self):
        scraper = self.scraper()
        scraper._feed_endpoint_unavailable = True
        scraper._feed_endpoint_status = 404
        response = MagicMock(status_code=200)
        response.json.return_value = {"status": "ok", "items": [{"pk": "1"}]}
        scraper.session.get.return_value = response

        result = scraper._fetch_user_feed_page_rest("12345", username="metrotv")

        self.assertEqual(result["status"], "ok")
        self.assertEqual(len(result["items"]), 1)
        scraper.session.get.assert_called_once()

    @patch("profile_scraper.requests.get")
    def test_cookie_free_public_feed_recovers_redirected_browser_session(self, public_get):
        scraper = self.scraper()
        browser_response = MagicMock(status_code=404)
        browser_response.text = "not found"
        browser_response.url = "https://www.instagram.com/"
        scraper.session.get.return_value = browser_response
        public_response = MagicMock(status_code=200)
        public_response.json.return_value = {
            "status": "ok",
            "items": [{"pk": "media-1", "caption": {"text": "Mahfud MD"}}],
        }
        public_get.return_value = public_response

        result = scraper._fetch_user_feed_page_rest("12345")

        self.assertEqual(result["items"][0]["pk"], "media-1")
        public_get.assert_called_once()

    def test_feed_rest_prefers_numeric_user_id_route(self):
        scraper = self.scraper()
        response = MagicMock(status_code=200)
        response.json.return_value = {"status": "ok", "items": []}
        scraper.session.get.return_value = response

        scraper._fetch_user_feed_page_rest("12345", username="metrotv")

        requested_url = scraper.session.get.call_args.args[0]
        self.assertEqual(
            requested_url,
            "https://i.instagram.com/api/v1/feed/user/12345/",
        )

    def test_feed_rest_falls_back_to_username_after_numeric_404(self):
        scraper = self.scraper()
        numeric_response = MagicMock(status_code=404)
        username_response = MagicMock(status_code=200)
        username_response.json.return_value = {"status": "ok", "items": []}
        scraper.session.get.side_effect = [numeric_response, username_response]

        result = scraper._fetch_user_feed_page_rest("12345", username="metrotv")

        self.assertEqual(result, {"status": "ok", "items": []})
        requested_urls = [
            call.args[0] for call in scraper.session.get.call_args_list
        ]
        self.assertEqual(
            requested_urls,
            [
                "https://i.instagram.com/api/v1/feed/user/12345/",
                "https://i.instagram.com/api/v1/feed/user/metrotv/username/",
            ],
        )

    def test_cached_profile_posts_include_avatar_and_full_caption(self):
        scraper = self.scraper()
        scraper._profile_user_cache = {
            "metrotv": {
                "id": "12345",
                "username": "metrotv",
                "profile_pic_url_hd": "https://cdn.example/metrotv.jpg",
                "edge_owner_to_timeline_media": {
                    "count": 1,
                    "edges": [
                        {
                            "node": {
                                "id": "media-1",
                                "shortcode": "ABC123",
                                "is_video": False,
                                "taken_at_timestamp": 1_700_000_000,
                                "display_url": "https://cdn.example/post.jpg",
                                "edge_liked_by": {"count": 120},
                                "edge_media_to_comment": {"count": 8},
                                "edge_media_to_caption": {
                                    "edges": [
                                        {
                                            "node": {
                                                "text": "Tunjangan kinerja TNI dibahas hari ini"
                                            }
                                        }
                                    ]
                                },
                            }
                        }
                    ],
                },
            }
        }

        posts = scraper._fetch_cached_profile_posts(
            "metrotv",
            20,
            ts_from=1_600_000_000,
            ts_to=1_800_000_000,
        )

        self.assertEqual(len(posts), 1)
        self.assertEqual(posts[0]["caption"], "Tunjangan kinerja TNI dibahas hari ini")
        self.assertEqual(
            posts[0]["owner"]["profile_pic_url"],
            "https://cdn.example/metrotv.jpg",
        )

    def test_graphql_media_nodes_are_deduplicated(self):
        node = {
            "pk": "media-1",
            "code": "ABC123",
            "caption": {"text": "Tukin TNI"},
            "image_versions2": {"candidates": [{"url": "https://cdn.example/a.jpg"}]},
        }

        nodes = InstagramProfileScraper._media_nodes_from_graphql(
            {"data": {"edges": [{"node": node}, {"node": node}]}}
        )

        self.assertEqual(nodes, [node])

    def test_response_capture_ignores_browser_close_race(self):
        scraper = self.scraper()
        scraper._profile_response_capture_installed = False
        scraper._closing = False
        scraper._install_profile_response_capture()
        capture = scraper.page.on.call_args.args[1]
        response = MagicMock()
        response.url = "https://www.instagram.com/api/graphql"
        response.status = 200
        response.request.post_data = (
            "query_name=PolarisProfilePostsQuery&"
            "variables=%7B%22username%22%3A%22kompascom%22%7D"
        )
        response.json.side_effect = PlaywrightError(
            "Response.json: Target page, context or browser has been closed"
        )

        capture(response)

        self.assertEqual(getattr(scraper, "_profile_graphql_nodes", {}), {})

    def test_close_detaches_response_capture_before_context_close(self):
        scraper = self.scraper()
        page = scraper.page
        scraper.context = MagicMock()
        scraper.playwright = MagicMock()
        scraper._profile_response_capture_installed = False
        scraper._closing = False
        scraper._install_profile_response_capture()
        capture = page.on.call_args.args[1]

        scraper.close()

        page.remove_listener.assert_called_once_with("response", capture)
        self.assertTrue(scraper._closing)
        self.assertIsNone(scraper._profile_response_capture_callback)
        self.assertIsNone(scraper._profile_response_capture_page)
        self.assertIsNone(scraper.page)


if __name__ == "__main__":
    unittest.main()
