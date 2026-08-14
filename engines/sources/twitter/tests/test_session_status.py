from __future__ import annotations

import os
import sys
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch


SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_DIR)

from app.core.config import settings  # noqa: E402
from app.routers.session import _status, clear_session, save_session  # noqa: E402


class SessionStatusTests(unittest.IsolatedAsyncioTestCase):
    async def test_active_account_pool_is_a_valid_session_without_cookie_file(self) -> None:
        api = MagicMock()
        api.pool.accounts_info = AsyncMock(
            return_value=[{"active": True, "logged_in": False}]
        )
        with patch("twscrape.API", return_value=api):
            result = await _status([])

        self.assertTrue(result["data"]["valid"])
        self.assertEqual(result["data"]["session_source"], "account-pool")
        self.assertEqual(result["data"]["account_pool_active"], 1)

    async def test_missing_cookie_and_inactive_pool_is_invalid(self) -> None:
        api = MagicMock()
        api.pool.accounts_info = AsyncMock(
            return_value=[{"active": False, "logged_in": True}]
        )
        with patch("twscrape.API", return_value=api):
            result = await _status([])

        self.assertFalse(result["data"]["valid"])
        self.assertEqual(result["data"]["account_pool_active"], 0)

    async def test_cookie_editor_payload_persists_to_twscrape_account_pool(self) -> None:
        original_database = settings.TWITTER_DB_PATH
        original_session_file = os.environ.get("TWITTER_SESSION_FILE")
        with tempfile.TemporaryDirectory(prefix="omega-twitter-session-") as directory:
            settings.TWITTER_DB_PATH = str(Path(directory) / "twitter_accounts.db")
            os.environ["TWITTER_SESSION_FILE"] = str(Path(directory) / "twitter_session.json")
            cookies = [
                {"name": "auth_token", "value": "test-auth-token", "domain": ".x.com"},
                {"name": "ct0", "value": "test-csrf-token", "domain": ".x.com"},
            ]
            try:
                saved = await save_session(
                    {"cookies": cookies},
                    x_api_key=settings.PUBLIC_API_KEY,
                )
                self.assertTrue(saved["data"]["valid"])
                self.assertEqual(saved["data"]["account_pool_active"], 1)
                stored = json.loads(Path(os.environ["TWITTER_SESSION_FILE"]).read_text())
                self.assertEqual({item["name"] for item in stored}, {"auth_token", "ct0"})

                cleared = await clear_session(x_api_key=settings.PUBLIC_API_KEY)
                self.assertFalse(cleared["data"]["valid"])
            finally:
                settings.TWITTER_DB_PATH = original_database
                if original_session_file is None:
                    os.environ.pop("TWITTER_SESSION_FILE", None)
                else:
                    os.environ["TWITTER_SESSION_FILE"] = original_session_file


if __name__ == "__main__":
    unittest.main()
