from __future__ import annotations

import os
import sys
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_DIR)

from app.main import twscrape_runtime  # noqa: E402
from app.modules.twitter.actors.registry import get_actor  # noqa: E402
from app.services.twitter_service import TwitterService  # noqa: E402


class TwitterSearchTests(unittest.IsolatedAsyncioTestCase):
    def service(self) -> TwitterService:
        service = object.__new__(TwitterService)
        service.api = MagicMock()
        service.api.search.side_effect = lambda *args, **kwargs: (args, kwargs)
        return service

    async def test_uses_current_search_contract_and_caps_results(self) -> None:
        service = self.service()
        records = [MagicMock(index=index) for index in range(8)]
        with patch(
            "app.services.twitter_service.gather",
            new=AsyncMock(return_value=records),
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
        service.api.search.assert_called_once_with(
            "Gibran -filter:retweets lang:in since:2026-08-12 until:2026-08-19",
            limit=5,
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

    async def test_retries_without_language_operator_when_first_page_is_empty(
        self,
    ) -> None:
        service = self.service()
        record = MagicMock()
        with patch(
            "app.services.twitter_service.gather",
            new=AsyncMock(side_effect=[[], [record]]),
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
        self.assertEqual(service.api.search.call_count, 2)
        service.api.search.assert_called_with(
            "Kopdes Merah Putih -filter:retweets since:2026-08-12 until:2026-08-19",
            limit=5,
        )


if __name__ == "__main__":
    unittest.main()
