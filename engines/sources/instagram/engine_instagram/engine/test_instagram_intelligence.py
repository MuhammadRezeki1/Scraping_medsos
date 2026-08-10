import hashlib
import time
import unittest
from datetime import datetime, timedelta, timezone

from instagram_intelligence import (
    SourceRegistry,
    keyword_expansion,
    normalize_text,
    process_candidate_pipeline,
    rank_candidates,
    score_candidate_cohort,
    validate_and_rank,
)


class InstagramIntelligenceTest(unittest.TestCase):
    def test_normalization_preserves_search_identifiers_and_numbers(self):
        self.assertEqual(
            normalize_text("  #Gibran   @Publik 2026!!! 😂😂 "),
            "#gibran @publik 2026 😂",
        )

    def test_compact_person_name_is_expanded_as_a_phrase(self):
        self.assertIn("mahfud md", keyword_expansion("MahfudMd"))

    def setUp(self):
        self.registry = SourceRegistry()

    def test_registry_prioritizes_topic_source(self):
        sources = self.registry.prioritized("tukin tni")
        self.assertIn("tni", " ".join(sources[0].topics))
        self.assertGreaterEqual(sources[0].authority_score, 90)

    def test_registry_contains_only_the_approved_media_accounts(self):
        self.assertEqual(
            set(self.registry.usernames),
            {
                "detikcom",
                "kompascom",
                "cnnindonesia",
                "tempodotco",
                "liputan6",
                "kumparan",
                "antara.news",
                "metrotv",
                "tvonenews",
                "cnbcindonesia",
                "bisniscom",
                "kontannews",
                "republikaonline",
                "beritasatu",
                "sindonews",
                "idx_channel",
                "kompastv",
                "infobmkg",
                "kemenkomdigi",
                "sekretariat.kabinet",
                "kemhanri",
                "puspentni",
            },
        )

    def test_registry_has_persistent_ids_for_known_official_accounts(self):
        self.assertEqual(self.registry.by_username["detikcom"].user_id, "1527886079")
        self.assertEqual(self.registry.by_username["antaranewscom"].user_id, "3411967657")

    def test_trusted_relevant_post_is_accepted_and_scored(self):
        accepted, post = validate_and_rank(
            {
                "owner_username": "detikcom",
                "caption": "Tukin TNI dan kebijakan tunjangan kinerja terbaru dibahas pemerintah.",
                "like_count": 12000,
                "comment_count": 600,
                "view_count": 250000,
                "taken_at": int(time.time()),
            },
            "tukin tni",
            keyword_expansion("tukin tni"),
            self.registry,
        )

        self.assertTrue(accepted)
        self.assertEqual(post["source_category"], "MEDIA_NASIONAL")
        self.assertIn("MEDIA", post["source_badges"])
        self.assertGreater(post["intelligence_score"], 0)
        self.assertGreaterEqual(post["semantic_score"], 0.75)
        self.assertEqual(post["semantic_threshold"], 0.70)

    def test_multiword_expansion_is_dynamic_and_keeps_ordered_subphrases(self):
        expanded = keyword_expansion("Menteri Purbaya Yudhi Sadewa")
        self.assertIn("menteri purbaya yudhi sadewa", expanded)
        self.assertIn("menteri purbaya yudhi", expanded)
        self.assertIn("purbaya yudhi sadewa", expanded)
        self.assertIn("purbaya", expanded)

    def test_ordered_full_name_passes_semantic_threshold(self):
        accepted, post = validate_and_rank(
            {
                "owner_username": "sekretariat.kabinet",
                "caption": "Teddy Indra Wijaya menghadiri rapat kabinet hari ini.",
                "taken_at": int(time.time()),
            },
            "Teddy Indra Wijaya",
            keyword_expansion("Teddy Indra Wijaya"),
            self.registry,
        )
        self.assertTrue(accepted)
        self.assertGreaterEqual(post["semantic_score"], 0.75)

    def test_commercial_noise_is_rejected(self):
        accepted, post = validate_and_rank(
            {
                "owner_username": "random_store",
                "caption": "Promo tukin TNI, checkout affiliate di keranjang kuning.",
            },
            "tukin tni",
            keyword_expansion("tukin tni"),
            self.registry,
        )

        self.assertFalse(accepted)
        self.assertEqual(post["semantic_validation"], "REJECT")

    def test_trusted_media_cannot_bypass_multiword_semantic_validation(self):
        accepted, post = validate_and_rank(
            {
                "owner_username": "tempodotco",
                "caption": "Pemerintah membahas pembayaran tunjangan kinerja terbaru untuk ASN.",
                "taken_at": int(time.time()),
            },
            "tukin tni",
            keyword_expansion("tukin tni"),
            self.registry,
        )

        self.assertFalse(accepted)
        self.assertEqual(post["semantic_validation"], "REJECT")

    def test_dotted_media_username_is_resolved_without_losing_punctuation(self):
        accepted, post = validate_and_rank(
            {
                "owner_username": "antara.news",
                "caption": "Tukin TNI menjadi bagian kebijakan pemerintah terbaru.",
                "taken_at": int(time.time()),
            },
            "tukin tni",
            keyword_expansion("tukin tni"),
            self.registry,
        )

        self.assertTrue(accepted)
        self.assertEqual(post["source_category"], "MEDIA_NASIONAL")

    def test_current_official_aliases_resolve_to_registered_media(self):
        for username in ("antaranewscom", "kumparancom"):
            accepted, post = validate_and_rank(
                {
                    "owner_username": username,
                    "caption": "Tukin TNI menjadi bagian kebijakan pemerintah terbaru.",
                    "taken_at": int(time.time()),
                },
                "tukin tni",
                keyword_expansion("tukin tni"),
                self.registry,
            )

            self.assertTrue(accepted)
            self.assertEqual(post["source_category"], "MEDIA_NASIONAL")

    def test_official_media_post_can_be_kept_without_keyword_match(self):
        accepted, post = validate_and_rank(
            {
                "owner_username": "kompascom",
                "caption": "Perkembangan kebijakan nasional terbaru hari ini.",
                "shortcode": "OFFICIAL1",
                "taken_at": int(time.time()),
            },
            "bjorka",
            keyword_expansion("bjorka"),
            self.registry,
            require_relevance=False,
        )

        self.assertTrue(accepted)
        self.assertEqual(post["semantic_validation"], "ACCEPT")
        self.assertEqual(post["relevance_score"], 0)

    def test_multiword_entity_rejects_a_lone_token(self):
        accepted, post = validate_and_rank(
            {
                "owner_username": "random_public",
                "caption": "Gibran hadir di kegiatan warga.",
                "taken_at": int(time.time()),
            },
            "Gibran Rakabuming",
            keyword_expansion("Gibran Rakabuming"),
            self.registry,
        )
        self.assertFalse(accepted)
        self.assertEqual(post["rejection_reason"], "LOW_QUALITY_PARTIAL_MATCH")

    def test_profile_name_alone_cannot_validate_unrelated_content(self):
        accepted, post = validate_and_rank(
            {
                "owner_username": "gibran_rakabuming",
                "caption": "Kegiatan olahraga warga berlangsung meriah pagi ini.",
                "taken_at": int(time.time()),
            },
            "Gibran Rakabuming",
            keyword_expansion("Gibran Rakabuming"),
            self.registry,
        )
        self.assertFalse(accepted)
        self.assertEqual(post["rejection_reason"], "INCIDENTAL_PROFILE_MATCH")

    def test_scrapling_parser_and_pipeline_stages_keep_only_valid_unique_posts(self):
        now = datetime.now(timezone.utc)
        keyword = "Gibran Rakabuming"
        posts = [
            {
                "media_id": "valid",
                "owner_username": "warga_solo",
                "caption": "<article><p>Gibran Rakabuming berdialog dengan warga Solo.</p></article>",
                "like_count": 100,
                "comment_count": 20,
                "taken_at": int(now.timestamp()),
            },
            {
                "media_id": "valid",
                "owner_username": "repost_solo",
                "caption": "Gibran Rakabuming berdialog dengan warga Solo.",
                "like_count": 10,
                "taken_at": int(now.timestamp()),
            },
            {
                "media_id": "partial",
                "owner_username": "warga_lain",
                "caption": "Gibran hadir dalam kegiatan warga.",
                "taken_at": int(now.timestamp()),
            },
            {
                "media_id": "expired",
                "owner_username": "arsip",
                "caption": "Gibran Rakabuming menghadiri kegiatan lama.",
                "taken_at": int((now - timedelta(days=20)).timestamp()),
            },
        ]
        ranked, stats = process_candidate_pipeline(
            posts,
            keyword,
            keyword_expansion(keyword),
            self.registry,
            limit=5,
            date_from=(now - timedelta(days=2)).date().isoformat(),
            date_to=now.date().isoformat(),
        )
        self.assertEqual([post["media_id"] for post in ranked], ["valid"])
        self.assertEqual(stats["rejected_date"], 1)
        self.assertEqual(stats["rejected_exact_phrase"], 1)
        self.assertEqual(stats["rejected_duplicate"], 1)

    def test_exact_entity_outranks_a_semantic_alias(self):
        _, exact = validate_and_rank(
            {
                "owner_username": "warga_solo",
                "caption": "Gibran Rakabuming berdialog dengan warga hari ini.",
                "taken_at": int(time.time()),
            },
            "Gibran Rakabuming",
            keyword_expansion("Gibran Rakabuming"),
            self.registry,
        )
        _, alias = validate_and_rank(
            {
                "owner_username": "warga_jakarta",
                "caption": "Wakil Presiden Gibran berdialog dengan warga hari ini.",
                "taken_at": int(time.time()),
            },
            "Gibran Rakabuming",
            [*keyword_expansion("Gibran Rakabuming"), "wakil presiden gibran"],
            self.registry,
        )
        self.assertGreater(exact["relevance_score"], alias["relevance_score"])
        self.assertGreater(exact["final_score"], alias["final_score"])

    def test_final_score_uses_configurable_general_quality_components(self):
        accepted, post = validate_and_rank(
            {
                "owner_username": "warga_solo",
                "caption": "Gibran Rakabuming berdialog dengan warga hari ini.",
                "taken_at": int(time.time()),
                "like_count": 50,
                "comment_count": 10,
            },
            "Gibran Rakabuming",
            keyword_expansion("Gibran Rakabuming"),
            self.registry,
        )
        self.assertTrue(accepted)
        expected = (
            post["relevance_score"] * 0.40
            + post["engagement_score"] * 0.27
            + post["creator_score"] * 0.10
            + post["recency_score"] * 0.10
            + post["quality_confidence"] * 0.08
            + 100 * 0.05
        )
        self.assertAlmostEqual(post["final_score"], expected, places=1)

    def test_missing_engagement_is_distinct_from_known_zero(self):
        base = {
            "owner_username": "warga_solo",
            "caption": "Mayor Teddy menghadiri rapat kabinet hari ini.",
            "taken_at": int(time.time()),
        }
        _, missing = validate_and_rank(
            {**base, "media_id": "missing"},
            "Mayor Teddy",
            keyword_expansion("Mayor Teddy"),
            self.registry,
        )
        _, zero = validate_and_rank(
            {
                **base,
                "media_id": "zero",
                "like_count": 0,
                "comment_count": 0,
                "view_count": 0,
                "share_count": 0,
            },
            "Mayor Teddy",
            keyword_expansion("Mayor Teddy"),
            self.registry,
        )

        self.assertTrue(missing["engagement_unknown"])
        self.assertFalse(zero["engagement_unknown"])
        self.assertEqual(missing["engagement_metrics_known"]["likes"], False)
        self.assertEqual(zero["engagement_metrics_known"]["likes"], True)

    def test_candidate_relative_quality_prefers_healthy_engagement(self):
        candidates = []
        for index in range(20):
            unique_context = hashlib.sha256(f"early-{index}".encode()).hexdigest()
            accepted, post = validate_and_rank(
                {
                    "media_id": f"early-low-{index}",
                    "owner_username": f"early_creator_{index}",
                    "caption": f"Mayor Teddy menghadiri rapat kabinet {unique_context}.",
                    "taken_at": int(time.time()),
                    "like_count": 0,
                    "comment_count": 0,
                    "view_count": 0,
                    "share_count": 0,
                },
                "Mayor Teddy",
                keyword_expansion("Mayor Teddy"),
                self.registry,
            )
            self.assertTrue(accepted)
            candidates.append(post)
        for index in range(20):
            unique_context = hashlib.sha256(f"healthy-{index}".encode()).hexdigest()
            accepted, post = validate_and_rank(
                {
                    "media_id": f"later-healthy-{index}",
                    "owner_username": f"healthy_creator_{index}",
                    "caption": f"Mayor Teddy menghadiri rapat kabinet terbaru {unique_context}.",
                    "taken_at": int(time.time()),
                    "like_count": 5000 + index * 100,
                    "comment_count": 200 + index,
                    "view_count": 100000 + index * 1000,
                    "share_count": 50 + index,
                },
                "Mayor Teddy",
                keyword_expansion("Mayor Teddy"),
                self.registry,
            )
            self.assertTrue(accepted)
            candidates.append(post)

        ranked = rank_candidates(score_candidate_cohort(candidates), limit=20, creator_limit=3)
        self.assertTrue(all(post["media_id"].startswith("later-healthy") for post in ranked))
        self.assertTrue(all(post["quality_tier"] in {"HIGH", "MEDIUM"} for post in ranked))
        self.assertEqual(ranked[0]["quality_tier"], "HIGH")

    def test_general_pipeline_rejects_malformed_candidates_before_scoring(self):
        now = int(time.time())
        ranked, stats = process_candidate_pipeline(
            [
                {"caption": "Mayor Teddy rapat kabinet", "taken_at": now},
                {
                    "media_id": "missing-author",
                    "caption": "Mayor Teddy rapat kabinet",
                    "taken_at": now,
                },
                {
                    "media_id": "valid",
                    "owner_username": "warga_valid",
                    "caption": "Mayor Teddy menghadiri rapat kabinet",
                    "taken_at": now,
                    "like_count": 100,
                },
            ],
            "Mayor Teddy",
            keyword_expansion("Mayor Teddy"),
            self.registry,
            limit=10,
        )

        self.assertEqual([post["media_id"] for post in ranked], ["valid"])
        self.assertEqual(stats["rejected_basic_validity"], 2)
        self.assertEqual(stats["validity_reasons"]["MISSING_POST_ID"], 1)
        self.assertEqual(stats["validity_reasons"]["MISSING_CREATOR"], 1)

    def test_deduplication_keeps_best_copy_and_limits_creator_on_first_page(self):
        candidates = [
            {
                "media_id": "duplicate",
                "owner_username": "creator_a",
                "caption": "Gibran Rakabuming bertemu masyarakat di Solo hari ini",
                "final_score": 91,
            },
            {
                "media_id": "duplicate",
                "owner_username": "creator_b",
                "caption": "Gibran Rakabuming bertemu masyarakat di Solo hari ini",
                "final_score": 60,
            },
            *[
                {
                    "media_id": f"creator-a-{index}",
                    "owner_username": "creator_a",
                    "caption": f"Laporan unik nomor {index} tentang kebijakan nasional",
                    "final_score": 90 - index,
                }
                for index in range(4)
            ],
            {
                "media_id": "creator-c-1",
                "owner_username": "creator_c",
                "caption": "Perspektif warga lain yang benar-benar berbeda",
                "final_score": 70,
            },
        ]
        ranked = rank_candidates(candidates, limit=5, first_page_size=5)
        self.assertEqual(ranked[0]["media_id"], "duplicate")
        self.assertLessEqual(
            sum(post["owner_username"] == "creator_a" for post in ranked),
            2,
        )
        self.assertTrue(any(post["owner_username"] == "creator_c" for post in ranked))


if __name__ == "__main__":
    unittest.main()
