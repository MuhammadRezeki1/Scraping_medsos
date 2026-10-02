import hmac
import hashlib
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, Header, HTTPException, status

from app.core.config import settings

router = APIRouter(tags=["session"])

REQUIRED_COOKIES = {"auth_token", "ct0"}
SESSION_ACCOUNT = "sios-cookie-session"
MAX_SESSION_SLOTS = 10
VERIFICATION_RETRY_SECONDS = 60
TWITTER_VERIFY_URLS = (
    "https://x.com/i/api/1.1/account/personalization/twitter_interests.json",
    "https://twitter.com/i/api/1.1/account/personalization/twitter_interests.json",
)


def _session_path() -> Path:
    configured = os.getenv("TWITTER_SESSION_FILE", "data/twitter_session.json")
    return Path(configured)


def _pool_path() -> Path:
    return _session_path().with_suffix(".pool.json")


def _session_id(cookies: list[dict[str, Any]]) -> str:
    identity = next(
        (str(cookie.get("value") or "") for cookie in cookies if cookie.get("name") == "auth_token"),
        json.dumps(cookies, sort_keys=True, ensure_ascii=False),
    )
    return f"tw-{hashlib.sha256(identity.encode('utf-8')).hexdigest()[:12]}"


def _account_session_id(account_name: str) -> str:
    digest = hashlib.sha256(account_name.encode("utf-8")).hexdigest()[:12]
    return f"tw-account-{digest}"


def _read_pool() -> dict[str, Any]:
    path = _pool_path()
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("sessions"), list):
                return data
        except (OSError, json.JSONDecodeError):
            pass
    cookies = _read()
    if not cookies:
        return {"version": 1, "sessions": []}
    return {
        "version": 1,
        "sessions": [
            {
                "id": _session_id(cookies),
                "label": "Session lama",
                "username": "",
                "account": SESSION_ACCOUNT,
                "saved_at": None,
                "cookies": cookies,
                "failure_count": 0,
            }
        ],
    }


def _write_pool(pool: dict[str, Any]) -> None:
    path = _pool_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(pool, ensure_ascii=False, indent=2), encoding="utf-8")


def _authorize(x_api_key: str | None) -> None:
    if not x_api_key or not hmac.compare_digest(x_api_key, settings.PUBLIC_API_KEY):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "INVALID_API_KEY", "message": "Invalid X-API-Key"},
        )


def _normalize(payload: Any) -> list[dict[str, Any]]:
    cookies = payload if isinstance(payload, list) else (
        payload.get("cookies") if isinstance(payload, dict) else None
    )
    if not isinstance(cookies, list) or not cookies:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Payload must be a Cookie-Editor JSON array or {cookies: [...]}",
        )
    clean: list[dict[str, Any]] = []
    for cookie in cookies:
        if not isinstance(cookie, dict):
            continue
        name = str(cookie.get("name", "")).strip()
        value = str(cookie.get("value", ""))
        if name and value:
            clean.append(cookie)
    if not clean:
        raise HTTPException(status_code=400, detail="No valid cookies supplied")
    return clean


def _account_value(account: Any, key: str, default: Any = None) -> Any:
    if isinstance(account, dict):
        return account.get(key, default)
    return getattr(account, key, default)


async def account_pool_summary() -> dict[str, Any]:
    from twscrape import API

    api = API(settings.TWITTER_DB_PATH)
    accounts = await api.pool.accounts_info()
    active = sum(1 for account in accounts if bool(_account_value(account, "active", False)))
    search_cooldown_until = None
    try:
        stats = await api.pool.stats()
        locked = max(0, int(stats.get("locked_SearchTimeline", 0)))
        if active > 0 and locked >= active:
            search_cooldown_until = (
                str(await api.pool.next_available_at("SearchTimeline") or "") or None
            )
    except Exception:
        # Older compatible twscrape pools do not expose queue lock details.
        pass
    return {
        "total": len(accounts),
        "active": active,
        "logged_in": sum(
            1 for account in accounts if bool(_account_value(account, "logged_in", False))
        ),
        "accounts": accounts,
        "search_cooldown_until": search_cooldown_until,
    }


async def _verify_twitter_account(account_name: str) -> dict[str, Any]:
    """Verify one account with a small authenticated account request."""
    from twscrape import API

    checked_at = datetime.now(timezone.utc).isoformat()
    api = API(settings.TWITTER_DB_PATH)
    account = await api.pool.get_account(account_name)
    if account is None or not bool(account.active):
        return {
            "verification_status": "failed",
            "verified_at": checked_at,
            "verification_message": "Akun Twitter tidak aktif di account pool.",
            "status": "invalid",
        }
    client = account.make_client()
    try:
        response = None
        for url in TWITTER_VERIFY_URLS:
            response = await client.get(url)
            if response.status_code < 500:
                break
        if response is None:  # defensive; TWITTER_VERIFY_URLS is intentionally non-empty
            raise RuntimeError("Twitter verification endpoint is not configured")
        try:
            payload = response.json()
        except Exception:
            payload = {}
        errors = payload.get("errors") if isinstance(payload, dict) else []
        error_codes = {
            int(item.get("code"))
            for item in errors or []
            if isinstance(item, dict) and isinstance(item.get("code"), int)
        }
        if response.status_code == 429:
            return {
                "verification_status": "failed",
                "verified_at": checked_at,
                "verification_message": "Twitter membatasi permintaan verifikasi; session cooldown.",
                "status": "cooldown",
                "cooldown_until": (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat(),
            }
        if response.status_code in {401, 403} or error_codes.intersection({32, 326}):
            await api.pool.mark_inactive(account_name, "Live session verification rejected")
            return {
                "verification_status": "failed",
                "verified_at": checked_at,
                "verification_message": "Twitter menolak autentikasi session.",
                "status": "invalid",
            }
        if response.status_code == 200 and isinstance(payload, dict) and (
            "interested_in" in payload or "known_for" in payload
        ):
            return {
                "verification_status": "verified",
                "verified_at": checked_at,
                "verification_message": "Session lolos permintaan autentikasi ringan Twitter.",
                "status": "ready",
            }
        return {
            "verification_status": "unchecked",
            "verified_at": checked_at,
            "verification_message": (
                f"Respons verifikasi Twitter belum dapat dipastikan (HTTP {response.status_code})."
            ),
            "status": "ready",
        }
    except Exception as exc:
        return {
            "verification_status": "unchecked",
            "verified_at": checked_at,
            "verification_message": (
                f"Verifikasi Twitter tidak tersedia ({type(exc).__name__}); session belum dinyatakan aman."
            ),
            "status": "ready",
        }
    finally:
        await client.aclose()


def _verification_retry_due(entry: dict[str, Any]) -> bool:
    verification_status = str(entry.get("verification_status") or "unchecked")
    if verification_status == "unchecked":
        raw_checked_at = str(entry.get("verified_at") or "").strip()
        if not raw_checked_at:
            return True
        try:
            checked_at = datetime.fromisoformat(raw_checked_at.replace("Z", "+00:00"))
            if checked_at.tzinfo is None:
                checked_at = checked_at.replace(tzinfo=timezone.utc)
            return datetime.now(timezone.utc) >= checked_at.astimezone(timezone.utc) + timedelta(
                seconds=VERIFICATION_RETRY_SECONDS
            )
        except ValueError:
            return True
    if str(entry.get("status") or "") != "cooldown":
        return False
    raw_until = str(entry.get("cooldown_until") or "").strip()
    if not raw_until:
        return False
    try:
        cooldown_until = datetime.fromisoformat(raw_until.replace("Z", "+00:00"))
        if cooldown_until.tzinfo is None:
            cooldown_until = cooldown_until.replace(tzinfo=timezone.utc)
        return datetime.now(timezone.utc) >= cooldown_until.astimezone(timezone.utc)
    except ValueError:
        return False


async def verify_next_due_twitter_session() -> bool:
    """Verify at most one due session so pool maintenance never bursts."""
    pool = _read_pool()
    candidates = [
        entry
        for entry in pool.get("sessions", [])
        if isinstance(entry, dict)
        and _verification_retry_due(entry)
        and str(entry.get("account") or "")
    ]
    candidates.sort(key=lambda entry: str(entry.get("verified_at") or ""))
    if not candidates:
        return False
    entry = candidates[0]
    session_id = str(entry.get("id") or "")
    await _verify_twitter_session(pool, session_id)
    _write_pool(pool)
    return True


async def _verify_all_twitter_sessions(pool: dict[str, Any]) -> None:
    for entry in pool.get("sessions", []):
        if not isinstance(entry, dict):
            continue
        account_name = str(entry.get("account") or "")
        if not account_name:
            entry.update(
                {
                    "verification_status": "failed",
                    "verified_at": datetime.now(timezone.utc).isoformat(),
                    "verification_message": "Account pool Twitter untuk session ini tidak ditemukan.",
                    "status": "invalid",
                }
            )
            continue
        result = await _verify_twitter_account(account_name)
        entry.update(result)
        if result.get("status") != "cooldown":
            entry.pop("cooldown_until", None)


async def _verify_twitter_session(pool: dict[str, Any], session_id: str) -> None:
    """Verify one upserted account while preserving known-good reserve sessions."""
    entries = [entry for entry in pool.get("sessions", []) if isinstance(entry, dict)]
    entry = next((item for item in entries if item.get("id") == session_id), None)
    if entry is None:
        raise HTTPException(status_code=404, detail="Session Twitter tidak ditemukan")
    account_name = str(entry.get("account") or "")
    print(
        json.dumps(
            {
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "event": "twitter_session_verification_started",
                "sessionId": session_id,
                "totalAccounts": len(entries),
                "verificationTrigger": "session_upsert",
            },
            ensure_ascii=False,
        ),
        flush=True,
    )
    result = await _verify_twitter_account(account_name)
    entry.update(result)
    if result.get("status") != "cooldown":
        entry.pop("cooldown_until", None)
    print(
        json.dumps(
            {
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "event": "twitter_session_verification_completed",
                "sessionId": session_id,
                "totalAccounts": len(entries),
                "verificationTrigger": "session_upsert",
                "status": entry.get("status"),
                "verificationStatus": entry.get("verification_status"),
                "diagnostic": str(entry.get("verification_message") or "")[:500] or None,
            },
            ensure_ascii=False,
        ),
        flush=True,
    )


async def _status(cookies: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    cookies = cookies or []
    names = sorted({str(item.get("name", "")) for item in cookies if item.get("name")})
    missing = sorted(REQUIRED_COOKIES.difference(names))
    cookie_valid = bool(cookies) and not missing
    session_pool = _read_pool()
    pool_active = 0
    pool_logged_in = 0
    pool_total = 0
    pool_error: str | None = None
    search_cooldown_until: str | None = None
    account_rows: list[Any] = []
    try:
        pool = await account_pool_summary()
        pool_total = int(pool["total"])
        pool_active = int(pool["active"])
        pool_logged_in = int(pool["logged_in"])
        account_rows = list(pool.get("accounts") or [])
        search_cooldown_until = pool.get("search_cooldown_until")
        # A session file may survive an image restart while an older deployment put
        # the twscrape database outside the persistent volume. Repair it on read.
        if cookie_valid and pool_active == 0:
            await _sync_twscrape(cookies)
            pool = await account_pool_summary()
            pool_total = int(pool["total"])
            pool_active = int(pool["active"])
            pool_logged_in = int(pool["logged_in"])
            account_rows = list(pool.get("accounts") or [])
            search_cooldown_until = pool.get("search_cooldown_until")
    except Exception as exc:  # status must remain available during pool recovery
        pool_error = type(exc).__name__
    valid = pool_active > 0
    accounts_by_name = {
        str(_account_value(account, "username", "")): account for account in account_rows
    }
    sessions = []
    managed_accounts: set[str] = set()
    for entry in session_pool.get("sessions", []):
        if not isinstance(entry, dict):
            continue
        account_name = str(entry.get("account") or "")
        managed_accounts.add(account_name)
        account = accounts_by_name.get(account_name)
        account_active = bool(_account_value(account, "active", False)) if account is not None else False
        stored_status = str(entry.get("status") or "")
        active = account_active and stored_status != "invalid"
        cooldown_until = entry.get("cooldown_until")
        session_search_cooldown = search_cooldown_until if active else None
        last_used_at = _account_value(account, "last_used", None)
        verification_status = str(entry.get("verification_status") or "")
        if cooldown_until:
            verification_status = "failed"
        elif not verification_status:
            verification_status = (
                "verified"
                if active and bool(_account_value(account, "logged_in", False)) and last_used_at
                else "failed" if not active else "unchecked"
            )
        sessions.append(
            {
                "id": str(entry.get("id") or ""),
                "username": str(entry.get("username") or entry.get("label") or "Session"),
                "label": str(entry.get("label") or entry.get("username") or "Session"),
                "status": "cooldown" if cooldown_until else "ready" if active else "invalid",
                "active": active,
                "updated_at": entry.get("saved_at"),
                "last_used_at": last_used_at,
                "cooldown_until": cooldown_until,
                "failure_count": int(entry.get("failure_count") or 0),
                "verification_status": verification_status,
                "verified_at": entry.get("verified_at") or last_used_at,
                "verification_message": entry.get("verification_message") or (
                    "Session pernah berhasil dipakai oleh account pool Twitter."
                    if verification_status == "verified"
                    else "Session Twitter tidak aktif."
                    if verification_status == "failed"
                    else "Session belum diverifikasi langsung."
                ),
                "search_status": (
                    "cooldown"
                    if session_search_cooldown
                    else "ready"
                    if active
                    else "invalid"
                ),
                "search_cooldown_until": session_search_cooldown,
                "search_failure_count": int(entry.get("search_failure_count") or 0),
                "search_verification_message": (
                    "Pencarian Twitter sedang dibatasi; akan dicoba kembali otomatis."
                    if session_search_cooldown
                    else entry.get("search_verification_message")
                    or "Session siap dipakai untuk pencarian Twitter."
                ),
            }
        )
    for account_name, account in accounts_by_name.items():
        if not account_name or account_name in managed_accounts:
            continue
        active = bool(_account_value(account, "active", False))
        cooldown_until = None
        session_search_cooldown = search_cooldown_until if active else None
        last_used_at = _account_value(account, "last_used", None)
        verification_status = (
            "failed"
            if cooldown_until or not active
            else "verified"
            if bool(_account_value(account, "logged_in", False)) and last_used_at
            else "unchecked"
        )
        sessions.append(
            {
                "id": _account_session_id(account_name),
                "username": "Session lama",
                "label": "Session lama",
                "status": "cooldown" if cooldown_until else "ready" if active else "invalid",
                "active": active,
                "updated_at": None,
                "last_used_at": last_used_at,
                "cooldown_until": cooldown_until,
                "failure_count": 0,
                "verification_status": verification_status,
                "verified_at": last_used_at,
                "verification_message": (
                    "Session pernah berhasil dipakai oleh account pool Twitter."
                    if verification_status == "verified"
                    else "Session Twitter sedang cooldown atau tidak aktif."
                    if verification_status == "failed"
                    else "Session lama belum diverifikasi langsung."
                ),
                "search_status": (
                    "cooldown"
                    if session_search_cooldown
                    else "ready"
                    if active
                    else "invalid"
                ),
                "search_cooldown_until": session_search_cooldown,
                "search_failure_count": 0,
                "search_verification_message": (
                    "Pencarian Twitter sedang dibatasi; akan dicoba kembali otomatis."
                    if session_search_cooldown
                    else "Session siap dipakai untuk pencarian Twitter."
                ),
            }
        )
    active_session_id = next((item["id"] for item in sessions if item["active"]), None)
    healthy_session_count = sum(
        1 for item in sessions if item.get("verification_status") == "verified"
    )
    search_healthy_session_count = sum(
        1
        for item in sessions
        if item.get("verification_status") == "verified"
        and item.get("status") == "ready"
        and item.get("search_status") == "ready"
    )
    total_session_count = len(sessions)
    overall_status = (
        "ready"
        if total_session_count > 0 and healthy_session_count == total_session_count
        else "degraded"
        if healthy_session_count > 0
        else "invalid"
        if any(item.get("verification_status") == "failed" for item in sessions)
        else "configured"
        if total_session_count > 0
        else "missing"
    )
    return {
        "success": True,
        "data": {
            "valid": valid,
            "session_active": valid,
            "configured": valid,
            "session_source": "account-pool" if pool_active > 0 else "cookie-file",
            "cookie_file_valid": cookie_valid,
            "total_cookies": len(cookies),
            "cookie_names": names,
            "required_missing": missing,
            "account_pool_total": pool_total,
            "account_pool_active": pool_active,
            "account_pool_logged_in": pool_logged_in,
            "account_pool_error": pool_error,
            "active_session_id": active_session_id,
            "sessions": sessions,
            "status": overall_status,
            "healthy_session_count": healthy_session_count,
            "search_healthy_session_count": search_healthy_session_count,
            "total_session_count": total_session_count,
            "slot_limit": MAX_SESSION_SLOTS,
        },
    }


def _read() -> list[dict[str, Any]]:
    path = _session_path()
    if not path.exists():
        return []
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        return payload if isinstance(payload, list) else []
    except (OSError, json.JSONDecodeError):
        return []


async def _sync_twscrape(
    cookies: list[dict[str, Any]],
    account_name: str = SESSION_ACCOUNT,
) -> None:
    from twscrape import API
    from twscrape.utils import parse_cookies

    serialized = json.dumps(cookies, ensure_ascii=False)
    parsed = parse_cookies(serialized)
    missing = REQUIRED_COOKIES.difference(parsed)
    if missing:
        raise ValueError(f"Missing required Twitter cookies: {', '.join(sorted(missing))}")
    Path(settings.TWITTER_DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    api = API(settings.TWITTER_DB_PATH)
    await api.pool.delete_accounts(account_name)
    await api.pool.add_account_cookies(account_name, serialized)
    account = await api.pool.get_account(account_name)
    if account is None or not bool(account.active):
        raise RuntimeError("Twitter cookie account was stored but is not active")


@router.get("/session")
async def get_session(x_api_key: str | None = Header(default=None, alias="X-API-Key")):
    _authorize(x_api_key)
    return await _status(_read())


@router.post("/session")
async def save_session(
    payload: Any = Body(...),
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
):
    _authorize(x_api_key)
    cookies = _normalize(payload)
    pool = _read_pool()
    session_id = _session_id(cookies)
    account_name = f"sios-{session_id}"
    supplied_username = (
        str(payload.get("username") or "").strip().lstrip("@")
        if isinstance(payload, dict)
        else ""
    )
    label = (
        str(payload.get("label") or "").strip() if isinstance(payload, dict) else ""
    ) or supplied_username or f"Twitter {len(pool.get('sessions', [])) + 1}"
    previous = next(
        (
            entry
            for entry in pool.get("sessions", [])
            if isinstance(entry, dict) and entry.get("id") == session_id
        ),
        None,
    )
    if previous is None and len(pool.get("sessions", [])) >= MAX_SESSION_SLOTS:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Maksimal {MAX_SESSION_SLOTS} session Twitter. "
                "Hapus satu slot sebelum menambahkan session baru."
            ),
        )
    try:
        await _sync_twscrape(cookies, account_name)
        previous_account = str(previous.get("account") or "") if previous else ""
        if previous_account and previous_account != account_name:
            from twscrape import API
            await API(settings.TWITTER_DB_PATH).pool.delete_accounts(previous_account)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Twitter account pool could not save the session ({type(exc).__name__})",
        ) from exc
    path = _session_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(cookies, ensure_ascii=False), encoding="utf-8")
    sessions = [
        entry
        for entry in pool.get("sessions", [])
        if isinstance(entry, dict) and entry.get("id") != session_id
    ]
    sessions.append(
        {
            "id": session_id,
            "label": label,
            "username": supplied_username,
            "account": account_name,
            "saved_at": datetime.now(timezone.utc).isoformat(),
            "cookies": cookies,
            "failure_count": 0,
            "verification_status": "unchecked",
            "verified_at": None,
            "verification_message": "Session baru belum diverifikasi langsung.",
            "search_status": "ready",
            "search_failure_count": 0,
            "search_cooldown_until": None,
            "search_verification_message": "Pencarian belum diuji.",
        }
    )
    pool["sessions"] = sessions
    await _verify_twitter_session(pool, session_id)
    _write_pool(pool)
    return await _status(cookies)


@router.delete("/session")
async def clear_session(
    session_id: str | None = None,
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
):
    _authorize(x_api_key)
    pool = _read_pool()
    entries = [entry for entry in pool.get("sessions", []) if isinstance(entry, dict)]
    removed = entries if not session_id else [entry for entry in entries if entry.get("id") == session_id]
    remaining = [] if not session_id else [entry for entry in entries if entry.get("id") != session_id]
    from twscrape import API
    api = API(settings.TWITTER_DB_PATH)
    accounts = await api.pool.get_all()
    if session_id:
        removed_account_names = {
            str(entry.get("account") or SESSION_ACCOUNT) for entry in removed
        }
        removed_account_names.update(
            str(_account_value(account, "username", ""))
            for account in accounts
            if _account_session_id(str(_account_value(account, "username", ""))) == session_id
        )
    else:
        removed_account_names = {
            str(_account_value(account, "username", "")) for account in accounts
        }
    for account_name in removed_account_names:
        if not account_name:
            continue
        await api.pool.delete_accounts(account_name)
    pool["sessions"] = remaining
    _write_pool(pool)
    path = _session_path()
    if remaining:
        next_cookies = remaining[0].get("cookies")
        if isinstance(next_cookies, list):
            path.write_text(json.dumps(next_cookies, ensure_ascii=False), encoding="utf-8")
    elif path.exists():
        path.unlink()
    return await _status(_read())
