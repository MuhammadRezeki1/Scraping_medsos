"""
search_scraper.py — Instagram Search Engine V3

Perubahan dari V2:
  ─ Urutan strategy dibalik: GraphQL FIRST → CDP Direct → REST
    (GraphQL + CDP lebih reliable untuk hashtag populer Indonesia)
  ─ Cursor-based pagination penuh di GraphQL (bisa ambil ratusan post)
  ─ CDP pagination juga diperbaiki (loop sampai max_posts)
  ─ _collect_hashtag_posts sekarang bisa ambil unlimited dengan cursor loop
  ─ Worker deep search di search_checkpoint.py diupgrade:
      • per-hashtag bisa ambil ratusan post (bukan dibatasi 1 halaman)
      • retry otomatis kalau strategy 1 gagal
  ─ Semua infrastructure tetap sama dgn scraper_post.py V16
"""

import os
import re
import json
import math
import time
import random
import traceback
import requests
from datetime import datetime, timezone
from typing import List, Dict, Optional, Tuple
from urllib.parse import quote
from zoneinfo import ZoneInfo

from dotenv import load_dotenv
from colorama import Fore, init
from playwright.sync_api import sync_playwright, Page, BrowserContext

from cookie_injector import inject_cookies_sync, has_valid_session
from ig_fast_config import (
    FAST_SEARCH,
    after_nav_sleep,
    goto_timeout_ms,
    goto_wait_until,
    homepage_sleep,
    page_gap_sleep,
    rate_limit_wait,
    profile_nav_sleep,
)
from profile_scraper import InstagramProfileScraper
from instagram_intelligence import (
    SourceRegistry,
    keyword_expansion,
    log_candidate_pipeline,
    normalize_text,
    process_candidate_pipeline,
    rank_candidates,
    validate_and_rank,
)

init(autoreset=True)
load_dotenv()

# ── CONFIG ─────────────────────────────────────────────────────────────────
HEADLESS    = os.getenv("HEADLESS", "true").lower() == "true"
PROXY       = os.getenv("PROXY", "")
PROFILE_DIR = os.getenv("SEARCH_PROFILE_DIR", "chrome_profile_search")
CHROME_PROFILE = os.path.join(os.getcwd(), PROFILE_DIR)

OUTPUT_DIR = "output"
os.makedirs(OUTPUT_DIR, exist_ok=True)
os.makedirs(CHROME_PROFILE, exist_ok=True)

IG_APP_ID = "936619743392459"

DEFAULT_PRIORITY_MEDIA_ACCOUNTS = [
    "detikcom", "kompascom", "cnnindonesia", "tempodotco",
    "tvonenews", "metrotv", "liputan6", "kompastv", "beritasatu",
    "antara.news", "infobmkg", "kemenkomdigi", "sekretariat.kabinet",
    "kemhanri", "puspentni", "kumparan", "cnbcindonesia", "bisniscom",
    "kontannews", "republikaonline", "sindonews", "idx_channel",
]

OFFICIAL_PROFILE_ALIASES = {
    "antara.news": "antaranewscom",
    "kumparan": "kumparancom",
}


def _env_list(name: str, fallback: List[str]) -> List[str]:
    raw = os.getenv(name, "")
    values = [item.strip().lower().lstrip("@") for item in raw.split(",") if item.strip()]
    return values or fallback


configured_media_accounts = set(
    _env_list("INSTAGRAM_PRIORITY_MEDIA_ACCOUNTS", DEFAULT_PRIORITY_MEDIA_ACCOUNTS)
)
PRIORITY_MEDIA_ACCOUNTS = (
    configured_media_accounts & set(DEFAULT_PRIORITY_MEDIA_ACCOUNTS)
) or set(DEFAULT_PRIORITY_MEDIA_ACCOUNTS)
SOURCE_REGISTRY = SourceRegistry(allowed_usernames=PRIORITY_MEDIA_ACCOUNTS)

# ── GraphQL query hashes untuk hashtag ────────────────────────────────────
# Coba beberapa hash — IG kadang rotate
HASHTAG_GQL_HASHES = [
    "174a5243287c5f3a7de741089750ab3b",   # edge_hashtag_to_media (primary)
    "ded47faa9a1aaded10161a2ff32abb6b",   # fallback
    "9b498c08113f1e09617a1703c22b2f32",   # v2 fallback
]

# ── RATE LIMIT CONFIG ──────────────────────────────────────────────────────
RATE_LIMIT_WAIT_DEFAULT  = rate_limit_wait(60)
RATE_LIMIT_WAIT_EXTENDED = rate_limit_wait(90)
MAX_RETRIES              = 3
RETRY_BASE_DELAY         = 2.0


def parse_search_grid_cards(cards: List[Dict], limit: int) -> List[Dict]:
    """Convert Instagram's current keyword-search grid into canonical posts."""
    posts: List[Dict] = []
    seen: set = set()
    for card in cards:
        if not isinstance(card, dict):
            continue
        href = str(card.get("href") or "").strip()
        match = re.search(r"/(p|reel|reels)/([^/?#]+)", href, re.IGNORECASE)
        if not match:
            continue
        shortcode = match.group(2)
        if shortcode in seen:
            continue
        seen.add(shortcode)
        alt = str(card.get("alt") or card.get("label") or "").strip()
        taken_at_iso = ""
        taken_at = 0
        date_match = re.search(
            r"\bon\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4})\b",
            alt,
        )
        if date_match:
            try:
                parsed = datetime.strptime(date_match.group(1), "%B %d, %Y").replace(
                    tzinfo=timezone.utc
                )
                taken_at = int(parsed.timestamp())
                taken_at_iso = parsed.isoformat()
            except ValueError:
                pass
        canonical_kind = "reel" if match.group(1).lower().startswith("reel") else "p"
        posts.append({
            "media_id": shortcode,
            "post_id": shortcode,
            "shortcode": shortcode,
            "url": f"https://www.instagram.com/{canonical_kind}/{shortcode}/",
            "caption": alt,
            "thumbnail_url": str(card.get("src") or "").strip(),
            "owner_username": "",
            "media_type": "VIDEO" if canonical_kind == "reel" else "PHOTO",
            "is_video": canonical_kind == "reel",
            "taken_at": taken_at,
            "taken_at_iso": taken_at_iso,
            "like_count": 0,
            "comment_count": 0,
            "view_count": 0,
            "play_count": 0,
            "source": "search_grid",
            "rank": len(posts) + 1,
        })
        if len(posts) >= max(1, limit):
            break
    return posts


class InstagramSearchScraper:

    def __init__(self):
        self.playwright  = None
        self.context: Optional[BrowserContext] = None
        self.page:    Optional[Page]           = None
        self.session: Optional[requests.Session] = None
        self.session_blocked_reason: Optional[str] = None
        self.source_scan_stats: List[Dict] = []
        self.profile_recovery_attempted = False
        os.makedirs(CHROME_PROFILE, exist_ok=True)
        if has_valid_session():
            print(Fore.GREEN + "🍪 Search: login via cookie session")
        else:
            print(Fore.YELLOW + "⚠️  Search: belum ada cookie session — search butuh login.")

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    # ════════════════════════════════════════════════════════════
    # REQUIRE GUARDS
    # ════════════════════════════════════════════════════════════

    def _require_page(self) -> Page:
        if self.page is None:
            raise RuntimeError("Browser belum di-inisialisasi.")
        return self.page

    def _require_context(self) -> BrowserContext:
        if self.context is None:
            raise RuntimeError("Context belum dibuat.")
        return self.context

    def _require_session(self) -> requests.Session:
        if self.session is None:
            raise RuntimeError("Session belum dibuat.")
        return self.session

    # ════════════════════════════════════════════════════════════
    # BROWSER SETUP — identik dgn scraper_post.py V16
    # ════════════════════════════════════════════════════════════

    def _build_context(self) -> BrowserContext:
        self.playwright = sync_playwright().start()

        args = [
            "--disable-blink-features=AutomationControlled",
            "--disable-notifications",
            "--no-sandbox",
            "--mute-audio",
            "--disable-infobars",
            "--disable-background-timer-throttling",
            "--disable-backgrounding-occluded-windows",
            "--disable-renderer-backgrounding",
            "--disable-features=IsolateOrigins,site-per-process",
        ]
        if PROXY:
            args.append(f"--proxy-server={PROXY}")

        stealth_script = r"""
            Object.defineProperty(navigator, 'webdriver', {get: () => undefined});
            Object.defineProperty(navigator, 'plugins', {get: () => [1, 2, 3, 4, 5]});
            window.chrome = { runtime: {} };
            Object.defineProperty(navigator, 'languages', {get: () => ['en-US', 'en']});
            Object.defineProperty(navigator, 'deviceMemory', {get: () => 8});
            Object.defineProperty(navigator, 'hardwareConcurrency', {get: () => 4});
            delete navigator.__proto__.webdriver;
            const originalQuery = window.navigator.permissions.query;
            window.navigator.permissions.query = (parameters) => (
                parameters.name === 'notifications'
                    ? Promise.resolve({state: Notification.permission})
                    : originalQuery(parameters)
            );
        """

        context = self.playwright.chromium.launch_persistent_context(
            CHROME_PROFILE,
            headless=HEADLESS,
            args=args,
            viewport=(
                {"width": 1920, "height": 1080} if not HEADLESS
                else {"width": 1366, "height": 768}
            ),
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36"
            ),
            locale="en-US",
            timezone_id="Asia/Jakarta",
            bypass_csp=True,
            java_script_enabled=True,
        )
        context.on("page", lambda page: page.add_init_script(stealth_script))

        try:
            if has_valid_session():
                n = inject_cookies_sync(context)
                print(Fore.GREEN + f"🍪 Inject {n} cookies ke profil search")
        except Exception as e:
            print(Fore.YELLOW + f"⚠️  Cookie inject dilewati: {e}")

        return context

    def initialize_browser(self):
        if self.context:
            return
        print(Fore.CYAN + "\n🌐 Membuka browser (Playwright) untuk SEARCH...")
        self.context = self._build_context()
        self.page = (
            self.context.pages[0] if self.context.pages
            else self.context.new_page()
        )
        page = self.page

        def block_heavy_resources(route):
            rt  = route.request.resource_type
            url = route.request.url.lower()
            try:
                post_data = route.request.post_data or ""
            except (UnicodeDecodeError, ValueError):
                post_data = ""

            if (
                "/graphql/query" in url
                and "PolarisProfilePostsQuery" in post_data
            ):
                route.continue_(url="https://www.instagram.com/api/graphql")
                return

            if rt in ("image", "media", "font"):
                if "favicon" in url or "icon" in url:
                    route.continue_()
                else:
                    route.abort()
            else:
                route.continue_()

        page.route("**/*", block_heavy_resources)
        try:
            page.goto(
                "https://www.instagram.com/",
                wait_until=goto_wait_until(),
                timeout=goto_timeout_ms(),
            )
        except Exception as error:
            recoverable = "ERR_CONNECTION_REFUSED" in str(error)
            if recoverable and not self.profile_recovery_attempted:
                self.profile_recovery_attempted = True
                self.close()
                failed_profile = f"{CHROME_PROFILE}.failed-{int(time.time())}"
                if os.path.isdir(CHROME_PROFILE):
                    os.replace(CHROME_PROFILE, failed_profile)
                os.makedirs(CHROME_PROFILE, exist_ok=True)
                print(
                    Fore.YELLOW
                    + f"Search profile moved to {failed_profile}; retrying with a clean profile."
                )
                return self.initialize_browser()
            raise
        time.sleep(homepage_sleep())
        self._close_popups()

        if "login" in page.url:
            print(Fore.RED + "❌ Session expired. Jalankan login_helper_playwright.py.")
            self.close()
            raise RuntimeError("Redirect ke login — session expired.")
        print(Fore.GREEN + "✅ Browser siap (LOGGED IN)")

    def _close_popups(self):
        page = self._require_page()
        for selector in [
            "text=Not Now", "text=Sekarang tidak", "text=Cancel",
            "text=Batal", "text=Turn Off", "text=Save Info",
            "button:has-text('Not Now')",
        ]:
            try:
                if page.locator(selector).count() > 0:
                    page.locator(selector).first.click(timeout=2000)
                    time.sleep(0.8)
            except Exception:
                pass

    def close(self):
        try:
            if self.session:
                self.session.close()
                self.session = None
            if self.context:
                self.context.close()
                self.context = None
            if self.playwright:
                self.playwright.stop()
                self.playwright = None
        except Exception:
            pass

    # ════════════════════════════════════════════════════════════
    # REQUESTS SESSION — identik dgn scraper_post.py V16
    # ════════════════════════════════════════════════════════════

    def _build_requests_session(self) -> requests.Session:
        sess    = requests.Session()
        context = self._require_context()
        cookies = context.cookies()
        for cookie in cookies:
            name, value = cookie.get("name"), cookie.get("value")
            if name and value is not None:
                sess.cookies.set(name, value, domain=cookie.get("domain", ".instagram.com"))
        csrf = next(
            (c.get("value", "") for c in cookies if c.get("name") == "csrftoken"), ""
        )
        sess.headers.update({
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36"
            ),
            "Accept":           "*/*",
            "Accept-Language":  "en-US,en;q=0.9",
            "X-IG-App-ID":      IG_APP_ID,
            "X-ASBD-ID":        "129477",
            "X-IG-WWW-Claim":   "0",
            "X-CSRFToken":      csrf,
            "X-Requested-With": "XMLHttpRequest",
            "Sec-Fetch-Dest":   "empty",
            "Sec-Fetch-Mode":   "cors",
            "Sec-Fetch-Site":   "same-origin",
            "Referer":          "https://www.instagram.com/",
            "Origin":           "https://www.instagram.com",
        })
        return sess

    def _ensure_ready(self):
        self.initialize_browser()
        if self.session is None:
            self.session = self._build_requests_session()

    # ════════════════════════════════════════════════════════════
    # LOW-LEVEL HTTP HELPERS
    # ════════════════════════════════════════════════════════════

    def _cdp_get(self, path: str) -> Tuple[Optional[dict], int]:
        page = self._require_page()
        try:
            result = page.evaluate(r"""async (path) => {
                try {
                    const csrf = (document.cookie.match(/csrftoken=([^;]+)/) || [])[1] || '';
                    const resp = await fetch(path, {
                        method: 'GET', credentials: 'include',
                        headers: {
                            'X-IG-App-ID': '936619743392459',
                            'X-ASBD-ID': '129477',
                            'X-IG-WWW-Claim': '0',
                            'X-CSRFToken': csrf,
                            'X-Requested-With': 'XMLHttpRequest',
                            'Accept': '*/*',
                        },
                    });
                    let data = null;
                    try { data = await resp.json(); } catch (e) {}
                    return {
                        ok: resp.ok,
                        status: resp.status,
                        data: data,
                        redirected: resp.redirected,
                        url: resp.url,
                    };
                } catch (e) {
                    return { ok: false, status: 0, error: e.toString() };
                }
            }""", path)
            if not result:
                return None, 0
            self._detect_session_block(
                int(result.get("status", 0) or 0),
                result.get("data"),
                result.get("url"),
            )
            return result.get("data"), int(result.get("status", 0) or 0)
        except Exception as e:
            print(Fore.YELLOW + f"   ⚠️  CDP GET error: {e}")
            return None, 0

    def _cdp_post_form(self, path: str, form: dict) -> Tuple[Optional[dict], int]:
        page = self._require_page()
        try:
            result = page.evaluate(r"""async (args) => {
                const { path, form } = args;
                try {
                    const csrf = (document.cookie.match(/csrftoken=([^;]+)/) || [])[1] || '';
                    const body = new URLSearchParams(form).toString();
                    const resp = await fetch(path, {
                        method: 'POST', credentials: 'include',
                        headers: {
                            'X-IG-App-ID': '936619743392459',
                            'X-ASBD-ID': '129477',
                            'X-IG-WWW-Claim': '0',
                            'X-CSRFToken': csrf,
                            'X-Requested-With': 'XMLHttpRequest',
                            'Content-Type': 'application/x-www-form-urlencoded',
                            'Accept': '*/*',
                        },
                        body: body,
                    });
                    let data = null;
                    try { data = await resp.json(); } catch (e) {}
                    return {
                        ok: resp.ok,
                        status: resp.status,
                        data: data,
                        redirected: resp.redirected,
                        url: resp.url,
                    };
                } catch (e) {
                    return { ok: false, status: 0, error: e.toString() };
                }
            }""", {"path": path, "form": {k: str(v) for k, v in form.items()}})
            if not result:
                return None, 0
            self._detect_session_block(
                int(result.get("status", 0) or 0),
                result.get("data"),
                result.get("url"),
            )
            return result.get("data"), int(result.get("status", 0) or 0)
        except Exception as e:
            print(Fore.YELLOW + f"   ⚠️  CDP POST error: {e}")
            return None, 0

    def _sess_get(self, url: str, params: Optional[dict] = None) -> Tuple[Optional[dict], int]:
        try:
            resp = self._require_session().get(
                url,
                params=params,
                timeout=20,
                allow_redirects=False,
            )
            payload = None
            if "json" in resp.headers.get("content-type", ""):
                payload = resp.json()
            self._detect_session_block(
                resp.status_code,
                payload,
                resp.headers.get("location") or resp.url,
            )
            if resp.status_code != 200:
                return None, resp.status_code
            if payload is None:
                return None, resp.status_code
            return payload, resp.status_code
        except Exception as e:
            print(Fore.YELLOW + f"   ⚠️  requests GET error: {e}")
            return None, 0

    def _sess_post(self, url: str, data: Optional[dict] = None) -> Tuple[Optional[dict], int]:
        try:
            resp = self._require_session().post(
                url,
                data=data,
                timeout=20,
                allow_redirects=False,
            )
            payload = None
            if "json" in resp.headers.get("content-type", ""):
                payload = resp.json()
            self._detect_session_block(
                resp.status_code,
                payload,
                resp.headers.get("location") or resp.url,
            )
            if resp.status_code != 200:
                return None, resp.status_code
            if payload is None:
                return None, resp.status_code
            return payload, resp.status_code
        except Exception as e:
            print(Fore.YELLOW + f"   ⚠️  requests POST error: {e}")
            return None, 0

    def _detect_session_block(
        self,
        status_code: int,
        payload: Optional[dict],
        response_url: Optional[str],
    ) -> None:
        url = str(response_url or "").lower()
        message = str((payload or {}).get("message") or "").lower()
        feedback_required = bool((payload or {}).get("feedback_required"))
        if (
            "auth_platform" in url
            or "recaptcha" in url
            or feedback_required
            or message in {"feedback_required", "challenge_required", "checkpoint_required"}
        ):
            self.session_blocked_reason = (
                "Instagram meminta verifikasi keamanan pada akun/session. "
                "Buka Instagram secara normal, selesaikan challenge, lalu perbarui cookies session."
            )
        elif status_code in {401, 403} and not self.session_blocked_reason:
            self.session_blocked_reason = (
                "Session Instagram ditolak. Perbarui cookies dari akun Instagram yang masih aktif."
            )

    def _api_get_robust(
        self,
        path: str,
        retries: int = MAX_RETRIES,
        rate_limit_wait: int = RATE_LIMIT_WAIT_DEFAULT,
    ) -> Optional[dict]:
        url = (
            f"https://www.instagram.com{path}"
            if path.startswith("/") else path
        )
        for attempt in range(retries + 1):
            data, status = self._cdp_get(path)
            if self.session_blocked_reason:
                return None
            if status == 429:
                print(Fore.YELLOW + f"   ⚠️  429 (CDP), tunggu {rate_limit_wait}s...")
                time.sleep(rate_limit_wait)
                continue
            if data is not None:
                return data

            rdata, rstatus = self._sess_get(url)
            if self.session_blocked_reason:
                return None
            if rstatus == 429:
                print(Fore.YELLOW + f"   ⚠️  429 (REST), tunggu {rate_limit_wait}s...")
                time.sleep(rate_limit_wait)
                continue
            if rdata is not None:
                return rdata

            if attempt < retries:
                wait = RETRY_BASE_DELAY * (2 ** attempt) + random.uniform(0, 1)
                print(Fore.YELLOW + f"   ↩️  Retry {attempt+1}/{retries} ({wait:.1f}s)...")
                time.sleep(wait)
        return None

    def _api_post_robust(
        self,
        path: str,
        form: dict,
        retries: int = MAX_RETRIES,
        rate_limit_wait: int = RATE_LIMIT_WAIT_DEFAULT,
    ) -> Optional[dict]:
        url = (
            f"https://www.instagram.com{path}"
            if path.startswith("/") else path
        )
        for attempt in range(retries + 1):
            data, status = self._cdp_post_form(path, form)
            if self.session_blocked_reason:
                return None
            if status == 429:
                print(Fore.YELLOW + f"   ⚠️  429 (CDP POST), tunggu {rate_limit_wait}s...")
                time.sleep(rate_limit_wait)
                continue
            if data is not None:
                return data

            rdata, rstatus = self._sess_post(url, form)
            if self.session_blocked_reason:
                return None
            if rstatus == 429:
                print(Fore.YELLOW + f"   ⚠️  429 (REST POST), tunggu {rate_limit_wait}s...")
                time.sleep(rate_limit_wait)
                continue
            if rdata is not None:
                return rdata

            if attempt < retries:
                wait = RETRY_BASE_DELAY * (2 ** attempt) + random.uniform(0, 1)
                print(Fore.YELLOW + f"   ↩️  Retry {attempt+1}/{retries} ({wait:.1f}s)...")
                time.sleep(wait)
        return None

    # ════════════════════════════════════════════════════════════
    # STRATEGY 1: GraphQL — CURSOR-BASED PAGINATION PENUH
    # Ini yang paling reliable untuk hashtag Indonesia
    # ════════════════════════════════════════════════════════════

    def _fetch_hashtag_via_graphql(
        self,
        tag: str,
        max_posts: int,
        rate_limit_wait: int = RATE_LIMIT_WAIT_DEFAULT,
    ) -> Tuple[List[Dict], int]:
        """
        Ambil posts via GraphQL dengan cursor pagination penuh.
        Bisa ambil ratusan/ribuan post asalkan IG tidak rate-limit.
        Return (posts_list, total_count_from_ig).
        """
        all_posts: List[Dict] = []
        seen: set = set()
        total_count = 0

        print(Fore.CYAN + f"   📡 [GraphQL] #{tag} max_posts={max_posts}")

        for query_hash in HASHTAG_GQL_HASHES:
            if all_posts:
                break   # sudah dapat dari hash pertama

            end_cursor: Optional[str] = None
            page_num = 0
            max_pages = min(200, (max_posts // 10) + 5)

            while len(all_posts) < max_posts and page_num < max_pages:
                page_num += 1
                variables = {
                    "tag_name": tag,
                    "first":    min(50, max_posts - len(all_posts)),
                    "show_ranked_hashtag_media_viewer": True,
                }
                if end_cursor:
                    variables["after"] = end_cursor

                path = (
                    f"/graphql/query/"
                    f"?query_hash={query_hash}"
                    f"&variables={quote(json.dumps(variables))}"
                )

                data = None
                for attempt in range(MAX_RETRIES + 1):
                    d, status = self._cdp_get(path)
                    if status == 429:
                        print(Fore.YELLOW + f"   ⚠️  429 GraphQL CDP, tunggu {rate_limit_wait}s...")
                        time.sleep(rate_limit_wait)
                        continue
                    if d is not None:
                        data = d
                        break
                    # Fallback requests
                    d2, s2 = self._sess_get(f"https://www.instagram.com{path}")
                    if s2 == 429:
                        print(Fore.YELLOW + f"   ⚠️  429 GraphQL REST, tunggu {rate_limit_wait}s...")
                        time.sleep(rate_limit_wait)
                        continue
                    if d2 is not None:
                        data = d2
                        break
                    if attempt < MAX_RETRIES:
                        time.sleep(RETRY_BASE_DELAY * (2 ** attempt))

                if not data:
                    print(Fore.YELLOW + f"   ⚠️  GraphQL no data (hash={query_hash[:8]}...)")
                    break

                if data.get("status") == "fail":
                    print(Fore.YELLOW + f"   ⚠️  GraphQL fail: {data.get('message','')}")
                    break

                # Navigasi struktur
                ht = (
                    data.get("data", {}).get("hashtag", {})
                    or data.get("data", {}).get("hashtag_edge", {})
                )
                if not ht:
                    break

                if not total_count:
                    total_count = int(
                        ht.get("edge_hashtag_to_media", {}).get("count", 0) or 0
                    )

                added = 0
                page_info: Dict = {}

                # Ambil dari top_posts + recent (gabung, dedup via seen)
                for edge_key in (
                    "edge_hashtag_to_top_posts",
                    "edge_hashtag_to_media",
                    "edge_hashtag_to_top_posts_for_featured_media",
                ):
                    edge = ht.get(edge_key, {})
                    if not edge.get("edges"):
                        continue
                    if edge_key == "edge_hashtag_to_media":
                        page_info = edge.get("page_info", {})

                    for e in edge.get("edges", []):
                        node = e.get("node", {})
                        if not node:
                            continue
                        parsed = self._parse_media_graphql(
                            node, f"graphql_{edge_key}", len(all_posts) + 1
                        )
                        if not parsed:
                            continue
                        key = parsed["media_id"] or parsed["shortcode"]
                        if key in seen:
                            continue
                        seen.add(key)
                        all_posts.append(parsed)
                        added += 1
                        if len(all_posts) >= max_posts:
                            break
                    if len(all_posts) >= max_posts:
                        break

                print(Fore.CYAN + f"   📡 GraphQL page {page_num}: +{added} (total {len(all_posts)})")

                if not page_info.get("has_next_page"):
                    print(Fore.GREEN + f"   ✅ GraphQL: halaman terakhir ({len(all_posts)} posts)")
                    break
                end_cursor = page_info.get("end_cursor")
                if not end_cursor:
                    break

                delay = random.uniform(2.0, 4.0)
                time.sleep(delay)

        return all_posts, total_count

    # ════════════════════════════════════════════════════════════
    # STRATEGY 2: CDP Direct — in-browser POST ke sections API
    # Reliable karena pakai cookie session browser langsung
    # ════════════════════════════════════════════════════════════

    def _fetch_hashtag_via_cdp(
        self,
        tag: str,
        max_posts: int,
        rate_limit_wait: int = RATE_LIMIT_WAIT_DEFAULT,
    ) -> List[Dict]:
        """
        Ambil posts via CDP in-browser fetch.
        Loop sampai max_posts atau habis.
        """
        page = self._require_page()
        all_posts: List[Dict] = []
        seen: set = set()

        print(Fore.CYAN + f"   📡 [CDP Direct] #{tag} max_posts={max_posts}")

        def _fetch_page(tab: str, max_id: Optional[str], page_num: int):
            return page.evaluate(r"""async (params) => {
                const { tag, maxId, pageNum, tab } = params;
                try {
                    const csrf = (document.cookie.match(/csrftoken=([^;]+)/) || [])[1] || '';
                    const body = new URLSearchParams({
                        include_persistent: '0',
                        page: String(pageNum),
                        surface: 'grid',
                        tab: tab,
                        ...(maxId ? { max_id: maxId } : {}),
                    }).toString();
                    const resp = await fetch(
                        `/api/v1/tags/${encodeURIComponent(tag)}/sections/`, {
                        method: 'POST', credentials: 'include',
                        headers: {
                            'X-IG-App-ID': '936619743392459',
                            'X-ASBD-ID': '129477',
                            'X-IG-WWW-Claim': '0',
                            'X-CSRFToken': csrf,
                            'X-Requested-With': 'XMLHttpRequest',
                            'Content-Type': 'application/x-www-form-urlencoded',
                            'Accept': '*/*',
                        },
                        body: body,
                    });
                    let data = null;
                    try { data = await resp.json(); } catch (e) {}
                    return {
                        ok: resp.ok && data !== null,
                        status: resp.status,
                        data: data,
                        redirected: resp.redirected,
                        url: resp.url,
                    };
                } catch (e) {
                    return { ok: false, error: e.toString() };
                }
            }""", {"tag": tag, "maxId": max_id, "pageNum": page_num, "tab": tab})

        def _ingest(sec: dict) -> int:
            added = 0
            for media in self._extract_medias_from_sections(sec.get("sections", [])):
                parsed = self._parse_media(media, "cdp_direct", len(all_posts) + 1)
                if not parsed:
                    continue
                key = parsed["media_id"] or parsed["shortcode"]
                if not key or key in seen:
                    continue
                seen.add(key)
                all_posts.append(parsed)
                added += 1
                if len(all_posts) >= max_posts:
                    break
            return added

        # ── Tab 'top' dulu: reels (one_by_two_item.clips) banyak muncul di sini ──
        next_max_id: Optional[str] = None
        for page_num in range(1, 4):
            if len(all_posts) >= max_posts:
                break
            try:
                result = _fetch_page("top", next_max_id, page_num)
                if not result or not result.get("ok"):
                    if result:
                        self._detect_session_block(
                            int(result.get("status", 0) or 0),
                            result.get("data"),
                            result.get("url"),
                        )
                    break
                self._detect_session_block(
                    int(result.get("status", 0) or 0),
                    result.get("data"),
                    result.get("url"),
                )
                if self.session_blocked_reason:
                    break
                if result.get("status") == 429:
                    print(Fore.YELLOW + f"   ⚠️  429 CDP top, tunggu {rate_limit_wait}s...")
                    time.sleep(rate_limit_wait)
                    continue
                sec = result.get("data") or {}
                added = _ingest(sec)
                print(Fore.CYAN + f"   📡 CDP top page {page_num}: +{added} (total {len(all_posts)})")
                next_max_id = sec.get("next_max_id")
                if added == 0 or not next_max_id or not bool(sec.get("more_available", False)):
                    break
                time.sleep(page_gap_sleep())
            except Exception as e:
                print(Fore.RED + f"   ❌ CDP top error: {e}")
                break

        # ── Tab 'recent': feed terbaru (foto/video/reel inline) ──
        next_max_id = None
        page_num = 0
        max_pages = min(100, (max_posts // 8) + 5)
        while len(all_posts) < max_posts and page_num < max_pages:
            page_num += 1
            try:
                result = _fetch_page("recent", next_max_id, page_num)
                if not result or not result.get("ok"):
                    if result:
                        self._detect_session_block(
                            int(result.get("status", 0) or 0),
                            result.get("data"),
                            result.get("url"),
                        )
                    break
                self._detect_session_block(
                    int(result.get("status", 0) or 0),
                    result.get("data"),
                    result.get("url"),
                )
                if self.session_blocked_reason:
                    break
                if result.get("status") == 429:
                    print(Fore.YELLOW + f"   ⚠️  429 CDP recent, tunggu {rate_limit_wait}s...")
                    time.sleep(rate_limit_wait)
                    continue

                sec   = result.get("data") or {}
                added = _ingest(sec)
                print(Fore.CYAN + f"   📡 CDP recent page {page_num}: +{added} (total {len(all_posts)})")
                next_max_id = sec.get("next_max_id")
                more        = bool(sec.get("more_available", False))
                if added == 0 or not next_max_id or not more:
                    break

                time.sleep(page_gap_sleep())

            except Exception as e:
                print(Fore.RED + f"   ❌ CDP recent error: {e}")
                break

        return all_posts

    # ════════════════════════════════════════════════════════════
    # STRATEGY 3: REST /api/v1/tags/ — fallback terakhir
    # ════════════════════════════════════════════════════════════

    def _fetch_hashtag_via_rest(
        self,
        tag: str,
        max_posts: int,
        include_top: bool,
        include_recent: bool,
        recent_pages: int,
        rate_limit_wait: int = RATE_LIMIT_WAIT_DEFAULT,
    ) -> Tuple[List[Dict], int, str]:
        info = self._api_get_robust(
            f"/api/v1/tags/web_info/?tag_name={quote(tag)}",
            rate_limit_wait=rate_limit_wait,
        )
        if not info or "data" not in info:
            return [], 0, ""

        d             = info.get("data", {}) or {}
        media_count   = int(d.get("media_count", 0) or 0)
        formatted     = d.get("formatted_media_count", "") or self._fmt_count(media_count)
        seen, posts   = set(), []
        top_c = rec_c = 0

        def _add(media: Dict, src: str) -> bool:
            nonlocal top_c, rec_c
            parsed = self._parse_media(media, src, len(posts) + 1)
            if not parsed:
                return False
            key = parsed["media_id"] or parsed["shortcode"]
            if not key or key in seen:
                return False
            seen.add(key)
            posts.append(parsed)
            if src == "top": top_c += 1
            else:            rec_c += 1
            return True

        if include_top:
            for media in self._extract_medias_from_sections(
                (d.get("top", {}) or {}).get("sections", [])
            ):
                if len(posts) >= max_posts:
                    break
                _add(media, "top")

        if include_recent and len(posts) < max_posts:
            recent         = d.get("recent", {}) or {}
            next_max_id    = recent.get("next_max_id")
            next_media_ids = recent.get("next_media_ids", []) or []
            more           = bool(recent.get("more_available", False))
            page_num       = 1

            for media in self._extract_medias_from_sections(recent.get("sections", [])):
                if len(posts) >= max_posts:
                    break
                _add(media, "recent")

            while more and next_max_id and page_num < recent_pages and len(posts) < max_posts:
                page_num += 1
                time.sleep(random.uniform(1.5, 3.2))
                form = {
                    "include_persistent": "0",
                    "max_id":   next_max_id or "",
                    "page":     str(page_num),
                    "surface":  "grid",
                    "tab":      "recent",
                }
                if next_media_ids:
                    form["next_media_ids"] = json.dumps(next_media_ids)

                sec = self._api_post_robust(
                    f"/api/v1/tags/{quote(tag)}/sections/",
                    form, rate_limit_wait=rate_limit_wait,
                )
                if not sec:
                    break
                added = 0
                for media in self._extract_medias_from_sections(sec.get("sections", [])):
                    if len(posts) >= max_posts:
                        break
                    if _add(media, "recent"):
                        added += 1
                print(Fore.CYAN + f"   📄 REST page {page_num}: +{added} (total {len(posts)})")
                more           = bool(sec.get("more_available", False))
                next_max_id    = sec.get("next_max_id")
                next_media_ids = sec.get("next_media_ids", []) or []
                if added == 0 or not next_max_id:
                    break

        return posts, media_count, formatted

    # ════════════════════════════════════════════════════════════
    # ORCHESTRATOR — CDP & REST dulu (punya info user/owner),
    # GraphQL terakhir sebagai fallback (owner sering hanya berisi id,
    # sehingga username/full_name kosong → "Unknown account").
    # ════════════════════════════════════════════════════════════

    @staticmethod
    def _has_owner_info(posts: List[Dict]) -> bool:
        return any((p.get("owner_username") or "").strip() for p in (posts or []))

    def _fetch_hashtag_via_search_grid(
        self,
        tag: str,
        max_posts: int,
        recent_pages: int,
    ) -> List[Dict]:
        """Fallback for Instagram's current /explore/search/keyword grid UI."""
        page = self._require_page()
        url = (
            "https://www.instagram.com/explore/search/keyword/?q="
            + quote(f"#{tag}", safe="")
        )
        try:
            page.goto(url, wait_until=goto_wait_until(), timeout=goto_timeout_ms())
            time.sleep(max(1.0, after_nav_sleep()))
            self._close_popups()
            cards: List[Dict] = []
            scroll_rounds = max(1, min(8, recent_pages))
            for round_index in range(scroll_rounds):
                cards = page.evaluate(r"""() => Array.from(
                    document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"]')
                ).map((anchor) => {
                    const image = anchor.querySelector('img');
                    return {
                        href: anchor.href || anchor.getAttribute('href') || '',
                        alt: image?.alt || anchor.getAttribute('aria-label') || anchor.innerText || '',
                        src: image?.currentSrc || image?.src || '',
                    };
                })""")
                posts = parse_search_grid_cards(cards, max_posts)
                if len(posts) >= max_posts or round_index + 1 >= scroll_rounds:
                    return posts
                page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
                time.sleep(page_gap_sleep())
            return parse_search_grid_cards(cards, max_posts)
        except Exception as error:
            print(Fore.YELLOW + f"   Search grid fallback error: {error}")
            return []

    def _collect_hashtag_posts(
        self,
        tag: str,
        max_posts: int,
        include_top: bool    = True,
        include_recent: bool = True,
        recent_pages: int    = 5,
        rate_limit_wait: int = RATE_LIMIT_WAIT_DEFAULT,
    ) -> Dict:
        out: Dict = {
            "posts": [], "media_count": 0, "formatted_media_count": "",
            "top_count": 0, "recent_count": 0, "method": "", "error": None,
        }

        # ── Strategy 1: CDP Direct (in-browser, session-authed → owner lengkap)
        print(Fore.CYAN + f"\n   📡 [Strategy 1] CDP Direct (#{tag})")
        try:
            cdp_posts = self._fetch_hashtag_via_cdp(tag, max_posts, rate_limit_wait)
        except Exception as e:
            print(Fore.RED + f"   ❌ CDP Direct error: {e}")
            cdp_posts = []
        if cdp_posts:
            out["posts"]        = cdp_posts[:max_posts]
            out["recent_count"] = len(cdp_posts)
            out["method"]       = "cdp_direct"
            print(Fore.GREEN + f"   ✅ CDP Direct: {len(out['posts'])} posts")
            return out

        if self.session_blocked_reason:
            out["error"] = "session_challenged"
            return out

        print(Fore.YELLOW + "   ↩️  CDP kosong → coba REST...")

        # ── Strategy 2: REST /api/v1/tags/ (web_info → owner lengkap) ──
        print(Fore.CYAN + f"   📡 [Strategy 2] REST /api/v1/tags/ (#{tag})")
        try:
            rest_posts, mc, fmc = self._fetch_hashtag_via_rest(
                tag, max_posts, include_top, include_recent, recent_pages, rate_limit_wait,
            )
        except Exception as e:
            print(Fore.RED + f"   ❌ REST error: {e}")
            rest_posts, mc, fmc = [], 0, ""
        if rest_posts:
            out["posts"]                 = rest_posts[:max_posts]
            out["media_count"]           = mc
            out["formatted_media_count"] = fmc
            out["top_count"]             = sum(1 for p in rest_posts if p["source"] == "top")
            out["recent_count"]          = sum(1 for p in rest_posts if p["source"] != "top")
            out["method"]                = "rest"
            print(Fore.GREEN + f"   ✅ REST: {len(out['posts'])} posts")
            return out

        if self.session_blocked_reason:
            out["error"] = "session_challenged"
            return out

        print(Fore.YELLOW + "   ↩️  REST kosong → coba GraphQL (fallback)...")

        # ── Strategy 3: GraphQL (fallback; owner mungkin tanpa username) ──
        print(Fore.CYAN + f"   📡 [Strategy 3] GraphQL (#{tag})")
        gql_posts, gql_mc = self._fetch_hashtag_via_graphql(tag, max_posts, rate_limit_wait)
        if gql_posts:
            out["posts"]                 = gql_posts[:max_posts]
            out["media_count"]           = gql_mc
            out["formatted_media_count"] = self._fmt_count(gql_mc)
            out["top_count"]             = sum(1 for p in gql_posts if "top" in p.get("source", ""))
            out["recent_count"]          = sum(1 for p in gql_posts if "top" not in p.get("source", ""))
            out["method"]                = "graphql"
            print(Fore.GREEN + f"   ✅ GraphQL: {len(out['posts'])} posts")
            return out

        if self.session_blocked_reason:
            out["error"] = "session_challenged"
            return out

        print(Fore.RED + f"   ❌ Semua strategy gagal untuk #{tag}")
        grid_posts = self._fetch_hashtag_via_search_grid(tag, max_posts, recent_pages)
        if grid_posts:
            out["posts"] = grid_posts[:max_posts]
            out["recent_count"] = len(out["posts"])
            out["method"] = "search_grid"
            out["error"] = None
            return out
        out["error"] = "all_strategies_failed"
        return out

    # ════════════════════════════════════════════════════════════
    # TOPSEARCH — dengan retry + fallback
    # ════════════════════════════════════════════════════════════

    def _topsearch(self, query: str) -> Dict:
        out  = {"hashtags": [], "users": [], "places": []}
        path = (
            f"/api/v1/web/search/topsearch/"
            f"?context=blended&query={quote(query)}&include_reel=true"
        )
        data = self._api_get_robust(path)
        if not data:
            return out

        for h in (data.get("hashtags", []) or []):
            ht   = h.get("hashtag", {}) or {}
            name = ht.get("name", "")
            if not name:
                continue
            mc = int(ht.get("media_count", 0) or 0)
            out["hashtags"].append({
                "name":                   name,
                "media_count":            mc,
                "formatted_media_count":  self._fmt_count(mc),
                "id":                     str(ht.get("id", "")),
                "search_result_subtitle": ht.get("search_result_subtitle", ""),
            })

        for u in (data.get("users", []) or []):
            us = u.get("user", {}) or {}
            un = us.get("username", "")
            if not un:
                continue
            out["users"].append({
                "username":        un,
                "full_name":       us.get("full_name", ""),
                "profile_pic_url": us.get("profile_pic_url", ""),
                "is_verified":     bool(us.get("is_verified", False)),
                "is_private":      bool(us.get("is_private", False)),
                "follower_count":  int(us.get("follower_count", 0) or 0),
            })

        for p in (data.get("places", []) or []):
            pl  = p.get("place", {}) or {}
            loc = pl.get("location", {}) or {}
            nm  = loc.get("name", "") or pl.get("title", "")
            if not nm:
                continue
            out["places"].append({
                "name":    nm,
                "address": loc.get("address", ""),
                "city":    loc.get("city", ""),
            })

        return out

    @staticmethod
    def _media_priority_score(post: Dict) -> Tuple[int, int, int, int]:
        username = str(
            post.get("owner_username")
            or post.get("ownerUsername")
            or ""
        ).lower().lstrip("@")
        verified = bool(post.get("owner_is_verified") or post.get("ownerIsVerified"))
        priority = 2 if username in PRIORITY_MEDIA_ACCOUNTS else (1 if verified else 0)
        engagement = int(post.get("like_count", 0) or 0) + int(post.get("comment_count", 0) or 0)
        views = int(post.get("view_count", 0) or 0) + int(post.get("play_count", 0) or 0)
        return (priority, int(post.get("taken_at", 0) or 0), engagement, views)

    @staticmethod
    def _caption_matches_keyword(caption: str, keyword: str) -> bool:
        tokens = [token for token in re.split(r"\W+", keyword.lower()) if len(token) >= 3]
        if not tokens:
            return False
        lower_caption = caption.lower()
        return any(token in lower_caption for token in tokens)

    def _collect_priority_media_profile_posts(
        self,
        keyword: str,
        expanded_terms: List[str],
        seen: set,
        max_posts: int,
        date_from: Optional[str] = None,
        date_to: Optional[str] = None,
        allowed_usernames: Optional[set] = None,
    ) -> List[Dict]:
        posts: List[Dict] = []
        self.source_scan_stats = []
        profile = InstagramProfileScraper()
        # Reuse the active search browser. Starting a second Playwright Sync
        # runtime in the same worker raises an asyncio-loop error.
        profile.playwright = self.playwright
        profile.context = self.context
        profile.page = self.page
        try:
            max_sources = min(
                len(SOURCE_REGISTRY.usernames),
                int(os.getenv("INSTAGRAM_MAX_PRIORITY_SOURCES", "16")),
            )
            posts_per_source = max(
                12,
                min(200, int(os.getenv("INSTAGRAM_POSTS_PER_SOURCE", "60"))),
            )
            unavailable_streak = 0
            unavailable_limit = max(
                1,
                int(os.getenv("INSTAGRAM_PROFILE_UNAVAILABLE_LIMIT", "3")),
            )
            sources = [
                source for source in SOURCE_REGISTRY.prioritized(keyword)
                if allowed_usernames is None or source.username in allowed_usernames
            ]
            for source in sources[:max_sources]:
                if len(posts) >= max_posts:
                    break
                username = source.username
                profile_username = OFFICIAL_PROFILE_ALIASES.get(username, username)
                if profile_username in profile._unavailable_feed_profiles:
                    self.source_scan_stats.append({
                        "username": username,
                        "resolved_username": profile_username,
                        "status": "blacklisted_endpoint",
                        "fetched": 0,
                        "accepted": 0,
                        "error": "Feed endpoint unavailable earlier in this retrieval run",
                        "feed_accessible": False,
                        "latest_post_at": None,
                        "synchronized_at": datetime.now(timezone.utc).isoformat(),
                    })
                    continue
                profile.prime_profile_user(profile_username, source.user_id)
                try:
                    profile_result = profile.scrape_profile_posts(
                        profile_username,
                        date_from=date_from,
                        date_to=date_to,
                        max_posts=posts_per_source,
                        include_comments=False,
                    )
                except Exception as exc:
                    self.source_scan_stats.append({
                        "username": username,
                        "resolved_username": profile_username,
                        "status": "error",
                        "fetched": 0,
                        "accepted": 0,
                        "error": str(exc),
                        "feed_accessible": False,
                        "latest_post_at": None,
                        "synchronized_at": datetime.now(timezone.utc).isoformat(),
                    })
                    continue
                accepted_for_source = 0
                for post in profile_result.get("posts", []):
                    key = post.get("media_id") or post.get("shortcode")
                    if not key or key in seen:
                        continue
                    candidate = {
                        **post,
                        "owner_username": profile_username,
                        "owner_is_verified": source.verified,
                        "owner_profile_pic_url": profile_result.get("profile_pic_url", ""),
                        "source": f"priority_media_profile:{username}",
                        "media_priority_query": f"{keyword} @{username}",
                    }
                    accepted, ranked = validate_and_rank(
                        candidate,
                        keyword,
                        expanded_terms,
                        SOURCE_REGISTRY,
                        require_relevance=True,
                    )
                    if not accepted:
                        continue
                    seen.add(key)
                    posts.append(ranked)
                    accepted_for_source += 1
                    if accepted_for_source >= posts_per_source:
                        break
                source_posts = profile_result.get("posts", [])
                latest_post_at = max(
                    (
                        str(post.get("taken_at_iso") or "")
                        for post in source_posts
                        if post.get("taken_at_iso")
                    ),
                    default=None,
                )
                source_pipeline = profile_result.get("pipeline") or {}
                source_pipeline["keyword_matched"] = accepted_for_source
                source_pipeline["sorted_engagement"] = accepted_for_source
                print(
                    Fore.CYAN
                    + f"   [PIPELINE][@{profile_username}] Fetch Feed "
                    + f"({source_pipeline.get('feed_fetched', len(source_posts))} post) -> "
                    + f"Filter Tanggal ({source_pipeline.get('date_matched', len(source_posts))} post) -> "
                    + f"Filter Keyword ({accepted_for_source} post) -> "
                    + f"Sort Engagement ({accepted_for_source} post) -> Simpan Database"
                )
                self.source_scan_stats.append({
                    "username": username,
                    "resolved_username": profile_username,
                    "status": str(profile_result.get("source_status") or "unavailable"),
                    "fetched": len(source_posts),
                    "accepted": accepted_for_source,
                    "error": str(profile_result.get("error") or ""),
                    "feed_accessible": bool(profile_result.get("feed_accessible")),
                    "latest_post_at": latest_post_at,
                    "synchronized_at": datetime.now(timezone.utc).isoformat(),
                    "pipeline": source_pipeline,
                    "retrieval_layer": profile_result.get("retrieval_layer") or "",
                    "confidence_score": profile_result.get("confidence_score") or 0,
                    "retrieval_attempts": profile_result.get("retrieval_attempts") or [],
                    "debug_artifacts": profile_result.get("debug_artifacts") or {},
                })
                source_status = str(profile_result.get("source_status") or "")
                if source_status == "feed_unavailable":
                    profile._unavailable_feed_profiles.add(profile_username)
                    unavailable_streak += 1
                else:
                    unavailable_streak = 0
                if unavailable_streak >= unavailable_limit:
                    print(
                        Fore.YELLOW
                        + f"   Feed profil tidak tersedia pada {unavailable_streak} media "
                        + "berturut-turut; endpoint diblacklist dan sumber berikutnya dilanjutkan."
                    )
                if source_status != "feed_unavailable":
                    time.sleep(
                        page_gap_sleep()
                        if FAST_SEARCH
                        else random.uniform(2.0, 4.0)
                    )
        finally:
            # The browser belongs to InstagramSearchScraper and is closed by
            # its context manager after the complete keyword search.
            profile.playwright = None
            profile.context = None
            profile.page = None
        return posts

    def _collect_official_index_candidates(
        self,
        keyword: str,
        expanded_terms: List[str],
        seen: set,
        max_posts: int,
        date_from: Optional[str] = None,
        date_to: Optional[str] = None,
        allowed_usernames: Optional[set] = None,
    ) -> List[Dict]:
        """Use Instagram topic indexes only as discovery, then enforce official sources."""
        normalized = normalize_text(keyword)
        tokens = [token for token in normalized.split() if len(token) >= 3]
        seeds = list(dict.fromkeys([*tokens, "".join(tokens)]))[:3]
        posts: List[Dict] = []
        from_ts = (
            int(datetime.strptime(date_from, "%Y-%m-%d").timestamp())
            if date_from
            else 0
        )
        to_ts = (
            int(datetime.strptime(date_to, "%Y-%m-%d").timestamp()) + 86399
            if date_to
            else 0
        )
        fetch_limit = min(100, max(30, max_posts * 3))

        for seed in seeds:
            if len(posts) >= max_posts:
                break
            collected = self._collect_hashtag_posts(
                seed,
                fetch_limit,
                include_top=True,
                include_recent=True,
                recent_pages=1,
            )
            for post in collected.get("posts", []):
                username = str(
                    post.get("owner_username") or post.get("ownerUsername") or ""
                ).lower().lstrip("@")
                if username not in SOURCE_REGISTRY.by_username:
                    continue
                registered = SOURCE_REGISTRY.by_username[username].username
                if allowed_usernames is not None and registered not in allowed_usernames:
                    continue
                taken_at = int(post.get("taken_at", 0) or 0)
                if from_ts and (not taken_at or taken_at < from_ts):
                    continue
                if to_ts and taken_at > to_ts:
                    continue
                key = post.get("media_id") or post.get("shortcode")
                if not key or key in seen:
                    continue
                accepted, ranked = validate_and_rank(
                    {
                        **post,
                        "source": f"official_topic_index:{seed}",
                        "media_priority_query": f"{keyword} #{seed}",
                    },
                    keyword,
                    expanded_terms,
                    SOURCE_REGISTRY,
                    require_relevance=True,
                )
                if not accepted:
                    continue
                seen.add(key)
                posts.append(ranked)
                if len(posts) >= max_posts:
                    break
        return posts

    # ════════════════════════════════════════════════════════════
    # PARSING HELPERS
    # ════════════════════════════════════════════════════════════

    @staticmethod
    def _normalize_hashtag(raw: str) -> str:
        s = (raw or "").strip().lstrip("#")
        s = re.sub(r"\s+", "", s)
        s = re.sub(r"[^0-9A-Za-z_\u00C0-\uFFFF]", "", s)
        return s.lower()

    @staticmethod
    def _post_is_in_date_window(
        post: Dict,
        date_from: Optional[str],
        date_to: Optional[str],
    ) -> bool:
        """Apply the schedule's inclusive WIB window before result ranking/capping."""
        if not date_from and not date_to:
            return True

        raw_taken_at = post.get("taken_at") or post.get("takenAt")
        try:
            taken_at = int(float(raw_taken_at or 0))
        except (TypeError, ValueError):
            taken_at = 0

        if not taken_at:
            raw_iso = (
                post.get("taken_at_iso")
                or post.get("timestamp")
                or post.get("posted_at")
            )
            if raw_iso:
                try:
                    parsed = datetime.fromisoformat(str(raw_iso).replace("Z", "+00:00"))
                    if parsed.tzinfo is None:
                        parsed = parsed.replace(tzinfo=ZoneInfo("Asia/Jakarta"))
                    taken_at = int(parsed.timestamp())
                except (TypeError, ValueError):
                    taken_at = 0

        # A scheduled date filter must never let an undated post consume one of
        # the limited result slots. The Core API applies the same safety rule.
        if not taken_at:
            return False

        jakarta = ZoneInfo("Asia/Jakarta")
        if date_from:
            from_ts = int(
                datetime.strptime(date_from, "%Y-%m-%d")
                .replace(tzinfo=jakarta)
                .timestamp()
            )
            if taken_at < from_ts:
                return False
        if date_to:
            to_ts = int(
                datetime.strptime(date_to, "%Y-%m-%d")
                .replace(tzinfo=jakarta, hour=23, minute=59, second=59)
                .timestamp()
            )
            if taken_at > to_ts:
                return False
        return True

    @staticmethod
    def _fmt_count(n) -> str:
        n = int(n or 0)
        if n >= 1_000_000:
            return f"{n/1_000_000:.1f}".rstrip("0").rstrip(".") + "M"
        if n >= 1_000:
            return f"{n/1_000:.1f}".rstrip("0").rstrip(".") + "K"
        return str(n)

    @staticmethod
    def _post_url(code: str, product_type: str = "") -> str:
        if product_type in ("clips", "reels"):
            return f"https://www.instagram.com/reel/{code}/"
        return f"https://www.instagram.com/p/{code}/"

    def _parse_media(self, media: Dict, source: str, rank: int) -> Optional[Dict]:
        """Parse media object dari REST /api/v1/tags/ response."""
        if not media:
            return None
        code = media.get("code", "")
        if not code:
            return None

        pk           = str(media.get("pk") or media.get("id") or "")
        user         = media.get("user", {}) or {}
        cap          = media.get("caption") or {}
        caption_text = cap.get("text", "") if isinstance(cap, dict) else ""
        mtype        = {1: "PHOTO", 2: "VIDEO", 8: "CAROUSEL"}.get(media.get("media_type", 0), "UNKNOWN")
        product_type = media.get("product_type", "") or ""
        taken_at     = int(media.get("taken_at", 0) or 0)
        iso          = ""
        if taken_at:
            try:
                iso = datetime.fromtimestamp(taken_at).isoformat()
            except Exception:
                iso = ""

        thumb = ""
        cands = (media.get("image_versions2", {}) or {}).get("candidates", []) or []
        if cands:
            thumb = cands[0].get("url", "")
        if not thumb:
            thumb = media.get("thumbnail_src") or media.get("display_url") or ""

        url = self._post_url(code, product_type)
        like_count = int(media.get("like_count", 0) or 0)
        comment_count = int(media.get("comment_count", 0) or 0)
        view_count = int(
            media.get("view_count") or media.get("play_count")
            or media.get("ig_play_count") or 0
        )
        play_count = int(media.get("play_count") or media.get("ig_play_count") or 0)

        return {
            # AIMOS normalized fields
            "media_id":          pk,
            "shortcode":         code,
            "url":               url,
            "owner_username":    user.get("username", ""),
            "owner_full_name":   user.get("full_name", ""),
            "owner_is_verified": bool(user.get("is_verified", False)),
            "owner_profile_pic_url": user.get("profile_pic_url", ""),
            "caption":           caption_text[:500],
            "like_count":        like_count,
            "comment_count":     comment_count,
            "view_count":        view_count,
            "play_count":        play_count,
            "taken_at":          taken_at,
            "taken_at_iso":      iso,
            "media_type":        mtype,
            "product_type":      product_type,
            "thumbnail_url":     thumb,
            "is_video":          mtype == "VIDEO",
            "source":            source,
            "rank":              rank,
            # Apify-compatible fields
            "inputUrl":          url,
            "id":                pk,
            "type":              "Video" if mtype == "VIDEO" else ("Sidecar" if mtype == "CAROUSEL" else "Image"),
            "shortCode":         code,
            "hashtags":          re.findall(r"#([0-9A-Za-z_\u00C0-\uFFFF]+)", caption_text or ""),
            "mentions":          re.findall(r"@([0-9A-Za-z_.]+)", caption_text or ""),
            "commentsCount":     comment_count,
            "likesCount":        like_count,
            "videoViewCount":    view_count,
            "videoPlayCount":    play_count,
            "timestamp":         iso,
            "displayUrl":        thumb,
            "ownerUsername":     user.get("username", ""),
            "ownerFullName":     user.get("full_name", ""),
            "ownerProfilePicUrl": user.get("profile_pic_url", ""),
            "ownerId":           str(user.get("pk") or user.get("id") or ""),
            "productType":       product_type,
        }

    def _parse_media_graphql(self, node: Dict, source: str, rank: int) -> Optional[Dict]:
        """Parse node dari GraphQL response."""
        if not node:
            return None
        code = node.get("shortcode", "")
        if not code:
            return None

        pk          = str(node.get("id", ""))
        owner       = node.get("owner", {}) or {}
        caption_raw = node.get("edge_media_to_caption", {})
        caption_text = ""
        if isinstance(caption_raw, dict):
            edges_c = caption_raw.get("edges", [])
            if edges_c:
                caption_text = edges_c[0].get("node", {}).get("text", "")

        is_video     = bool(node.get("is_video", False))
        mtype        = "VIDEO" if is_video else "PHOTO"
        # Carousel detection
        if node.get("__typename") == "GraphSidecar":
            mtype = "CAROUSEL"
        taken_at     = int(node.get("taken_at_timestamp", 0) or 0)
        iso          = ""
        if taken_at:
            try:
                iso = datetime.fromtimestamp(taken_at).isoformat()
            except Exception:
                iso = ""

        thumb        = node.get("thumbnail_src") or node.get("display_url") or ""
        product_type = "clips" if is_video else ""

        url = self._post_url(code, product_type)
        like_count = int(
            node.get("edge_liked_by", {}).get("count", 0)
            or node.get("edge_media_preview_like", {}).get("count", 0)
            or 0
        )
        comment_count = int(
            node.get("edge_media_to_comment", {}).get("count", 0)
            or node.get("edge_media_preview_comment", {}).get("count", 0)
            or 0
        )
        view_count = int(node.get("video_view_count", 0) or 0)
        play_count = int(node.get("video_play_count", 0) or 0)

        return {
            # AIMOS normalized fields
            "media_id":          pk,
            "shortcode":         code,
            "url":               url,
            "owner_username":    owner.get("username", ""),
            "owner_full_name":   owner.get("full_name", ""),
            "owner_is_verified": bool(owner.get("is_verified", False)),
            "owner_profile_pic_url": owner.get("profile_pic_url", ""),
            "caption":           caption_text[:500],
            "like_count":        like_count,
            "comment_count":     comment_count,
            "view_count":        view_count,
            "play_count":        play_count,
            "taken_at":          taken_at,
            "taken_at_iso":      iso,
            "media_type":        mtype,
            "product_type":      product_type,
            "thumbnail_url":     thumb,
            "is_video":          is_video,
            "source":            source,
            "rank":              rank,
            # Apify-compatible fields
            "inputUrl":          url,
            "id":                pk,
            "type":              "Video" if mtype == "VIDEO" else ("Sidecar" if mtype == "CAROUSEL" else "Image"),
            "shortCode":         code,
            "hashtags":          re.findall(r"#([0-9A-Za-z_\u00C0-\uFFFF]+)", caption_text or ""),
            "mentions":          re.findall(r"@([0-9A-Za-z_.]+)", caption_text or ""),
            "commentsCount":     comment_count,
            "likesCount":        like_count,
            "videoViewCount":    view_count,
            "videoPlayCount":    play_count,
            "timestamp":         iso,
            "displayUrl":        thumb,
            "ownerUsername":     owner.get("username", ""),
            "ownerFullName":     owner.get("full_name", ""),
            "ownerProfilePicUrl": owner.get("profile_pic_url", ""),
            "ownerId":           str(owner.get("id") or ""),
            "productType":       product_type,
        }

    @staticmethod
    def _extract_medias_from_sections(sections: List[Dict]) -> List[Dict]:
        medias = []
        for section in sections or []:
            lc = section.get("layout_content", {}) or {}
            for m in lc.get("medias", []) or []:
                if m.get("media"):
                    medias.append(m["media"])
            clips = (lc.get("one_by_two_item", {}) or {}).get("clips", {}) or {}
            for it in clips.get("items", []) or []:
                if it.get("media"):
                    medias.append(it["media"])
            for m in lc.get("fill_items", []) or []:
                if m.get("media"):
                    medias.append(m["media"])
        return medias

    # ════════════════════════════════════════════════════════════
    # PUBLIC API
    # ════════════════════════════════════════════════════════════

    def discover(self, query: str, max_hashtags: int = 20, max_users: int = 20) -> Dict:
        result = {
            "query": query, "scraped_at": datetime.now().isoformat(),
            "success": False, "hashtags": [], "users": [], "places": [], "error": None,
        }
        if not (query or "").strip():
            result["error"] = "Query kosong"
            return result
        print(Fore.CYAN + f"\n🔎 DISCOVER: '{query}'")
        try:
            self._ensure_ready()
            out = self._topsearch(query.strip())
            result["hashtags"] = out["hashtags"][:max_hashtags]
            result["users"]    = out["users"][:max_users]
            result["places"]   = out["places"][:10]
            result["success"]  = True
            print(Fore.GREEN + f"   ✅ {len(result['hashtags'])} hashtag · "
                  f"{len(result['users'])} akun · {len(result['places'])} tempat")
        except Exception as e:
            traceback.print_exc()
            result["error"] = str(e)
        return result

    def search_hashtag(
        self,
        hashtag: str,
        max_posts: int       = 60,
        include_top: bool    = True,
        include_recent: bool = True,
        recent_pages: int    = 5,
    ) -> Dict:
        tag = self._normalize_hashtag(hashtag)
        result: Dict = {
            "query": hashtag, "hashtag": tag,
            "media_count": 0, "formatted_media_count": "",
            "scraped_at": datetime.now().isoformat(),
            "scraped_date": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "success": False,
            "top_count": 0, "recent_count": 0, "total_fetched": 0,
            "method": "", "posts": [], "related_hashtags": [], "error": None,
        }
        if not tag:
            result["error"] = "Hashtag tidak valid"
            return result

        print(Fore.CYAN + "\n" + "=" * 70)
        print(Fore.CYAN + f"🔎 SEARCH HASHTAG: #{tag}  (max_posts={max_posts})")
        print(Fore.CYAN + "=" * 70)
        try:
            self._ensure_ready()
            try:
                result["related_hashtags"] = self._topsearch(tag).get("hashtags", [])[:12]
            except Exception:
                pass

            collected = self._collect_hashtag_posts(
                tag, max_posts, include_top, include_recent, recent_pages,
            )
            if collected.get("error") == "session_challenged":
                result["error"] = self.session_blocked_reason
                return result
            if collected.get("error") == "all_strategies_failed" and not collected["posts"]:
                result["error"] = (
                    "Semua strategy gagal. "
                    "Hashtag mungkin tidak ada, diblokir, atau sesi perlu di-refresh."
                )
                return result

            result.update({
                "media_count":           collected["media_count"],
                "formatted_media_count": collected["formatted_media_count"],
                "top_count":             collected["top_count"],
                "recent_count":          collected["recent_count"],
                "posts":                 collected["posts"],
                "total_fetched":         len(collected["posts"]),
                "method":                collected.get("method", ""),
                "success":               True,
            })
            print(Fore.GREEN + f"\n✅ #{tag}: {result['total_fetched']} post "
                  f"via {result['method']} | total IG: {result['formatted_media_count']}")
        except Exception as e:
            traceback.print_exc()
            result["error"] = str(e)
        return result

    def _search_keyword_captions(
        self,
        keyword: str,
        max_posts: int,
        date_from: Optional[str],
        date_to: Optional[str],
        official_media_accounts: Optional[List[str]] = None,
    ) -> Dict:
        kw = (keyword or "").strip()
        result: Dict = {
            "query": kw,
            "scraped_at": datetime.now().isoformat(),
            "scraped_date": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "success": False,
            "searched_sources": [],
            "total_fetched": 0,
            "posts": [],
            "error": None,
        }
        if not kw:
            result["error"] = "Keyword kosong"
            return result

        try:
            self._ensure_ready()
            expanded_terms = keyword_expansion(kw)
            allowed_usernames = (
                {
                    SOURCE_REGISTRY.by_username.get(
                        str(username).lower().lstrip("@"),
                        None,
                    ).username
                    for username in official_media_accounts
                    if SOURCE_REGISTRY.by_username.get(
                        str(username).lower().lstrip("@"),
                        None,
                    ) is not None
                }
                if official_media_accounts
                else None
            )
            seen: set = set()
            posts = self._collect_official_index_candidates(
                kw,
                expanded_terms,
                seen,
                max_posts=max_posts,
                date_from=date_from,
                date_to=date_to,
                allowed_usernames=allowed_usernames,
            )
            if len(posts) < max_posts:
                posts.extend(
                    self._collect_priority_media_profile_posts(
                        kw,
                        expanded_terms,
                        seen,
                        max_posts=max_posts - len(posts),
                        date_from=date_from,
                        date_to=date_to,
                        allowed_usernames=allowed_usernames,
                    )
                )
            posts = rank_candidates(posts, limit=max_posts)

            feed_succeeded = any(
                bool(source.get("feed_accessible")) or int(source.get("fetched") or 0) > 0
                for source in self.source_scan_stats
            )
            match_status = "MATCHED" if posts else "NO_MATCH" if feed_succeeded else "SOURCE_ERROR"
            source_health = [
                {
                    "username": source.get("resolved_username") or source.get("username"),
                    "feed_accessible": bool(source.get("feed_accessible")),
                    "latest_posts": int(source.get("fetched") or 0),
                    "matched_posts": int(source.get("accepted") or 0),
                    "latest_post_at": source.get("latest_post_at"),
                    "synchronized_at": source.get("synchronized_at"),
                    "status": source.get("status"),
                    "error": source.get("error") or None,
                    "pipeline": source.get("pipeline") or {},
                }
                for source in self.source_scan_stats
            ]
            result.update({
                "success": match_status != "SOURCE_ERROR",
                "match_status": match_status,
                "error_type": "SOURCE_ERROR" if match_status == "SOURCE_ERROR" else None,
                "retrieval_architecture": "source_first_caption_only",
                "expanded_keywords": expanded_terms,
                "source_registry_size": len(SOURCE_REGISTRY.usernames),
                "searched_sources": self.source_scan_stats,
                "source_health": source_health,
                "media_first": True,
                "media_accounts_found": sorted({
                    str(post.get("owner_username") or post.get("ownerUsername") or "")
                    .lower().lstrip("@")
                    for post in posts
                }),
                "posts": posts,
                "total_fetched": len(posts),
                "retrieval_layers": [
                    {
                        "layer": "PLATFORM_SEARCH",
                        "confidence_score": 80,
                        "records": len(posts),
                        "success": bool(posts),
                    },
                    *[
                        attempt
                        for source in self.source_scan_stats
                        for attempt in source.get("retrieval_attempts", [])
                    ],
                ],
                "confidence_score": max(
                    [80 if posts else 0]
                    + [
                        int(source.get("confidence_score") or 0)
                        for source in self.source_scan_stats
                    ]
                ),
            })
            if match_status == "SOURCE_ERROR":
                result["error"] = "SOURCE_ERROR: seluruh feed Instagram gagal diambil"
            elif match_status == "NO_MATCH":
                result["error"] = None
                result["message"] = "NO_MATCH: feed berhasil diambil tetapi keyword tidak ditemukan"
            print(Fore.GREEN + f"\n'{kw}': {len(posts)} post caption dari media registry")
        except Exception as exc:
            traceback.print_exc()
            result["error"] = str(exc)
        return result

    def search_keyword(
        self,
        keyword: str,
        max_posts: int = 60,
        date_from: Optional[str] = None,
        date_to: Optional[str] = None,
        media_only: bool = True,
        official_media_accounts: Optional[List[str]] = None,
        result_limit: Optional[int] = None,
        preserve_unfiltered: bool = False,
    ) -> Dict:
        if media_only:
            return self._search_keyword_captions(
                keyword,
                max_posts,
                date_from,
                date_to,
                official_media_accounts,
            )
        return self._legacy_search_keyword_hashtags(
            keyword,
            max_posts=max_posts,
            max_hashtags=5,
            per_hashtag_pages=2,
            include_recent=True,
            date_from=date_from,
            date_to=date_to,
            media_only=False,
            result_limit=result_limit,
            preserve_unfiltered=preserve_unfiltered,
        )

    def _legacy_search_keyword_hashtags(
        self,
        keyword: str,
        max_posts: int = 60,
        max_hashtags: int = 3,
        per_hashtag_pages: int = 1,
        include_recent: bool = True,
        date_from: Optional[str] = None,
        date_to: Optional[str] = None,
        media_only: bool = True,
        result_limit: Optional[int] = None,
        preserve_unfiltered: bool = False,
    ) -> Dict:
        """Legacy implementation retained for old CLI data, not public keyword jobs."""
        result: Dict = {
            "query": keyword,
            "scraped_at": datetime.now().isoformat(),
            "scraped_date": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "success": False,
            "searched_hashtags": [], "suggested_hashtags": [],
            "suggested_users": [], "total_fetched": 0,
            "posts": [], "error": None,
        }
        kw = (keyword or "").strip()
        if not kw:
            result["error"] = "Keyword kosong"
            return result

        print(Fore.CYAN + "\n" + "=" * 70)
        print(Fore.CYAN + f"🔎 SEARCH KEYWORD: '{kw}'  (max_posts={max_posts}, max_hashtags={max_hashtags})")
        print(Fore.CYAN + "=" * 70)
        try:
            self._ensure_ready()
            final_limit = min(max_posts, max(1, int(result_limit or max_posts)))
            expanded_terms = keyword_expansion(kw)
            result.update({
                "retrieval_architecture": "source_first" if media_only else "public_discovery",
                "expanded_keywords": expanded_terms,
                "source_registry_size": len(SOURCE_REGISTRY.usernames),
            })
            seen: set = set()
            # Strict mode reads the selected media registry. General mode starts
            # from public discovery, so random/public creators can compete on
            # relevance and quality instead of being displaced by media brands.
            agg: List[Dict] = []
            if media_only:
                agg = self._collect_priority_media_profile_posts(
                    kw,
                    expanded_terms,
                    seen,
                    max_posts=max_posts,
                    date_from=date_from,
                    date_to=date_to,
                )
                result["searched_hashtags"].append({
                    "hashtag": "trusted_source_registry",
                    "method": "source_first_profile_posts",
                    "fetched": len(agg),
                })
            # Jangan ubah daftar keyword berkoma menjadi satu hashtag raksasa.
            # Untuk frasa "Mentan Amran pabrik tebu", cari kombinasi semantik
            # (#mentanamran dan #pabriktebu), kemudian relevansi akhir difilter
            # lagi oleh Core API menggunakan required_term_groups.
            parts = [
                part.strip()
                for part in re.split(r"[,;\n]+", kw)
                if part.strip()
            ]
            primary_seeds: List[str] = []
            secondary_seeds: List[str] = []
            for part in parts or [kw]:
                words = re.findall(r"[A-Za-z0-9]+", part)
                primary_seeds.append(part)
                if len(words) >= 4:
                    secondary_seeds.extend([
                        " ".join(words[:2]),
                        " ".join(words[-2:]),
                    ])
                elif len(words) >= 2:
                    secondary_seeds.append(" ".join(words))
                secondary_seeds.extend(word for word in words if len(word) >= 5)
            search_seeds = [*primary_seeds, *secondary_seeds]

            deduped_seeds: List[str] = []
            seen_seeds: set = set()
            for seed in search_seeds:
                normalized_seed = seed.strip().lower()
                if not normalized_seed or normalized_seed in seen_seeds:
                    continue
                seen_seeds.add(normalized_seed)
                deduped_seeds.append(seed.strip())
            deduped_seeds = deduped_seeds[:8]

            candidate_tags: List[str] = []
            suggested_hashtags: List[Dict] = []
            suggested_users: List[Dict] = []
            seen_tags: set = set()

            # Letakkan fallback dari dua konsep utama di urutan pertama. Dengan
            # begitu max_hashtags=3 tidak habis oleh saran turunan konsep aktor
            # sebelum konsep topik sempat dicari.
            for seed in deduped_seeds[:2]:
                fallback = self._normalize_hashtag(seed)
                if fallback and len(fallback) <= 45 and fallback not in seen_tags:
                    seen_tags.add(fallback)
                    candidate_tags.append(fallback)

            for seed_index, seed in enumerate(deduped_seeds):
                disc = self._topsearch(seed)
                suggested_hashtags.extend(disc.get("hashtags", []))
                suggested_users.extend(disc.get("users", []))
                discovered = [
                    item.get("name")
                    for item in disc.get("hashtags", [])
                    if item.get("name")
                ]
                fallback = self._normalize_hashtag(seed)
                for tag in [fallback, *discovered[:2]]:
                    if not tag or len(tag) > 45 or tag in seen_tags:
                        continue
                    seen_tags.add(tag)
                    candidate_tags.append(tag)
                if seed_index >= 1 and len(candidate_tags) >= max_hashtags * 2:
                    break

            result["suggested_hashtags"] = suggested_hashtags[:20]
            if media_only:
                media_suggestions = [
                    user for user in suggested_users
                    if str(user.get("username", "")).lower().lstrip("@") in PRIORITY_MEDIA_ACCOUNTS
                ]
                result["suggested_users"] = [*media_suggestions, *suggested_users][:15]
            else:
                result["suggested_users"] = suggested_users[:15]
            if not candidate_tags and not agg:
                result["success"] = True
                result["match_status"] = "NO_MATCH"
                result["message"] = "NO_MATCH: discovery berhasil tetapi tidak ada kandidat relevan"
                return result

            chosen = candidate_tags[:max_hashtags]
            print(Fore.CYAN + f"   🏷️  Hashtag dipilih: {', '.join('#'+t for t in chosen)}")

            collection_errors: List[str] = []
            adaptive_ranked: Optional[List[Dict]] = None
            adaptive_stats: Dict[str, object] = {}

            trusted_target = min(
                max_posts,
                int(os.getenv("INSTAGRAM_TRUSTED_RESULT_TARGET", "20")),
            )
            fallback_tags = chosen if not media_only or len(agg) < trusted_target else []
            if not media_only and fallback_tags:
                batch_size = (
                    final_limit
                    if preserve_unfiltered
                    else max(1, int(os.getenv("INSTAGRAM_CANDIDATE_BATCH_SIZE", "20")))
                )
                configured_candidate_cap = max(
                    final_limit,
                    int(os.getenv("INSTAGRAM_MAX_CANDIDATES", "500")),
                )
                # Dataset corpus mode treats max_posts as a harvest budget. The
                # larger candidate pool remains available to the ranked flow.
                candidate_cap = (
                    final_limit
                    if preserve_unfiltered
                    else min(500, configured_candidate_cap)
                )
                minimum_candidate_pool = (
                    final_limit
                    if preserve_unfiltered
                    else min(candidate_cap, max(60, final_limit * 3))
                )
                preferred_candidate_pool = (
                    final_limit
                    if preserve_unfiltered
                    else min(candidate_cap, max(100, final_limit * 5))
                )
                max_candidates = max(
                    minimum_candidate_pool,
                    preferred_candidate_pool,
                    min(batch_size, candidate_cap),
                )
                batch_number = 0
                while len(agg) < max_candidates:
                    batch_number += 1
                    target_total = min(max_candidates, batch_number * batch_size)
                    per_tag_limit = max(1, math.ceil(target_total / len(fallback_tags)))
                    before_batch = len(agg)

                    for idx, tag in enumerate(fallback_tags, 1):
                        print(
                            Fore.CYAN
                            + f"\n   [batch {batch_number} | {idx}/{len(fallback_tags)}] #{tag}..."
                        )
                        collected = self._collect_hashtag_posts(
                            tag,
                            max_posts=per_tag_limit,
                            include_top=True,
                            include_recent=include_recent,
                            recent_pages=per_hashtag_pages,
                        )
                        posts = collected.get("posts", [])
                        result["searched_hashtags"].append({
                            "hashtag": tag,
                            "method": collected.get("method", ""),
                            "fetched": len(posts),
                        })
                        if collected.get("error"):
                            collection_errors.append(str(collected["error"]))
                        for post in posts:
                            key = (
                                post.get("media_id")
                                or post.get("shortcode")
                                or post.get("id")
                                or "|".join(
                                    (
                                        normalize_text(post.get("owner_username")),
                                        normalize_text(post.get("caption"))[:160],
                                    )
                                )
                            )
                            if not key or key in seen:
                                continue
                            seen.add(key)
                            agg.append({**post, "hashtag": tag})
                            if len(agg) >= max_candidates:
                                break
                        if len(agg) >= max_candidates:
                            break
                        if idx < len(fallback_tags):
                            time.sleep(
                                page_gap_sleep()
                                if FAST_SEARCH
                                else random.uniform(2.5, 4.5)
                            )

                    if preserve_unfiltered:
                        adaptive_ranked = self._dataset_corpus_candidates(
                            agg,
                            kw,
                            date_from,
                            date_to,
                        )[:final_limit]
                        adaptive_stats = {
                            "rejected_exact_phrase": 0,
                            "rejected_semantic": max(0, len(agg) - len(adaptive_ranked)),
                        }
                    else:
                        adaptive_ranked, adaptive_stats = process_candidate_pipeline(
                            agg,
                            kw,
                            expanded_terms,
                            SOURCE_REGISTRY,
                            limit=final_limit,
                            date_from=date_from,
                            date_to=date_to,
                        )
                        log_candidate_pipeline(kw, batch_number, adaptive_stats)
                    if (
                        len(agg) >= minimum_candidate_pool
                        and len(adaptive_ranked) >= final_limit
                    ):
                        break
                    if len(agg) == before_batch or target_total >= max_candidates:
                        break
            else:
                for idx, tag in enumerate(fallback_tags, 1):
                    print(Fore.CYAN + f"\n   [{idx}/{len(chosen)}] #{tag}...")
                    collected = self._collect_hashtag_posts(
                        tag, max_posts=max_posts,
                        include_top=True, include_recent=include_recent,
                        recent_pages=per_hashtag_pages,
                    )
                    result["searched_hashtags"].append({
                        "hashtag": tag,
                        "method":  collected.get("method", ""),
                        "fetched": len(collected["posts"]),
                    })
                    if collected.get("error"):
                        collection_errors.append(str(collected["error"]))
                    for p in collected["posts"]:
                        if not self._post_is_in_date_window(p, date_from, date_to):
                            continue
                        key = p["media_id"] or p["shortcode"]
                        if key in seen:
                            continue
                        seen.add(key)
                        agg.append({**p, "hashtag": tag})
                    if idx < len(fallback_tags):
                        time.sleep(page_gap_sleep() if FAST_SEARCH else random.uniform(2.5, 4.5))

            media_queries: List[str] = []
            if media_only:
                for username in [user.get("username", "") for user in result["suggested_users"]]:
                    clean_username = str(username).lower().lstrip("@")
                    if clean_username in PRIORITY_MEDIA_ACCOUNTS:
                        media_queries.append(f"{kw} @{clean_username}")
                for source in SOURCE_REGISTRY.prioritized(kw)[:12]:
                    media_queries.append(f"{kw} @{source.username}")

            for media_query in dict.fromkeys(media_queries):
                if len(agg) >= max_posts * 2:
                    break
                try:
                    direct = self._topsearch(media_query)
                except Exception:
                    continue
                suggested_hashtags.extend(direct.get("hashtags", []))
                suggested_users.extend(direct.get("users", []))
                for tag in [
                    item.get("name")
                    for item in direct.get("hashtags", [])[:2]
                    if item.get("name")
                ]:
                    normalized_tag = self._normalize_hashtag(tag)
                    if not normalized_tag or normalized_tag in seen_tags:
                        continue
                    seen_tags.add(normalized_tag)
                    collected = self._collect_hashtag_posts(
                        normalized_tag,
                        max_posts=max(10, max_posts // 2),
                        include_top=True,
                        include_recent=include_recent,
                        recent_pages=per_hashtag_pages,
                    )
                    added = 0
                    for p in collected["posts"]:
                        if not self._post_is_in_date_window(p, date_from, date_to):
                            continue
                        key = p["media_id"] or p["shortcode"]
                        if key in seen:
                            continue
                        seen.add(key)
                        agg.append({**p, "hashtag": normalized_tag, "media_priority_query": media_query})
                        added += 1
                    result["searched_hashtags"].append({
                        "hashtag": normalized_tag,
                        "method": f"media_priority:{collected.get('method', '')}",
                        "fetched": added,
                    })

            if not agg and collection_errors:
                result["error"] = (
                    self.session_blocked_reason
                    or "Semua strategy pencarian Instagram gagal mengambil postingan."
                )
                result["error_type"] = "SOURCE_ERROR"
                result["match_status"] = "SOURCE_ERROR"
                return result

            if adaptive_ranked is not None:
                agg = adaptive_ranked
                result["semantic_rejected_count"] = int(
                    adaptive_stats.get("rejected_exact_phrase", 0)
                ) + int(adaptive_stats.get("rejected_semantic", 0))
            else:
                validated_posts: List[Dict] = []
                rejected_count = 0
                for post in agg:
                    if not self._post_is_in_date_window(post, date_from, date_to):
                        rejected_count += 1
                        continue
                    accepted, ranked = validate_and_rank(
                        post,
                        kw,
                        expanded_terms,
                        SOURCE_REGISTRY,
                    )
                    if accepted:
                        validated_posts.append(ranked)
                    else:
                        rejected_count += 1
                agg = validated_posts
                result["semantic_rejected_count"] = rejected_count

            trusted_posts = [
                post for post in agg
                if post.get("source_category") != "UNKNOWN"
            ]
            if media_only and trusted_posts:
                agg = trusted_posts
                result["media_first"] = True
                result["media_accounts_found"] = sorted({
                    str(post.get("owner_username") or post.get("ownerUsername") or "")
                    .lower().lstrip("@")
                    for post in trusted_posts
                })
            elif media_only:
                result["media_first"] = False
                result["media_fallback_reason"] = (
                    "Tidak ada posting akun media prioritas yang cocok dengan keyword."
                )

            if preserve_unfiltered:
                agg = agg[:final_limit]
            else:
                agg = rank_candidates(
                    agg,
                    limit=final_limit if not media_only else max_posts,
                    creator_limit=3 if not media_only else 2,
                )

            result["posts"]         = agg
            result["total_fetched"] = len(agg)
            result["success"]       = True
            result["match_status"]  = "MATCHED" if agg else "NO_MATCH"
            if not agg:
                result["message"] = "NO_MATCH: kandidat berhasil diambil tetapi tidak cocok dengan keyword"
            print(Fore.GREEN + f"\n✅ '{kw}': {len(agg)} post dari {len(chosen)} hashtag")
        except Exception as e:
            traceback.print_exc()
            result["error"] = str(e)
        return result

    def _dataset_corpus_candidates(
        self,
        posts: List[Dict],
        keyword: str,
        date_from: Optional[str],
        date_to: Optional[str],
    ) -> List[Dict]:
        query = normalize_text(keyword)
        tokens = [token for token in re.findall(r"[a-z0-9]+", query) if len(token) >= 2]
        compact_query = "".join(tokens)
        accepted: List[Dict] = []
        seen: set = set()
        for post in posts:
            if not isinstance(post, dict) or not self._post_is_in_date_window(
                post, date_from, date_to
            ):
                continue
            identity = post.get("media_id") or post.get("shortcode") or post.get("id")
            if not identity or identity in seen:
                continue
            searchable = normalize_text(
                " ".join(
                    str(post.get(field) or "")
                    for field in (
                        "caption",
                        "hashtag",
                        "hashtags",
                        "accessibility_caption",
                        "alt_text",
                        "ocr_text",
                        "speech_text",
                    )
                )
            )
            compact_searchable = re.sub(r"[^a-z0-9]+", "", searchable)
            if tokens and not (
                compact_query in compact_searchable
                or all(token in searchable for token in tokens)
            ):
                continue
            seen.add(identity)
            accepted.append(post)
        return sorted(
            accepted,
            key=lambda post: int(post.get("taken_at") or post.get("timestamp") or 0),
            reverse=True,
        )

    def _save(self, data: Dict, filename: str) -> str:
        fp = os.path.join(OUTPUT_DIR, filename)
        with open(fp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2, default=str)
        print(Fore.GREEN + f"💾 Saved: {fp}")
        return fp

    def run(self):
        print(Fore.CYAN + "\n" + "=" * 70)
        print(Fore.CYAN + "  INSTAGRAM SEARCH SCRAPER V3")
        print(Fore.CYAN + "  Strategy: GraphQL (cursor) → CDP Direct → REST")
        print(Fore.CYAN + "=" * 70)
        while True:
            print(Fore.CYAN + "\n📋 MENU")
            print("  1. Search by Hashtag")
            print("  2. Search by Keyword")
            print("  3. Discover")
            print("  4. Exit")
            choice = input("\nPilih [1-4]: ").strip()
            if choice == "1":
                tag = input("Hashtag (tanpa #): ").strip()
                if not tag:
                    continue
                raw = input("Max posts [60]: ").strip()
                mp  = int(raw) if raw.isdigit() else 60
                raw = input("Recent pages [5]: ").strip()
                rp  = int(raw) if raw.isdigit() else 5
                res = self.search_hashtag(tag, max_posts=mp, recent_pages=rp)
                self._save(
                    res,
                    f"search_tag_{self._normalize_hashtag(tag)}"
                    f"_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json",
                )
            elif choice == "2":
                kw = input("Keyword: ").strip()
                if not kw:
                    continue
                raw = input("Max posts [60]: ").strip()
                mp  = int(raw) if raw.isdigit() else 60
                res = self.search_keyword(kw, max_posts=mp)
                self._save(res, f"search_kw_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json")
            elif choice == "3":
                q = input("Query: ").strip()
                if not q:
                    continue
                res = self.discover(q)
                print(json.dumps(res, ensure_ascii=False, indent=2, default=str)[:2000])
            elif choice == "4":
                print(Fore.CYAN + "\n👋 Bye!")
                break
            else:
                print(Fore.RED + "❌ Pilihan tidak valid")


if __name__ == "__main__":
    with InstagramSearchScraper() as scraper:
        scraper.run()
