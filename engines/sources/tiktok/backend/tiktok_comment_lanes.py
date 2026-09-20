"""Persistent, session-isolated worker lanes for TikTok comments."""

from __future__ import annotations

import hashlib
import json
import os
import queue
import random
import re
import signal
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Callable, Optional


REQUIRED_COOKIES = {"sessionid", "sessionid_ss", "ttwid"}
RATE_LIMIT_MARKERS = ("rate_limit", "rate limit", "too many requests", "429")
AUTH_MARKERS = ("session unhealthy", "authentication", "login", "cookie", "unauthorized")
CHALLENGE_MARKERS = (
    "captcha",
    "captcha_unresolved",
    "challenge",
    "challenge required",
    "verification required",
    "verify to continue",
)


class CommentJobCancelled(RuntimeError):
    """Raised when the owning API job is cancelled."""


def _env_float(name: str, default: float) -> float:
    try:
        return max(0.0, float(os.getenv(name, str(default))))
    except (TypeError, ValueError):
        return default


def _env_workers() -> int:
    try:
        return min(3, max(1, int(os.getenv("TIKTOK_COMMENT_WORKER_COUNT", "3"))))
    except (TypeError, ValueError):
        return 3


def _safe_name(value: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_.-]", "_", value)[:80] or "unknown"


def _session_hash(session_id: str) -> str:
    return hashlib.sha256(session_id.encode("utf-8")).hexdigest()[:12]


def _terminate(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/PID", str(process.pid), "/T", "/F"],
            capture_output=True,
            check=False,
        )
        return
    try:
        os.killpg(process.pid, signal.SIGTERM)
        process.wait(timeout=3)
    except (ProcessLookupError, subprocess.TimeoutExpired):
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


@dataclass
class Lane:
    index: int
    session_id: str = ""
    session_file: str = ""
    profile_dir: str = ""
    process: Optional[subprocess.Popen] = None
    responses: Optional[queue.Queue] = None
    busy: bool = False
    last_finished: float = 0.0
    available_after: float = 0.0
    lock: threading.Lock = field(default_factory=threading.Lock)


class CommentLaneManager:
    """Dispatch one job per lane and never share a session between lanes."""

    def __init__(
        self,
        engine_dir: str,
        worker_path: str,
        *,
        logger: Optional[Callable[[str], None]] = None,
    ) -> None:
        self.engine_dir = engine_dir
        self.worker_path = worker_path
        self.pool_file = os.path.join(engine_dir, "session", "tt_session.pool.json")
        self.legacy_file = os.path.join(engine_dir, "session", "tt_session.json")
        self.profile_root = os.getenv("TIKTOK_COMMENT_BROWSER_PROFILE_DIR", "").strip() or os.path.join(
            engine_dir, "session", "comment-browser-profiles"
        )
        self.requested_worker_count = _env_workers()
        self.session_capacity = self._session_capacity()
        self._adaptive_worker_limit = min(2, self.requested_worker_count)
        self._healthy_lane_sessions: set[str] = set()
        self.worker_count = min(
            self.requested_worker_count,
            self.session_capacity,
            self._adaptive_worker_limit,
        )
        legacy_stagger_raw = os.getenv("TIKTOK_COMMENT_START_STAGGER_SECONDS")
        legacy_stagger = (
            _env_float("TIKTOK_COMMENT_START_STAGGER_SECONDS", 0)
            if legacy_stagger_raw is not None
            else None
        )
        self.start_stagger_min = _env_float(
            "TIKTOK_COMMENT_START_STAGGER_MIN_SECONDS",
            15 if legacy_stagger is None else legacy_stagger,
        )
        self.start_stagger_max = _env_float(
            "TIKTOK_COMMENT_START_STAGGER_MAX_SECONDS",
            30 if legacy_stagger is None else legacy_stagger,
        )
        self.session_gap_min = _env_float("TIKTOK_COMMENT_SESSION_GAP_MIN_SECONDS", 45)
        self.session_gap_max = _env_float("TIKTOK_COMMENT_SESSION_GAP_MAX_SECONDS", 90)
        self.cooldown_seconds = _env_float("TIKTOK_COMMENT_RATE_LIMIT_COOLDOWN_SECONDS", 900)
        self._lanes = [Lane(index=index) for index in range(self.worker_count)]
        self._condition = threading.Condition()
        self._pool_lock = threading.RLock()
        self._job_context = threading.local()
        self._session_claims: set[str] = set()
        self._paused = False
        self._first_dispatch = 0.0
        self._started_lane_indexes: set[int] = set()
        self._next_lane_start_at = 0.0
        self._circuit_open_until = 0.0
        self._logger = logger or (lambda line: print(line, file=sys.stderr, flush=True))
        self._log(
            "manager_initialized",
            requested_workers=self.requested_worker_count,
            effective_workers=self.worker_count,
            session_capacity=self.session_capacity,
        )

    @property
    def lanes(self) -> tuple[Lane, ...]:
        return tuple(self._lanes)

    def _refresh_worker_capacity(self) -> None:
        """Keep effective lanes synchronized with the verified session pool.

        Sessions can be added, re-verified, cooled down, or quarantined while
        the backend remains online.  Capacity therefore cannot be treated as a
        startup-only value. Busy lanes are allowed to drain before shrinking;
        idle lanes outside the safe capacity are stopped and release their
        session claim immediately.
        """
        session_capacity = self._session_capacity()
        desired = min(
            self.requested_worker_count,
            session_capacity,
            self._adaptive_worker_limit,
        )
        while len(self._lanes) < desired:
            self._lanes.append(Lane(index=len(self._lanes)))

        effective = desired
        for lane in self._lanes[desired:]:
            if lane.busy:
                effective = max(effective, lane.index + 1)
                continue
            self._stop_lane(lane)
            if lane.session_id:
                self._clear_assignment(lane)

        previous = self.worker_count
        self.session_capacity = session_capacity
        self.worker_count = effective
        if self.worker_count > previous:
            # A newly verified session must be usable immediately even if the
            # previous single lane was in provider cooldown.
            self._circuit_open_until = 0.0
        if previous != self.worker_count:
            self._log(
                "worker_capacity_changed",
                requested_workers=self.requested_worker_count,
                previous_workers=previous,
                effective_workers=self.worker_count,
                session_capacity=self.session_capacity,
            )

    def _log(self, event: str, lane: Optional[Lane] = None, **fields) -> None:
        record = {"event": event, "component": "tiktok_comment_lanes", **fields}
        if lane is not None:
            record["lane"] = lane.index + 1
            record["session_hash"] = _session_hash(lane.session_id) if lane.session_id else None
        self._logger("[tiktok-comment] " + json.dumps(record, ensure_ascii=False, default=str))

    def _read_pool(self) -> dict:
        try:
            with open(self.pool_file, "r", encoding="utf-8") as stream:
                value = json.load(stream)
            if isinstance(value, dict) and isinstance(value.get("sessions"), list):
                return value
        except (OSError, json.JSONDecodeError):
            pass
        return {"version": 1, "active_session_id": None, "sessions": []}

    def _session_capacity(self) -> int:
        pool = self._read_pool()
        ready_session_ids = {
            str(entry.get("id") or "")
            for entry in pool.get("sessions", [])
            if isinstance(entry, dict)
            and str(entry.get("id") or "")
            and self._capacity_ready(entry)
        }
        if ready_session_ids:
            return min(3, len(ready_session_ids))
        # Keep one lane available during initial setup so callers receive the
        # normal actionable "session required" error. Additional lanes are
        # created only for distinct, verified sessions that are actually ready.
        return 1

    @classmethod
    def _capacity_ready(cls, entry: dict) -> bool:
        if cls._ready(entry):
            return True
        if entry.get("status") != "cooldown" or entry.get("verification_status") != "verified":
            return False
        cookies = entry.get("cookies")
        if not isinstance(cookies, list):
            return False
        names = {item.get("name") for item in cookies if isinstance(item, dict)}
        if not REQUIRED_COOKIES.issubset(names):
            return False
        try:
            until = datetime.fromisoformat(str(entry.get("cooldown_until") or "").replace("Z", "+00:00"))
            if until.tzinfo is None:
                until = until.replace(tzinfo=timezone.utc)
            return until <= datetime.now(timezone.utc)
        except (TypeError, ValueError):
            return False

    def _write_pool(self, pool: dict) -> None:
        os.makedirs(os.path.dirname(self.pool_file), exist_ok=True)
        temporary = self.pool_file + ".comment-lanes.tmp"
        with open(temporary, "w", encoding="utf-8") as stream:
            json.dump(pool, stream, ensure_ascii=False, indent=2)
        os.replace(temporary, self.pool_file)

    @staticmethod
    def _ready(entry: dict) -> bool:
        if entry.get("verification_status") != "verified":
            return False
        if entry.get("status") in {"invalid", "cooldown"}:
            return False
        cookies = entry.get("cookies")
        if not isinstance(cookies, list):
            return False
        names = {item.get("name") for item in cookies if isinstance(item, dict)}
        return REQUIRED_COOKIES.issubset(names)

    def _select_session(self, excluded: set[str]) -> Optional[dict]:
        with self._pool_lock:
            pool = self._read_pool()
            excluded = set(excluded) | self._session_claims
            now = datetime.now(timezone.utc)
            for entry in pool.get("sessions", []):
                if not isinstance(entry, dict) or entry.get("status") != "cooldown":
                    continue
                try:
                    until = datetime.fromisoformat(str(entry.get("cooldown_until") or "").replace("Z", "+00:00"))
                    if until.tzinfo is None:
                        until = until.replace(tzinfo=timezone.utc)
                    if until <= now:
                        entry["status"] = "ready"
                        entry["cooldown_until"] = None
                except (TypeError, ValueError):
                    pass
            candidates = [
                entry for entry in pool.get("sessions", [])
                if isinstance(entry, dict)
                and str(entry.get("id") or "") not in excluded
                and self._ready(entry)
            ]
            candidates.sort(key=lambda entry: str(entry.get("last_used_at") or ""))
            if not candidates:
                return None
            entry = candidates[0]
            self._session_claims.add(str(entry.get("id") or ""))
            entry["last_used_at"] = datetime.now(timezone.utc).isoformat()
            self._write_pool(pool)
            return dict(entry)

    def _materialize_session(self, lane: Lane, entry: dict) -> None:
        session_id = str(entry.get("id") or "")
        root = os.path.join(self.engine_dir, "session", "comment-lanes", _safe_name(session_id))
        os.makedirs(root, exist_ok=True)
        session_file = os.path.join(root, "tt_session.json")
        temporary = session_file + ".tmp"
        payload = {
            "platform": "tiktok",
            "session_id": session_id,
            "username": entry.get("username") or entry.get("label") or "",
            "note": "isolated_comment_lane",
            "saved_at": entry.get("saved_at"),
            "cookies": entry.get("cookies") or [],
        }
        with open(temporary, "w", encoding="utf-8") as stream:
            json.dump(payload, stream, ensure_ascii=False, indent=2)
        os.replace(temporary, session_file)
        lane.session_id = session_id
        lane.session_file = session_file
        lane.profile_dir = os.path.join(self.profile_root, f"lane-{lane.index + 1}-{_safe_name(session_id)}")

    def _assign(self, lane: Lane, *, replace: bool = False) -> None:
        # Session selection and lane materialization must be one atomic step.
        # With five jobs starting together, another thread could previously
        # observe a claimed-but-not-yet-assigned session and conclude that all
        # five accounts were unavailable even though the fifth lane was free.
        with self._pool_lock:
            assigned = {
                item.session_id for item in self._lanes if item is not lane and item.session_id
            }
            if lane.session_id and not replace:
                return
            if replace and lane.session_id:
                self._clear_assignment(lane)
            entry = self._select_session(assigned)
            if entry is None:
                pool_has_sessions = bool(self._read_pool().get("sessions"))
                if self.worker_count == 1 and not pool_has_sessions and os.path.isfile(self.legacy_file):
                    lane.session_id = "legacy-active"
                    lane.session_file = self.legacy_file
                    lane.profile_dir = os.path.join(self.profile_root, "lane-1-legacy")
                    return
                raise RuntimeError(
                    "Session TikTok terverifikasi tidak cukup untuk menjalankan lane komentar."
                )
            self._materialize_session(lane, entry)

    def _clear_assignment(self, lane: Lane) -> None:
        with self._pool_lock:
            self._session_claims.discard(lane.session_id)
        lane.session_id = ""
        lane.session_file = ""
        lane.profile_dir = ""

    def _reader(self, lane: Lane, process: subprocess.Popen, responses: queue.Queue) -> None:
        if process.stdout is None:
            responses.put({"__worker_error__": "worker tidak memiliki stdout"})
            return
        for line in process.stdout:
            try:
                responses.put(json.loads(line.strip()))
            except (json.JSONDecodeError, AttributeError):
                continue
        responses.put({"__worker_error__": f"worker berhenti rc={process.poll()}"})

    def _stop_lane(self, lane: Lane) -> None:
        process = lane.process
        lane.process = None
        lane.responses = None
        if process is None or process.poll() is not None:
            return
        try:
            if process.stdin:
                process.stdin.close()
            process.wait(timeout=5)
        except Exception:
            _terminate(process)

    def _start_lane(self, lane: Lane) -> tuple[subprocess.Popen, queue.Queue]:
        if lane.process is not None and lane.process.poll() is None and lane.responses is not None:
            return lane.process, lane.responses
        self._stop_lane(lane)
        self._assign(lane)
        env = os.environ.copy()
        env.update({
            "PYTHONIOENCODING": "utf-8",
            "PYTHONUTF8": "1",
            "TIKTOK_ENGINE_DIR": self.engine_dir,
            "TIKTOK_SESSION_FILE": lane.session_file,
            "TIKTOK_BROWSER_PROFILE_DIR": lane.profile_dir,
            "TIKTOK_COMMENT_LANE_ID": str(lane.index + 1),
            "TIKTOK_MIN_GAP_SECONDS": os.getenv("TIKTOK_COMMENT_LANE_GAP_SECONDS", "10"),
        })
        responses: queue.Queue = queue.Queue()
        process = subprocess.Popen(
            [sys.executable, self.worker_path],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=None,
            text=True,
            cwd=self.engine_dir,
            encoding="utf-8",
            errors="replace",
            env=env,
            start_new_session=True,
            bufsize=1,
        )
        lane.process = process
        lane.responses = responses
        threading.Thread(
            target=self._reader,
            args=(lane, process, responses),
            daemon=True,
            name=f"tiktok-comment-lane-{lane.index + 1}-output",
        ).start()
        self._log("worker_started", lane, pid=process.pid)
        return process, responses

    def _reserve(
        self,
        cancel_check: Optional[Callable[[], bool]] = None,
    ) -> tuple[Lane, float]:
        queued_at = time.monotonic()
        with self._condition:
            while True:
                if cancel_check and cancel_check():
                    raise CommentJobCancelled("Job komentar TikTok dibatalkan")
                self._refresh_worker_capacity()
                now = time.monotonic()
                if self._circuit_open_until > now:
                    raise RuntimeError(
                        "PROVIDER_COOLDOWN: semua lane TikTok sedang dibatasi; "
                        "laporan dilanjutkan dengan komentar yang sudah diperoleh"
                    )
                if self._circuit_open_until > 0:
                    self._circuit_open_until = 0.0
                candidates = [
                    lane
                    for lane in self._lanes[: self.worker_count]
                    if not lane.busy and lane.available_after <= now
                ]
                if not self._paused and candidates:
                    candidates.sort(key=lambda lane: (lane.last_finished, lane.index))
                    lane = candidates[0]
                    if self._first_dispatch <= 0:
                        self._first_dispatch = now
                    if lane.index not in self._started_lane_indexes:
                        if now < self._next_lane_start_at:
                            self._condition.wait(timeout=self._next_lane_start_at - now)
                            continue
                        self._started_lane_indexes.add(lane.index)
                        stagger_min, stagger_max = sorted(
                            (self.start_stagger_min, self.start_stagger_max)
                        )
                        self._next_lane_start_at = now + random.uniform(
                            stagger_min,
                            stagger_max,
                        )
                    if lane.available_after > 0:
                        self._restore_after_cooldown(lane)
                    lane.busy = True
                    return lane, time.monotonic() - queued_at
                wakeups = [lane.available_after - now for lane in self._lanes if lane.available_after > now]
                self._condition.wait(timeout=min(min(wakeups), 1.0) if wakeups else 1.0)

    def _release(self, lane: Lane) -> None:
        with self._condition:
            lane.busy = False
            lane.last_finished = time.monotonic()
            gap_min, gap_max = sorted((self.session_gap_min, self.session_gap_max))
            lane.available_after = max(
                lane.available_after,
                lane.last_finished + random.uniform(gap_min, gap_max),
            )
            self._condition.notify_all()

    def _mark_lane_healthy(self, lane: Lane) -> None:
        if not lane.session_id:
            return
        with self._condition:
            self._healthy_lane_sessions.add(lane.session_id)
            if (
                len(self._healthy_lane_sessions) >= 2
                and self.requested_worker_count >= 3
                and self.session_capacity >= 3
            ):
                self._adaptive_worker_limit = 3
            self._refresh_worker_capacity()
            self._condition.notify_all()

    def _mark_lane_unhealthy(self, lane: Lane) -> None:
        with self._condition:
            self._healthy_lane_sessions.discard(lane.session_id)
            self._adaptive_worker_limit = min(2, self.requested_worker_count)
            self._condition.notify_all()

    @staticmethod
    def _response_error(response: dict) -> str:
        retrieval = response.get("retrieval") or {}
        adaptive = response.get("adaptive_retrieval") or {}
        return " ".join(str(value or "") for value in (
            response.get("error"), response.get("partial_error"),
            retrieval.get("interrupted_reason"), adaptive.get("failure_reason"),
        )).lower()

    def _mark_session(self, lane: Lane, *, rate_limited: bool) -> None:
        with self._pool_lock:
            pool = self._read_pool()
            for entry in pool.get("sessions", []):
                if not isinstance(entry, dict) or str(entry.get("id") or "") != lane.session_id:
                    continue
                entry["failure_count"] = int(entry.get("failure_count") or 0) + 1
                if rate_limited:
                    until = datetime.now(timezone.utc) + timedelta(seconds=self.cooldown_seconds)
                    entry["status"] = "cooldown"
                    entry["cooldown_until"] = until.isoformat()
                    lane.available_after = time.monotonic() + self.cooldown_seconds
                else:
                    entry["status"] = "invalid"
                    entry["verification_status"] = "failed"
                    entry["invalidated_at"] = datetime.now(timezone.utc).isoformat()
                break
            self._write_pool(pool)

    def _restore_after_cooldown(self, lane: Lane) -> None:
        with self._pool_lock:
            pool = self._read_pool()
            for entry in pool.get("sessions", []):
                if isinstance(entry, dict) and str(entry.get("id") or "") == lane.session_id:
                    if entry.get("status") == "cooldown":
                        entry["status"] = "ready"
                        entry["cooldown_until"] = None
                    break
            self._write_pool(pool)
        lane.available_after = 0.0
        self._log("lane_cooldown_finished", lane)

    def _send(
        self,
        lane: Lane,
        payload: dict,
        timeout: float,
    ) -> dict:
        cancel_check = getattr(self._job_context, "cancel_check", None)
        process, responses = self._start_lane(lane)
        if process.stdin is None:
            raise RuntimeError("worker komentar tidak memiliki stdin")
        process.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
        process.stdin.flush()
        deadline = time.monotonic() + timeout
        while True:
            if cancel_check and cancel_check():
                self._stop_lane(lane)
                raise CommentJobCancelled("Job komentar TikTok dibatalkan")
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                self._stop_lane(lane)
                raise RuntimeError(f"hard timeout komentar TikTok setelah {int(timeout)} detik")
            try:
                response = responses.get(timeout=min(1.0, remaining))
            except queue.Empty:
                if process.poll() is not None:
                    raise RuntimeError(f"worker komentar berhenti rc={process.returncode}")
                continue
            if not isinstance(response, dict):
                raise RuntimeError("respons worker komentar tidak valid")
            if response.get("__worker_error__"):
                raise RuntimeError(str(response["__worker_error__"]))
            return response

    def run(
        self,
        payload: dict,
        timeout: float,
        *,
        cancel_check: Optional[Callable[[], bool]] = None,
    ) -> dict:
        lane, queue_seconds = self._reserve(cancel_check)
        url = str(payload.get("url") or "")
        started = time.monotonic()
        hard_deadline = started + timeout
        recovery = 0
        self._job_context.cancel_check = cancel_check
        self._log("job_started", lane, url=url, queue_ms=int(queue_seconds * 1000))
        try:
            while True:
                try:
                    remaining = hard_deadline - time.monotonic()
                    if remaining <= 0:
                        raise RuntimeError(f"hard timeout komentar TikTok setelah {int(timeout)} detik")
                    response = self._send(lane, payload, remaining)
                    error_text = self._response_error(response)
                    rate_limited = any(marker in error_text for marker in RATE_LIMIT_MARKERS)
                    challenged = any(marker in error_text for marker in CHALLENGE_MARKERS)
                    auth_failed = any(marker in error_text for marker in AUTH_MARKERS)
                    if rate_limited:
                        self._mark_lane_unhealthy(lane)
                        self._mark_session(lane, rate_limited=True)
                        self._stop_lane(lane)
                        self._log("lane_rate_limited", lane, cooldown_seconds=self.cooldown_seconds)
                        active = [
                            item
                            for item in self._lanes[: self.worker_count]
                            if item.available_after <= time.monotonic()
                        ]
                        if not active:
                            self._circuit_open_until = min(item.available_after for item in self._lanes)
                            self._log("circuit_open", lane, cooldown_seconds=self.cooldown_seconds)
                            if int(response.get("comments_count") or 0) <= 0:
                                raise RuntimeError(
                                    "PROVIDER_COOLDOWN: semua lane TikTok sedang dibatasi; "
                                    "hasil yang sudah ada tetap dipakai"
                                )
                    if challenged:
                        self._mark_lane_unhealthy(lane)
                        self._mark_session(lane, rate_limited=False)
                        self._stop_lane(lane)
                        self._log("lane_challenged", lane, recovery=recovery)
                        # Drop the in-memory claim immediately. This prevents a
                        # later job from restarting a worker with a session that
                        # has just been quarantined, including after the final
                        # permitted recovery attempt.
                        self._clear_assignment(lane)
                        if int(response.get("comments_count") or 0) <= 0 and recovery < 1:
                            recovery += 1
                            self._assign(lane)
                            self._log("session_rotated", lane, recovery=recovery, reason="challenge")
                            continue
                    if auth_failed and not challenged and recovery < 1:
                        self._mark_lane_unhealthy(lane)
                        recovery += 1
                        self._mark_session(lane, rate_limited=False)
                        self._stop_lane(lane)
                        self._assign(lane, replace=True)
                        self._log("session_rotated", lane, recovery=recovery)
                        continue
                    if response.get("error") and int(response.get("comments_count") or 0) <= 0 and recovery < 1:
                        recovery += 1
                        self._stop_lane(lane)
                        self._log("job_recovery", lane, recovery=recovery, reason=error_text[:180])
                        continue
                    duration = time.monotonic() - started
                    self._log(
                        "job_finished", lane, url=url, queue_ms=int(queue_seconds * 1000),
                        duration_ms=int(duration * 1000), batches=response.get("batches", 0),
                        comments=response.get("comments_count", 0), recovery=recovery,
                        rate_limit=rate_limited,
                        stop_reason=(response.get("retrieval") or {}).get("stop_reason"),
                    )
                    if not rate_limited and not challenged and not auth_failed and not response.get("error"):
                        self._mark_lane_healthy(lane)
                    return response
                except CommentJobCancelled:
                    raise
                except Exception as error:
                    text = str(error).lower()
                    if "provider_cooldown" in text or "hard timeout" in text or recovery >= 1:
                        raise
                    recovery += 1
                    self._stop_lane(lane)
                    self._log("job_recovery", lane, recovery=recovery, reason=str(error)[:180])
        except CommentJobCancelled:
            self._log(
                "job_cancelled",
                lane,
                url=url,
                queue_ms=int(queue_seconds * 1000),
                duration_ms=int((time.monotonic() - started) * 1000),
            )
            raise
        except Exception as error:
            self._log(
                "job_failed", lane, url=url, queue_ms=int(queue_seconds * 1000),
                duration_ms=int((time.monotonic() - started) * 1000), recovery=recovery,
                rate_limit="rate" in str(error).lower() or "provider_cooldown" in str(error).lower(),
                stop_reason=str(error)[:180],
            )
            raise
        finally:
            self._job_context.cancel_check = None
            self._release(lane)

    def pause_and_drain(self) -> None:
        with self._condition:
            self._paused = True
            while any(lane.busy for lane in self._lanes):
                self._condition.wait(timeout=1.0)
        for lane in self._lanes:
            with lane.lock:
                self._stop_lane(lane)
        self._log("lanes_drained")

    def resume(self) -> None:
        with self._condition:
            self._paused = False
            self._condition.notify_all()
        self._log("lanes_resumed")

    def stop_all(self) -> None:
        for lane in self._lanes:
            with lane.lock:
                self._stop_lane(lane)
