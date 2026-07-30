import hashlib
import json
from typing import Any


def build_cache_key(actor: str, params: dict[str, Any]) -> str:
    payload = json.dumps({"actor": actor, "params": params}, sort_keys=True, default=str)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()
