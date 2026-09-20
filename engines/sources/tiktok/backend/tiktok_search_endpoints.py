"""
tiktok_search_endpoints.py
===========================
FastAPI Router untuk TikTok Search (hashtag & keyword).
FIX: sys.path.insert(0, ENGINE_DIR) ditambahkan ke SEMUA generated script
     agar module tiktok_search_scraper & tiktok_search_checkpoint bisa diimport
     meskipun script dijalankan dari cwd=ENGINE_DIR.
"""

import io
import csv
import hashlib
import os
import signal
import subprocess
import sys
import json
import time
import traceback
import threading
from datetime import datetime, timedelta
from typing import List, Optional, Any

from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from tiktok_browser_runtime import exclusive_browser_execution

# ============================================================================
# PATH CONFIGURATION
# ============================================================================
_HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE_DIR = os.environ.get("TIKTOK_ENGINE_DIR", os.path.join(_HERE, "engine"))
ENGINE_DIR = os.path.abspath(ENGINE_DIR)  # pastikan absolut

# Pastikan folder engine ada
if not os.path.isdir(ENGINE_DIR):
    raise RuntimeError(f"Folder engine tidak ditemukan: {ENGINE_DIR}")

_OUTPUT_VIDEO_DIR = os.path.join(ENGINE_DIR, "output_tiktok")
os.makedirs(_OUTPUT_VIDEO_DIR, exist_ok=True)

tiktok_search_router = APIRouter()
_SESSION_POOL_LOCK = threading.RLock()

# Keep synchronous search responses below Node/Undici's roughly five-minute
# response-header timeout. The deadline starts before the shared browser lock
# is acquired so an abandoned request can never start stale browser work after
# its caller has already disconnected.
TIKTOK_SYNC_SEARCH_DEADLINE_SECONDS = max(
    90,
    min(285, int(os.environ.get("TIKTOK_SYNC_SEARCH_DEADLINE_SECONDS", "285"))),
)
TIKTOK_MIN_LANE_BUDGET_SECONDS = 60
TIKTOK_LANE_RESPONSE_MARGIN_SECONDS = 10

# Synchronous search routes can outlive the HTTP client that started them. The
# shared runtime lock also excludes comment-browser jobs, so only one Chromium
# process tree performs TikTok work at a time.

# ============================================================================
# HELPER
# ============================================================================

def _local_save_json(data: dict, filename: str) -> str:
    os.makedirs(_OUTPUT_VIDEO_DIR, exist_ok=True)
    fp = os.path.join(_OUTPUT_VIDEO_DIR, filename)
    with open(fp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2, default=str)
    return filename

def _success(data: Any, message: str = "Success"):
    return {
        "success":   True,
        "message":   message,
        "timestamp": datetime.now().isoformat(),
        "data":      data,
    }

def _failure(message: str, data: Optional[dict] = None):
    return {
        "success":   False,
        "message":   message,
        "timestamp": datetime.now().isoformat(),
        "data":      data or {},
    }

def _sanitize(name: str) -> str:
    import re
    return re.sub(r'[^A-Za-z0-9._-]', '_', name) or "unknown"


def _continuation_file(continuation: dict[str, Any] | None) -> str | None:
    if not isinstance(continuation, dict):
        return None
    execution_id = str(continuation.get("execution_id") or "").strip()
    query = str(continuation.get("query") or "").strip().casefold()
    if not execution_id or not query:
        return None
    identity = hashlib.sha256(f"{execution_id}\n{query}".encode("utf-8")).hexdigest()
    directory = os.path.join(ENGINE_DIR, "session", "search_continuations")
    os.makedirs(directory, exist_ok=True)
    return os.path.join(directory, f"{identity}.json")


def _load_search_continuation(continuation: dict[str, Any] | None) -> dict[str, Any]:
    current = dict(continuation or {})
    path = _continuation_file(current)
    if not path or not os.path.isfile(path):
        return current
    try:
        with open(path, "r", encoding="utf-8") as source:
            saved = json.load(source)
    except (OSError, json.JSONDecodeError):
        return current
    saved_watermarks = saved.get("cursor_watermarks", {}) if isinstance(saved, dict) else {}
    current_watermarks = current.get("cursor_watermarks", {})
    if isinstance(saved_watermarks, dict):
        current["cursor_watermarks"] = {
            **saved_watermarks,
            **(current_watermarks if isinstance(current_watermarks, dict) else {}),
        }
    return current


def _save_search_continuation(
    continuation: dict[str, Any] | None,
    result: dict[str, Any],
) -> None:
    path = _continuation_file(continuation)
    diagnostics = result.get("search_diagnostics", {})
    watermarks = (
        diagnostics.get("cursor_watermarks", {})
        if isinstance(diagnostics, dict)
        else {}
    )
    if not path or not isinstance(watermarks, dict) or not watermarks:
        return
    payload = {
        "version": 1,
        "execution_id": str((continuation or {}).get("execution_id") or ""),
        "query": str((continuation or {}).get("query") or ""),
        "updated_at": datetime.now().isoformat(),
        "cursor_watermarks": watermarks,
    }
    temporary_path = f"{path}.partial"
    try:
        with open(temporary_path, "w", encoding="utf-8") as output:
            json.dump(payload, output, ensure_ascii=False, indent=2, default=str)
        os.replace(temporary_path, path)
    except OSError:
        try:
            os.unlink(temporary_path)
        except OSError:
            pass

# ============================================================================
# REQUEST MODELS
# ============================================================================

class DiscoverRequest(BaseModel):
    query: str

class SearchHashtagRequest(BaseModel):
    hashtag: str
    max_posts: int = 60
    keyword: str = ""
    expanded_terms: list[str] = []
    session_concurrency: int = 1
    use_all_sessions: bool = False
    require_all_terms: bool = False
    unique_candidate_target: int = 300
    new_candidate_target: int = 300
    exclude_post_ids: list[str] = []
    continuation: dict[str, Any] = {}

class SearchKeywordRequest(BaseModel):
    keyword: str
    max_posts: int = 60
    media_only: bool = True
    official_media_accounts: list[str] = []
    expanded_terms: list[str] = []
    session_concurrency: int = 1
    use_all_sessions: bool = False
    require_all_terms: bool = False
    unique_candidate_target: int = 300
    new_candidate_target: int = 300
    exclude_post_ids: list[str] = []
    continuation: dict[str, Any] = {}
    tiered_keyword_variants: bool = False
    tiered_keyword_variant_round: int = 0

class DeepHashtagRequest(BaseModel):
    hashtag: str
    max_related_hashtags: int = 10
    include_top: bool = True

class DeepKeywordRequest(BaseModel):
    keyword: str
    max_hashtags: int = 8

class DownloadSearchCsvRequest(BaseModel):
    posts: List[Any] = []
    filename_hint: str = "tiktok_search"

# ============================================================================
# SUBPROCESS RUNNER (FIXED: tambah sys.path.insert ke semua script)
# ============================================================================

# FIX: Script tmp disimpan di dalam _HERE (folder backend), tapi dijalankan
#      dengan cwd=ENGINE_DIR. Python TIDAK otomatis menambahkan cwd ke sys.path
#      saat menggunakan subprocess.run() — berbeda dengan menjalankan script
#      langsung dari terminal. Solusi: inject sys.path.insert(0, ENGINE_DIR)
#      di awal setiap generated script agar import module dari engine/ berhasil.

# Path aman ENGINE_DIR untuk diinjeksikan ke dalam f-string (escape backslash Windows)
_ENGINE_DIR_ESCAPED = ENGINE_DIR.replace("\\", "\\\\")

# Header boilerplate yang WAJIB ada di setiap generated script
_SCRIPT_HEADER = f"""import sys, os
# FIX: tambahkan engine dir ke sys.path agar module bisa diimport
_engine_dir = r'{ENGINE_DIR}'
if _engine_dir not in sys.path:
    sys.path.insert(0, _engine_dir)
os.chdir(_engine_dir)  # pastikan cwd = engine dir
"""


def _terminate_process_tree(process: subprocess.Popen) -> None:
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


def _run_isolated_python(
    script_path: str,
    timeout: int,
    cwd: str,
    env: dict,
    tag: str,
) -> subprocess.CompletedProcess:
    process = subprocess.Popen(
        [sys.executable, script_path],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        cwd=cwd,
        encoding="utf-8",
        errors="replace",
        env=env,
        start_new_session=True,
    )
    try:
        stdout, stderr = process.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        _terminate_process_tree(process)
        stdout, stderr = process.communicate()
        timeout_message = (
            f"{tag} timeout setelah {timeout}s; seluruh process-tree browser dihentikan."
        )
        stderr = f"{stderr or ''}\n{timeout_message}".strip()
        # Status 124 identifies a hard timeout while allowing the caller to
        # recover a checkpoint written before browser teardown stalled.
        return subprocess.CompletedProcess(process.args, 124, stdout, stderr)
    return subprocess.CompletedProcess(
        process.args,
        process.returncode,
        stdout,
        stderr,
    )


def _run_search_subprocess(
    script: str,
    timeout: int,
    tag: str,
    env_overrides: Optional[dict[str, str]] = None,
) -> dict:
    """
    Jalankan script Python, return parsed JSON dari stdout.

    FIX v2: Setiap script yang di-generate sekarang diawali dengan
    _SCRIPT_HEADER yang berisi sys.path.insert(0, ENGINE_DIR) sehingga
    'from tiktok_search_scraper import ...' selalu berhasil meskipun
    script tmp-file ada di folder lain (_tmp_search/).
    """
    import tempfile

    SCRIPT_TMP_DIR = os.path.join(_HERE, "_tmp_search")
    os.makedirs(SCRIPT_TMP_DIR, exist_ok=True)

    explicit_environment = "\n".join(
        f"os.environ[{json.dumps(str(key))}] = {json.dumps(str(value))}"
        for key, value in (env_overrides or {}).items()
    )
    # Setiap lane menegaskan session/profile sebelum module scraper di-import.
    full_script = _SCRIPT_HEADER + "\n" + explicit_environment + "\n" + script

    with tempfile.NamedTemporaryFile(
        mode="w", suffix=".py", delete=False, encoding="utf-8", dir=SCRIPT_TMP_DIR
    ) as f:
        f.write(full_script)
        script_path = f.name
    result_path = f"{script_path}.result.json"

    try:
        env = os.environ.copy()
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUTF8"] = "1"
        env["SIOS_SEARCH_RESULT_FILE"] = result_path
        env.update(env_overrides or {})

        proc = _run_isolated_python(
            script_path,
            timeout,
            ENGINE_DIR,
            env,
            tag,
        )

        if proc.stderr:
            for line in proc.stderr.strip().splitlines()[-40:]:
                print(f"[{tag}] stderr: {line}")

        saved_result = None
        if os.path.isfile(result_path):
            try:
                with open(result_path, "r", encoding="utf-8") as result_file:
                    saved_result = json.load(result_file)
            except (OSError, json.JSONDecodeError) as error:
                print(f"[{tag}] result file tidak valid: {error}")

        if proc.returncode == 124 and isinstance(saved_result, dict):
            if saved_result.get("success") is True:
                diagnostics = saved_result.get("search_diagnostics")
                if not isinstance(diagnostics, dict):
                    diagnostics = {}
                is_partial = bool(saved_result.get("partial", True))
                saved_result["partial"] = is_partial
                saved_result["timeout_recovered"] = True
                saved_result["search_diagnostics"] = {
                    **diagnostics,
                    "deadline_reached": is_partial,
                    "stop_reason": (
                        "hard_timeout_checkpoint"
                        if is_partial
                        else diagnostics.get("stop_reason", "target_reached")
                    ),
                    "checkpoint_recovered": True,
                }
                print(
                    f"[{tag}] hard-timeout dipulihkan dari checkpoint "
                    f"({len(saved_result.get('posts') or [])} post)."
                )
                return saved_result

        if proc.returncode != 0:
            tail = (proc.stderr or "")[-1500:]
            raise RuntimeError(f"Search engine exit {proc.returncode}.\n{tail}")

        if isinstance(saved_result, dict):
            return saved_result

        # Ambil JSON dari stdout (scan dari baris terakhir ke atas)
        for line in reversed(proc.stdout.strip().splitlines()):
            line = line.strip()
            if not line:
                continue
            if line.startswith("__SIOS_JSON__"):
                line = line[len("__SIOS_JSON__"):]
            try:
                return json.loads(line)
            except json.JSONDecodeError:
                continue

        stdout_tail = (proc.stdout or "")[-2000:]
        stderr_tail = (proc.stderr or "")[-1500:]
        raise RuntimeError(
            "Tidak ada JSON valid dari search engine. "
            f"stdout_tail={stdout_tail!r}; stderr_tail={stderr_tail!r}"
        )
    finally:
        for path in (script_path, result_path, f"{result_path}.partial"):
            try:
                os.unlink(path)
            except OSError:
                pass

# ============================================================================
# WRAPPERS
# ============================================================================

def _run_discover(query: str) -> dict:
    # NOTE: TIDAK perlu sys.path.insert di sini — sudah ada di _SCRIPT_HEADER
    script = f"""
import json
from tiktok_search_scraper import TikTokSearchScraper
with TikTokSearchScraper() as scraper:
    result = scraper.discover({json.dumps(query)})
    payload = json.dumps(result, ensure_ascii=False, default=str)
    with open(os.environ["SIOS_SEARCH_RESULT_FILE"], "w", encoding="utf-8") as output:
        output.write(payload)
    print("__SIOS_JSON__" + payload, flush=True)
"""
    return _run_search_subprocess(script, timeout=120, tag="tt-discover")

def _run_search_hashtag(
    hashtag: str,
    max_posts: int,
    env_overrides: Optional[dict[str, str]] = None,
    timeout_cap_seconds: Optional[int] = None,
) -> dict:
    script = f"""
import json
from tiktok_search_scraper import TikTokSearchScraper
with TikTokSearchScraper() as scraper:
    result = scraper.search_hashtag(
        {json.dumps(hashtag)},
        max_posts={int(max_posts)},
    )
    payload = json.dumps(result, ensure_ascii=False, default=str)
    with open(os.environ["SIOS_SEARCH_RESULT_FILE"], "w", encoding="utf-8") as output:
        output.write(payload)
    print("__SIOS_JSON__" + payload, flush=True)
"""
    timeout = max(180, 120 + (max_posts // 10) * 15)
    if timeout_cap_seconds is not None:
        timeout = min(timeout, max(1, int(timeout_cap_seconds)))
    return _run_search_subprocess(
        script,
        timeout=timeout,
        tag="tt-hashtag",
        env_overrides=env_overrides,
    )

def _run_search_keyword(
    keyword: str,
    max_posts: int,
    media_only: bool = True,
    official_media_accounts: Optional[list[str]] = None,
    env_overrides: Optional[dict[str, str]] = None,
    require_all_terms: bool = False,
    timeout_cap_seconds: Optional[int] = None,
    continuation: Optional[dict[str, Any]] = None,
    tiered_keyword_variants: bool = False,
    tiered_keyword_variant_round: int = 0,
) -> dict:
    script = f"""
import json
from tiktok_search_scraper import TikTokSearchScraper
with TikTokSearchScraper() as scraper:
    result = scraper.search_keyword(
        {json.dumps(keyword)},
        max_posts={int(max_posts)},
        media_only={bool(media_only)},
        official_media_accounts={json.dumps(official_media_accounts or [])},
        require_all_terms={bool(require_all_terms)},
        continuation=json.loads({json.dumps(json.dumps(continuation or {}, ensure_ascii=False))}),
        tiered_keyword_variants={bool(tiered_keyword_variants)},
        tiered_keyword_variant_round={max(0, min(5, int(tiered_keyword_variant_round or 0)))},
    )
    payload = json.dumps(result, ensure_ascii=False, default=str)
    with open(os.environ["SIOS_SEARCH_RESULT_FILE"], "w", encoding="utf-8") as output:
        output.write(payload)
    print("__SIOS_JSON__" + payload, flush=True)
"""
    # Node/undici closes a request that has not produced response headers after
    # roughly five minutes. Finish (or kill the complete browser process-tree)
    # before that boundary so the adapter receives a deterministic response and
    # does not leave an orphaned search behind.
    configured_budget = (env_overrides or {}).get(
        "TIKTOK_KEYWORD_SEARCH_BUDGET_SECONDS",
        os.environ.get("TIKTOK_KEYWORD_SEARCH_BUDGET_SECONDS", "240"),
    )
    budget = max(90, int(configured_budget))
    configured_timeout = int(
        (env_overrides or {}).get(
            "TIKTOK_KEYWORD_SUBPROCESS_TIMEOUT_SECONDS",
            os.environ.get("TIKTOK_KEYWORD_SUBPROCESS_TIMEOUT_SECONDS", str(budget + 45)),
        )
    )
    timeout = min(285, max(120, configured_timeout))
    if timeout_cap_seconds is not None:
        timeout = min(timeout, max(1, int(timeout_cap_seconds)))
    return _run_search_subprocess(
        script,
        timeout=timeout,
        tag="tt-keyword",
        env_overrides=env_overrides,
    )


MAX_PARALLEL_SESSION_WORKERS = 3


def _parallel_session_lanes(limit: int | None = None) -> list[dict[str, str]]:
    pool_path = os.path.join(ENGINE_DIR, "session", "tt_session.pool.json")
    with _SESSION_POOL_LOCK:
        try:
            with open(pool_path, "r", encoding="utf-8") as pool_file:
                pool = json.load(pool_file)
        except (OSError, json.JSONDecodeError):
            return []
        active_id = pool.get("active_session_id")
        sessions = [
            entry
            for entry in pool.get("sessions", [])
            if _tiktok_lane_ready(entry)
        ]
        sessions.sort(
            key=lambda entry: (
                0 if entry.get("id") == active_id else 1,
                str(entry.get("last_used_at") or ""),
            )
        )
        lanes: list[dict[str, str]] = []
        selected = sessions if limit is None else sessions[: max(1, int(limit))]
        for entry in selected:
            session_id = str(entry.get("id") or "")
            lane_dir = os.path.join(ENGINE_DIR, "session", "lanes", _sanitize(session_id))
            os.makedirs(lane_dir, exist_ok=True)
            session_file = os.path.join(lane_dir, "tt_session.json")
            with open(session_file, "w", encoding="utf-8") as output:
                json.dump(_tiktok_session_payload(entry), output, ensure_ascii=False, indent=2)
            lanes.append(
                {
                    "id": session_id,
                    "session_file": session_file,
                    "profile_dir": os.path.join(
                        ENGINE_DIR,
                        "tiktok_search_profiles",
                        _sanitize(session_id),
                    ),
                }
            )
        return lanes


def _tiktok_lane_ready(entry: Any) -> bool:
    cooldown_until = str(entry.get("cooldown_until") or "") if isinstance(entry, dict) else ""
    cooldown_active = False
    if cooldown_until:
        try:
            cooldown_active = datetime.fromisoformat(cooldown_until).astimezone() > datetime.now().astimezone()
        except ValueError:
            cooldown_active = True
    return (
        isinstance(entry, dict)
        and entry.get("verification_status") == "verified"
        and entry.get("status") != "invalid"
        and not cooldown_active
        and isinstance(entry.get("cookies"), list)
        and {"sessionid", "sessionid_ss", "ttwid"}.issubset({
            cookie.get("name")
            for cookie in entry.get("cookies", [])
            if isinstance(cookie, dict) and cookie.get("value")
        })
    )


def _tiktok_session_payload(entry: dict) -> dict:
    return {
        "platform": "tiktok",
        "session_id": str(entry.get("id") or ""),
        "label": entry.get("label"),
        "username": entry.get("username") or "",
        "saved_at": entry.get("saved_at"),
        "cookies": entry.get("cookies") or [],
    }


def _keyword_search_budget(max_posts: int) -> int:
    """Scale recall time without crossing the adapter's five-minute boundary."""
    requested = max(1, min(500, int(max_posts or 1)))
    return min(245, max(165, 150 + ((requested + 49) // 50) * 15))


def _lane_env(lane: dict[str, str], max_posts: int = 60) -> dict[str, str]:
    return {
        "TIKTOK_SESSION_FILE": lane["session_file"],
        "TIKTOK_SEARCH_PROFILE_DIR": lane["profile_dir"],
        # Chrome runs headful inside Xvfb, so its behavior matches the visible
        # validation browser without displaying a window on the host.
        "TIKTOK_HEADLESS": os.getenv("TIKTOK_SEARCH_HEADLESS", "False"),
        # Prime the authenticated browser on TikTok's homepage before opening
        # the Video tab. The bounded 7-11 second visit is long enough to let
        # first-party state settle without consuming the search deadline.
        "TIKTOK_SKIP_WARMUP": os.getenv("TIKTOK_SEARCH_SKIP_WARMUP", "False"),
        "TIKTOK_WARMUP_MIN": os.getenv(
            "TIKTOK_SEARCH_HOMEPAGE_WARMUP_MIN_SECONDS", "7"
        ),
        "TIKTOK_WARMUP_MAX": os.getenv(
            "TIKTOK_SEARCH_HOMEPAGE_WARMUP_MAX_SECONDS", "11"
        ),
        "TIKTOK_SEARCH_INTERACTIVE_CAPTCHA": "False",
        # The rolling scheduler runs one Chromium lane at a time.
        "TIKTOK_BROWSER_CPU_HINT": "1",
        "TIKTOK_KEYWORD_SEARCH_BUDGET_SECONDS": str(_keyword_search_budget(max_posts)),
        "TIKTOK_MAX_PRIORITY_QUERIES": "2",
    }


def _mark_lane_used(session_id: str) -> None:
    """Activate and timestamp only the session that actually starts a browser."""
    pool_path = os.path.join(ENGINE_DIR, "session", "tt_session.pool.json")
    active_file = os.path.join(ENGINE_DIR, "session", "tt_session.json")
    with _SESSION_POOL_LOCK:
        try:
            with open(pool_path, "r", encoding="utf-8") as pool_file:
                pool = json.load(pool_file)
            entry = next(
                (
                    candidate
                    for candidate in pool.get("sessions", [])
                    if isinstance(candidate, dict)
                    and candidate.get("id") == session_id
                    and _tiktok_lane_ready(candidate)
                ),
                None,
            )
            if not entry:
                return
            if entry.get("status") == "cooldown":
                entry["status"] = "ready"
                entry.pop("cooldown_until", None)
            if entry.get("search_status") == "cooldown":
                entry["search_status"] = "ready"
                entry["search_cooldown_until"] = None
                entry["search_verification_message"] = (
                    "Cooldown selesai; session siap dipakai untuk pencarian TikTok."
                )
            entry["last_used_at"] = datetime.now().isoformat()
            pool["active_session_id"] = session_id
            with open(active_file, "w", encoding="utf-8") as output:
                json.dump(_tiktok_session_payload(entry), output, ensure_ascii=False, indent=2)
            with open(pool_path, "w", encoding="utf-8") as pool_file:
                json.dump(pool, pool_file, ensure_ascii=False, indent=2)
        except (OSError, json.JSONDecodeError):
            return


def _authentication_failure(message: str) -> bool:
    normalized = message.lower()
    return any(
        marker in normalized
        for marker in (
            "session expired",
            "login required",
            "session ditolak",
            "redirect ke login",
            "redirect to login",
        )
    )


def _challenge_failure(message: str) -> bool:
    normalized = message.lower()
    return any(
        marker in normalized
        for marker in (
            "captcha",
            "verify to continue",
            "verification memblokir",
            "global challenge cooldown",
        )
    )


def _log_session_failover(event: str, **details: Any) -> None:
    print(
        "[tiktok-session-failover] "
        + json.dumps({"event": event, **details}, ensure_ascii=False, default=str),
        flush=True,
    )


def _mark_lane_invalid(session_id: str, message: str) -> None:
    pool_path = os.path.join(ENGINE_DIR, "session", "tt_session.pool.json")
    with _SESSION_POOL_LOCK:
        try:
            with open(pool_path, "r", encoding="utf-8") as pool_file:
                pool = json.load(pool_file)
            for entry in pool.get("sessions", []):
                if isinstance(entry, dict) and entry.get("id") == session_id:
                    entry["status"] = "invalid"
                    entry["failure_count"] = int(entry.get("failure_count") or 0) + 1
                    entry["last_error"] = message
                    entry["invalidated_at"] = datetime.now().isoformat()
                    entry["verification_status"] = "failed"
                    entry["verified_at"] = datetime.now().astimezone().isoformat()
                    entry["verification_message"] = (
                        "Session gagal autentikasi saat actor TikTok berjalan."
                    )
                    entry["search_status"] = "invalid"
                    entry["search_failure_count"] = int(
                        entry.get("search_failure_count") or 0
                    ) + 1
                    entry["search_cooldown_until"] = None
                    entry["search_verification_message"] = message
                    break
            if pool.get("active_session_id") == session_id:
                replacement = next(
                    (
                        entry
                        for entry in pool.get("sessions", [])
                        if entry.get("id") != session_id and _tiktok_lane_ready(entry)
                    ),
                    None,
                )
                pool["active_session_id"] = replacement.get("id") if replacement else None
                active_file = os.path.join(ENGINE_DIR, "session", "tt_session.json")
                if replacement:
                    with open(active_file, "w", encoding="utf-8") as output:
                        json.dump(
                            _tiktok_session_payload(replacement),
                            output,
                            ensure_ascii=False,
                            indent=2,
                        )
                elif os.path.isfile(active_file):
                    os.remove(active_file)
            with open(pool_path, "w", encoding="utf-8") as pool_file:
                json.dump(pool, pool_file, ensure_ascii=False, indent=2)
        except (OSError, json.JSONDecodeError):
            return


def _global_challenge_cooldown_path() -> str:
    return os.path.join(ENGINE_DIR, "session", "tt_search_global_cooldown.json")


def _global_challenge_cooldown_until() -> Optional[datetime]:
    try:
        with open(_global_challenge_cooldown_path(), "r", encoding="utf-8") as cooldown_file:
            payload = json.load(cooldown_file)
        raw_until = str(payload.get("cooldown_until") or "").strip()
        if not raw_until:
            return None
        cooldown_until = datetime.fromisoformat(raw_until)
        if cooldown_until.tzinfo is None:
            cooldown_until = cooldown_until.replace(tzinfo=datetime.now().astimezone().tzinfo)
        if cooldown_until <= datetime.now().astimezone():
            return None
        return cooldown_until
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        return None


def _assert_global_challenge_cooldown_clear() -> None:
    cooldown_until = _global_challenge_cooldown_until()
    if cooldown_until is None:
        return
    raise RuntimeError(
        "TikTok global challenge cooldown aktif sampai "
        f"{cooldown_until.astimezone().isoformat(timespec='seconds')}"
    )


def _write_global_challenge_cooldown(cooldown_until: datetime, message: str) -> None:
    cooldown_path = _global_challenge_cooldown_path()
    os.makedirs(os.path.dirname(cooldown_path), exist_ok=True)
    temporary_path = f"{cooldown_path}.tmp"
    payload = {
        "challenged_at": datetime.now().astimezone().isoformat(),
        "cooldown_until": cooldown_until.astimezone().isoformat(),
        "reason": message[:500],
    }
    try:
        with open(temporary_path, "w", encoding="utf-8") as cooldown_file:
            json.dump(payload, cooldown_file, ensure_ascii=False, indent=2)
        os.replace(temporary_path, cooldown_path)
    except OSError:
        return


def _mark_lane_challenged(session_id: str, message: str) -> None:
    """Quarantine a CAPTCHA lane temporarily without declaring its login dead."""
    pool_path = os.path.join(ENGINE_DIR, "session", "tt_session.pool.json")
    cooldown_minutes = max(
        1,
        min(1_440, int(os.getenv("TIKTOK_SEARCH_CHALLENGE_COOLDOWN_MINUTES", "60"))),
    )
    cooldown_until = datetime.now().astimezone() + timedelta(minutes=cooldown_minutes)
    _write_global_challenge_cooldown(cooldown_until, message)
    with _SESSION_POOL_LOCK:
        try:
            with open(pool_path, "r", encoding="utf-8") as pool_file:
                pool = json.load(pool_file)
            for entry in pool.get("sessions", []):
                if isinstance(entry, dict) and entry.get("id") == session_id:
                    entry["status"] = "cooldown"
                    entry["failure_count"] = int(entry.get("failure_count") or 0) + 1
                    entry["challenge_count"] = int(entry.get("challenge_count") or 0) + 1
                    entry["last_error"] = message
                    entry["challenged_at"] = datetime.now().astimezone().isoformat()
                    entry["cooldown_until"] = cooldown_until.isoformat()
                    entry["search_status"] = "cooldown"
                    entry["search_failure_count"] = int(
                        entry.get("search_failure_count") or 0
                    ) + 1
                    entry["search_cooldown_until"] = cooldown_until.isoformat()
                    entry["search_verification_message"] = message
                    entry["verification_message"] = (
                        "Login masih terverifikasi, tetapi pencarian TikTok meminta "
                        f"challenge. Dicoba kembali setelah cooldown {cooldown_minutes} menit."
                    )
                    break
            if pool.get("active_session_id") == session_id:
                pool["active_session_id"] = None
            with open(pool_path, "w", encoding="utf-8") as pool_file:
                json.dump(pool, pool_file, ensure_ascii=False, indent=2)
        except (OSError, json.JSONDecodeError):
            return


def _merge_parallel_results(
    results: list[dict],
    limit: int,
    lanes: int,
    errors: list[str],
    max_concurrent_lanes: int,
    attempted_lanes: int,
    exclude_post_ids: list[str] | None = None,
    unique_candidate_target: int = 300,
    new_candidate_target: int = 300,
    continuation: dict[str, Any] | None = None,
) -> dict:
    merged = dict(results[0])
    posts: list[dict] = []
    excluded = {str(value).strip() for value in (exclude_post_ids or []) if str(value).strip()}
    seen: set[str] = set(excluded)
    duplicate_skipped = 0
    for result in results:
        for post in result.get("posts", []) if isinstance(result.get("posts"), list) else []:
            if not isinstance(post, dict):
                continue
            identity = str(
                post.get("video_id")
                or post.get("id")
                or post.get("url")
                or ""
            )
            if identity and identity in seen:
                duplicate_skipped += 1
                continue
            if identity:
                seen.add(identity)
            posts.append(post)
            if len(posts) >= limit:
                break
        if len(posts) >= limit:
            break
    merged["posts"] = posts
    merged["total_fetched"] = len(posts)
    effective_new_target = max(0, min(limit, int(new_candidate_target or 0)))
    target_reached = len(posts) >= effective_new_target
    empty = len(posts) == 0
    deadline_reached = any(
        isinstance(result.get("search_diagnostics"), dict)
        and result["search_diagnostics"].get("deadline_reached") is True
        for result in results
    )
    merged["empty"] = empty
    merged["target_reached"] = target_reached
    merged["partial"] = 0 < len(posts) < effective_new_target
    merged["target_shortfall"] = max(0, effective_new_target - len(posts))
    merged["outcome"] = (
        "target_reached"
        if target_reached
        else str(merged.get("outcome") or "empty_unverified")
        if empty
        else "partial"
    )
    merged["dedupeDiagnostics"] = {
        "targetUnique": max(1, int(unique_candidate_target or 300)),
        "newCandidateTarget": max(0, int(new_candidate_target or 0)),
        "newCandidates": len(posts),
        "duplicateSkipped": duplicate_skipped,
        "excludedCount": len(excluded),
        "continuation": continuation or {},
        "stopReason": (
            "target_reached"
            if target_reached
            else "deadline_reached"
            if deadline_reached
            else str(merged.get("outcome") or "empty_unverified")
            if empty
            else "query_plan_exhausted"
        ),
    }
    diagnostics = [
        result.get("search_diagnostics")
        for result in results
        if isinstance(result.get("search_diagnostics"), dict)
    ]
    if diagnostics:
        cursor_watermarks = {
            str(query): state
            for diagnostic in diagnostics
            for query, state in (
                diagnostic.get("cursor_watermarks", {}).items()
                if isinstance(diagnostic.get("cursor_watermarks"), dict)
                else []
            )
            if isinstance(state, dict)
        }
        planned_queries = list(
            dict.fromkeys(
                str(query)
                for diagnostic in diagnostics
                for query in diagnostic.get("planned_queries", [])
                if str(query).strip()
            )
        )
        planned_query_lanes = [
            lane
            for diagnostic in diagnostics
            for lane in diagnostic.get("planned_query_lanes", [])
            if isinstance(lane, dict)
        ]
        merged["search_diagnostics"] = {
            "require_all_terms": any(
                diagnostic.get("require_all_terms") is True for diagnostic in diagnostics
            ),
            "tiered_keyword_variants": any(
                diagnostic.get("tiered_keyword_variants") is True for diagnostic in diagnostics
            ),
            "tiered_keyword_variant_round": max(
                int(diagnostic.get("tiered_keyword_variant_round") or 0)
                for diagnostic in diagnostics
            ),
            "collection_scope": "all_available",
            "date_filter_applied": False,
            "planned_queries": planned_queries,
            "planned_query_lanes": planned_query_lanes,
            "keyword_classification": next(
                (
                    str(diagnostic.get("keyword_classification"))
                    for diagnostic in diagnostics
                    if diagnostic.get("keyword_classification")
                ),
                "legacy",
            ),
            "executed_queries": sum(
                int(diagnostic.get("executed_queries") or 0)
                for diagnostic in diagnostics
            ),
            "budget_seconds": sum(
                int(diagnostic.get("budget_seconds") or 0)
                for diagnostic in diagnostics
            ),
            "raw_unique_candidates": sum(
                int(diagnostic.get("raw_unique_candidates") or 0)
                for diagnostic in diagnostics
            ),
            "returned_candidates": len(posts),
            "elapsed_ms": sum(
                int(diagnostic.get("elapsed_ms") or 0)
                for diagnostic in diagnostics
            ),
            "deadline_reached": deadline_reached,
            "cursor_watermarks": cursor_watermarks,
            "stop_reason": (
                "target_reached"
                if target_reached
                else "deadline_reached"
                if deadline_reached
                else str(merged.get("outcome") or "empty_unverified")
                if empty
                else "query_plan_exhausted"
            ),
            "searched_sources": [
                source
                for diagnostic in diagnostics
                for source in diagnostic.get("searched_sources", [])
                if isinstance(source, dict)
            ],
        }
    merged["session_parallel"] = {
        "mode": "failover",
        "requested_lanes": lanes,
        "available_lanes": lanes,
        "attempted_lanes": attempted_lanes,
        "skipped_lanes": max(0, lanes - attempted_lanes),
        "successful_lanes": len(results),
        "failed_lanes": len(errors),
        "fallback_used": attempted_lanes > 1,
        "max_concurrent_lanes": max_concurrent_lanes,
    }
    return merged


def _run_parallel_search(
    *,
    keyword: str,
    hashtag: str,
    max_posts: int,
    media_only: bool,
    official_media_accounts: list[str],
    expanded_terms: list[str],
    session_concurrency: int,
    use_all_sessions: bool = False,
    require_all_terms: bool = False,
    exclude_post_ids: list[str] | None = None,
    unique_candidate_target: int = 300,
    new_candidate_target: int = 300,
    continuation: dict[str, Any] | None = None,
    request_deadline_monotonic: float | None = None,
    tiered_keyword_variants: bool = False,
    tiered_keyword_variant_round: int = 0,
) -> dict:
    # One challenge normally represents the current browser/IP activity, not a
    # single bad account. Persist a shared cooldown so Dataset/Schedule cannot
    # immediately consume every verified backup session.
    _assert_global_challenge_cooldown_clear()
    deadline = request_deadline_monotonic or (
        time.monotonic() + TIKTOK_SYNC_SEARCH_DEADLINE_SECONDS
    )

    def remaining_lane_seconds() -> int:
        return max(
            0,
            int(deadline - time.monotonic()) - TIKTOK_LANE_RESPONSE_MARGIN_SECONDS,
        )

    def assert_lane_budget() -> int:
        remaining = remaining_lane_seconds()
        if remaining < TIKTOK_MIN_LANE_BUDGET_SECONDS:
            raise RuntimeError(
                "TikTok request deadline reached before a new browser lane could start"
            )
        return remaining

    worker_limit = max(
        1,
        min(MAX_PARALLEL_SESSION_WORKERS, int(session_concurrency or 1)),
    )
    # Keep additional verified accounts as reserves for later requests. One
    # search may inspect at most three ordered failover candidates.
    candidate_limit = MAX_PARALLEL_SESSION_WORKERS if use_all_sessions else worker_limit
    lanes = _parallel_session_lanes(candidate_limit)[:candidate_limit]
    if not lanes:
        timeout_cap = assert_lane_budget()
        result = (
            _run_search_hashtag(
                hashtag,
                max_posts,
                timeout_cap_seconds=timeout_cap,
            )
            if hashtag
            else _run_search_keyword(
                keyword,
                max_posts,
                media_only,
                official_media_accounts,
                require_all_terms=require_all_terms,
                timeout_cap_seconds=timeout_cap,
                continuation=continuation,
                tiered_keyword_variants=tiered_keyword_variants,
                tiered_keyword_variant_round=tiered_keyword_variant_round,
            )
        )
        return _merge_parallel_results(
            [result],
            max_posts,
            1,
            [],
            1,
            1,
            exclude_post_ids,
            unique_candidate_target,
            new_candidate_target,
            continuation,
        )

    # Session lanes are failover candidates, not recall shards. The first
    # successful (including checkpoint-partial) result ends this HTTP request.
    # More recall is handled by the scheduler's bounded adaptive recovery so a
    # pair of long browser lanes can never cross the adapter timeout together.
    def run_lane(lane: dict[str, str], timeout_cap: int) -> dict:
        env = _lane_env(lane, max_posts)
        search_budget = min(
            int(env["TIKTOK_KEYWORD_SEARCH_BUDGET_SECONDS"]),
            max(30, timeout_cap - 30),
        )
        env["TIKTOK_KEYWORD_SEARCH_BUDGET_SECONDS"] = str(search_budget)
        env["TIKTOK_KEYWORD_SUBPROCESS_TIMEOUT_SECONDS"] = str(timeout_cap)
        if hashtag:
            return _run_search_hashtag(
                hashtag,
                max_posts,
                env,
                timeout_cap_seconds=timeout_cap,
            )
        return _run_search_keyword(
            keyword,
            max_posts,
            media_only,
            official_media_accounts,
            env,
            require_all_terms,
            timeout_cap_seconds=timeout_cap,
            continuation=continuation,
            tiered_keyword_variants=tiered_keyword_variants,
            tiered_keyword_variant_round=tiered_keyword_variant_round,
        )

    # TikTok uses one browser/session at a time. A successful lane completes
    # the request immediately. The next ready lane is attempted only after a
    # proven authentication/CAPTCHA failure, never to expand ordinary recall.
    successful: list[dict] = []
    errors: list[str] = []
    attempted_lanes = 0
    for lane_index, lane in enumerate(lanes, start=1):
        timeout_cap = assert_lane_budget()
        attempted_lanes += 1
        lane_started_at = time.monotonic()
        _log_session_failover(
            "lane_started",
            lane_index=lane_index,
            available_lanes=len(lanes),
            requested_posts=max_posts,
        )
        _mark_lane_used(lane["id"])
        try:
            result = run_lane(lane, timeout_cap)
            if result.get("success") is False:
                raise RuntimeError(str(result.get("error") or "TikTok lane gagal"))
            successful.append(result)
            diagnostics = result.get("search_diagnostics", {})
            _log_session_failover(
                "lane_completed",
                lane_index=lane_index,
                available_lanes=len(lanes),
                returned_posts=int(result.get("total_fetched") or 0),
                duration_ms=round((time.monotonic() - lane_started_at) * 1000),
                remaining_lanes_skipped=max(0, len(lanes) - lane_index),
                partial=bool(result.get("partial")),
                stop_reason=diagnostics.get("stop_reason", "unknown"),
            )
            break
        except Exception as error:
            message = str(error)
            errors.append(message)
            authentication_failure = _authentication_failure(message)
            challenge_failure = _challenge_failure(message)
            _log_session_failover(
                "lane_failed",
                lane_index=lane_index,
                available_lanes=len(lanes),
                duration_ms=round((time.monotonic() - lane_started_at) * 1000),
                failure_kind=(
                    "session_invalid"
                    if authentication_failure
                    else "challenge_cooldown"
                    if challenge_failure
                    else "non_session_error"
                ),
                will_try_next=authentication_failure and lane_index < len(lanes),
                error=message[:500],
            )
            if authentication_failure:
                _mark_lane_invalid(lane["id"], message)
                continue
            if challenge_failure:
                # A challenge is commonly tied to the current browser/IP
                # activity, not proof that the account logged out. Quarantine
                # this lane and stop the request so one search does not burn
                # every healthy backup session in quick succession.
                _mark_lane_challenged(lane["id"], message)
                raise
            raise
    if not successful:
        raise RuntimeError(errors[0] if errors else "Semua session TikTok gagal")
    return _merge_parallel_results(
        successful,
        max_posts,
        len(lanes),
        errors,
        1,
        attempted_lanes,
        exclude_post_ids,
        unique_candidate_target,
        new_candidate_target,
        continuation,
    )

# ============================================================================
# CSV
# ============================================================================

SEARCH_CSV_FIELDS = [
    "rank", "source", "search_source_tag",
    "video_id", "url", "username", "full_name", "is_verified",
    "caption", "hashtags",
    "like_count", "comment_count", "share_count", "play_count", "collect_count",
    "duration", "music_title",
    "create_time_iso",
]

def _posts_to_csv_rows(posts: list) -> list:
    rows = []
    for p in posts:
        rows.append({
            "rank":              p.get("rank", ""),
            "source":            p.get("source", ""),
            "search_source_tag": p.get("search_source_tag", ""),
            "video_id":          p.get("video_id", ""),
            "url":               p.get("url", ""),
            "username":          p.get("username", ""),
            "full_name":         p.get("full_name", ""),
            "is_verified":       p.get("is_verified", False),
            "caption":           p.get("caption", ""),
            "hashtags":          "|".join(p.get("hashtags", []) or []),
            "like_count":        p.get("like_count", 0),
            "comment_count":     p.get("comment_count", 0),
            "share_count":       p.get("share_count", 0),
            "play_count":        p.get("play_count", 0),
            "collect_count":     p.get("collect_count", 0),
            "duration":          p.get("duration", 0),
            "music_title":       p.get("music_title", ""),
            "create_time_iso":   p.get("create_time_iso", ""),
        })
    return rows

def _rows_to_csv_bytes(rows: list, fieldnames: list) -> bytes:
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=fieldnames, extrasaction="ignore")
    writer.writeheader()
    writer.writerows(rows)
    return buf.getvalue().encode("utf-8-sig")

# ============================================================================
# ENDPOINTS
# ============================================================================

@tiktok_search_router.post("/api/search/discover")
def search_discover(req: DiscoverRequest):
    q = (req.query or "").strip()
    if not q:
        return _failure("Query kosong")
    try:
        with exclusive_browser_execution():
            result = _run_discover(q)
        if not result.get("success"):
            return _failure(result.get("error") or "Discover gagal", result)
        return _success(result, f"{len(result.get('hashtags', []))} hashtag ditemukan")
    except Exception as e:
        traceback.print_exc()
        return _failure(f"Discover error: {str(e)}")

@tiktok_search_router.post("/api/search/hashtag")
def search_hashtag_endpoint(req: SearchHashtagRequest):
    max_posts = max(1, min(req.max_posts, 500))
    request_deadline = time.monotonic() + TIKTOK_SYNC_SEARCH_DEADLINE_SECONDS
    try:
        with exclusive_browser_execution():
            result = _run_parallel_search(
                keyword=(req.keyword or req.hashtag).strip(),
                hashtag=req.hashtag,
                max_posts=max_posts,
                media_only=False,
                official_media_accounts=[],
                expanded_terms=req.expanded_terms,
                session_concurrency=req.session_concurrency,
                use_all_sessions=req.use_all_sessions,
                require_all_terms=req.require_all_terms,
                exclude_post_ids=req.exclude_post_ids[:1000],
                unique_candidate_target=req.unique_candidate_target,
                new_candidate_target=req.new_candidate_target,
                continuation=req.continuation,
                request_deadline_monotonic=request_deadline,
            )
        if result.get("success"):
            fn = f"tt_search_tag_{_sanitize(result.get('hashtag', 'tag'))}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
            _local_save_json(result, fn)
            result["_meta"] = {"saved_file": fn}
            return _success(result, f"#{result.get('hashtag')}: {result.get('total_fetched', 0)} video")
        return _failure(result.get("error") or "Pencarian hashtag gagal", result)
    except Exception as e:
        traceback.print_exc()
        return _failure(f"Hashtag search error: {str(e)}")

@tiktok_search_router.post("/api/search/keyword")
def search_keyword_endpoint(req: SearchKeywordRequest):
    max_posts = max(1, min(req.max_posts, 500))
    request_deadline = time.monotonic() + TIKTOK_SYNC_SEARCH_DEADLINE_SECONDS
    continuation = _load_search_continuation(req.continuation)
    try:
        with exclusive_browser_execution():
            result = _run_parallel_search(
                keyword=req.keyword,
                hashtag="",
                max_posts=max_posts,
                media_only=req.media_only,
                official_media_accounts=req.official_media_accounts,
                expanded_terms=req.expanded_terms,
                session_concurrency=req.session_concurrency,
                use_all_sessions=req.use_all_sessions,
                require_all_terms=req.require_all_terms,
                exclude_post_ids=req.exclude_post_ids[:1000],
                unique_candidate_target=req.unique_candidate_target,
                new_candidate_target=req.new_candidate_target,
                continuation=continuation,
                request_deadline_monotonic=request_deadline,
                tiered_keyword_variants=req.tiered_keyword_variants,
                tiered_keyword_variant_round=req.tiered_keyword_variant_round,
            )
        _save_search_continuation(continuation, result)
        diagnostics = result.get("search_diagnostics", {})
        print(
            "[tiktok-search-diagnostics] "
            + json.dumps(
                {
                    "event": "tiktok_keyword_search_completed",
                    "query": req.keyword,
                    "require_all_terms": req.require_all_terms,
                    "collection_scope": diagnostics.get(
                        "collection_scope", "all_available"
                    ),
                    "date_filter_applied": diagnostics.get(
                        "date_filter_applied", False
                    ),
                    "requested_candidates": max_posts,
                    "returned_candidates": result.get("total_fetched", 0),
                    "planned_queries": diagnostics.get("planned_queries", []),
                    "planned_query_lanes": diagnostics.get("planned_query_lanes", []),
                    "keyword_classification": diagnostics.get(
                        "keyword_classification", "legacy"
                    ),
                    "executed_queries": diagnostics.get("executed_queries", 0),
                    "raw_unique_candidates": diagnostics.get("raw_unique_candidates", 0),
                    "elapsed_ms": diagnostics.get("elapsed_ms", 0),
                    "deadline_reached": diagnostics.get("deadline_reached", False),
                    "stop_reason": diagnostics.get("stop_reason", "unknown"),
                    "query_results": [
                        {
                            "query": source.get("query"),
                            "mode": source.get("mode", "Top"),
                            "fetched": source.get("fetched", 0),
                            "duration_ms": source.get("duration_ms", 0),
                        }
                        for source in diagnostics.get("searched_sources", [])
                        if isinstance(source, dict)
                    ],
                    "successful_lanes": (result.get("session_parallel") or {}).get(
                        "successful_lanes", 1
                    ),
                    "failed_lanes": (result.get("session_parallel") or {}).get(
                        "failed_lanes", 0
                    ),
                    "attempted_lanes": (result.get("session_parallel") or {}).get(
                        "attempted_lanes", 1
                    ),
                    "skipped_lanes": (result.get("session_parallel") or {}).get(
                        "skipped_lanes", 0
                    ),
                    "fallback_used": (result.get("session_parallel") or {}).get(
                        "fallback_used", False
                    ),
                },
                ensure_ascii=False,
            ),
            flush=True,
        )
        if result.get("success"):
            fn = f"tt_search_kw_{_sanitize(req.keyword)[:40]}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
            _local_save_json(result, fn)
            result["_meta"] = {"saved_file": fn}
            return _success(result, f"'{req.keyword}': {result.get('total_fetched', 0)} video")
        return _failure(result.get("error") or "Pencarian keyword gagal", result)
    except Exception as e:
        traceback.print_exc()
        print(
            "[tiktok-search-diagnostics] "
            + json.dumps(
                {
                    "event": "tiktok_keyword_search_failed",
                    "query": req.keyword,
                    "require_all_terms": req.require_all_terms,
                    "requested_candidates": max_posts,
                    "error_type": type(e).__name__,
                    "error": str(e)[:500],
                },
                ensure_ascii=False,
            ),
            flush=True,
        )
        return _failure(f"Keyword search error: {str(e)}")

@tiktok_search_router.post("/api/download/search-csv")
def download_search_csv(req: DownloadSearchCsvRequest):
    rows = _posts_to_csv_rows(req.posts)
    data = _rows_to_csv_bytes(rows, SEARCH_CSV_FIELDS)
    fname = _sanitize(f"{req.filename_hint}_videos.csv")
    return StreamingResponse(
        io.BytesIO(data),
        media_type="text/csv; charset=utf-8-sig",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )

# ============================================================================
# DEEP SEARCH (background jobs)
# ============================================================================

@tiktok_search_router.post("/api/search/deep/hashtag")
def deep_search_hashtag(req: DeepHashtagRequest):
    q = (req.hashtag or "").strip().lstrip("#")
    if not q:
        return _failure("Hashtag kosong")
    try:
        # FIX: tambah engine dir ke sys.path sebelum import lazy
        if ENGINE_DIR not in sys.path:
            sys.path.insert(0, ENGINE_DIR)
        from tiktok_search_checkpoint import create_job
        config = {
            "max_related_hashtags": req.max_related_hashtags,
            "include_top":          req.include_top,
        }
        job_id = create_job(mode="hashtag", query=q, config=config)
        return _success({"job_id": job_id, "mode": "hashtag", "query": q})
    except Exception as e:
        traceback.print_exc()
        return _failure(f"Deep search error: {str(e)}")

@tiktok_search_router.post("/api/search/deep/keyword")
def deep_search_keyword(req: DeepKeywordRequest):
    q = (req.keyword or "").strip()
    if not q:
        return _failure("Keyword kosong")
    try:
        if ENGINE_DIR not in sys.path:
            sys.path.insert(0, ENGINE_DIR)
        from tiktok_search_checkpoint import create_job
        config = {"max_hashtags": req.max_hashtags}
        job_id = create_job(mode="keyword", query=q, config=config)
        return _success({"job_id": job_id, "mode": "keyword", "query": q})
    except Exception as e:
        traceback.print_exc()
        return _failure(f"Deep search error: {str(e)}")

@tiktok_search_router.get("/api/search/deep/jobs")
def list_deep_jobs():
    try:
        if ENGINE_DIR not in sys.path:
            sys.path.insert(0, ENGINE_DIR)
        from tiktok_search_checkpoint import list_all_jobs
        jobs = list_all_jobs()
        return _success({"jobs": jobs, "count": len(jobs)})
    except Exception as e:
        return _failure(f"List jobs error: {str(e)}")

@tiktok_search_router.get("/api/search/deep/jobs/{job_id}")
def get_deep_job(job_id: str):
    try:
        if ENGINE_DIR not in sys.path:
            sys.path.insert(0, ENGINE_DIR)
        from tiktok_search_checkpoint import get_job
        state = get_job(job_id)
        if not state:
            return _failure(f"Job {job_id} tidak ditemukan")
        return _success(state)
    except Exception as e:
        return _failure(f"Get job error: {str(e)}")

@tiktok_search_router.get("/api/search/deep/jobs/{job_id}/posts")
def get_deep_job_posts(job_id: str):
    try:
        if ENGINE_DIR not in sys.path:
            sys.path.insert(0, ENGINE_DIR)
        from tiktok_search_checkpoint import get_job_posts, get_job
        state = get_job(job_id)
        if not state:
            return _failure(f"Job {job_id} tidak ditemukan")
        posts = get_job_posts(job_id)
        return _success({"posts": posts, "total": len(posts)})
    except Exception as e:
        return _failure(f"Get posts error: {str(e)}")

@tiktok_search_router.post("/api/search/deep/jobs/{job_id}/cancel")
def cancel_deep_job(job_id: str):
    try:
        if ENGINE_DIR not in sys.path:
            sys.path.insert(0, ENGINE_DIR)
        from tiktok_search_checkpoint import cancel_job
        ok = cancel_job(job_id)
        return _success({"job_id": job_id, "cancelled": ok})
    except Exception as e:
        return _failure(f"Cancel error: {str(e)}")

@tiktok_search_router.delete("/api/search/deep/jobs/{job_id}")
def delete_deep_job(job_id: str):
    try:
        if ENGINE_DIR not in sys.path:
            sys.path.insert(0, ENGINE_DIR)
        from tiktok_search_checkpoint import delete_job
        ok = delete_job(job_id)
        return _success({"job_id": job_id, "deleted": ok})
    except Exception as e:
        return _failure(f"Delete error: {str(e)}")
