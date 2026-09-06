from __future__ import annotations

import os
import sys
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi import HTTPException

SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_DIR)

from app.core.config import settings  # noqa: E402
from app.routers.session import _status, clear_session, save_session  # noqa: E402


class SessionStatusTests(unittest.IsolatedAsyncioTestCase):
    async def test_active_account_pool_is_a_valid_session_without_cookie_file(self) -> None:
        api = MagicMock()
        api.pool.accounts_info = AsyncMock(
            return_value=[
                {
                    "username": "legacy-cookie-account",
                    "active": True,
                    "logged_in": False,
                }
            ]
        )
        with patch("twscrape.API", return_value=api):
            result = await _status([])

        self.assertTrue(result["data"]["valid"])
        self.assertEqual(result["data"]["session_source"], "account-pool")
        self.assertEqual(result["data"]["account_pool_active"], 1)
        self.assertEqual(len(result["data"]["sessions"]), 1)
        self.assertTrue(result["data"]["sessions"][0]["id"].startswith("tw-account-"))

    async def test_missing_cookie_and_inactive_pool_is_invalid(self) -> None:
        api = MagicMock()
        api.pool.accounts_info = AsyncMock(
            return_value=[{"active": False, "logged_in": True}]
        )
        with patch("twscrape.API", return_value=api):
            result = await _status([])

        self.assertFalse(result["data"]["valid"])
        self.assertEqual(result["data"]["account_pool_active"], 0)

    async def test_locked_search_queue_is_reported_as_cooldown(self) -> None:
        api = MagicMock()
        api.pool.accounts_info = AsyncMock(
            return_value=[
                {
                    "username": "sios-cookie-session",
                    "active": True,
                    "logged_in": True,
                }
            ]
        )
        api.pool.stats = AsyncMock(
            return_value={"active": 1, "locked_SearchTimeline": 1}
        )
        api.pool.next_available_at = AsyncMock(return_value="14:18:08")
        with patch("twscrape.API", return_value=api):
            result = await _status([])

        self.assertTrue(result["data"]["valid"])
        self.assertEqual(result["data"]["sessions"][0]["status"], "cooldown")
        self.assertEqual(result["data"]["sessions"][0]["cooldown_until"], "14:18:08")

    @patch("app.routers.session._verify_twitter_account", new_callable=AsyncMock)
    async def test_cookie_editor_payload_persists_to_twscrape_account_pool(
        self, verify: AsyncMock
    ) -> None:
        verify.return_value = {
            "verification_status": "verified",
            "verified_at": "2026-09-06T00:00:00+00:00",
            "verification_message": "Session verified in test.",
            "status": "ready",
        }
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

    @patch("app.routers.session._verify_twitter_account", new_callable=AsyncMock)
    async def test_multiple_cookie_slots_are_kept_in_the_native_account_pool(
        self, verify: AsyncMock
    ) -> None:
        verify.return_value = {
            "verification_status": "verified",
            "verified_at": "2026-09-06T00:00:00+00:00",
            "verification_message": "Session verified in test.",
            "status": "ready",
        }
        original_database = settings.TWITTER_DB_PATH
        original_session_file = os.environ.get("TWITTER_SESSION_FILE")
        with tempfile.TemporaryDirectory(prefix="omega-twitter-pool-") as directory:
            settings.TWITTER_DB_PATH = str(Path(directory) / "twitter_accounts.db")
            os.environ["TWITTER_SESSION_FILE"] = str(Path(directory) / "twitter_session.json")
            try:
                first = [
                    {"name": "auth_token", "value": "first-token", "domain": ".x.com"},
                    {"name": "ct0", "value": "first-csrf", "domain": ".x.com"},
                ]
                second = [
                    {"name": "auth_token", "value": "second-token", "domain": ".x.com"},
                    {"name": "ct0", "value": "second-csrf", "domain": ".x.com"},
                ]
                await save_session(
                    {"cookies": first, "label": "X satu"},
                    x_api_key=settings.PUBLIC_API_KEY,
                )
                saved = await save_session(
                    {"cookies": second, "label": "X dua"},
                    x_api_key=settings.PUBLIC_API_KEY,
                )

                self.assertEqual(saved["data"]["account_pool_active"], 2)
                self.assertEqual(
                    {item["label"] for item in saved["data"]["sessions"]},
                    {"X satu", "X dua"},
                )
                first_id = next(
                    item["id"] for item in saved["data"]["sessions"] if item["label"] == "X satu"
                )
                cleared = await clear_session(
                    session_id=first_id,
                    x_api_key=settings.PUBLIC_API_KEY,
                )
                self.assertEqual(cleared["data"]["account_pool_active"], 1)
                self.assertEqual(len(cleared["data"]["sessions"]), 1)
            finally:
                settings.TWITTER_DB_PATH = original_database
                if original_session_file is None:
                    os.environ.pop("TWITTER_SESSION_FILE", None)
                else:
                    os.environ["TWITTER_SESSION_FILE"] = original_session_file

    async def test_sixth_distinct_cookie_session_is_rejected(self) -> None:
        original_session_file = os.environ.get("TWITTER_SESSION_FILE")
        with tempfile.TemporaryDirectory(prefix="omega-twitter-capacity-") as directory:
            session_file = Path(directory) / "twitter_session.json"
            os.environ["TWITTER_SESSION_FILE"] = str(session_file)
            session_file.with_suffix(".pool.json").write_text(
                json.dumps(
                    {
                        "version": 1,
                        "sessions": [
                            {"id": f"tw-existing-{index}", "cookies": []}
                            for index in range(5)
                        ],
                    }
                ),
                encoding="utf-8",
            )
            try:
                with self.assertRaises(HTTPException) as raised:
                    await save_session(
                        {
                            "cookies": [
                                {
                                    "name": "auth_token",
                                    "value": "sixth-token",
                                    "domain": ".x.com",
                                },
                                {"name": "ct0", "value": "sixth-csrf", "domain": ".x.com"},
                            ]
                        },
                        x_api_key=settings.PUBLIC_API_KEY,
                    )
                self.assertEqual(raised.exception.status_code, 409)
            finally:
                if original_session_file is None:
                    os.environ.pop("TWITTER_SESSION_FILE", None)
                else:
                    os.environ["TWITTER_SESSION_FILE"] = original_session_file


if __name__ == "__main__":
    unittest.main()
