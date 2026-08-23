from __future__ import annotations

import os
import sys
import unittest


SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_DIR)

from app.scraping.instagram.engine import InstagramScrapingEngine  # noqa: E402


class InstagramCommentCoverageContractTests(unittest.TestCase):
    def test_rejects_empty_false_success_for_post_with_known_comments(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "hasil parsial tidak diterima"):
            InstagramScrapingEngine._validate_comment_coverage(
                {"success": True, "comments": [], "declared_comment_count": 0},
                expected_comments=436,
            )

    def test_rejects_fewer_than_top_ten_when_enough_comments_exist(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "3/10 kandidat Top 10"):
            InstagramScrapingEngine._validate_comment_coverage(
                {
                    "success": True,
                    "comments": [{"text": "valid"}] * 3,
                    "declared_comment_count": 124,
                },
                expected_comments=0,
            )

    def test_accepts_all_available_comments_when_post_has_fewer_than_ten(self) -> None:
        InstagramScrapingEngine._validate_comment_coverage(
            {
                "success": True,
                "comments": [{"text": "valid"}] * 4,
                "declared_comment_count": 4,
            },
            expected_comments=4,
        )

    def test_accepts_verified_zero_comment_post(self) -> None:
        InstagramScrapingEngine._validate_comment_coverage(
            {"success": True, "comments": [], "declared_comment_count": 0},
            expected_comments=0,
        )

    def test_final_recovery_accepts_non_empty_partial_candidates(self) -> None:
        InstagramScrapingEngine._validate_comment_coverage(
            {
                "success": True,
                "comments": [{"text": "valid"}, {"text": "also valid"}],
                "declared_comment_count": 436,
            },
            expected_comments=436,
            allow_partial_results=True,
        )

    def test_final_recovery_still_rejects_empty_false_success(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "hasil parsial tidak diterima"):
            InstagramScrapingEngine._validate_comment_coverage(
                {"success": True, "comments": [], "declared_comment_count": 436},
                expected_comments=436,
                allow_partial_results=True,
            )


if __name__ == "__main__":
    unittest.main()
