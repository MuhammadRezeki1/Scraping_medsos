from __future__ import annotations

import os
import sys
import unittest
from dataclasses import dataclass
from unittest.mock import AsyncMock, MagicMock, patch


SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_DIR)

from app.routers.session import _status  # noqa: E402


@dataclass
class Account:
    active: bool
    logged_in: bool


class SessionStatusTests(unittest.IsolatedAsyncioTestCase):
    async def test_active_account_pool_is_a_valid_session_without_cookie_file(self) -> None:
        api = MagicMock()
        api.pool.accounts_info = AsyncMock(
            return_value=[Account(active=True, logged_in=True)]
        )
        with patch("twscrape.API", return_value=api):
            result = await _status([])

        self.assertTrue(result["data"]["valid"])
        self.assertEqual(result["data"]["session_source"], "account-pool")
        self.assertEqual(result["data"]["account_pool_active"], 1)

    async def test_missing_cookie_and_inactive_pool_is_invalid(self) -> None:
        api = MagicMock()
        api.pool.accounts_info = AsyncMock(
            return_value=[Account(active=False, logged_in=True)]
        )
        with patch("twscrape.API", return_value=api):
            result = await _status([])

        self.assertFalse(result["data"]["valid"])
        self.assertEqual(result["data"]["account_pool_active"], 0)


if __name__ == "__main__":
    unittest.main()
