"""Coordinates the single expensive TikTok browser workload in this container."""

from __future__ import annotations

import threading
from typing import Callable, Optional


BROWSER_EXECUTION_LOCK = threading.RLock()
_before_search: Optional[Callable[[], None]] = None


def register_before_search(callback: Callable[[], None]) -> None:
    """Register cleanup that runs while the shared browser lock is held."""
    global _before_search
    _before_search = callback


def prepare_search() -> None:
    """Release an idle persistent comment browser before starting search."""
    if _before_search is not None:
        _before_search()
