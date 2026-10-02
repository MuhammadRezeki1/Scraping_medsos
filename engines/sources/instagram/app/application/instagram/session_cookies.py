import json
import hashlib
import os
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import RLock
from typing import Any

import requests

from app.core.config import get_settings

REQUIRED_COOKIES = {"sessionid", "ds_user_id", "csrftoken"}
VERIFY_URL = "https://www.instagram.com/accounts/edit/"
MAX_SESSION_SLOTS = 10
SESSION_REJECTION_THRESHOLD = 3
SESSION_REJECTION_COOLDOWN_MINUTES = 15


class SessionCapacityError(ValueError):
    pass


class CookieSessionService:
    def __init__(self) -> None:
        # Session search and comment jobs finish on different worker threads.
        # Keep every read-modify-write transaction atomic so a successful
        # comment cannot accidentally overwrite a concurrent search cooldown.
        self._pool_lock = RLock()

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
            "verification_status": "unchecked",
            "verified_at": None,
            "verification_message": "Session lama belum diverifikasi langsung.",
            "search_status": "ready",
            "search_failure_count": 0,
            "search_cooldown_until": None,
            "search_verification_message": "Pencarian belum diuji.",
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
        self._release_expired_cooldown(entry)
        cookies = entry.get("cookies")
        if not isinstance(cookies, list):
            return False
        missing, _, expired = self.validate(cookies)
        return not missing and not expired and entry.get("status") not in {"invalid", "cooldown"}

    def _entry_search_ready(self, entry: dict[str, Any]) -> bool:
        self._release_expired_search_cooldown(entry)
        return self._entry_ready(entry) and entry.get("search_status", "ready") not in {
            "invalid",
            "cooldown",
        }

    @staticmethod
    def _release_expired_cooldown(entry: dict[str, Any]) -> bool:
        if entry.get("status") != "cooldown":
            return False
        raw_until = str(entry.get("cooldown_until") or "").strip()
        if not raw_until:
            return False
        try:
            until = datetime.fromisoformat(raw_until.replace("Z", "+00:00"))
            if until.tzinfo is None:
                until = until.replace(tzinfo=timezone.utc)
        except ValueError:
            return False
        if datetime.now(timezone.utc) < until:
            return False
        entry["status"] = "ready"
        entry["verification_status"] = "unchecked"
        entry["verification_message"] = "Cooldown selesai; siap diverifikasi saat digunakan."
        entry["cooldown_until"] = None
        return True

    @staticmethod
    def _release_expired_search_cooldown(entry: dict[str, Any]) -> bool:
        if entry.get("search_status") != "cooldown":
            return False
        raw_until = str(entry.get("search_cooldown_until") or "").strip()
        if not raw_until:
            return False
        try:
            until = datetime.fromisoformat(raw_until.replace("Z", "+00:00"))
            if until.tzinfo is None:
                until = until.replace(tzinfo=timezone.utc)
        except ValueError:
            return False
        if datetime.now(timezone.utc) < until:
            return False
        entry["search_status"] = "ready"
        entry["search_cooldown_until"] = None
        entry["search_verification_message"] = (
            "Cooldown pencarian selesai; siap diuji saat pencarian berikutnya."
        )
        return True

    @staticmethod
    def _definitive_session_failure(message: str) -> bool:
        normalized = message.lower()
        return any(
            marker in normalized
            for marker in (
                "session expired",
                "cookie session sudah kedaluwarsa",
                "cookie wajib tidak lengkap",
                "redirect login",
                "redirect ke login",
            )
        )

    def _apply_session_rejection(self, entry: dict[str, Any], message: str) -> None:
        failure_count = int(entry.get("failure_count") or 0) + 1
        entry["failure_count"] = failure_count
        entry["last_error"] = message
        entry["verification_status"] = "failed"
        entry["verification_message"] = message
        if self._definitive_session_failure(message) or failure_count >= SESSION_REJECTION_THRESHOLD:
            entry["status"] = "invalid"
            entry["invalidated_at"] = datetime.now(timezone.utc).isoformat()
            entry["cooldown_until"] = None
            return
        cooldown_minutes = SESSION_REJECTION_COOLDOWN_MINUTES * (2 ** (failure_count - 1))
        entry["status"] = "cooldown"
        entry["cooldown_until"] = (
            datetime.now(timezone.utc) + timedelta(minutes=cooldown_minutes)
        ).isoformat()
        entry.pop("invalidated_at", None)

    def _apply_search_rejection(self, entry: dict[str, Any], message: str) -> None:
        failure_count = int(entry.get("search_failure_count") or 0) + 1
        entry["search_failure_count"] = failure_count
        entry["search_last_error"] = message
        entry["search_verification_message"] = message
        if self._definitive_session_failure(message) or failure_count >= SESSION_REJECTION_THRESHOLD:
            entry["search_status"] = "invalid"
            entry["search_invalidated_at"] = datetime.now(timezone.utc).isoformat()
            entry["search_cooldown_until"] = None
            return
        cooldown_minutes = SESSION_REJECTION_COOLDOWN_MINUTES * (2 ** (failure_count - 1))
        entry["search_status"] = "cooldown"
        entry["search_cooldown_until"] = (
            datetime.now(timezone.utc) + timedelta(minutes=cooldown_minutes)
        ).isoformat()
        entry.pop("search_invalidated_at", None)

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
        existing_entry = next(
            (
                item
                for item in pool.get("sessions", [])
                if isinstance(item, dict)
                and (
                    item.get("id") == session_id
                    or (user_id and str(item.get("user_id") or "") == user_id)
                )
            ),
            None,
        )
        if existing_entry is not None:
            # ds_user_id is stable when Instagram rotates the sessionid cookie.
            # Keep the existing slot id so refreshing cookies does not consume a
            # new slot or break UI labels and LRU history.
            session_id = str(existing_entry.get("id") or session_id)
        if existing_entry is None and len(pool.get("sessions", [])) >= MAX_SESSION_SLOTS:
            raise SessionCapacityError(
                f"Maksimal {MAX_SESSION_SLOTS} session Instagram. "
                "Hapus satu slot sebelum menambahkan session baru."
            )
        supplied_username = (
            str(payload.get("username") or "").strip().lstrip("@")
            if isinstance(payload, dict)
            else ""
        )
        label = (
            str(payload.get("label") or "").strip()
            if isinstance(payload, dict)
            else ""
        ) or supplied_username or str(
            existing_entry.get("label") if existing_entry else ""
        ) or user_id or f"Instagram {len(pool['sessions']) + 1}"
        session_payload = {
            "id": session_id,
            "label": label,
            "saved_at": datetime.now().isoformat(),
            "user_id": user_id,
            "username": supplied_username or str(
                existing_entry.get("username") if existing_entry else ""
            ),
            "cookies": cookies,
            "status": "invalid" if expired else "ready",
            "failure_count": 0,
            "last_used_at": existing_entry.get("last_used_at") if existing_entry else None,
            "cooldown_until": None,
            "verification_status": "unchecked",
            "verified_at": None,
            "verification_message": "Menunggu verifikasi langsung.",
            "search_status": "ready",
            "search_failure_count": 0,
            "search_cooldown_until": None,
            "search_verification_message": "Pencarian belum diuji.",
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
        with self._pool_lock:
            pool = self._load_pool()
            active_id = pool.get("active_session_id")
            for entry in pool.get("sessions", []):
                if isinstance(entry, dict) and entry.get("id") == session_id:
                    self._apply_session_rejection(entry, message)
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

    def mark_search_session_blocked(self, session_id: str | None, message: str) -> bool:
        if not session_id:
            return False
        with self._pool_lock:
            pool = self._load_pool()
            found = False
            for entry in pool.get("sessions", []):
                if isinstance(entry, dict) and entry.get("id") == session_id:
                    self._apply_search_rejection(entry, message)
                    found = True
                    break
            if found:
                self._save_pool(pool)
            return found

    def mark_session_verified(self, session_id: str | None, message: str = "Autentikasi berhasil.") -> bool:
        if not session_id:
            return False
        with self._pool_lock:
            pool = self._load_pool()
            verified_at = datetime.now(timezone.utc).isoformat()
            found = False
            for entry in pool.get("sessions", []):
                if isinstance(entry, dict) and entry.get("id") == session_id:
                    entry["status"] = "ready"
                    entry["verification_status"] = "verified"
                    entry["verified_at"] = verified_at
                    entry["verification_message"] = message
                    entry["cooldown_until"] = None
                    entry["failure_count"] = 0
                    entry.pop("last_error", None)
                    entry.pop("invalidated_at", None)
                    found = True
                    break
            if found:
                self._save_pool(pool)
            return found

    def mark_search_session_verified(
        self,
        session_id: str | None,
        message: str = "Pencarian Instagram berhasil.",
    ) -> bool:
        if not session_id:
            return False
        with self._pool_lock:
            pool = self._load_pool()
            found = False
            for entry in pool.get("sessions", []):
                if isinstance(entry, dict) and entry.get("id") == session_id:
                    entry["search_status"] = "ready"
                    entry["search_failure_count"] = 0
                    entry["search_cooldown_until"] = None
                    entry["search_verification_message"] = message
                    entry.pop("search_last_error", None)
                    entry.pop("search_invalidated_at", None)
                    found = True
                    break
            if found:
                self._save_pool(pool)
            return found

    def mark_active_verified(self, message: str = "Autentikasi berhasil.") -> bool:
        pool = self._load_pool()
        active_id = pool.get("active_session_id")
        return self.mark_session_verified(str(active_id) if active_id else None, message)

    def verify_all_sessions(self) -> dict[str, Any]:
        pool = self._load_pool()
        sessions = [entry for entry in pool.get("sessions", []) if isinstance(entry, dict)]
        for index, entry in enumerate(sessions):
            self._log_session_event(
                "instagram_session_verification_started",
                sessionId=str(entry.get("id") or ""),
                accountIndex=index + 1,
                totalAccounts=len(sessions),
                priorStatus=entry.get("status"),
                priorVerificationStatus=entry.get("verification_status"),
            )
            self._verify_entry(entry)
            self._log_session_event(
                "instagram_session_verification_completed",
                sessionId=str(entry.get("id") or ""),
                accountIndex=index + 1,
                totalAccounts=len(sessions),
                status=entry.get("status"),
                verificationStatus=entry.get("verification_status"),
                diagnostic=str(entry.get("verification_message") or "")[:500] or None,
            )
            if index + 1 < len(sessions):
                try:
                    stagger = float(os.getenv("INSTAGRAM_SESSION_VERIFY_STAGGER_SECONDS", "5"))
                except (TypeError, ValueError):
                    stagger = 5.0
                time.sleep(max(0.0, min(stagger, 30.0)))

        return self._finish_verification(pool, sessions, trigger="manual_full_pool")

    def verify_session(self, session_id: str) -> dict[str, Any]:
        """Verify only the newly added or explicitly updated session."""
        pool = self._load_pool()
        sessions = [entry for entry in pool.get("sessions", []) if isinstance(entry, dict)]
        entry = next((item for item in sessions if item.get("id") == session_id), None)
        if entry is None:
            raise ValueError("Session Instagram yang akan diverifikasi tidak ditemukan.")
        self._log_session_event(
            "instagram_session_verification_started",
            sessionId=session_id,
            totalAccounts=len(sessions),
            verificationTrigger="session_upsert",
            priorStatus=entry.get("status"),
            priorVerificationStatus=entry.get("verification_status"),
        )
        self._verify_entry(entry)
        self._log_session_event(
            "instagram_session_verification_completed",
            sessionId=session_id,
            totalAccounts=len(sessions),
            verificationTrigger="session_upsert",
            status=entry.get("status"),
            verificationStatus=entry.get("verification_status"),
            diagnostic=str(entry.get("verification_message") or "")[:500] or None,
        )
        return self._finish_verification(pool, sessions, trigger="session_upsert")

    def _finish_verification(
        self,
        pool: dict[str, Any],
        sessions: list[dict[str, Any]],
        *,
        trigger: str,
    ) -> dict[str, Any]:

        verified = [
            entry for entry in sessions if entry.get("verification_status") == "verified"
        ]
        active_id = pool.get("active_session_id")
        active = next((entry for entry in verified if entry.get("id") == active_id), None)
        if not active:
            if verified:
                self._activate(pool, str(verified[0].get("id")))
            else:
                pool["active_session_id"] = None
                path = self.session_path()
                if path.exists():
                    path.unlink()
        self._save_pool(pool)
        result = self.status(include_cookie_names=True)
        result["healthy_session_count"] = len(verified)
        result["total_session_count"] = len(sessions)
        result["status"] = (
            "ready"
            if sessions and len(verified) == len(sessions)
            else "degraded"
            if verified
            else "invalid"
            if any(entry.get("verification_status") == "failed" for entry in sessions)
            else "configured"
        )
        result["session_active"] = bool(verified)
        self._log_session_event(
            "instagram_session_pool_verification_completed",
            totalAccounts=len(sessions),
            healthyAccounts=len(verified),
            failedAccounts=sum(
                1 for entry in sessions if entry.get("verification_status") == "failed"
            ),
            status=result["status"],
            verificationTrigger=trigger,
        )
        return result

    @staticmethod
    def _log_session_event(event: str, **fields: Any) -> None:
        print(
            json.dumps(
                {
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "event": event,
                    **fields,
                },
                ensure_ascii=False,
                default=str,
            ),
            flush=True,
        )

    def _verify_entry(self, entry: dict[str, Any]) -> None:
        cookies = entry.get("cookies")
        now = datetime.now(timezone.utc)
        if not isinstance(cookies, list):
            self._set_verification(entry, "failed", "Cookie session tidak tersedia.", "invalid")
            return
        missing, _, expired = self.validate(cookies)
        if missing or expired:
            message = (
                f"Cookie wajib tidak lengkap: {', '.join(missing)}"
                if missing
                else "Cookie session sudah kedaluwarsa."
            )
            self._set_verification(entry, "failed", message, "invalid")
            return
        cookie_values = {
            str(cookie.get("name")): str(cookie.get("value") or "")
            for cookie in cookies
            if isinstance(cookie, dict) and cookie.get("name")
        }
        try:
            # The private ``accounts/current_user`` JSON endpoint rejects otherwise
            # valid web sessions when its expected mobile User-Agent changes.  A
            # HEAD request to the login-protected account page is both lighter and
            # mirrors the browser session contract: authenticated cookies return
            # 200, while anonymous/expired cookies redirect to /accounts/login/.
            response = requests.head(
                VERIFY_URL,
                headers={
                    "User-Agent": (
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36"
                    ),
                    "Accept": "text/html,application/xhtml+xml",
                    "Accept-Language": "en-US,en;q=0.9",
                },
                cookies=cookie_values,
                timeout=15,
                allow_redirects=False,
            )
        except requests.RequestException as exc:
            self._set_verification(
                entry,
                "unchecked",
                f"Verifikasi langsung tidak tersedia ({type(exc).__name__}).",
                "ready",
            )
            return

        body = response.text[:4000].lower()
        location = str(response.headers.get("location") or "").lower()
        if response.status_code == 429:
            entry["cooldown_until"] = (now + timedelta(minutes=15)).isoformat()
            self._set_verification(entry, "failed", "Instagram rate limit (HTTP 429).", "cooldown")
            return
        if response.status_code in {401, 403} or any(
            marker in f"{location} {body}"
            for marker in (
                "/accounts/login",
                "/challenge",
                "/checkpoint",
                "/accounts/scraping_warning",
                "/accounts/update_risky_contactpoint",
                "challenge_required",
                "checkpoint_required",
                "login_required",
                "scraping_warning",
                "risky_contactpoint",
            )
        ):
            self._apply_session_rejection(entry, "Session Instagram ditolak.")
            return
        if response.ok and not location:
            self._set_verification(entry, "verified", "Autentikasi Instagram berhasil.", "ready")
            entry["verified_at"] = now.isoformat()
            entry["cooldown_until"] = None
            entry.pop("last_error", None)
            return
        self._set_verification(
            entry,
            "unchecked",
            f"Respons verifikasi Instagram tidak dapat dipastikan (HTTP {response.status_code}).",
            "ready",
        )

    @staticmethod
    def _set_verification(
        entry: dict[str, Any], verification: str, message: str, status: str
    ) -> None:
        entry["verification_status"] = verification
        entry["verification_message"] = message
        entry["status"] = status
        if verification != "verified":
            entry["verified_at"] = None

    def available_session_count(self) -> int:
        """Count usable comment lanes without rewriting cookie/profile files."""
        pool = self._load_pool()
        return sum(
            1
            for entry in pool.get("sessions", [])
            if isinstance(entry, dict) and self._entry_ready(entry)
        )

    def prepare_parallel_sessions(self, limit: int | None = None) -> list[dict[str, str]]:
        return self._prepare_sessions(limit, search_only=False)

    def prepare_search_sessions(self, limit: int | None = None) -> list[dict[str, str]]:
        return self._prepare_sessions(limit, search_only=True)

    def _prepare_sessions(
        self,
        limit: int | None,
        *,
        search_only: bool,
    ) -> list[dict[str, str]]:
        with self._pool_lock:
            pool = self._load_pool()
            predicate = self._entry_search_ready if search_only else self._entry_ready
            sessions = [
                entry
                for entry in pool.get("sessions", [])
                if isinstance(entry, dict) and predicate(entry)
            ]
            sessions.sort(
                key=lambda entry: (
                    str(entry.get("last_used_at") or ""),
                    str(entry.get("saved_at") or ""),
                    str(entry.get("id") or ""),
                )
            )
            prepared: list[dict[str, str]] = []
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
                            "username": entry.get("username")
                            or entry.get("label")
                            or entry.get("user_id"),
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
                prepared.append({"id": session_id, "path": str(lane_file)})
            self._save_pool(pool)
            return prepared

    def mark_session_used(self, session_id: str | None) -> bool:
        """Update LRU metadata only after the engine actually leases a lane."""
        if not session_id:
            return False
        with self._pool_lock:
            pool = self._load_pool()
            for entry in pool.get("sessions", []):
                if isinstance(entry, dict) and str(entry.get("id")) == str(session_id):
                    entry["last_used_at"] = datetime.now(timezone.utc).isoformat()
                    self._save_pool(pool)
                    return True
        return False

    def clear_health(self) -> None:
        path = self.health_path()
        if path.exists():
            path.unlink()

    def status(self, include_cookie_names: bool = False) -> dict[str, Any]:
        with self._pool_lock:
            pool = self._load_pool()
            sessions = [item for item in pool.get("sessions", []) if isinstance(item, dict)]
            changed = False
            for entry in sessions:
                if self._release_expired_cooldown(entry):
                    changed = True
                if self._release_expired_search_cooldown(entry):
                    changed = True
                if entry.get("status") not in {"invalid", "cooldown"} and not self._entry_ready(entry):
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
                "search_healthy_session_count": sum(
                    1 for entry in sessions if self._entry_search_ready(entry)
                ),
                "slot_limit": MAX_SESSION_SLOTS,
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
            "search_healthy_session_count": sum(
                1 for entry in sessions if self._entry_search_ready(entry)
            ),
            "slot_limit": MAX_SESSION_SLOTS,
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
                "status": (
                    "cooldown"
                    if entry.get("status") == "cooldown"
                    else "ready"
                    if self._entry_ready(entry)
                    else "invalid"
                ),
                "active": self._entry_ready(entry),
                "default": entry.get("id") == active_id,
                "updated_at": entry.get("saved_at"),
                "last_used_at": entry.get("last_used_at"),
                "cooldown_until": entry.get("cooldown_until"),
                "failure_count": int(entry.get("failure_count") or 0),
                "verification_status": entry.get("verification_status") or "unchecked",
                "verified_at": entry.get("verified_at"),
                "verification_message": entry.get("verification_message")
                or "Session belum diverifikasi langsung.",
                "search_status": entry.get("search_status") or "ready",
                "search_failure_count": int(entry.get("search_failure_count") or 0),
                "search_cooldown_until": entry.get("search_cooldown_until"),
                "search_verification_message": entry.get("search_verification_message")
                or "Pencarian belum diuji.",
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
