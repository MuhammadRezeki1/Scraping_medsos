from __future__ import annotations

import os
import sys
import unittest


SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_DIR)

from app.services.adaptive_comments import should_stop_adaptive  # noqa: E402


class AdaptiveStopTests(unittest.TestCase):
    def test_requires_stable_confident_second_batch(self) -> None:
        state = {
            "quality_count": 40,
            "top10_stability": 0.9,
            "confidence_score": 0.95,
        }
        self.assertFalse(
            should_stop_adaptive(state, confidence_threshold=0.92, batch_count=1)
        )
        self.assertTrue(
            should_stop_adaptive(state, confidence_threshold=0.92, batch_count=2)
        )
        self.assertFalse(
            should_stop_adaptive(
                {**state, "top10_stability": 0.5},
                confidence_threshold=0.92,
                batch_count=2,
            )
        )


if __name__ == "__main__":
    unittest.main()
