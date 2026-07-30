"""
facebook_api_server.py  —  PATCHED + HASHTAG & TRENDING + REAL-TIME SUBPROCESS
================================================================================
Fixes:
  1. run_post_scraper_subprocess: URL di-pass lewat env var, bukan f-string inject
  2. run_profile_scraper_subprocess: username + source_url via env var
  3. extract_username_from_url: filter 'share' dari path khusus FB
  4. scrape_single_profile: strip query params sebelum extract username
  5. _run_script_subprocess: real-time streaming output (Popen + threading)
  6. Endpoint:
     - POST /api/v1/monitor/keyword
     - POST /api/v1/monitor/hashtag
     - POST /api/v1/monitor/trending
  7. ✅ FIX Pylance: cast() untuk save_profile_to_tracking
  8. ✅ FIX NaN/Infinity: SafeJSONEncoder + _safe_json_response
"""
import os
import sys
import json
import time
import random
import re
import traceback
import threading
import subprocess
import tempfile
import shutil
import uuid
import math
import hashlib
import hmac
import queue
import secrets
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Optional, List, cast
from functools import wraps
from fb_deep_endpoints import deep_search_bp

from dotenv import load_dotenv
load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), ".env"))

from flask import Flask, request, jsonify, Response
from flask_cors import CORS
from colorama import Fore, init
from browser_runtime import browser_channel_kwargs
from openapi_docs import register_openapi_docs
from public_engine_db import PublicEngineDB

app = Flask(__name__)
register_openapi_docs(app)


def _env_csv(name: str) -> list[str]:
    return [value.strip() for value in os.getenv(name, "").split(",") if value.strip()]


DEFAULT_CORS_ORIGINS = [
    "http://127.0.0.1:5204",
    "http://localhost:5204",
    "http://127.0.0.1:5205",
    "http://localhost:5205",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
]

_cors_origins = []
for origin in _env_csv("FRONTEND_URL") + _env_csv("CORS_ORIGINS") + DEFAULT_CORS_ORIGINS:
    if origin and origin not in _cors_origins:
        _cors_origins.append(origin)

CORS(
    app,
    resources={
        r"/api/*": {
            "origins": _cors_origins,
            "allow_headers": [
                "Authorization",
                "Content-Type",
                "X-Facebook-Admin-Key",
                "X-Facebook-Internal-Key",
                "X-Facebook-Delivery-Id",
                "X-Facebook-Event",
                "X-Facebook-Signature",
            ],
            "methods": ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            "supports_credentials": False,
        }
    },
)


@app.after_request
def add_dev_cors_headers(response: Response) -> Response:
    origin = request.headers.get("Origin", "")
    if request.path.startswith("/api/") and origin in _cors_origins:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Vary"] = "Origin"
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, PATCH, DELETE, OPTIONS"
        response.headers["Access-Control-Allow-Headers"] = (
            "Authorization, Content-Type, X-Facebook-Admin-Key, "
            "X-Facebook-Internal-Key, X-Facebook-Delivery-Id, "
            "X-Facebook-Event, X-Facebook-Signature"
        )
        response.headers["Access-Control-Max-Age"] = "86400"
    return response

init(autoreset=True)
# Register blueprint deep search
app.register_blueprint(deep_search_bp)


# ── CUSTOM JSON ENCODER (FIX NaN/Infinity) ──────────────────────────────

class SafeJSONEncoder(json.JSONEncoder):
    """Custom JSON encoder yang replace NaN/Infinity dengan 0."""
    def encode(self, o):
        # Sanitasi top-level
        o = self._sanitize(o)
        return super().encode(o)
    
    def _sanitize(self, obj):
        """Recursively replace NaN/Infinity with 0."""
        if isinstance(obj, dict):
            return {k: self._sanitize(v) for k, v in obj.items()}
        elif isinstance(obj, list):
            return [self._sanitize(v) for v in obj]
        elif isinstance(obj, float):
            if math.isnan(obj) or math.isinf(obj):
                return 0
            return obj
        elif isinstance(obj, int):
            return obj
        return obj


def _safe_json_response(data: dict, status: int) -> Response:
    try:
        # ✅ FIX: Gunakan custom encoder untuk sanitasi NaN
        body = json.dumps(data, ensure_ascii=False, default=str, cls=SafeJSONEncoder)
    except Exception:
        body = '{"success":false,"message":"Internal serialization error","error":{}}'
    resp = Response(body, status=status, mimetype="application/json")
    resp.headers["Content-Type"] = "application/json; charset=utf-8"
    return resp


@app.errorhandler(404)
def not_found(e):
    return _safe_json_response({"success": False, "message": f"Endpoint tidak ditemukan: {request.path}", "error": {}}, 404)


@app.errorhandler(405)
def method_not_allowed(e):
    return _safe_json_response({"success": False, "message": f"Method {request.method} tidak diizinkan", "error": {}}, 405)


@app.errorhandler(Exception)
def handle_all_exceptions(e):
    try:
        status = int(getattr(e, "code", 500))
    except Exception:
        status = 500
    return _safe_json_response({
        "success": False,
        "message": f"Server error: {str(e)}",
        "error":   {"type": type(e).__name__, "detail": str(e)},
    }, status)


# ── CONFIG ─────────────────────────────────────────────────────────────────
_HERE = os.path.dirname(os.path.abspath(__file__))

API_PORT   = int(os.getenv("FACEBOOK_ENGINE_PORT", os.getenv("FB_API_PORT", 8003)))
API_HOST   = os.getenv("FB_API_HOST", "0.0.0.0")
DEBUG_MODE = os.getenv("DEBUG", "False").lower() == "true"
FB_ADMIN_KEY = os.getenv("FB_ADMIN_KEY", "admin_facebook_local_123456789").strip()
FB_INTERNAL_KEY = os.getenv("FB_INTERNAL_KEY", FB_ADMIN_KEY).strip()
FB_ADMIN_HEADER = "X-Facebook-Admin-Key"
FB_INTERNAL_HEADER = "X-Facebook-Internal-Key"

OUTPUT_POST_DIR    = os.path.join(_HERE, "output_facebook")
OUTPUT_PROFILE_DIR = os.path.join(_HERE, "output_fb_profiles")
TRACKING_FILE      = os.path.join(OUTPUT_PROFILE_DIR, "growth_tracking.json")
FB_CHROME_PROFILE  = os.path.join(_HERE, "fb_chrome_real_profile")

os.makedirs(OUTPUT_POST_DIR,    exist_ok=True)
os.makedirs(OUTPUT_PROFILE_DIR, exist_ok=True)
os.makedirs(FB_CHROME_PROFILE,  exist_ok=True)


@app.before_request
def protect_facebook_engine_control_planes():
    if request.method == "OPTIONS":
        return None

    path = request.path.rstrip("/")
    if path.startswith("/api/v1/admin/facebook"):
        supplied = request.headers.get(FB_ADMIN_HEADER, "")
        if not FB_ADMIN_KEY or not secrets.compare_digest(supplied, FB_ADMIN_KEY):
            return _safe_json_response({
                "success": False,
                "message": f"Missing or invalid {FB_ADMIN_HEADER}",
                "error": {"code": "admin_key_required"},
            }, 401)

    if path.startswith("/api/v1/internal/facebook"):
        supplied = request.headers.get(FB_INTERNAL_HEADER, "")
        if not FB_INTERNAL_KEY or not secrets.compare_digest(supplied, FB_INTERNAL_KEY):
            return _safe_json_response({
                "success": False,
                "message": f"Missing or invalid {FB_INTERNAL_HEADER}",
                "error": {"code": "internal_key_required"},
            }, 401)

    return None


# ── HELPERS ────────────────────────────────────────────────────────────────

def success_response(data: dict, message: str = "Success") -> dict:
    return {
        "success":   True,
        "message":   message,
        "timestamp": datetime.now().isoformat(),
        "data":      data,
    }


def ok(data: dict, message: str = "Success") -> Response:
    return _safe_json_response(success_response(data, message), 200)


def error_response(message: str, status_code: int = 400, details: Optional[dict] = None) -> Response:
    return _safe_json_response({
        "success":   False,
        "message":   str(message)[:2000],
        "timestamp": datetime.now().isoformat(),
        "error":     details or {},
    }, status_code)


def require_json_fields(*fields):
    def decorator(f):
        @wraps(f)
        def wrapper(*args, **kwargs):
            if not request.is_json:
                return error_response("Content-Type must be application/json", 415)
            data = request.get_json(silent=True)
            if data is None:
                return error_response("Request body harus berupa JSON valid", 400)
            missing = [field for field in fields if field not in data or data[field] in (None, "")]
            if missing:
                return error_response(f"Missing required fields: {', '.join(missing)}", 400)
            return f(*args, **kwargs)
        return wrapper
    return decorator


def clean_fb_url(url: str) -> str:
    url = url.strip()
    if not url.startswith("http"):
        url = "https://" + url
    return url


def extract_username_from_url(url: str) -> Optional[str]:
    """
    Extract username/page dari URL Facebook.
    FIX: filter path khusus FB seperti 'share', 'reel', 'watch', dll.
    """
    url_clean = url.split("?")[0].rstrip("/")

    FB_RESERVED = {
        "login", "photo", "photos", "video", "videos", "events", "groups",
        "marketplace", "watch", "gaming", "pages", "share", "reel", "reels",
        "stories", "story", "live", "permalink", "sharer", "dialog",
        "hashtag", "explore", "bookmarks", "saved", "notifications",
        "messages", "settings", "help", "about",
    }

    patterns = [
        r'facebook\.com/pages/[^/?#]+/(\d+)',
        r'facebook\.com/profile\.php\?id=(\d+)',
        r'facebook\.com/groups/([a-zA-Z0-9._\-]+)',
        r'facebook\.com/([a-zA-Z0-9._\-]+)',
    ]
    for pattern in patterns:
        match = re.search(pattern, url_clean, re.IGNORECASE)
        if match:
            username = match.group(1).strip()
            if username.lower() not in FB_RESERVED:
                return username
    return None


def save_json_output(data: dict, filename: str, output_dir: str) -> str:
    os.makedirs(output_dir, exist_ok=True)
    fp = os.path.join(output_dir, filename)
    with open(fp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2, default=str, cls=SafeJSONEncoder)
    return filename


def load_tracking_data() -> dict:
    if not os.path.exists(TRACKING_FILE):
        return {}
    try:
        with open(TRACKING_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def save_tracking_data(data: dict):
    os.makedirs(OUTPUT_PROFILE_DIR, exist_ok=True)
    with open(TRACKING_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2, cls=SafeJSONEncoder)


# ═══════════════════════════════════════════════════════════════════════════
# AUTH / LOGIN STATE
# ═══════════════════════════════════════════════════════════════════════════

_login_state = {
    "is_running":        False,
    "browser_opened_at": None,
    "login_detected":    False,
    "user_id":           None,
    "last_error":        None,
}
_state_lock = threading.Lock()


def update_login_state(**kwargs):
    with _state_lock:
        _login_state.update(kwargs)


def get_login_state():
    with _state_lock:
        return dict(_login_state)


# ═══════════════════════════════════════════════════════════════════════════
# ASYNC JOB REGISTRY
# ═══════════════════════════════════════════════════════════════════════════

_jobs = {}
_jobs_lock = threading.Lock()
_JOB_RETENTION_SECONDS = 3600


def _prune_jobs():
    now = time.time()
    with _jobs_lock:
        stale = [
            jid for jid, j in _jobs.items()
            if j.get("_finished_ts") and (now - j["_finished_ts"]) > _JOB_RETENTION_SECONDS
        ]
        for jid in stale:
            _jobs.pop(jid, None)


def _create_job(job_type: str, label: str = "") -> str:
    job_id = uuid.uuid4().hex[:16]
    with _jobs_lock:
        _jobs[job_id] = {
            "job_id":       job_id,
            "type":         job_type,
            "label":        label,
            "status":       "running",
            "result":       None,
            "error":        None,
            "started_at":   datetime.now().isoformat(),
            "finished_at":  None,
            "_finished_ts": None,
        }
    return job_id


def _finish_job(job_id: str, result=None, error=None):
    with _jobs_lock:
        job = _jobs.get(job_id)
        if job:
            job["status"]       = "error" if error else "done"
            job["result"]       = result
            job["error"]        = error
            job["finished_at"]  = datetime.now().isoformat()
            job["_finished_ts"] = time.time()
    _prune_jobs()


def _get_job(job_id: str):
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            return None
        return {k: v for k, v in job.items() if not k.startswith("_")}


def _start_job(job_type: str, label: str, fn) -> Response:
    """Buat job, jalankan fn() di thread terpisah, balas job_id langsung."""
    job_id = _create_job(job_type, label)

    def _runner():
        try:
            result = fn()
            _finish_job(job_id, result=result)
        except Exception as e:
            traceback.print_exc()
            _finish_job(job_id, error=str(e)[:1000])

    threading.Thread(target=_runner, daemon=True).start()
    return ok(
        {"job_id": job_id, "status": "running", "type": job_type},
        "Scrape dimulai — polling status via GET /api/v1/scrape/job/<job_id>",
    )


@app.route("/api/v1/scrape/job/<job_id>", methods=["GET"])
def get_scrape_job(job_id):
    job = _get_job(job_id)
    if not job:
        return error_response("Job tidak ditemukan atau sudah kedaluwarsa", 404)
    return _safe_json_response(success_response(job, f"Job {job['status']}"), 200)


def run_login_browser_async(timeout_minutes: int = 5, headless: bool = False):
    def _thread_target():
        import asyncio

        async def _login_worker():
            from playwright.async_api import async_playwright

            print(Fore.CYAN + "\n🌐 [Login Worker] Membuka browser Chrome untuk Facebook...")
            update_login_state(
                is_running=True,
                browser_opened_at=datetime.now().isoformat(),
                login_detected=False,
                last_error=None,
                user_id=None,
            )

            try:
                async with async_playwright() as p:
                    context = await p.chromium.launch_persistent_context(
                        FB_CHROME_PROFILE,
                        **browser_channel_kwargs(),
                        headless=headless,
                        args=[
                            "--start-maximized",
                            "--disable-notifications",
                            "--disable-blink-features=AutomationControlled",
                            "--lang=id-ID",
                        ],
                        viewport=None,
                        locale="id-ID",
                        timezone_id="Asia/Jakarta",
                        bypass_csp=True,
                    )

                    page = context.pages[0] if context.pages else await context.new_page()

                    try:
                        from fb_cookie_injector import has_valid_session, inject_cookies_async
                        if has_valid_session():
                            n = await inject_cookies_async(context)
                            print(Fore.GREEN + f"   🍪 {n} cookies Facebook diinject dari session")
                    except Exception as ce:
                        print(Fore.YELLOW + f"   ⚠️  Cookie inject skip: {ce}")

                    await page.goto("https://www.facebook.com/login", wait_until="domcontentloaded", timeout=30000)
                    await asyncio.sleep(4)

                    cookies     = await context.cookies("https://www.facebook.com")
                    cookie_dict = {c.get("name", ""): c.get("value", "") for c in cookies}

                    if "c_user" in cookie_dict and "xs" in cookie_dict:
                        print(Fore.GREEN + "\n✅ [Login Worker] Sudah login sebelumnya!")
                        await _save_cookies_from_context(context, cookies)
                        update_login_state(login_detected=True, user_id=cookie_dict.get("c_user"))
                        await asyncio.sleep(3)
                        await context.close()
                        return

                    print(Fore.YELLOW + "\n⚠️  [Login Worker] Menunggu login manual Facebook...")

                    max_wait  = timeout_minutes * 12
                    logged_in = False

                    for i in range(max_wait):
                        await asyncio.sleep(5)
                        cookies     = await context.cookies("https://www.facebook.com")
                        cookie_dict = {c.get("name", ""): c.get("value", "") for c in cookies}
                        current_url = page.url

                        print(f"   [{i+1}/{max_wait}] {current_url[:60]}", end="\r")

                        if "c_user" in cookie_dict and "xs" in cookie_dict:
                            logged_in = True
                            user_id   = cookie_dict.get("c_user", "")
                            print(Fore.GREEN + f"\n\n✅ [Login Worker] Login berhasil! User ID: {user_id}")
                            update_login_state(user_id=user_id)
                            break

                    if not logged_in:
                        print(Fore.RED + "\n\n❌ [Login Worker] Timeout")
                        update_login_state(last_error="Timeout: user tidak login dalam waktu yang ditentukan")
                        await context.close()
                        return

                    print(Fore.YELLOW + "\n⏳ [Login Worker] Menyimpan session (8 detik)...")
                    await asyncio.sleep(8)

                    cookies = await context.cookies("https://www.facebook.com")
                    await _save_cookies_from_context(context, cookies)
                    update_login_state(login_detected=True)
                    print(Fore.GREEN + "✅ [Login Worker] Session tersimpan!")
                    await context.close()

            except Exception as e:
                print(Fore.RED + f"\n❌ [Login Worker] Error: {e}")
                update_login_state(last_error=str(e))
                traceback.print_exc()
            finally:
                update_login_state(is_running=False)

        async def _save_cookies_from_context(context, cookies):
            try:
                from fb_cookie_injector import save_session
                fb_cookies = [
                    {
                        "name":           c["name"],
                        "value":          c["value"],
                        "domain":         c.get("domain", ".facebook.com"),
                        "path":           c.get("path", "/"),
                        "httpOnly":       c.get("httpOnly", False),
                        "secure":         c.get("secure", True),
                        "sameSite":       c.get("sameSite", "Lax"),
                        "expirationDate": c.get("expires", -1),
                    }
                    for c in cookies
                    if "facebook.com" in c.get("domain", "")
                ]
                save_session(fb_cookies, note="auto_saved_from_api_login")
                print(Fore.GREEN + f"   💾 {len(fb_cookies)} cookies tersimpan ke session/fb_session.json")
            except Exception as se:
                print(Fore.YELLOW + f"   ⚠️  Gagal simpan session: {se}")

        asyncio.run(_login_worker())

    thread = threading.Thread(target=_thread_target, daemon=True)
    thread.start()
    return thread


# ═══════════════════════════════════════════════════════════════════════════
# SUBPROCESS HELPERS — FIXED with REAL-TIME STREAMING
# ═══════════════════════════════════════════════════════════════════════════

_POST_SCRAPER_SCRIPT = """\
import sys, os, json
sys.path.insert(0, os.environ["FB_SCRAPER_PATH"])

url             = os.environ["FB_SCRAPE_URL"]
max_comments    = int(os.environ.get("FB_MAX_COMMENTS", "200"))
include_replies = os.environ.get("FB_INCLUDE_REPLIES", "1") == "1"
scrape_reactors = os.environ.get("FB_SCRAPE_REACTORS", "0") == "1"
max_reactors    = int(os.environ.get("FB_MAX_REACTORS", "200"))

from fb_scraper_v21 import FacebookScraperV21
with FacebookScraperV21() as scraper:
    result = scraper.scrape_post(
        url,
        max_comments,
        include_replies=include_replies,
        scrape_reactors=scrape_reactors,
        max_reactors=max_reactors,
    )
    print(json.dumps(result, ensure_ascii=False, default=str))
"""

_PROFILE_SCRAPER_SCRIPT = """\
import sys, os, json
sys.path.insert(0, os.environ["FB_SCRAPER_PATH"])

username   = os.environ["FB_SCRAPE_USERNAME"]
source_url = os.environ.get("FB_SCRAPE_SOURCE_URL") or None

from fb_profile_scraper_v21 import FacebookProfileScraperV21
with FacebookProfileScraperV21() as scraper:
    result = scraper.scrape_profile(username)
    if source_url:
        if result.get("data"):
            result["data"]["source_url"] = source_url
        result["source_url"] = source_url
    print(json.dumps(result, ensure_ascii=False, default=str))
"""


def _run_script_subprocess(script: str, env: dict, timeout: int = 300) -> dict:
    """
    Helper: tulis script ke tempfile, jalankan, parse JSON output.
    ✅ FIX: Stream stdout/stderr ke console secara real-time (Popen + threading).
    """
    with tempfile.NamedTemporaryFile(
        mode="w", suffix=".py", delete=False, encoding="utf-8"
    ) as f:
        f.write(script)
        script_path = f.name

    try:
        process = subprocess.Popen(
            [sys.executable, "-u", script_path],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            cwd=_HERE,
            encoding="utf-8",
            errors="replace",
            env=env,
            bufsize=1,
        )

        stdout_lines: List[str] = []
        stderr_lines: List[str] = []

        def read_stdout():
            if process.stdout is None:
                return
            try:
                for line in process.stdout:
                    line = line.rstrip()
                    stdout_lines.append(line)
                    clean = re.sub(r'\x1b\[[0-9;]*m', '', line).strip()
                    if not clean.startswith("{"):
                        print(line)
            except Exception:
                pass

        def read_stderr():
            if process.stderr is None:
                return
            try:
                for line in process.stderr:
                    line = line.rstrip()
                    stderr_lines.append(line)
                    if any(k in line for k in ("Error", "error", "Traceback", "Exception", "exit", "Warning")):
                        print(Fore.YELLOW + f"   ⚠️  {line}")
            except Exception:
                pass

        t_out = threading.Thread(target=read_stdout, daemon=True)
        t_err = threading.Thread(target=read_stderr, daemon=True)
        t_out.start()
        t_err.start()

        try:
            process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            process.kill()
            t_out.join(timeout=2)
            t_err.join(timeout=2)
            raise Exception(f"Subprocess timeout after {timeout}s")

        t_out.join(timeout=5)
        t_err.join(timeout=5)

        stdout = "\n".join(stdout_lines)
        stderr = "\n".join(stderr_lines)

        if process.returncode != 0:
            stderr_preview = stderr[-3000:] if stderr else "(no stderr)"
            raise Exception(f"Scraper subprocess exited {process.returncode}:\n{stderr_preview}")

        for line in reversed(stdout_lines):
            line = re.sub(r'\x1b\[[0-9;]*m', '', line).strip()
            if line.startswith("{"):
                try:
                    return json.loads(line)
                except json.JSONDecodeError:
                    continue

        stdout_preview = stdout[-1000:] if stdout else "(empty)"
        raise Exception(
            f"No valid JSON output from scraper subprocess.\n"
            f"stdout (last 1000 chars):\n{stdout_preview}"
        )

    finally:
        try:
            os.unlink(script_path)
        except Exception:
            pass


def run_post_scraper_subprocess(url: str, max_comments: int, include_replies: bool = True,
                                scrape_reactors: bool = False, max_reactors: int = 200) -> dict:
    env = os.environ.copy()
    env["PYTHONIOENCODING"]   = "utf-8"
    env["PYTHONUTF8"]         = "1"
    env["FB_SCRAPER_PATH"]    = _HERE
    env["FB_SCRAPE_URL"]      = url
    env["FB_MAX_COMMENTS"]    = str(max_comments)
    env["FB_INCLUDE_REPLIES"] = "1" if include_replies else "0"
    env["FB_SCRAPE_REACTORS"] = "1" if scrape_reactors else "0"
    env["FB_MAX_REACTORS"]    = str(max_reactors)

    timeout = 3600 if max_comments >= 5000 else 900
    return _run_script_subprocess(_POST_SCRAPER_SCRIPT, env=env, timeout=timeout)


def run_profile_scraper_subprocess(username: str, source_url: Optional[str] = None) -> dict:
    env = os.environ.copy()
    env["PYTHONIOENCODING"]      = "utf-8"
    env["PYTHONUTF8"]            = "1"
    env["FB_SCRAPER_PATH"]       = _HERE
    env["FB_SCRAPE_USERNAME"]    = username
    if source_url:
        env["FB_SCRAPE_SOURCE_URL"] = source_url
    elif "FB_SCRAPE_SOURCE_URL" in env:
        del env["FB_SCRAPE_SOURCE_URL"]

    return _run_script_subprocess(_PROFILE_SCRAPER_SCRIPT, env=env, timeout=300)


# ═══════════════════════════════════════════════════════════════════════════
# ✅ FIX PYLANCE: save_profile_to_tracking dengan cast() eksplisit
# ═══════════════════════════════════════════════════════════════════════════
def save_profile_to_tracking(profile_result: dict) -> None:
    try:
        data     = profile_result.get("data", {}) or {}
        username = data.get("username") or profile_result.get("username", "")
        if not username:
            return

        tracking   = load_tracking_data()
        scraped_at = data.get("scraped_at", datetime.now().isoformat())

        if username not in tracking:
            tracking[username] = {
                "username":      username,
                "first_tracked": scraped_at,
                "history":       [],
                "platform":      "facebook",
            }

        snapshot = {
            "scraped_at": scraped_at,
            "followers":  data.get("followers", 0),
            "following":  data.get("following", 0),
            "likes":      data.get("likes", 0),
            "posts":      data.get("posts", 0),
            "is_page":    data.get("is_page", False),
        }

        today     = scraped_at[:10]
        user_data = tracking[username]

        # ✅ FIX PYLANCE: cast() untuk meyakinkan Pylance bahwa ini List[dict]
        history_raw = user_data.get("history")
        if not isinstance(history_raw, list):
            history_raw = []
        history: List[dict] = cast(List[dict], history_raw)

        # ✅ Sekarang Pylance 100% yakin history adalah List[dict]
        updated = False
        for h in history:
            if h.get("scraped_at", "")[:10] == today:
                h.update(snapshot)
                updated = True
                break
        if not updated:
            history.append(snapshot)

        # ✅ Simpan kembali ke user_data
        user_data["history"] = history
        user_data["last_tracked"] = scraped_at

        save_tracking_data(tracking)
        print(Fore.GREEN + f"   💾 Tracking updated: @{username}")
    except Exception as e:
        print(Fore.YELLOW + f"   ⚠️  Tracking save warning: {e}")


# ═══════════════════════════════════════════════════════════════════════════
# ENDPOINTS — AUTH
# ═══════════════════════════════════════════════════════════════════════════

@app.route("/api/v1/auth/login", methods=["POST"])
def trigger_login():
    data            = request.get_json() or {}
    timeout_minutes = data.get("timeout_minutes", 5)
    headless        = data.get("headless", False)

    state = get_login_state()
    if state["is_running"]:
        return error_response(
            "Browser login sedang berjalan. Cek status dengan GET /api/v1/auth/status",
            409,
            {"browser_opened_at": state["browser_opened_at"]},
        )

    run_login_browser_async(timeout_minutes=timeout_minutes, headless=headless)
    time.sleep(2)

    return jsonify(success_response({
        "browser_started":    True,
        "headless":           headless,
        "timeout_minutes":    timeout_minutes,
        "profile_path":       FB_CHROME_PROFILE,
        "session_file":       "session/fb_session.json",
        "alternative":        "Gunakan fb_session_manager.py untuk import cookies dari Cookie-Editor",
        "instructions": [
            "Browser Chrome akan terbuka",
            "Login manual ke Facebook",
            "Selesaikan verifikasi jika diminta",
            "Tunggu halaman beranda muncul",
            "Cek status dengan GET /api/v1/auth/status",
        ],
    }, f"Browser login dibuka. Timeout: {timeout_minutes} menit"))


@app.route("/api/v1/auth/status", methods=["GET"])
def check_login_status():
    state = get_login_state()

    try:
        from fb_cookie_injector import has_valid_session, get_session_info
        session_valid = has_valid_session()
        session_info  = get_session_info()
    except Exception:
        session_valid = False
        session_info  = {}

    profile_valid = os.path.exists(FB_CHROME_PROFILE) and bool(os.listdir(FB_CHROME_PROFILE))

    response_data = {
        "is_running":         state["is_running"],
        "login_detected":     state["login_detected"],
        "user_id":            state["user_id"],
        "browser_opened_at":  state["browser_opened_at"],
        "last_error":         state["last_error"],
        "session_file_valid": session_valid,
        "session_info":       session_info,
        "profile_dir_exists": profile_valid,
        "profile_path":       FB_CHROME_PROFILE,
        "is_logged_in":       session_valid or (state["login_detected"] and profile_valid),
    }

    if session_valid:
        msg = "Session valid — siap scraping"
    elif state["login_detected"]:
        msg = "Login via browser terdeteksi"
    elif state["last_error"]:
        msg = f"Error: {state['last_error']}"
    else:
        msg = "Belum login"

    return jsonify(success_response(response_data, msg))


@app.route("/api/v1/auth/session-info", methods=["GET"])
def get_session_detail():
    try:
        from fb_cookie_injector import get_session_info
        info = get_session_info()
        return jsonify(success_response(info, "Session info retrieved"))
    except Exception as e:
        return error_response(f"Error: {str(e)}", 500)


@app.route("/api/v1/admin/facebook/session", methods=["GET"])
def get_admin_session_detail():
    """Control-plane session status used by the SIOS orchestrator."""
    try:
        from fb_cookie_injector import get_session_info, has_valid_session
        info = get_session_info()
        valid = has_valid_session()
        safe_info = {key: value for key, value in info.items() if key != "error"}
        return jsonify(success_response({
            **safe_info,
            "valid": valid,
            "session_active": valid,
            "configured": valid,
        }, "Facebook session status retrieved"))
    except Exception as e:
        return error_response(f"Error: {str(e)}", 500)


@app.route("/api/v1/auth/import-cookies", methods=["POST"])
def import_cookies():
    data = request.get_json() or {}
    raw_cookies = data.get("cookies")
    username    = data.get("username", "")

    if not raw_cookies:
        return error_response("Field 'cookies' wajib diisi (array Cookie-Editor JSON)", 400)
    if not isinstance(raw_cookies, list):
        return error_response("Field 'cookies' harus berupa array JSON", 400)
    if len(raw_cookies) == 0:
        return error_response("Array cookies tidak boleh kosong", 400)

    try:
        from fb_cookie_injector import save_session, get_session_info, has_valid_session
        save_session(raw_cookies, username=username, note="imported_from_dashboard")
        info  = get_session_info()
        valid = has_valid_session()

        if valid:
            user_id = info.get("user_id", "")
            update_login_state(login_detected=True, user_id=user_id)
            return jsonify(success_response({
                "saved":             True,
                "valid":             True,
                "total_cookies":     info.get("total_cookies", len(raw_cookies)),
                "user_id":           user_id,
                "cookie_names":      info.get("cookie_names", []),
                "has_preferred":     info.get("has_preferred", False),
                "preferred_missing": info.get("preferred_missing", []),
            }, f"Cookies berhasil diimport! User ID: {user_id}"))
        else:
            return jsonify(success_response({
                "saved":         True,
                "valid":         False,
                "total_cookies": len(raw_cookies),
                "warning":       "Cookies disimpan tapi session belum valid (c_user atau xs tidak ditemukan).",
                "info":          info,
            }, "Cookies disimpan tapi belum valid"))

    except Exception as e:
        return error_response(f"Gagal import cookies: {str(e)}", 500)


@app.route("/api/v1/admin/facebook/session/cookies", methods=["POST"])
def import_admin_cookies():
    """Accept Cookie-Editor arrays without exposing cookie values in responses."""
    data = request.get_json(silent=True)
    raw_cookies = data if isinstance(data, list) else (data or {}).get("cookies")
    username = "" if isinstance(data, list) else (data or {}).get("username", "")

    if not isinstance(raw_cookies, list) or not raw_cookies:
        return error_response("Payload harus berupa array Cookie-Editor atau {cookies: [...]}", 400)

    try:
        from fb_cookie_injector import save_session, get_session_info, has_valid_session
        save_session(raw_cookies, username=username, note="imported_from_sios")
        info = get_session_info()
        valid = has_valid_session()
        return jsonify(success_response({
            "saved": True,
            "valid": valid,
            "session_active": valid,
            "configured": valid,
            "total_cookies": info.get("total_cookies", len(raw_cookies)),
            "cookie_names": info.get("cookie_names", []),
            "preferred_missing": info.get("preferred_missing", []),
        }, "Facebook cookies saved"))
    except Exception as e:
        return error_response(f"Gagal menyimpan cookies: {str(e)}", 500)


@app.route("/api/v1/admin/facebook/session", methods=["DELETE"])
def clear_admin_session():
    try:
        from fb_cookie_injector import delete_session
        deleted = delete_session()
        update_login_state(login_detected=False, user_id=None)
        return jsonify(success_response({
            "session_deleted": deleted,
            "valid": False,
            "session_active": False,
            "configured": False,
        }, "Facebook session cleared"))
    except Exception as e:
        return error_response(f"Gagal menghapus session: {str(e)}", 500)


@app.route("/api/v1/auth/logout", methods=["POST"])
def logout():
    data       = request.get_json() or {}
    hard_reset = data.get("hard_reset", False)

    state = get_login_state()
    if state["is_running"]:
        return error_response("Browser sedang berjalan. Tidak bisa logout saat ini.", 409)

    try:
        from fb_cookie_injector import delete_session, SESSION_FILE
        deleted_session = delete_session()

        if hard_reset:
            if os.path.exists(FB_CHROME_PROFILE):
                shutil.rmtree(FB_CHROME_PROFILE)
                os.makedirs(FB_CHROME_PROFILE, exist_ok=True)
            update_login_state(login_detected=False, user_id=None, last_error=None, browser_opened_at=None)
            return jsonify(success_response({
                "session_deleted": deleted_session,
                "profile_reset":   True,
                "profile_path":    FB_CHROME_PROFILE,
            }, "Hard reset berhasil. Login baru diperlukan."))
        else:
            update_login_state(login_detected=False, user_id=None)
            return jsonify(success_response({
                "session_deleted": deleted_session,
                "session_file":    SESSION_FILE,
            }, "Logout berhasil. Session dihapus."))

    except Exception as e:
        return error_response(f"Logout failed: {str(e)}", 500)


# ═══════════════════════════════════════════════════════════════════════════
# ENDPOINTS — SCRAPE POST (KOMENTAR)
# ═══════════════════════════════════════════════════════════════════════════

@app.route("/api/v1/scrape/post", methods=["POST"])
@require_json_fields("url")
def scrape_single_post():
    data            = request.get_json(silent=True) or {}
    url             = clean_fb_url(data.get("url", ""))
    # Tolak URL placeholder kartu deep-search / halaman pencarian — bukan permalink
    # post asli, jadi detail (caption/komentar) tidak akan bisa di-scrape.
    _url_lc = url.lower()
    if "fb_scrape_card=" in _url_lc or "/search/" in _url_lc:
        return error_response(
            "URL ini bukan permalink post. Post ini ditangkap dari kartu pencarian "
            "deep-search dan Facebook tidak mengekspos link aslinya, sehingga detailnya "
            "tidak bisa di-scrape. Gunakan URL post langsung (mis. .../posts/..., /reel/..., /watch/?v=...).",
            400,
        )
    max_comments    = max(0, int(data.get("max_comments", 200)))
    include_replies = bool(data.get("include_replies", True))
    scrape_reactors = bool(data.get("scrape_reactors", False))
    max_reactors    = max(0, min(int(data.get("max_reactors", 200) or 200), 5000))
    if data.get("all_comments"):
        max_comments = 1_000_000

    def work():
        print(Fore.CYAN + f"\n📝 Scraping Facebook post: {url[:70]}")
        print(Fore.CYAN + f"   Max comments: {max_comments} | replies: {include_replies} | reactors: {scrape_reactors} ({max_reactors})")
        print(Fore.YELLOW + "   ⏳ Estimasi ~60-300 detik...")

        t_start   = time.time()
        result    = run_post_scraper_subprocess(url, max_comments, include_replies, scrape_reactors, max_reactors)
        t_elapsed = time.time() - t_start

        result["_meta"] = {
            "elapsed_seconds":     round(t_elapsed, 2),
            "requested_max":       max_comments,
            "scrape_reactors":     scrape_reactors,
            "max_reactors":        max_reactors,
            "url_cleaned":         url,
            "comments_per_second": round(
                result.get("comments_count", 0) / t_elapsed, 2
            ) if t_elapsed > 0 else 0,
        }

        filename = f"api_post_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
        save_json_output(result, filename, OUTPUT_POST_DIR)
        result["_meta"]["saved_file"] = filename
        return result

    return _start_job("post", url, work)


@app.route("/api/v1/scrape/posts/batch", methods=["POST"])
@require_json_fields("urls")
def scrape_batch_posts():
    data          = request.get_json()
    urls          = [clean_fb_url(u) for u in data["urls"]]
    max_comments  = data.get("max_comments", 200)
    delay_between = data.get("delay_between", 30)

    if not isinstance(urls, list) or len(urls) == 0:
        return error_response("'urls' harus berupa array non-kosong", 400)

    def work():
        results = []
        t_total = time.time()

        for i, url in enumerate(urls):
            print(Fore.CYAN + f"\n[{i+1}/{len(urls)}] {url[:70]}")
            try:
                r = run_post_scraper_subprocess(url, max_comments)
                results.append({"url": url, "success": True, "data": r})
            except Exception as e:
                results.append({"url": url, "success": False, "error": str(e)})

            if i < len(urls) - 1:
                delay = delay_between + random.randint(5, 15)
                print(Fore.YELLOW + f"   ⏳ Jeda {delay}s...")
                time.sleep(delay)

        summary = {
            "total":           len(urls),
            "success":         sum(1 for r in results if r["success"]),
            "failed":          sum(1 for r in results if not r["success"]),
            "elapsed_seconds": round(time.time() - t_total, 2),
            "results":         results,
        }

        filename = f"api_batch_posts_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
        save_json_output(summary, filename, OUTPUT_POST_DIR)
        summary["saved_file"] = filename
        return summary

    return _start_job("post", f"{len(urls)} posts (batch)", work)


# ═══════════════════════════════════════════════════════════════════════════
# ENDPOINTS — SCRAPE PROFILE
# ═══════════════════════════════════════════════════════════════════════════

@app.route("/api/v1/scrape/profile", methods=["POST"])
@require_json_fields("username")
def scrape_single_profile():
    data          = request.get_json()
    raw_input     = data["username"].strip().lstrip("@")
    save_tracking = data.get("save_tracking", True)

    if raw_input.startswith("http") or "facebook.com" in raw_input:
        clean_url  = raw_input.split("?")[0].split("#")[0].rstrip("/")
        extracted  = extract_username_from_url(clean_url)
        if extracted:
            print(Fore.CYAN + f"   ✅ URL → username: {extracted}")
            return _do_scrape_profile(extracted, save_tracking, source_url=raw_input)
        print(Fore.YELLOW + f"   🔀 URL ambigu, biar scraper resolve: {raw_input[:70]}")
        return _do_scrape_profile(raw_input, save_tracking, source_url=raw_input)

    return _do_scrape_profile(raw_input, save_tracking)


@app.route("/api/v1/scrape/profiles/batch", methods=["POST"])
@require_json_fields("usernames")
def scrape_batch_profiles():
    data          = request.get_json()
    usernames     = data["usernames"]
    delay_between = data.get("delay_between", 30)
    save_tracking = data.get("save_tracking", True)

    if not isinstance(usernames, list) or len(usernames) == 0:
        return error_response("'usernames' harus berupa array non-kosong", 400)

    def work():
        results = []
        t_total = time.time()

        for i, username in enumerate(usernames):
            uname = username.strip().lstrip("@")
            print(Fore.CYAN + f"\n[{i+1}/{len(usernames)}] @{uname}")
            try:
                r = run_profile_scraper_subprocess(uname)
                if save_tracking and r.get("success"):
                    save_profile_to_tracking(r)
                results.append({"username": uname, "success": True, "data": r})
            except Exception as e:
                results.append({"username": uname, "success": False, "error": str(e)})

            if i < len(usernames) - 1:
                delay = delay_between + random.randint(5, 10)
                print(Fore.YELLOW + f"   ⏳ Jeda {delay}s...")
                time.sleep(delay)

        summary = {
            "total":           len(usernames),
            "success":         sum(1 for r in results if r["success"]),
            "failed":          sum(1 for r in results if not r["success"]),
            "elapsed_seconds": round(time.time() - t_total, 2),
            "results":         results,
        }

        filename = f"api_batch_profiles_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
        save_json_output(summary, filename, OUTPUT_PROFILE_DIR)
        summary["saved_file"] = filename
        return summary

    return _start_job("profile", f"{len(usernames)} profiles (batch)", work)


def _do_scrape_profile(username: str, save_tracking: bool, source_url: Optional[str] = None):
    def work():
        print(Fore.CYAN + f"\n🌐 [Job] Scraping Facebook profile: @{username}")
        print(Fore.YELLOW + "   ⏳ Estimasi ~30-60 detik...")
        t_start   = time.time()
        result    = run_profile_scraper_subprocess(username, source_url)
        t_elapsed = time.time() - t_start

        result["_meta"] = {
            "elapsed_seconds": round(t_elapsed, 2),
            "mode":            "subprocess_fresh",
            "scraped_at":      datetime.now().isoformat(),
        }
        if source_url:
            result["_meta"]["source_url"] = source_url

        resolved_uname = (result.get("data") or {}).get("username") or username
        safe_uname     = re.sub(r"[^A-Za-z0-9_.-]", "_", str(resolved_uname))[:40] or "profile"
        filename = f"api_profile_{safe_uname}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
        save_json_output(result, filename, OUTPUT_PROFILE_DIR)
        result["_meta"]["saved_file"] = filename

        if save_tracking and result.get("success"):
            save_profile_to_tracking(result)
            result["_tracking_saved"] = True

        return result

    return _start_job("profile", username, work)


# ═══════════════════════════════════════════════════════════════════════════
# ENDPOINTS — LAST RESULT
# ═══════════════════════════════════════════════════════════════════════════

@app.route("/api/v1/scrape/last-result", methods=["GET"])
def get_last_scrape_result():
    result_type = request.args.get("type", "profile")
    try:
        if result_type == "post":
            files = sorted(
                [f for f in os.listdir(OUTPUT_POST_DIR) if f.startswith("api_") and f.endswith(".json")],
                reverse=True,
            )
        else:
            files = sorted(
                [f for f in os.listdir(OUTPUT_PROFILE_DIR) if f.startswith("api_profile_") and f.endswith(".json")],
                reverse=True,
            )
        if not files:
            return error_response("Belum ada hasil scraping tersimpan", 404)
        path = os.path.join(OUTPUT_POST_DIR if result_type == "post" else OUTPUT_PROFILE_DIR, files[0])
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return jsonify(success_response(data, f"Last {result_type} result: {files[0]}"))
    except Exception as e:
        return error_response(f"Gagal baca hasil terakhir: {str(e)}", 500)


# ═══════════════════════════════════════════════════════════════════════════
# ENDPOINTS — ANALYTICS / GROWTH
# ═══════════════════════════════════════════════════════════════════════════

@app.route("/api/v1/profiles", methods=["GET"])
def list_tracked_profiles():
    tracking = load_tracking_data()
    users    = []
    for username, data in tracking.items():
        history = data.get("history", [])
        latest  = history[-1] if history else {}
        users.append({
            "username":          username,
            "data_points":       len(history),
            "first_tracked":     data.get("first_tracked", ""),
            "last_tracked":      data.get("last_tracked", ""),
            "is_page":           latest.get("is_page", False),
            "current_followers": latest.get("followers", 0),
            "current_likes":     latest.get("likes", 0),
            "current_posts":     latest.get("posts", 0),
        })
    users.sort(key=lambda x: x["last_tracked"], reverse=True)
    return jsonify(success_response({"count": len(users), "users": users}))


@app.route("/api/v1/profiles/<username>", methods=["GET"])
def get_profile(username):
    username = username.strip().lstrip("@")
    tracking = load_tracking_data()

    if username not in tracking:
        return error_response(f"Tidak ada data untuk @{username}", 404)

    data    = tracking[username]
    history = data.get("history", [])
    latest  = history[-1] if history else {}

    return jsonify(success_response({
        "username":        username,
        "data_points":     len(history),
        "first_tracked":   data.get("first_tracked", ""),
        "last_tracked":    data.get("last_tracked", ""),
        "latest_snapshot": latest,
    }))


@app.route("/api/v1/profiles/<username>/history", methods=["GET"])
def get_profile_history(username):
    username = username.strip().lstrip("@")
    limit    = request.args.get("limit", 50, type=int)
    tracking = load_tracking_data()

    if username not in tracking:
        return error_response(f"Tidak ada data untuk @{username}", 404)

    history        = tracking[username].get("history", [])
    history_sorted = sorted(history, key=lambda x: x.get("scraped_at", ""), reverse=True)
    history_limited = history_sorted[:limit]

    return jsonify(success_response({
        "username":     username,
        "total_points": len(history),
        "returned":     len(history_limited),
        "snapshots":    history_limited,
    }))


@app.route("/api/v1/profiles/<username>/growth", methods=["GET"])
def get_growth_analysis(username):
    username = username.strip().lstrip("@")
    days     = request.args.get("days", 30, type=int)
    tracking = load_tracking_data()

    if username not in tracking:
        return error_response(f"Tidak ada data untuk @{username}", 404)

    history = tracking[username].get("history", [])
    if len(history) < 2:
        return error_response(
            f"Hanya ada {len(history)} data point untuk @{username}. Perlu minimal 2.",
            400,
        )

    cutoff   = datetime.now() - timedelta(days=days)
    filtered = [
        h for h in history
        if datetime.fromisoformat(h["scraped_at"]) >= cutoff
    ]
    if len(filtered) < 2:
        filtered = history

    filtered.sort(key=lambda x: x["scraped_at"])
    first    = filtered[0]
    last     = filtered[-1]
    first_dt = datetime.fromisoformat(first["scraped_at"])
    last_dt  = datetime.fromisoformat(last["scraped_at"])
    days_span = (last_dt - first_dt).days or 1

    def calc(field):
        start  = first.get(field, 0)
        end    = last.get(field, 0)
        growth = end - start
        pct    = round((growth / start * 100), 2) if start > 0 else 0.0
        daily  = round(growth / days_span, 2)
        return {"start": start, "end": end, "growth": growth, "growth_pct": pct, "avg_per_day": daily}

    analysis = {
        "username":    username,
        "analyzed_at": datetime.now().isoformat(),
        "platform":    "facebook",
        "period": {
            "start_date":  first_dt.isoformat(),
            "end_date":    last_dt.isoformat(),
            "days":        days_span,
            "data_points": len(filtered),
        },
        "followers": calc("followers"),
        "following": calc("following"),
        "likes":     calc("likes"),
        "posts":     calc("posts"),
        "history":   filtered,
    }

    return jsonify(success_response(analysis, f"Growth analysis @{username} ({days_span} days)"))


@app.route("/api/v1/profiles/<username>/track", methods=["POST"])
def manual_track_profile(username):
    username   = username.strip().lstrip("@")
    data       = request.get_json() or {}
    followers  = data.get("followers", 0)
    following  = data.get("following", 0)
    likes      = data.get("likes", 0)
    posts      = data.get("posts", 0)
    is_page    = data.get("is_page", False)
    scraped_at = data.get("scraped_at", datetime.now().isoformat())

    if not followers and not likes:
        return error_response("Minimal 'followers' atau 'likes' harus diisi", 400)

    tracking = load_tracking_data()
    if username not in tracking:
        tracking[username] = {
            "username":      username,
            "first_tracked": scraped_at,
            "history":       [],
            "platform":      "facebook",
        }

    snapshot = {
        "scraped_at": scraped_at,
        "followers":  followers,
        "following":  following,
        "likes":      likes,
        "posts":      posts,
        "is_page":    is_page,
    }

    tracking[username]["history"].append(snapshot)
    tracking[username]["last_tracked"] = scraped_at
    save_tracking_data(tracking)

    return jsonify(success_response({
        "username":          username,
        "snapshot_added":    snapshot,
        "total_data_points": len(tracking[username]["history"]),
    }, f"Manual snapshot added for @{username}"))


# ═══════════════════════════════════════════════════════════════════════════
# ENDPOINTS — HEALTH & DASHBOARD
# ═══════════════════════════════════════════════════════════════════════════

@app.route("/api/v1/health", methods=["GET"])
def health_check():
    login_state = get_login_state()

    try:
        from fb_cookie_injector import has_valid_session, get_session_info
        session_valid = has_valid_session()
        session_info  = get_session_info()
    except Exception:
        session_valid = False
        session_info  = {}

    tracking = load_tracking_data()

    total_posts_scraped = 0
    try:
        files = os.listdir(OUTPUT_POST_DIR)
        total_posts_scraped = sum(1 for f in files if f.endswith(".json"))
    except Exception:
        pass

    status = {
        "api":                   "running",
        "platform":              "facebook",
        "session_valid":         session_valid,
        "session_info":          session_info,
        "chrome_profile_path":   FB_CHROME_PROFILE,
        "chrome_profile_exists": os.path.exists(FB_CHROME_PROFILE) and bool(os.listdir(FB_CHROME_PROFILE)),
        "output_post_dir":       os.path.abspath(OUTPUT_POST_DIR),
        "output_profile_dir":    os.path.abspath(OUTPUT_PROFILE_DIR),
        "post_scraper_mode":     "subprocess (fresh per request)",
        "profile_scraper_mode":  "subprocess (fresh per request)",
        "tracked_profiles":      len(tracking),
        "post_files_saved":      total_posts_scraped,
        "login_state": {
            "is_running":     login_state["is_running"],
            "login_detected": login_state["login_detected"],
            "user_id":        login_state["user_id"],
        },
        "timestamp": datetime.now().isoformat(),
    }
    return jsonify(success_response(status, "Facebook API is healthy"))


@app.route("/api/v1/dashboard", methods=["GET"])
def dashboard_data():
    tracking    = load_tracking_data()
    login_state = get_login_state()

    try:
        from fb_cookie_injector import has_valid_session
        session_valid = has_valid_session()
    except Exception:
        session_valid = False

    is_logged_in = session_valid or login_state.get("login_detected", False)

    def _count_json(directory, exclude=None):
        try:
            return sum(
                1 for f in os.listdir(directory)
                if f.endswith(".json") and f != (exclude or "")
            )
        except Exception:
            return 0

    total_post_files    = _count_json(OUTPUT_POST_DIR)
    total_profile_files = _count_json(OUTPUT_PROFILE_DIR, exclude="growth_tracking.json")

    recent_posts = []
    try:
        files = sorted(
            [f for f in os.listdir(OUTPUT_POST_DIR) if f.endswith(".json")],
            key=lambda f: os.path.getmtime(os.path.join(OUTPUT_POST_DIR, f)),
            reverse=True,
        )[:5]
        for fname in files:
            fpath = os.path.join(OUTPUT_POST_DIR, fname)
            entry = {
                "filename": fname,
                "size_kb":  round(os.path.getsize(fpath) / 1024, 1),
                "modified": datetime.fromtimestamp(os.path.getmtime(fpath)).isoformat(),
            }
            try:
                with open(fpath, "r", encoding="utf-8") as f:
                    data = json.load(f)
                entry.update({
                    "scraped_at":        data.get("scraped_at", ""),
                    "post_type":         data.get("post_type", "post"),
                    "comments_count":    data.get("comments_count", 0),
                    "total_likes":       data.get("total_likes", 0),
                    "total_shares":      data.get("total_shares", 0),
                    "total_views":       data.get("total_views", data.get("views_count", 0)),
                    "url":               data.get("url", ""),
                    "caption":           (data.get("caption") or "")[:100],
                })
            except Exception:
                pass
            recent_posts.append(entry)
    except Exception:
        pass

    recent_profiles = []
    try:
        files = sorted(
            [f for f in os.listdir(OUTPUT_PROFILE_DIR)
             if f.endswith(".json") and f != "growth_tracking.json"],
            key=lambda f: os.path.getmtime(os.path.join(OUTPUT_PROFILE_DIR, f)),
            reverse=True,
        )[:5]
        for fname in files:
            fpath = os.path.join(OUTPUT_PROFILE_DIR, fname)
            entry = {"filename": fname}
            try:
                with open(fpath, "r", encoding="utf-8") as f:
                    data = json.load(f)
                pdata = data.get("data") or {}
                entry.update({
                    "username":    pdata.get("username", ""),
                    "name":        pdata.get("name", ""),
                    "followers":   pdata.get("followers", 0),
                    "likes":       pdata.get("likes", 0),
                    "is_page":     pdata.get("is_page", False),
                    "is_verified": pdata.get("is_verified", pdata.get("verified", False)),
                    "scraped_at":  pdata.get("scraped_at", ""),
                })
            except Exception:
                pass
            recent_profiles.append(entry)
    except Exception:
        pass

    top_profiles = []
    for uname, udata in tracking.items():
        history = udata.get("history", [])
        if history:
            latest = history[-1]
            top_profiles.append({
                "username":  uname,
                "followers": latest.get("followers", 0),
                "likes":     latest.get("likes", 0),
            })
    top_profiles.sort(key=lambda x: x["followers"], reverse=True)
    top_profiles = top_profiles[:5]

    return jsonify(success_response({
        "total_post_files":    total_post_files,
        "total_profile_files": total_profile_files,
        "tracked_profiles":    len(tracking),
        "session_valid":       session_valid,
        "is_logged_in":        is_logged_in,
        "user_id":             login_state.get("user_id"),
        "browser_running":     login_state.get("is_running", False),
        "recent_posts":        recent_posts,
        "recent_profiles":     recent_profiles,
        "top_profiles":        top_profiles,
        "timestamp":           datetime.now().isoformat(),
    }, "Dashboard data retrieved"))


# ═══════════════════════════════════════════════════════════════════════════
# ENDPOINTS — KEYWORD / HASHTAG / TRENDING MONITORING
# ═══════════════════════════════════════════════════════════════════════════

_KEYWORD_MONITOR_SCRIPT = """\
import sys, os, json
sys.path.insert(0, os.environ["FB_SCRAPER_PATH"])
keyword     = os.environ["FB_KEYWORD"]
max_results = int(os.environ.get("FB_MAX_RESULTS", "1000"))
types       = os.environ.get("FB_TYPES", "posts").split(",")
sort_by     = os.environ.get("FB_SORT_BY", "engagement")
min_likes   = os.environ.get("FB_MIN_LIKES", "")
min_comments= os.environ.get("FB_MIN_COMMENTS", "")
min_views   = os.environ.get("FB_MIN_VIEWS", "")
max_comments_per_post = int(os.environ.get("FB_MAX_COMMENTS_PER_POST", "0"))
top_comments_count = int(os.environ.get("FB_TOP_COMMENTS_COUNT", "10"))

from fb_keyword_monitor import FacebookKeywordMonitor
with FacebookKeywordMonitor() as monitor:
    result = monitor.scrape_keyword(
        keyword, max_results, types, sort_by=sort_by,
        min_likes=int(min_likes) if min_likes else None,
        min_comments=int(min_comments) if min_comments else None,
        min_views=int(min_views) if min_views else None,
        max_comments_per_post=max_comments_per_post,
        top_comments_count=top_comments_count,
    )
print(json.dumps(result, ensure_ascii=False, default=str))
"""

_HASHTAG_SCRAPER_SCRIPT = """\
import sys, os, json
sys.path.insert(0, os.environ["FB_SCRAPER_PATH"])
hashtag     = os.environ["FB_HASHTAG"]
max_results = int(os.environ.get("FB_MAX_RESULTS", "1000"))
sort_by     = os.environ.get("FB_SORT_BY", "engagement")
min_likes   = os.environ.get("FB_MIN_LIKES", "")
min_comments= os.environ.get("FB_MIN_COMMENTS", "")
min_views   = os.environ.get("FB_MIN_VIEWS", "")
max_comments_per_post = int(os.environ.get("FB_MAX_COMMENTS_PER_POST", "0"))
top_comments_count = int(os.environ.get("FB_TOP_COMMENTS_COUNT", "10"))

from fb_keyword_monitor import FacebookKeywordMonitor
with FacebookKeywordMonitor() as monitor:
    result = monitor.scrape_hashtag(
        hashtag, max_results, sort_by=sort_by,
        min_likes=int(min_likes) if min_likes else None,
        min_comments=int(min_comments) if min_comments else None,
        min_views=int(min_views) if min_views else None,
        max_comments_per_post=max_comments_per_post,
        top_comments_count=top_comments_count,
    )
print(json.dumps(result, ensure_ascii=False, default=str))
"""

# ✅ UPDATED: _TRENDING_SCRAPER_SCRIPT with keyword + types support
_TRENDING_SCRAPER_SCRIPT = """\
import sys, os, json
sys.path.insert(0, os.environ["FB_SCRAPER_PATH"])
max_results = int(os.environ.get("FB_MAX_RESULTS", "1000"))
sort_by     = os.environ.get("FB_SORT_BY", "engagement")
keyword     = os.environ.get("FB_TRENDING_KEYWORD", "")
types_str   = os.environ.get("FB_TRENDING_TYPES", "posts,videos,groups,pages")
types       = [t.strip() for t in types_str.split(",") if t.strip()]
min_likes   = os.environ.get("FB_MIN_LIKES", "")
min_comments= os.environ.get("FB_MIN_COMMENTS", "")
min_views   = os.environ.get("FB_MIN_VIEWS", "")
max_comments_per_post = int(os.environ.get("FB_MAX_COMMENTS_PER_POST", "0"))
top_comments_count = int(os.environ.get("FB_TOP_COMMENTS_COUNT", "10"))

from fb_keyword_monitor import FacebookKeywordMonitor
with FacebookKeywordMonitor() as monitor:
    result = monitor.scrape_trending(
        max_results, sort_by, keyword, types,
        min_likes=int(min_likes) if min_likes else None,
        min_comments=int(min_comments) if min_comments else None,
        min_views=int(min_views) if min_views else None,
        max_comments_per_post=max_comments_per_post,
        top_comments_count=top_comments_count,
    )
print(json.dumps(result, ensure_ascii=False, default=str))
"""


def run_keyword_monitor_subprocess(
    keyword: str,
    max_results: int,
    types: list,
    sort_by: str = "engagement",
    min_likes: Optional[int] = None,
    min_comments: Optional[int] = None,
    min_views: Optional[int] = None,
    max_comments_per_post: int = 0,
    top_comments_count: int = 10,
) -> dict:
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    env["FB_SCRAPER_PATH"] = _HERE
    env["FB_KEYWORD"] = keyword
    env["FB_MAX_RESULTS"] = str(max_results)
    env["FB_TYPES"] = ",".join(types)
    env["FB_SORT_BY"] = sort_by
    env["FB_MIN_LIKES"] = "" if min_likes is None else str(min_likes)
    env["FB_MIN_COMMENTS"] = "" if min_comments is None else str(min_comments)
    env["FB_MIN_VIEWS"] = "" if min_views is None else str(min_views)
    env["FB_MAX_COMMENTS_PER_POST"] = str(max_comments_per_post)
    env["FB_TOP_COMMENTS_COUNT"] = str(top_comments_count)
    return _run_script_subprocess(_KEYWORD_MONITOR_SCRIPT, env=env, timeout=3600)


def run_hashtag_scraper_subprocess(
    hashtag: str,
    max_results: int,
    sort_by: str = "engagement",
    min_likes: Optional[int] = None,
    min_comments: Optional[int] = None,
    min_views: Optional[int] = None,
    max_comments_per_post: int = 0,
    top_comments_count: int = 10,
) -> dict:
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    env["FB_SCRAPER_PATH"] = _HERE
    env["FB_HASHTAG"] = hashtag
    env["FB_MAX_RESULTS"] = str(max_results)
    env["FB_SORT_BY"] = sort_by
    env["FB_MIN_LIKES"] = "" if min_likes is None else str(min_likes)
    env["FB_MIN_COMMENTS"] = "" if min_comments is None else str(min_comments)
    env["FB_MIN_VIEWS"] = "" if min_views is None else str(min_views)
    env["FB_MAX_COMMENTS_PER_POST"] = str(max_comments_per_post)
    env["FB_TOP_COMMENTS_COUNT"] = str(top_comments_count)
    return _run_script_subprocess(_HASHTAG_SCRAPER_SCRIPT, env=env, timeout=3600)


# ✅ UPDATED: run_trending_scraper_subprocess with keyword + types
def run_trending_scraper_subprocess(
    max_results: int,
    sort_by: str,
    keyword: str = "",
    types: Optional[List[str]] = None,
    min_likes: Optional[int] = None,
    min_comments: Optional[int] = None,
    min_views: Optional[int] = None,
    max_comments_per_post: int = 0,
    top_comments_count: int = 10,
) -> dict:
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    env["FB_SCRAPER_PATH"] = _HERE
    env["FB_MAX_RESULTS"] = str(max_results)
    env["FB_SORT_BY"] = sort_by
    env["FB_TRENDING_KEYWORD"] = keyword
    env["FB_TRENDING_TYPES"] = ",".join(types or ["posts", "videos", "groups", "pages"])
    env["FB_MIN_LIKES"] = "" if min_likes is None else str(min_likes)
    env["FB_MIN_COMMENTS"] = "" if min_comments is None else str(min_comments)
    env["FB_MIN_VIEWS"] = "" if min_views is None else str(min_views)
    env["FB_MAX_COMMENTS_PER_POST"] = str(max_comments_per_post)
    env["FB_TOP_COMMENTS_COUNT"] = str(top_comments_count)
    return _run_script_subprocess(_TRENDING_SCRAPER_SCRIPT, env=env, timeout=3600)


@app.route("/api/v1/monitor/keyword", methods=["POST"])
@require_json_fields("keyword")
def monitor_keyword():
    data = request.get_json()
    keyword = data.get("keyword", "").strip()
    max_results = int(data.get("max_results", 1000))
    types = data.get("types", ["posts"])
    sort_by = data.get("sort_by", "engagement")
    min_likes = data.get("min_likes")
    min_comments = data.get("min_comments")
    min_views = data.get("min_views")
    max_comments_per_post = int(data.get("max_comments_per_post", 0) or 0)
    top_comments_count = int(data.get("top_comments_count", 10) or 10)
    if not isinstance(types, list):
        types = ["posts"]

    def work():
        print(Fore.CYAN + f"\n🔍 [Job] Monitoring keyword: {keyword}")
        print(Fore.CYAN + f"   Max results: {max_results} | types: {types} | sort: {sort_by}")
        print(Fore.YELLOW + "   ⏳ Estimasi bisa sampai beberapa menit...")
        t_start = time.time()
        result = run_keyword_monitor_subprocess(
            keyword, max_results, types, sort_by,
            int(min_likes) if min_likes not in (None, "") else None,
            int(min_comments) if min_comments not in (None, "") else None,
            int(min_views) if min_views not in (None, "") else None,
            max_comments_per_post,
            top_comments_count,
        )
        t_elapsed = time.time() - t_start

        result["_meta"] = {
            "elapsed_seconds": round(t_elapsed, 2),
            "keyword": keyword,
            "max_results": max_results,
            "types": types,
            "sort_by": sort_by,
            "min_likes": min_likes,
            "min_comments": min_comments,
            "min_views": min_views,
            "max_comments_per_post": max_comments_per_post,
        }

        filename = f"api_keyword_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
        save_json_output(result, filename, OUTPUT_POST_DIR)
        result["_meta"]["saved_file"] = filename
        return result

    return _start_job("keyword", keyword, work)


@app.route("/api/v1/monitor/hashtag", methods=["POST"])
@require_json_fields("hashtag")
def monitor_hashtag():
    data = request.get_json()
    hashtag = data.get("hashtag", "").strip().lstrip('#')
    max_results = int(data.get("max_results", 1000))
    sort_by = data.get("sort_by", "engagement")
    min_likes = data.get("min_likes")
    min_comments = data.get("min_comments")
    min_views = data.get("min_views")
    max_comments_per_post = int(data.get("max_comments_per_post", 0) or 0)
    top_comments_count = int(data.get("top_comments_count", 10) or 10)

    def work():
        print(Fore.CYAN + f"\n🏷️  [Job] Scraping hashtag: #{hashtag}")
        print(Fore.CYAN + f"   Max results: {max_results} | sort: {sort_by}")
        print(Fore.YELLOW + "   ⏳ Estimasi bisa sampai beberapa menit...")
        t_start = time.time()
        result = run_hashtag_scraper_subprocess(
            hashtag, max_results, sort_by,
            int(min_likes) if min_likes not in (None, "") else None,
            int(min_comments) if min_comments not in (None, "") else None,
            int(min_views) if min_views not in (None, "") else None,
            max_comments_per_post,
            top_comments_count,
        )
        t_elapsed = time.time() - t_start

        result["_meta"] = {
            "elapsed_seconds": round(t_elapsed, 2),
            "hashtag": hashtag,
            "max_results": max_results,
            "sort_by": sort_by,
            "min_likes": min_likes,
            "min_comments": min_comments,
            "min_views": min_views,
            "max_comments_per_post": max_comments_per_post,
        }

        filename = f"api_hashtag_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
        save_json_output(result, filename, OUTPUT_POST_DIR)
        result["_meta"]["saved_file"] = filename
        return result

    return _start_job("hashtag", f"#{hashtag}", work)


# ✅ UPDATED: endpoint monitor_trending with keyword + types support
@app.route("/api/v1/monitor/trending", methods=["POST"])
def monitor_trending():
    data = request.get_json() or {}
    max_results = int(data.get("max_results", 1000))
    sort_by = data.get("sort_by", "engagement")
    keyword = data.get("keyword", "").strip()  # ✅ BARU: keyword parameter
    types = data.get("types", ["posts", "videos", "groups", "pages"])  # ✅ BARU: types parameter
    min_likes = data.get("min_likes")
    min_comments = data.get("min_comments")
    min_views = data.get("min_views")
    max_comments_per_post = int(data.get("max_comments_per_post", 0) or 0)
    top_comments_count = int(data.get("top_comments_count", 10) or 10)
    
    if not isinstance(types, list):
        types = ["posts", "videos", "groups", "pages"]

    def work():
        print(Fore.CYAN + f"\n🔥 [Job] Scraping trending posts")
        print(Fore.CYAN + f"   Keyword: {keyword or '(semua trending)'}")
        print(Fore.CYAN + f"   Types: {types} | Sort: {sort_by}")
        print(Fore.YELLOW + "   ⏳ Estimasi bisa sampai beberapa menit...")
        t_start = time.time()
        result = run_trending_scraper_subprocess(
            max_results, sort_by, keyword, types,
            int(min_likes) if min_likes not in (None, "") else None,
            int(min_comments) if min_comments not in (None, "") else None,
            int(min_views) if min_views not in (None, "") else None,
            max_comments_per_post,
            top_comments_count,
        )
        t_elapsed = time.time() - t_start

        result["_meta"] = {
            "elapsed_seconds": round(t_elapsed, 2),
            "max_results": max_results,
            "sort_by": sort_by,
            "keyword": keyword,
            "types": types,
            "min_likes": min_likes,
            "min_comments": min_comments,
            "min_views": min_views,
            "max_comments_per_post": max_comments_per_post,
        }

        filename = f"api_trending_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
        save_json_output(result, filename, OUTPUT_POST_DIR)
        result["_meta"]["saved_file"] = filename
        return result

    return _start_job("trending", keyword or "trending", work)


# ═══════════════════════════════════════════════════════════════════════════
# PUBLIC MULTI-CLIENT ENGINE (DEV QUEUE)
# ═══════════════════════════════════════════════════════════════════════════

PUBLIC_ENGINE_STATE_FILE = os.path.join(_HERE, "data_public_engine", "public_engine_state.json")
PUBLIC_API_ENABLED = os.getenv("FB_PUBLIC_API_ENABLED", "true").strip().lower() not in ("0", "false", "no", "off")
PUBLIC_API_KEY_PEPPER = os.getenv("FB_API_KEY_PEPPER", "dev-facebook-public-engine-pepper")
PUBLIC_API_VERSION = "v1"
PUBLIC_JOB_DISPATCH_MODE = os.getenv("FACEBOOK_PUBLIC_JOB_DISPATCH_MODE", os.getenv("FB_PUBLIC_JOB_DISPATCH_MODE", "local")).strip().lower()
PUBLIC_WEBHOOK_DISPATCH_MODE = os.getenv("FACEBOOK_WEBHOOK_DISPATCH_MODE", os.getenv("FB_WEBHOOK_DISPATCH_MODE", "local")).strip().lower()
PUBLIC_BULLMQ_PRODUCER_URL = os.getenv("FACEBOOK_BULLMQ_PRODUCER_URL", "http://127.0.0.1:8400").rstrip("/")
PUBLIC_DEFAULT_QUEUE = os.getenv("FB_DEFAULT_QUEUE", os.getenv("FACEBOOK_PUBLIC_QUEUE", "fb_public"))
PUBLIC_HEAVY_QUEUE = os.getenv("FB_HEAVY_QUEUE", os.getenv("FACEBOOK_HEAVY_QUEUE", "fb_heavy"))
PUBLIC_WEBHOOK_QUEUE = os.getenv("FB_WEBHOOK_QUEUE", os.getenv("FACEBOOK_WEBHOOK_QUEUE", "fb_webhooks"))
PUBLIC_MAINTENANCE_QUEUE = os.getenv("FB_MAINTENANCE_QUEUE", os.getenv("FACEBOOK_MAINTENANCE_QUEUE", "fb_maintenance"))
PUBLIC_DATABASE_URL = os.getenv("DATABASE_URL", "")
PUBLIC_REDIS_URL = os.getenv("REDIS_URL", "")
_public_db = PublicEngineDB(PUBLIC_DATABASE_URL)


def _is_bullmq_mode(value: str) -> bool:
    return (value or "").strip().lower() == "bullmq"


def _is_inline_mode(value: str) -> bool:
    return (value or "").strip().lower() in ("inline", "local", "thread", "threading")


def _db_try(fn, fallback=None):
    if not _public_db.configured:
        return fallback
    try:
        return fn()
    except Exception as exc:
        print(Fore.YELLOW + f"[public-engine-db] fallback to JSON: {exc}")
        return fallback

PUBLIC_ACTOR_CONFIGS = {
    "post_detail": {
        "queue_name": PUBLIC_DEFAULT_QUEUE,
        "required": ["url"],
        "default_fields": ["post_id", "url", "caption", "stats.like_count", "stats.comment_count", "stats.share_count", "stats.view_count", "comments", "scraped_at"],
    },
    "post_comments": {
        "queue_name": PUBLIC_DEFAULT_QUEUE,
        "required": ["url"],
        "default_fields": ["post_id", "url", "comments", "stats.comment_count", "scraped_at"],
    },
    "post_reactors": {
        "queue_name": PUBLIC_DEFAULT_QUEUE,
        "required": ["url"],
        "default_fields": ["post_id", "url", "reactions", "scraped_at"],
    },
    "profile_detail": {
        "queue_name": PUBLIC_DEFAULT_QUEUE,
        "required": [],
        "default_fields": [
            "username", "name", "url", "profile_url", "bio", "intro",
            "category", "is_page", "followers_count", "following_count",
            "likes_count", "posts_count", "verified", "is_verified",
            "email", "phone", "website", "scraped_at",
        ],
    },
    "keyword_search": {
        "queue_name": PUBLIC_DEFAULT_QUEUE,
        "required": ["keyword"],
        "default_fields": ["items", "summary", "scraped_at"],
    },
    "hashtag_search": {
        "queue_name": PUBLIC_DEFAULT_QUEUE,
        "required": ["hashtag"],
        "default_fields": ["items", "summary", "scraped_at"],
    },
    "trending_search": {
        "queue_name": PUBLIC_DEFAULT_QUEUE,
        "required": [],
        "default_fields": ["items", "summary", "scraped_at"],
    },
    "deep_keyword_search": {
        "queue_name": PUBLIC_HEAVY_QUEUE,
        "required": ["keyword"],
        "default_fields": ["items", "summary", "scraped_at"],
    },
    "deep_hashtag_search": {
        "queue_name": PUBLIC_HEAVY_QUEUE,
        "required": ["hashtag"],
        "default_fields": ["items", "summary", "scraped_at"],
    },
    "batch_posts": {
        "queue_name": PUBLIC_HEAVY_QUEUE,
        "required": ["urls"],
        "default_fields": ["items", "summary", "scraped_at"],
    },
    "batch_profiles": {
        "queue_name": PUBLIC_HEAVY_QUEUE,
        "required": ["profile_urls"],
        "default_fields": ["items", "summary", "scraped_at"],
    },
}

_public_engine_lock = threading.RLock()
_public_engine_queue: "queue.Queue[str]" = queue.Queue()
_public_engine_worker_started = False


def _public_now() -> str:
    return datetime.now().isoformat()


def _public_default_state() -> dict:
    return {
        "clients": {
            "fb_cli_postman_dev": {
                "client_uid": "fb_cli_postman_dev",
                "name": "Postman Facebook Dev Client",
                "status": "active",
                "scopes": ["actors:run", "jobs:read", "results:read", "webhooks:receive"],
                "allowed_actors": list(PUBLIC_ACTOR_CONFIGS.keys()),
                "rate_limit_per_minute": 30,
                "max_jobs_per_hour": 0,
                "max_concurrent_jobs": 1,
                "created_at": _public_now(),
                "updated_at": None,
                "last_used_at": None,
                "metadata": {"source": "seed", "environment": "development"},
            }
        },
        "api_keys": {},
        "jobs": {},
        "results": {},
        "webhooks": {},
        "webhook_deliveries": {},
        "api_logs": [],
    }


def _public_load_state() -> dict:
    os.makedirs(os.path.dirname(PUBLIC_ENGINE_STATE_FILE), exist_ok=True)
    if not os.path.exists(PUBLIC_ENGINE_STATE_FILE):
        state = _public_default_state()
        _public_save_state(state)
        return state
    try:
        with open(PUBLIC_ENGINE_STATE_FILE, "r", encoding="utf-8") as f:
            state = json.load(f)
    except Exception:
        state = _public_default_state()
    state.setdefault("clients", {})
    state.setdefault("api_keys", {})
    state.setdefault("jobs", {})
    state.setdefault("results", {})
    state.setdefault("webhooks", {})
    state.setdefault("webhook_deliveries", {})
    state.setdefault("api_logs", [])
    if "fb_cli_postman_dev" not in state["clients"]:
        state["clients"].update(_public_default_state()["clients"])
    return state


def _public_save_state(state: dict):
    os.makedirs(os.path.dirname(PUBLIC_ENGINE_STATE_FILE), exist_ok=True)
    with open(PUBLIC_ENGINE_STATE_FILE, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False, indent=2, default=str, cls=SafeJSONEncoder)


_public_engine_state = _public_load_state()


def _public_response(data: dict, message: str = "OK", status: int = 200, error=None) -> Response:
    return _safe_json_response({
        "success": status < 400,
        "message": message,
        "data": data,
        "error": error,
        "meta": {
            "request_id": "fb_req_" + uuid.uuid4().hex[:16],
            "api_version": PUBLIC_API_VERSION,
        },
    }, status)


def _public_key_hash(api_key: str) -> str:
    return hashlib.sha256((PUBLIC_API_KEY_PEPPER + api_key).encode("utf-8")).hexdigest()


def _public_http_json(method: str, url: str, payload: Optional[dict] = None, headers: Optional[dict] = None, timeout: int = 10) -> tuple[int, dict | str]:
    body = None
    req_headers = {"Content-Type": "application/json", **(headers or {})}
    if payload is not None:
        body = json.dumps(payload, ensure_ascii=False, default=str, cls=SafeJSONEncoder).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=req_headers, method=method.upper())
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            try:
                return resp.status, json.loads(raw) if raw else {}
            except Exception:
                return resp.status, raw
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            return exc.code, json.loads(raw) if raw else {}
        except Exception:
            return exc.code, raw
    except Exception as exc:
        return 0, {"error": str(exc)}


def _public_enqueue_job(job_uid: str, job: dict) -> tuple[bool, str]:
    if _is_bullmq_mode(PUBLIC_JOB_DISPATCH_MODE):
        queue_name = job.get("queue_name") or PUBLIC_DEFAULT_QUEUE
        status, body = _public_http_json(
            "POST",
            f"{PUBLIC_BULLMQ_PRODUCER_URL}/queues/{queue_name}/jobs",
            {
                "job_uid": job_uid,
                "actor": job.get("actor"),
                "queue_name": queue_name,
                "params": job.get("params", {}),
                "requested_fields": job.get("requested_fields", []),
                "webhook_endpoint_id": job.get("webhook_endpoint_id"),
            },
            headers={FB_INTERNAL_HEADER: FB_INTERNAL_KEY},
            timeout=8,
        )
        if 200 <= status < 300:
            return True, "enqueued via BullMQ producer"
        return False, f"BullMQ producer enqueue failed ({status}): {body}"

    _public_engine_queue.put(job_uid)
    return True, "enqueued via local thread queue"


def _public_enqueue_webhook_delivery(delivery_uid: str) -> tuple[bool, str]:
    if not delivery_uid:
        return True, "no delivery to enqueue"
    if _is_bullmq_mode(PUBLIC_WEBHOOK_DISPATCH_MODE):
        status, body = _public_http_json(
            "POST",
            f"{PUBLIC_BULLMQ_PRODUCER_URL}/queues/{PUBLIC_WEBHOOK_QUEUE}/jobs",
            {"delivery_uid": delivery_uid, "queue_name": PUBLIC_WEBHOOK_QUEUE},
            headers={FB_INTERNAL_HEADER: FB_INTERNAL_KEY},
            timeout=8,
        )
        if 200 <= status < 300:
            return True, "webhook enqueued via BullMQ producer"
        return False, f"BullMQ webhook enqueue failed ({status}): {body}"
    if _is_inline_mode(PUBLIC_WEBHOOK_DISPATCH_MODE):
        return _public_dispatch_webhook_delivery(delivery_uid)
    return True, "webhook delivery left pending"


def _public_delivery_signature(secret: str, body: bytes) -> str:
    digest = hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
    return f"sha256={digest}"


def _public_create_webhook_delivery_for_job(state: dict, job: dict, event: str) -> Optional[str]:
    endpoint_uid = job.get("webhook_endpoint_id")
    if not endpoint_uid:
        return None
    if job.get("id") and job.get("client_id"):
        endpoint = _db_try(lambda: _public_db.get_webhook_endpoint(endpoint_uid), None)
        if not endpoint or endpoint.get("status") != "verified":
            return None
        payload = {
            "event": event,
            "job_id": job.get("job_uid") or job.get("job_id"),
            "job_uid": job.get("job_uid") or job.get("job_id"),
            "client_uid": job.get("client_uid"),
            "actor": job.get("actor"),
            "status": job.get("status"),
            "created_at": _public_now(),
        }
        body = json.dumps(payload, ensure_ascii=False, default=str, cls=SafeJSONEncoder).encode("utf-8")
        signature = _public_delivery_signature(endpoint.get("secret") or "", body) if endpoint.get("secret") else None
        return _db_try(lambda: _public_db.create_delivery_for_job(job, event, payload, signature), None)

    endpoint = state.get("webhooks", {}).get(endpoint_uid)
    if not endpoint or endpoint.get("status") != "verified":
        return None

    delivery_uid = "fb_wd_" + uuid.uuid4().hex[:16]
    payload = {
        "event": event,
        "job_id": job.get("job_uid") or job.get("job_id"),
        "job_uid": job.get("job_uid") or job.get("job_id"),
        "client_uid": job.get("client_uid"),
        "actor": job.get("actor"),
        "status": job.get("status"),
        "created_at": _public_now(),
    }
    secret = endpoint.get("secret") or endpoint.get("webhook_secret") or ""
    body = json.dumps(payload, ensure_ascii=False, default=str, cls=SafeJSONEncoder).encode("utf-8")
    state.setdefault("webhook_deliveries", {})[delivery_uid] = {
        "delivery_uid": delivery_uid,
        "client_uid": job.get("client_uid"),
        "job_uid": job.get("job_uid") or job.get("job_id"),
        "webhook_endpoint_id": endpoint_uid,
        "event": event,
        "callback_url": endpoint.get("callback_url", endpoint.get("url")),
        "payload": payload,
        "signature": _public_delivery_signature(secret, body) if secret else None,
        "status": "pending",
        "attempt_count": 0,
        "max_attempts": 5,
        "response_status": None,
        "response_body": None,
        "error_message": None,
        "created_at": _public_now(),
        "last_attempt_at": None,
        "delivered_at": None,
    }
    return delivery_uid


def _public_dispatch_webhook_delivery(delivery_uid: str) -> tuple[bool, str]:
    db_delivery = _db_try(lambda: _public_db.mark_delivery_delivering(delivery_uid), None)
    if db_delivery:
        payload = db_delivery.get("payload") or {}
        headers = {
            "X-Facebook-Delivery-Id": delivery_uid,
            "X-Facebook-Event": db_delivery.get("event", ""),
        }
        if db_delivery.get("signature"):
            headers["X-Facebook-Signature"] = db_delivery["signature"]

        status, body = _public_http_json(
            "POST",
            db_delivery["callback_url"],
            payload,
            headers=headers,
            timeout=int(os.getenv("FACEBOOK_WEBHOOK_TIMEOUT_SECONDS", "30")),
        )
        response_body = body if isinstance(body, str) else json.dumps(body, default=str, cls=SafeJSONEncoder)
        _db_try(lambda: _public_db.finish_delivery(
            delivery_uid,
            200 <= status < 300,
            status,
            response_body,
            str(body)[:1000],
        ), None)
        return 200 <= status < 300, f"callback status={status}"

    with _public_engine_lock:
        delivery = _public_engine_state.get("webhook_deliveries", {}).get(delivery_uid)
        if not delivery:
            return False, "delivery not found"
        delivery["status"] = "delivering"
        delivery["attempt_count"] = int(delivery.get("attempt_count") or 0) + 1
        delivery["last_attempt_at"] = _public_now()
        payload = delivery.get("payload") or {}
        headers = {
            "X-Facebook-Delivery-Id": delivery_uid,
            "X-Facebook-Event": delivery.get("event", ""),
        }
        if delivery.get("signature"):
            headers["X-Facebook-Signature"] = delivery["signature"]
        _public_save_state(_public_engine_state)

    status, body = _public_http_json("POST", delivery["callback_url"], payload, headers=headers, timeout=15)

    with _public_engine_lock:
        delivery = _public_engine_state.get("webhook_deliveries", {}).get(delivery_uid)
        if not delivery:
            return False, "delivery disappeared"
        delivery["response_status"] = status or None
        delivery["response_body"] = body if isinstance(body, str) else json.dumps(body, default=str, cls=SafeJSONEncoder)
        if 200 <= status < 300:
            delivery["status"] = "delivered"
            delivery["delivered_at"] = _public_now()
            delivery["error_message"] = None
        else:
            delivery["status"] = "failed" if delivery["attempt_count"] >= int(delivery.get("max_attempts") or 5) else "retrying"
            delivery["error_message"] = str(body)[:1000]
        _public_save_state(_public_engine_state)
    return 200 <= status < 300, f"callback status={status}"


def _public_actor_catalog(allowed_actors: Optional[set[str]] = None) -> list[dict]:
    db_actors = _db_try(lambda: _public_db.list_actors(allowed_actors), None)
    if db_actors:
        return db_actors

    actors = []
    for actor, config in PUBLIC_ACTOR_CONFIGS.items():
        if allowed_actors is not None and actor not in allowed_actors:
            continue
        limits = config.get("limits", {})
        required = config.get("required", [])
        actors.append({
            "actor": actor,
            "actor_id": actor,
            "id": actor,
            "name": actor,
            "display_name": actor.replace("_", " ").title(),
            "category": "heavy" if config.get("queue_name") == PUBLIC_HEAVY_QUEUE else "public",
            "queue_name": config.get("queue_name"),
            "required": required,
            "required_params": required,
            "optional": config.get("optional", []),
            "optional_params": config.get("optional", []),
            "default_fields": config.get("default_fields", []),
            "min_gap_seconds": limits.get("min_gap_seconds", 0),
            "max_concurrent": limits.get("max_concurrent", 1),
            "cache_ttl_seconds": config.get("cache_ttl_seconds", 0),
            **config,
        })
    return actors


def _public_check_postgres() -> dict:
    if not PUBLIC_DATABASE_URL:
        return {"configured": False, "ok": False, "message": "DATABASE_URL is empty"}
    ok_db, message = _public_db.ping()
    if ok_db:
        return {"configured": True, "ok": True, "message": "PostgreSQL reachable"}
    return {"configured": True, "ok": False, "message": message}


def _public_check_redis() -> dict:
    if not PUBLIC_REDIS_URL:
        return {"configured": False, "ok": False, "message": "REDIS_URL is empty"}
    try:
        import redis

        client = redis.Redis.from_url(PUBLIC_REDIS_URL, socket_connect_timeout=3, socket_timeout=3)
        client.ping()
        return {"configured": True, "ok": True, "message": "Redis reachable"}
    except Exception as exc:
        return {"configured": True, "ok": False, "message": str(exc)[:500]}


def _public_get_bearer() -> Optional[str]:
    auth = request.headers.get("Authorization", "")
    if not auth.lower().startswith("bearer "):
        return None
    return auth.split(" ", 1)[1].strip()


def _public_auth(required_scope: str):
    if not PUBLIC_API_ENABLED:
        return None, None, _public_response({}, "Facebook public API is disabled", 503, {"code": "public_api_disabled"})
    api_key = _public_get_bearer()
    if not api_key:
        return None, None, _public_response({}, "Missing Bearer API key", 401, {"code": "missing_api_key"})
    api_hash = _public_key_hash(api_key)

    db_auth = _db_try(lambda: _public_db.auth_api_key(api_hash, required_scope), None)
    if db_auth:
        client, key, error_code = db_auth
        if client and key:
            return client, key, None
        if error_code == "client_inactive":
            return None, None, _public_response({}, "Client is not active", 403, {"code": "client_inactive"})
        if error_code == "scope_denied":
            return None, None, _public_response({}, "API key scope denied", 403, {"code": "scope_denied"})

    with _public_engine_lock:
        state = _public_engine_state
        key = state["api_keys"].get(api_hash)
        if not key or key.get("status") != "active":
            return None, None, _public_response({}, "Invalid or inactive API key", 401, {"code": "invalid_api_key"})
        client = state["clients"].get(key.get("client_uid"))
        if not client or client.get("status") != "active":
            return None, None, _public_response({}, "Client is not active", 403, {"code": "client_inactive"})
        scopes = key.get("scopes_override") or client.get("scopes", [])
        normalized_scopes = {str(scope).strip().lower() for scope in scopes}
        if required_scope.lower() not in normalized_scopes:
            return None, None, _public_response({}, "API key scope denied", 403, {"code": "scope_denied"})
        now = _public_now()
        key["last_used_at"] = now
        client["last_used_at"] = now
        _public_save_state(state)
        return client, key, None


def _public_validate_actor(client: dict, actor: str, params: dict):
    config = PUBLIC_ACTOR_CONFIGS.get(actor)
    if not config:
        return f"Unknown Facebook actor: {actor}"
    if actor not in client.get("allowed_actors", []):
        return f"Actor not allowed for client: {actor}"
    if actor in ("post_detail", "post_comments", "post_reactors") and (params.get("post_url") or params.get("url")):
        return None
    for field in config.get("required", []):
        if field not in params or params.get(field) in (None, "", []):
            return f"Missing required params.{field}"
    if actor == "profile_detail" and not (params.get("username") or params.get("profile_url")):
        return "Missing required params.username or params.profile_url"
    return None


def _public_window_count(jobs: dict, client_uid: str, since_seconds: int) -> int:
    cutoff = datetime.now() - timedelta(seconds=since_seconds)
    total = 0
    for job in jobs.values():
        if job.get("client_uid") != client_uid:
            continue
        try:
            created_at = datetime.fromisoformat(job.get("created_at", ""))
        except Exception:
            continue
        if created_at >= cutoff:
            total += 1
    return total


def _public_running_count(jobs: dict, client_uid: str) -> int:
    return sum(
        1 for job in jobs.values()
        if job.get("client_uid") == client_uid and job.get("status") in ("queued", "running")
    )


def _public_limit_value(value, default: int) -> int:
    if value in (None, ""):
        return default
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return default


def _public_field_get(data, path: str):
    cur = data
    for part in path.split("."):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return None
    return cur


def _public_field_set(out: dict, path: str, value):
    cur = out
    parts = path.split(".")
    for part in parts[:-1]:
        cur = cur.setdefault(part, {})
    cur[parts[-1]] = value


def _public_first_present(data: dict, *keys, default=None):
    for key in keys:
        value = _public_field_get(data, key)
        if value not in (None, ""):
            return value
    return default


def _public_int_value(value, default: int = 0) -> int:
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, (int, float)):
        return int(value)
    if value in (None, ""):
        return default
    text = str(value).strip().lower()
    match = re.search(r"([\d.,]+)\s*(rb|ribu|k|jt|juta|m|mn|million|b|bn|miliar)?", text)
    if not match:
        return default
    number_text = match.group(1)
    if "," in number_text and "." in number_text:
        number_text = number_text.replace(".", "").replace(",", ".")
    elif "," in number_text:
        number_text = number_text.replace(",", ".")
    try:
        number = float(number_text)
    except ValueError:
        return default
    unit = match.group(2) or ""
    multiplier = {
        "rb": 1_000,
        "ribu": 1_000,
        "k": 1_000,
        "jt": 1_000_000,
        "juta": 1_000_000,
        "m": 1_000_000,
        "mn": 1_000_000,
        "million": 1_000_000,
        "b": 1_000_000_000,
        "bn": 1_000_000_000,
        "miliar": 1_000_000_000,
    }.get(unit, 1)
    return int(round(number * multiplier))


def _public_bool_value(value) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    text = str(value or "").strip().lower()
    return text in {
        "1", "true", "yes", "y", "verified", "is_verified",
        "terverifikasi", "diverifikasi", "✓", "✔",
    }


def _public_any_truthy(data: dict, *keys) -> bool:
    return any(_public_bool_value(_public_field_get(data, key)) for key in keys)


def _public_map_fields(raw_result, fields: list):
    if not fields:
        return raw_result
    if isinstance(raw_result, list):
        return [_public_map_fields(item, fields) for item in raw_result]
    if not isinstance(raw_result, dict):
        return raw_result
    mapped = {}
    for field in fields:
        value = _public_field_get(raw_result, field)
        if value is not None:
            _public_field_set(mapped, field, value)
    return mapped


def _public_normalize_post_result(raw: dict) -> dict:
    like_count = _public_int_value(_public_first_present(raw, "total_likes", "likes_count", "like_count", "reactions_count"))
    comment_count = _public_int_value(_public_first_present(raw, "total_comments", "comments_total", "comment_count", "comments_count"))
    share_count = _public_int_value(_public_first_present(raw, "total_shares", "shares_count", "share_count"))
    view_count = _public_int_value(_public_first_present(raw, "total_views", "views_count", "view_count"))
    comments = raw.get("comments", [])
    reactors = raw.get("reactors", raw.get("reactions", []))
    return {
        "post_id": _public_first_present(raw, "post_id", "id", default=""),
        "url": _public_first_present(raw, "url", "post_url", "permalink_url", "permalink", default=""),
        "caption": _public_first_present(raw, "caption", "post_text", "text", "description", default=""),
        "post_type": _public_first_present(raw, "post_type", "type", "content_type", default=""),
        "stats": {
            "like_count": like_count,
            "comment_count": comment_count,
            "share_count": share_count,
            "view_count": view_count,
            "scraped_comment_count": len(comments) if isinstance(comments, list) else _public_int_value(raw.get("comments_count")),
            "reply_count": _public_int_value(_public_first_present(raw, "replies_count", "reply_count")),
            "reactor_count": len(reactors) if isinstance(reactors, list) else _public_int_value(raw.get("reactors_count")),
        },
        "comments": comments,
        "reactions": raw.get("reactions", reactors),
        "reactors": reactors,
        "raw": raw,
        "scraped_at": raw.get("scraped_at", _public_now()),
    }


def _public_normalize_profile_result(raw: dict, username: str = "", source_url: Optional[str] = None) -> dict:
    data = raw.get("data") or raw
    followers_count = _public_int_value(_public_first_present(data, "followers_count", "followers", "follower_count"))
    following_count = _public_int_value(_public_first_present(data, "following_count", "following"))
    likes_count = _public_int_value(_public_first_present(data, "likes_count", "page_likes_count", "likes"))
    posts_count = _public_int_value(_public_first_present(data, "posts_count", "posts"))
    verified = _public_any_truthy(data, "verified", "is_verified", "verified_badge", "verification_status")
    profile_url = source_url or _public_first_present(data, "url", "profile_url", default="")
    return {
        "username": _public_first_present(data, "username", "handle", default=username),
        "name": _public_first_present(data, "name", "profile_name", default=""),
        "url": profile_url,
        "profile_url": profile_url,
        "bio": _public_first_present(data, "bio", "description", default=""),
        "intro": _public_first_present(data, "intro", "about", default=""),
        "category": _public_first_present(data, "category", "page_category", "profile_category", default=""),
        "is_page": _public_bool_value(_public_first_present(data, "is_page", "page", default=False)),
        "followers_count": followers_count,
        "following_count": following_count,
        "likes_count": likes_count,
        "page_likes_count": likes_count,
        "posts_count": posts_count,
        "verified": verified,
        "is_verified": verified,
        "email": _public_first_present(data, "email", "contact_email", default=""),
        "phone": _public_first_present(data, "phone", "contact_phone", default=""),
        "website": _public_first_present(data, "website", "website_url", "external_url", default=""),
        "profile_picture_url": data.get("profile_picture_url", ""),
        "cover_photo_url": data.get("cover_photo_url", ""),
        "raw": raw,
        "scraped_at": data.get("scraped_at", _public_now()),
    }


def _public_response_result(actor: str, raw_result, mapped_result, fields: list):
    if actor == "profile_detail" and isinstance(raw_result, dict):
        normalized = _public_normalize_profile_result(raw_result)
        return _public_map_fields(normalized, fields) if fields else normalized
    if actor in ("post_detail", "post_comments", "post_reactors") and isinstance(raw_result, dict):
        normalized = _public_normalize_post_result(raw_result)
        return _public_map_fields(normalized, fields) if fields else normalized
    return mapped_result


def _public_actor_result(actor: str, params: dict, fields: list) -> dict:
    if actor in ("post_detail", "post_comments", "post_reactors"):
        max_comments = int(params.get("max_comments", 50 if actor == "post_detail" else 200))
        scrape_reactors = actor == "post_reactors" or bool(params.get("scrape_reactors", False))
        target_url = params.get("url") or params.get("post_url")
        if not target_url:
            raise ValueError("Missing required params.url or params.post_url")
        raw = run_post_scraper_subprocess(
            clean_fb_url(target_url),
            max_comments=max_comments,
            include_replies=bool(params.get("include_replies", True)),
            scrape_reactors=scrape_reactors,
            max_reactors=int(params.get("max_reactors", 100)),
        )
        normalized = _public_normalize_post_result(raw)
        return {
            "raw_result": raw,
            "mapped_result": _public_map_fields(normalized, fields),
            "summary": normalized["stats"],
            "item_count": len(raw.get("comments", [])),
        }

    if actor == "profile_detail":
        raw_input = (params.get("username") or params.get("profile_url") or "").strip()
        source_url = raw_input if raw_input.startswith("http") or "facebook.com" in raw_input else None
        username = extract_username_from_url(raw_input) if source_url else raw_input.lstrip("@")
        username = username or raw_input
        raw = run_profile_scraper_subprocess(username, source_url=source_url)
        normalized = _public_normalize_profile_result(raw, username=username, source_url=source_url)
        return {
            "raw_result": raw,
            "mapped_result": _public_map_fields(normalized, fields),
            "summary": {
                "username": normalized["username"],
                "followers_count": normalized["followers_count"],
                "verified": normalized["verified"],
            },
            "item_count": 1 if raw else 0,
        }

    if actor in ("keyword_search", "deep_keyword_search"):
        raw = run_keyword_monitor_subprocess(
            keyword=params["keyword"],
            max_results=int(params.get("max_results", params.get("max_total", params.get("max_posts", 50)))),
            types=params.get("types", ["posts"]),
            sort_by=params.get("sort_by", "engagement"),
            min_likes=params.get("min_likes"),
            min_comments=params.get("min_comments"),
            min_views=params.get("min_views"),
            max_comments_per_post=int(params.get("max_comments_per_post", 0) or 0),
            top_comments_count=int(params.get("top_comments_count", 10) or 10),
        )
    elif actor in ("hashtag_search", "deep_hashtag_search"):
        raw = run_hashtag_scraper_subprocess(
            hashtag=params["hashtag"].lstrip("#"),
            max_results=int(params.get("max_results", params.get("max_total", params.get("max_posts", 50)))),
            sort_by=params.get("sort_by", "engagement"),
            min_likes=params.get("min_likes"),
            min_comments=params.get("min_comments"),
            min_views=params.get("min_views"),
            max_comments_per_post=int(params.get("max_comments_per_post", 0) or 0),
            top_comments_count=int(params.get("top_comments_count", 10) or 10),
        )
    elif actor == "trending_search":
        raw = run_trending_scraper_subprocess(
            max_results=int(params.get("max_results", params.get("max_total", params.get("max_posts", 50)))),
            sort_by=params.get("sort_by", "engagement"),
            keyword=params.get("keyword", ""),
            types=params.get("types", ["posts", "videos", "groups", "pages"]),
            min_likes=params.get("min_likes"),
            min_comments=params.get("min_comments"),
            min_views=params.get("min_views"),
            max_comments_per_post=int(params.get("max_comments_per_post", 0) or 0),
            top_comments_count=int(params.get("top_comments_count", 10) or 10),
        )
    elif actor == "batch_posts":
        items = []
        for url in params.get("urls", []):
            try:
                raw_item = run_post_scraper_subprocess(
                    clean_fb_url(url),
                    max_comments=int(params.get("max_comments", 50)),
                    include_replies=bool(params.get("include_replies", True)),
                    scrape_reactors=bool(params.get("scrape_reactors", False)),
                    max_reactors=int(params.get("max_reactors", 100)),
                )
                items.append({"url": url, "success": True, "data": raw_item})
            except Exception as exc:
                items.append({"url": url, "success": False, "error": str(exc)})
        raw = {"items": items, "summary": {"total": len(items), "success": sum(1 for x in items if x.get("success"))}, "scraped_at": _public_now()}
    elif actor == "batch_profiles":
        items = []
        for profile in params.get("profile_urls", []):
            try:
                source_url = profile if profile.startswith("http") or "facebook.com" in profile else None
                username = extract_username_from_url(profile) if source_url else profile.strip().lstrip("@")
                raw_item = run_profile_scraper_subprocess(username or profile, source_url=source_url)
                items.append({"profile": profile, "success": True, "data": raw_item})
            except Exception as exc:
                items.append({"profile": profile, "success": False, "error": str(exc)})
        raw = {"items": items, "summary": {"total": len(items), "success": sum(1 for x in items if x.get("success"))}, "scraped_at": _public_now()}
    else:
        raise ValueError(f"Unsupported actor: {actor}")

    item_count = 0
    if isinstance(raw, dict):
        if isinstance(raw.get("results"), list):
            item_count = len(raw["results"])
        elif isinstance(raw.get("items"), list):
            item_count = len(raw["items"])
        elif isinstance(raw.get("data"), list):
            item_count = len(raw["data"])
    return {
        "raw_result": raw,
        "mapped_result": _public_map_fields(raw, fields),
        "summary": raw.get("summary", {}) if isinstance(raw, dict) else {},
        "item_count": item_count,
    }


def _public_execute_db_job(job_uid: str, worker_id: str) -> tuple[str, Optional[str]]:
    db_job = _public_db.claim_queued_job(job_uid, worker_id)
    if not db_job:
        current_job = _public_db.get_job(job_uid)
        if not current_job:
            raise KeyError(f"Job not found: {job_uid}")
        return current_job.get("status", "unknown"), None

    try:
        _public_db.create_job_event(db_job, "facebook.job.running", "Worker started job", {"worker_id": worker_id})
        actor_result = _public_actor_result(
            db_job["actor"],
            db_job.get("params", {}),
            db_job.get("requested_fields", []),
        )
        _public_db.save_result(db_job, actor_result)
        db_job = _public_db.update_job_status(
            job_uid,
            status="completed",
            progress_current=1,
            progress_total=1,
            progress_percentage=100,
            progress_message="Job completed",
            finished_at=datetime.now(timezone.utc),
            error_code=None,
            error_message=None,
        ) or db_job
        _public_db.create_job_event(db_job, "facebook.job.completed", "Job completed", {"item_count": actor_result.get("item_count", 0)})
        delivery_uid = _public_create_webhook_delivery_for_job({}, db_job, "facebook.job.completed")
        if delivery_uid:
            _public_enqueue_webhook_delivery(delivery_uid)
        return "completed", delivery_uid
    except Exception as exc:
        failed_job = _public_db.update_job_status(
            job_uid,
            status="failed",
            finished_at=datetime.now(timezone.utc),
            progress_message="Job failed",
            error_code=exc.__class__.__name__,
            error_message=str(exc)[:2000],
        ) or db_job
        _public_db.create_job_event(failed_job, "facebook.job.failed", str(exc)[:1000], {"error": str(exc)})
        delivery_uid = _public_create_webhook_delivery_for_job({}, failed_job, "facebook.job.failed")
        if delivery_uid:
            _public_enqueue_webhook_delivery(delivery_uid)
        raise


def _public_worker_loop():
    worker_id = "fb_local_worker_" + uuid.uuid4().hex[:8]
    while True:
        job_uid = _public_engine_queue.get()
        delivery_uid = None
        try:
            execute_db_job = False
            with _public_engine_lock:
                state = _public_engine_state
                job = state["jobs"].get(job_uid)
                if not job or job.get("status") == "cancelled":
                    db_job = _db_try(lambda: _public_db.get_job(job_uid), None)
                    execute_db_job = bool(db_job and db_job.get("status") != "cancelled")
                    job = None
                if job is None:
                    pass
                else:
                    job.update({
                        "status": "running",
                        "locked_by": worker_id,
                        "locked_at": _public_now(),
                        "started_at": _public_now(),
                        "progress_current": 0,
                        "progress_total": 1,
                        "progress_percentage": 10,
                        "progress_message": "Worker started job",
                    })
                    _public_save_state(state)
            if execute_db_job:
                _public_execute_db_job(job_uid, worker_id)
                continue
            if job is None:
                continue

            actor_result = _public_actor_result(
                job["actor"],
                job.get("params", {}),
                job.get("requested_fields", []),
            )

            with _public_engine_lock:
                state = _public_engine_state
                job = state["jobs"].get(job_uid)
                if job:
                    state["results"][job_uid] = {
                        "result_uid": "fb_res_" + uuid.uuid4().hex[:16],
                        "job_id": job_uid,
                        "client_uid": job["client_uid"],
                        "actor": job["actor"],
                        "raw_result": actor_result["raw_result"],
                        "mapped_result": actor_result["mapped_result"],
                        "summary": actor_result["summary"],
                        "item_count": actor_result["item_count"],
                        "created_at": _public_now(),
                    }
                    job.update({
                        "status": "completed",
                        "progress_current": 1,
                        "progress_total": 1,
                        "progress_percentage": 100,
                        "progress_message": "Job completed",
                        "finished_at": _public_now(),
                        "error_code": None,
                        "error_message": None,
                    })
                    delivery_uid = _public_create_webhook_delivery_for_job(state, job, "facebook.job.completed")
                    _public_save_state(state)
            if delivery_uid:
                _public_enqueue_webhook_delivery(delivery_uid)
        except Exception as exc:
            delivery_uid = None
            with _public_engine_lock:
                state = _public_engine_state
                job = state["jobs"].get(job_uid)
                if job:
                    job.update({
                        "status": "failed",
                        "progress_message": "Job failed",
                        "finished_at": _public_now(),
                        "error_code": exc.__class__.__name__,
                        "error_message": str(exc)[:2000],
                    })
                    delivery_uid = _public_create_webhook_delivery_for_job(state, job, "facebook.job.failed")
                    _public_save_state(state)
            if delivery_uid:
                _public_enqueue_webhook_delivery(delivery_uid)
        finally:
            _public_engine_queue.task_done()


def _public_start_worker_once():
    global _public_engine_worker_started
    if _public_engine_worker_started:
        return
    _public_engine_worker_started = True
    threading.Thread(target=_public_worker_loop, daemon=True, name="fb-public-engine-worker").start()


_public_start_worker_once()


@app.route("/api/v1/admin/facebook/actors", methods=["GET"])
def admin_list_facebook_actors():
    actors = _public_actor_catalog()
    return _public_response({"actors": actors, "count": len(actors)})


@app.route("/api/v1/admin/facebook/clients", methods=["POST"])
def admin_create_facebook_client():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    if not name:
        return _public_response({}, "Field 'name' wajib diisi", 400, {"code": "validation_error"})
    db_client = _db_try(lambda: _public_db.create_client({**data, "name": name}, list(PUBLIC_ACTOR_CONFIGS.keys())), None)
    if db_client:
        return _public_response({"client": db_client}, "Facebook client created")

    client_uid = data.get("client_uid") or ("fb_cli_" + uuid.uuid4().hex[:16])
    with _public_engine_lock:
        state = _public_engine_state
        if client_uid in state["clients"]:
            return _public_response({}, "Client UID sudah ada", 409, {"code": "client_exists"})
        state["clients"][client_uid] = {
            "client_uid": client_uid,
            "name": name,
            "status": data.get("status", "active"),
            "scopes": data.get("scopes", ["actors:run", "jobs:read", "results:read", "webhooks:receive"]),
            "allowed_actors": data.get("allowed_actors", list(PUBLIC_ACTOR_CONFIGS.keys())),
            "rate_limit_per_minute": _public_limit_value(data.get("rate_limit_per_minute"), 30),
            "max_jobs_per_hour": _public_limit_value(data.get("max_jobs_per_hour"), 0),
            "max_concurrent_jobs": _public_limit_value(data.get("max_concurrent_jobs"), 1),
            "created_at": _public_now(),
            "updated_at": None,
            "last_used_at": None,
            "metadata": data.get("metadata", {}),
        }
        _public_save_state(state)
    return _public_response({"client": state["clients"][client_uid]}, "Facebook client created")


@app.route("/api/v1/admin/facebook/clients", methods=["GET"])
def admin_list_facebook_clients():
    db_clients = _db_try(lambda: _public_db.list_clients(), None)
    if db_clients is not None:
        return _public_response({"clients": db_clients, "count": len(db_clients)})

    with _public_engine_lock:
        clients = list(_public_engine_state["clients"].values())
    return _public_response({"clients": clients, "count": len(clients)})


@app.route("/api/v1/admin/facebook/clients/<client_uid>", methods=["GET"])
def admin_get_facebook_client(client_uid):
    db_client = _db_try(lambda: _public_db.get_client(client_uid), None)
    if db_client:
        return _public_response({"client": db_client})

    with _public_engine_lock:
        client = _public_engine_state["clients"].get(client_uid)
    if not client:
        return _public_response({}, "Client tidak ditemukan", 404, {"code": "not_found"})
    return _public_response({"client": client})


@app.route("/api/v1/admin/facebook/clients/<client_uid>", methods=["PUT"])
def admin_update_facebook_client(client_uid):
    data = request.get_json(silent=True) or {}
    db_client = _db_try(lambda: _public_db.update_client(client_uid, data), None)
    if db_client:
        return _public_response({"client": db_client}, "Facebook client updated")

    with _public_engine_lock:
        state = _public_engine_state
        client = state["clients"].get(client_uid)
        if not client:
            return _public_response({}, "Client tidak ditemukan", 404, {"code": "not_found"})
        for key in (
            "name",
            "status",
            "scopes",
            "allowed_actors",
            "rate_limit_per_minute",
            "max_jobs_per_hour",
            "max_concurrent_jobs",
            "metadata",
        ):
            if key in data:
                client[key] = data[key]
        for key in ("rate_limit_per_minute", "max_jobs_per_hour", "max_concurrent_jobs"):
            if key in client:
                client[key] = _public_limit_value(client.get(key), 0)
        client["updated_at"] = _public_now()
        _public_save_state(state)
    return _public_response({"client": client}, "Facebook client updated")


@app.route("/api/v1/admin/facebook/clients/<client_uid>/credentials", methods=["POST"])
def admin_create_facebook_client_key(client_uid):
    data = request.get_json(silent=True) or {}
    api_key = "fb_live_" + secrets.token_urlsafe(24).replace("-", "").replace("_", "")
    api_hash = _public_key_hash(api_key)
    db_key = _db_try(lambda: _public_db.create_api_key(client_uid, api_key, api_hash, data), None)
    if db_key:
        return _public_response({
            "client_uid": client_uid,
            "key_uid": db_key.get("key_uid"),
            "api_key": api_key,
            "api_key_prefix": api_key[:16],
            "notice": "API key hanya ditampilkan sekali. Simpan di Postman environment.",
        }, "Facebook API key created")

    with _public_engine_lock:
        state = _public_engine_state
        client = state["clients"].get(client_uid)
        if not client:
            return _public_response({}, "Client tidak ditemukan", 404, {"code": "not_found"})
        state["api_keys"][api_hash] = {
            "key_uid": "fb_key_" + uuid.uuid4().hex[:16],
            "client_uid": client_uid,
            "api_key_prefix": api_key[:16],
            "api_key_hash": api_hash,
            "status": "active",
            "scopes_override": data.get("scopes_override"),
            "created_at": _public_now(),
            "last_used_at": None,
            "revoked_at": None,
            "expires_at": data.get("expires_at"),
        }
        _public_save_state(state)
    return _public_response({
        "client_uid": client_uid,
        "api_key": api_key,
        "api_key_prefix": api_key[:16],
        "notice": "API key hanya ditampilkan sekali. Simpan di Postman environment.",
    }, "Facebook API key created")


@app.route("/api/v1/admin/facebook/clients/<client_uid>/credentials", methods=["GET"])
def admin_list_facebook_client_keys(client_uid):
    db_client = _db_try(lambda: _public_db.get_client(client_uid), None)
    if db_client:
        db_keys = _db_try(lambda: _public_db.list_api_keys(client_uid), [])
        return _public_response({"credentials": db_keys, "count": len(db_keys)})

    with _public_engine_lock:
        state = _public_engine_state
        if client_uid not in state["clients"]:
            return _public_response({}, "Client tidak ditemukan", 404, {"code": "not_found"})
        credentials = [
            {
                "key_uid": key.get("key_uid"),
                "client_uid": key.get("client_uid"),
                "api_key_prefix": key.get("api_key_prefix"),
                "status": key.get("status"),
                "scopes_override": key.get("scopes_override"),
                "created_at": key.get("created_at"),
                "last_used_at": key.get("last_used_at"),
                "revoked_at": key.get("revoked_at"),
                "expires_at": key.get("expires_at"),
            }
            for key in state["api_keys"].values()
            if key.get("client_uid") == client_uid
        ]
    credentials.sort(key=lambda item: item.get("created_at") or "", reverse=True)
    return _public_response({"credentials": credentials, "count": len(credentials)})


@app.route("/api/v1/admin/facebook/credentials/<key_uid>", methods=["DELETE"])
def admin_revoke_facebook_client_key(key_uid):
    db_revoked = _db_try(lambda: _public_db.revoke_api_key(key_uid), None)
    if db_revoked:
        return _public_response({"key_uid": key_uid, "status": "revoked"}, "Facebook API key revoked")

    with _public_engine_lock:
        state = _public_engine_state
        target_hash = None
        target_key = None
        for api_hash, key in state["api_keys"].items():
            if key.get("key_uid") == key_uid:
                target_hash = api_hash
                target_key = key
                break
        if not target_hash or not target_key:
            return _public_response({}, "Credential tidak ditemukan", 404, {"code": "not_found"})
        target_key["status"] = "revoked"
        target_key["revoked_at"] = _public_now()
        if request.args.get("hard_delete", "").lower() in ("1", "true", "yes"):
            state["api_keys"].pop(target_hash, None)
        _public_save_state(state)
    return _public_response({"key_uid": key_uid, "status": "revoked"}, "Facebook API key revoked")


@app.route("/api/v1/admin/facebook/clients/<client_uid>/disable", methods=["POST"])
def admin_disable_facebook_client(client_uid):
    db_client = _db_try(lambda: _public_db.set_client_status(client_uid, "disabled"), None)
    if db_client:
        return _public_response({"client_uid": client_uid, "status": "disabled"}, "Client disabled")

    with _public_engine_lock:
        client = _public_engine_state["clients"].get(client_uid)
        if not client:
            return _public_response({}, "Client tidak ditemukan", 404, {"code": "not_found"})
        client["status"] = "disabled"
        client["updated_at"] = _public_now()
        _public_save_state(_public_engine_state)
    return _public_response({"client_uid": client_uid, "status": "disabled"}, "Client disabled")


@app.route("/api/v1/admin/facebook/clients/<client_uid>/enable", methods=["POST"])
def admin_enable_facebook_client(client_uid):
    db_client = _db_try(lambda: _public_db.set_client_status(client_uid, "active"), None)
    if db_client:
        return _public_response({"client_uid": client_uid, "status": "active"}, "Client enabled")

    with _public_engine_lock:
        client = _public_engine_state["clients"].get(client_uid)
        if not client:
            return _public_response({}, "Client tidak ditemukan", 404, {"code": "not_found"})
        client["status"] = "active"
        client["updated_at"] = _public_now()
        _public_save_state(_public_engine_state)
    return _public_response({"client_uid": client_uid, "status": "active"}, "Client enabled")


@app.route("/api/v1/admin/facebook/clients/<client_uid>", methods=["DELETE"])
def admin_delete_facebook_client(client_uid):
    db_deleted = _db_try(lambda: _public_db.delete_client(client_uid), None)
    if db_deleted:
        return _public_response({"client_uid": client_uid, "deleted": True}, "Facebook client deleted")

    with _public_engine_lock:
        state = _public_engine_state
        client = state["clients"].get(client_uid)
        if not client:
            return _public_response({}, "Client tidak ditemukan", 404, {"code": "not_found"})
        active_jobs = [
            job for job in state["jobs"].values()
            if job.get("client_uid") == client_uid and job.get("status") in ("queued", "running")
        ]
        if active_jobs and request.args.get("force", "").lower() not in ("1", "true", "yes"):
            return _public_response(
                {"active_jobs": len(active_jobs)},
                "Client masih memiliki job queued/running. Gunakan ?force=true jika tetap ingin hapus.",
                409,
                {"code": "client_has_active_jobs"},
            )
        state["clients"].pop(client_uid, None)
        for api_hash, key in list(state["api_keys"].items()):
            if key.get("client_uid") == client_uid:
                state["api_keys"].pop(api_hash, None)
        for endpoint_uid, endpoint in list(state["webhooks"].items()):
            if endpoint.get("client_uid") == client_uid:
                state["webhooks"].pop(endpoint_uid, None)
        _public_save_state(state)
    return _public_response({"client_uid": client_uid, "deleted": True}, "Facebook client deleted")


@app.route("/api/v1/admin/facebook/clients/<client_uid>/webhook-endpoints", methods=["GET"])
def admin_list_webhook_endpoints(client_uid):
    db_client = _db_try(lambda: _public_db.get_client(client_uid), None)
    if db_client:
        endpoints = _db_try(lambda: _public_db.list_webhook_endpoints(client_uid), [])
        safe_endpoints = []
        for endpoint in endpoints:
            item = dict(endpoint)
            item.pop("secret", None)
            safe_endpoints.append(item)
        return _public_response({"webhook_endpoints": safe_endpoints, "count": len(safe_endpoints)})

    with _public_engine_lock:
        state = _public_engine_state
        if client_uid not in state["clients"]:
            return _public_response({}, "Client tidak ditemukan", 404, {"code": "not_found"})
        endpoints = [
            {
                "endpoint_uid": endpoint.get("endpoint_uid"),
                "client_uid": endpoint.get("client_uid"),
                "url": endpoint.get("url"),
                "callback_url": endpoint.get("callback_url", endpoint.get("url")),
                "secret_prefix": endpoint.get("secret_prefix"),
                "status": endpoint.get("status"),
                "is_default": endpoint.get("is_default", False),
                "events": endpoint.get("events", []),
                "metadata": endpoint.get("metadata", {}),
                "created_at": endpoint.get("created_at"),
                "verified_at": endpoint.get("verified_at"),
            }
            for endpoint in state["webhooks"].values()
            if endpoint.get("client_uid") == client_uid
        ]
    endpoints.sort(key=lambda item: item.get("created_at") or "", reverse=True)
    return _public_response({"webhook_endpoints": endpoints, "count": len(endpoints)})


@app.route("/api/v1/admin/facebook/clients/<client_uid>/webhook-endpoints", methods=["POST"])
def admin_create_webhook_endpoint(client_uid):
    data = request.get_json(silent=True) or {}
    url = (data.get("url") or data.get("callback_url") or "").strip()
    if not url:
        return _public_response({}, "Field 'url' atau 'callback_url' wajib diisi", 400, {"code": "validation_error"})
    webhook_secret = "fb_whsec_" + secrets.token_urlsafe(24).replace("-", "").replace("_", "")
    db_endpoint = _db_try(lambda: _public_db.create_webhook_endpoint(client_uid, url, webhook_secret, data), None)
    if db_endpoint:
        webhook_endpoint = dict(db_endpoint)
        webhook_endpoint["webhook_secret"] = webhook_secret
        webhook_endpoint["notice"] = "Webhook secret hanya ditampilkan sekali. Simpan untuk dashboard client/callback signature."
        webhook_endpoint.pop("secret", None)
        return _public_response({"webhook_endpoint": webhook_endpoint}, "Webhook endpoint created")

    with _public_engine_lock:
        state = _public_engine_state
        if client_uid not in state["clients"]:
            return _public_response({}, "Client tidak ditemukan", 404, {"code": "not_found"})
        endpoint_uid = "fb_wep_" + uuid.uuid4().hex[:16]
        state["webhooks"][endpoint_uid] = {
            "endpoint_uid": endpoint_uid,
            "client_uid": client_uid,
            "url": url,
            "callback_url": url,
            "secret_hash": _public_key_hash(webhook_secret),
            "secret": webhook_secret,
            "secret_prefix": webhook_secret[:18],
            "status": "unverified",
            "is_default": bool(data.get("is_default", False)),
            "events": data.get("events", ["facebook.job.completed", "facebook.job.failed"]),
            "metadata": data.get("metadata", {}),
            "created_at": _public_now(),
            "verified_at": None,
        }
        _public_save_state(state)
    webhook_endpoint = dict(state["webhooks"][endpoint_uid])
    webhook_endpoint["webhook_secret"] = webhook_secret
    webhook_endpoint["notice"] = "Webhook secret hanya ditampilkan sekali. Simpan untuk dashboard client/callback signature."
    webhook_endpoint.pop("secret_hash", None)
    webhook_endpoint.pop("secret", None)
    return _public_response({"webhook_endpoint": webhook_endpoint}, "Webhook endpoint created")


@app.route("/api/v1/admin/facebook/webhook-endpoints/<endpoint_uid>/verify", methods=["POST"])
def admin_verify_webhook_endpoint(endpoint_uid):
    data = request.get_json(silent=True) or {}
    challenge = (data.get("verify_challenge") or data.get("challenge") or ("fb_verify_" + uuid.uuid4().hex[:12])).strip()
    db_endpoint = _db_try(lambda: _public_db.get_webhook_endpoint(endpoint_uid), None)
    if db_endpoint:
        callback_url = db_endpoint.get("callback_url", db_endpoint.get("url"))
        secret = db_endpoint.get("secret") or ""
    else:
        with _public_engine_lock:
            endpoint = _public_engine_state["webhooks"].get(endpoint_uid)
            if not endpoint:
                return _public_response({}, "Webhook endpoint tidak ditemukan", 404, {"code": "not_found"})
            callback_url = endpoint.get("callback_url", endpoint.get("url"))
            secret = endpoint.get("secret") or endpoint.get("webhook_secret") or ""

    payload = {
        "event": "facebook.webhook.verify",
        "endpoint_uid": endpoint_uid,
        "verify_challenge": challenge,
        "challenge": challenge,
        "created_at": _public_now(),
    }
    body = json.dumps(payload, ensure_ascii=False, default=str, cls=SafeJSONEncoder).encode("utf-8")
    headers = {
        "X-Facebook-Event": "facebook.webhook.verify",
        "X-Facebook-Delivery-Id": "fb_wd_verify_" + uuid.uuid4().hex[:10],
    }
    if secret:
        headers["X-Facebook-Signature"] = _public_delivery_signature(secret, body)
    status, response_body = _public_http_json("POST", callback_url, payload, headers=headers, timeout=10)
    if not (200 <= status < 300):
        callback_message = "Webhook callback verification failed"
        response_text = ""
        if isinstance(response_body, dict):
            response_text = json.dumps(response_body, ensure_ascii=False, default=str)
        elif response_body is not None:
            response_text = str(response_body)
        if status == 401 and "signature webhook" in response_text.lower():
            callback_message = (
                "Webhook callback verification failed: secret webhook engine tidak cocok "
                "dengan FACEBOOK_WEBHOOK_SECRET di callback receiver"
            )
        return _public_response(
            {"endpoint_uid": endpoint_uid, "status": "unverified", "callback_status": status, "callback_response": response_body},
            callback_message,
            502,
            {"code": "webhook_verify_failed"},
        )

    if db_endpoint:
        _db_try(lambda: _public_db.verify_webhook_endpoint(endpoint_uid, challenge), None)
    else:
        with _public_engine_lock:
            endpoint = _public_engine_state["webhooks"].get(endpoint_uid)
            if not endpoint:
                return _public_response({}, "Webhook endpoint tidak ditemukan", 404, {"code": "not_found"})
            endpoint["status"] = "verified"
            endpoint["verified_at"] = _public_now()
            endpoint["verify_challenge"] = challenge
            _public_save_state(_public_engine_state)
    return _public_response(
        {"endpoint_uid": endpoint_uid, "status": "verified", "callback_status": status, "verify_challenge": challenge},
        "Webhook endpoint verified",
    )


@app.route("/api/v1/admin/facebook/webhook-endpoints/<endpoint_uid>", methods=["DELETE"])
def admin_delete_webhook_endpoint(endpoint_uid):
    db_deleted = _db_try(lambda: _public_db.delete_webhook_endpoint(endpoint_uid), None)
    if db_deleted:
        return _public_response({"endpoint_uid": endpoint_uid, "deleted": True}, "Webhook endpoint deleted")

    with _public_engine_lock:
        endpoint = _public_engine_state["webhooks"].pop(endpoint_uid, None)
        if not endpoint:
            return _public_response({}, "Webhook endpoint tidak ditemukan", 404, {"code": "not_found"})
        _public_save_state(_public_engine_state)
    return _public_response({"endpoint_uid": endpoint_uid, "deleted": True}, "Webhook endpoint deleted")


@app.route("/api/v1/admin/facebook/jobs", methods=["GET"])
def admin_list_facebook_jobs():
    client_uid = request.args.get("client_id") or request.args.get("client_uid")
    db_jobs = _db_try(lambda: _public_db.list_jobs(client_uid), None)
    if db_jobs is not None:
        return _public_response({"jobs": db_jobs, "count": len(db_jobs)})

    with _public_engine_lock:
        jobs = list(_public_engine_state["jobs"].values())
    if client_uid:
        jobs = [job for job in jobs if job.get("client_uid") == client_uid]
    jobs.sort(key=lambda job: job.get("created_at", ""), reverse=True)
    return _public_response({"jobs": jobs, "count": len(jobs)})


@app.route("/api/v1/admin/facebook/runtime", methods=["GET"])
def admin_facebook_runtime():
    db_jobs = _db_try(lambda: _public_db.list_jobs(), None)
    db_clients = _db_try(lambda: _public_db.list_clients(), None)
    db_deliveries = _db_try(lambda: _public_db.list_deliveries(), None)
    with _public_engine_lock:
        jobs = list(_public_engine_state["jobs"].values())
        clients_count = len(_public_engine_state["clients"])
        results_count = len(_public_engine_state["results"])
        webhooks_count = len(_public_engine_state["webhooks"])
    if db_jobs is not None:
        jobs = db_jobs
    if db_clients is not None:
        clients_count = len(db_clients)
    if db_deliveries is not None:
        webhooks_count = len(db_deliveries)
    status_counts = {
        "queued": 0,
        "running": 0,
        "completed": 0,
        "failed": 0,
        "cancelled": 0,
    }
    for job in jobs:
        status = str(job.get("status") or "").lower()
        if status in status_counts:
            status_counts[status] += 1

    return _public_response({
        "engine_mode": "facebook-engine",
        "job_dispatch_mode": PUBLIC_JOB_DISPATCH_MODE,
        "webhook_dispatch_mode": PUBLIC_WEBHOOK_DISPATCH_MODE,
        "public_api_enabled": PUBLIC_API_ENABLED,
        "worker_started": _public_engine_worker_started,
        "queue_size": _public_engine_queue.qsize(),
        "clients_count": clients_count,
        "results_count": results_count,
        "webhooks_count": webhooks_count,
        "jobs_total": len(jobs),
        "job_status_counts": status_counts,
        "queues": {
            "public": PUBLIC_DEFAULT_QUEUE,
            "heavy": PUBLIC_HEAVY_QUEUE,
            "webhooks": PUBLIC_WEBHOOK_QUEUE,
            "maintenance": PUBLIC_MAINTENANCE_QUEUE,
        },
        "producer_url": PUBLIC_BULLMQ_PRODUCER_URL,
        "postgres": _public_check_postgres(),
        "redis": _public_check_redis(),
        "state_file": PUBLIC_ENGINE_STATE_FILE,
    }, "Facebook runtime state")


@app.route("/api/v1/admin/facebook/queue/status", methods=["GET"])
def admin_facebook_queue_status():
    db_job_counts = _db_try(lambda: _public_db.job_counts(), None)
    db_delivery_counts = _db_try(lambda: _public_db.delivery_counts(), None)
    with _public_engine_lock:
        jobs = list(_public_engine_state["jobs"].values())
        deliveries = list(_public_engine_state.get("webhook_deliveries", {}).values())

    by_queue = {
        PUBLIC_DEFAULT_QUEUE: {"queued": 0, "running": 0, "completed": 0, "failed": 0, "cancelled": 0},
        PUBLIC_HEAVY_QUEUE: {"queued": 0, "running": 0, "completed": 0, "failed": 0, "cancelled": 0},
        PUBLIC_WEBHOOK_QUEUE: {"pending": 0, "delivering": 0, "delivered": 0, "retrying": 0, "failed": 0},
        PUBLIC_MAINTENANCE_QUEUE: {"scheduled": 0},
    }
    for job in jobs:
        queue_name = job.get("queue_name") or PUBLIC_DEFAULT_QUEUE
        by_queue.setdefault(queue_name, {"queued": 0, "running": 0, "completed": 0, "failed": 0, "cancelled": 0})
        status = job.get("status")
        if status in by_queue[queue_name]:
            by_queue[queue_name][status] += 1
    for delivery in deliveries:
        status = delivery.get("status")
        if status in by_queue[PUBLIC_WEBHOOK_QUEUE]:
            by_queue[PUBLIC_WEBHOOK_QUEUE][status] += 1

    producer_status = {"configured": bool(PUBLIC_BULLMQ_PRODUCER_URL), "ok": None, "message": "not checked"}
    bullmq_counts = None
    if _is_bullmq_mode(PUBLIC_JOB_DISPATCH_MODE) or _is_bullmq_mode(PUBLIC_WEBHOOK_DISPATCH_MODE):
        status, body = _public_http_json("GET", f"{PUBLIC_BULLMQ_PRODUCER_URL}/health", timeout=5)
        producer_status = {"configured": True, "ok": 200 <= status < 300, "status": status, "body": body}
        status_counts, body_counts = _public_http_json("GET", f"{PUBLIC_BULLMQ_PRODUCER_URL}/queues/status", timeout=5)
        bullmq_counts = {"ok": 200 <= status_counts < 300, "status": status_counts, "body": body_counts}

    return _public_response({
        "job_dispatch_mode": PUBLIC_JOB_DISPATCH_MODE,
        "webhook_dispatch_mode": PUBLIC_WEBHOOK_DISPATCH_MODE,
        "queues": by_queue,
        "postgres_job_counts": db_job_counts,
        "postgres_delivery_counts": db_delivery_counts,
        "bullmq": bullmq_counts,
        "local_thread_queue_size": _public_engine_queue.qsize(),
        "producer": producer_status,
        "redis": _public_check_redis(),
        "postgres": _public_check_postgres(),
    }, "Facebook queue status")


@app.route("/api/v1/admin/facebook/webhook-deliveries", methods=["GET"])
def admin_list_webhook_deliveries():
    db_deliveries = _db_try(lambda: _public_db.list_deliveries(), None)
    if db_deliveries is not None:
        return _public_response({"deliveries": db_deliveries, "count": len(db_deliveries)}, "Facebook webhook deliveries")

    with _public_engine_lock:
        deliveries = list(_public_engine_state.get("webhook_deliveries", {}).values())
    deliveries.sort(key=lambda item: item.get("created_at") or "", reverse=True)
    return _public_response({"deliveries": deliveries, "count": len(deliveries)}, "Facebook webhook deliveries")


@app.route("/api/v1/admin/facebook/webhook-deliveries/<delivery_uid>/retry", methods=["POST"])
def admin_retry_webhook_delivery(delivery_uid):
    ok, message = _public_dispatch_webhook_delivery(delivery_uid)
    return _public_response(
        {"delivery_uid": delivery_uid, "retry_queued": ok, "message": message},
        "Facebook webhook delivery retry attempted",
        200 if ok else 409,
        None if ok else {"code": "webhook_retry_failed"},
    )


@app.route("/api/v1/public/facebook/actors", methods=["GET"])
def public_list_facebook_actors():
    client, _, auth_error = _public_auth("actors:run")
    if auth_error:
        return auth_error
    allowed = set(client.get("allowed_actors", []))
    actors = _public_actor_catalog(allowed)
    return _public_response({"actors": actors, "count": len(actors)})


@app.route("/api/v1/public/facebook/actors/run", methods=["POST"])
def public_run_facebook_actor():
    client, _, auth_error = _public_auth("actors:run")
    if auth_error:
        return auth_error
    data = request.get_json(silent=True) or {}
    actor = (data.get("actor") or "").strip()
    mode = data.get("mode", "async")
    params = data.get("params") or {}
    fields = data.get("requested_fields") or data.get("fields") or PUBLIC_ACTOR_CONFIGS.get(actor, {}).get("default_fields", [])
    if mode != "async":
        return _public_response({}, "Only async mode is supported in local dev queue", 400, {"code": "mode_not_supported"})
    validation_error = _public_validate_actor(client, actor, params)
    if validation_error:
        return _public_response({}, validation_error, 400, {"code": "validation_error"})

    if client.get("id"):
        db_jobs = _db_try(lambda: _public_db.list_jobs(client["client_uid"]), None)
        if db_jobs is not None:
            db_job_map = {job["job_uid"]: job for job in db_jobs}
            rate_limit_per_minute = _public_limit_value(client.get("rate_limit_per_minute"), 30)
            max_jobs_per_hour = _public_limit_value(client.get("max_jobs_per_hour"), 0)
            max_concurrent_jobs = _public_limit_value(client.get("max_concurrent_jobs"), 1)
            if rate_limit_per_minute > 0 and _public_window_count(db_job_map, client["client_uid"], 60) >= rate_limit_per_minute:
                return _public_response({}, "Rate limit per minute exceeded", 429, {"code": "rate_limited"})
            if max_jobs_per_hour > 0 and _public_window_count(db_job_map, client["client_uid"], 3600) >= max_jobs_per_hour:
                return _public_response({}, "Max jobs per hour exceeded", 429, {"code": "jobs_per_hour_exceeded"})
            if max_concurrent_jobs > 0 and _public_running_count(db_job_map, client["client_uid"]) >= max_concurrent_jobs:
                return _public_response({}, "Max concurrent queued/running jobs exceeded", 429, {"code": "concurrent_limit_exceeded"})

            db_actor_configs = _public_actor_catalog({actor})
            config = db_actor_configs[0] if db_actor_configs else PUBLIC_ACTOR_CONFIGS[actor]
            db_job = _db_try(lambda: _public_db.create_job(
                client,
                {
                    "actor": actor,
                    "mode": mode,
                    "params": params,
                    "requested_fields": fields,
                    "webhook_endpoint_id": data.get("webhook_endpoint_id"),
                },
                config,
            ), None)
            if db_job:
                enqueue_ok, enqueue_message = _public_enqueue_job(db_job["job_uid"], db_job)
                if not enqueue_ok:
                    _db_try(lambda: _public_db.update_job_status(
                        db_job["job_uid"],
                        status="failed",
                        finished_at=datetime.now(timezone.utc),
                        error_code="enqueue_failed",
                        error_message=enqueue_message[:2000],
                    ), None)
                    return _public_response(
                        {"job_id": db_job["job_uid"], "status": "failed", "queue_name": db_job["queue_name"]},
                        enqueue_message,
                        503,
                        {"code": "enqueue_failed"},
                    )
                return _public_response({
                    "job_id": db_job["job_uid"],
                    "job_uid": db_job["job_uid"],
                    "engine_job_uid": db_job["job_uid"],
                    "actor": actor,
                    "mode": mode,
                    "status": "queued",
                    "queue_name": db_job["queue_name"],
                    "dispatch_mode": PUBLIC_JOB_DISPATCH_MODE,
                }, "Facebook job queued successfully")

    with _public_engine_lock:
        state = _public_engine_state
        client_uid = client["client_uid"]
        rate_limit_per_minute = _public_limit_value(client.get("rate_limit_per_minute"), 30)
        max_jobs_per_hour = _public_limit_value(client.get("max_jobs_per_hour"), 0)
        max_concurrent_jobs = _public_limit_value(client.get("max_concurrent_jobs"), 1)
        if rate_limit_per_minute > 0 and _public_window_count(state["jobs"], client_uid, 60) >= rate_limit_per_minute:
            return _public_response({}, "Rate limit per minute exceeded", 429, {"code": "rate_limited"})
        if max_jobs_per_hour > 0 and _public_window_count(state["jobs"], client_uid, 3600) >= max_jobs_per_hour:
            return _public_response({}, "Max jobs per hour exceeded", 429, {"code": "jobs_per_hour_exceeded"})
        if max_concurrent_jobs > 0 and _public_running_count(state["jobs"], client_uid) >= max_concurrent_jobs:
            return _public_response({}, "Max concurrent queued/running jobs exceeded", 429, {"code": "concurrent_limit_exceeded"})

        config = PUBLIC_ACTOR_CONFIGS[actor]
        job_uid = "fb_job_" + datetime.now().strftime("%Y%m%d%H%M%S") + "_" + uuid.uuid4().hex[:8]
        state["jobs"][job_uid] = {
            "job_id": job_uid,
            "job_uid": job_uid,
            "client_uid": client_uid,
            "actor": actor,
            "mode": mode,
            "status": "queued",
            "queue_name": config["queue_name"],
            "params": params,
            "requested_fields": fields,
            "webhook_endpoint_id": data.get("webhook_endpoint_id"),
            "progress_current": 0,
            "progress_total": 0,
            "progress_percentage": 0,
            "progress_message": "Job queued",
            "created_at": _public_now(),
            "started_at": None,
            "finished_at": None,
            "error_code": None,
            "error_message": None,
        }
        job = state["jobs"][job_uid]
        _public_save_state(state)
        enqueue_ok, enqueue_message = _public_enqueue_job(job_uid, job)
        if not enqueue_ok:
            job["status"] = "failed"
            job["finished_at"] = _public_now()
            job["error_code"] = "enqueue_failed"
            job["error_message"] = enqueue_message[:2000]
            _public_save_state(state)
            return _public_response(
                {"job_id": job_uid, "status": "failed", "queue_name": config["queue_name"]},
                enqueue_message,
                503,
                {"code": "enqueue_failed"},
            )
    return _public_response({
        "job_id": job_uid,
        "job_uid": job_uid,
        "engine_job_uid": job_uid,
        "actor": actor,
        "mode": mode,
        "status": "queued",
        "queue_name": config["queue_name"],
        "dispatch_mode": PUBLIC_JOB_DISPATCH_MODE,
    }, "Facebook job queued successfully")


@app.route("/api/v1/public/facebook/jobs", methods=["GET"])
def public_list_facebook_jobs():
    client, _, auth_error = _public_auth("jobs:read")
    if auth_error:
        return auth_error
    if client.get("id"):
        db_jobs = _db_try(lambda: _public_db.list_jobs(client["client_uid"]), None)
        if db_jobs is not None:
            return _public_response({"jobs": db_jobs, "count": len(db_jobs)})

    with _public_engine_lock:
        jobs = [
            job for job in _public_engine_state["jobs"].values()
            if job.get("client_uid") == client["client_uid"]
        ]
    jobs.sort(key=lambda job: job.get("created_at", ""), reverse=True)
    return _public_response({"jobs": jobs, "count": len(jobs)})


@app.route("/api/v1/public/facebook/jobs/<job_uid>", methods=["GET"])
def public_get_facebook_job(job_uid):
    client, _, auth_error = _public_auth("jobs:read")
    if auth_error:
        return auth_error
    if client.get("id"):
        db_job = _db_try(lambda: _public_db.get_job(job_uid), None)
        if db_job and db_job.get("client_uid") == client["client_uid"]:
            return _public_response({
                "job_id": job_uid,
                "actor": db_job.get("actor"),
                "status": db_job.get("status"),
                "progress": {
                    "current": db_job.get("progress_current", 0),
                    "total": db_job.get("progress_total", 0),
                    "percentage": db_job.get("progress_percentage", 0),
                    "message": db_job.get("progress_message"),
                },
                "error_code": db_job.get("error_code"),
                "error_message": db_job.get("error_message"),
                "created_at": db_job.get("created_at"),
                "started_at": db_job.get("started_at"),
                "finished_at": db_job.get("finished_at"),
            })

    with _public_engine_lock:
        job = _public_engine_state["jobs"].get(job_uid)
    if not job or job.get("client_uid") != client["client_uid"]:
        return _public_response({}, "Job tidak ditemukan", 404, {"code": "not_found"})
    return _public_response({
        "job_id": job_uid,
        "actor": job.get("actor"),
        "status": job.get("status"),
        "progress": {
            "current": job.get("progress_current", 0),
            "total": job.get("progress_total", 0),
            "percentage": job.get("progress_percentage", 0),
            "message": job.get("progress_message"),
        },
        "error_code": job.get("error_code"),
        "error_message": job.get("error_message"),
        "created_at": job.get("created_at"),
        "started_at": job.get("started_at"),
        "finished_at": job.get("finished_at"),
    })


@app.route("/api/v1/public/facebook/jobs/<job_uid>/result", methods=["GET"])
def public_get_facebook_job_result(job_uid):
    client, _, auth_error = _public_auth("results:read")
    if auth_error:
        return auth_error
    if client.get("id"):
        db_job = _db_try(lambda: _public_db.get_job(job_uid), None)
        if not db_job or db_job.get("client_uid") != client["client_uid"]:
            return _public_response({}, "Job tidak ditemukan", 404, {"code": "not_found"})
        if db_job.get("status") != "completed":
            return _public_response({
                "job_id": job_uid,
                "actor": db_job.get("actor"),
                "status": db_job.get("status"),
            }, "Job belum selesai", 409, {"code": "job_not_completed"})
        db_result = _db_try(lambda: _public_db.get_result(job_uid, client["client_uid"]), None)
        return _public_response({
            "job_id": job_uid,
            "actor": db_job.get("actor"),
            "status": db_job.get("status"),
            "item_count": db_result.get("item_count", 0) if db_result else 0,
            "summary": db_result.get("summary", {}) if db_result else {},
            "result": _public_response_result(
                db_job.get("actor"),
                db_result.get("raw_result") if db_result else None,
                db_result.get("mapped_result") if db_result else None,
                db_job.get("requested_fields", []),
            ) if db_result else None,
        })

    with _public_engine_lock:
        job = _public_engine_state["jobs"].get(job_uid)
        result = _public_engine_state["results"].get(job_uid)
    if not job or job.get("client_uid") != client["client_uid"]:
        return _public_response({}, "Job tidak ditemukan", 404, {"code": "not_found"})
    if job.get("status") != "completed":
        return _public_response({
            "job_id": job_uid,
            "actor": job.get("actor"),
            "status": job.get("status"),
        }, "Job belum selesai", 409, {"code": "job_not_completed"})
    return _public_response({
        "job_id": job_uid,
        "actor": job.get("actor"),
        "status": job.get("status"),
        "item_count": result.get("item_count", 0) if result else 0,
        "summary": result.get("summary", {}) if result else {},
        "result": _public_response_result(
            job.get("actor"),
            result.get("raw_result") if result else None,
            result.get("mapped_result") if result else None,
            job.get("requested_fields", []),
        ) if result else None,
    })


@app.route("/api/v1/public/facebook/jobs/<job_uid>/cancel", methods=["POST"])
def public_cancel_facebook_job(job_uid):
    client, _, auth_error = _public_auth("jobs:read")
    if auth_error:
        return auth_error
    if client.get("id"):
        cancelled_job = _db_try(
            lambda: _public_db.cancel_queued_job(job_uid, client["client_uid"]),
            None,
        )
        if cancelled_job:
            return _public_response(
                {"job_id": job_uid, "status": "cancelled"},
                "Job cancelled",
            )

        db_job = _db_try(lambda: _public_db.get_job(job_uid), None)
        if not db_job or db_job.get("client_uid") != client["client_uid"]:
            return _public_response({}, "Job tidak ditemukan", 404, {"code": "not_found"})
        return _public_response(
            {"job_id": job_uid, "status": db_job.get("status")},
            "Hanya job queued yang bisa dicancel",
            409,
            {"code": "cannot_cancel"},
        )

    with _public_engine_lock:
        job = _public_engine_state["jobs"].get(job_uid)
        if not job or job.get("client_uid") != client["client_uid"]:
            return _public_response({}, "Job tidak ditemukan", 404, {"code": "not_found"})
        if job.get("status") != "queued":
            return _public_response({"job_id": job_uid, "status": job.get("status")}, "Hanya job queued yang bisa dicancel di local dev queue", 409, {"code": "cannot_cancel"})
        job["status"] = "cancelled"
        job["finished_at"] = _public_now()
        job["progress_message"] = "Job cancelled"
        _public_save_state(_public_engine_state)
    return _public_response({"job_id": job_uid, "status": "cancelled"}, "Job cancelled")


@app.route("/api/v1/internal/facebook/jobs/<job_uid>", methods=["GET"])
def internal_get_facebook_job(job_uid):
    db_job = _db_try(lambda: _public_db.get_job(job_uid), None)
    if db_job:
        return _public_response({"job": db_job})

    with _public_engine_lock:
        job = _public_engine_state["jobs"].get(job_uid)
    if not job:
        return _public_response({}, "Job tidak ditemukan", 404, {"code": "not_found"})
    return _public_response({"job": job})


@app.route("/api/v1/internal/facebook/jobs/<job_uid>/fail", methods=["POST"])
def internal_fail_facebook_job(job_uid):
    data = request.get_json(silent=True) or {}
    delivery_uid = None
    db_job = _db_try(lambda: _public_db.get_job(job_uid), None)
    if db_job:
        db_job = _db_try(lambda: _public_db.update_job_status(
            job_uid,
            status="failed",
            finished_at=datetime.now(timezone.utc),
            progress_message=data.get("message", "Job failed by worker"),
            error_code=data.get("error_code", "worker_failed"),
            error_message=str(data.get("error_message", data.get("message", "")))[:2000],
        ), db_job)
        _db_try(lambda: _public_db.create_job_event(db_job, "facebook.job.failed", db_job.get("error_message") or "", data), None)
        delivery_uid = _public_create_webhook_delivery_for_job({}, db_job, "facebook.job.failed")
        if delivery_uid:
            _public_enqueue_webhook_delivery(delivery_uid)
        return _public_response({"job_id": job_uid, "status": "failed", "delivery_uid": delivery_uid}, "Facebook job marked failed")

    with _public_engine_lock:
        job = _public_engine_state["jobs"].get(job_uid)
        if not job:
            return _public_response({}, "Job tidak ditemukan", 404, {"code": "not_found"})
        job.update({
            "status": "failed",
            "finished_at": _public_now(),
            "progress_message": data.get("message", "Job failed by worker"),
            "error_code": data.get("error_code", "worker_failed"),
            "error_message": str(data.get("error_message", data.get("message", "")))[:2000],
        })
        delivery_uid = _public_create_webhook_delivery_for_job(_public_engine_state, job, "facebook.job.failed")
        _public_save_state(_public_engine_state)
    if delivery_uid:
        _public_enqueue_webhook_delivery(delivery_uid)
    return _public_response({"job_id": job_uid, "status": "failed", "delivery_uid": delivery_uid}, "Facebook job marked failed")


@app.route("/api/v1/internal/facebook/jobs/<job_uid>/execute", methods=["POST"])
def internal_execute_facebook_job(job_uid):
    worker_id = request.headers.get("X-Facebook-Worker-Id") or ("fb_bullmq_worker_" + uuid.uuid4().hex[:8])
    delivery_uid = None
    db_job = _db_try(lambda: _public_db.get_job(job_uid), None)
    if db_job:
        try:
            claimed_job = _db_try(
                lambda: _public_db.claim_queued_job(job_uid, worker_id),
                None,
            )
            if not claimed_job:
                latest_job = _db_try(lambda: _public_db.get_job(job_uid), db_job)
                current_status = latest_job.get("status", "unknown")
                return _public_response(
                    {"job_id": job_uid, "status": current_status},
                    "Job is no longer queued",
                    409,
                    {"code": "cannot_claim"},
                )
            db_job = claimed_job
            _db_try(lambda: _public_db.create_job_event(db_job, "facebook.job.running", "Worker started job", {"worker_id": worker_id}), None)

            actor_result = _public_actor_result(
                db_job["actor"],
                db_job.get("params", {}),
                db_job.get("requested_fields", []),
            )
            _db_try(lambda: _public_db.save_result(db_job, actor_result), None)
            db_job = _db_try(lambda: _public_db.update_job_status(
                job_uid,
                status="completed",
                progress_current=1,
                progress_total=1,
                progress_percentage=100,
                progress_message="Job completed",
                finished_at=datetime.now(timezone.utc),
                error_code=None,
                error_message=None,
            ), db_job)
            _db_try(lambda: _public_db.create_job_event(db_job, "facebook.job.completed", "Job completed", {"item_count": actor_result.get("item_count", 0)}), None)
            delivery_uid = _public_create_webhook_delivery_for_job({}, db_job, "facebook.job.completed")
            if delivery_uid:
                _public_enqueue_webhook_delivery(delivery_uid)
            return _public_response({"job_id": job_uid, "status": "completed", "delivery_uid": delivery_uid}, "Facebook job executed")
        except Exception as exc:
            latest_job = _db_try(lambda: _public_db.update_job_status(
                job_uid,
                status="failed",
                finished_at=datetime.now(timezone.utc),
                progress_message="Job failed",
                error_code=exc.__class__.__name__,
                error_message=str(exc)[:2000],
            ), db_job)
            if latest_job:
                _db_try(lambda: _public_db.create_job_event(latest_job, "facebook.job.failed", str(exc)[:1000], {"error": str(exc)}), None)
                delivery_uid = _public_create_webhook_delivery_for_job({}, latest_job, "facebook.job.failed")
                if delivery_uid:
                    _public_enqueue_webhook_delivery(delivery_uid)
            return _public_response(
                {"job_id": job_uid, "status": "failed", "delivery_uid": delivery_uid},
                str(exc)[:500],
                500,
                {"code": exc.__class__.__name__},
            )

    try:
        with _public_engine_lock:
            state = _public_engine_state
            job = state["jobs"].get(job_uid)
            if not job:
                return _public_response({}, "Job tidak ditemukan", 404, {"code": "not_found"})
            if job.get("status") == "cancelled":
                return _public_response({"job_id": job_uid, "status": "cancelled"}, "Job already cancelled", 409, {"code": "cancelled"})
            job.update({
                "status": "running",
                "locked_by": worker_id,
                "locked_at": _public_now(),
                "started_at": job.get("started_at") or _public_now(),
                "progress_total": 1,
                "progress_percentage": 10,
                "progress_message": "BullMQ worker started job",
            })
            _public_save_state(state)

        actor_result = _public_actor_result(
            job["actor"],
            job.get("params", {}),
            job.get("requested_fields", []),
        )

        with _public_engine_lock:
            state = _public_engine_state
            job = state["jobs"].get(job_uid)
            if not job:
                return _public_response({}, "Job hilang saat execute", 404, {"code": "not_found"})
            state["results"][job_uid] = {
                "result_uid": "fb_res_" + uuid.uuid4().hex[:16],
                "job_id": job_uid,
                "client_uid": job["client_uid"],
                "actor": job["actor"],
                "raw_result": actor_result["raw_result"],
                "mapped_result": actor_result["mapped_result"],
                "summary": actor_result["summary"],
                "item_count": actor_result["item_count"],
                "created_at": _public_now(),
            }
            job.update({
                "status": "completed",
                "progress_current": 1,
                "progress_total": 1,
                "progress_percentage": 100,
                "progress_message": "Job completed",
                "finished_at": _public_now(),
                "error_code": None,
                "error_message": None,
            })
            delivery_uid = _public_create_webhook_delivery_for_job(state, job, "facebook.job.completed")
            _public_save_state(state)
        if delivery_uid:
            _public_enqueue_webhook_delivery(delivery_uid)
        return _public_response({"job_id": job_uid, "status": "completed", "delivery_uid": delivery_uid}, "Facebook job executed")
    except Exception as exc:
        with _public_engine_lock:
            state = _public_engine_state
            job = state["jobs"].get(job_uid)
            if job:
                job.update({
                    "status": "failed",
                    "finished_at": _public_now(),
                    "progress_message": "Job failed",
                    "error_code": exc.__class__.__name__,
                    "error_message": str(exc)[:2000],
                })
                delivery_uid = _public_create_webhook_delivery_for_job(state, job, "facebook.job.failed")
                _public_save_state(state)
        if delivery_uid:
            _public_enqueue_webhook_delivery(delivery_uid)
        return _public_response(
            {"job_id": job_uid, "status": "failed", "delivery_uid": delivery_uid},
            str(exc)[:500],
            500,
            {"code": exc.__class__.__name__},
        )


@app.route("/api/v1/internal/facebook/webhook-deliveries/<delivery_uid>/deliver", methods=["POST"])
def internal_deliver_facebook_webhook(delivery_uid):
    ok, message = _public_dispatch_webhook_delivery(delivery_uid)
    return _public_response(
        {"delivery_uid": delivery_uid, "delivered": ok, "message": message},
        "Webhook delivery attempted",
        200 if ok else 409,
        None if ok else {"code": "delivery_failed"},
    )


@app.route("/api/v1/internal/facebook/maintenance/tick", methods=["POST"])
def internal_facebook_maintenance_tick():
    db_tick = _db_try(lambda: _public_db.maintenance_tick(), None)
    enqueued = []
    failed = []
    if db_tick:
        for delivery_uid in db_tick.get("due_deliveries", []):
            ok, message = _public_enqueue_webhook_delivery(delivery_uid)
            (enqueued if ok else failed).append({"delivery_uid": delivery_uid, "message": message})
        return _public_response({
            "postgres": db_tick,
            "enqueued": enqueued,
            "failed": failed,
            "webhook_dispatch_mode": PUBLIC_WEBHOOK_DISPATCH_MODE,
        }, "Facebook maintenance tick completed")
    return _public_response({
        "postgres": None,
        "enqueued": [],
        "failed": [],
        "message": "PostgreSQL unavailable; JSON fallback has no scheduled maintenance",
    }, "Facebook maintenance tick completed")


# ═══════════════════════════════════════════════════════════════════════════
# MAIN
# ═══════════════════════════════════════════════════════════════════════════

if __name__ == "__main__":
    print(Fore.CYAN + "=" * 65)
    print(Fore.CYAN + "  FACEBOOK SCRAPER API SERVER")
    print(Fore.CYAN + "  Post Comments + Profile + Growth Tracking")
    print(Fore.CYAN + "  + Hashtag & Trending Monitoring")
    print(Fore.CYAN + "  + Real-time Subprocess Output")
    print(Fore.CYAN + f"  Listening on http://{API_HOST}:{API_PORT}")
    print(Fore.CYAN + "=" * 65)

    try:
        from fb_cookie_injector import has_valid_session
        if has_valid_session():
            print(Fore.GREEN + "\n✅ Session Facebook valid — siap scraping!")
        else:
            print(Fore.YELLOW + "\n⚠️  Session belum ada.")
            print(Fore.YELLOW + "   Gunakan: python fb_session_manager.py")
    except Exception:
        print(Fore.YELLOW + "\n⚠️  fb_cookie_injector tidak ditemukan")

    print(Fore.YELLOW + "\n⚡ Server ready!\n")

    try:
        app.run(
            host=API_HOST,
            port=API_PORT,
            debug=DEBUG_MODE,
            threaded=False,
            use_reloader=False,
        )
    finally:
        print(Fore.YELLOW + "\n🧹 Server shutting down...")
