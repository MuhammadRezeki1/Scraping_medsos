import base64

from app.core.config import get_settings


def encrypt_secret(value: str) -> str:
    key = get_settings().app_encryption_key
    payload = f"{key}:{value}".encode("utf-8")
    return base64.urlsafe_b64encode(payload).decode("ascii")


def decrypt_secret(value: str) -> str:
    decoded = base64.urlsafe_b64decode(value.encode("ascii")).decode("utf-8")
    prefix = f"{get_settings().app_encryption_key}:"
    if not decoded.startswith(prefix):
        raise ValueError("Invalid encryption key")
    return decoded[len(prefix):]
