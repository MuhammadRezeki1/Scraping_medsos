import hmac
import json
import os
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, Header, HTTPException, status

from app.core.config import settings

router = APIRouter(tags=["session"])

REQUIRED_COOKIES = {"auth_token", "ct0"}
SESSION_ACCOUNT = "sios-cookie-session"


def _session_path() -> Path:
    configured = os.getenv("TWITTER_SESSION_FILE", "data/twitter_session.json")
    return Path(configured)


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

    accounts = await API(settings.TWITTER_DB_PATH).pool.accounts_info()
    return {
        "total": len(accounts),
        "active": sum(1 for account in accounts if bool(_account_value(account, "active", False))),
        "logged_in": sum(
            1 for account in accounts if bool(_account_value(account, "logged_in", False))
        ),
    }


async def _status(cookies: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    cookies = cookies or []
    names = sorted({str(item.get("name", "")) for item in cookies if item.get("name")})
    missing = sorted(REQUIRED_COOKIES.difference(names))
    cookie_valid = bool(cookies) and not missing
    pool_active = 0
    pool_logged_in = 0
    pool_total = 0
    pool_error: str | None = None
    try:
        pool = await account_pool_summary()
        pool_total = int(pool["total"])
        pool_active = int(pool["active"])
        pool_logged_in = int(pool["logged_in"])
        # A session file may survive an image restart while an older deployment put
        # the twscrape database outside the persistent volume. Repair it on read.
        if cookie_valid and pool_active == 0:
            await _sync_twscrape(cookies)
            pool = await account_pool_summary()
            pool_total = int(pool["total"])
            pool_active = int(pool["active"])
            pool_logged_in = int(pool["logged_in"])
    except Exception as exc:  # status must remain available during pool recovery
        pool_error = type(exc).__name__
    valid = pool_active > 0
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


async def _sync_twscrape(cookies: list[dict[str, Any]]) -> None:
    from twscrape import API
    from twscrape.utils import parse_cookies

    serialized = json.dumps(cookies, ensure_ascii=False)
    parsed = parse_cookies(serialized)
    missing = REQUIRED_COOKIES.difference(parsed)
    if missing:
        raise ValueError(f"Missing required Twitter cookies: {', '.join(sorted(missing))}")
    Path(settings.TWITTER_DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    api = API(settings.TWITTER_DB_PATH)
    await api.pool.delete_accounts(SESSION_ACCOUNT)
    await api.pool.add_account_cookies(SESSION_ACCOUNT, serialized)
    account = await api.pool.get_account(SESSION_ACCOUNT)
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
    try:
        await _sync_twscrape(cookies)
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
    return await _status(cookies)


@router.delete("/session")
async def clear_session(x_api_key: str | None = Header(default=None, alias="X-API-Key")):
    _authorize(x_api_key)
    path = _session_path()
    if path.exists():
        path.unlink()
    from twscrape import API
    api = API(settings.TWITTER_DB_PATH)
    await api.pool.delete_accounts(SESSION_ACCOUNT)
    return await _status([])
