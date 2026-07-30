import json
import time
from datetime import datetime
from pathlib import Path
from typing import Any

from app.core.config import get_settings

REQUIRED_COOKIES = {"sessionid", "ds_user_id", "csrftoken"}


class CookieSessionService:
    def session_path(self) -> Path:
        return Path(get_settings().instagram_session_file).resolve()

    def health_path(self) -> Path:
        return self.session_path().with_suffix(".health.json")

    def parse_cookie_payload(self, payload: Any) -> list[dict[str, Any]]:
        data = payload.get("cookies") if isinstance(payload, dict) and "cookies" in payload else payload
        if not isinstance(data, list):
            raise ValueError("Body harus berupa array cookie JSON atau object dengan key 'cookies'.")

        cookies: list[dict[str, Any]] = []
        for item in data:
            if isinstance(item, dict) and item.get("name") and item.get("value") is not None:
                cookies.append(dict(item))

        if not cookies:
            raise ValueError("Tidak ada cookie valid. Minimal setiap cookie punya field name dan value.")
        return cookies

    def validate(self, cookies: list[dict[str, Any]]) -> tuple[list[str], str | None, bool]:
        names = {str(cookie.get("name")): cookie.get("value") for cookie in cookies}
        missing = sorted(name for name in REQUIRED_COOKIES if not names.get(name))
        user_id = self.extract_user_id(cookies)
        expired = self.is_session_expired(cookies)
        return missing, user_id, expired

    def extract_user_id(self, cookies: list[dict[str, Any]]) -> str | None:
        for cookie in cookies:
            if cookie.get("name") == "ds_user_id":
                return str(cookie.get("value") or "")
        for cookie in cookies:
            if cookie.get("name") == "sessionid":
                value = str(cookie.get("value") or "")
                if "%3A" in value:
                    return value.split("%3A", 1)[0]
                if ":" in value:
                    return value.split(":", 1)[0]
        return None

    def is_session_expired(self, cookies: list[dict[str, Any]]) -> bool:
        for cookie in cookies:
            if cookie.get("name") != "sessionid":
                continue
            expires_at = cookie.get("expirationDate")
            if expires_at is None:
                return False
            try:
                return time.time() > float(expires_at)
            except (TypeError, ValueError):
                return False
        return False

    def save_raw_cookies(self, payload: Any) -> dict[str, Any]:
        cookies = self.parse_cookie_payload(payload)
        missing, user_id, expired = self.validate(cookies)
        if missing:
            raise ValueError(f"Cookie wajib tidak lengkap: {', '.join(missing)}")

        path = self.session_path()
        path.parent.mkdir(parents=True, exist_ok=True)

        session_payload = {
            "saved_at": datetime.now().isoformat(),
            "user_id": user_id,
            "cookie_count": len(cookies),
            "cookies": cookies,
        }
        path.write_text(json.dumps(session_payload, ensure_ascii=False, indent=2), encoding="utf-8")
        self.clear_health()
        return self.status(include_cookie_names=True)

    def mark_blocked(self, message: str) -> None:
        path = self.health_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(
            json.dumps(
                {
                    "blocked": True,
                    "message": message,
                    "detected_at": datetime.now().isoformat(),
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )

    def clear_health(self) -> None:
        path = self.health_path()
        if path.exists():
            path.unlink()

    def status(self, include_cookie_names: bool = False) -> dict[str, Any]:
        path = self.session_path()
        exists = path.exists()
        if not exists:
            return {
                "session_active": False,
                "session_file": str(path),
                "cookie_count": 0,
                "missing_required": sorted(REQUIRED_COOKIES),
                "user_id": None,
                "expired": None,
            }

        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return {
                "session_active": False,
                "session_file": str(path),
                "cookie_count": 0,
                "missing_required": sorted(REQUIRED_COOKIES),
                "user_id": None,
                "expired": None,
                "error": "Session file tidak valid JSON.",
            }

        cookies = data.get("cookies", [])
        if not isinstance(cookies, list):
            cookies = []
        missing, user_id, expired = self.validate(cookies)
        result = {
            "session_active": not missing and not expired,
            "session_file": str(path),
            "saved_at": data.get("saved_at"),
            "user_id": user_id or data.get("user_id"),
            "cookie_count": len(cookies),
            "missing_required": missing,
            "expired": expired,
        }
        health_path = self.health_path()
        if health_path.exists():
            try:
                health = json.loads(health_path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                health = {}
            if health.get("blocked") is True:
                result["session_active"] = False
                result["blocked"] = True
                result["error"] = health.get("message") or "Session Instagram diblokir."
                result["blocked_at"] = health.get("detected_at")
        if include_cookie_names:
            result["cookie_names"] = [cookie.get("name") for cookie in cookies if isinstance(cookie, dict)]
        return result

    def clear(self) -> dict[str, Any]:
        path = self.session_path()
        deleted = False
        if path.exists():
            path.unlink()
            deleted = True
        self.clear_health()
        return {"deleted": deleted, "session_file": str(path)}


cookie_session_service = CookieSessionService()
