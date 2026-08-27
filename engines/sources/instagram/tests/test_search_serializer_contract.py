from __future__ import annotations

import os
import sys
import unittest


SOURCE_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_ROOT)

from app.application.instagram.serializers import normalize_result_item  # noqa: E402


class SearchSerializerContractTests(unittest.TestCase):
    def test_preserves_parallel_session_diagnostics(self) -> None:
        normalized = normalize_result_item(
            "keyword_search",
            {
                "query": "jhonlin",
                "posts": [],
                "session_parallel": {
                    "requested_lanes": 2,
                    "successful_lanes": 2,
                    "failed_lanes": 0,
                },
            },
        )

        self.assertEqual(
            normalized["session_parallel"],
            {
                "requested_lanes": 2,
                "successful_lanes": 2,
                "failed_lanes": 0,
            },
        )


if __name__ == "__main__":
    unittest.main()
