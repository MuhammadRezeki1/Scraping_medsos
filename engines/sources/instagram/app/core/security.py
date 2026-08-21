import hashlib
import hmac
import secrets
from typing import Annotated

from fastapi import Depends, Header, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.infrastructure.database import get_db
from app.infrastructure.repositories.instagram_clients import InstagramClientRepository
from app.models.instagram_api_client import InstagramApiClient


def hash_secret(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def verify_secret(value: str, secret_hash: str | None) -> bool:
    if not value or not secret_hash:
        return False
    return hmac.compare_digest(hash_secret(value), secret_hash)


def new_token(prefix: str) -> str:
    return f"{prefix}_{secrets.token_urlsafe(32)}"


def require_admin_key(
    request: Request,
    x_instagram_admin_key: Annotated[str | None, Header()] = None,
    x_instagram_api_key: Annotated[str | None, Header()] = None,
    settings: Settings = Depends(get_settings),
) -> None:
    admin_valid = bool(x_instagram_admin_key) and hmac.compare_digest(
        x_instagram_admin_key or "",
        settings.instagram_public_admin_key,
    )
    session_path = request.url.path.rstrip("/").endswith("/admin/instagram/session") or (
        "/admin/instagram/session/" in request.url.path
    )
    session_api_key_valid = (
        session_path
        and bool(settings.engine_instagram_api_key)
        and bool(x_instagram_api_key)
        and hmac.compare_digest(x_instagram_api_key or "", settings.engine_instagram_api_key)
    )
    if admin_valid or session_api_key_valid:
        return
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid Instagram admin key",
    )


async def get_current_client(
    db: AsyncSession = Depends(get_db),
    authorization: Annotated[str | None, Header()] = None,
    x_instagram_api_key: Annotated[str | None, Header()] = None,
) -> InstagramApiClient:
    api_key = x_instagram_api_key
    if not api_key and authorization and authorization.lower().startswith("bearer "):
        api_key = authorization.split(" ", 1)[1].strip()

    if not api_key:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing Instagram API key")

    client = await InstagramClientRepository().get_by_api_key_hash(db, hash_secret(api_key))
    if not client or client.status != "active":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Instagram API key")
    return client
