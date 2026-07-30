import hashlib
import hmac

from fastapi import Header, HTTPException, status

from app.core.config import settings


def hash_api_key(api_key: str) -> str:
    payload = f"{settings.API_KEY_PEPPER}.{api_key}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def verify_api_key(api_key: str, api_key_hash: str | None) -> bool:
    if not api_key_hash:
        return False
    return hmac.compare_digest(hash_api_key(api_key), api_key_hash)


async def get_api_key_header(
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
) -> str:
    if not x_api_key:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": "INVALID_API_KEY",
                "message": "X-API-Key header is required",
            },
        )
    return x_api_key
