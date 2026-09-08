"""Coordinates exclusive TikTok browser work with parallel comment lanes."""

from __future__ import annotations

import threading
from contextlib import contextmanager
from typing import Callable, Optional


BROWSER_EXECUTION_LOCK = threading.RLock()
_before_search: Optional[Callable[[], None]] = None
_after_search: Optional[Callable[[], None]] = None


def register_before_search(callback: Callable[[], None]) -> None:
    """Register cleanup that runs while the shared browser lock is held."""
    global _before_search
    _before_search = callback


def register_after_search(callback: Callable[[], None]) -> None:
    """Register cleanup that re-opens comment dispatch after exclusive work."""
    global _after_search
    _after_search = callback


def prepare_search() -> None:
    """Pause comment dispatch and drain active lanes before exclusive work."""
    if _before_search is not None:
        _before_search()


def finish_search() -> None:
    """Allow queued comment work to continue after exclusive work."""
    if _after_search is not None:
        _after_search()


@contextmanager
def exclusive_browser_execution():
    """Run search/profile work only after every comment lane is safely idle."""
    with BROWSER_EXECUTION_LOCK:
        prepare_search()
        try:
            yield
        finally:
            finish_search()
