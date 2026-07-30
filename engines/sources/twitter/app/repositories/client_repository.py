from fastapi import HTTPException, status

from app.core.database import fetch_all
from app.core.security import verify_api_key


class ClientRepository:
    def authenticate(self, api_key: str, required_scope: str) -> dict:
        rows = fetch_all("SELECT * FROM twitter_clients WHERE is_active = TRUE")

        for row in rows:
            client = dict(row)
            if verify_api_key(api_key, client.get("api_key_hash")):
                scopes = client["scopes"] or []
                if required_scope not in scopes:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail={
                            "code": "INSUFFICIENT_SCOPE",
                            "message": f"Missing scope {required_scope}",
                        },
                    )
                client["id"] = str(client["id"])
                client["scopes"] = scopes
                return client

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": "INVALID_API_KEY",
                "message": "API key is invalid or disabled",
            },
        )
