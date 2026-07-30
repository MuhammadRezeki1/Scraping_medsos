from typing import Any


def envelope(
    *,
    success: bool,
    message: str,
    data: Any = None,
    error: Any = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "success": success,
        "message": message,
        "data": data,
        "error": error,
        "meta": meta or {},
    }


def ok(message: str = "OK", data: Any = None, meta: dict[str, Any] | None = None) -> dict[str, Any]:
    return envelope(success=True, message=message, data=data, error=None, meta=meta)


def fail(message: str, error: Any = None, meta: dict[str, Any] | None = None) -> dict[str, Any]:
    return envelope(success=False, message=message, data=None, error=error, meta=meta)
