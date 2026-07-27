from __future__ import annotations

import hmac
import json
import os
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, HTTPException, Request, Response, status

from linkedin_wrapper.api.schemas import CrawlRequest, JobResponse
from linkedin_wrapper.application.job_service import JobNotFoundError, JobService
from linkedin_wrapper.domain.job import CrawlCommand

router = APIRouter()


def service(request: Request) -> JobService:
    return request.app.state.job_service


def authorize(
    authorization: str | None,
    x_api_key: str | None,
) -> None:
    expected = os.getenv("ENGINE_API_KEY", "")
    supplied = x_api_key
    if authorization and authorization.lower().startswith("bearer "):
        supplied = authorization.split(" ", 1)[1].strip()
    if not expected:
        raise HTTPException(status_code=503, detail="ENGINE_API_KEY is not configured")
    if not supplied or not hmac.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail="Invalid engine API key")


def linkedin_session_path() -> Path:
    return Path(os.getenv("LINKEDIN_SESSION_PATH", "./data/linkedin_session.json"))


def _cookie_items(payload: Any) -> list[dict[str, Any]]:
    data = payload.get("cookies") if isinstance(payload, dict) and "cookies" in payload else payload
    if not isinstance(data, list):
        raise HTTPException(
            status_code=400,
            detail="Session payload must be Cookie-Editor JSON array or {cookies:[...]}",
        )
    cookies = [dict(item) for item in data if isinstance(item, dict)]
    if not cookies:
        raise HTTPException(status_code=400, detail="Cookie array is empty")
    return cookies


def _same_site(value: Any) -> str:
    normalized = str(value or "unspecified").lower()
    if normalized in {"no_restriction", "none"}:
        return "None"
    if normalized == "strict":
        return "Strict"
    return "Lax"


def _to_playwright_cookie(cookie: dict[str, Any]) -> dict[str, Any] | None:
    name = cookie.get("name")
    value = cookie.get("value")
    if not isinstance(name, str) or value is None:
        return None
    domain = str(cookie.get("domain") or ".linkedin.com")
    if "linkedin.com" in domain and not domain.startswith("."):
        domain = f".{domain}"
    return {
        "name": name,
        "value": str(value),
        "domain": domain,
        "path": str(cookie.get("path") or "/"),
        "expires": float(cookie["expirationDate"]) if cookie.get("expirationDate") is not None else -1,
        "httpOnly": bool(cookie.get("httpOnly", False)),
        "secure": bool(cookie.get("secure", True)),
        "sameSite": _same_site(cookie.get("sameSite")),
    }


def _storage_state_from_cookie_payload(payload: Any) -> dict[str, Any]:
    cookies = [
        converted
        for converted in (_to_playwright_cookie(cookie) for cookie in _cookie_items(payload))
        if converted is not None
    ]
    names = {cookie["name"] for cookie in cookies}
    if "li_at" not in names:
        raise HTTPException(
            status_code=400,
            detail="LinkedIn cookies must include li_at",
        )
    return {"cookies": cookies, "origins": []}


def linkedin_session_status() -> dict[str, str | bool | int | None]:
    path = linkedin_session_path()
    exists = path.is_file()
    size = path.stat().st_size if exists else 0
    cookie_count = 0
    has_li_at = False
    if exists:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            cookies = data.get("cookies") if isinstance(data, dict) else []
            if isinstance(cookies, list):
                cookie_count = len(cookies)
                has_li_at = any(
                    isinstance(cookie, dict) and cookie.get("name") == "li_at"
                    for cookie in cookies
                )
        except (OSError, json.JSONDecodeError):
            pass
    return {
        "platform": "linkedin",
        "status": "ready" if exists and has_li_at else "missing",
        "ready": exists and has_li_at,
        "sessionConfigured": exists and has_li_at,
        "sessionFile": str(path),
        "sizeBytes": size,
        "cookieCount": cookie_count,
        "updatedAt": (
            str(path.stat().st_mtime)
            if exists
            else None
        ),
        "message": (
            "LinkedIn session is ready"
            if exists
            else f"LinkedIn session not found: {path}"
        ),
    }


@router.get("/health")
async def health(response: Response) -> dict[str, str | bool]:
    session_path = linkedin_session_path()
    ready = bool(linkedin_session_status()["ready"])
    if not ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return {
        "platform": "linkedin",
        "status": "healthy" if ready else "unavailable",
        "ready": ready,
        "sessionConfigured": ready,
        "message": (
            "LinkedIn session is ready"
            if ready
            else f"LinkedIn session not found: {session_path}"
        ),
    }


@router.get("/session")
async def get_session(request: Request) -> dict[str, str | bool | int | None]:
    authorize(request.headers.get("authorization"), request.headers.get("x-api-key"))
    return linkedin_session_status()


@router.post("/session")
async def update_session(
    request: Request,
    payload: Any = Body(...),
) -> dict[str, str | bool | int | None]:
    authorize(request.headers.get("authorization"), request.headers.get("x-api-key"))
    path = linkedin_session_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        storage_state = _storage_state_from_cookie_payload(payload)
        path.write_text(
            json.dumps(storage_state, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
    except TypeError as error:
        raise HTTPException(status_code=400, detail="Session payload must be JSON serializable") from error
    return linkedin_session_status()


@router.delete("/session")
async def clear_session(request: Request) -> dict[str, str | bool | int | None]:
    authorize(request.headers.get("authorization"), request.headers.get("x-api-key"))
    path = linkedin_session_path()
    if path.exists():
        path.unlink()
    return linkedin_session_status()


@router.post("/crawl", response_model=JobResponse, status_code=status.HTTP_202_ACCEPTED)
async def crawl(payload: CrawlRequest, request: Request) -> JobResponse:
    authorize(request.headers.get("authorization"), request.headers.get("x-api-key"))
    job = await service(request).start(CrawlCommand(actor=payload.actor, params=payload.params))
    return JobResponse.from_record(job)


@router.get("/status/{job_id}", response_model=JobResponse)
async def get_status(job_id: str, request: Request) -> JobResponse:
    authorize(request.headers.get("authorization"), request.headers.get("x-api-key"))
    try:
        job, result = await service(request).get(job_id)
    except JobNotFoundError as error:
        raise HTTPException(status_code=404, detail="Job not found") from error
    return JobResponse.from_record(job, result)


@router.post("/cancel/{job_id}", response_model=JobResponse)
async def cancel(job_id: str, request: Request) -> JobResponse:
    authorize(request.headers.get("authorization"), request.headers.get("x-api-key"))
    try:
        job = await service(request).cancel(job_id)
    except JobNotFoundError as error:
        raise HTTPException(status_code=404, detail="Job not found") from error
    return JobResponse.from_record(job)
