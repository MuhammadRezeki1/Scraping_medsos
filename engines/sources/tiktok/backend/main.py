# ============================================================
# main.py — FastAPI Bridge untuk TikTok Scraper UI
# ============================================================
# v3.5.1 — FIX BOOLEAN INJECTION + ANTI-CAPTCHA IMPROVEMENTS
#   ✅ Fix: py_bool() untuk semua boolean injection
#   ✅ Fix: _job_scrape_video_unified parameter passing
#   ✅ Fix: _scrape_video_unified_engine f-string boolean
#   ✅ Tambah: auto session refresh sebelum scrape
#   ✅ Tambah: better error handling untuk CAPTCHA/timeout
#   ✅ Tambah: checkpoint scraping (batch bertahap)
#   ✅ Fix: _estimate_checkpoint_timeout lebih longgar (max 3 jam)
#   ✅ Import TikTokScraperV58 tetap dipakai
#   ✅ Tambah: Deep search endpoints (tiktok_search_endpoints)
# ============================================================

import os
import sys
import re
import json
import hashlib
import time
import uuid
import atexit
import logging
import signal
import tempfile
import threading
import subprocess
import requests
from datetime import datetime
from typing import List, Optional, Any, Dict

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

# ── Integrasi Deep Search TikTok ───────────────────────────────────────────
# File tiktok_search_endpoints.py berada di folder yang sama dengan main.py
from tiktok_browser_runtime import (
    exclusive_browser_execution,
    register_after_search,
    register_before_search,
)
from tiktok_comment_lanes import CommentLaneManager
from tiktok_search_endpoints import tiktok_search_router

# `tiktok_search_checkpoint` di-import secara lazy oleh endpoint terkait,
# tapi kita tetap import di sini untuk keperluan health endpoint.
try:
    from engine.tiktok_search_checkpoint import (
        create_job   as _search_create_job,
        list_all_jobs as _search_list_jobs,
        get_job      as _search_get_job,
    )
except Exception:
    _search_create_job = None
    _search_list_jobs = None
    _search_get_job = None

# ════════════════════════════════════════════════════════════════
# KONFIGURASI
# ════════════════════════════════════════════════════════════════

_HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE_DIR = os.environ.get("TIKTOK_ENGINE_DIR", os.path.join(_HERE, "engine"))

# Temporary scripts di folder sistem (bukan di backend)
SCRIPT_TMP_DIR = os.path.join(tempfile.gettempdir(), "tiktok_scraper_tmp")
os.makedirs(SCRIPT_TMP_DIR, exist_ok=True)

OUTPUT_VIDEO_DIR   = os.path.join(ENGINE_DIR, "output_tiktok")
OUTPUT_PROFILE_DIR = os.path.join(ENGINE_DIR, "output_tiktok_profiles")

VIDEO_TIMEOUT   = int(os.environ.get("TIKTOK_VIDEO_TIMEOUT", "900"))
PROFILE_TIMEOUT = int(os.environ.get("TIKTOK_PROFILE_TIMEOUT", "300"))
CHECKPOINT_TIMEOUT = int(os.environ.get("TIKTOK_CHECKPOINT_TIMEOUT", "3600"))

JOB_TTL_SECONDS = int(os.environ.get("TIKTOK_JOB_TTL", "3600"))

# ── Anti-CAPTCHA: nama class scraper yang aktif ──────────────
SCRAPER_CLASS = os.environ.get("TIKTOK_SCRAPER_CLASS", "TikTokScraperV58")

os.makedirs(OUTPUT_VIDEO_DIR, exist_ok=True)
os.makedirs(OUTPUT_PROFILE_DIR, exist_ok=True)


# ════════════════════════════════════════════════════════════════
# HELPER — PYTHON BOOL LITERAL (CRITICAL FIX)
# ════════════════════════════════════════════════════════════════

def py_bool(val: bool) -> str:
    """
    Konversi Python bool ke string literal Python yang aman untuk
    di-inject ke dalam f-string subprocess script.

    MASALAH:
        json.dumps(True)  → "true"   ← Python tidak kenal 'true' (itu JSON/JS)
        json.dumps(False) → "false"  ← sama, NameError di subprocess

    SOLUSI:
        py_bool(True)  → "True"   ← Python literal yang valid
        py_bool(False) → "False"  ← Python literal yang valid
    """
    return "True" if val else "False"


# ════════════════════════════════════════════════════════════════
# ERROR PATTERNS
# ════════════════════════════════════════════════════════════════

FATAL_ERROR_PATTERNS = [
    "page.content: unable to retrieve content",
    "unable to retrieve content because the page is navigating",
    "frame was detached",
    "navigation failed",
    "net::err_",
    "redirect login",
    "session expired",
    "403 access denied",
    "navigasi gagal setelah",
    "tidak bisa extract video_id",
    "gagal inject cookies",
    "captcha",
    "verifikasi",
    "verification",
]


def _is_fatal_error(error_msg: str) -> bool:
    if not error_msg:
        return False
    low = error_msg.lower()
    return any(pat in low for pat in FATAL_ERROR_PATTERNS)


def _is_valid_scrape_result(data: dict) -> tuple[bool, str]:
    engine_error = str(data.get("error", "") or "")
    has_video_id = bool(data.get("video_id", ""))
    has_username = bool(data.get("username", ""))
    comments_cnt = data.get("comments_count", 0) or len(data.get("comments", []))

    if engine_error and _is_fatal_error(engine_error):
        return False, f"Fatal error: {engine_error[:200]}"

    if engine_error and not has_video_id:
        return False, f"Error tanpa video_id: {engine_error[:200]}"

    if engine_error and comments_cnt == 0 and not has_video_id:
        return False, f"Error tanpa data: {engine_error[:200]}"

    if not has_video_id and not has_username:
        reason = engine_error if engine_error else (
            "Tidak dapat mengambil data — halaman gagal dimuat atau session expired"
        )
        return False, reason

    return True, ""


# ════════════════════════════════════════════════════════════════
# LOGGING
# ════════════════════════════════════════════════════════════════

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s │ %(levelname)-7s │ %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("tiktok-bridge")


def dbg(msg: str):  log.info("🔍 " + msg)
def ok(msg: str):   log.info("✅ " + msg)
def warn(msg: str): log.warning("⚠️  " + msg)
def err(msg: str):  log.error("❌ " + msg)


# ════════════════════════════════════════════════════════════════
# FASTAPI APP
# ════════════════════════════════════════════════════════════════

app = FastAPI(title="TikTok Scraper Bridge", version="3.5.1")

# CORS: default allow all (*) untuk kemudahan dev/personal deploy.
# Override via env: CORS_ORIGINS="https://mydomain.com,https://other.com"
_cors_env = os.environ.get("CORS_ORIGINS", "*")
_cors_origins: list[str] = ["*"] if _cors_env.strip() == "*" else [
    o.strip() for o in _cors_env.split(",") if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Register deep search router ──────────────────────────────────────────
app.include_router(tiktok_search_router)


# ════════════════════════════════════════════════════════════════
# RESPONSE HELPERS
# ════════════════════════════════════════════════════════════════

def success(data: Any, message: str = "Success") -> Dict:
    return {
        "success": True,
        "message": message,
        "timestamp": datetime.now().isoformat(),
        "data": data,
    }


# ════════════════════════════════════════════════════════════════
# REQUEST MODELS
# ════════════════════════════════════════════════════════════════

class VideoScrapeRequest(BaseModel):
    url: str
    max_comments: int = Field(default=100, ge=1, le=500)


class BatchVideoScrapeRequest(BaseModel):
    urls: List[str]
    max_comments: int = Field(default=100, ge=1, le=500)


class ProfileScrapeRequest(BaseModel):
    username: str


class UnifiedVideoScrapeRequest(BaseModel):
    url: str
    max_comments: int = Field(default=100, ge=1, le=500)
    include_replies: bool = True
    max_replies_per_comment: int = Field(default=20, ge=0, le=200)
    scrape_likers: bool = True
    max_likers: int = Field(default=500, ge=0, le=2000)


class CheckpointVideoScrapeRequest(BaseModel):
    url: str
    batch_size: int = Field(default=300, ge=20, le=1000)
    max_total: int = Field(default=10, ge=1, le=100)
    sort_type: int = Field(default=0, ge=0, le=5)
    cooldown_min: int = Field(default=10, ge=0, le=300)
    cooldown_max: int = Field(default=20, ge=0, le=600)
    analyze_sentiment: bool = False
    adaptive: bool = False
    confidence_threshold: float = Field(default=0.92, ge=0.5, le=1.0)
    expected_comment_count: int = Field(default=0, ge=0, le=2_000_000_000)


class CookieSaveRequest(BaseModel):
    cookies_json: str


# ════════════════════════════════════════════════════════════════
# JOB STORE (in-memory, thread-safe)
# ════════════════════════════════════════════════════════════════

_jobs: Dict[str, Dict[str, Any]] = {}
_jobs_lock = threading.Lock()
_cancelled_jobs: set[str] = set()
_job_cancel_events: Dict[str, threading.Event] = {}
_job_context = threading.local()

def _new_job(kind: str, label: str) -> str:
    job_id = uuid.uuid4().hex[:12]
    with _jobs_lock:
        _job_cancel_events[job_id] = threading.Event()
        _jobs[job_id] = {
            "job_id":      job_id,
            "kind":        kind,
            "label":       label,
            "status":      "queued",
            "created_at":  datetime.now().isoformat(),
            "started_at":  None,
            "finished_at": None,
            "result":      None,
            "error":       None,
            "saved_file":  None,
        }
    return job_id


def _update_job(job_id: str, **fields):
    with _jobs_lock:
        if job_id in _jobs:
            _jobs[job_id].update(fields)


def _get_job(job_id: str) -> Optional[Dict[str, Any]]:
    with _jobs_lock:
        j = _jobs.get(job_id)
        return dict(j) if j else None


def _cleanup_old_jobs():
    now = time.time()
    with _jobs_lock:
        to_del = []
        for jid, j in _jobs.items():
            if j["status"] in ("done", "error", "cancelled") and j.get("finished_at"):
                try:
                    fin = datetime.fromisoformat(j["finished_at"]).timestamp()
                    if now - fin > JOB_TTL_SECONDS:
                        to_del.append(jid)
                except Exception:
                    pass
        for jid in to_del:
            del _jobs[jid]
            _cancelled_jobs.discard(jid)
            _job_cancel_events.pop(jid, None)


def _run_job(job_id: str, kind: str, fn, *args):
    _cleanup_old_jobs()
    with _jobs_lock:
        if job_id in _cancelled_jobs:
            return
    dbg(f"[job {job_id}] menunggu {'comment lane' if kind == 'checkpoint' else 'engine lock'}...")

    def execute() -> None:
        with _jobs_lock:
            if job_id in _cancelled_jobs:
                return
            cancel_event = _job_cancel_events.get(job_id)
        _update_job(job_id, status="running", started_at=datetime.now().isoformat())
        dbg(f"[job {job_id}] mulai eksekusi")
        _job_context.cancel_event = cancel_event
        try:
            result = _without_sentiment(fn(*args))
            with _jobs_lock:
                cancelled = job_id in _cancelled_jobs
            if cancelled:
                return
            saved = result.get("_saved_file") if isinstance(result, dict) else None
            _update_job(
                job_id,
                status="done",
                finished_at=datetime.now().isoformat(),
                result=result,
                saved_file=saved,
            )
            ok(f"[job {job_id}] selesai")
        except Exception as e:
            with _jobs_lock:
                cancelled = job_id in _cancelled_jobs
            if cancelled:
                return
            import traceback
            tb = traceback.format_exc()[-1500:]
            _update_job(
                job_id,
                status="error",
                finished_at=datetime.now().isoformat(),
                error=str(e),
            )
            err(f"[job {job_id}] gagal: {e}\n{tb}")
        finally:
            _job_context.cancel_event = None

    if kind == "checkpoint":
        execute()
    else:
        with exclusive_browser_execution():
            execute()


def _launch_job(kind: str, label: str, fn, *args) -> str:
    job_id = _new_job(kind, label)
    t = threading.Thread(target=_run_job, args=(job_id, kind, fn, *args), daemon=True)
    t.start()
    return job_id


# ════════════════════════════════════════════════════════════════
# SUBPROCESS RUNNER
# ════════════════════════════════════════════════════════════════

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
    except subprocess.TimeoutExpired as error:
        _terminate_process_tree(process)
        stdout, stderr = process.communicate()
        raise RuntimeError(
            f"{tag} timeout setelah {timeout}s; seluruh process-tree browser dihentikan."
        ) from error
    return subprocess.CompletedProcess(
        process.args,
        process.returncode,
        stdout,
        stderr,
    )


def _run_python(script: str, timeout: int, tag: str) -> dict:
    with tempfile.NamedTemporaryFile(
        mode="w", suffix=".py", delete=False, encoding="utf-8", dir=SCRIPT_TMP_DIR
    ) as f:
        f.write(script)
        script_path = f.name

    dbg(f"[{tag}] subprocess → {os.path.basename(script_path)} (timeout {timeout}s)")
    t0 = time.time()
    try:
        env = os.environ.copy()
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUTF8"] = "1"

        proc = _run_isolated_python(
            script_path,
            timeout,
            ENGINE_DIR,
            env,
            tag,
        )

        elapsed = time.time() - t0
        dbg(f"[{tag}] selesai {elapsed:.1f}s (rc={proc.returncode})")

        if proc.stderr and proc.stderr.strip():
            for line in proc.stderr.strip().splitlines()[-60:]:
                log.info("   │ stderr │ " + line)

        if proc.stdout and proc.stdout.strip():
            for line in proc.stdout.strip().splitlines()[-30:]:
                log.info("   │ stdout │ " + line)

        if proc.returncode != 0:
            tail = (proc.stderr or "")[-2000:]

            if "no module named 'emoji'" in tail.lower():
                raise RuntimeError(
                    "Library 'emoji' belum terinstall. "
                    "Jalankan: pip install emoji\n"
                    f"(Original error: {tail[-300:]})"
                )

            raise RuntimeError(f"Engine exit {proc.returncode}.\n{tail}")

        for line in reversed((proc.stdout or "").strip().splitlines()):
            line = line.strip()
            if not line:
                continue
            try:
                return json.loads(line)
            except json.JSONDecodeError:
                continue

        raise RuntimeError(
            "Tidak ada JSON valid dari engine. "
            "Pastikan engine mencetak json.dumps(result) di akhir."
        )
    finally:
        try:
            os.unlink(script_path)
        except OSError:
            pass


_comment_lanes = CommentLaneManager(
    ENGINE_DIR,
    os.path.join(_HERE, "tiktok_comment_worker.py"),
    logger=log.info,
)


def _run_persistent_comment_worker(payload: dict, timeout: int) -> dict:
    cancel_event = getattr(_job_context, "cancel_event", None)
    return _comment_lanes.run(
        payload,
        timeout,
        cancel_check=cancel_event.is_set if cancel_event is not None else None,
    )


def _stop_comment_worker() -> None:
    _comment_lanes.stop_all()


atexit.register(_comment_lanes.stop_all)
register_before_search(_comment_lanes.pause_and_drain)
register_after_search(_comment_lanes.resume)


@app.on_event("shutdown")
def _shutdown_comment_worker() -> None:
    _comment_lanes.stop_all()


def _save_json(data: dict, filename: str, output_dir: str) -> str:
    os.makedirs(output_dir, exist_ok=True)
    fp = os.path.join(output_dir, filename)
    with open(fp, "w", encoding="utf-8") as f:
        json.dump(_without_sentiment(data), f, ensure_ascii=False, indent=2, default=str)
    ok(f"💾 tersimpan: {filename}")
    return filename


def _without_sentiment(value):
    if isinstance(value, list):
        return [_without_sentiment(item) for item in value]
    if not isinstance(value, dict):
        return value
    return {
        key: _without_sentiment(nested)
        for key, nested in value.items()
        if "sentiment" not in str(key).lower()
    }


# ════════════════════════════════════════════════════════════════
# TOP-5 LIKED COMMENTS HELPER
# ════════════════════════════════════════════════════════════════

def extract_top5_liked(result: dict) -> list:
    comments = result.get("comments", [])
    if not comments:
        return []

    sorted_comments = sorted(comments, key=lambda c: c.get("like_count", 0), reverse=True)

    top5 = []
    for rank, c in enumerate(sorted_comments[:5], start=1):
        top5.append({
            "rank":           rank,
            "username":       c.get("username", ""),
            "nickname":       c.get("nickname", ""),
            "text":           c.get("text", "")[:300],
            "like_count":     c.get("like_count", 0),
            "category":       c.get("category", "NEUTRAL"),
            "is_hate_speech": c.get("is_hate_speech", False),
            "is_toxic":       c.get("is_toxic", False),
        })
    return top5


def enrich_result_with_top5(result: dict) -> dict:
    top5 = extract_top5_liked(result)
    result["top_5_liked_comments"] = top5
    return _without_sentiment(result)


# ════════════════════════════════════════════════════════════════
# ENGINE WRAPPERS
# ════════════════════════════════════════════════════════════════

def _scrape_video_engine(url: str, max_comments: int) -> dict:
    """
    Jalankan scrape video (comments only) via subprocess.
    """
    script = f"""
import sys, json, os
sys.path.insert(0, r'{ENGINE_DIR}')

try:
    from tiktok_scraper import {SCRAPER_CLASS}
except ImportError as e:
    print(json.dumps({{"error": f"Import error: {{e}}", "success": False}}, ensure_ascii=False))
    sys.exit(1)

try:
    with {SCRAPER_CLASS}() as scraper:
        result = scraper.scrape_post_comments({json.dumps(url)}, {int(max_comments)})
        print(json.dumps(result, ensure_ascii=False, default=str))
except Exception as e:
    import traceback
    print(json.dumps({{
        "error": str(e),
        "traceback": traceback.format_exc()[-1000:],
        "success": False,
        "comments": [],
        "comments_count": 0,
    }}, ensure_ascii=False, default=str))
"""
    return _run_python(script, VIDEO_TIMEOUT, "video")


def _scrape_video_unified_engine(
    url: str,
    max_comments: int,
    include_replies: bool,
    max_replies_per_comment: int,
    scrape_likers: bool,
    max_likers: int,
) -> dict:
    """
    Jalankan scrape video unified (comments + likers) via subprocess.

    CRITICAL FIX v3.5.1: Boolean DI-INJECT sebagai Python literal (True/False),
    BUKAN json.dumps() yang menghasilkan "true"/"false" (JSON/JS lowercase)
    yang menyebabkan NameError: name 'true' is not defined di subprocess.
    """
    # PASTIKAN boolean benar-benar Python bool, bukan string
    include_replies_bool = bool(include_replies)
    scrape_likers_bool = bool(scrape_likers)

    script = f"""
import sys, json, os
sys.path.insert(0, r'{ENGINE_DIR}')

try:
    from tiktok_scraper import {SCRAPER_CLASS}
except ImportError as e:
    print(json.dumps({{"error": f"Import error: {{e}}", "success": False}}, ensure_ascii=False))
    sys.exit(1)

try:
    with {SCRAPER_CLASS}() as scraper:
        result = scraper.scrape_post_unified(
            {json.dumps(url)},
            {int(max_comments)},
            {py_bool(include_replies_bool)},
            {int(max_replies_per_comment)},
            {py_bool(scrape_likers_bool)},
            {int(max_likers)},
        )
        print(json.dumps(result, ensure_ascii=False, default=str))
except Exception as e:
    import traceback
    print(json.dumps({{
        "error": str(e),
        "traceback": traceback.format_exc()[-1000:],
        "success": False,
        "comments": [],
        "comments_count": 0,
        "likers": [],
        "likers_count": 0,
    }}, ensure_ascii=False, default=str))
"""
    return _run_python(script, VIDEO_TIMEOUT, "video-unified")


def _estimate_checkpoint_timeout(max_total: int, batch_size: int) -> int:
    """
    Estimasi timeout untuk checkpoint scraping.
    Formula lebih longgar mengakomodasi rate-limit, cooldown antar batch,
    dan kemungkinan CAPTCHA.
    """
    bs = max(1, batch_size)
    batches = max(1, -(-max_total // bs))      # ceil
    per_batch = (bs / 20) * 6 + 60             # paginasi + rate-limit + cooldown
    est = int(180 + batches * per_batch)
    # Minimal 15 menit, maksimal 3 jam
    return min(max(est, 900), 10800)


def _scrape_video_checkpoint_engine(
    url: str, batch_size: int, max_total: int, sort_type: int,
    cooldown_min: int, cooldown_max: int, analyze_sentiment: bool,
    adaptive: bool, confidence_threshold: float, expected_comment_count: int = 0,
) -> dict:
    # Dokploy already enables this switch. Honour it in code by removing only
    # the redundant outer checkpoint cooldown. Per-page pacing and rate-limit
    # backoff remain active inside the scraper, so session protection is kept.
    if os.environ.get("TIKTOK_COMMENT_FAST_MODE", "False").lower() == "true":
        cooldown_min = 0
        cooldown_max = 0
    soft_timeout = max(1, int(os.environ.get("TIKTOK_COMMENT_SOFT_TIMEOUT_SECONDS", "150")))
    # A deployment override previously reduced the bridge deadline to 143s,
    # killing a healthy lane before the scraper could serialize its soft-
    # deadline/partial result. Keep enough room below the API's 300s per-job
    # limit for orderly completion and cancellation.
    hard_timeout = max(
        240,
        soft_timeout,
        int(os.environ.get("TIKTOK_COMMENT_HARD_TIMEOUT_SECONDS", "240")),
    )
    # Worker startup and IPC begin before the scraper starts its own deadline.
    # Leave a grace window so the scraper can serialize a confidence, soft-
    # deadline, or empty result instead of being killed while returning it.
    bridge_grace = max(
        5,
        int(os.environ.get("TIKTOK_COMMENT_BRIDGE_GRACE_SECONDS", "20")),
    )
    return _run_persistent_comment_worker(
        {
            "url": url,
            "batch_size": 20,
            # The API owns the requested per-platform count (1-100).
            "max_total": min(100, max(1, int(max_total))),
            "sort_type": int(sort_type),
            "cooldown_min": int(cooldown_min),
            "cooldown_max": int(cooldown_max),
            "analyze_sentiment": bool(analyze_sentiment),
            "adaptive": bool(adaptive),
            "confidence_threshold": 0.92,
            "soft_timeout_seconds": soft_timeout,
            "hard_timeout_seconds": hard_timeout,
            "expected_comment_count": max(0, int(expected_comment_count or 0)),
        },
        hard_timeout + bridge_grace,
    )


def _scrape_profile_engine(username: str) -> dict:
    script = f"""
import sys, json
sys.path.insert(0, r'{ENGINE_DIR}')

try:
    from tiktok_profile_scraper import TikTokProfileScraper
except ImportError as e:
    print(json.dumps({{"error": f"Import error: {{e}}", "success": False}}, ensure_ascii=False))
    sys.exit(1)

try:
    with TikTokProfileScraper() as scraper:
        result = scraper.scrape_profile({json.dumps(username)})
        if result.get("success") and result.get("data"):
            try:
                scraper.save_tracking_data(result["data"])
            except Exception as te:
                print("TRACKING_WARN: " + str(te), file=sys.stderr)
        print(json.dumps(result, ensure_ascii=False, default=str))
except Exception as e:
    import traceback
    print(json.dumps({{
        "error": str(e),
        "traceback": traceback.format_exc()[-1000:],
        "success": False,
    }}, ensure_ascii=False, default=str))
"""
    return _run_python(script, PROFILE_TIMEOUT, "profile")


def check_session() -> dict:
    """
    Cek apakah session TikTok valid: periksa tt_session.json (cookie mode)
    ATAU chrome persistent profile.
    """
    script = f"""
import sys, json, os
sys.path.insert(0, r'{ENGINE_DIR}')

result = {{
    "valid": False,
    "mode": "none",
    "cookie_file_exists": False,
    "chrome_profile_exists": False,
    "info": {{}}
}}

# --- cek cookie injector ---
try:
    from tiktok_cookie_injector import has_valid_session, get_session_info
    cookie_valid = has_valid_session()
    result["cookie_file_exists"] = cookie_valid
    if cookie_valid:
        result["valid"] = True
        result["mode"] = "cookie_injection"
        try:
            result["info"] = get_session_info()
        except Exception:
            result["info"] = {{}}
except Exception as e:
    result["cookie_injector_error"] = str(e)

# --- cek chrome profile (fallback) ---
chrome_profile = os.path.join(os.getcwd(), "tiktok_chrome_real_profile")
profile_exists = os.path.exists(chrome_profile) and bool(os.listdir(chrome_profile))
result["chrome_profile_exists"] = profile_exists

if not result["valid"] and profile_exists:
    result["valid"] = True
    result["mode"] = "chrome_profile"

print(json.dumps(result, ensure_ascii=False, default=str))
"""
    return _run_python(script, 30, "session")


# ════════════════════════════════════════════════════════════════
# JOB BODIES
# ════════════════════════════════════════════════════════════════

def _job_scrape_video(url: str, max_comments: int) -> dict:
    result = _scrape_video_engine(url, max_comments)

    is_valid, reason = _is_valid_scrape_result(result)
    if not is_valid:
        raise RuntimeError(f"Engine error: {reason}")

    result = enrich_result_with_top5(result)
    fn = f"api_video_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
    _save_json(result, fn, OUTPUT_VIDEO_DIR)
    result["_saved_file"] = fn
    return result


def _job_scrape_video_unified(
    url: str,
    max_comments: int,
    include_replies: bool,
    max_replies_per_comment: int,
    scrape_likers: bool,
    max_likers: int,
) -> dict:
    """
    FIX v3.5.1: Pastikan parameter boolean diteruskan sebagai Python bool,
    bukan string. Nilai sudah di-validate oleh Pydantic di endpoint,
    jadi aman langsung dipakai.
    """
    # EXPLICIT CAST ke bool untuk keamanan
    result = _scrape_video_unified_engine(
        url,
        max_comments,
        bool(include_replies),        # ← EXPLICIT bool
        max_replies_per_comment,
        bool(scrape_likers),          # ← EXPLICIT bool
        max_likers,
    )

    is_valid, reason = _is_valid_scrape_result(result)
    if not is_valid:
        raise RuntimeError(f"Engine error: {reason}")

    result = enrich_result_with_top5(result)
    fn = f"api_video_unified_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
    _save_json(result, fn, OUTPUT_VIDEO_DIR)
    result["_saved_file"] = fn
    return result


def _job_scrape_video_checkpoint(
    url: str, batch_size: int, max_total: int, sort_type: int,
    cooldown_min: int, cooldown_max: int, analyze_sentiment: bool,
    adaptive: bool, confidence_threshold: float, expected_comment_count: int = 0,
) -> dict:
    result = _scrape_video_checkpoint_engine(
        url, batch_size, max_total, sort_type,
        cooldown_min, cooldown_max, bool(analyze_sentiment),
        bool(adaptive), confidence_threshold, int(expected_comment_count or 0),
    )
    retrieval = result.get("retrieval") or {}
    has_valid_partial = (
        retrieval.get("stop_reason") == "SOFT_DEADLINE_REACHED"
        and int(result.get("comments_count") or 0) > 0
    )
    declared_comments = max(
        int(expected_comment_count or 0),
        int(result.get("comment_count") or 0),
    )
    if declared_comments > 0 and int(result.get("comments_count") or 0) <= 0:
        reason = retrieval.get("interrupted_reason") or retrieval.get("stop_reason") or "unknown"
        raise RuntimeError(
            "Pengambilan komentar TikTok kosong meski posting memiliki "
            f"{declared_comments} komentar ({reason}); hasil harus dicoba ulang"
        )
    if not bool(adaptive) and not retrieval.get("complete", False) and not has_valid_partial:
        reason = retrieval.get("interrupted_reason") or retrieval.get("stop_reason") or "unknown"
        saved_count = int(result.get("comments_count") or 0)
        resume_cursor = retrieval.get("resume_cursor")
        raise RuntimeError(
            f"Pengambilan komentar TikTok tidak lengkap ({reason}); "
            f"{saved_count} kandidat parsial tersimpan untuk retry post ini "
            f"dari cursor {resume_cursor}; hasil belum dianggap selesai"
        )
    is_valid, reason = _is_valid_scrape_result(result)
    if not is_valid:
        raise RuntimeError(f"Engine error: {reason}")
    result = enrich_result_with_top5(result)
    fn = f"api_video_checkpoint_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
    _save_json(result, fn, OUTPUT_VIDEO_DIR)
    result["_saved_file"] = fn
    return result


def _job_scrape_batch(urls: list, max_comments: int) -> dict:
    results = []

    for i, url in enumerate(urls, 1):
        dbg(f"[batch {i}/{len(urls)}] {url[:60]}")

        data = None
        final_error = None
        is_success = False

        for attempt in range(1, 3):
            try:
                raw_data = _scrape_video_engine(url, max_comments)
                is_valid, reason = _is_valid_scrape_result(raw_data)

                if is_valid:
                    data = enrich_result_with_top5(raw_data)
                    is_success = True
                    final_error = None
                    break
                else:
                    final_error = reason
                    engine_err = str(raw_data.get("error", "") or "").lower()

                    is_nav_error = (
                        "navigating" in engine_err
                        or "unable to retrieve content" in engine_err
                        or "frame was detached" in engine_err
                    )

                    if is_nav_error and attempt < 2:
                        warn(f"[batch {i}] Navigation error attempt {attempt}, retry dalam 15s...")
                        time.sleep(15)
                        continue
                    else:
                        warn(f"[batch {i}] Gagal: {reason[:100]}")
                        break

            except Exception as e:
                final_error = str(e)
                warn(f"[batch {i}] Exception attempt {attempt}: {e}")
                if attempt < 2:
                    time.sleep(10)
                    continue
                break

        status_icon = "✅" if is_success else "❌"
        ok(f"[batch {i}] {status_icon} {url[:50]}")

        results.append({
            "url":     url,
            "success": is_success,
            "data":    data if is_success else None,
            "error":   final_error if not is_success else None,
        })

        # ── jeda antar video dalam batch untuk hindari CAPTCHA ──
        if i < len(urls):
            inter_delay = int(os.environ.get("TIKTOK_BATCH_COOLDOWN_MIN", "60"))
            dbg(f"[batch] jeda {inter_delay}s antar video...")
            time.sleep(inter_delay)

    summary = {
        "total":   len(urls),
        "success": sum(1 for r in results if r["success"]),
        "failed":  sum(1 for r in results if not r["success"]),
        "results": results,
    }
    fn = f"api_batch_videos_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
    _save_json(summary, fn, OUTPUT_VIDEO_DIR)
    summary["_saved_file"] = fn
    return summary


def _job_scrape_profile(username: str) -> dict:
    _stripped = username.strip()
    _m = re.search(r'tiktok\.com/@([^/?&#\s]+)', _stripped, re.IGNORECASE)
    if _m:
        _stripped = _m.group(1)
        dbg(f"Profile: URL → username extracted: {_stripped}")
    elif _stripped.startswith('@'):
        _stripped = _stripped.lstrip('@')
        dbg(f"Profile: @ stripped → {_stripped}")

    result = _scrape_profile_engine(_stripped)
    uname = (result.get("data") or {}).get("username") or result.get("username", "user")
    fn = f"api_profile_{uname}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
    _save_json(result, fn, OUTPUT_PROFILE_DIR)
    result["_saved_file"] = fn
    return result


# ════════════════════════════════════════════════════════════════
# ENDPOINTS — JOB SYSTEM
# ════════════════════════════════════════════════════════════════

@app.get("/api/jobs")
def list_jobs():
    _cleanup_old_jobs()
    with _jobs_lock:
        jobs = sorted(_jobs.values(), key=lambda j: j["created_at"], reverse=True)
        light = [{
            "job_id":      j["job_id"],
            "kind":        j["kind"],
            "label":       j["label"],
            "status":      j["status"],
            "created_at":  j["created_at"],
            "started_at":  j["started_at"],
            "finished_at": j["finished_at"],
            "saved_file":  j["saved_file"],
            "error":       j["error"],
        } for j in jobs]
    return success({"jobs": light, "count": len(light)})


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    j = _get_job(job_id)
    if not j:
        raise HTTPException(404, "Job tidak ditemukan (mungkin sudah kedaluwarsa)")
    return success(j)


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str):
    """Cancel bridge work as well as the caller's local polling operation."""
    job = _get_job(job_id)
    if not job:
        raise HTTPException(404, "Job tidak ditemukan (mungkin sudah kedaluwarsa)")
    if job["status"] in ("done", "error", "cancelled"):
        return success(job, "Job sudah terminal")
    with _jobs_lock:
        _cancelled_jobs.add(job_id)
        cancel_event = _job_cancel_events.get(job_id)
        if cancel_event is not None:
            cancel_event.set()
    _update_job(
        job_id,
        status="cancelled",
        finished_at=datetime.now().isoformat(),
        error="Job dibatalkan",
    )
    # The per-job event interrupts only the lane owned by this job. Stopping
    # the whole pool here used to let other already-waiting calls recreate
    # workers after cancellation and continue scraping in the background.
    return success(_get_job(job_id), "Job dibatalkan")


# ════════════════════════════════════════════════════════════════
# ENDPOINTS — HEALTH & SESSION
# ════════════════════════════════════════════════════════════════

@app.get("/api/health")
def health():
    video_files = [f for f in os.listdir(OUTPUT_VIDEO_DIR) if f.endswith(".json")] \
        if os.path.isdir(OUTPUT_VIDEO_DIR) else []
    profile_files = [f for f in os.listdir(OUTPUT_PROFILE_DIR) if f.endswith(".json")] \
        if os.path.isdir(OUTPUT_PROFILE_DIR) else []

    # cek file engine search
    search_engine_files = {
        "tiktok_search_scraper.py":    os.path.exists(os.path.join(ENGINE_DIR, "tiktok_search_scraper.py")),
        "tiktok_search_checkpoint.py": os.path.exists(os.path.join(ENGINE_DIR, "tiktok_search_checkpoint.py")),
    }

    engine_files = {
        "tiktok_scraper.py":         os.path.exists(os.path.join(ENGINE_DIR, "tiktok_scraper.py")),
        "tiktok_profile_scraper.py": os.path.exists(os.path.join(ENGINE_DIR, "tiktok_profile_scraper.py")),
        "tiktok_cookie_injector.py": os.path.exists(os.path.join(ENGINE_DIR, "tiktok_cookie_injector.py")),
        "sentiment_analyzer_v2.py":  os.path.exists(os.path.join(ENGINE_DIR, "sentiment_analyzer_v2.py")),
        **search_engine_files,
    }

    # hitung active deep-search jobs
    try:
        deep_jobs = _search_list_jobs()
        active_deep = sum(1 for j in deep_jobs if j.get("status") in ("running", "queued"))
    except Exception:
        active_deep = 0

    return success({
        "status":             "running",
        "version":            "3.5.1",
        "platform":           "tiktok",
        "scraper_class":      SCRAPER_CLASS,
        "engine_dir":         ENGINE_DIR,
        "script_tmp_dir":     SCRIPT_TMP_DIR,
        "engine_files":       engine_files,
        "output_video_dir":   OUTPUT_VIDEO_DIR,
        "output_profile_dir": OUTPUT_PROFILE_DIR,
        "video_files":        len(video_files),
        "profile_files":      len(profile_files),
        "active_jobs":        sum(1 for j in _jobs.values() if j["status"] in ("queued", "running")),
        "active_deep_search_jobs": active_deep,
    }, "TikTok bridge healthy")


@app.get("/api/session")
def session_status():
    try:
        result = check_session()
        return success(result, "Session checked")
    except Exception as e:
        err(f"session check gagal: {e}")
        return success({"valid": False, "error": str(e)}, "Session check failed")


# ════════════════════════════════════════════════════════════════
# ENDPOINTS — SCRAPE
# ════════════════════════════════════════════════════════════════

@app.post("/api/scrape/video")
def api_scrape_video(req: VideoScrapeRequest):
    dbg(f"POST /api/scrape/video url={req.url[:60]} max={req.max_comments}")
    job_id = _launch_job("single", req.url, _job_scrape_video, req.url, req.max_comments)
    return success({"job_id": job_id, "status": "queued"}, "Scrape video dimulai")


@app.post("/api/scrape/video/unified")
def api_scrape_video_unified(req: UnifiedVideoScrapeRequest):
    dbg(
        f"POST /api/scrape/video/unified url={req.url[:60]} max={req.max_comments} "
        f"replies={req.include_replies} max_replies={req.max_replies_per_comment} "
        f"likers={req.scrape_likers} max_likers={req.max_likers}"
    )
    job_id = _launch_job(
        "unified",
        req.url,
        _job_scrape_video_unified,
        req.url,
        req.max_comments,
        bool(req.include_replies),
        req.max_replies_per_comment,
        bool(req.scrape_likers),
        req.max_likers,
    )
    return success({"job_id": job_id, "status": "queued"}, "Scrape video unified dimulai")


@app.post("/api/scrape/video/checkpoint")
def api_scrape_video_checkpoint(req: CheckpointVideoScrapeRequest):
    dbg(f"POST /api/scrape/video/checkpoint url={req.url[:60]} batch={req.batch_size} total={req.max_total}")
    job_id = _launch_job(
        "checkpoint", req.url, _job_scrape_video_checkpoint,
        req.url, req.batch_size, req.max_total, req.sort_type,
        req.cooldown_min, req.cooldown_max, bool(req.analyze_sentiment),
        bool(req.adaptive), req.confidence_threshold, req.expected_comment_count,
    )
    return success({"job_id": job_id, "status": "queued"}, "Scrape checkpoint dimulai")


@app.post("/api/scrape/videos/batch")
def api_scrape_videos_batch(req: BatchVideoScrapeRequest):
    urls = [u.strip() for u in req.urls if u.strip()]
    if not urls:
        raise HTTPException(400, "Daftar URL kosong")
    dbg(f"POST /api/scrape/videos/batch n={len(urls)} max={req.max_comments}")
    job_id = _launch_job("batch", f"{len(urls)} URL", _job_scrape_batch, urls, req.max_comments)
    return success({"job_id": job_id, "status": "queued"}, "Scrape batch dimulai")


@app.post("/api/scrape/profile")
def api_scrape_profile(req: ProfileScrapeRequest):
    dbg(f"POST /api/scrape/profile username={req.username}")
    job_id = _launch_job("profile", req.username, _job_scrape_profile, req.username)
    return success({"job_id": job_id, "status": "queued"}, "Scrape profil dimulai")


# ════════════════════════════════════════════════════════════════
# ENDPOINTS — TOP 5 LIKED
# ════════════════════════════════════════════════════════════════

@app.get("/api/scrape/video/top5")
def get_top5_from_latest():
    import glob
    pattern = os.path.join(OUTPUT_VIDEO_DIR, "api_video_*.json")
    files = sorted(glob.glob(pattern), reverse=True)
    if not files:
        raise HTTPException(404, "Belum ada hasil scrape video")
    with open(files[0], "r", encoding="utf-8") as f:
        data = json.load(f)
    top5 = data.get("top_5_liked_comments") or extract_top5_liked(data)
    return success({
        "file":                  os.path.basename(files[0]),
        "video_id":              data.get("video_id", ""),
        "username":              data.get("username", ""),
        "top_5_liked_comments":  top5,
    }, "Top 5 liked comments")


@app.get("/api/scrape/video/top5/{filename}")
def get_top5_from_file(filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(400, "Nama file tidak valid")
    fp = os.path.join(OUTPUT_VIDEO_DIR, filename)
    if not os.path.isfile(fp):
        raise HTTPException(404, f"File {filename} tidak ditemukan")
    with open(fp, "r", encoding="utf-8") as f:
        data = json.load(f)
    top5 = data.get("top_5_liked_comments") or extract_top5_liked(data)
    return success({
        "file":                 filename,
        "video_id":             data.get("video_id", ""),
        "username":             data.get("username", ""),
        "top_5_liked_comments": top5,
    }, "Top 5 liked comments")


# ════════════════════════════════════════════════════════════════
# ENDPOINTS — OUTPUT FILES
# ════════════════════════════════════════════════════════════════

@app.get("/api/files")
def list_files():
    files = []
    for d, kind in ((OUTPUT_VIDEO_DIR, "video"), (OUTPUT_PROFILE_DIR, "profile")):
        if not os.path.isdir(d):
            continue
        for name in os.listdir(d):
            if not name.endswith(".json"):
                continue
            fp = os.path.join(d, name)
            try:
                st = os.stat(fp)
                files.append({
                    "name":     name,
                    "kind":     kind,
                    "size":     st.st_size,
                    "modified": datetime.fromtimestamp(st.st_mtime).isoformat(),
                })
            except OSError:
                pass
    files.sort(key=lambda x: x["modified"], reverse=True)
    return success({"files": files, "count": len(files)})


@app.get("/api/files/{filename}")
def get_file(filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(400, "Nama file tidak valid")
    for d in (OUTPUT_VIDEO_DIR, OUTPUT_PROFILE_DIR):
        fp = os.path.join(d, filename)
        if os.path.isfile(fp):
            with open(fp, "r", encoding="utf-8") as f:
                return json.load(f)
    raise HTTPException(404, "File tidak ditemukan")


# ════════════════════════════════════════════════════════════════
# ENDPOINTS — PROFILES LIST
# ════════════════════════════════════════════════════════════════

@app.get("/api/profiles")
def list_profiles():
    tracking_file = os.path.join(OUTPUT_PROFILE_DIR, "growth_tracking.json")
    users = []
    if os.path.isfile(tracking_file):
        try:
            with open(tracking_file, "r", encoding="utf-8") as f:
                tracking = json.load(f)
            for username, data in tracking.items():
                history = data.get("history", [])
                latest = history[-1] if history else {}
                users.append({
                    "username":     username,
                    "followers":    latest.get("followers", 0),
                    "following":    latest.get("following", 0),
                    "total_likes":  latest.get("total_likes", 0),
                    "total_videos": latest.get("total_videos", 0),
                    "data_points":  len(history),
                    "last_tracked": data.get("last_tracked", ""),
                })
            users.sort(key=lambda x: x.get("last_tracked", ""), reverse=True)
        except Exception as e:
            warn(f"baca tracking gagal: {e}")
    return success({"users": users, "count": len(users)})


# ════════════════════════════════════════════════════════════════
# ENDPOINTS — ANALYTICS
# ════════════════════════════════════════════════════════════════

@app.get("/api/analytics")
def get_analytics():
    import glob

    videos = []
    total_comments = 0
    agg = {"positive": 0, "negative": 0, "neutral": 0, "humor": 0, "toxic": 0, "hate": 0}

    video_pattern = os.path.join(OUTPUT_VIDEO_DIR, "*.json")
    for fp in glob.glob(video_pattern):
        try:
            with open(fp, "r", encoding="utf-8") as f:
                data = json.load(f)

            if isinstance(data, dict) and data.get("video_id"):
                videos.append(data)
                total_comments += data.get("comments_count", 0)
                ss = data.get("sentiment_summary")
                if ss:
                    agg["positive"] += ss.get("positive_count", 0)
                    agg["negative"] += ss.get("negative_count", 0)
                    agg["neutral"]  += ss.get("neutral_count", 0)
                    agg["humor"]    += ss.get("humor_count", 0)
                    agg["toxic"]    += ss.get("toxic_count", 0)
                    agg["hate"]     += ss.get("hate_speech_count", 0)

            elif isinstance(data, dict) and isinstance(data.get("results"), list):
                for r in data["results"]:
                    if r.get("success") and r.get("data"):
                        v = r["data"]
                        videos.append(v)
                        total_comments += v.get("comments_count", 0)
                        ss = v.get("sentiment_summary")
                        if ss:
                            agg["positive"] += ss.get("positive_count", 0)
                            agg["negative"] += ss.get("negative_count", 0)
                            agg["neutral"]  += ss.get("neutral_count", 0)
                            agg["humor"]    += ss.get("humor_count", 0)
                            agg["toxic"]    += ss.get("toxic_count", 0)
                            agg["hate"]     += ss.get("hate_speech_count", 0)
        except Exception as e:
            warn(f"skip file {os.path.basename(fp)}: {e}")

    videos.sort(key=lambda x: x.get("comments_count", 0), reverse=True)
    positive_pct = round(agg["positive"] / total_comments * 100) if total_comments > 0 else 0

    return success({
        "total_videos":        len(videos),
        "total_comments":      total_comments,
        "sentiment":           agg,
        "positive_percentage": positive_pct,
        "top_videos":          videos[:20],
    }, "Analytics loaded")


# ════════════════════════════════════════════════════════════════
# ENDPOINTS — COOKIES
# ════════════════════════════════════════════════════════════════

SESSION_DIR  = os.path.join(ENGINE_DIR, "session")
SESSION_FILE = os.path.join(SESSION_DIR, "tt_session.json")
SESSION_POOL_FILE = os.path.join(SESSION_DIR, "tt_session.pool.json")
# Keep this contract identical to the cookie injector used by the real
# scrapers. A session must never be reported as ready when the injector will
# reject it moments later.
REQUIRED_COOKIES = {"sessionid", "sessionid_ss", "ttwid"}
SESSION_VERIFY_URL = "https://www.tiktok.com/passport/web/account/info/"
MAX_SESSION_SLOTS = 10


def _tiktok_session_id(cookies: list[dict]) -> str:
    identity = next(
        (str(cookie.get("value") or "") for cookie in cookies if cookie.get("name") == "sessionid"),
        json.dumps(cookies, sort_keys=True, ensure_ascii=False),
    )
    return f"tt-{hashlib.sha256(identity.encode('utf-8')).hexdigest()[:12]}"


def _read_tiktok_pool() -> dict:
    if os.path.isfile(SESSION_POOL_FILE):
        try:
            with open(SESSION_POOL_FILE, "r", encoding="utf-8") as file:
                data = json.load(file)
            if isinstance(data, dict) and isinstance(data.get("sessions"), list):
                return data
        except (OSError, json.JSONDecodeError):
            pass
    if os.path.isfile(SESSION_FILE):
        try:
            with open(SESSION_FILE, "r", encoding="utf-8") as file:
                legacy = json.load(file)
            cookies = legacy.get("cookies") if isinstance(legacy, dict) else None
            if isinstance(cookies, list) and cookies:
                session_id = _tiktok_session_id(cookies)
                return {
                    "version": 1,
                    "active_session_id": session_id,
                    "sessions": [{
                        "id": session_id,
                        "label": legacy.get("label") or legacy.get("username") or "Session lama",
                        "username": legacy.get("username") or "",
                        "saved_at": legacy.get("saved_at"),
                        "cookies": cookies,
                        "status": "ready",
                        "failure_count": 0,
                        "last_used_at": None,
                        "verification_status": "unchecked",
                        "verified_at": None,
                        "verification_message": "Session lama belum diverifikasi langsung.",
                    }],
                }
        except (OSError, json.JSONDecodeError):
            pass
    return {"version": 1, "active_session_id": None, "sessions": []}


def _write_tiktok_pool(pool: dict) -> None:
    os.makedirs(SESSION_DIR, exist_ok=True)
    with open(SESSION_POOL_FILE, "w", encoding="utf-8") as file:
        json.dump(pool, file, ensure_ascii=False, indent=2)


def _tiktok_entry_ready(entry: dict) -> bool:
    cookies = entry.get("cookies")
    if not isinstance(cookies, list) or entry.get("status") == "invalid":
        return False
    if entry.get("status") == "cooldown":
        try:
            cooldown_until = datetime.fromisoformat(
                str(entry.get("cooldown_until") or "").replace("Z", "+00:00")
            )
            if cooldown_until.tzinfo is None:
                cooldown_until = cooldown_until.astimezone()
            if cooldown_until > datetime.now().astimezone():
                return False
        except (TypeError, ValueError):
            return False
    names = {cookie.get("name") for cookie in cookies if isinstance(cookie, dict)}
    if not REQUIRED_COOKIES.issubset(names):
        return False
    expiry = next(
        (
            cookie.get("expirationDate") or cookie.get("expires")
            for cookie in cookies
            if isinstance(cookie, dict) and cookie.get("name") == "sessionid"
        ),
        None,
    )
    try:
        return expiry is None or float(expiry) <= 0 or float(expiry) > time.time()
    except (TypeError, ValueError):
        return True


def _tiktok_search_status(entry: dict) -> str:
    configured = str(entry.get("search_status") or "").strip().lower()
    if configured in {"ready", "invalid", "cooldown"}:
        return configured
    # Backward compatibility for pools written before search state was
    # represented separately from login verification.
    legacy_status = str(entry.get("status") or "").strip().lower()
    if legacy_status in {"invalid", "cooldown"}:
        return legacy_status
    return "ready"


def _tiktok_entry_search_ready(entry: dict) -> bool:
    return _tiktok_entry_ready(entry) and _tiktok_search_status(entry) == "ready"


def _set_tiktok_verification(
    entry: dict,
    verification_status: str,
    message: str,
    *,
    status: str | None = None,
    cooldown_until: str | None = None,
) -> None:
    entry["verification_status"] = verification_status
    entry["verified_at"] = datetime.now().astimezone().isoformat()
    entry["verification_message"] = message
    if status:
        entry["status"] = status
    if cooldown_until:
        entry["cooldown_until"] = cooldown_until
    elif status != "cooldown":
        entry.pop("cooldown_until", None)


def _verify_tiktok_entry(entry: dict) -> None:
    if not _tiktok_entry_ready(entry):
        _set_tiktok_verification(
            entry,
            "failed",
            "Cookie wajib hilang, kedaluwarsa, atau session sudah invalid.",
            status="invalid",
        )
        return
    cookies = {
        str(cookie.get("name")): str(cookie.get("value"))
        for cookie in entry.get("cookies", [])
        if isinstance(cookie, dict) and cookie.get("name") and cookie.get("value") is not None
    }
    try:
        response = requests.get(
            SESSION_VERIFY_URL,
            cookies=cookies,
            headers={
                "Accept": "application/json, text/plain, */*",
                "Referer": "https://www.tiktok.com/",
                "User-Agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/128.0.0.0 Safari/537.36"
                ),
            },
            timeout=20,
        )
    except requests.RequestException as exc:
        _set_tiktok_verification(
            entry,
            "unchecked",
            f"Verifikasi TikTok tidak tersedia ({type(exc).__name__}); session belum dinyatakan aman.",
            status="ready",
        )
        return
    body = response.text[:4000].lower()
    if response.status_code == 429 or "rate limit" in body:
        cooldown_until = datetime.fromtimestamp(time.time() + 900).astimezone().isoformat()
        _set_tiktok_verification(
            entry,
            "failed",
            "TikTok membatasi permintaan verifikasi; session masuk cooldown 15 menit.",
            status="cooldown",
            cooldown_until=cooldown_until,
        )
        return
    if response.status_code in {401, 403} or any(
        marker in body for marker in ("captcha", "verify-center", "login_required", "not login")
    ):
        _set_tiktok_verification(
            entry,
            "failed",
            f"TikTok menolak session pada verifikasi autentikasi (HTTP {response.status_code}).",
            status="invalid",
        )
        return
    try:
        payload = response.json()
    except ValueError:
        payload = {}
    data = payload.get("data") if isinstance(payload, dict) else None
    account = data if isinstance(data, dict) else {}
    identity = account.get("user_id") or account.get("username") or account.get("unique_id")
    logged_in = account.get("is_login") is True or account.get("logged_in") is True
    if response.ok and (identity or logged_in):
        username = account.get("username") or account.get("unique_id")
        if username:
            entry["username"] = str(username)
        _set_tiktok_verification(
            entry,
            "verified",
            "Session lolos permintaan autentikasi ringan TikTok.",
            status="ready",
        )
        return
    _set_tiktok_verification(
        entry,
        "failed" if response.ok else "unchecked",
        (
            "TikTok tidak mengembalikan identitas akun; session ditandai invalid."
            if response.ok
            else f"TikTok tidak dapat memverifikasi session (HTTP {response.status_code})."
        ),
        status="invalid" if response.ok else "ready",
    )


def _verify_all_tiktok_sessions(pool: dict) -> dict:
    sessions = [entry for entry in pool.get("sessions", []) if isinstance(entry, dict)]
    for index, entry in enumerate(sessions):
        _verify_tiktok_entry(entry)
        if index + 1 < len(sessions):
            time.sleep(1)
    verified = [
        entry
        for entry in sessions
        if entry.get("verification_status") == "verified" and _tiktok_entry_ready(entry)
    ]
    if verified:
        _activate_tiktok_session(pool, str(verified[0].get("id") or ""))
    else:
        pool["active_session_id"] = None
        if os.path.isfile(SESSION_FILE):
            os.remove(SESSION_FILE)
    _write_tiktok_pool(pool)
    return pool


def _verify_tiktok_session(pool: dict, session_id: str) -> dict:
    """Verify one upserted session without touching the healthy reserve pool."""
    sessions = [entry for entry in pool.get("sessions", []) if isinstance(entry, dict)]
    entry = next((item for item in sessions if item.get("id") == session_id), None)
    if entry is None:
        raise HTTPException(404, "Session TikTok yang akan diverifikasi tidak ditemukan.")
    print(json.dumps({
        "timestamp": datetime.now().astimezone().isoformat(),
        "event": "tiktok_session_verification_started",
        "sessionId": session_id,
        "totalAccounts": len(sessions),
        "verificationTrigger": "session_upsert",
    }, ensure_ascii=False), flush=True)
    _verify_tiktok_entry(entry)
    verified = [
        item
        for item in sessions
        if item.get("verification_status") == "verified" and _tiktok_entry_ready(item)
    ]
    if entry in verified:
        _activate_tiktok_session(pool, session_id)
    elif not any(item.get("id") == pool.get("active_session_id") for item in verified):
        if verified:
            _activate_tiktok_session(pool, str(verified[0].get("id") or ""))
        else:
            pool["active_session_id"] = None
            if os.path.isfile(SESSION_FILE):
                os.remove(SESSION_FILE)
    _write_tiktok_pool(pool)
    print(json.dumps({
        "timestamp": datetime.now().astimezone().isoformat(),
        "event": "tiktok_session_verification_completed",
        "sessionId": session_id,
        "totalAccounts": len(sessions),
        "healthyAccounts": len(verified),
        "verificationTrigger": "session_upsert",
        "status": entry.get("status"),
        "verificationStatus": entry.get("verification_status"),
        "diagnostic": str(entry.get("verification_message") or "")[:500] or None,
    }, ensure_ascii=False), flush=True)
    return pool


def _activate_tiktok_session(pool: dict, session_id: str) -> bool:
    entry = next(
        (
            item
            for item in pool.get("sessions", [])
            if isinstance(item, dict) and item.get("id") == session_id and _tiktok_entry_ready(item)
        ),
        None,
    )
    if not entry:
        return False
    if entry.get("status") == "cooldown":
        entry["status"] = "ready"
        entry.pop("cooldown_until", None)
    entry["last_used_at"] = datetime.now().isoformat()
    pool["active_session_id"] = session_id
    payload = {
        "platform": "tiktok",
        "session_id": session_id,
        "username": entry.get("username") or entry.get("label") or "",
        "note": "active_session_pool",
        "saved_at": entry.get("saved_at"),
        "cookies": entry.get("cookies") or [],
    }
    with open(SESSION_FILE, "w", encoding="utf-8") as file:
        json.dump(payload, file, ensure_ascii=False, indent=2)
    return True


def _rotate_tiktok_session(pool: dict, failed_session_id: str | None = None) -> bool:
    candidates = [
        entry
        for entry in pool.get("sessions", [])
        if isinstance(entry, dict)
        and entry.get("id") != failed_session_id
        and _tiktok_entry_ready(entry)
    ]
    candidates.sort(key=lambda entry: str(entry.get("last_used_at") or ""))
    if not candidates:
        pool["active_session_id"] = None
        return False
    return _activate_tiktok_session(pool, str(candidates[0]["id"]))


def _public_tiktok_sessions(pool: dict) -> list[dict]:
    active_id = pool.get("active_session_id")
    return [
        {
            "id": str(entry.get("id") or ""),
            "username": str(entry.get("username") or entry.get("label") or "Session"),
            "label": str(entry.get("label") or entry.get("username") or "Session"),
            "status": (
                "cooldown"
                if entry.get("status") == "cooldown" and not _tiktok_entry_ready(entry)
                else "ready"
                if _tiktok_entry_ready(entry)
                else "invalid"
            ),
            "active": _tiktok_entry_ready(entry),
            "default": entry.get("id") == active_id,
            "updated_at": entry.get("saved_at"),
            "last_used_at": entry.get("last_used_at"),
            "cooldown_until": entry.get("cooldown_until"),
            "failure_count": int(entry.get("failure_count") or 0),
            "verification_status": str(entry.get("verification_status") or "unchecked"),
            "verified_at": entry.get("verified_at"),
            "verification_message": entry.get("verification_message"),
            "search_status": _tiktok_search_status(entry),
            "search_cooldown_until": (
                entry.get("search_cooldown_until")
                or (entry.get("cooldown_until") if _tiktok_search_status(entry) == "cooldown" else None)
            ),
            "search_failure_count": int(
                entry.get("search_failure_count") or entry.get("challenge_count") or 0
            ),
            "search_verification_message": (
                entry.get("search_verification_message")
                or (
                    "Pencarian TikTok sedang cooldown dan akan dicoba kembali otomatis."
                    if _tiktok_search_status(entry) == "cooldown"
                    else "Session siap dipakai untuk pencarian TikTok."
                )
            ),
        }
        for entry in pool.get("sessions", [])
        if isinstance(entry, dict)
    ]


@app.post("/api/cookies")
def save_cookies(req: CookieSaveRequest):
    dbg("POST /api/cookies")
    raw = (req.cookies_json or "").strip()
    if not raw:
        raise HTTPException(400, "Cookie JSON kosong")

    try:
        cookies = json.loads(raw)
    except json.JSONDecodeError as e:
        raise HTTPException(400, f"JSON tidak valid: {e}")

    if not isinstance(cookies, list) or len(cookies) == 0:
        raise HTTPException(400, "Harus array cookies dari Cookie-Editor")

    tiktok_cookies = [
        c for c in cookies
        if isinstance(c, dict) and "tiktok.com" in str(c.get("domain", "")).lower()
    ] or cookies
    names = {
        str(cookie.get("name") or "")
        for cookie in tiktok_cookies
        if isinstance(cookie, dict) and cookie.get("value") not in (None, "")
    }
    missing = REQUIRED_COOKIES - names
    if missing:
        raise HTTPException(
            400,
            f"Cookie TikTok belum lengkap. Wajib ada: {', '.join(sorted(REQUIRED_COOKIES))}. "
            f"Tidak ditemukan: {', '.join(sorted(missing))}",
        )

    pool = _read_tiktok_pool()
    session_id = _tiktok_session_id(tiktok_cookies)
    existing_session = any(
        isinstance(item, dict) and item.get("id") == session_id
        for item in pool.get("sessions", [])
    )
    if not existing_session and len(pool.get("sessions", [])) >= MAX_SESSION_SLOTS:
        raise HTTPException(
            409,
            f"Maksimal {MAX_SESSION_SLOTS} session TikTok. "
            "Hapus satu slot sebelum menambahkan session baru.",
        )
    entry = {
        "id": session_id,
        "label": f"TikTok {len(pool['sessions']) + 1}",
        "username": "",
        "saved_at": datetime.now().isoformat(),
        "cookies": tiktok_cookies,
        "status": "ready",
        "failure_count": 0,
        "last_used_at": None,
        "verification_status": "unchecked",
        "verified_at": None,
        "verification_message": "Session baru belum diverifikasi langsung.",
        "search_status": "ready",
        "search_failure_count": 0,
        "search_cooldown_until": None,
        "search_verification_message": "Pencarian belum diuji.",
    }
    pool["sessions"] = [
        item for item in pool.get("sessions", [])
        if isinstance(item, dict) and item.get("id") != session_id
    ] + [entry]
    pool = _verify_tiktok_session(pool, session_id)

    public_sessions = _public_tiktok_sessions(pool)
    healthy_count = sum(
        1
        for item in public_sessions
        if item.get("verification_status") == "verified"
        and item.get("status") == "ready"
    )
    search_healthy_count = sum(
        1
        for item in pool.get("sessions", [])
        if isinstance(item, dict)
        and item.get("verification_status") == "verified"
        and _tiktok_entry_search_ready(item)
    )

    ok(f"🍪 {len(tiktok_cookies)} cookies tersimpan")
    return success({
        "saved":          True,
        "total_cookies":  len(tiktok_cookies),
        "has_sessionid":  "sessionid" in names,
        "active_session_id": pool.get("active_session_id"),
        "sessions": public_sessions,
        "healthy_session_count": healthy_count,
        "search_healthy_session_count": search_healthy_count,
        "total_session_count": len(public_sessions),
        "slot_limit": MAX_SESSION_SLOTS,
    }, f"{len(tiktok_cookies)} cookies tersimpan")


@app.get("/api/cookies")
def cookies_status():
    pool = _read_tiktok_pool()
    active_id = pool.get("active_session_id")
    active = next(
        (entry for entry in pool.get("sessions", []) if isinstance(entry, dict) and entry.get("id") == active_id),
        None,
    )
    if not active or not _tiktok_entry_ready(active):
        if _rotate_tiktok_session(pool, str(active_id) if active_id else None):
            active_id = pool.get("active_session_id")
            active = next(
                (entry for entry in pool.get("sessions", []) if isinstance(entry, dict) and entry.get("id") == active_id),
                None,
            )
            _write_tiktok_pool(pool)
        else:
            public_sessions = _public_tiktok_sessions(pool)
            return success({
                "valid": False,
                "exists": bool(pool.get("sessions")),
                "active_session_id": None,
                "sessions": public_sessions,
                "healthy_session_count": sum(
                    1
                    for item in public_sessions
                    if item.get("verification_status") == "verified"
                    and item.get("status") == "ready"
                ),
                "search_healthy_session_count": sum(
                    1
                    for item in pool.get("sessions", [])
                    if isinstance(item, dict)
                    and item.get("verification_status") == "verified"
                    and _tiktok_entry_search_ready(item)
                ),
                "total_session_count": len(public_sessions),
                "slot_limit": MAX_SESSION_SLOTS,
            }, "Belum ada cookie valid")
    try:
        data = active or {}
        cookies = data.get("cookies", [])
        names = {c.get("name") for c in cookies}

        sessionid_expiry = None
        for c in cookies:
            if c.get("name") == "sessionid":
                sessionid_expiry = c.get("expirationDate") or c.get("expires")
                break

        public_sessions = _public_tiktok_sessions(pool)
        healthy_count = sum(
            1
            for item in public_sessions
            if item.get("verification_status") == "verified"
            and item.get("status") == "ready"
        )
        search_healthy_count = sum(
            1
            for item in pool.get("sessions", [])
            if isinstance(item, dict)
            and item.get("verification_status") == "verified"
            and _tiktok_entry_search_ready(item)
        )
        return success({
            "valid":              REQUIRED_COOKIES.issubset(names),
            "exists":             True,
            "total_cookies":      len(cookies),
            "username":           data.get("username", ""),
            "saved_at":           data.get("saved_at", ""),
            "sessionid_expiry":   sessionid_expiry,
            "active_session_id": active_id,
            "sessions": public_sessions,
            "healthy_session_count": healthy_count,
            "search_healthy_session_count": search_healthy_count,
            "total_session_count": len(public_sessions),
            "slot_limit": MAX_SESSION_SLOTS,
        }, "Cookie ditemukan")
    except Exception as e:
        return success({"valid": False, "exists": True, "error": str(e)}, "Cookie rusak")


@app.delete("/api/cookies")
def delete_cookies(session_id: Optional[str] = Query(default=None)):
    pool = _read_tiktok_pool()
    before = len(pool.get("sessions", []))
    if session_id:
        pool["sessions"] = [
            entry for entry in pool.get("sessions", [])
            if not isinstance(entry, dict) or entry.get("id") != session_id
        ]
        if pool.get("active_session_id") == session_id:
            _rotate_tiktok_session(pool, session_id)
    else:
        pool = {"version": 1, "active_session_id": None, "sessions": []}
    if not pool.get("active_session_id") and os.path.isfile(SESSION_FILE):
        os.remove(SESSION_FILE)
    _write_tiktok_pool(pool)
    return success({
        "deleted": len(pool.get("sessions", [])) != before,
        "active_session_id": pool.get("active_session_id"),
        "sessions": _public_tiktok_sessions(pool),
    }, "Cookie dihapus")


@app.post("/api/cookies/rotate")
def rotate_cookies():
    pool = _read_tiktok_pool()
    failed_id = pool.get("active_session_id")
    for entry in pool.get("sessions", []):
        if isinstance(entry, dict) and entry.get("id") == failed_id:
            entry["status"] = "invalid"
            entry["failure_count"] = int(entry.get("failure_count") or 0) + 1
            entry["invalidated_at"] = datetime.now().isoformat()
            entry["verification_status"] = "failed"
            entry["verified_at"] = datetime.now().astimezone().isoformat()
            entry["verification_message"] = "Session gagal saat actor berjalan dan dirotasi."
            break
    rotated = _rotate_tiktok_session(pool, str(failed_id) if failed_id else None)
    _write_tiktok_pool(pool)
    if rotated:
        _comment_lanes.stop_all()
    return success({
        "rotated": rotated,
        "active_session_id": pool.get("active_session_id"),
        "sessions": _public_tiktok_sessions(pool),
    }, "Session dirotasi" if rotated else "Tidak ada session cadangan yang valid")


# ════════════════════════════════════════════════════════════════
# ENDPOINT — SESSION REFRESH
# ════════════════════════════════════════════════════════════════

@app.post("/api/session/refresh")
def refresh_session():
    """
    Paksa re-inject cookies dari tt_session.json ke persistent chrome profile.
    """
    script = f"""
import sys, json, os
sys.path.insert(0, r'{ENGINE_DIR}')

try:
    from tiktok_cookie_injector import has_valid_session, get_session_info
    if not has_valid_session():
        print(json.dumps({{"success": False, "error": "tt_session.json tidak ada atau tidak valid"}}))
        sys.exit(0)

    from playwright.sync_api import sync_playwright
    persistent_profile = os.path.join(os.getcwd(), "tiktok_cookie_profile_persistent")
    os.makedirs(persistent_profile, exist_ok=True)

    from tiktok_cookie_injector import inject_cookies_sync

    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            persistent_profile,
            headless=True,
            args=["--disable-blink-features=AutomationControlled"],
            locale="id-ID",
            timezone_id="Asia/Jakarta",
        )
        n = inject_cookies_sync(ctx)
        ctx.close()

    info = get_session_info()
    print(json.dumps({{"success": True, "injected_cookies": n, "info": info}}, default=str))
except Exception as e:
    import traceback
    print(json.dumps({{"success": False, "error": str(e), "traceback": traceback.format_exc()[-500:]}}))
"""
    try:
        result = _run_python(script, 60, "session-refresh")
        if result.get("success"):
            ok("Session refresh berhasil")
            return success(result, "Cookie berhasil di-inject ulang ke persistent profile")
        else:
            return success(result, "Session refresh gagal — lihat field error")
    except Exception as e:
        err(f"Session refresh exception: {e}")
        raise HTTPException(500, f"Session refresh gagal: {e}")


# ════════════════════════════════════════════════════════════════
# MAIN
# ════════════════════════════════════════════════════════════════

if __name__ == "__main__":
    import uvicorn

    print("=" * 64)
    print("  TIKTOK SCRAPER BRIDGE v3.5.1 (FastAPI + Job System + Checkpoint + Deep Search)")
    print(f"  Engine dir    : {ENGINE_DIR}")
    print(f"  Scraper class : {SCRAPER_CLASS}")
    print(f"  Tmp scripts   : {SCRIPT_TMP_DIR}")
    print(f"  Scraper OK    : {os.path.exists(os.path.join(ENGINE_DIR, 'tiktok_scraper.py'))}")
    print(f"  Session OK    : {os.path.exists(SESSION_FILE)}")
    print("  URL           : http://localhost:8001")
    print("  Docs          : http://localhost:8001/docs")
    print("=" * 64)

    use_reload = os.environ.get("UVICORN_RELOAD", "False").lower() == "true"

    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=8001,
        reload=use_reload,
        reload_dirs=[_HERE] if use_reload else None,
    )
