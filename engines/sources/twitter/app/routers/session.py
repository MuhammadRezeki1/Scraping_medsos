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


def _status(cookies: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    cookies = cookies or []
    names = sorted({str(item.get("name", "")) for item in cookies if item.get("name")})
    missing = sorted(REQUIRED_COOKIES.difference(names))
    valid = bool(cookies) and not missing
    return {
        "success": True,
        "data": {
            "valid": valid,
            "session_active": valid,
            "configured": valid,
            "total_cookies": len(cookies),
            "cookie_names": names,
            "required_missing": missing,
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

    cookie_header = "; ".join(
        f"{item['name']}={item['value']}" for item in cookies
        if item.get("name") and item.get("value")
    )
    api = API(settings.TWITTER_DB_PATH)
    await api.pool.delete_accounts(SESSION_ACCOUNT)
    await api.pool.add_account_cookies(SESSION_ACCOUNT, cookie_header)


@router.get("/session")
async def get_session(x_api_key: str | None = Header(default=None, alias="X-API-Key")):
    _authorize(x_api_key)
    return _status(_read())


@router.post("/session")
async def save_session(
    payload: Any = Body(...),
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
):
    _authorize(x_api_key)
    cookies = _normalize(payload)
    path = _session_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(cookies, ensure_ascii=False), encoding="utf-8")
    await _sync_twscrape(cookies)
    return _status(cookies)


@router.delete("/session")
async def clear_session(x_api_key: str | None = Header(default=None, alias="X-API-Key")):
    _authorize(x_api_key)
    path = _session_path()
    if path.exists():
        path.unlink()
    from twscrape import API
    api = API(settings.TWITTER_DB_PATH)
    await api.pool.delete_accounts(SESSION_ACCOUNT)
    return _status([])
