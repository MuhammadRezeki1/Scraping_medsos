import hashlib
import time
import unittest
from datetime import datetime
from unittest.mock import MagicMock, patch
from zoneinfo import ZoneInfo

from search_scraper import InstagramSearchScraper


class InstagramOfficialIndexFallbackTest(unittest.TestCase):
    def test_dataset_corpus_collects_each_hashtag_once_with_bounded_budget(self):
        scraper = InstagramSearchScraper.__new__(InstagramSearchScraper)
        scraper._ensure_ready = MagicMock()
        scraper._collect_priority_media_profile_posts = MagicMock(return_value=[])
        scraper._topsearch = MagicMock(return_value={"hashtags": [], "users": []})

        def collect_hashtag(tag, *, max_posts, **_kwargs):
            return {
                "posts": [
                    {
                        "media_id": f"{tag}-{index}",
                        "shortcode": f"{tag}-{index}",
                        "owner_username": f"creator-{index}",
                        "caption": f"Gempa NTT #{tag}",
                        "hashtag": tag,
                        "taken_at": int(time.time()),
                    }
                    for index in range(max_posts)
                ]
            }

        scraper._collect_hashtag_posts = MagicMock(side_effect=collect_hashtag)

        with patch("builtins.print"):
            result = scraper._legacy_search_keyword_hashtags(
                "gempa ntt",
                max_posts=100,
                max_hashtags=2,
                media_only=False,
                result_limit=100,
                preserve_unfiltered=True,
            )

        self.assertEqual(len(result["posts"]), 100)
        self.assertEqual(scraper._collect_hashtag_posts.call_count, 2)
        self.assertEqual(
            [call.kwargs["max_posts"] for call in scraper._collect_hashtag_posts.call_args_list],
            [50, 50],
        )

    def test_dataset_corpus_keeps_combined_hashtag_with_zero_engagement(self):
        scraper = InstagramSearchScraper.__new__(InstagramSearchScraper)
        scraper._ensure_ready = MagicMock()
        scraper._collect_priority_media_profile_posts = MagicMock(return_value=[])
        scraper._topsearch = MagicMock(return_value={"hashtags": [], "users": []})
        scraper._collect_hashtag_posts = MagicMock(return_value={
            "posts": [
                {
                    "media_id": "combined-zero",
                    "shortcode": "combined-zero",
                    "owner_username": "pekanbarutalks",
                    "caption": "Kabut asap kembali terlihat",
                    "hashtag": "karhutlariau",
                    "taken_at": int(time.time()),
                    "like_count": 0,
                    "comment_count": 0,
                    "view_count": 0,
                },
                {
                    "media_id": "riau-only",
                    "shortcode": "riau-only",
                    "owner_username": "creator-riau",
                    "caption": "Agenda warga Riau hari ini",
                    "hashtag": "riau",
                    "taken_at": int(time.time()),
                    "like_count": 99_000,
                },
            ]
        })

        with patch("builtins.print"):
            result = scraper._legacy_search_keyword_hashtags(
                "karhutla riau",
                max_posts=20,
                max_hashtags=1,
                media_only=False,
                result_limit=20,
                preserve_unfiltered=True,
            )

        self.assertEqual(
            [post["media_id"] for post in result["posts"]],
            ["combined-zero", "riau-only"],
        )
        self.assertEqual(result["posts"][0]["like_count"], 0)
        requested_limits = [
            call.kwargs["max_posts"]
            for call in scraper._collect_hashtag_posts.call_args_list
        ]
        self.assertTrue(requested_limits)
        self.assertLessEqual(max(requested_limits), 20)

    def test_general_search_collects_minimum_pool_before_top_n_selection(self):
        scraper = InstagramSearchScraper.__new__(InstagramSearchScraper)
        scraper._ensure_ready = MagicMock()
        scraper._collect_priority_media_profile_posts = MagicMock(return_value=[])
        scraper._topsearch = MagicMock(return_value={"hashtags": [], "users": []})
        batch = 0

        def collect_batch(*_args, **_kwargs):
            nonlocal batch
            batch += 1
            posts = []
            for index in range(20):
                identity = f"{batch}-{index}"
                context = hashlib.sha256(identity.encode()).hexdigest()
                posts.append({
                    "media_id": f"candidate-{identity}",
                    "shortcode": f"C{batch}{index}",
                    "owner_username": f"creator_{batch}_{index}",
                    "caption": f"Mayor Teddy menghadiri rapat kabinet {context}",
                    "taken_at": int(time.time()),
                    "like_count": batch * 1000 + index,
                    "comment_count": batch * 10 + index,
                    "view_count": batch * 10000 + index,
                    "share_count": batch + index,
                })
            return {"posts": posts}

        scraper._collect_hashtag_posts = MagicMock(side_effect=collect_batch)

        with patch("builtins.print"):
            result = scraper._legacy_search_keyword_hashtags(
                "Mayor Teddy",
                max_posts=40,
                max_hashtags=1,
                media_only=False,
                result_limit=10,
            )

        self.assertGreaterEqual(scraper._collect_hashtag_posts.call_count, 3)
        self.assertEqual(len(result["posts"]), 10)
        self.assertTrue(all(post["ranking_strategy"] == "instagram_general_search_v4" for post in result["posts"]))

    def test_empty_but_accessible_feed_is_no_match_not_source_error(self):
        scraper = InstagramSearchScraper.__new__(InstagramSearchScraper)
        scraper._ensure_ready = MagicMock()
        scraper._collect_official_index_candidates = MagicMock(return_value=[])

        def healthy_sources(*_args, **_kwargs):
            scraper.source_scan_stats = [
                {
                    "resolved_username": "kompascom",
                    "status": "ok",
                    "feed_accessible": True,
                    "fetched": 12,
                    "accepted": 0,
                    "synchronized_at": "2026-08-03T10:00:00+00:00",
                }
            ]
            return []

        scraper._collect_priority_media_profile_posts = MagicMock(side_effect=healthy_sources)

        result = scraper._search_keyword_captions("Mahfud MD", 30, None, None)

        self.assertTrue(result["success"])
        self.assertEqual(result["match_status"], "NO_MATCH")
        self.assertIsNone(result["error"])

    def test_all_unavailable_feeds_are_source_error(self):
        scraper = InstagramSearchScraper.__new__(InstagramSearchScraper)
        scraper._ensure_ready = MagicMock()
        scraper._collect_official_index_candidates = MagicMock(return_value=[])

        def failed_sources(*_args, **_kwargs):
            scraper.source_scan_stats = [
                {
                    "resolved_username": "kompascom",
                    "status": "feed_unavailable",
                    "feed_accessible": False,
                    "fetched": 0,
                    "accepted": 0,
                    "error": "HTTP 404",
                }
            ]
            return []

        scraper._collect_priority_media_profile_posts = MagicMock(side_effect=failed_sources)

        result = scraper._search_keyword_captions("Mahfud MD", 30, None, None)

        self.assertFalse(result["success"])
        self.assertEqual(result["match_status"], "SOURCE_ERROR")
        self.assertEqual(result["error_type"], "SOURCE_ERROR")

    def test_topic_index_keeps_only_official_media(self):
        scraper = InstagramSearchScraper.__new__(InstagramSearchScraper)
        scraper._collect_hashtag_posts = MagicMock(
            return_value={
                "posts": [
                    {
                        "media_id": "official-1",
                        "shortcode": "ABC",
                        "owner_username": "kompascom",
                        "caption": "Tukin TNI menjadi perhatian pemerintah",
                        "taken_at": 1_800_000_000,
                    },
                    {
                        "media_id": "random-1",
                        "shortcode": "XYZ",
                        "owner_username": "akun_random",
                        "caption": "Tukin TNI menjadi perhatian pemerintah",
                        "taken_at": 1_800_000_000,
                    },
                ]
            }
        )

        posts = scraper._collect_official_index_candidates(
            "tukin tni",
            ["tukin", "tunjangan kinerja", "tni"],
            set(),
            max_posts=10,
        )

        self.assertEqual([post["media_id"] for post in posts], ["official-1"])
        self.assertEqual(posts[0]["semantic_validation"], "ACCEPT")

    def test_topic_index_respects_date_window(self):
        scraper = InstagramSearchScraper.__new__(InstagramSearchScraper)
        scraper._collect_hashtag_posts = MagicMock(
            return_value={
                "posts": [
                    {
                        "media_id": "old-1",
                        "shortcode": "OLD",
                        "owner_username": "kompascom",
                        "caption": "Tukin TNI",
                        "taken_at": 1_600_000_000,
                    }
                ]
            }
        )

        posts = scraper._collect_official_index_candidates(
            "tukin tni",
            ["tukin", "tni"],
            set(),
            max_posts=10,
            date_from="2026-07-01",
            date_to="2026-07-31",
        )

        self.assertEqual(posts, [])

    def test_topic_index_rejects_unrelated_post_from_official_media(self):
        scraper = InstagramSearchScraper.__new__(InstagramSearchScraper)
        scraper._collect_hashtag_posts = MagicMock(
            return_value={
                "posts": [
                    {
                        "media_id": "official-broad-1",
                        "shortcode": "BROAD",
                        "owner_username": "detikcom",
                        "caption": "Berita ekonomi nasional hari ini",
                        "taken_at": 1_800_000_000,
                    }
                ]
            }
        )

        posts = scraper._collect_official_index_candidates(
            "bjorka",
            ["bjorka", "peretas"],
            set(),
            max_posts=10,
        )

        self.assertEqual(posts, [])

    @patch("search_scraper.validate_and_rank", side_effect=lambda post, *_: (True, post))
    @patch("search_scraper.keyword_expansion", return_value=["bahlil"])
    def test_general_search_does_not_lock_to_official_media_profiles(
        self,
        _keyword_expansion,
        _validate,
    ):
        scraper = InstagramSearchScraper.__new__(InstagramSearchScraper)
        scraper._ensure_ready = MagicMock()
        scraper._collect_priority_media_profile_posts = MagicMock(return_value=[])
        scraper._topsearch = MagicMock(return_value={"hashtags": [], "users": []})
        scraper._collect_hashtag_posts = MagicMock(return_value={
            "posts": [{
                "media_id": "public-bahlil-1",
                "shortcode": "BAHLIL1",
                "owner_username": "warga_random",
                "caption": "Bahlil menyampaikan kebijakan energi",
                "taken_at": int(datetime(2026, 8, 1, 12, tzinfo=ZoneInfo("Asia/Jakarta")).timestamp()),
            }]
        })
        scraper._media_priority_score = MagicMock(return_value=1)

        with patch("builtins.print"):
            result = scraper._legacy_search_keyword_hashtags(
                "Bahlil",
                max_posts=5,
                max_hashtags=1,
                media_only=False,
                date_from="2026-07-28",
                date_to="2026-08-03",
            )

        scraper._collect_priority_media_profile_posts.assert_not_called()
        self.assertGreaterEqual(scraper._collect_hashtag_posts.call_count, 2)
        self.assertTrue(result["success"])
        self.assertEqual(result["match_status"], "MATCHED")
        self.assertEqual(len(result["posts"]), 1)
        self.assertEqual(result["posts"][0]["owner_username"], "warga_random")

    @patch("search_scraper.validate_and_rank", side_effect=lambda post, *_: (True, post))
    @patch("search_scraper.keyword_expansion", return_value=["bahlil"])
    def test_old_hashtag_post_cannot_displace_recent_official_post(
        self,
        _keyword_expansion,
        _validate,
    ):
        scraper = InstagramSearchScraper.__new__(InstagramSearchScraper)
        scraper._ensure_ready = MagicMock()
        scraper._collect_priority_media_profile_posts = MagicMock(
            return_value=[
                {
                    "media_id": "recent-official",
                    "shortcode": "RECENT",
                    "owner_username": "metrotv",
                    "caption": "Bahlil menyampaikan kebijakan energi",
                    "taken_at": int(
                        datetime(2026, 8, 2, 12, tzinfo=ZoneInfo("Asia/Jakarta")).timestamp()
                    ),
                    "source_category": "NEWS",
                }
            ]
        )
        scraper._topsearch = MagicMock(return_value={"hashtags": [], "users": []})
        scraper._collect_hashtag_posts = MagicMock(
            return_value={
                "posts": [
                    {
                        "media_id": "old-hashtag",
                        "shortcode": "OLD",
                        "owner_username": "random_account",
                        "caption": "Bahlil lama dengan engagement sangat tinggi",
                        "taken_at": int(
                            datetime(2025, 12, 1, 12, tzinfo=ZoneInfo("Asia/Jakarta")).timestamp()
                        ),
                    }
                ]
            }
        )
        scraper._media_priority_score = MagicMock(
            side_effect=lambda post: 999 if post.get("media_id") == "old-hashtag" else 1
        )

        with patch("builtins.print"):
            result = scraper._legacy_search_keyword_hashtags(
                "Bahlil",
                max_posts=1,
                max_hashtags=1,
                media_only=True,
                date_from="2026-07-28",
                date_to="2026-08-03",
            )

        self.assertTrue(result["success"])
        self.assertEqual(result["match_status"], "MATCHED")
        self.assertEqual(
            [post["media_id"] for post in result["posts"]],
            ["recent-official"],
        )


if __name__ == "__main__":
    unittest.main()
