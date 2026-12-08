import asyncio
import json
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from multiprocessing.context import BaseContext
from multiprocessing.process import BaseProcess
from queue import Empty
import os
import random
import re
import signal
import sys
import time
import traceback
import uuid
from pathlib import Path
from threading import Lock, Timer
from typing import Any
from urllib.parse import urlparse

from app.core.config import get_settings


MAX_COMMENT_SESSION_WORKERS = 2
INITIAL_COMMENT_SESSION_WORKERS = 2
SAFE_SEARCH_SESSION_WORKERS = 1
INITIAL_SEARCH_SESSION_WORKERS = 1
MAX_SEARCH_SESSION_WORKERS = 1
MAX_COMMENT_ACCOUNT_FAILOVERS = 1


class InstagramScrapingEngine:
    _COMMENT_ACTORS = {
        "post_comments", "post_comments_only", "post_comments_with_replies",
        "reels_comments", "reels_comments_with_replies",
    }

    def __init__(self) -> None:
        # Sync Playwright objects are thread-affine. Keeping one dedicated thread
        # lets all comment jobs reuse one authenticated browser safely.
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="instagram-session")
        self._comment_scraper: Any | None = None
        self._session_created_at = 0.0
        self._session_last_used_at = 0.0
        self._session_jobs = 0
        self._session_state = "stopped"
        self._session_message = "Persistent session has not been started"
        self._idle_timer: Timer | None = None
        self._shutting_down = False
        self._process_lock = Lock()
        self._active_processes: dict[str, BaseProcess] = {}
        self._comment_worker_lock = Lock()
        self._comment_workers: dict[str, dict[str, Any]] = {}
        # Comment jobs may run in parallel, but a cookie/session file may only
        # be leased by one Playwright process at a time. Search actors keep
        # their existing single-session path.
        self._comment_session_condition = asyncio.Condition()
        self._leased_comment_sessions: set[str] = set()
        self._leased_search_sessions: set[str] = set()
        self._comment_session_cursor = 0
        self._comment_session_successes: set[str] = set()
        self._comment_session_available_after: dict[str, float] = {}
        self._comment_session_auth_failures: dict[str, int] = {}
        self._comment_session_quarantine_until: dict[str, float] = {}
        self._comment_session_health: dict[str, str] = {}
        self._comment_job_states: dict[str, dict[str, str]] = {}
        self._comment_session_limit = INITIAL_COMMENT_SESSION_WORKERS
        self._next_comment_lane_start_at = 0.0
        self._search_session_limit = INITIAL_SEARCH_SESSION_WORKERS
        self._search_success_streak = 0
        self._provider_cooldown_until = 0.0
        self._provider_cooldown_reason = ""
        self._provider_state = "green"
        self._provider_success_streak = 0
        self._recent_security_failures: dict[str, float] = {}
        self._log_sequence = 0

    async def run(
        self,
        actor: str,
        params: dict[str, Any],
        *,
        job_uid: str | None = None,
    ) -> dict[str, Any]:
        settings = get_settings()
        if not settings.instagram_local_scraper_enabled:
            return self._placeholder(actor, params)
        if self._shutting_down:
            raise RuntimeError("Instagram scraping engine is shutting down")
        self._raise_if_provider_cooling_down()
        if actor in self._COMMENT_ACTORS:
            return await self._run_comment_with_session(actor, params, job_uid=job_uid)
        if actor in {"hashtag_search", "keyword_search"}:
            try:
                requested_search_workers = int(
                    params.get("session_concurrency") or self._search_session_limit
                )
            except (TypeError, ValueError):
                requested_search_workers = self._search_session_limit
            result = await self._run_parallel_search(
                actor,
                params,
                job_uid=job_uid,
                concurrency=max(1, min(self._search_session_limit, requested_search_workers)),
                use_all_sessions=False,
            )
            return self._apply_dedupe_contract(result, params)
        result = await self._run_process(actor, params, job_uid=job_uid)
        return (
            self._apply_dedupe_contract(result, params)
            if actor in {"hashtag_search", "keyword_search"}
            else result
        )

    async def _run_comment_with_session(
        self,
        actor: str,
        params: dict[str, Any],
        *,
        job_uid: str | None,
    ) -> dict[str, Any]:
        from app.application.instagram.session_cookies import cookie_session_service

        if job_uid:
            self._comment_job_states[job_uid] = {"execution_stage": "waiting_session"}
        excluded_session_ids: set[str] = set()
        previous_session_id: str | None = None
        last_error: BaseException | None = None
        try:
            for attempt in range(1, MAX_COMMENT_ACCOUNT_FAILOVERS + 2):
                session: dict[str, str] | None = None
                started_at = time.monotonic()
                try:
                    session = await self._acquire_comment_session(excluded_session_ids)
                    session_id = str(session["id"])
                    if job_uid:
                        self._comment_job_states[job_uid] = {
                            "execution_stage": "scraping" if attempt == 1 else "failover_scraping",
                            "session_id": session_id,
                            "attempt": str(attempt),
                        }
                    lane_params = dict(params)
                    lane_params["session_concurrency"] = 1
                    lane_params["use_all_sessions"] = False
                    lane_params["_session_file"] = session["path"]
                    lane_params["_session_lane"] = session_id
                    if previous_session_id:
                        self._log_comment_job(
                            "instagram_comment_account_failover_started",
                            job_uid,
                            session_id,
                            actor,
                            "failover_started",
                            params,
                            attempt=attempt,
                            previous_session_id=previous_session_id,
                        )
                    self._log_comment_job(
                        "instagram_comment_job_started",
                        job_uid,
                        session_id,
                        actor,
                        "started",
                        params,
                        attempt=attempt,
                    )
                    result = await self._run_persistent_comment_process(
                        session,
                        actor,
                        lane_params,
                        job_uid=job_uid,
                    )
                    cookie_session_service.mark_session_verified(
                        session_id,
                        "Lane komentar Instagram berhasil.",
                    )
                    await self._mark_comment_session_success(session_id)
                    self._log_comment_job(
                        "instagram_comment_job_completed",
                        job_uid,
                        session_id,
                        actor,
                        "completed",
                        params,
                        attempt=attempt,
                        duration_ms=round((time.monotonic() - started_at) * 1000),
                        result=result,
                        previous_session_id=previous_session_id,
                    )
                    return result
                except asyncio.CancelledError:
                    raise
                except BaseException as exc:
                    last_error = exc
                    message = str(exc)
                    failure_code = self._comment_failure_code(message)
                    if session is None:
                        raise
                    session_id = str(session["id"])
                    can_failover = await self._handle_comment_failure(
                        session_id,
                        failure_code,
                        message,
                        cookie_session_service,
                    )
                    self._log_comment_job(
                        "instagram_comment_job_failed",
                        job_uid,
                        session_id,
                        actor,
                        failure_code,
                        params,
                        diagnostic=message,
                        attempt=attempt,
                        duration_ms=round((time.monotonic() - started_at) * 1000),
                    )
                    excluded_session_ids.add(session_id)
                    if not can_failover or attempt > MAX_COMMENT_ACCOUNT_FAILOVERS:
                        raise RuntimeError(
                            f"{message} [session_id={session_id}; failure_code={failure_code}; "
                            f"attempt={attempt}]"
                        ) from exc
                    failover_delay = self._random_seconds(
                        "INSTAGRAM_ACCOUNT_FAILOVER_MIN_SECONDS",
                        30.0,
                        "INSTAGRAM_ACCOUNT_FAILOVER_MAX_SECONDS",
                        60.0,
                    )
                    previous_session_id = session_id
                    if job_uid:
                        self._comment_job_states[job_uid] = {
                            "execution_stage": "waiting_failover",
                            "session_id": session_id,
                            "attempt": str(attempt),
                        }
                    self._log_comment_job(
                        "instagram_comment_account_failover_scheduled",
                        job_uid,
                        session_id,
                        actor,
                        "waiting_failover",
                        params,
                        diagnostic=message,
                        attempt=attempt,
                        failover_delay_seconds=round(failover_delay, 3),
                    )
                    await self._release_comment_session(session_id)
                    session = None
                    await asyncio.sleep(failover_delay)
                finally:
                    if session is not None:
                        await self._release_comment_session(str(session["id"]))
            if last_error is not None:
                raise last_error
            raise RuntimeError("Instagram comment job failed without a diagnostic")
        finally:
            if job_uid:
                self._comment_job_states.pop(job_uid, None)

    def comment_job_state(self, job_uid: str) -> dict[str, str] | None:
        state = self._comment_job_states.get(job_uid)
        return dict(state) if state else None

    async def _acquire_comment_session(
        self, excluded_session_ids: set[str] | None = None
    ) -> dict[str, str]:
        from app.application.instagram.session_cookies import cookie_session_service

        excluded = excluded_session_ids or set()
        async with self._comment_session_condition:
            while True:
                self._raise_if_provider_cooling_down()
                # Keep the active lane cap at two, but allow a healthy spare
                # session from the pool to replace a quarantined lane.
                sessions = cookie_session_service.prepare_parallel_sessions()
                if not sessions:
                    raise RuntimeError("Session Instagram aktif tidak tersedia untuk komentar")
                session_count = len(sessions)
                effective_limit = min(self._comment_session_limit, session_count)
                if len(self._leased_comment_sessions) >= effective_limit:
                    await self._comment_session_condition.wait()
                    continue
                now = time.monotonic()
                next_available_at: float | None = None
                quarantined_count = 0
                excluded_count = 0
                for index, session in enumerate(sessions):
                    session_id = str(session["id"])
                    if session_id in excluded:
                        excluded_count += 1
                        continue
                    quarantine_until = self._comment_session_quarantine_until.get(session_id, 0.0)
                    if quarantine_until > now:
                        quarantined_count += 1
                        continue
                    if session_id in self._leased_comment_sessions:
                        continue
                    if session_id in self._leased_search_sessions:
                        continue
                    available_at = self._comment_session_available_after.get(session_id, 0.0)
                    if available_at > now:
                        next_available_at = (
                            available_at
                            if next_available_at is None
                            else min(next_available_at, available_at)
                        )
                        continue
                    # Stagger every comment job, including later jobs that reuse
                    # an already activated lane. This prevents a completed job
                    # from immediately launching the next browser request burst.
                    if self._next_comment_lane_start_at > now:
                        next_available_at = (
                            self._next_comment_lane_start_at
                            if next_available_at is None
                            else min(next_available_at, self._next_comment_lane_start_at)
                        )
                        continue
                    self._next_comment_lane_start_at = now + self._random_seconds(
                        "INSTAGRAM_COMMENT_START_STAGGER_MIN_SECONDS", 20.0,
                        "INSTAGRAM_COMMENT_START_STAGGER_MAX_SECONDS", 40.0,
                    )
                    self._leased_comment_sessions.add(session_id)
                    self._comment_session_cursor = 0
                    cookie_session_service.mark_session_used(session_id)
                    self._log_instagram_event(
                        "instagram_comment_session_leased",
                        sessionId=session_id,
                        providerState=self._provider_state,
                        poolSize=session_count,
                        activeCommentLanes=len(self._leased_comment_sessions),
                        excludedSessionCount=len(excluded),
                        sessionHealth=self._comment_session_health.get(session_id, "unknown"),
                    )
                    return session
                if (
                    quarantined_count + excluded_count == session_count
                    and not self._leased_comment_sessions
                ):
                    raise RuntimeError(
                        "Seluruh session Instagram sehat sudah dicoba atau dikarantina"
                    )
                if next_available_at is None:
                    await self._comment_session_condition.wait()
                else:
                    try:
                        await asyncio.wait_for(
                            self._comment_session_condition.wait(),
                            timeout=max(0.05, next_available_at - time.monotonic()),
                        )
                    except TimeoutError:
                        pass

    async def _release_comment_session(self, session_id: str) -> None:
        async with self._comment_session_condition:
            self._leased_comment_sessions.discard(session_id)
            normal_gap_until = time.monotonic() + self._session_reuse_gap_seconds()
            self._comment_session_available_after[session_id] = max(
                self._comment_session_available_after.get(session_id, 0.0),
                normal_gap_until,
            )
            self._log_instagram_event(
                "instagram_comment_session_released",
                sessionId=session_id,
                providerState=self._provider_state,
                activeCommentLanes=len(self._leased_comment_sessions),
                reusableAfterSeconds=round(
                    max(0.0, self._comment_session_available_after[session_id] - time.monotonic()),
                    3,
                ),
            )
            self._comment_session_condition.notify_all()

    async def _mark_comment_session_success(self, session_id: str) -> None:
        async with self._comment_session_condition:
            self._comment_session_successes.add(session_id)
            self._comment_session_auth_failures.pop(session_id, None)
            self._comment_session_health[session_id] = "comment_healthy"
            self._provider_success_streak += 1
            recovery_successes = self._environment_int(
                "INSTAGRAM_PROVIDER_RECOVERY_SUCCESS_COUNT", 3, 1, 20,
            )
            if self._provider_success_streak >= recovery_successes:
                previous_state = self._provider_state
                self._provider_state = "green"
                self._recent_security_failures.clear()
                self._comment_session_limit = MAX_COMMENT_SESSION_WORKERS
                if previous_state != "green":
                    self._log_instagram_event(
                        "instagram_provider_state_changed",
                        previousState=previous_state,
                        providerState="green",
                        reason="healthy_comment_success_streak",
                        consecutiveSuccesses=self._provider_success_streak,
                    )
            self._comment_session_condition.notify_all()

    async def _handle_comment_failure(
        self,
        session_id: str,
        failure_code: str,
        message: str,
        cookie_session_service: Any,
    ) -> bool:
        """Update health state and report whether one healthy-account failover is allowed."""
        self._provider_success_streak = 0
        if failure_code in {"session_checkpoint", "access_denied"}:
            cookie_session_service.mark_session_blocked(session_id, message)
            await self._record_comment_session_access_failure(
                session_id,
                immediate=True,
                reason=failure_code,
                security_signal=True,
            )
            return self._provider_state != "red"
        if failure_code == "rate_limited":
            await self._record_comment_session_access_failure(
                session_id,
                immediate=True,
                reason=failure_code,
                provider_wide=True,
            )
            return False
        if failure_code == "malformed_response":
            await self._record_comment_session_access_failure(
                session_id,
                immediate=False,
                reason=failure_code,
            )
        return False

    async def _record_comment_session_access_failure(
        self,
        session_id: str,
        *,
        immediate: bool = False,
        reason: str = "access_failure",
        security_signal: bool = False,
        provider_wide: bool = False,
    ) -> None:
        async with self._comment_session_condition:
            failures = self._comment_session_auth_failures.get(session_id, 0) + 1
            self._comment_session_auth_failures[session_id] = failures
            threshold = self._environment_int(
                "INSTAGRAM_COMMENT_AUTH_FAILURE_THRESHOLD", 2, 2, 5,
            )
            if immediate or failures >= threshold:
                cooldown_seconds = self._environment_int(
                    "INSTAGRAM_COMMENT_ACCESS_COOLDOWN_SECONDS", 900, 60, 3600,
                )
                now = time.monotonic()
                already_quarantined = self._comment_session_quarantine_until.get(
                    session_id, 0.0,
                ) > now
                if not already_quarantined:
                    self._comment_session_quarantine_until[session_id] = now + cooldown_seconds
                self._comment_session_successes.discard(session_id)
                self._comment_session_limit = SAFE_SEARCH_SESSION_WORKERS
                self._comment_session_health[session_id] = "comment_quarantined"
                self._provider_state = "amber"
                if security_signal:
                    self._record_provider_security_failure_locked(session_id, reason)
                if provider_wide:
                    cooldown_seconds_global = self._environment_int(
                        "INSTAGRAM_GLOBAL_ACCESS_COOLDOWN_SECONDS", 300, 60, 21600,
                    )
                    self._provider_state = "red"
                    self._activate_provider_cooldown_locked(reason, cooldown_seconds_global)
                if not already_quarantined:
                    self._log_instagram_event(
                        "instagram_comment_session_quarantined",
                        sessionId=session_id,
                        reason=reason,
                        providerState=self._provider_state,
                        consecutiveAccessFailures=failures,
                        cooldownSeconds=cooldown_seconds,
                        distinctSecurityFailures=len(self._recent_security_failures),
                    )
            else:
                probation_seconds = self._environment_int(
                    "INSTAGRAM_COMMENT_SUSPECTED_COOLDOWN_SECONDS", 90, 15, 600,
                )
                self._comment_session_health[session_id] = "comment_suspected"
                self._comment_session_available_after[session_id] = max(
                    self._comment_session_available_after.get(session_id, 0.0),
                    time.monotonic() + probation_seconds,
                )
            self._comment_session_condition.notify_all()

    def _record_provider_security_failure_locked(self, session_id: str, reason: str) -> None:
        now = time.monotonic()
        window_seconds = self._environment_int(
            "INSTAGRAM_PROVIDER_FAILURE_WINDOW_SECONDS", 600, 30, 3600,
        )
        self._recent_security_failures = {
            key: failed_at
            for key, failed_at in self._recent_security_failures.items()
            if now - failed_at <= window_seconds
        }
        self._recent_security_failures[session_id] = now
        threshold = self._environment_int(
            "INSTAGRAM_PROVIDER_DISTINCT_FAILURE_THRESHOLD", 2, 2, 5,
        )
        if len(self._recent_security_failures) < threshold:
            return
        cooldown_seconds = self._environment_int(
            "INSTAGRAM_GLOBAL_ACCESS_COOLDOWN_SECONDS", 300, 60, 21600,
        )
        previous_state = self._provider_state
        self._provider_state = "red"
        self._activate_provider_cooldown_locked(reason, cooldown_seconds)
        self._log_instagram_event(
            "instagram_provider_state_changed",
            previousState=previous_state,
            providerState="red",
            reason=reason,
            distinctFailedSessions=len(self._recent_security_failures),
            failureWindowSeconds=window_seconds,
            cooldownSeconds=cooldown_seconds,
        )

    @staticmethod
    def _comment_failure_code(message: str) -> str:
        normalized = message.lower()
        if InstagramScrapingEngine._is_session_failure(message):
            return "session_checkpoint"
        if "429" in normalized or "rate limit" in normalized:
            return "rate_limited"
        if any(marker in normalized for marker in ("http_401", "http_403", "provider_fail")):
            return "access_denied"
        if "non_json" in normalized or "response bukan json" in normalized:
            return "malformed_response"
        if "hasil parsial tidak diterima" in normalized:
            return "unverified_empty"
        return "engine_error"

    def _log_comment_job(
        self,
        event: str,
        job_uid: str | None,
        session_id: str,
        actor: str,
        status: str,
        params: dict[str, Any],
        *,
        diagnostic: str = "",
        attempt: int = 1,
        duration_ms: int | None = None,
        result: dict[str, Any] | None = None,
        previous_session_id: str | None = None,
        failover_delay_seconds: float | None = None,
    ) -> None:
        post_url = str(params.get("post_url") or params.get("reel_url") or params.get("url") or "")
        post_kind = "reel" if "/reel/" in post_url else "post" if "/p/" in post_url else "unknown"
        post_match = re.search(r"/(?:p|reel|tv)/([A-Za-z0-9_-]+)", post_url)
        result_details = self._comment_result_diagnostics(result)
        self._log_instagram_event(
            event,
            jobUid=job_uid,
            sessionId=session_id,
            previousSessionId=previous_session_id,
            actor=actor,
            postKind=post_kind,
            shortcode=post_match.group(1) if post_match else None,
            status=status,
            attempt=attempt,
            maxAttempts=MAX_COMMENT_ACCOUNT_FAILOVERS + 1,
            failoverCount=max(0, attempt - 1),
            failoverDelaySeconds=failover_delay_seconds,
            durationMs=duration_ms,
            providerState=self._provider_state,
            activeCommentLanes=len(self._leased_comment_sessions),
            diagnostic=self._redact_diagnostic(diagnostic),
            **result_details,
        )

    def _log_instagram_event(self, event: str, **fields: Any) -> None:
        self._log_sequence += 1
        print(
            json.dumps(
                {
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "event": event,
                    "sequence": self._log_sequence,
                    **fields,
                },
                ensure_ascii=False,
                default=str,
            ),
            flush=True,
        )

    @staticmethod
    def _redact_diagnostic(value: str) -> str | None:
        if not value:
            return None
        redacted = re.sub(
            r"(?i)(sessionid|csrftoken|authorization|cookie|password|token)\s*[:=]\s*[^\s;,\]]+",
            r"\1=[REDACTED]",
            value,
        )
        return redacted[:1200]

    @staticmethod
    def _comment_result_diagnostics(result: dict[str, Any] | None) -> dict[str, Any]:
        if not isinstance(result, dict):
            return {}
        comments = result.get("comments") or result.get("items") or result.get("latestComments")
        returned = len(comments) if isinstance(comments, list) else 0
        diagnostics = result.get("comment_fetch_diagnostics")
        return {
            "success": result.get("success"),
            "method": result.get("method"),
            "returnedComments": returned,
            "declaredCommentCount": result.get("declared_comment_count"),
            "repliesCount": result.get("replies_count"),
            "fetchNote": result.get("comment_fetch_note"),
            "fetchDiagnostics": diagnostics if isinstance(diagnostics, dict) else None,
            "stopReason": result.get("stop_reason"),
            "adaptiveBatchCount": result.get("batch_count"),
            "confidenceScore": (
                result.get("comment_ranking", {}).get("confidence_score")
                if isinstance(result.get("comment_ranking"), dict)
                else None
            ),
        }

    async def _mark_comment_session_unhealthy(
        self,
        session_id: str,
        state: str = "comment_quarantined",
        *,
        activate_provider_cooldown: bool = False,
    ) -> None:
        async with self._comment_session_condition:
            self._comment_session_successes.discard(session_id)
            self._comment_session_limit = SAFE_SEARCH_SESSION_WORKERS
            self._comment_session_health[session_id] = state
            if activate_provider_cooldown:
                cooldown_seconds = self._environment_int(
                    "INSTAGRAM_GLOBAL_ACCESS_COOLDOWN_SECONDS", 300, 60, 21600,
                )
                self._activate_provider_cooldown_locked(state, cooldown_seconds)
            self._comment_session_condition.notify_all()

    def _raise_if_provider_cooling_down(self) -> None:
        remaining = self._provider_cooldown_until - time.monotonic()
        if remaining <= 0:
            previous_state = self._provider_state
            self._provider_cooldown_until = 0.0
            self._provider_cooldown_reason = ""
            if self._provider_state == "red":
                self._provider_state = "amber"
                self._log_instagram_event(
                    "instagram_provider_state_changed",
                    previousState=previous_state,
                    providerState="amber",
                    reason="provider_cooldown_elapsed",
                )
            return
        raise RuntimeError(
            "Instagram provider_cooldown aktif setelah sinyal akses bermasalah "
            f"({self._provider_cooldown_reason or 'unknown'}); coba lagi dalam "
            f"{max(1, int(remaining))} detik"
        )

    def _activate_provider_cooldown_locked(self, reason: str, cooldown_seconds: int) -> None:
        self._provider_cooldown_until = max(
            self._provider_cooldown_until,
            time.monotonic() + cooldown_seconds,
        )
        self._provider_cooldown_reason = reason
        self._provider_state = "red"

    async def _acquire_search_sessions(self, limit: int) -> list[dict[str, str]]:
        from app.application.instagram.session_cookies import cookie_session_service

        async with self._comment_session_condition:
            while True:
                self._raise_if_provider_cooling_down()
                sessions = cookie_session_service.prepare_search_sessions()
                if not sessions:
                    raise RuntimeError("Session Instagram aktif tidak tersedia untuk pencarian")
                now = time.monotonic()
                candidates: list[dict[str, str]] = []
                next_available_at: float | None = None
                for session in sessions:
                    session_id = str(session["id"])
                    if (
                        session_id in self._leased_comment_sessions
                        or session_id in self._leased_search_sessions
                    ):
                        continue
                    quarantine_until = self._comment_session_quarantine_until.get(
                        session_id, 0.0,
                    )
                    if quarantine_until > now:
                        next_available_at = (
                            quarantine_until
                            if next_available_at is None
                            else min(next_available_at, quarantine_until)
                        )
                        continue
                    available_at = self._comment_session_available_after.get(session_id, 0.0)
                    if available_at > now:
                        next_available_at = (
                            available_at
                            if next_available_at is None
                            else min(next_available_at, available_at)
                        )
                        continue
                    candidates.append(session)
                if candidates:
                    selected = candidates[: max(1, limit)]
                    self._leased_search_sessions.update(str(item["id"]) for item in selected)
                    for item in selected:
                        cookie_session_service.mark_session_used(str(item["id"]))
                    return selected
                if next_available_at is None:
                    await self._comment_session_condition.wait()
                else:
                    try:
                        await asyncio.wait_for(
                            self._comment_session_condition.wait(),
                            timeout=max(0.05, next_available_at - time.monotonic()),
                        )
                    except TimeoutError:
                        pass

    async def _release_search_sessions(self, session_ids: list[str]) -> None:
        async with self._comment_session_condition:
            now = time.monotonic()
            for session_id in session_ids:
                self._leased_search_sessions.discard(session_id)
                gap_until = now + self._session_reuse_gap_seconds()
                self._comment_session_available_after[session_id] = max(
                    self._comment_session_available_after.get(session_id, 0.0),
                    gap_until,
                )
            self._comment_session_condition.notify_all()

    async def _try_acquire_search_replacement(
        self, excluded_session_ids: set[str]
    ) -> dict[str, str] | None:
        """Lease one immediately usable spare without waiting on a failed lane."""
        from app.application.instagram.session_cookies import cookie_session_service

        async with self._comment_session_condition:
            now = time.monotonic()
            for session in cookie_session_service.prepare_search_sessions():
                session_id = str(session["id"])
                if session_id in excluded_session_ids:
                    continue
                if (
                    session_id in self._leased_comment_sessions
                    or session_id in self._leased_search_sessions
                ):
                    continue
                if self._comment_session_quarantine_until.get(session_id, 0.0) > now:
                    continue
                if self._comment_session_available_after.get(session_id, 0.0) > now:
                    continue
                self._leased_search_sessions.add(session_id)
                cookie_session_service.mark_session_used(session_id)
                return session
        return None

    async def _record_search_success(self, successful_sessions: int) -> None:
        if successful_sessions < 1:
            return
        async with self._comment_session_condition:
            self._search_success_streak += 1
            self._search_session_limit = MAX_SEARCH_SESSION_WORKERS

    async def _record_search_failure(
        self, reason: str, session_id: str | None = None
    ) -> None:
        async with self._comment_session_condition:
            self._search_success_streak = 0
            self._search_session_limit = SAFE_SEARCH_SESSION_WORKERS
            previous_state = self._provider_state
            if reason == "rate_limited":
                cooldown_seconds = self._environment_int(
                    "INSTAGRAM_GLOBAL_ACCESS_COOLDOWN_SECONDS", 300, 60, 21600,
                )
                self._provider_state = "red"
                self._activate_provider_cooldown_locked(reason, cooldown_seconds)
            elif session_id and reason in {"session_checkpoint", "access_denied"}:
                self._provider_state = "amber"
                self._record_provider_security_failure_locked(session_id, reason)
            else:
                self._provider_state = "amber"
            self._log_instagram_event(
                "instagram_search_access_failure",
                sessionId=session_id,
                reason=reason,
                previousState=previous_state,
                providerState=self._provider_state,
                distinctSecurityFailures=len(self._recent_security_failures),
            )
            self._comment_session_condition.notify_all()

    @staticmethod
    def _search_failure_code(message: str) -> str | None:
        normalized = message.lower()
        if InstagramScrapingEngine._is_session_failure(message):
            return "session_checkpoint"
        if "429" in normalized or "rate limit" in normalized:
            return "rate_limited"
        if any(marker in normalized for marker in ("http_401", "http_403", "unauthorized")):
            return "access_denied"
        if "non_json" in normalized:
            return "malformed_response"
        return None

    @staticmethod
    def _session_reuse_gap_seconds() -> float:
        legacy_minimum = os.getenv("INSTAGRAM_COMMENT_SESSION_GAP_MIN_SECONDS", "90")
        legacy_maximum = os.getenv("INSTAGRAM_COMMENT_SESSION_GAP_MAX_SECONDS", "180")
        try:
            minimum = max(
                0.0,
                float(os.getenv("INSTAGRAM_SESSION_GAP_MIN_SECONDS", legacy_minimum)),
            )
        except (TypeError, ValueError):
            minimum = 90.0
        try:
            maximum = max(
                0.0,
                float(os.getenv("INSTAGRAM_SESSION_GAP_MAX_SECONDS", legacy_maximum)),
            )
        except (TypeError, ValueError):
            maximum = 180.0
        lower, upper = sorted((minimum, maximum))
        return random.uniform(lower, upper)

    @staticmethod
    def _random_seconds(
        minimum_name: str,
        minimum_default: float,
        maximum_name: str,
        maximum_default: float,
    ) -> float:
        try:
            minimum = max(0.0, float(os.getenv(minimum_name, str(minimum_default))))
        except (TypeError, ValueError):
            minimum = minimum_default
        try:
            maximum = max(0.0, float(os.getenv(maximum_name, str(maximum_default))))
        except (TypeError, ValueError):
            maximum = maximum_default
        lower, upper = sorted((minimum, maximum))
        return random.uniform(lower, upper)

    async def _run_persistent_comment_process(
        self,
        session: dict[str, str],
        actor: str,
        params: dict[str, Any],
        *,
        job_uid: str | None,
    ) -> dict[str, Any]:
        key = job_uid or f"instagram-comment-{uuid.uuid4()}"
        worker = self._ensure_comment_worker(session)
        process: BaseProcess = worker["process"]
        task_queue = worker["task_queue"]
        result_queue = worker["result_queue"]
        with self._process_lock:
            self._active_processes[key] = process
        try:
            await asyncio.to_thread(task_queue.put, (key, actor, params), True, 5)
            while True:
                try:
                    result_key, outcome, payload = await asyncio.to_thread(
                        result_queue.get, True, 0.1
                    )
                except Empty:
                    if not process.is_alive():
                        raise RuntimeError(
                            f"Instagram persistent comment worker stopped unexpectedly "
                            f"(exit {process.exitcode})"
                        )
                    continue
                if result_key != key:
                    raise RuntimeError(
                        "Instagram persistent comment worker returned an unexpected job result"
                    )
                if outcome == "error":
                    raise RuntimeError(str(payload))
                return payload
        except asyncio.CancelledError:
            await self._terminate_process(key, process)
            raise
        finally:
            with self._process_lock:
                if self._active_processes.get(key) is process:
                    self._active_processes.pop(key, None)

    def _ensure_comment_worker(self, session: dict[str, str]) -> dict[str, Any]:
        import multiprocessing

        session_id = str(session["id"])
        with self._comment_worker_lock:
            existing = self._comment_workers.get(session_id)
            if existing and existing["process"].is_alive():
                return existing
            if existing:
                self._close_worker_queues(existing)
                self._comment_workers.pop(session_id, None)

            context: BaseContext = multiprocessing.get_context("spawn")
            task_queue = context.Queue(maxsize=1)
            result_queue = context.Queue(maxsize=1)
            process = context.Process(
                target=_run_persistent_comment_worker,
                args=(session_id, str(session["path"]), task_queue, result_queue),
                name=f"instagram-comment-lane-{session_id}",
                daemon=True,
            )
            process.start()
            worker = {
                "process": process,
                "task_queue": task_queue,
                "result_queue": result_queue,
            }
            self._comment_workers[session_id] = worker
            return worker

    @staticmethod
    def _close_worker_queues(worker: dict[str, Any]) -> None:
        for key in ("task_queue", "result_queue"):
            queue = worker.get(key)
            if queue is None:
                continue
            try:
                queue.cancel_join_thread()
                queue.close()
            except (OSError, ValueError):
                pass

    async def _run_process(
        self,
        actor: str,
        params: dict[str, Any],
        *,
        job_uid: str | None = None,
    ) -> dict[str, Any]:
        # Scraper lama memakai Playwright sinkron. Future executor tidak dapat
        # menghentikan thread yang sudah berjalan, sehingga cancel sebelumnya
        # hanya mengubah status DB dan browser tetap hidup. Proses terisolasi
        # dapat dihentikan beserta Chromium-nya tanpa merusak worker API.
        import multiprocessing

        key = job_uid or f"instagram-run-{uuid.uuid4()}"
        context: BaseContext = multiprocessing.get_context("spawn")
        result_queue = context.Queue(maxsize=1)
        process = context.Process(
            target=_run_isolated,
            args=(actor, params, result_queue),
            name=f"instagram-job-{key}",
            daemon=True,
        )
        with self._process_lock:
            self._active_processes[key] = process
        try:
            process.start()
            while True:
                try:
                    # Baca queue sebelum join. Hasil scraping bisa besar dan
                    # child akan menunggu feeder queue selesai; join lebih dulu
                    # dapat membuat parent-child saling menunggu (deadlock).
                    outcome, payload = await asyncio.to_thread(result_queue.get, True, 0.1)
                    break
                except Empty:
                    if not process.is_alive():
                        raise RuntimeError(
                            f"Instagram scraper process stopped unexpectedly (exit {process.exitcode})"
                        )
            await asyncio.to_thread(process.join, 5)
            if process.is_alive():
                raise RuntimeError("Instagram scraper process did not exit after returning its result")
            if outcome == "error":
                raise RuntimeError(str(payload))
            return payload
        except asyncio.CancelledError:
            await self._terminate_process(key, process)
            raise
        finally:
            if process.is_alive():
                await self._terminate_process(key, process)
            with self._process_lock:
                if self._active_processes.get(key) is process:
                    self._active_processes.pop(key, None)
            result_queue.close()
            result_queue.join_thread()

    async def cancel(self, job_uid: str) -> bool:
        with self._process_lock:
            processes = [
                (key, process)
                for key, process in self._active_processes.items()
                if key == job_uid or key.startswith(f"{job_uid}:lane-")
            ]
        if not processes:
            return False
        await asyncio.gather(
            *(self._terminate_process(key, process) for key, process in processes)
        )
        return True

    async def _run_serial_search_with_failover(
        self,
        actor: str,
        params: dict[str, Any],
        *,
        job_uid: str | None,
    ) -> dict[str, Any]:
        from app.application.instagram.session_cookies import cookie_session_service

        sessions = await self._acquire_search_sessions(MAX_COMMENT_ACCOUNT_FAILOVERS + 1)
        if not sessions:
            raise RuntimeError("Session Instagram aktif tidak tersedia untuk pencarian")

        errors: list[str] = []
        try:
            for index, session in enumerate(sessions):
                lane_params = dict(params)
                lane_params["session_concurrency"] = 1
                lane_params["use_all_sessions"] = False
                lane_params["_session_file"] = session["path"]
                lane_params["_session_lane"] = session["id"]
                lane_key = f"{job_uid or 'instagram-search'}:failover-{index + 1}"
                try:
                    result = await self._run_process(
                        actor,
                        lane_params,
                        job_uid=lane_key,
                    )
                    cookie_session_service.mark_search_session_verified(
                        session["id"],
                        "Lane pencarian Instagram berhasil.",
                    )
                    await self._record_search_success(1)
                    output = dict(result)
                    output["session_failover"] = {
                        "mode": "serial",
                        "attempted_sessions": index + 1,
                        "available_sessions": len(sessions),
                    }
                    return output
                except BaseException as exc:
                    message = str(exc)
                    errors.append(message)
                    if not self._is_session_failure(message):
                        raise
                    cookie_session_service.mark_search_session_blocked(session["id"], message)

            raise RuntimeError(errors[-1] if errors else "Semua session Instagram gagal")
        finally:
            await self._release_search_sessions([str(item["id"]) for item in sessions])

    async def _run_parallel_search(
        self,
        actor: str,
        params: dict[str, Any],
        *,
        job_uid: str | None,
        concurrency: int | None = None,
        use_all_sessions: bool = False,
    ) -> dict[str, Any]:
        from app.application.instagram.session_cookies import cookie_session_service

        # Post discovery starts with one healthy account and can promote to two,
        # never beyond two active Instagram accounts.
        # `use_all_sessions` is intentionally ignored for backward safety.
        _ = use_all_sessions
        worker_limit = max(
            1,
            min(self._search_session_limit, int(concurrency or self._search_session_limit)),
        )
        sessions = await self._acquire_search_sessions(worker_limit)
        if not sessions:
            raise RuntimeError("Session Instagram aktif tidak tersedia untuk pencarian")

        requested_total = self._bounded_int(
            params.get("max_posts"), default=60, minimum=1, maximum=500
        )
        lane_count = len(sessions)
        base_quota, remainder = divmod(requested_total, lane_count)
        lane_quotas = [
            base_quota + (1 if index < remainder else 0)
            for index in range(lane_count)
        ]
        aggregate_limit = requested_total
        expanded = [
            str(value).strip()
            for value in (params.get("expanded_terms") or [])
            if str(value).strip()
        ]
        calls: list[tuple[str, str, dict[str, Any]]] = []
        for index, session in enumerate(sessions):
            lane_quota = lane_quotas[index]
            lane_actor = actor
            lane_params = dict(params)
            lane_params["session_concurrency"] = 1
            lane_params["use_all_sessions"] = False
            lane_params["max_posts"] = lane_quota
            lane_params["issue_requested_results"] = lane_quota
            lane_params["_session_file"] = session["path"]
            lane_params["_session_lane"] = session["id"]
            lane_params["_session_lane_index"] = index
            if actor == "hashtag_search" and index > 0:
                lane_actor = "keyword_search"
                lane_params["keyword"] = str(
                    (expanded[index - 1] if index - 1 < len(expanded) else None)
                    or params.get("dataset_keyword")
                    or params.get("keyword")
                    or params.get("hashtag")
                    or ""
                ).strip()
            elif actor == "keyword_search" and index < len(expanded):
                lane_params["keyword"] = expanded[index]
            calls.append((session["id"], lane_actor, lane_params))

        async def run_lane(
            index: int,
            lane_actor: str,
            lane_params: dict[str, Any],
        ) -> dict[str, Any]:
            return await self._run_process(
                lane_actor,
                lane_params,
                job_uid=f"{job_uid or 'instagram-search'}:lane-{index + 1}",
            )

        leased_session_ids = [str(item["id"]) for item in sessions]
        try:
            outcomes = await asyncio.gather(
                *(
                    run_lane(index, lane_actor, lane_params)
                    for index, (_, lane_actor, lane_params) in enumerate(calls)
                ),
                return_exceptions=True,
            )
            successful: list[dict[str, Any]] = []
            errors: list[str] = []
            access_failures: list[str] = []
            access_failure_sessions: list[str] = []
            attempted_session_ids = {session_id for session_id, _, _ in calls}
            for lane_index, ((session_id, lane_actor, lane_params), outcome) in enumerate(
                zip(calls, outcomes)
            ):
                if isinstance(outcome, BaseException):
                    message = str(outcome)
                    errors.append(message)
                    failure_code = self._search_failure_code(message)
                    if failure_code:
                        access_failures.append(failure_code)
                        access_failure_sessions.append(session_id)
                    if self._is_session_failure(message) or failure_code in {
                        "session_checkpoint",
                        "access_denied",
                    }:
                        cookie_session_service.mark_search_session_blocked(session_id, message)
                        self._log_instagram_event(
                            "instagram_search_session_quarantined",
                            jobUid=job_uid,
                            sessionId=session_id,
                            actor=lane_actor,
                            failureCode=failure_code or "session_checkpoint",
                            diagnostic=self._redact_diagnostic(message),
                        )
                        await self._release_search_sessions([session_id])
                        replacement = await self._try_acquire_search_replacement(
                            attempted_session_ids
                        )
                        if replacement is not None:
                            replacement_id = str(replacement["id"])
                            attempted_session_ids.add(replacement_id)
                            leased_session_ids.append(replacement_id)
                            retry_params = dict(lane_params)
                            retry_params["_session_file"] = replacement["path"]
                            retry_params["_session_lane"] = replacement_id
                            try:
                                retry_result = await self._run_process(
                                    lane_actor,
                                    retry_params,
                                    job_uid=(
                                        f"{job_uid or 'instagram-search'}:"
                                        f"lane-{lane_index + 1}-failover"
                                    ),
                                )
                            except BaseException as retry_exc:
                                retry_message = str(retry_exc)
                                errors.append(retry_message)
                                retry_failure = self._search_failure_code(retry_message)
                                if retry_failure:
                                    access_failures.append(retry_failure)
                                    access_failure_sessions.append(replacement_id)
                                if self._is_session_failure(retry_message) or retry_failure in {
                                    "session_checkpoint",
                                    "access_denied",
                                }:
                                    cookie_session_service.mark_search_session_blocked(
                                        replacement_id, retry_message
                                    )
                                    self._log_instagram_event(
                                        "instagram_search_failover_failed",
                                        jobUid=job_uid,
                                        sessionId=replacement_id,
                                        previousSessionId=session_id,
                                        actor=lane_actor,
                                        failureCode=retry_failure or "session_checkpoint",
                                        diagnostic=self._redact_diagnostic(retry_message),
                                    )
                            else:
                                successful.append(retry_result)
                                cookie_session_service.mark_search_session_verified(
                                    replacement_id,
                                    "Lane pencarian Instagram berhasil setelah failover.",
                                )
                                self._log_instagram_event(
                                    "instagram_search_failover_completed",
                                    jobUid=job_uid,
                                    sessionId=replacement_id,
                                    previousSessionId=session_id,
                                    actor=lane_actor,
                                    returnedPosts=len(retry_result.get("posts") or []),
                                )
                else:
                    successful.append(outcome)
                    cookie_session_service.mark_search_session_verified(
                        session_id,
                        "Lane pencarian Instagram berhasil.",
                    )
            if access_failures:
                recorded: set[tuple[str, str | None]] = set()
                for failure_code, failed_session_id in zip(
                    access_failures, access_failure_sessions
                ):
                    key = (failure_code, failed_session_id)
                    if key in recorded:
                        continue
                    recorded.add(key)
                    await self._record_search_failure(failure_code, failed_session_id)
            elif successful and not errors:
                await self._record_search_success(len(successful))
            if not successful:
                raise RuntimeError(errors[-1] if errors else "Semua session Instagram gagal")
            return self._merge_parallel_search_results(
                successful,
                aggregate_limit,
                len(sessions),
                errors,
                len(sessions),
                max(lane_quotas),
                lane_quotas,
            )
        finally:
            await self._release_search_sessions(
                list(dict.fromkeys(leased_session_ids))
            )

    @staticmethod
    def _is_session_failure(message: str) -> bool:
        normalized = message.lower()
        return any(
            marker in normalized
            for marker in (
                "challenge",
                "checkpoint",
                "scraping_warning",
                "scraping warning",
                "risky_contactpoint",
                "risky contactpoint",
                "feedback_required",
                "login required",
                "redirect ke login",
                "session expired",
                "session ditolak",
                "session instagram ditolak",
                "sesi ditolak",
                "session_challenged",
            )
        )

    @staticmethod
    def _merge_parallel_search_results(
        results: list[dict[str, Any]],
        limit: int,
        lanes: int,
        errors: list[str],
        max_concurrent_lanes: int | None = None,
        per_session_limit: int | None = None,
        per_session_limits: list[int] | None = None,
    ) -> dict[str, Any]:
        merged = dict(results[0])
        items: list[dict[str, Any]] = []
        seen: set[str] = set()
        for result in results:
            candidates = result.get("posts") or result.get("items") or result.get("results") or []
            for item in candidates if isinstance(candidates, list) else []:
                if not isinstance(item, dict):
                    continue
                identity = str(
                    item.get("post_id")
                    or item.get("id")
                    or item.get("shortcode")
                    or item.get("url")
                    or ""
                )
                if identity and identity in seen:
                    continue
                if identity:
                    seen.add(identity)
                items.append(item)
                if len(items) >= limit:
                    break
            if len(items) >= limit:
                break
        merged["posts"] = items
        merged["total_fetched"] = len(items)
        merged["session_parallel"] = {
            "requested_lanes": lanes,
            "successful_lanes": len(results),
            "failed_lanes": len(errors),
            "max_concurrent_lanes": max_concurrent_lanes or lanes,
            "per_session_limit": per_session_limit or limit,
            "per_session_limits": per_session_limits or [per_session_limit or limit],
            "aggregate_candidate_limit": limit,
        }
        return merged

    @staticmethod
    def _apply_dedupe_contract(
        result: dict[str, Any], params: dict[str, Any]
    ) -> dict[str, Any]:
        if not isinstance(result, dict):
            return result
        candidates = result.get("posts") or result.get("items") or result.get("results")
        if not isinstance(candidates, list):
            return result
        excluded = {
            str(value).strip()
            for value in (params.get("exclude_post_ids") or [])[:1000]
            if str(value).strip()
        }
        seen = set(excluded)
        unique: list[dict[str, Any]] = []
        duplicate_skipped = 0
        for item in candidates:
            if not isinstance(item, dict):
                continue
            identity = str(
                item.get("post_id")
                or item.get("media_id")
                or item.get("id")
                or item.get("shortcode")
                or item.get("url")
                or ""
            ).strip()
            if identity and identity in seen:
                duplicate_skipped += 1
                continue
            if identity:
                seen.add(identity)
            unique.append(item)
        output = dict(result)
        output["posts"] = unique
        output["total_fetched"] = len(unique)
        requested_new = max(0, int(params.get("new_candidate_target") or 0))
        output["dedupeDiagnostics"] = {
            "targetUnique": max(1, int(params.get("unique_candidate_target") or 300)),
            "newCandidateTarget": requested_new,
            "newCandidates": len(unique),
            "duplicateSkipped": duplicate_skipped,
            "excludedCount": len(excluded),
            "continuation": params.get("continuation") or {},
            "stopReason": (
                "target_reached"
                if requested_new == 0 or len(unique) >= requested_new
                else "source_exhausted"
            ),
        }
        return output

    async def _terminate_process(self, job_uid: str, process: BaseProcess) -> None:
        if process.is_alive():
            self._signal_process_tree(process, force=False)
            await asyncio.to_thread(process.join, 5)
        if process.is_alive():
            self._signal_process_tree(process, force=True)
            await asyncio.to_thread(process.join, 5)
        with self._process_lock:
            if self._active_processes.get(job_uid) is process:
                self._active_processes.pop(job_uid, None)
        self._discard_comment_worker(process)

    def _discard_comment_worker(self, process: BaseProcess) -> None:
        with self._comment_worker_lock:
            matching = [
                session_id
                for session_id, worker in self._comment_workers.items()
                if worker.get("process") is process
            ]
            for session_id in matching:
                worker = self._comment_workers.pop(session_id)
                self._close_worker_queues(worker)

    def _signal_process_tree(self, process: BaseProcess, *, force: bool) -> None:
        # Child membuat process group sendiri di Linux (target VPS). Membunuh
        # group ikut membersihkan Node/Chromium keturunan Playwright, bukan hanya
        # proses Python yang dapat meninggalkan browser orphan.
        if os.name == "posix" and process.pid:
            try:
                group_id = os.getpgid(process.pid)
                if group_id == process.pid:
                    os.killpg(group_id, signal.SIGKILL if force else signal.SIGTERM)
                    return
            except (ProcessLookupError, PermissionError):
                return
        if force:
            process.kill()
        else:
            process.terminate()

    async def shutdown(self) -> None:
        if self._shutting_down:
            return
        self._shutting_down = True
        if self._idle_timer:
            self._idle_timer.cancel()
            self._idle_timer = None
        with self._process_lock:
            active = list(self._active_processes.items())
        with self._comment_worker_lock:
            workers = list(self._comment_workers.items())
        processes: dict[int, tuple[str, BaseProcess]] = {
            id(process): (job_uid, process) for job_uid, process in active
        }
        for session_id, worker in workers:
            process = worker["process"]
            processes.setdefault(id(process), (f"comment-worker:{session_id}", process))
        for job_uid, process in processes.values():
            await self._terminate_process(job_uid, process)
        loop = asyncio.get_running_loop()
        await loop.run_in_executor(self._executor, self._close_comment_scraper, "application shutdown")
        self._executor.shutdown(wait=True, cancel_futures=True)

    def session_health(self) -> dict[str, Any]:
        now = time.monotonic()
        with self._comment_worker_lock:
            persistent_workers = sum(
                1 for worker in self._comment_workers.values() if worker["process"].is_alive()
            )
        return {
            "state": self._session_state,
            "message": self._session_message,
            "persistent": True,
            "logged_in": self._session_state == "logged_in",
            "jobs_since_refresh": self._session_jobs,
            "age_seconds": round(now - self._session_created_at, 1) if self._session_created_at else 0,
            "idle_seconds": round(now - self._session_last_used_at, 1) if self._session_last_used_at else 0,
            "persistent_workers": persistent_workers,
        }

    def _run_sync(self, actor: str, params: dict[str, Any]) -> dict[str, Any]:
        engine_dir = Path(get_settings().instagram_engine_dir).resolve()
        if not engine_dir.exists():
            return self._placeholder(actor, params, reason=f"Engine dir not found: {engine_dir}")

        old_cwd = os.getcwd()
        if str(engine_dir) not in sys.path:
            sys.path.insert(0, str(engine_dir))
        os.chdir(engine_dir)
        try:
            with self._fast_scraper_env():
                if actor not in self._COMMENT_ACTORS:
                    # Legacy actors may use the same Chrome profile. Release the
                    # persistent comment browser first to prevent profile locks.
                    self._close_comment_scraper(f"switch to actor {actor}")

                if actor == "profile_summary":
                    from profile_scraper import InstagramProfileScraper

                    username = self._normalize_username(params.get("username"))
                    with InstagramProfileScraper() as scraper:
                        return scraper.scrape_profile(username)

                if actor == "profile_posts":
                    from profile_scraper import InstagramProfileScraper

                    username = self._normalize_username(params.get("username"))
                    max_posts = self._bounded_int(params.get("max_posts"), default=24, minimum=1, maximum=500)
                    include_comments = self._truthy(params.get("include_comments"), default=False)
                    max_comments = self._bounded_int(params.get("max_comments_per_post"), default=10, minimum=0, maximum=100)
                    max_replies = self._bounded_int(params.get("max_replies_per_comment"), default=5, minimum=0, maximum=50)
                    date_from, date_to = self._date_range(params)
                    with InstagramProfileScraper() as scraper:
                        return scraper.scrape_profile_posts(
                            username,
                            date_from=date_from,
                            date_to=date_to,
                            max_posts=max_posts,
                            include_comments=include_comments,
                            max_comments_per_post=max_comments,
                            max_replies_per_comment=max_replies,
                        )

                if actor == "hashtag_search":
                    from search_scraper import InstagramSearchScraper

                    hashtag = str(params.get("hashtag") or "").strip().lstrip("#")
                    max_posts = self._bounded_int(params.get("max_posts"), default=60, minimum=1, maximum=500)
                    recent_pages = self._bounded_int(
                        params.get("recent_pages"),
                        default=2 if max_posts <= 100 else 5,
                        minimum=1,
                        maximum=8,
                    )
                    include_top = self._truthy(params.get("include_top"), default=True)
                    include_recent = self._truthy(params.get("include_recent"), default=True)
                    with InstagramSearchScraper() as scraper:
                        return scraper.search_hashtag(
                            hashtag,
                            max_posts=max_posts,
                            include_top=include_top,
                            include_recent=include_recent,
                            recent_pages=recent_pages,
                        )

                if actor == "keyword_search":
                    from search_scraper import InstagramSearchScraper

                    keyword = str(params.get("keyword") or "").strip()
                    max_posts = self._bounded_int(params.get("max_posts"), default=60, minimum=1, maximum=500)
                    result_limit = self._bounded_int(
                        params.get("issue_requested_results"),
                        default=max_posts,
                        minimum=1,
                        maximum=max_posts,
                    )
                    date_from, date_to = self._date_range(params)
                    media_only = self._truthy(params.get("media_only"), default=False)
                    preserve_unfiltered = self._truthy(
                        params.get("preserve_unfiltered"), default=False
                    )
                    official_media_accounts = params.get("official_media_accounts")
                    if not isinstance(official_media_accounts, list):
                        official_media_accounts = []
                    with InstagramSearchScraper() as scraper:
                        return scraper.search_keyword(
                            keyword,
                            max_posts=max_posts,
                            date_from=date_from,
                            date_to=date_to,
                            media_only=media_only,
                            official_media_accounts=official_media_accounts,
                            result_limit=result_limit,
                            preserve_unfiltered=preserve_unfiltered,
                        )

                if actor in {"post_stats", "reels_stats"}:
                    from scraper_post import InstagramScraperV16

                    post_url = self._normalize_instagram_url(
                        params.get("post_url") or params.get("reel_url") or params.get("url")
                    )
                    with InstagramScraperV16() as scraper:
                        return scraper.scrape_post_unified(
                            post_url,
                            max_comments=1,
                            include_replies=False,
                            scrape_likers=False,
                            max_likers=0,
                            page_delay_min=0.8,
                            page_delay_max=1.4,
                        )

                if actor in self._COMMENT_ACTORS:
                    post_url = self._normalize_instagram_url(
                        params.get("post_url") or params.get("reel_url") or params.get("url")
                    )
                    max_comments = self._bounded_int(params.get("max_comments"), default=80, minimum=1, maximum=1000)
                    max_replies = self._bounded_int(params.get("max_replies_per_comment"), default=20, minimum=0, maximum=100)
                    include_replies = actor in {"post_comments", "post_comments_with_replies", "reels_comments_with_replies"}
                    adaptive = self._truthy(params.get("adaptive"), default=False)
                    batch_size = self._bounded_int(
                        params.get("batch_size"), default=20, minimum=20, maximum=20
                    )
                    confidence_threshold = self._bounded_float(
                        params.get("confidence_threshold"),
                        default=0.92,
                        minimum=0.5,
                        maximum=1.0,
                    )
                    expected_comments = self._bounded_int(
                        params.get("expected_comment_count"),
                        default=0,
                        minimum=0,
                        maximum=2_147_483_647,
                    )
                    allow_partial_results = self._truthy(
                        params.get("allow_partial_results"), default=False
                    )
                    exhaustive_fallback = self._truthy(
                        params.get("exhaustive_fallback"), default=False
                    )
                    scraper = self._persistent_comment_scraper()
                    try:
                        if adaptive:
                            result = scraper.scrape_adaptive_comments(
                                post_url,
                                batch_size=batch_size,
                                max_total=max_comments,
                                confidence_threshold=confidence_threshold,
                                include_replies=include_replies,
                                max_replies_per_comment=max_replies,
                            )
                            # The final scheduler recovery uses the independent
                            # full-post path when the adaptive endpoint still
                            # cannot assemble Top 10. Keep whichever valid path
                            # returns more comments, then allow a non-empty
                            # partial set only after every normal retry ran.
                            if exhaustive_fallback and self._comment_coverage_shortfall(
                                result, expected_comments
                            ):
                                fallback_result = scraper.scrape_post_comments(
                                    post_url,
                                    max_comments,
                                    include_replies=include_replies,
                                    max_replies_per_comment=max_replies,
                                )
                                if self._returned_comment_count(
                                    fallback_result
                                ) > self._returned_comment_count(result):
                                    result = fallback_result
                        else:
                            result = scraper.scrape_post_comments(
                                post_url,
                                max_comments,
                                include_replies=include_replies,
                                max_replies_per_comment=max_replies,
                            )
                        if isinstance(result, dict) and result.get("success") is False:
                            raise RuntimeError(str(result.get("error") or "Instagram comment scraper failed"))
                        self._validate_comment_coverage(
                            result,
                            expected_comments,
                            allow_partial_results=allow_partial_results,
                        )
                        self._session_last_used_at = time.monotonic()
                        self._session_jobs += 1
                        self._session_state = "logged_in"
                        self._session_message = "Authenticated browser reused successfully"
                        self._schedule_idle_close()
                        return result
                    except BaseException as exc:
                        message = str(exc)
                        if self._is_session_failure(message) or not self._comment_session_healthy():
                            self._session_state = "unhealthy"
                            self._session_message = f"Persistent session reset after error: {exc}"
                            self._close_comment_scraper("comment scrape failure")
                        else:
                            # Coverage/empty-result errors do not prove that the
                            # authenticated browser is unhealthy. Keep it alive
                            # so the next post reuses the same natural session.
                            self._session_state = "logged_in"
                            self._session_message = f"Browser retained after job error: {exc}"
                            self._session_last_used_at = time.monotonic()
                        if isinstance(exc, Exception):
                            raise
                        raise RuntimeError(str(exc)) from exc

                if actor == "post_likes":
                    from scraper_post import InstagramScraperV16

                    post_url = self._normalize_instagram_url(params.get("post_url") or params.get("url"))
                    max_likes = self._bounded_int(params.get("max_likes"), default=1000, minimum=1, maximum=10000)
                    aggressive_likers = self._truthy(params.get("aggressive_likers"), default=False)
                    with InstagramScraperV16() as scraper:
                        return scraper.scrape_post_likers(
                            post_url,
                            max_likers=max_likes,
                            aggressive_likers=aggressive_likers,
                        )

            return self._placeholder(actor, params, reason="Actor adapter is not implemented yet")
        finally:
            os.chdir(old_cwd)

    def _persistent_comment_scraper(self) -> Any:
        if self._idle_timer:
            self._idle_timer.cancel()
            self._idle_timer = None
        if self._comment_scraper is not None and self._session_must_refresh():
            self._close_comment_scraper("session lifecycle refresh")
        if self._comment_scraper is not None and not self._comment_session_healthy():
            self._close_comment_scraper("health check failed")
        if self._comment_scraper is None:
            from scraper_post import InstagramScraperV16

            self._session_state = "starting"
            self._session_message = "Opening authenticated persistent browser"
            scraper = InstagramScraperV16()
            try:
                scraper.initialize_browser()
            except BaseException as exc:
                scraper.close()
                self._session_state = "unhealthy"
                self._session_message = f"Instagram authentication health check failed: {exc}"
                if isinstance(exc, Exception):
                    raise
                raise RuntimeError(str(exc)) from exc
            self._comment_scraper = scraper
            now = time.monotonic()
            self._session_created_at = now
            self._session_last_used_at = now
            self._session_jobs = 0
            self._session_state = "logged_in"
            self._session_message = "Authenticated persistent browser is healthy"
        return self._comment_scraper

    def _comment_session_healthy(self) -> bool:
        scraper = self._comment_scraper
        if scraper is None or scraper.context is None or scraper.page is None:
            return False
        try:
            if scraper.page.is_closed():
                return False
            url = str(scraper.page.url or "").lower()
            if any(marker in url for marker in ("/accounts/login", "/challenge", "/checkpoint")):
                return False
            return bool(scraper.page.evaluate("() => Boolean(document && document.body)"))
        except Exception:
            return False

    def _session_must_refresh(self) -> bool:
        now = time.monotonic()
        max_age = self._environment_int("INSTAGRAM_SESSION_MAX_AGE_SECONDS", 3600, 300, 21600)
        max_jobs = self._environment_int("INSTAGRAM_SESSION_MAX_JOBS", 40, 1, 200)
        return bool(self._session_created_at and now - self._session_created_at >= max_age) or self._session_jobs >= max_jobs

    def _schedule_idle_close(self) -> None:
        if self._idle_timer:
            self._idle_timer.cancel()
            self._idle_timer = None
        if os.getenv("INSTAGRAM_PERSISTENT_LANE_WORKER", "false").lower() == "true":
            # The lane worker performs this check in its own Playwright thread.
            # A Timer callback would close the sync browser from another thread.
            return
        idle_seconds = self._environment_int("INSTAGRAM_SESSION_IDLE_SECONDS", 600, 60, 3600)

        def submit_close() -> None:
            if self._shutting_down:
                return
            try:
                self._executor.submit(self._expire_idle_session, idle_seconds)
            except RuntimeError:
                return

        self._idle_timer = Timer(idle_seconds, submit_close)
        self._idle_timer.daemon = True
        self._idle_timer.start()

    def _expire_idle_session(self, idle_seconds: int) -> None:
        if self._session_last_used_at and time.monotonic() - self._session_last_used_at >= idle_seconds:
            self._close_comment_scraper("idle timeout")

    def _close_comment_scraper(self, reason: str) -> None:
        if self._idle_timer:
            self._idle_timer.cancel()
            self._idle_timer = None
        scraper = self._comment_scraper
        self._comment_scraper = None
        if scraper is not None:
            try:
                scraper.close()
            except Exception:
                pass
        self._session_created_at = 0.0
        self._session_last_used_at = 0.0
        self._session_jobs = 0
        self._session_state = "unhealthy" if reason == "comment scrape failure" else "stopped"
        self._session_message = f"Persistent session closed: {reason}"

    def _environment_int(self, name: str, default: int, minimum: int, maximum: int) -> int:
        try:
            value = int(os.getenv(name, str(default)))
        except (TypeError, ValueError):
            value = default
        return max(minimum, min(value, maximum))

    @contextmanager
    def _fast_scraper_env(self):
        session_file = str(
            Path(
                os.getenv("SESSION_FILE")
                or get_settings().instagram_session_file
            ).resolve()
        )
        fast_values = {
            # Safe mode: retain randomized warm-up and navigation pauses. The
            # prior forced fast mode generated highly repetitive request bursts.
            "IG_SKIP_WARMUP": "false",
            "IG_FAST_SEARCH": "false",
            "IG_FAST_POST": "false",
            "SESSION_FILE": session_file,
            "SESSION_DIR": str(Path(session_file).parent),
            "SEARCH_PROFILE_DIR": os.getenv("SEARCH_PROFILE_DIR", "chrome_profile_search"),
        }
        old_values = {key: os.environ.get(key) for key in fast_values}
        os.environ.update(fast_values)
        try:
            yield
        finally:
            for key, value in old_values.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value

    def _bounded_int(self, raw: Any, *, default: int, minimum: int, maximum: int) -> int:
        try:
            value = int(raw)
        except (TypeError, ValueError):
            value = default
        return max(minimum, min(value, maximum))

    @staticmethod
    def _returned_comment_count(result: Any) -> int:
        if not isinstance(result, dict):
            return 0
        comments = result.get("comments") or result.get("items") or result.get("latestComments")
        return len(comments) if isinstance(comments, list) else 0

    @staticmethod
    def _comment_coverage_shortfall(result: Any, expected_comments: int = 0) -> bool:
        if not isinstance(result, dict):
            return True
        returned = InstagramScrapingEngine._returned_comment_count(result)
        try:
            declared = max(0, int(result.get("declared_comment_count") or 0))
        except (TypeError, ValueError):
            declared = 0
        required = min(10, max(0, expected_comments, declared))
        return required > 0 and returned < required

    @staticmethod
    def _validate_comment_coverage(
        result: Any,
        expected_comments: int = 0,
        *,
        allow_partial_results: bool = False,
    ) -> None:
        """Reject a false-success response when a post is known to have comments.

        The adaptive scraper returns only its ranked, quality-checked candidates.
        A completed scheduler job therefore needs up to ten candidates whenever
        the search result or post metadata says that at least ten comments exist.
        Raising the standard transient message lets the API redispatch the actor
        with a fresh browser/session instead of publishing an empty report card.
        """
        if not isinstance(result, dict):
            raise RuntimeError("Instagram comment endpoint returned an invalid payload")
        returned = InstagramScrapingEngine._returned_comment_count(result)
        declared_raw = result.get("declared_comment_count")
        try:
            declared = max(0, int(declared_raw or 0))
        except (TypeError, ValueError):
            declared = 0
        known_total = max(0, expected_comments, declared)
        required = min(10, known_total)
        if allow_partial_results and returned > 0:
            return
        if required > 0 and returned < required:
            raise RuntimeError(
                "Endpoint komentar Instagram hanya mengembalikan "
                f"{returned}/{required} kandidat Top 10 sementara posting memiliki "
                f"{known_total} komentar; hasil parsial tidak diterima"
            )

    def _bounded_float(
        self,
        raw: Any,
        *,
        default: float,
        minimum: float,
        maximum: float,
    ) -> float:
        try:
            value = float(raw)
        except (TypeError, ValueError):
            value = default
        return max(minimum, min(value, maximum))

    def _truthy(self, raw: Any, *, default: bool) -> bool:
        if raw is None:
            return default
        if isinstance(raw, bool):
            return raw
        return str(raw).strip().lower() in {"1", "true", "yes", "y", "on"}

    def _date_range(self, params: dict[str, Any]) -> tuple[str, str]:
        date_from = str(params.get("date_from") or params.get("dateFrom") or "").strip()
        date_to = str(params.get("date_to") or params.get("dateTo") or "").strip()
        if str(params.get("collection_window") or "").strip().lower() == "all_available":
            return date_from or "2000-01-01", date_to or datetime.now(timezone.utc).date().isoformat()
        lookback_days = self._bounded_int(
            params.get("lookback_days") or params.get("lookbackDays"),
            default=30,
            minimum=1,
            maximum=365,
        )
        today = datetime.now(timezone.utc).date()
        if not date_to:
            date_to = today.isoformat()
        if not date_from:
            date_from = (today - timedelta(days=lookback_days - 1)).isoformat()
        return date_from, date_to

    def _normalize_username(self, raw: Any) -> str:
        value = str(raw or "").strip()
        if not value:
            return ""
        value = value.split("?", 1)[0].split("#", 1)[0].rstrip("/")
        if "instagram.com" in value.lower():
            parsed = urlparse(value if re.match(r"^https?://", value, re.I) else f"https://{value}")
            parts = [part for part in parsed.path.split("/") if part]
            if parts and parts[0].lower() not in {"p", "reel", "reels", "tv", "stories", "explore", "accounts"}:
                return parts[0].lstrip("@").lower()
        return value.lstrip("@").lower()

    def _normalize_instagram_url(self, raw: Any) -> str:
        value = str(raw or "").strip()
        if not value:
            return ""
        value = re.sub(r"^https?:https?://", "https://", value, flags=re.I)
        value = value.replace("https://https://", "https://").replace("http://http://", "http://")
        if "instagram.com" in value.lower() and not re.match(r"^https?://", value, re.I):
            value = f"https://{value.lstrip('/')}"
        return value

    def _placeholder(self, actor: str, params: dict[str, Any], reason: str = "Local scraper disabled") -> dict[str, Any]:
        return {
            "success": True,
            "actor": actor,
            "params": params,
            "items": [],
            "message": reason,
        }


def _configure_isolated_session_environment(params: dict[str, Any]) -> None:
    session_file = str(params.pop("_session_file", "") or "").strip()
    session_lane = str(params.pop("_session_lane", "") or "").strip()
    if session_file:
        os.environ["SESSION_FILE"] = session_file
        os.environ["SESSION_DIR"] = str(Path(session_file).resolve().parent)
    if session_lane:
        os.environ["SEARCH_PROFILE_DIR"] = f"chrome_profile_search_lane_{session_lane}"
        # `InstagramScraperV16` (comments/posts) reads PROFILE_DIR, while the
        # search scraper reads SEARCH_PROFILE_DIR. Set both so two comment
        # processes never contend for the same persistent Chromium profile.
        os.environ["PROFILE_DIR"] = f"chrome_profile_comment_lane_{session_lane}"


def _run_persistent_comment_worker(
    session_id: str,
    session_file: str,
    task_queue: Any,
    result_queue: Any,
) -> None:
    """Own one authenticated Chromium process for one Instagram session lane."""
    if os.name == "posix":
        os.setsid()
    _configure_isolated_session_environment(
        {"_session_file": session_file, "_session_lane": session_id}
    )
    os.environ["INSTAGRAM_PERSISTENT_LANE_WORKER"] = "true"
    engine = InstagramScrapingEngine()
    idle_seconds = engine._environment_int(
        "INSTAGRAM_SESSION_IDLE_SECONDS", 600, 60, 3600
    )
    try:
        while True:
            try:
                task = task_queue.get(timeout=1)
            except Empty:
                engine._expire_idle_session(idle_seconds)
                continue
            if task is None:
                break
            job_uid, actor, params = task
            try:
                outcome: tuple[str, Any] = ("ok", engine._run_sync(actor, params))
            except BaseException as exc:
                detail = "".join(traceback.format_exception_only(type(exc), exc)).strip()
                outcome = ("error", detail)
            result_queue.put((job_uid, *outcome))
    finally:
        if engine._idle_timer:
            engine._idle_timer.cancel()
            engine._idle_timer = None
        try:
            engine._close_comment_scraper("persistent lane worker stopped")
        except Exception:
            pass
        engine._executor.shutdown(wait=False, cancel_futures=True)


def _run_isolated(actor: str, params: dict[str, Any], result_queue: Any) -> None:
    """Entry point yang picklable untuk multiprocessing mode spawn."""
    if os.name == "posix":
        os.setsid()
    _configure_isolated_session_environment(params)
    engine = InstagramScrapingEngine()
    try:
        outcome: tuple[str, Any] = ("ok", engine._run_sync(actor, params))
    except BaseException as exc:  # child must always return a serializable failure
        detail = "".join(traceback.format_exception_only(type(exc), exc)).strip()
        outcome = ("error", detail)
    finally:
        # Timer idle dan browser persistent harus ditutup di thread yang sama
        # sebelum child keluar; jika tidak, Timer non-daemon menahan proses dan
        # parent akan melihat job seolah masih running.
        if engine._idle_timer:
            engine._idle_timer.cancel()
            engine._idle_timer = None
        try:
            engine._close_comment_scraper("isolated job completed")
        except Exception:
            pass
        engine._executor.shutdown(wait=False, cancel_futures=True)
    result_queue.put(outcome)


instagram_scraping_engine = InstagramScrapingEngine()
