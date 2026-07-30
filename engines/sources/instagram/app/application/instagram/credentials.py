from app.core.security import hash_secret, new_token


def issue_client_api_key() -> tuple[str, str]:
    token = new_token("instagram_live")
    return token, hash_secret(token)


def issue_webhook_secret() -> str:
    return new_token("ig_whsec")


def issue_uid(prefix: str) -> str:
    return new_token(prefix)
