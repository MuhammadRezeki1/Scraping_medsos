from __future__ import annotations

import os
import sys
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_DIR)

from app.main import twscrape_runtime  # noqa: E402
from app.modules.twitter.actors.registry import get_actor  # noqa: E402
from app.services.twitter_service import (  # noqa: E402
    DISCOVERY_QUERY_TIMEOUT_SECONDS,
    DISCOVERY_TOTAL_TIMEOUT_SECONDS,
    TwitterService,
    bounded_query_budgets,
    discovery_query_timeout_seconds,
    effective_query_timeout_seconds,
    resolve_twitter_query_intent,
    tweet_matches_intent,
    twitter_discovery_plan,
)


def tweet(tweet_id: str, text: str, date: str = "2026-08-24T08:00:00+00:00") -> dict:
    return {"id_str": tweet_id, "rawContent": text, "date": date}


class TwitterSearchTests(unittest.IsolatedAsyncioTestCase):
    def service(self) -> TwitterService:
        service = object.__new__(TwitterService)
        service.api = MagicMock()
        return service

    def test_resolves_karhutla_riau_as_two_required_concepts(self) -> None:
        intent = resolve_twitter_query_intent("karhutla riau")
        self.assertEqual(intent.kind, "MULTI_CONCEPT")
        self.assertIn("kebakaran hutan", intent.concept_groups[0])
        self.assertEqual(intent.concept_groups[1], ("riau",))

    def test_resolves_demo_alias_for_natural_multi_concept_query(self) -> None:
        intent = resolve_twitter_query_intent("demonstrasi jakarta")
        self.assertEqual(intent.kind, "MULTI_CONCEPT")
        self.assertIn("demo", intent.concept_groups[0])
        self.assertEqual(intent.concept_groups[1], ("jakarta",))
        self.assertTrue(tweet_matches_intent(tweet("1", "Aksi demo Jakarta hari ini"), intent))

    def test_ruu_asset_seizure_accepts_validated_root_variations(self) -> None:
        intent = resolve_twitter_query_intent("ruu AND perampasan AND aset")

        self.assertEqual(intent.kind, "MULTI_CONCEPT")
        self.assertEqual(intent.concept_groups[0], ("ruu",))
        self.assertIn("perampas", intent.concept_groups[1])
        self.assertTrue(tweet_matches_intent(tweet("1", "Draf RUU Perampas kembali dibahas"), intent))
        self.assertTrue(tweet_matches_intent(tweet("2", "Aset koruptor dirampas lewat RUU"), intent))
        self.assertTrue(tweet_matches_intent(tweet("3", "Dukung #ruuperampasanaset"), intent))
        self.assertFalse(tweet_matches_intent(tweet("4", "Rapat RUU kesehatan"), intent))
        self.assertFalse(tweet_matches_intent(tweet("5", "Perampasan aset negara"), intent))

    def test_ruu_plan_accepts_validated_ai_variants_without_dates(self) -> None:
        plan = twitter_discovery_plan(
            "ruu AND perampasan AND aset",
            query_variants=["ruu merampas", "kesehatan nasional"],
        )

        queries = [item.query for item in plan]
        self.assertTrue(any(item.stage == "AI_EXPANSION" and "ruu merampas" in item.query for item in plan))
        self.assertFalse(any("kesehatan nasional" in query for query in queries))
        self.assertFalse(any("since:" in query or "until:" in query for query in queries))

    def test_rejects_candidate_with_only_karhutla(self) -> None:
        intent = resolve_twitter_query_intent("karhutla riau")
        self.assertFalse(tweet_matches_intent(tweet("1", "Karhutla meluas di Kalimantan"), intent))

    def test_rejects_candidate_with_only_riau(self) -> None:
        intent = resolve_twitter_query_intent("karhutla riau")
        self.assertFalse(tweet_matches_intent(tweet("1", "Cuaca panas terjadi di Riau"), intent))

    def test_accepts_validated_alias_and_second_concept(self) -> None:
        intent = resolve_twitter_query_intent("karhutla riau")
        self.assertTrue(
            tweet_matches_intent(tweet("1", "Kebakaran hutan meluas di Provinsi Riau"), intent)
        )

    def test_protects_person_phrases_and_recognizes_acronym_concept(self) -> None:
        self.assertEqual(resolve_twitter_query_intent("Mayor Teddy").kind, "SINGLE_ENTITY")
        self.assertEqual(resolve_twitter_query_intent("Prabowo Subianto").kind, "SINGLE_ENTITY")
        self.assertEqual(resolve_twitter_query_intent("Prabowo MBG").kind, "MULTI_CONCEPT")

    def test_builds_strict_first_plan_with_broad_fallback_last(self) -> None:
        plan = twitter_discovery_plan(
            '"karhutla riau" OR "karhutla" OR "riau"',
            since="2026-08-24",
            until="2026-08-25",
        )
        self.assertEqual(
            [item.stage for item in plan[:4]],
            ["EXACT", "HASHTAG", "STRICT_AND", "ALIAS_AND"],
        )
        self.assertTrue(all(item.stage == "BROAD_FALLBACK" for item in plan[-2:]))
        self.assertIn("#karhutlariau", plan[1].query)
        self.assertIn('"karhutla" AND "riau"', plan[2].query)

    def test_broad_person_search_uses_unquoted_primary_query(self) -> None:
        plan = twitter_discovery_plan(
            "Haji Isam",
            since="2026-08-24",
            until="2026-08-25",
            search_scope="broad",
        )
        self.assertEqual(plan[0].stage, "BROAD_PRIMARY")
        self.assertIn("haji isam", plan[0].query)
        self.assertNotIn('"Haji Isam"', plan[0].query)

    def test_single_keyword_plan_has_five_distinct_session_tasks(self) -> None:
        plan = twitter_discovery_plan("BEMUI")

        self.assertGreaterEqual(len(plan), 5)
        self.assertEqual(len({item.query.casefold() for item in plan}), len(plan))
        self.assertIn("RAW_DISCOVERY", [item.stage for item in plan])

    def test_broad_person_matching_allows_non_adjacent_name_tokens(self) -> None:
        intent = resolve_twitter_query_intent("Haji Isam")
        candidate = tweet("1", "Haji kembali disorot; Isam memberi tanggapan")
        self.assertFalse(tweet_matches_intent(candidate, intent, "strict"))
        self.assertTrue(tweet_matches_intent(candidate, intent, "broad"))

    async def test_broad_mode_spends_first_request_on_broad_primary(self) -> None:
        service = self.service()
        service._search_queue_cooldown = AsyncMock(return_value=None)
        service._search_query = AsyncMock(
            return_value=[tweet(str(index), f"Haji tokoh {index} Isam") for index in range(5)]
        )

        result = await service.search_tweets_with_diagnostics(
            "Haji Isam", limit=5, search_scope="broad"
        )

        self.assertEqual(len(result.items), 5)
        self.assertEqual(result.diagnostics["queryPlan"][0]["queryStage"], "BROAD_PRIMARY")
        service._search_query.assert_awaited_once()

    async def test_two_sessions_execute_two_query_variants_concurrently(self) -> None:
        service = self.service()
        service._search_queue_cooldown = AsyncMock(return_value=None)
        active = 0
        maximum_active = 0

        async def search(query: str, limit: int, product: str):
            nonlocal active, maximum_active
            del query, limit, product
            active += 1
            maximum_active = max(maximum_active, active)
            await __import__("asyncio").sleep(0.01)
            active -= 1
            return []

        service._search_query = AsyncMock(side_effect=search)
        result = await service.search_tweets_with_diagnostics(
            "Demonstrasi Jakarta",
            limit=2,
            search_scope="broad",
            session_concurrency=2,
        )

        self.assertEqual(maximum_active, 2)
        self.assertEqual(result.diagnostics["sessionConcurrency"], 2)

    async def test_search_caps_simple_keyword_variants_at_two_concurrent_sessions(self) -> None:
        service = self.service()
        service._search_queue_cooldown = AsyncMock(return_value=None)
        active = 0
        maximum_active = 0

        async def search(query: str, limit: int, product: str):
            nonlocal active, maximum_active
            del query, limit, product
            active += 1
            maximum_active = max(maximum_active, active)
            await __import__("asyncio").sleep(0.01)
            active -= 1
            return []

        service._search_query = AsyncMock(side_effect=search)
        result = await service.search_tweets_with_diagnostics(
            "BEMUI",
            limit=10,
            search_scope="broad",
            session_concurrency=3,
            use_all_sessions=True,
        )

        self.assertEqual(maximum_active, 2)
        self.assertEqual(result.diagnostics["sessionConcurrency"], 2)
        self.assertTrue(result.diagnostics["useAllSessions"])

    async def test_two_active_sessions_each_receive_the_full_candidate_limit(self) -> None:
        service = self.service()
        service.api.pool.stats = AsyncMock(
            return_value={"active": 2, "locked_SearchTimeline": 0}
        )
        batches = [
            [tweet(f"a-{index}", f"Jokowi Gibran kandidat A {index}") for index in range(3)],
            [tweet(f"b-{index}", f"Jokowi Gibran kandidat B {index}") for index in range(3)],
        ]
        service._search_query = AsyncMock(side_effect=batches)

        result = await service.search_tweets_with_diagnostics(
            "Jokowi Gibran",
            limit=3,
            search_scope="broad",
            session_concurrency=3,
            use_all_sessions=True,
        )

        self.assertEqual([call.args[1] for call in service._search_query.await_args_list], [3, 3])
        self.assertEqual(len(result.items), 6)
        self.assertEqual(result.diagnostics["sessionConcurrency"], 2)
        self.assertEqual(result.diagnostics["perSessionCandidateLimit"], 3)
        self.assertEqual(result.diagnostics["aggregateCandidateLimit"], 6)

    async def test_provider_parser_failure_is_not_reported_as_empty_source(self) -> None:
        service = self.service()
        service._search_query = AsyncMock(
            side_effect=RuntimeError("XClIdParseError: X web scripts not found")
        )

        result = await service.search_tweets_with_diagnostics("karhutla riau", limit=5)

        self.assertEqual(result.diagnostics["stopReason"], "PROVIDER_INCOMPATIBLE")
        self.assertFalse(result.diagnostics["sourceExhausted"])
        service._search_query.assert_awaited_once()

    async def test_broad_raw_pool_does_not_stop_unqualified_discovery(self) -> None:
        service = self.service()
        irrelevant = [tweet(str(index), f"Karhutla Kalimantan {index}") for index in range(50)]
        valid = tweet("valid", "Karhutla di Riau bertambah")
        service._search_query = AsyncMock(side_effect=[irrelevant, [valid], *([[]] * 40)])
        result = await service.search_tweets_with_diagnostics("karhutla riau", limit=50)
        self.assertEqual([item["id_str"] for item in result.items], ["valid"])
        self.assertGreaterEqual(service._search_query.await_count, 2)
        self.assertEqual(result.diagnostics["rawFetched"], 51)

    async def test_historical_duplicate_does_not_stop_following_query_lane(self) -> None:
        service = self.service()
        service._search_queue_cooldown = AsyncMock(return_value=None)
        service._search_query = AsyncMock(
            side_effect=[
                [tweet("cached", "Bencana Alam terjadi")],
                [tweet("fresh-1", "Bencana Alam terjadi")],
                [tweet("fresh-2", "Bencana Alam terjadi")],
                *([[]] * 20),
            ]
        )

        result = await service.search_tweets_with_diagnostics(
            "Bencana Alam",
            limit=3,
            search_scope="broad",
            unique_candidate_target=3,
            new_candidate_target=2,
            exclude_post_ids=["cached"],
        )

        self.assertEqual([item["id_str"] for item in result.items], ["fresh-1", "fresh-2"])
        self.assertGreaterEqual(service._search_query.await_count, 3)
        self.assertEqual(result.diagnostics["historicalExcludedCount"], 1)
        self.assertGreaterEqual(result.diagnostics["duplicateRejectedCount"], 1)

    async def test_raw_target_with_too_few_qualified_continues(self) -> None:
        service = self.service()
        first = [tweet(str(index), f"Riau tanpa topik {index}") for index in range(10)]
        service._search_query = AsyncMock(
            side_effect=[first, [tweet("valid", "Kebakaran lahan di Riau")], *([[]] * 40)]
        )
        result = await service.search_tweets_with_diagnostics("karhutla riau", limit=10)
        self.assertEqual(len(result.items), 1)
        self.assertGreaterEqual(service._search_query.await_count, 2)

    async def test_first_timeout_continues_to_second_query(self) -> None:
        service = self.service()
        service._search_query = AsyncMock(
            side_effect=[TimeoutError(), [tweet("valid", "Karhutla Riau hari ini")]]
        )
        result = await service.search_tweets_with_diagnostics("karhutla riau", limit=1)
        self.assertEqual(len(result.items), 1)
        self.assertEqual(service._search_query.await_count, 2)
        self.assertTrue(result.diagnostics["timedOut"])

    async def test_timeout_parks_when_search_queue_enters_cooldown(self) -> None:
        service = self.service()
        service._search_queue_cooldown = AsyncMock(side_effect=[None, "18:35:24"])
        service._search_query = AsyncMock(side_effect=TimeoutError())

        result = await service.search_tweets_with_diagnostics("karhutla riau", limit=5)

        service._search_query.assert_awaited_once()
        self.assertEqual(result.diagnostics["stopReason"], "PROVIDER_COOLDOWN")
        self.assertTrue(result.diagnostics["providerCooldown"])
        self.assertTrue(result.diagnostics["timedOut"])
        self.assertEqual(result.diagnostics["cooldownUntil"], "18:35:24")

    def test_uses_sixty_second_per_query_timeout(self) -> None:
        self.assertEqual(DISCOVERY_QUERY_TIMEOUT_SECONDS, 60.0)
        self.assertEqual(discovery_query_timeout_seconds(1), 60.0)
        self.assertEqual(discovery_query_timeout_seconds(500), 60.0)

    def test_uses_180_second_total_budget(self) -> None:
        self.assertEqual(DISCOVERY_TOTAL_TIMEOUT_SECONDS, 180.0)

    def test_effective_timeout_never_exceeds_remaining_budget(self) -> None:
        self.assertEqual(effective_query_timeout_seconds(50, 12.5), 12.5)
        self.assertEqual(effective_query_timeout_seconds(50, 120), 60.0)

    async def test_timeout_is_not_source_exhausted(self) -> None:
        service = self.service()
        service._search_query = AsyncMock(side_effect=TimeoutError)
        result = await service.search_tweets_with_diagnostics("karhutla riau", limit=5)
        self.assertEqual(result.diagnostics["stopReason"], "SEARCH_TIMEOUT")
        self.assertFalse(result.diagnostics["sourceExhausted"])
        self.assertGreater(service._search_query.await_count, 1)

    async def test_empty_complete_plan_is_source_exhausted(self) -> None:
        service = self.service()
        service._search_query = AsyncMock(return_value=[])
        result = await service.search_tweets_with_diagnostics("karhutla riau", limit=5)
        self.assertEqual(result.diagnostics["stopReason"], "SOURCE_EXHAUSTED")
        self.assertTrue(result.diagnostics["sourceExhausted"])

    async def test_provider_cooldown_does_not_aggressively_retry(self) -> None:
        service = self.service()
        service._search_query = AsyncMock(side_effect=RuntimeError("account cooldown wait"))
        result = await service.search_tweets_with_diagnostics("karhutla riau", limit=5)
        self.assertEqual(result.diagnostics["stopReason"], "PROVIDER_COOLDOWN")
        service._search_query.assert_awaited_once()

    async def test_locked_search_queue_is_parked_before_discovery(self) -> None:
        service = self.service()
        service.api.pool.stats = AsyncMock(
            return_value={"active": 1, "locked_SearchTimeline": 1}
        )
        service.api.pool.next_available_at = AsyncMock(return_value="23:47:58")
        service._search_query = AsyncMock()

        result = await service.search_tweets_with_diagnostics("karhutla riau", limit=5)

        self.assertEqual(result.diagnostics["stopReason"], "PROVIDER_COOLDOWN")
        self.assertEqual(result.diagnostics["cooldownUntil"], "23:47:58")
        self.assertFalse(result.diagnostics["sourceExhausted"])
        service._search_query.assert_not_awaited()

    async def test_locked_reply_queue_fails_fast_before_opening_stream(self) -> None:
        service = self.service()
        service.api.pool.stats = AsyncMock(
            return_value={"active": 1, "locked_TweetDetail": 1}
        )
        service.api.pool.next_available_at = AsyncMock(return_value="23:51:12")
        service.api.tweet_replies = MagicMock()

        with self.assertLogs("uvicorn.error", level="WARNING") as logs:
            with self.assertRaisesRegex(RuntimeError, "PROVIDER_COOLDOWN"):
                await service.get_tweet_replies("123", limit=20, adaptive=True)

        service.api.pool.next_available_at.assert_awaited_once_with("TweetDetail")
        service.api.tweet_replies.assert_not_called()
        self.assertIn("twitter_reply_queue_cooldown", "\n".join(logs.output))

    async def test_partial_result_is_preserved_after_later_timeout(self) -> None:
        service = self.service()
        service._search_query = AsyncMock(
            side_effect=[
                [tweet("valid", "Karhutla Riau terpantau")],
                *([TimeoutError()] * 40),
            ]
        )
        result = await service.search_tweets_with_diagnostics("karhutla riau", limit=2)
        self.assertEqual([item["id_str"] for item in result.items], ["valid"])
        self.assertEqual(result.diagnostics["stopReason"], "SEARCH_TIMEOUT")

    async def test_deduplicates_across_query_variants(self) -> None:
        service = self.service()
        duplicate = tweet("same", "Karhutla Riau terpantau")
        service._search_query = AsyncMock(side_effect=[[duplicate], [duplicate], *([[]] * 40)])
        result = await service.search_tweets_with_diagnostics("karhutla riau", limit=2)
        self.assertEqual(len(result.items), 1)
        self.assertEqual(result.diagnostics["duplicateRejectedCount"], 1)

    async def test_counts_date_rejections_separately(self) -> None:
        service = self.service()
        old = tweet("old", "Karhutla Riau", "2026-08-23T08:00:00+00:00")
        service._search_query = AsyncMock(side_effect=[[old], *([[]] * 40)])
        result = await service.search_tweets_with_diagnostics(
            "karhutla riau", limit=1, since="2026-08-24", until="2026-08-25"
        )
        self.assertEqual(result.diagnostics["dateRejectedCount"], 1)
        self.assertEqual(result.diagnostics["termRejectedCount"], 0)

    async def test_counts_multi_concept_rejections_separately(self) -> None:
        service = self.service()
        service._search_query = AsyncMock(
            side_effect=[[tweet("1", "Karhutla Kalimantan")], *([[]] * 40)]
        )
        result = await service.search_tweets_with_diagnostics("karhutla riau", limit=1)
        self.assertEqual(result.diagnostics["multiConceptRejectedCount"], 1)
        self.assertEqual(result.diagnostics["dateRejectedCount"], 0)

    async def test_qualified_target_skips_broad_fallback(self) -> None:
        service = self.service()
        service._search_query = AsyncMock(return_value=[tweet("1", "Karhutla Riau")])
        result = await service.search_tweets_with_diagnostics("karhutla riau", limit=1)
        self.assertEqual(len(result.items), 1)
        service._search_query.assert_awaited_once()
        self.assertEqual(result.diagnostics["queryPlan"][0]["queryStage"], "EXACT")

    def test_runtime_requires_searchtimeline_compatible_twscrape(self) -> None:
        with patch("app.main.version", return_value="0.19.1"):
            self.assertFalse(twscrape_runtime()["compatible"])
        with patch("app.main.version", return_value="0.20.0"):
            self.assertTrue(twscrape_runtime()["compatible"])

    def test_public_actor_contract_is_unchanged(self) -> None:
        actor = get_actor("twitter_search_tweets")
        self.assertIsNotNone(actor)
        self.assertEqual(actor.input_schema["since"]["format"], "date")
        self.assertEqual(actor.input_schema["until"]["format"], "date")
        self.assertEqual(actor.input_schema["search_scope"]["default"], "strict")
        self.assertEqual(actor.input_schema["query_variants"]["max_items"], 8)
        self.assertEqual(actor.output_schema, {"type": "tweet_list"})

    def test_distributes_one_bounded_pool_across_queries(self) -> None:
        self.assertEqual(bounded_query_budgets(50, 5), [10, 10, 10, 10, 10])


if __name__ == "__main__":
    unittest.main()
