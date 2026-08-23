from __future__ import annotations

import os
import sys
import unittest
from unittest.mock import AsyncMock, MagicMock, call, patch

SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_DIR)

from app.main import twscrape_runtime  # noqa: E402
from app.modules.twitter.actors.registry import get_actor  # noqa: E402
from app.services.twitter_service import (  # noqa: E402
    TwitterService,
    bounded_query_budgets,
    discovery_query_timeout_seconds,
    twitter_discovery_queries,
)


class TwitterSearchTests(unittest.IsolatedAsyncioTestCase):
    def service(self) -> TwitterService:
        service = object.__new__(TwitterService)
        service.api = MagicMock()
        service.api.search.side_effect = lambda *args, **kwargs: (args, kwargs)
        return service

    async def test_uses_current_search_contract_and_caps_results(self) -> None:
        service = self.service()
        first_batch = [{"id_str": str(index)} for index in range(3)]
        second_batch = [{"id_str": str(index)} for index in range(3, 5)]
        with patch(
            "app.services.twitter_service.gather",
            new=AsyncMock(side_effect=[first_batch, second_batch]),
        ):
            result = await service.search_tweets(
                "Gibran -filter:retweets",
                lang="id",
                limit=5,
                product="Latest",
                since="2026-08-12",
                until="2026-08-19",
            )

        self.assertEqual(len(result), 5)
        self.assertEqual(
            service.api.search.call_args_list,
            [
                call(
                    "Gibran lang:in since:2026-08-12 until:2026-08-19 "
                    "-filter:retweets -filter:replies",
                    limit=5,
                ),
                call(
                    "Gibran -filter:retweets -filter:replies",
                    limit=2,
                ),
            ],
        )

    def test_runtime_requires_searchtimeline_compatible_twscrape(self) -> None:
        with patch("app.main.version", return_value="0.19.1"):
            self.assertFalse(twscrape_runtime()["compatible"])
        with patch("app.main.version", return_value="0.20.0"):
            self.assertTrue(twscrape_runtime()["compatible"])

    def test_public_actor_contract_exposes_supported_date_window(self) -> None:
        actor = get_actor("twitter_search_tweets")

        self.assertIsNotNone(actor)
        self.assertEqual(actor.input_schema["since"]["format"], "date")
        self.assertEqual(actor.input_schema["until"]["format"], "date")

    async def test_uses_bounded_constrained_discovery_variants(
        self,
    ) -> None:
        service = self.service()
        record = MagicMock()
        with patch(
            "app.services.twitter_service.gather",
            new=AsyncMock(side_effect=[[], [record], [], [], [], []]),
        ):
            result = await service.search_tweets(
                "Kopdes Merah Putih -filter:retweets",
                lang="id",
                limit=5,
                product="Latest",
                since="2026-08-12",
                until="2026-08-19",
            )

        self.assertEqual(len(result), 1)
        self.assertEqual(service.api.search.call_count, 6)
        service.api.search.assert_called_with(
            '"Kopdes Merah Putih" -filter:retweets -filter:replies',
            limit=4,
        )

    async def test_accumulates_unique_candidates_across_broader_queries(self) -> None:
        service = self.service()
        first = {"id_str": "1", "rawContent": "Karhutla pertama"}
        second = {"id_str": "2", "rawContent": "Karhutla kedua"}
        third = {"id_str": "3", "rawContent": "Karhutla ketiga"}
        with patch(
            "app.services.twitter_service.gather",
            new=AsyncMock(
                side_effect=[
                    [first],
                    [first],
                    [second],
                    [second],
                    [third],
                    [],
                ]
            ),
        ):
            result = await service.search_tweets(
                "Karhutla -filter:retweets",
                lang="id",
                limit=5,
                product="Latest",
                since="2026-08-19",
                until="2026-08-24",
            )

        self.assertEqual([item["id_str"] for item in result], ["1", "2", "3"])
        self.assertEqual(service.api.search.call_count, 6)

    def test_builds_karhutla_queries_with_original_intent_constraints(self) -> None:
        queries = twitter_discovery_queries(
            "karhutla -filter:retweets",
            lang="id",
            since="2026-08-17",
            until="2026-08-24",
        )

        strict_suffix = (
            "lang:in since:2026-08-17 until:2026-08-24 "
            "-filter:retweets -filter:replies"
        )
        relaxed_suffix = "-filter:retweets -filter:replies"
        self.assertEqual(
            queries,
            [
                f"karhutla {strict_suffix}",
                f"karhutla {relaxed_suffix}",
                f"#karhutla {strict_suffix}",
                f"#karhutla {relaxed_suffix}",
                f"(kebakaran hutan dan lahan OR kebakaran hutan OR kebakaran lahan) {strict_suffix}",
                f"(kebakaran hutan dan lahan OR kebakaran hutan OR kebakaran lahan) {relaxed_suffix}",
            ],
        )

    def test_builds_exact_phrase_and_compact_hashtag_for_multiple_words(self) -> None:
        queries = twitter_discovery_queries("Prabowo Subianto", lang="id")

        self.assertEqual(
            queries,
            [
                "Prabowo Subianto lang:in -filter:retweets -filter:replies",
                "Prabowo Subianto -filter:retweets -filter:replies",
                "#prabowosubianto lang:in -filter:retweets -filter:replies",
                "#prabowosubianto -filter:retweets -filter:replies",
                '\"Prabowo Subianto\" lang:in -filter:retweets -filter:replies',
                '\"Prabowo Subianto\" -filter:retweets -filter:replies',
            ],
        )

    def test_distributes_one_bounded_pool_across_queries(self) -> None:
        self.assertEqual(bounded_query_budgets(50, 5), [10, 10, 10, 10, 10])
        self.assertEqual(bounded_query_budgets(100, 5), [20, 20, 20, 20, 20])
        self.assertEqual(bounded_query_budgets(150, 5), [30, 30, 30, 30, 30])
        self.assertEqual(bounded_query_budgets(200, 5), [40, 40, 40, 40, 40])

    def test_scales_discovery_timeout_for_larger_candidate_pools(self) -> None:
        self.assertEqual(discovery_query_timeout_seconds(10), 30.0)
        self.assertEqual(discovery_query_timeout_seconds(50), 30.0)
        self.assertEqual(discovery_query_timeout_seconds(100), 35.0)
        self.assertEqual(discovery_query_timeout_seconds(150), 45.0)
        self.assertEqual(discovery_query_timeout_seconds(200), 55.0)
        self.assertEqual(discovery_query_timeout_seconds(500), 75.0)

    async def test_stops_bounded_query_fanout_after_provider_cooldown_timeout(self) -> None:
        service = self.service()
        service._search_query = AsyncMock(side_effect=TimeoutError)

        result = await service.search_tweets(
            "karhutla",
            lang="id",
            limit=50,
            product="Top",
            since="2026-08-17",
            until="2026-08-24",
        )

        self.assertEqual(result, [])
        service._search_query.assert_awaited_once()

    def test_preserves_complex_or_query_without_building_an_operator_hashtag(self) -> None:
        queries = twitter_discovery_queries(
            '"Gibran Rakabuming" OR "gibran" OR "rakabuming" OR "Gibran" '
            "-filter:retweets",
            lang="id",
            since="2026-08-17",
            until="2026-08-24",
        )

        strict_suffix = (
            "lang:in since:2026-08-17 until:2026-08-24 "
            "-filter:retweets -filter:replies"
        )
        relaxed_suffix = "-filter:retweets -filter:replies"
        self.assertEqual(
            queries,
            [
                '"Gibran Rakabuming" OR "gibran" OR "rakabuming" OR "Gibran" '
                f"{strict_suffix}",
                '"Gibran Rakabuming" OR "gibran" OR "rakabuming" OR "Gibran" '
                f"{relaxed_suffix}",
                f"Gibran Rakabuming {strict_suffix}",
                f"Gibran Rakabuming {relaxed_suffix}",
                f"#gibranrakabuming {strict_suffix}",
                f"#gibranrakabuming {relaxed_suffix}",
            ],
        )
        self.assertNotIn("#gibranrakabumingorgibranorrakabumingorgibran", " ".join(queries))

    def test_keeps_from_constraints_on_every_complex_discovery_variant(self) -> None:
        queries = twitter_discovery_queries(
            '"pertamina" OR "tebu" (from:detikcom OR from:kompascom) '
            "lang:in -filter:retweets",
            lang="id",
            since="2026-08-17",
            until="2026-08-24",
        )

        self.assertEqual(len(queries), 6)
        self.assertTrue(all("from:detikcom" in query for query in queries))
        self.assertTrue(all("from:kompascom" in query for query in queries))
        self.assertEqual(sum(query.count("lang:in") for query in queries), 3)
        self.assertTrue(all("lang:id" not in query for query in queries))
        self.assertNotIn("#pertaminaortebufromdetikcom", " ".join(queries))

    async def test_stops_after_first_working_query_fills_remaining_budget(self) -> None:
        service = self.service()
        oversized_pages = [
            [{"id_str": f"query-{query_index}-{index}"} for index in range(20)]
            for query_index in range(5)
        ]
        with patch(
            "app.services.twitter_service.gather",
            new=AsyncMock(side_effect=oversized_pages),
        ):
            result = await service.search_tweets(
                "karhutla",
                lang="id",
                limit=10,
                product="Top",
            )

        self.assertEqual(len(result), 10)
        self.assertEqual(service.api.search.call_count, 1)
        self.assertEqual([item["id_str"] for item in result], [f"query-0-{index}" for index in range(10)])


if __name__ == "__main__":
    unittest.main()
