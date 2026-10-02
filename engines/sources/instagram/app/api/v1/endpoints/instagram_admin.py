import asyncio
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.instagram.admin_api import admin_service
from app.application.instagram.session_cookies import SessionCapacityError, cookie_session_service
from app.core.responses import ok
from app.core.security import require_admin_key
from app.infrastructure.database import get_db
from app.schemas.instagram.admin import ClientCreate, CredentialIssue, VerifyWebhookEndpoint, WebhookEndpointCreate

router = APIRouter(
    prefix="/admin/instagram",
    tags=["instagram-admin"],
    dependencies=[Depends(require_admin_key)],
)


@router.post("/clients", status_code=status.HTTP_201_CREATED)
async def create_client(payload: ClientCreate, db: AsyncSession = Depends(get_db)) -> dict:
    return ok("Instagram client created", await admin_service.create_client(db, payload))


@router.get("/clients")
async def list_clients(
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
) -> dict:
    data = await admin_service.list_clients(db, offset=offset, limit=limit)
    return ok("Instagram clients loaded", data, {"offset": offset, "limit": limit, "total": len(data)})


@router.get("/clients/{client_uid}")
async def get_client(client_uid: str, db: AsyncSession = Depends(get_db)) -> dict:
    client = await admin_service.get_client(db, client_uid)
    if not client:
        raise HTTPException(status_code=404, detail="Instagram client not found")
    return ok("Instagram client loaded", client)


@router.post("/clients/{client_uid}/webhook-endpoints", status_code=status.HTTP_201_CREATED)
async def create_webhook_endpoint(
    client_uid: str,
    payload: WebhookEndpointCreate,
    db: AsyncSession = Depends(get_db),
) -> dict:
    endpoint = await admin_service.create_webhook_endpoint(db, client_uid, payload)
    if not endpoint:
        raise HTTPException(status_code=404, detail="Instagram client not found")
    return ok("Instagram webhook endpoint created", endpoint)


@router.post("/webhook-endpoints/{endpoint_uid}/verify")
async def verify_webhook_endpoint(
    endpoint_uid: str,
    payload: VerifyWebhookEndpoint,
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        endpoint = await admin_service.verify_webhook_endpoint(db, endpoint_uid, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not endpoint:
        raise HTTPException(status_code=404, detail="Instagram webhook endpoint not found")
    return ok("Instagram webhook endpoint verified", endpoint)


@router.post("/clients/{client_uid}/credentials")
async def issue_credentials(
    client_uid: str,
    payload: CredentialIssue,
    db: AsyncSession = Depends(get_db),
) -> dict:
    credentials = await admin_service.issue_credentials(db, client_uid, payload)
    if not credentials:
        raise HTTPException(status_code=404, detail="Instagram client not found")
    return ok("Instagram credentials issued", credentials)


@router.get("/jobs")
async def list_jobs(
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
) -> dict:
    data = await admin_service.list_jobs(db, offset=offset, limit=limit)
    return ok("Instagram jobs loaded", data, {"offset": offset, "limit": limit, "total": len(data)})


@router.get("/webhook-deliveries")
async def list_webhook_deliveries(
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
) -> dict:
    data = await admin_service.list_webhook_deliveries(db, offset=offset, limit=limit)
    return ok("Instagram webhook deliveries loaded", data, {"offset": offset, "limit": limit, "total": len(data)})


@router.post("/webhook-deliveries/{delivery_uid}/retry")
async def retry_webhook_delivery(delivery_uid: str, db: AsyncSession = Depends(get_db)) -> dict:
    delivery = await admin_service.retry_delivery(db, delivery_uid)
    if not delivery:
        raise HTTPException(status_code=404, detail="Instagram webhook delivery not found")
    return ok("Instagram webhook delivery queued for retry", delivery)


@router.post("/session/cookies")
async def inject_session_cookies(payload: Any = Body(...)) -> dict:
    try:
        saved = cookie_session_service.save_raw_cookies(payload)
        session_id = str(saved.get("active_session_id") or "")
        status_data = await asyncio.to_thread(cookie_session_service.verify_session, session_id)
    except SessionCapacityError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return ok("Instagram cookie session saved", status_data)


@router.get("/session")
async def get_session_status() -> dict:
    return ok("Instagram cookie session status loaded", cookie_session_service.status(include_cookie_names=True))


@router.delete("/session")
async def clear_session(session_id: str | None = Query(None)) -> dict:
    return ok("Instagram cookie session cleared", cookie_session_service.clear(session_id))
