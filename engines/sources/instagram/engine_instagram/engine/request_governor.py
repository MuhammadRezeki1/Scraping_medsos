"""Cross-process pacing for authenticated Instagram requests.

Comment lanes run in separate processes. A normal asyncio/threading lock cannot
prevent those lanes from sending requests at the same time, so this governor
uses one small file lock shared by every lane. It never records cookies,
headers, response bodies, or credentials.
"""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import random
import tempfile
import time
from typing import Iterator
import uuid


def _bounded_float(name: str, default: float, minimum: float, maximum: float) -> float:
    try:
        value = float(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        value = default
    return max(minimum, min(value, maximum))


def _lock_path() -> Path:
    configured = str(os.getenv("INSTAGRAM_REQUEST_GOVERNOR_FILE") or "").strip()
    if configured:
        return Path(configured).resolve()
    return Path(tempfile.gettempdir()) / "omega-instagram-request-governor.lock"


def _lock_file(handle) -> None:
    if os.name == "nt":
        import msvcrt

        handle.seek(0)
        if handle.read(1) == "":
            handle.seek(0)
            handle.write("0")
            handle.flush()
        handle.seek(0)
        msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
        return

    import fcntl

    fcntl.flock(handle.fileno(), fcntl.LOCK_EX)


def _unlock_file(handle) -> None:
    if os.name == "nt":
        import msvcrt

        handle.seek(0)
        msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        return

    import fcntl

    fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


def _read_last_completed(state_path: Path) -> float:
    try:
        data = json.loads(state_path.read_text(encoding="utf-8"))
        return float(data.get("lastCompletedAt") or 0.0)
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        return 0.0


def _write_last_completed(state_path: Path, completed_at: float) -> None:
    state_path.write_text(
        json.dumps({"lastCompletedAt": completed_at}, separators=(",", ":")),
        encoding="utf-8",
    )


def _log(event: str, **fields: object) -> None:
    print(
        json.dumps(
            {
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "event": event,
                **fields,
            },
            ensure_ascii=False,
        ),
        flush=True,
    )


@contextmanager
def instagram_request_slot(operation: str, target: str) -> Iterator[None]:
    """Serialize and pace one outbound Instagram operation across processes."""

    lock_path = _lock_path()
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    state_path = lock_path.with_suffix(f"{lock_path.suffix}.state.json")
    request_id = f"igreq-{uuid.uuid4().hex[:12]}"
    queued_at = time.monotonic()
    minimum = _bounded_float("INSTAGRAM_REQUEST_GAP_MIN_SECONDS", 8.0, 0.0, 60.0)
    maximum = _bounded_float("INSTAGRAM_REQUEST_GAP_MAX_SECONDS", 15.0, 0.0, 60.0)
    lower, upper = sorted((minimum, maximum))
    required_gap = random.uniform(lower, upper)

    with lock_path.open("a+", encoding="utf-8") as handle:
        _lock_file(handle)
        started_at = time.monotonic()
        try:
            last_completed = _read_last_completed(state_path)
            wait_seconds = max(0.0, last_completed + required_gap - time.time())
            if wait_seconds > 0:
                time.sleep(wait_seconds)
            request_started = time.monotonic()
            _log(
                "instagram_request_started",
                requestId=request_id,
                operation=operation,
                target=target[:240],
                queueWaitMs=round((request_started - queued_at) * 1000),
                pacingWaitMs=round(wait_seconds * 1000),
                processId=os.getpid(),
            )
            try:
                yield
            except BaseException as error:
                _log(
                    "instagram_request_failed",
                    requestId=request_id,
                    operation=operation,
                    target=target[:240],
                    durationMs=round((time.monotonic() - request_started) * 1000),
                    errorType=type(error).__name__,
                    diagnostic=str(error)[:500],
                    processId=os.getpid(),
                )
                raise
            else:
                _log(
                    "instagram_request_completed",
                    requestId=request_id,
                    operation=operation,
                    target=target[:240],
                    durationMs=round((time.monotonic() - request_started) * 1000),
                    processId=os.getpid(),
                )
        finally:
            try:
                _write_last_completed(state_path, time.time())
            finally:
                _unlock_file(handle)
            _ = started_at
