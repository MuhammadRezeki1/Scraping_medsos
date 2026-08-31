import json
import hashlib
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

    def pool_path(self) -> Path:
        return self.session_path().with_suffix(".pool.json")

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

    def _session_id(self, cookies: list[dict[str, Any]]) -> str:
        identity = next(
            (str(cookie.get("value") or "") for cookie in cookies if cookie.get("name") == "sessionid"),
            json.dumps(cookies, sort_keys=True, ensure_ascii=False),
        )
        return f"ig-{hashlib.sha256(identity.encode('utf-8')).hexdigest()[:12]}"

    def _legacy_entry(self) -> dict[str, Any] | None:
        path = self.session_path()
        if not path.exists():
            return None
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        cookies = data.get("cookies") if isinstance(data, dict) else None
        if not isinstance(cookies, list) or not cookies:
            return None
        return {
            "id": self._session_id(cookies),
            "label": str(
                data.get("label")
                or data.get("username")
                or data.get("user_id")
                or "Session lama"
            ),
            "saved_at": data.get("saved_at") or datetime.now().isoformat(),
            "user_id": data.get("user_id") or self.extract_user_id(cookies),
            "username": str(data.get("username") or "").strip().lstrip("@"),
            "cookies": cookies,
            "status": "ready",
            "failure_count": 0,
            "last_used_at": None,
            "cooldown_until": None,
        }

    def _load_pool(self) -> dict[str, Any]:
        path = self.pool_path()
        if path.exists():
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(data, dict) and isinstance(data.get("sessions"), list):
                    return data
            except (OSError, json.JSONDecodeError):
                pass
        legacy = self._legacy_entry()
        return {
            "version": 1,
            "active_session_id": legacy.get("id") if legacy else None,
            "sessions": [legacy] if legacy else [],
        }

    def _save_pool(self, pool: dict[str, Any]) -> None:
        path = self.pool_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(pool, ensure_ascii=False, indent=2), encoding="utf-8")

    def _entry_ready(self, entry: dict[str, Any]) -> bool:
        cookies = entry.get("cookies")
        if not isinstance(cookies, list):
            return False
        missing, _, expired = self.validate(cookies)
        return not missing and not expired and entry.get("status") != "invalid"

    def _activate(self, pool: dict[str, Any], session_id: str) -> bool:
        entry = next(
            (
                item
                for item in pool.get("sessions", [])
                if isinstance(item, dict) and item.get("id") == session_id and self._entry_ready(item)
            ),
            None,
        )
        if not entry:
            return False
        entry["last_used_at"] = datetime.now().isoformat()
        pool["active_session_id"] = session_id
        active_payload = {
            "saved_at": entry.get("saved_at"),
            "username": entry.get("username") or entry.get("label") or entry.get("user_id"),
            "session_id": session_id,
            "user_id": entry.get("user_id"),
            "cookie_count": len(entry.get("cookies") or []),
            "cookies": entry.get("cookies") or [],
        }
        path = self.session_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(active_payload, ensure_ascii=False, indent=2), encoding="utf-8")
        return True

    def _activate_next(self, pool: dict[str, Any], excluded_id: str | None = None) -> bool:
        candidates = [
            item
            for item in pool.get("sessions", [])
            if isinstance(item, dict)
            and item.get("id") != excluded_id
            and self._entry_ready(item)
        ]
        candidates.sort(key=lambda item: str(item.get("last_used_at") or ""))
        if not candidates:
            pool["active_session_id"] = None
            return False
        return self._activate(pool, str(candidates[0]["id"]))

    def save_raw_cookies(self, payload: Any) -> dict[str, Any]:
        cookies = self.parse_cookie_payload(payload)
        missing, user_id, expired = self.validate(cookies)
        if missing:
            raise ValueError(f"Cookie wajib tidak lengkap: {', '.join(missing)}")

        pool = self._load_pool()
        session_id = self._session_id(cookies)
        supplied_username = (
            str(payload.get("username") or "").strip().lstrip("@")
            if isinstance(payload, dict)
            else ""
        )
        label = (
            str(payload.get("label") or "").strip()
            if isinstance(payload, dict)
            else ""
        ) or supplied_username or user_id or f"Instagram {len(pool['sessions']) + 1}"
        session_payload = {
            "id": session_id,
            "label": label,
            "saved_at": datetime.now().isoformat(),
            "user_id": user_id,
            "username": supplied_username,
            "cookies": cookies,
            "status": "invalid" if expired else "ready",
            "failure_count": 0,
            "last_used_at": None,
            "cooldown_until": None,
        }
        sessions = [
            item
            for item in pool.get("sessions", [])
            if isinstance(item, dict) and item.get("id") != session_id
        ]
        sessions.append(session_payload)
        pool["sessions"] = sessions
        self._activate(pool, session_id)
        self._save_pool(pool)
        self.clear_health()
        return self.status(include_cookie_names=True)

    def mark_blocked(self, message: str) -> bool:
        pool = self._load_pool()
        active_id = pool.get("active_session_id")
        return self.mark_session_blocked(str(active_id) if active_id else None, message)

    def mark_session_blocked(self, session_id: str | None, message: str) -> bool:
        pool = self._load_pool()
        active_id = pool.get("active_session_id")
        for entry in pool.get("sessions", []):
            if isinstance(entry, dict) and entry.get("id") == session_id:
                entry["status"] = "invalid"
                entry["failure_count"] = int(entry.get("failure_count") or 0) + 1
                entry["last_error"] = message
                entry["invalidated_at"] = datetime.now().isoformat()
                break
        rotated = True
        if session_id == active_id:
            rotated = self._activate_next(pool, session_id)
        self._save_pool(pool)
        if rotated:
            self.clear_health()
            return True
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
        return False

    def prepare_parallel_sessions(self, limit: int | None = None) -> list[dict[str, str]]:
        pool = self._load_pool()
        active_id = pool.get("active_session_id")
        sessions = [
            entry
            for entry in pool.get("sessions", [])
            if isinstance(entry, dict) and self._entry_ready(entry)
        ]
        sessions.sort(
            key=lambda entry: (
                0 if entry.get("id") == active_id else 1,
                str(entry.get("last_used_at") or ""),
            )
        )
        prepared: list[dict[str, str]] = []
        used_at = datetime.now().isoformat()
        selected = sessions if limit is None else sessions[: max(1, int(limit))]
        for entry in selected:
            session_id = str(entry.get("id"))
            lane_dir = self.session_path().parent / "lanes" / session_id
            lane_dir.mkdir(parents=True, exist_ok=True)
            lane_file = lane_dir / "ig_session.json"
            lane_file.write_text(
                json.dumps(
                    {
                        "saved_at": entry.get("saved_at"),
                        "username": entry.get("username") or entry.get("label") or entry.get("user_id"),
                        "session_id": session_id,
                        "user_id": entry.get("user_id"),
                        "cookie_count": len(entry.get("cookies") or []),
                        "cookies": entry.get("cookies") or [],
                    },
                    ensure_ascii=False,
                    indent=2,
                ),
                encoding="utf-8",
            )
            entry["last_used_at"] = used_at
            prepared.append({"id": session_id, "path": str(lane_file)})
        self._save_pool(pool)
        return prepared

    def clear_health(self) -> None:
        path = self.health_path()
        if path.exists():
            path.unlink()

    def status(self, include_cookie_names: bool = False) -> dict[str, Any]:
        pool = self._load_pool()
        sessions = [item for item in pool.get("sessions", []) if isinstance(item, dict)]
        changed = False
        for entry in sessions:
            if entry.get("status") != "invalid" and not self._entry_ready(entry):
                entry["status"] = "invalid"
                changed = True
        active_id = pool.get("active_session_id")
        active = next((item for item in sessions if item.get("id") == active_id), None)
        if not active or not self._entry_ready(active):
            if self._activate_next(pool, str(active_id) if active_id else None):
                active_id = pool.get("active_session_id")
                active = next((item for item in sessions if item.get("id") == active_id), None)
                changed = True
            else:
                active = None
        if changed:
            self._save_pool(pool)
        if not active:
            return {
                "session_active": False,
                "session_file": str(self.session_path()),
                "cookie_count": 0,
                "missing_required": sorted(REQUIRED_COOKIES),
                "user_id": None,
                "expired": None,
                "active_session_id": None,
                "sessions": self._public_sessions(sessions, None),
            }
        cookies = active.get("cookies") or []
        missing, user_id, expired = self.validate(cookies)
        result = {
            "session_active": not missing and not expired,
            "session_file": str(self.session_path()),
            "saved_at": active.get("saved_at"),
            "user_id": user_id or active.get("user_id"),
            "cookie_count": len(cookies),
            "missing_required": missing,
            "expired": expired,
            "active_session_id": active_id,
            "sessions": self._public_sessions(sessions, str(active_id)),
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

    def _public_sessions(
        self,
        sessions: list[dict[str, Any]],
        active_id: str | None,
    ) -> list[dict[str, Any]]:
        return [
            {
                "id": str(entry.get("id")),
                "username": str(
                    entry.get("username")
                    or entry.get("label")
                    or entry.get("user_id")
                    or "Session"
                ),
                "label": str(
                    entry.get("label")
                    or entry.get("username")
                    or entry.get("user_id")
                    or "Session"
                ),
                "status": "ready" if self._entry_ready(entry) else "invalid",
                "active": self._entry_ready(entry),
                "default": entry.get("id") == active_id,
                "updated_at": entry.get("saved_at"),
                "last_used_at": entry.get("last_used_at"),
                "cooldown_until": entry.get("cooldown_until"),
                "failure_count": int(entry.get("failure_count") or 0),
            }
            for entry in sessions
        ]

    def clear(self, session_id: str | None = None) -> dict[str, Any]:
        pool = self._load_pool()
        sessions = [item for item in pool.get("sessions", []) if isinstance(item, dict)]
        if session_id:
            pool["sessions"] = [item for item in sessions if item.get("id") != session_id]
            deleted = len(pool["sessions"]) != len(sessions)
            if pool.get("active_session_id") == session_id:
                self._activate_next(pool, session_id)
        else:
            deleted = bool(sessions) or self.session_path().exists()
            pool = {"version": 1, "active_session_id": None, "sessions": []}
        path = self.session_path()
        if not pool.get("active_session_id") and path.exists():
            path.unlink()
        self._save_pool(pool)
        self.clear_health()
        return {
            "deleted": deleted,
            "session_id": session_id,
            "session_file": str(path),
            **self.status(include_cookie_names=True),
        }


cookie_session_service = CookieSessionService()
