from __future__ import annotations

import os
import sys
import unittest
import tempfile
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi import HTTPException
from starlette.requests import Request


SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SOURCE_DIR)

from app.application.instagram.session_cookies import (  # noqa: E402
    CookieSessionService,
    SessionCapacityError,
)
from app.core.config import Settings  # noqa: E402
from app.core.security import require_admin_key  # noqa: E402
from engine_instagram.engine.cookie_injector import to_playwright_cookies  # noqa: E402


def request(path: str) -> Request:
    return Request({"type": "http", "method": "POST", "path": path, "headers": []})


def exported_cookies() -> list[dict[str, object]]:
    return [
        {
            "domain": ".instagram.com",
            "expirationDate": 2_000_000_000,
            "hostOnly": False,
            "httpOnly": False,
            "name": "csrftoken",
            "path": "/",
            "sameSite": "unspecified",
            "secure": True,
            "session": False,
            "storeId": "0",
            "value": "csrf-test",
            "id": 1,
        },
        {
            "domain": ".instagram.com",
            "expirationDate": 2_000_000_000,
            "httpOnly": False,
            "name": "ds_user_id",
            "path": "/",
            "sameSite": "no_restriction",
            "secure": True,
            "value": "123456",
        },
        {
            "domain": ".instagram.com",
            "expirationDate": 2_000_000_000,
            "httpOnly": True,
            "name": "sessionid",
            "path": "/",
            "sameSite": "no_restriction",
            "secure": True,
            "value": "123456%3Adummy-session",
        },
        {
            "domain": ".instagram.com",
            "httpOnly": True,
            "name": "rur",
            "path": "/",
            "sameSite": "lax",
            "secure": True,
            "session": True,
            "value": "test-routing-cookie",
        },
    ]


class InstagramSessionCookieContractTests(unittest.TestCase):
    def test_cookie_editor_export_is_accepted_and_converted(self) -> None:
        service = CookieSessionService()
        cookies = service.parse_cookie_payload({"cookies": exported_cookies(), "label": "test"})
        missing, user_id, expired = service.validate(cookies)

        self.assertEqual(missing, [])
        self.assertEqual(user_id, "123456")
        self.assertFalse(expired)

        converted = to_playwright_cookies(cookies)
        self.assertEqual(len(converted), 4)
        self.assertEqual(converted[0]["sameSite"], "Lax")
        self.assertEqual(converted[1]["sameSite"], "None")
        self.assertNotIn("hostOnly", converted[0])
        self.assertNotIn("storeId", converted[0])
        self.assertNotIn("id", converted[0])

    def test_engine_api_key_is_only_accepted_for_session_routes(self) -> None:
        settings = Settings(
            instagram_public_admin_key="admin-key",
            engine_instagram_api_key="engine-key",
        )

        require_admin_key(
            request("/api/v1/admin/instagram/session/cookies"),
            x_instagram_api_key="engine-key",
            settings=settings,
        )

        with self.assertRaises(HTTPException):
            require_admin_key(
                request("/api/v1/admin/instagram/clients"),
                x_instagram_api_key="engine-key",
                settings=settings,
            )

    def test_admin_key_remains_valid_for_all_admin_routes(self) -> None:
        settings = Settings(
            instagram_public_admin_key="admin-key",
            engine_instagram_api_key="engine-key",
        )

        require_admin_key(
            request("/api/v1/admin/instagram/clients"),
            x_instagram_admin_key="admin-key",
            settings=settings,
        )

    def test_multiple_cookie_slots_roll_when_default_session_enters_cooldown(self) -> None:
        service = CookieSessionService()
        with tempfile.TemporaryDirectory(prefix="omega-instagram-pool-") as directory:
            session_file = Path(directory) / "ig_session.json"
            service.session_path = lambda: session_file
            first = exported_cookies()
            second = [dict(cookie) for cookie in exported_cookies()]
            for cookie in second:
                if cookie["name"] == "sessionid":
                    cookie["value"] = "654321%3Asecond-session"
                if cookie["name"] == "ds_user_id":
                    cookie["value"] = "654321"

            service.save_raw_cookies({"cookies": first, "label": "IG satu"})
            saved = service.save_raw_cookies({"cookies": second, "label": "IG dua"})

            self.assertEqual(len(saved["sessions"]), 2)
            self.assertEqual(
                next(item["label"] for item in saved["sessions"] if item["default"]),
                "IG dua",
            )
            self.assertTrue(service.mark_blocked("challenge required"))
            rolled = service.status()
            self.assertEqual(
                next(item["label"] for item in rolled["sessions"] if item["default"]),
                "IG satu",
            )
            self.assertEqual(
                next(item["status"] for item in rolled["sessions"] if item["label"] == "IG dua"),
                "cooldown",
            )

    def test_repeated_session_rejection_becomes_invalid_on_third_failure(self) -> None:
        service = CookieSessionService()
        with tempfile.TemporaryDirectory(prefix="omega-instagram-rejection-") as directory:
            service.session_path = lambda: Path(directory) / "ig_session.json"
            saved = service.save_raw_cookies({"cookies": exported_cookies(), "label": "IG satu"})
            session_id = saved["active_session_id"]

            service.mark_session_blocked(session_id, "Session Instagram ditolak.")
            self.assertEqual(service.status()["sessions"][0]["status"], "cooldown")
            service.mark_session_blocked(session_id, "Session Instagram ditolak.")
            self.assertEqual(service.status()["sessions"][0]["status"], "cooldown")
            service.mark_session_blocked(session_id, "Session Instagram ditolak.")

            final = service.status()["sessions"][0]
            self.assertEqual(final["status"], "invalid")
            self.assertEqual(final["failure_count"], 3)

    def test_comment_success_does_not_clear_search_cooldown(self) -> None:
        service = CookieSessionService()
        with tempfile.TemporaryDirectory(prefix="omega-instagram-search-health-") as directory:
            service.session_path = lambda: Path(directory) / "ig_session.json"
            saved = service.save_raw_cookies({"cookies": exported_cookies(), "label": "IG satu"})
            session_id = saved["active_session_id"]

            service.mark_search_session_blocked(session_id, "Session Instagram ditolak.")
            service.mark_session_verified(session_id, "Lane komentar Instagram berhasil.")

            status = service.status()
            entry = status["sessions"][0]
            self.assertEqual(entry["status"], "ready")
            self.assertEqual(entry["verification_status"], "verified")
            self.assertEqual(entry["search_status"], "cooldown")
            self.assertEqual(entry["search_failure_count"], 1)
            self.assertEqual(status["search_healthy_session_count"], 0)
            self.assertEqual(service.prepare_parallel_sessions()[0]["id"], session_id)
            self.assertEqual(service.prepare_search_sessions(), [])

    def test_all_parallel_slots_get_isolated_session_files(self) -> None:
        service = CookieSessionService()
        with tempfile.TemporaryDirectory(prefix="omega-instagram-lanes-") as directory:
            session_file = Path(directory) / "ig_session.json"
            service.session_path = lambda: session_file
            for index in range(5):
                user_id = str(700000 + index)
                cookies = [dict(cookie) for cookie in exported_cookies()]
                for cookie in cookies:
                    if cookie["name"] == "sessionid":
                        cookie["value"] = f"{user_id}%3Asession-{index}"
                    if cookie["name"] == "ds_user_id":
                        cookie["value"] = user_id
                service.save_raw_cookies({"cookies": cookies, "label": f"IG {index + 1}"})

            lanes = service.prepare_parallel_sessions()

            self.assertEqual(len(lanes), 5)
            self.assertEqual(service.available_session_count(), 5)
            self.assertEqual(len({lane["path"] for lane in lanes}), 5)
            self.assertTrue(all(Path(lane["path"]).is_file() for lane in lanes))
            self.assertTrue(all(item["active"] for item in service.status()["sessions"]))
            self.assertEqual(
                sum(1 for item in service.status()["sessions"] if item["default"]),
                1,
            )

    def test_parallel_pool_uses_least_recently_used_session(self) -> None:
        service = CookieSessionService()
        with tempfile.TemporaryDirectory(prefix="omega-instagram-lru-") as directory:
            service.session_path = lambda: Path(directory) / "ig_session.json"
            for index in range(3):
                user_id = str(710000 + index)
                cookies = [dict(cookie) for cookie in exported_cookies()]
                for cookie in cookies:
                    if cookie["name"] == "sessionid":
                        cookie["value"] = f"{user_id}%3Alru-{index}"
                    if cookie["name"] == "ds_user_id":
                        cookie["value"] = user_id
                service.save_raw_cookies({"cookies": cookies, "label": f"LRU {index + 1}"})

            first = service.prepare_parallel_sessions(limit=1)[0]
            service.mark_session_used(first["id"])
            second = service.prepare_parallel_sessions(limit=1)[0]

            self.assertNotEqual(first["id"], second["id"])
            status = service.status()
            used = next(item for item in status["sessions"] if item["id"] == first["id"])
            self.assertIsNotNone(used["last_used_at"])

    def test_live_verification_rejects_scraping_warning_redirect(self) -> None:
        service = CookieSessionService()
        with tempfile.TemporaryDirectory(prefix="omega-instagram-warning-") as directory:
            service.session_path = lambda: Path(directory) / "ig_session.json"
            service.save_raw_cookies({"cookies": exported_cookies(), "label": "IG warning"})
            warning = MagicMock(
                status_code=302,
                ok=False,
                text="",
                headers={"location": "/accounts/scraping_warning/"},
            )
            with patch(
                "app.application.instagram.session_cookies.requests.head",
                return_value=warning,
            ):
                status = service.verify_all_sessions()

            self.assertEqual(status["status"], "invalid")
            self.assertEqual(status["sessions"][0]["verification_status"], "failed")

    def test_cookie_pool_accepts_ten_and_rejects_an_eleventh_distinct_session(self) -> None:
        service = CookieSessionService()
        with tempfile.TemporaryDirectory(prefix="omega-instagram-capacity-") as directory:
            service.session_path = lambda: Path(directory) / "ig_session.json"
            saved_payload = None
            for index in range(10):
                user_id = str(800000 + index)
                cookies = [dict(cookie) for cookie in exported_cookies()]
                for cookie in cookies:
                    if cookie["name"] == "sessionid":
                        cookie["value"] = f"{user_id}%3Asession-{index}"
                    if cookie["name"] == "ds_user_id":
                        cookie["value"] = user_id
                saved_payload = {"cookies": cookies, "label": f"IG {index + 1}"}
                service.save_raw_cookies(saved_payload)

            # Refreshing a sessionid for the same ds_user_id keeps its slot.
            refreshed_payload = {
                "cookies": [dict(cookie) for cookie in saved_payload["cookies"]],
                "label": saved_payload["label"],
            }
            for cookie in refreshed_payload["cookies"]:
                if cookie["name"] == "sessionid":
                    cookie["value"] = "800009%3Arefreshed-session"
            refreshed = service.save_raw_cookies(refreshed_payload)
            self.assertEqual(len(refreshed["sessions"]), 10)

            eleventh = [dict(cookie) for cookie in exported_cookies()]
            for cookie in eleventh:
                if cookie["name"] == "sessionid":
                    cookie["value"] = "900000%3Aeleventh-session"
                if cookie["name"] == "ds_user_id":
                    cookie["value"] = "900000"
            with self.assertRaises(SessionCapacityError):
                service.save_raw_cookies({"cookies": eleventh, "label": "IG sebelas"})

    def test_upsert_verification_does_not_recheck_healthy_reserve_sessions(self) -> None:
        service = CookieSessionService()
        with tempfile.TemporaryDirectory(prefix="omega-instagram-incremental-") as directory:
            service.session_path = lambda: Path(directory) / "ig_session.json"
            accepted = MagicMock(status_code=200, ok=True, text="", headers={})
            first = service.save_raw_cookies({"cookies": exported_cookies(), "label": "IG satu"})
            first_id = first["active_session_id"]
            with patch(
                "app.application.instagram.session_cookies.requests.head",
                return_value=accepted,
            ) as verify:
                service.verify_session(first_id)
                self.assertEqual(verify.call_count, 1)

            second_cookies = [dict(cookie) for cookie in exported_cookies()]
            for cookie in second_cookies:
                if cookie["name"] == "sessionid":
                    cookie["value"] = "654321%3Asecond-session"
                if cookie["name"] == "ds_user_id":
                    cookie["value"] = "654321"
            second = service.save_raw_cookies({"cookies": second_cookies, "label": "IG dua"})
            with patch(
                "app.application.instagram.session_cookies.requests.head",
                return_value=accepted,
            ) as verify:
                status = service.verify_session(second["active_session_id"])

            self.assertEqual(verify.call_count, 1)
            self.assertEqual(status["healthy_session_count"], 2)
            self.assertEqual(
                [entry["verification_status"] for entry in status["sessions"]],
                ["verified", "verified"],
            )

    def test_live_verification_reports_degraded_when_one_session_is_rejected(self) -> None:
        service = CookieSessionService()
        with tempfile.TemporaryDirectory(prefix="omega-instagram-verification-") as directory:
            session_file = Path(directory) / "ig_session.json"
            service.session_path = lambda: session_file
            first = exported_cookies()
            second = [dict(cookie) for cookie in exported_cookies()]
            for cookie in second:
                if cookie["name"] == "sessionid":
                    cookie["value"] = "654321%3Arejected-session"
                if cookie["name"] == "ds_user_id":
                    cookie["value"] = "654321"
            service.save_raw_cookies({"cookies": first, "label": "IG aman"})
            service.save_raw_cookies({"cookies": second, "label": "IG ditolak"})

            accepted = MagicMock(status_code=200, ok=True, text="", headers={})
            rejected = MagicMock(
                status_code=403,
                ok=False,
                text='{"message":"login_required"}',
                headers={},
            )
            with patch(
                "app.application.instagram.session_cookies.requests.head",
                side_effect=[accepted, rejected],
            ), patch("app.application.instagram.session_cookies.time.sleep"):
                status = service.verify_all_sessions()

            self.assertEqual(status["status"], "degraded")
            self.assertEqual(status["healthy_session_count"], 1)
            self.assertEqual(status["total_session_count"], 2)
            self.assertEqual(
                [item["verification_status"] for item in status["sessions"]],
                ["verified", "failed"],
            )
            self.assertEqual(
                [item["status"] for item in status["sessions"]],
                ["ready", "cooldown"],
            )


if __name__ == "__main__":
    unittest.main()
