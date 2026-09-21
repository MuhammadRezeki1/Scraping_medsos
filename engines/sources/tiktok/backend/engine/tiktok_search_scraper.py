"""
tiktok_search_scraper.py
========================
TikTok Search Scraper — cari post/video berdasarkan hashtag atau keyword.

Strategi (mirip Instagram V3 tapi disesuaikan untuk TikTok):
  1. Challenge API    → /api/challenge/detail/ + /api/challenge/item_list/
  2. CDP Fetch        → fetch() in-browser ke TikTok API endpoints
  3. Discover/Search  → /api/search/item/full/ keyword search

Letakkan di:
  C:\\Users\\USER\\tiktok-scraper-ui\\backend\\engine\\tiktok_search_scraper.py
"""

import os
import re
import json
import time
import random
import traceback
from datetime import datetime
from typing import List, Dict, Optional, Tuple
from urllib.parse import parse_qs, quote, urlparse

from dotenv import load_dotenv
from colorama import Fore, init
from playwright.sync_api import sync_playwright, Page, BrowserContext

from tiktok_cookie_injector import inject_cookies_sync, has_valid_session
from tiktok_warmup import TikTokWarmupMixin

init(autoreset=True)
load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))

# ── CONFIG ────────────────────────────────────────────────────────────────
HEADLESS    = os.getenv("TIKTOK_HEADLESS", "False").lower() == "true"
SKIP_WARMUP = os.getenv("TIKTOK_SKIP_WARMUP", "False").lower() == "true"
INTERACTIVE_CAPTCHA = (
    os.getenv("TIKTOK_SEARCH_INTERACTIVE_CAPTCHA", "False").lower() == "true"
)
PROXY       = os.getenv("TIKTOK_PROXY", "")
PROFILE_DIR = os.getenv("TIKTOK_SEARCH_PROFILE_DIR", "tiktok_search_profile")
CHROME_PROFILE = os.path.join(os.getcwd(), PROFILE_DIR)

OUTPUT_DIR = "output_tiktok_search"
os.makedirs(OUTPUT_DIR, exist_ok=True)
os.makedirs(CHROME_PROFILE, exist_ok=True)

# ── RATE LIMIT CONFIG ─────────────────────────────────────────────────────
MAX_RETRIES        = 3
RETRY_BASE_DELAY   = 2.0
RATE_LIMIT_WAIT    = 30
MAX_PRIORITY_QUERIES = max(1, int(os.getenv("TIKTOK_MAX_PRIORITY_QUERIES", "4")))
KEYWORD_SEARCH_BUDGET_SECONDS = max(
    90,
    int(os.getenv("TIKTOK_KEYWORD_SEARCH_BUDGET_SECONDS", "180")),
)
QUERY_GAP_MIN = max(1.0, float(os.getenv("TIKTOK_QUERY_GAP_MIN", "8")))
QUERY_GAP_MAX = max(QUERY_GAP_MIN, float(os.getenv("TIKTOK_QUERY_GAP_MAX", "15")))
RECOVERY_RETRIEVAL_MODE = os.getenv(
    "TIKTOK_RECOVERY_RETRIEVAL_MODE",
    "page_only",
).strip().lower()
if RECOVERY_RETRIEVAL_MODE not in {"page_only", "hybrid"}:
    RECOVERY_RETRIEVAL_MODE = "page_only"
CDP_FETCH_TIMEOUT_MS = min(
    30_000,
    max(5_000, int(os.getenv("TIKTOK_CDP_FETCH_TIMEOUT_MS", "15000"))),
)
SEARCH_NAVIGATION_TIMEOUT_MS = min(
    90_000,
    max(15_000, int(os.getenv("TIKTOK_SEARCH_NAVIGATION_TIMEOUT_MS", "60000"))),
)
SEARCH_TOP_WARMUP_MIN_SECONDS = max(
    1.0,
    float(os.getenv("TIKTOK_SEARCH_TOP_WARMUP_MIN_SECONDS", "4")),
)
SEARCH_TOP_WARMUP_MAX_SECONDS = max(
    SEARCH_TOP_WARMUP_MIN_SECONDS,
    float(os.getenv("TIKTOK_SEARCH_TOP_WARMUP_MAX_SECONDS", "6")),
)
SEARCH_VIDEO_WARMUP_MIN_SECONDS = max(
    1.0,
    float(
        os.getenv(
            "TIKTOK_SEARCH_VIDEO_WARMUP_MIN_SECONDS",
            os.getenv("TIKTOK_SEARCH_WARMUP_MIN_SECONDS", "4"),
        )
    ),
)
SEARCH_VIDEO_WARMUP_MAX_SECONDS = max(
    SEARCH_VIDEO_WARMUP_MIN_SECONDS,
    float(
        os.getenv(
            "TIKTOK_SEARCH_VIDEO_WARMUP_MAX_SECONDS",
            os.getenv("TIKTOK_SEARCH_WARMUP_MAX_SECONDS", "6"),
        )
    ),
)
SEARCH_PAGE_SCROLL_WAIT_MIN_SECONDS = max(
    0.5,
    float(os.getenv("TIKTOK_SEARCH_SCROLL_WAIT_MIN_SECONDS", "1.2")),
)
SEARCH_PAGE_SCROLL_WAIT_MAX_SECONDS = max(
    SEARCH_PAGE_SCROLL_WAIT_MIN_SECONDS,
    float(os.getenv("TIKTOK_SEARCH_SCROLL_WAIT_MAX_SECONDS", "2.0")),
)
SEARCH_PAGE_EMPTY_SCROLL_LIMIT = max(
    2,
    min(7, int(os.getenv("TIKTOK_SEARCH_EMPTY_SCROLL_LIMIT", "5"))),
)


def _write_search_checkpoint(payload: Dict) -> None:
    """Persist recoverable search progress before browser teardown can block."""
    result_path = os.getenv("SIOS_SEARCH_RESULT_FILE", "").strip()
    if not result_path:
        return
    temporary_path = f"{result_path}.partial"
    try:
        with open(temporary_path, "w", encoding="utf-8") as output:
            json.dump(payload, output, ensure_ascii=False, default=str)
        os.replace(temporary_path, result_path)
    except OSError as error:
        print(Fore.YELLOW + f"   Checkpoint hasil TikTok gagal ditulis: {error}")
        try:
            os.unlink(temporary_path)
        except OSError:
            pass

DEFAULT_PRIORITY_MEDIA_ACCOUNTS = [
    "detikcom", "kompascom", "cnnindonesia", "tempodotco",
    "liputan6", "kumparan", "antaranews", "metrotv",
    "tvonenews", "cnbcindonesia", "bisniscom", "kontannews",
    "republikaonline", "beritasatu", "sindonews", "idx_channel",
]

OFFICIAL_MEDIA_ALIASES = {
    "metro_tv": "metrotv",
}


def _env_list(name: str, fallback: List[str]) -> List[str]:
    raw = os.getenv(name, "")
    values = [item.strip().lower().lstrip("@") for item in raw.split(",") if item.strip()]
    return values or fallback


configured_media_accounts = set(_env_list(
    "TIKTOK_PRIORITY_MEDIA_ACCOUNTS", DEFAULT_PRIORITY_MEDIA_ACCOUNTS
))
PRIORITY_MEDIA_ACCOUNT_LIST = [
    username
    for username in DEFAULT_PRIORITY_MEDIA_ACCOUNTS
    if username in configured_media_accounts
] or DEFAULT_PRIORITY_MEDIA_ACCOUNTS
PRIORITY_MEDIA_ACCOUNTS = set(PRIORITY_MEDIA_ACCOUNT_LIST)

SEARCH_CONCEPT_ALIASES = {
    "prabowo": ["presiden prabowo", "prabowo subianto"],
    "mbg": ["makan bergizi gratis"],
    "kkb": ["kelompok kriminal bersenjata", "kelompok separatis bersenjata"],
    "demonstrasi": ["demo"],
    "demo": ["demonstrasi"],
    "karhutla": [
        "kebakaran hutan dan lahan",
        "kebakaran hutan",
        "kebakaran lahan",
    ],
    "megathrust": ["mega thrust"],
    "perampasan": ["perampas", "rampas"],
    "perampas": ["perampasan", "rampas"],
}

# Only curated aliases are allowed to broaden a scheduler search. These are
# identity/concept equivalents, not speculative related words. Relevance is
# still decided later by Core API required-term validation.
SEARCH_ENTITY_PROFILES = {
    "haji isam": {
        "aliases": ["Andi Syamsuddin Arsyad"],
        "contexts": ["Jhonlin", "BYAN"],
    },
    "prabowo": {
        "aliases": ["Presiden Prabowo", "Prabowo Subianto"],
        "contexts": [],
    },
}

SEARCH_ISSUE_PROFILES = {
    "banjir": [
        "banjir di",
        "banjir Kabupaten",
        "banjir rob",
    ],
    "kkb": [
        "kelompok kriminal bersenjata",
        "kelompok separatis bersenjata",
    ],
    "karhutla": [
        "kebakaran hutan dan lahan",
        "kebakaran hutan",
        "kebakaran lahan",
        "titik api",
    ],
    "mbg": ["makan bergizi gratis"],
    "megathrust": ["mega thrust"],
    "perampasan": ["perampas", "rampas"],
}

# Sub-regions retain their parent location in generated queries so an issue +
# location request never degrades into a location-free issue search.
SEARCH_LOCATION_PROFILES = {
    "demak": [
        "Sayung",
        "Karanganyar",
        "Mranggen",
    ],
    "riau": [
        "Pekanbaru",
        "Dumai",
        "Bengkalis",
        "Kampar",
        "Pelalawan",
        "Siak",
        "Rokan Hilir",
    ],
    "indonesia": [],
    "papua": [
        "Nduga",
        "Yahukimo",
        "Puncak",
    ],
    "jakarta": [],
}

# A scheduler run may reach all three levels. Keep each level deliberately
# small so contextual expansion improves recall without creating a request
# burst against one TikTok session.
TIERED_QUERY_LEVEL_LIMIT = 3


def _canonical_media_account(username: object) -> str:
    clean = str(username or "").strip().lower().lstrip("@")
    return OFFICIAL_MEDIA_ALIASES.get(clean, clean)


class TikTokSearchScraper(TikTokWarmupMixin):
    """
    TikTok Search Scraper — hashtag & keyword search.
    Pakai sebagai context manager: `with TikTokSearchScraper() as s: ...`
    """

    def __init__(self):
        self.playwright  = None
        self.context: Optional[BrowserContext] = None
        self.page:    Optional[Page]           = None
        self._search_verification_seen = False

        os.makedirs(CHROME_PROFILE, exist_ok=True)

        if has_valid_session():
            self._use_cookie_mode = True
            print(Fore.GREEN + "🍪 TikTok Search: login via cookie session")
        elif os.path.exists(CHROME_PROFILE) and os.listdir(CHROME_PROFILE):
            self._use_cookie_mode = False
            print(Fore.GREEN + f"✅ TikTok Search: Chrome profile ({os.path.basename(CHROME_PROFILE)})")
        else:
            raise RuntimeError(
                "Tidak ada session TikTok. "
                "Tambahkan cookies via tt_session.json atau jalankan tiktok_login_helper.py"
            )

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()


    # ════════════════════════════════════════════════════════════
    # BROWSER SETUP
    # ════════════════════════════════════════════════════════════

    def _build_context(self) -> BrowserContext:
        self.playwright = sync_playwright().start()

        try:
            cpu_hint = max(1, min(4, int(os.getenv("TIKTOK_BROWSER_CPU_HINT", "2"))))
        except ValueError:
            cpu_hint = 2
        browser_width = max(
            1024,
            min(1920, int(os.getenv("TIKTOK_SEARCH_BROWSER_WIDTH", "1366"))),
        )
        browser_height = max(
            640,
            min(1080, int(os.getenv("TIKTOK_SEARCH_BROWSER_HEIGHT", "768"))),
        )
        args = [
            f"--window-size={browser_width},{browser_height}",
            "--force-device-scale-factor=1",
            "--disable-blink-features=AutomationControlled",
            "--disable-notifications",
            "--mute-audio",
        ]
        # Docker/root: tambah --no-sandbox
        if os.getenv("CHROME_NO_SANDBOX", "False").lower() == "true":
            args += ["--no-sandbox", "--disable-dev-shm-usage"]
        if PROXY:
            args.append(f"--proxy-server={PROXY}")

        stealth_script = """
            Object.defineProperty(navigator, 'webdriver', {get: () => undefined});
            Object.defineProperty(navigator, 'languages', {get: () => ['id-ID', 'id', 'en-US', 'en']});
            Object.defineProperty(navigator, 'deviceMemory', {get: () => 8});
            Object.defineProperty(navigator, 'hardwareConcurrency', {get: () => %d});
            try { delete Object.getPrototypeOf(navigator).webdriver; } catch(e) {}
            try { delete navigator.__proto__.webdriver; } catch(e) {}
        """ % cpu_hint

        # PROFILE_DIR sudah dipisahkan per session oleh endpoint search. Jangan
        # kembali ke satu profile cookie global: challenge/local-storage dari
        # satu session akan mencemari semua lane dan membuat failover percuma.
        persistent_profile = CHROME_PROFILE
        os.makedirs(persistent_profile, exist_ok=True)

        context = self.playwright.chromium.launch_persistent_context(
            persistent_profile,
            channel="chrome",
            headless=HEADLESS,
            slow_mo=random.randint(
                int(os.getenv("TIKTOK_SLOW_MO_MIN", "20")),
                int(os.getenv("TIKTOK_SLOW_MO_MAX", "60")),
            ),
            args=args,
            no_viewport=True,
            locale="id-ID",
            timezone_id="Asia/Jakarta",
            bypass_csp=True,
            java_script_enabled=True,
        )
        # Context-level injection also covers the initial persistent page.
        context.add_init_script(stealth_script)

        if self._use_cookie_mode:
            try:
                n = inject_cookies_sync(context)
                print(Fore.GREEN + f"🍪 Inject {n} cookies ke profil search")
            except Exception as e:
                raise RuntimeError(f"Gagal inject cookies TikTok: {e}")

        return context

    def initialize_browser(self):
        if self.context:
            return
        print(Fore.CYAN + "\n🌐 Membuka browser TikTok Search...")
        self.context = self._build_context()
        self.page = (
            self.context.pages[0] if self.context.pages
            else self.context.new_page()
        )

        # Keep the page close to a normal Chrome visit. Video bytes are the
        # only expensive resource disabled by default; images/fonts remain so
        # TikTok renders and paginates the Video tab normally.
        captcha_safe = ["captcha", "verify", "secsdk", "rmsec"]
        blocked_types = {
            value.strip().lower()
            for value in os.getenv("TIKTOK_SEARCH_BLOCK_RESOURCE_TYPES", "media").split(",")
            if value.strip()
        }

        def _block_heavy(route):
            try:
                rt  = route.request.resource_type
                url = route.request.url.lower()
                for pat in captcha_safe:
                    if pat in url:
                        route.continue_()
                        return
                if rt in blocked_types:
                    route.abort()
                else:
                    route.continue_()
            except Exception:
                try:
                    route.continue_()
                except Exception:
                    pass

        self.page.route("**/*", _block_heavy)

        # Warmup sudah membuka homepage. Jangan melakukan navigasi homepage kedua
        # karena itu memperpanjang startup dan menggandakan alokasi resource browser.
        warmed_up = SKIP_WARMUP
        if SKIP_WARMUP:
            print(Fore.CYAN + "   Pencarian langsung ke tab Video; warmup homepage di-skip")
        else:
            try:
                if hasattr(self, "warmup_natural"):
                    warmed_up = self.warmup_natural(label="pre-search")
            except Exception:
                pass

        if self._detect_captcha():
            raise RuntimeError(
                "TikTok CAPTCHA/verification muncul saat warm-up beranda."
            )

        if not warmed_up:
            print(Fore.CYAN + "   ☕ Buka homepage TikTok...")
            self.page.goto("https://www.tiktok.com/", wait_until="domcontentloaded", timeout=30000)
            time.sleep(random.uniform(2, 3.5))
        self._close_popups()


        if "login" in self.page.url:
            self.close()
            raise RuntimeError("Redirect ke login — session expired.")
        print(Fore.GREEN + "✅ Browser TikTok Search siap")

    def _close_popups(self):
        selectors = [
            "button[aria-label='Close']",
            "div[role='dialog'] button:has-text('Decline')",
            "div[role='dialog'] button:has-text('Not now')",
        ]
        for sel in selectors:
            try:
                loc = self.page.locator(sel)
                if loc.count() > 0 and loc.first.is_visible(timeout=1500):
                    loc.first.click(timeout=2000)
                    time.sleep(0.5)
            except Exception:
                pass

    def close(self):
        try:
            if self.context:
                self.context.close()
                self.context = None
            if self.playwright:
                self.playwright.stop()
                self.playwright = None
        except Exception:
            pass

    # ════════════════════════════════════════════════════════════
    # CAPTCHA DETECTION
    # ════════════════════════════════════════════════════════════

    def _detect_captcha(self) -> bool:
        try:
            result = self.page.evaluate("""() => {
                const sels = ['[id*="captcha"]','[class*="captcha"]','[class*="secsdk"]'];
                const texts = ['Tarik penggeser','Drag the slider','Verifikasi','Verifying'];
                for (const s of sels) {
                    const el = document.querySelector(s);
                    if (el) {
                        const r = el.getBoundingClientRect();
                        if (r.width > 50 && r.height > 50) return true;
                    }
                }
                const body = document.body ? document.body.innerText : '';
                return texts.some(t => body.includes(t));
            }""")
            return bool(result)
        except Exception:
            return False

    def _wait_captcha(self, timeout: int = 120) -> bool:
        self._search_verification_seen = True
        if HEADLESS or not INTERACTIVE_CAPTCHA:
            # TikTok sometimes shows a dismissible verification prompt even
            # though the Video-tab response has already been authorized. Use
            # the prompt's explicit Close action; never attempt to solve or
            # bypass the puzzle in an unattended worker.
            try:
                close_button = self.page.locator("#captcha_close_button")
                if close_button.count() > 0 and close_button.first.is_visible(timeout=1000):
                    close_button.first.click(timeout=2000)
                    self.page.wait_for_timeout(1000)
                    if not self._detect_captcha():
                        print(Fore.CYAN + "   Prompt verifikasi TikTok ditutup; lanjutkan respons Video tab")
                        return True
            except Exception:
                pass
            if os.getenv("TIKTOK_SEARCH_CAPTURE_VERIFICATION", "False").lower() == "true":
                try:
                    debug_dir = os.getenv(
                        "TIKTOK_SEARCH_DEBUG_DIR",
                        os.path.join(os.getcwd(), "output_tiktok"),
                    )
                    os.makedirs(debug_dir, exist_ok=True)
                    debug_path = os.path.join(debug_dir, "tiktok_search_verification.png")
                    self.page.screenshot(path=debug_path, full_page=True)
                    print(Fore.YELLOW + f"   Bukti verifikasi disimpan: {debug_path}")
                except Exception as error:
                    print(Fore.YELLOW + f"   Screenshot verifikasi gagal: {error}")
            print(Fore.RED + "\nTikTok CAPTCHA terdeteksi pada worker non-interaktif.")
            return False
        print(Fore.RED + "\n🛑 CAPTCHA! Selesaikan di browser. Anda punya " + str(timeout) + "s...")
        deadline = time.time() + timeout
        while time.time() < deadline:
            if not self._detect_captcha():
                print(Fore.GREEN + "✅ CAPTCHA teratasi!")
                time.sleep(2)
                return True
            time.sleep(2)
        return False

    # ════════════════════════════════════════════════════════════
    # CDP HELPERS — semua request via in-browser fetch()
    # ════════════════════════════════════════════════════════════

    def _cdp_get(
        self,
        path: str,
        timeout_ms: int = CDP_FETCH_TIMEOUT_MS,
    ) -> Tuple[Optional[dict], int]:
        """GET request via in-browser fetch (cookie otomatis ikut)."""
        try:
            result = self.page.evaluate("""async ({path, timeoutMs}) => {
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), timeoutMs);
                try {
                    const resp = await fetch(path, {
                        method: 'GET',
                        credentials: 'include',
                        signal: controller.signal,
                        headers: {
                            'Accept': 'application/json, text/plain, */*',
                            'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8',
                        }
                    });
                    let data = null;
                    try { data = await resp.json(); } catch(e) {}
                    return { status: resp.status, data: data };
                } catch(e) {
                    return { status: 0, error: e.toString() };
                } finally {
                    clearTimeout(timer);
                }
            }""", {"path": path, "timeoutMs": timeout_ms})
            if not result:
                return None, 0
            return result.get("data"), int(result.get("status", 0) or 0)
        except Exception as e:
            print(Fore.YELLOW + f"   ⚠️  CDP GET error: {e}")
            return None, 0

    def _cdp_get_with_retry(
        self,
        path: str,
        retries: int = MAX_RETRIES,
        deadline: Optional[float] = None,
    ) -> Optional[dict]:
        for attempt in range(retries + 1):
            remaining_ms = (
                int((deadline - time.monotonic()) * 1000)
                if deadline is not None
                else CDP_FETCH_TIMEOUT_MS
            )
            if remaining_ms < 1_000:
                return None
            data, status = self._cdp_get(
                path,
                timeout_ms=min(CDP_FETCH_TIMEOUT_MS, remaining_ms),
            )
            if status == 429 or status == 40:  # TikTok pakai status 40 untuk rate limit
                print(Fore.YELLOW + f"   ⚠️  Rate limit ({status}), tunggu {RATE_LIMIT_WAIT}s...")
                wait = float(RATE_LIMIT_WAIT)
                if deadline is not None:
                    wait = min(wait, max(0, deadline - time.monotonic()))
                if wait <= 0:
                    return None
                time.sleep(wait)
                continue
            if data is not None:
                return data
            if self._detect_captcha():
                if not self._wait_captcha():
                    raise RuntimeError("TikTok CAPTCHA/verification memblokir session.")
                continue
            if attempt < retries:
                wait = RETRY_BASE_DELAY * (2 ** attempt) + random.uniform(0, 1)
                if deadline is not None:
                    wait = min(wait, max(0, deadline - time.monotonic()))
                if wait <= 0:
                    return None
                print(Fore.YELLOW + f"   ↩️  Retry {attempt+1}/{retries} ({wait:.1f}s)...")
                time.sleep(wait)
        return None

    # ════════════════════════════════════════════════════════════
    # STRATEGY 1: Challenge API (untuk hashtag)
    # /api/challenge/detail/ → ambil challenge_id
    # /api/challenge/item_list/ → pagination video
    # ════════════════════════════════════════════════════════════

    def _get_challenge_info(self, hashtag: str) -> Optional[Dict]:
        """Ambil info challenge (hashtag) dari TikTok — dapat challenge_id."""
        tag = hashtag.lstrip("#").lower()
        path = f"/api/challenge/detail/?challengeName={quote(tag)}&aid=1988"
        data = self._cdp_get_with_retry(path)
        if not data:
            return None

        challenge = (
            data.get("challengeInfo", {}) or {}
        ).get("challenge") or data.get("challenge", {})

        if not challenge:
            # Coba dari searchResult
            for item in data.get("searchItemList", []) or []:
                ch = item.get("challengeInfo", {})
                if ch:
                    challenge = ch.get("challenge", {})
                    break

        if not challenge or not challenge.get("id"):
            return None

        stats = (
            data.get("challengeInfo", {}) or {}
        ).get("stats") or data.get("stats", {}) or {}

        return {
            "challenge_id":  str(challenge.get("id", "")),
            "name":          challenge.get("title", "") or challenge.get("desc", tag),
            "desc":          challenge.get("desc", ""),
            "video_count":   int(stats.get("videoCount", 0) or 0),
            "view_count":    int(stats.get("viewCount", 0) or 0),
        }

    def _fetch_hashtag_via_challenge_api(
        self, hashtag: str, max_posts: int
    ) -> Tuple[List[Dict], Dict]:
        """
        Fetch video hashtag via Challenge Item List API.
        Return (posts, challenge_info).
        """
        tag = hashtag.lstrip("#").lower()
        print(Fore.CYAN + f"   📡 [Strategy 1: Challenge API] #{tag}")

        ch_info = self._get_challenge_info(tag)
        if not ch_info:
            print(Fore.YELLOW + f"   ⚠️  Challenge info tidak ditemukan untuk #{tag}")
            return [], {}

        challenge_id = ch_info["challenge_id"]
        print(Fore.CYAN + f"   ✅ Challenge ID: {challenge_id} ({ch_info.get('video_count',0):,} videos)")

        posts:  List[Dict] = []
        seen:   set        = set()
        cursor: int        = 0
        page_num            = 0
        max_pages           = min(100, (max_posts // 10) + 5)

        while len(posts) < max_posts and page_num < max_pages:
            page_num += 1
            path = (
                f"/api/challenge/item_list/"
                f"?challengeID={challenge_id}"
                f"&count=20"
                f"&cursor={cursor}"
                f"&aid=1988"
            )
            data = self._cdp_get_with_retry(path)
            if not data:
                break

            items = data.get("itemList", []) or []
            if not items:
                print(Fore.GREEN + f"   ✅ Halaman terakhir ({len(posts)} posts)")
                break

            added = 0
            for item in items:
                parsed = self._parse_video_item(item, f"hashtag_{tag}", len(posts) + 1)
                if not parsed:
                    continue
                key = parsed["video_id"]
                if not key or key in seen:
                    continue
                seen.add(key)
                posts.append(parsed)
                added += 1
                if len(posts) >= max_posts:
                    break

            print(Fore.CYAN + f"   📡 Challenge API page {page_num}: +{added} (total {len(posts)})")

            has_more = bool(data.get("hasMore", False) or data.get("has_more", False))
            cursor   = int(data.get("cursor", 0) or 0)
            if not has_more or not cursor or added == 0:
                break

            time.sleep(random.uniform(1.5, 3.0))

        return posts, ch_info

    # ════════════════════════════════════════════════════════════
    # STRATEGY 2: CDP Search (untuk keyword & fallback hashtag)
    # /api/search/item/full/ — full-text search
    # ════════════════════════════════════════════════════════════

    @staticmethod
    def _search_response_items(data: object) -> List[dict]:
        """Normalize current and legacy TikTok search response envelopes."""
        if not isinstance(data, dict):
            return []
        items = (
            data.get("item_list", [])
            or data.get("data", [])
            or data.get("itemList", [])
            or []
        )
        if not isinstance(items, list):
            return []
        actual_items: List[dict] = []
        for entry in items:
            if not isinstance(entry, dict):
                continue
            item = entry.get("item", entry.get("aweme_info", entry))
            if isinstance(item, dict) and (item.get("id") or item.get("aweme_id")):
                actual_items.append(item)
        return actual_items

    @staticmethod
    def _search_pagination(data: object) -> Tuple[Optional[bool], int, str]:
        """Read pagination metadata from all envelopes used by TikTok."""
        if not isinstance(data, dict):
            return None, 0, ""
        sources = [data]
        for key in ("extra", "log_pb", "pagination", "cursor_info", "data"):
            value = data.get(key)
            if isinstance(value, dict):
                sources.append(value)
        raw_has_more = next(
            (
                source.get(key)
                for source in sources
                for key in ("has_more", "hasMore", "has_next", "hasNext")
                if source.get(key) is not None
            ),
            None,
        )
        has_more = None
        if raw_has_more is not None:
            has_more = (
                raw_has_more is True
                or str(raw_has_more).strip().lower() in {"1", "true", "yes"}
            )
        raw_cursor = next(
            (
                source.get(key)
                for source in sources
                for key in ("cursor", "next_cursor", "nextCursor", "offset")
                if source.get(key) is not None
            ),
            0,
        )
        try:
            cursor = max(0, int(raw_cursor or 0))
        except (TypeError, ValueError):
            cursor = 0
        search_id = next(
            (
                str(source.get(key)).strip()
                for source in sources
                for key in ("search_id", "searchId")
                if source.get(key)
            ),
            "",
        )
        return has_more, cursor, search_id

    def _fetch_via_search_page(
        self,
        query: str,
        max_posts: int,
        deadline: Optional[float] = None,
        continuation_state: Optional[Dict] = None,
    ) -> List[Dict]:
        """Drive TikTok's Top tab and consume the signed search calls it emits."""
        print(Fore.CYAN + f"   [Strategy 2A: Top Results] '{query}'")
        posts: List[Dict] = []
        seen: set = set()
        state = continuation_state if isinstance(continuation_state, dict) else {}
        try:
            resume_offset = max(0, int(state.get("offset", 0) or 0))
        except (TypeError, ValueError):
            resume_offset = 0
        captured: List[Tuple[dict, int, int]] = []
        captured_index = 0
        max_observed_offset = 0
        page_batches = 0
        last_has_more: Optional[bool] = None
        latest_search_id = str(state.get("search_id", "") or "")
        consecutive_empty_scrolls = 0
        navigation_retries = 0

        def _on_response(response):
            try:
                parsed_url = urlparse(response.url)
                if parsed_url.path.rstrip("/") not in {
                    "/api/search/general/full",
                    "/api/search/item/full",
                }:
                    return
                params = parse_qs(parsed_url.query)
                response_query = str((params.get("keyword") or [""])[0]).strip()
                if response_query.casefold() != query.strip().casefold():
                    return
                try:
                    request_offset = max(
                        0,
                        int(
                            (params.get("cursor") or params.get("offset") or ["0"])[0]
                            or 0
                        ),
                    )
                except (TypeError, ValueError):
                    request_offset = 0
                try:
                    request_count = max(1, int((params.get("count") or ["12"])[0] or 12))
                except (TypeError, ValueError):
                    request_count = 12
                response_status = int(getattr(response, "status", 200) or 0)
                if response_status < 200 or response_status >= 300:
                    state["last_http_status"] = response_status
                    return
                payload = response.json()
                payload_status = (
                    payload.get("status_code", payload.get("statusCode", 0))
                    if isinstance(payload, dict)
                    else 0
                )
                if payload_status not in (None, 0, "0"):
                    state["last_api_status"] = str(payload_status)
                    return
                if isinstance(payload, dict):
                    captured.append((payload, request_offset, request_count))
            except Exception:
                return

        def _consume_captured() -> int:
            nonlocal captured_index
            nonlocal last_has_more
            nonlocal latest_search_id
            nonlocal max_observed_offset
            nonlocal page_batches
            added = 0
            while captured_index < len(captured):
                payload, request_offset, request_count = captured[captured_index]
                captured_index += 1
                page_batches += 1
                items = self._search_response_items(payload)
                has_more, response_cursor, response_search_id = self._search_pagination(payload)
                if has_more is not None:
                    last_has_more = has_more
                if response_search_id:
                    latest_search_id = response_search_id
                next_offset = response_cursor if response_cursor > request_offset else (
                    request_offset + max(request_count, len(items))
                )
                max_observed_offset = max(max_observed_offset, next_offset)

                # Recovery lets earlier batches render so TikTok naturally
                # reaches the saved cursor, but does not return them again.
                if request_offset + max(request_count, len(items)) <= resume_offset:
                    continue
                for item in items:
                    parsed = self._parse_video_item(
                        item,
                        f"video_page_{query[:20]}",
                        len(posts) + 1,
                    )
                    if not parsed:
                        continue
                    identity = parsed.get("video_id", "")
                    if not identity or identity in seen:
                        continue
                    seen.add(identity)
                    posts.append(parsed)
                    added += 1
                    if len(posts) >= max_posts:
                        break
            return added

        def _wait_page(min_seconds: float, max_seconds: float) -> float:
            wait_ms = int(random.uniform(min_seconds, max_seconds) * 1000)
            if deadline is not None:
                remaining_ms = int(max(0.0, deadline - time.monotonic()) * 1000)
                wait_ms = min(wait_ms, remaining_ms)
            if wait_ms > 0:
                self.page.wait_for_timeout(wait_ms)
            return wait_ms / 1000

        top_search_url = "https://www.tiktok.com/search" f"?lang=id-ID&q={quote(query)}"
        try:
            # Listen before navigation so the signed Top response cannot race
            # past the collector. The page remains on Top for the entire run.
            self.page.on("response", _on_response)
            for attempt in range(2):
                if deadline is not None and time.monotonic() >= deadline:
                    break
                if attempt == 0:
                    print(Fore.CYAN + "   [Top Warmup] buka dan koleksi hasil Teratas")
                    self.page.goto(
                        top_search_url,
                        wait_until="domcontentloaded",
                        timeout=SEARCH_NAVIGATION_TIMEOUT_MS,
                    )
                else:
                    navigation_retries += 1
                    print(Fore.YELLOW + "   Top Results kosong; reload satu kali...")
                    self.page.reload(
                        wait_until="domcontentloaded",
                        timeout=SEARCH_NAVIGATION_TIMEOUT_MS,
                    )
                top_wait = _wait_page(
                    SEARCH_TOP_WARMUP_MIN_SECONDS,
                    SEARCH_TOP_WARMUP_MAX_SECONDS,
                )
                self._close_popups()
                print(Fore.CYAN + f"   [Top Warmup] selesai ({top_wait:.1f}s)")
                if self._detect_captcha() and not self._wait_captcha():
                    raise RuntimeError("TikTok CAPTCHA/verification memblokir session.")
                _consume_captured()
                if posts or (resume_offset > 0 and max_observed_offset > 0):
                    break

            max_scrolls = min(
                50,
                max(
                    SEARCH_PAGE_EMPTY_SCROLL_LIMIT + 1,
                    ((resume_offset + max_posts + 11) // 12)
                    + SEARCH_PAGE_EMPTY_SCROLL_LIMIT,
                ),
            )
            for scroll_index in range(max_scrolls):
                if len(posts) >= max_posts:
                    break
                if deadline is not None and time.monotonic() >= deadline:
                    break
                before_posts = len(posts)
                scroll_state = self.page.evaluate("""() => {
                    const main = document.querySelector('main');
                    const root = document.scrollingElement || document.documentElement;
                    const nodes = [root, main, ...document.querySelectorAll('main, section, div')]
                        .filter((node, index, all) => node && all.indexOf(node) === index);
                    const candidates = nodes.map((node) => {
                        const style = getComputedStyle(node);
                        const rect = node === root
                            ? {left: 0, top: 0, right: innerWidth, bottom: innerHeight,
                               width: innerWidth, height: innerHeight}
                            : node.getBoundingClientRect();
                        const videos = node.querySelectorAll?.('a[href*="/video/"]').length || 0;
                        const scrollable = node === root
                            || style.overflowY === 'auto'
                            || style.overflowY === 'scroll';
                        const visible = rect.width >= Math.min(420, innerWidth * 0.45)
                            && rect.height >= Math.min(320, innerHeight * 0.45)
                            && rect.right > 0 && rect.bottom > 0
                            && rect.left < innerWidth && rect.top < innerHeight;
                        return {
                            node, rect, videos, scrollable, visible,
                            range: Math.max(0, node.scrollHeight - node.clientHeight),
                        };
                    }).filter((item) => item.scrollable && item.visible && item.range > 150)
                      .sort((a, b) => (b.videos - a.videos) || (b.range - a.range));
                    const selected = candidates[0];
                    if (!selected) return {found: false};
                    const target = selected.node;
                    document.querySelectorAll('[data-sios-search-scroll-target]')
                        .forEach((node) => node.removeAttribute('data-sios-search-scroll-target'));
                    target.setAttribute('data-sios-search-scroll-target', 'true');
                    const rect = selected.rect;
                    return {
                        found: true,
                        before: target.scrollTop,
                        scrollHeight: target.scrollHeight,
                        clientHeight: target.clientHeight,
                        domVideos: selected.videos,
                        x: Math.min(innerWidth - 40,
                            Math.max(360, rect.left + rect.width * 0.58)),
                        y: Math.min(innerHeight - 40,
                            Math.max(260, rect.top + rect.height * 0.72)),
                    };
                }""")
                if scroll_state and scroll_state.get("found"):
                    mouse = getattr(self.page, "mouse", None)
                    if mouse is not None:
                        mouse.move(
                            float(scroll_state.get("x", 1000) or 1000),
                            float(scroll_state.get("y", 450) or 450),
                        )
                        for _ in range(random.randint(4, 6)):
                            mouse.wheel(0, random.randint(280, 460))
                            _wait_page(0.3, 0.6)
                    else:
                        self.page.evaluate("""() => {
                            const target = document.querySelector(
                                '[data-sios-search-scroll-target="true"]'
                            );
                            if (target) target.scrollTop += Math.max(900, target.clientHeight * 0.9);
                        }""")
                else:
                    # TikTok occasionally makes the document itself the scroll
                    # surface instead of MAIN/a nested div. The previous logic
                    # did nothing in that layout and counted one attempt twice,
                    # so five configured probes ended after only three logs.
                    self.page.evaluate("""() => {
                        const root = document.scrollingElement || document.documentElement;
                        const amount = Math.max(750, window.innerHeight * 1.25);
                        window.scrollBy({top: amount, behavior: 'instant'});
                        if (root && root.scrollTop === 0) root.scrollTop += amount;
                    }""")
                movement = self.page.evaluate("""() => {
                    const target = document.querySelector(
                        '[data-sios-search-scroll-target="true"]'
                    ) || document.scrollingElement || document.documentElement;
                    return {after: target?.scrollTop || 0, clientHeight: target?.clientHeight || 0};
                }""")
                before_scroll = float((scroll_state or {}).get("before", 0) or 0)
                after_scroll = float((movement or {}).get("after", 0) or 0)
                min_progress = min(
                    180.0,
                    float((scroll_state or {}).get("clientHeight", 0) or 0) * 0.2,
                )
                if after_scroll - before_scroll < min_progress:
                    self.page.evaluate("""() => {
                        const target = document.querySelector(
                            '[data-sios-search-scroll-target="true"]'
                        ) || document.scrollingElement || document.documentElement;
                        const videos = [...document.querySelectorAll('a[href*="/video/"]')];
                        const lastVideo = videos.at(-1);
                        if (lastVideo) {
                            lastVideo.scrollIntoView({behavior: 'smooth', block: 'end'});
                        }
                        target?.scrollBy({
                            top: Math.max(900, (target.clientHeight || innerHeight) * 0.9),
                            behavior: 'smooth',
                        });
                        target?.dispatchEvent(new Event('scroll', {bubbles: true}));
                    }""")
                _wait_page(
                    SEARCH_PAGE_SCROLL_WAIT_MIN_SECONDS,
                    SEARCH_PAGE_SCROLL_WAIT_MAX_SECONDS,
                )
                added = _consume_captured()
                caught_up = max_observed_offset >= resume_offset
                progressed = added > 0 or len(posts) > before_posts
                if caught_up and not progressed:
                    consecutive_empty_scrolls += 1
                else:
                    consecutive_empty_scrolls = 0
                print(
                    Fore.CYAN
                    + f"   Top Results scroll {scroll_index + 1}: +{added} "
                    + f"(total {len(posts)}, cursor {max_observed_offset})"
                )
                if consecutive_empty_scrolls >= SEARCH_PAGE_EMPTY_SCROLL_LIMIT:
                    break

            reached_target = len(posts) >= max_posts
            try:
                dom_video_count = self.page.locator('a[href*="/video/"]').count()
            except Exception:
                dom_video_count = 0
            exhausted = (
                not reached_target
                and page_batches > 0
                and dom_video_count == 0
                and consecutive_empty_scrolls >= SEARCH_PAGE_EMPTY_SCROLL_LIMIT
            )
            state.update({
                "offset": max(resume_offset, max_observed_offset),
                "search_id": latest_search_id,
                "exhausted": exhausted,
                "consecutive_empty_pages": consecutive_empty_scrolls,
                "pages": int(state.get("pages", 0) or 0) + page_batches,
                "retrieval_method": "top_page",
                "page_batches": page_batches,
                "dom_video_count": dom_video_count,
                "navigation_retries": navigation_retries,
            })
        except Exception as error:
            state.update({
                "exhausted": False,
                "retrieval_method": "top_page_failed",
                "page_error": str(error)[:300],
                "navigation_retries": navigation_retries,
            })
            print(Fore.YELLOW + f"   Top Results gagal: {error}")
        finally:
            try:
                self.page.remove_listener("response", _on_response)
            except Exception:
                pass

        return posts

    def _fetch_via_search_api(
        self,
        query: str,
        max_posts: int,
        search_type: str = "general",
        search_mode: str = "Top",
        deadline: Optional[float] = None,
        continuation_state: Optional[Dict] = None,
    ) -> List[Dict]:
        """
        Fetch via TikTok search API.
        search_type: 'general' | 'video'
        """
        print(Fore.CYAN + f"   📡 [Strategy 2: Search API] '{query}'")
        normalized_mode = "Latest" if str(search_mode).lower() == "latest" else "Top"
        sort_type = 2 if normalized_mode == "Latest" else 0
        posts:   List[Dict] = []
        seen:    set        = set()
        state = continuation_state if isinstance(continuation_state, dict) else {}
        if state.get("exhausted") is True:
            return posts
        try:
            offset = max(0, int(state.get("offset", 0) or 0))
        except (TypeError, ValueError):
            offset = 0
        search_id = str(state.get("search_id", "") or "").strip()
        try:
            starting_pages = max(0, int(state.get("pages", 0) or 0))
        except (TypeError, ValueError):
            starting_pages = 0
        try:
            consecutive_empty_pages = max(
                0,
                int(state.get("consecutive_empty_pages", 0) or 0),
            )
        except (TypeError, ValueError):
            consecutive_empty_pages = 0
        page_num             = 0
        max_pages            = min(50, (max_posts // 10) + 5)

        while len(posts) < max_posts and page_num < max_pages:
            if deadline is not None and time.monotonic() >= deadline:
                break
            page_num += 1
            endpoint = (
                "/api/search/general/full/"
                if search_type == "general"
                else "/api/search/item/full/"
            )
            path = (
                f"{endpoint}"
                f"?keyword={quote(query)}"
                f"&offset={offset}"
                f"&count=20"
                f"&search_id={quote(search_id)}"
                f"&sort_type={sort_type}"
                f"&aid=1988"
                f"&app_language=id-ID"
            )
            data = self._cdp_get_with_retry(path, deadline=deadline)
            if not data:
                break

            current_offset = offset
            current_search_id = search_id

            actual_items = self._search_response_items(data)

            if not actual_items:
                consecutive_empty_pages += 1
                exhausted = consecutive_empty_pages >= 2
                offset = current_offset + 20
                print(
                    Fore.YELLOW
                    + f"   Search API: halaman kosong {consecutive_empty_pages}/2 "
                    + f"({len(posts)} posts)"
                )
                state.update({
                    "offset": offset,
                    "search_id": current_search_id,
                    "exhausted": exhausted,
                    "consecutive_empty_pages": consecutive_empty_pages,
                    "pages": starting_pages + page_num,
                    "search_mode": normalized_mode,
                })
                if exhausted:
                    break
                time.sleep(random.uniform(1.0, 2.0))
                continue

            added = 0
            for item in actual_items:
                parsed = self._parse_video_item(item, f"search_{query[:20]}", len(posts) + 1)
                if not parsed:
                    continue
                key = parsed["video_id"]
                if not key or key in seen:
                    continue
                seen.add(key)
                posts.append(parsed)
                added += 1
                if len(posts) >= max_posts:
                    break

            print(Fore.CYAN + f"   📡 Search API page {page_num}: +{added} (total {len(posts)})")

            has_more_value, next_offset, next_search_id = self._search_pagination(data)
            if next_search_id:
                search_id = next_search_id
            offset = next_offset if next_offset > offset else offset + len(actual_items)
            has_more = has_more_value is True
            if has_more_value is None:
                has_more = (
                    offset > current_offset
                    or (bool(search_id) and search_id != current_search_id)
                )
            consecutive_empty_pages = 0 if added > 0 else consecutive_empty_pages + 1
            exhausted = not has_more or consecutive_empty_pages >= 2
            state.update({
                "offset": offset,
                "search_id": search_id,
                "exhausted": exhausted,
                "consecutive_empty_pages": consecutive_empty_pages,
                "pages": starting_pages + page_num,
                "search_mode": normalized_mode,
            })
            if exhausted:
                break

            time.sleep(random.uniform(1.5, 2.5))

        return posts

    # ════════════════════════════════════════════════════════════
    # STRATEGY 3: CDP Hashtag Page Navigate (fallback ultimate)
    # Buka halaman /tag/<hashtag> langsung lalu intercept response
    # ════════════════════════════════════════════════════════════

    def _fetch_hashtag_via_page_navigate(
        self, hashtag: str, max_posts: int
    ) -> List[Dict]:
        """
        Fallback: buka halaman tag langsung lalu extract dari SIGI_STATE.
        Dapat batch pertama saja (biasanya 12-30 video).
        """
        tag = hashtag.lstrip("#").lower()
        print(Fore.CYAN + f"   📡 [Strategy 3: Page Navigate] #{tag}")

        posts: List[Dict] = []
        seen:  set        = set()

        try:
            collected: List[dict] = []

            def _on_response(response):
                try:
                    url = response.url
                    if "item_list" in url or "challenge/item_list" in url:
                        body = response.json()
                        for item in body.get("itemList", []) or []:
                            collected.append(item)
                except Exception:
                    pass

            self.page.on("response", _on_response)
            self.page.goto(
                f"https://www.tiktok.com/tag/{tag}",
                wait_until="domcontentloaded",
                timeout=30000,
            )
            time.sleep(random.uniform(3, 5))

            if self._detect_captcha():
                if not self._wait_captcha():
                    self.page.remove_listener("response", _on_response)
                    return []

            self._close_popups()

            # Scroll sekali untuk trigger load
            for _ in range(3):
                self.page.evaluate("window.scrollBy(0, 600);")
                time.sleep(1.5)

            self.page.remove_listener("response", _on_response)

            # Parse dari collected intercept
            for item in collected:
                parsed = self._parse_video_item(item, f"page_nav_{tag}", len(posts) + 1)
                if not parsed:
                    continue
                key = parsed["video_id"]
                if not key or key in seen:
                    continue
                seen.add(key)
                posts.append(parsed)
                if len(posts) >= max_posts:
                    break

            # Juga coba dari SIGI_STATE
            if not posts:
                sigi = self.page.evaluate("""() => {
                    const el = document.getElementById('SIGI_STATE') || document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
                    if (!el) return null;
                    try { return JSON.parse(el.textContent); } catch(e) { return null; }
                }""")
                if sigi:
                    # Coba extract item dari SIGI_STATE.ItemModule
                    im = sigi.get("ItemModule", {}) or {}
                    for vid_id, item_data in im.items():
                        parsed = self._parse_sigi_item(item_data, f"sigi_{tag}", len(posts) + 1)
                        if parsed:
                            key = parsed["video_id"]
                            if key not in seen:
                                seen.add(key)
                                posts.append(parsed)
                            if len(posts) >= max_posts:
                                break

            print(Fore.CYAN + f"   📡 Page Navigate: {len(posts)} posts")

        except Exception as e:
            print(Fore.RED + f"   ❌ Page Navigate error: {e}")

        return posts

    # ════════════════════════════════════════════════════════════
    # ORCHESTRATOR
    # ════════════════════════════════════════════════════════════

    def _collect_hashtag_posts(
        self, hashtag: str, max_posts: int
    ) -> Dict:
        """
        Coba Strategy 1 → 2 → 3, return hasil terbaik.
        """
        out = {
            "posts": [], "challenge_info": {},
            "method": "", "error": None,
        }
        self.initialize_browser()

        # Strategy 1: Challenge API
        posts, ch_info = self._fetch_hashtag_via_challenge_api(hashtag, max_posts)
        if posts:
            out["posts"]          = posts[:max_posts]
            out["challenge_info"] = ch_info
            out["method"]         = "challenge_api"
            print(Fore.GREEN + f"   ✅ Challenge API: {len(out['posts'])} posts")
            return out

        print(Fore.YELLOW + "   ↩️  Challenge API kosong → coba Search API...")

        # Strategy 2a: Search API tanpa # (text search biasa)
        posts = self._fetch_via_search_api(hashtag.lstrip("#"), max_posts)
        if posts:
            out["posts"]  = posts[:max_posts]
            out["method"] = "search_api"
            print(Fore.GREEN + f"   ✅ Search API: {len(out['posts'])} posts")
            return out

        # Strategy 2b: Search API dengan # prefix (TikTok kadang beda hasil untuk hashtag search)
        posts = self._fetch_via_search_api(f"#{hashtag.lstrip('#')}", max_posts)
        if posts:
            out["posts"]  = posts[:max_posts]
            out["method"] = "search_api_with_hash"
            print(Fore.GREEN + f"   ✅ Search API (#prefix): {len(out['posts'])} posts")
            return out

        print(Fore.YELLOW + "   ↩️  Search API kosong → coba Page Navigate...")

        # Strategy 3: Navigate langsung
        posts = self._fetch_hashtag_via_page_navigate(hashtag, max_posts)
        if posts:
            out["posts"]  = posts[:max_posts]
            out["method"] = "page_navigate"
            print(Fore.GREEN + f"   ✅ Page Navigate: {len(out['posts'])} posts")
            return out

        print(Fore.RED + f"   ❌ Semua strategy gagal untuk #{hashtag}")
        out["error"] = "all_strategies_failed"
        return out

    # ════════════════════════════════════════════════════════════
    # DISCOVER — cari hashtag/user dari keyword
    # ════════════════════════════════════════════════════════════

    def _discover_hashtags(self, query: str) -> Dict:
        """
        Gunakan TikTok search suggest / autocomplete untuk
        menemukan hashtag relevan dari sebuah keyword.
        """
        result = {"hashtags": [], "users": []}

        # Endpoint suggest
        path = (
            f"/api/suggest/complete/"
            f"?keyword={quote(query)}"
            f"&scene=search_suggest"
            f"&aid=1988"
        )
        data = self._cdp_get_with_retry(path)
        if data:
            for sug in data.get("sug_list", []) or []:
                word = sug.get("sug_word", "") or sug.get("name", "")
                if word:
                    result["hashtags"].append({"name": word.lstrip("#"), "source": "suggest"})

        # Kalau suggest kosong, coba search hashtag endpoint
        if not result["hashtags"]:
            path2 = (
                f"/api/search/hashtag/full/"
                f"?keyword={quote(query)}"
                f"&count=10"
                f"&aid=1988"
            )
            data2 = self._cdp_get_with_retry(path2)
            if data2:
                for item in data2.get("challenge_list", []) or []:
                    ch = item.get("challenge_info", {}).get("challenge", {})
                    name = ch.get("title", "")
                    if name:
                        result["hashtags"].append({
                            "name":        name,
                            "video_count": (item.get("challenge_info", {}) or {}).get("stats", {}).get("videoCount", 0),
                            "source":      "search_hashtag",
                        })

        return result

    # ════════════════════════════════════════════════════════════
    # PARSING HELPERS
    # ════════════════════════════════════════════════════════════

    @staticmethod
    def _normalize_hashtag(raw: str) -> str:
        s = re.sub(r"\s+", "", (raw or "").strip().lstrip("#"))
        return s.lower()

    @staticmethod
    def _fmt_count(n) -> str:
        n = int(n or 0)
        if n >= 1_000_000_000:
            return f"{n/1_000_000_000:.1f}B"
        if n >= 1_000_000:
            return f"{n/1_000_000:.1f}M"
        if n >= 1_000:
            return f"{n/1_000:.1f}K"
        return str(n)

    @staticmethod
    def _media_priority_score(post: Dict) -> Tuple[int, int, int, int]:
        username = _canonical_media_account(post.get("username"))
        verified = bool(post.get("is_verified"))
        priority = 2 if username in PRIORITY_MEDIA_ACCOUNTS else (1 if verified else 0)
        engagement = int(post.get("like_count", 0) or 0) + int(post.get("comment_count", 0) or 0)
        views = int(post.get("play_count", 0) or 0)
        return (priority, int(post.get("create_time", 0) or 0), engagement, views)

    @staticmethod
    def _asset_url(value) -> str:
        if isinstance(value, str):
            return value
        if isinstance(value, dict):
            urls = value.get("url_list") or value.get("urlList") or []
            if isinstance(urls, list) and urls:
                return str(urls[0] or "")
            return str(value.get("url") or "")
        return ""

    @classmethod
    def _video_thumbnail(cls, video: object) -> str:
        if not isinstance(video, dict):
            return ""
        for key in (
            "cover",
            "originCover",
            "origin_cover",
            "dynamicCover",
            "dynamic_cover",
            "coverUrl",
            "cover_url",
            "thumbnail",
            "thumbnail_url",
        ):
            url = cls._asset_url(video.get(key))
            if url:
                return url
        return ""

    @staticmethod
    def _dedupe_queries(queries: List[str]) -> List[str]:
        unique: List[str] = []
        seen = set()
        for query in queries:
            clean = " ".join(str(query or "").split()).strip()
            key = clean.casefold()
            if not clean or key in seen:
                continue
            seen.add(key)
            unique.append(clean)
        return unique

    @staticmethod
    def _query_contains(normalized_query: str, concept: str) -> bool:
        normalized_concept = " ".join(
            re.findall(r"[a-z0-9]+", str(concept or "").lower())
        )
        return bool(
            normalized_concept
            and f" {normalized_concept} " in f" {normalized_query} "
        )

    @classmethod
    def _classify_keyword(cls, keyword: str) -> Dict[str, object]:
        phrase = " ".join(re.findall(r"[A-Za-z0-9]+", keyword)).strip()
        normalized = phrase.lower()
        issue = next(
            (
                concept
                for concept in SEARCH_ISSUE_PROFILES
                if cls._query_contains(normalized, concept)
            ),
            "",
        )
        location = next(
            (
                concept
                for concept in SEARCH_LOCATION_PROFILES
                if cls._query_contains(normalized, concept)
            ),
            "",
        )
        entity = next(
            (
                concept
                for concept in SEARCH_ENTITY_PROFILES
                if cls._query_contains(normalized, concept)
            ),
            "",
        )
        if issue and location:
            kind = "issue_location"
        elif issue and entity:
            kind = "issue_entity"
        elif entity:
            kind = "entity"
        elif issue:
            kind = "special_phrase"
        elif 2 <= len(normalized.split()) <= 4:
            # Capitalization is intentionally not evidence of identity. An
            # unknown multi-word phrase may be a person, organization, issue,
            # or location, so it receives the conservative fallback class and
            # never gets speculative aliases or contexts.
            kind = "possible_entity"
        else:
            kind = "special_phrase"
        return {
            "kind": kind,
            "phrase": phrase,
            "normalized": normalized,
            "issue": issue,
            "location": location,
            "entity": entity,
        }

    @classmethod
    def _tiered_keyword_query_plan(
        cls,
        keyword: str,
        tiered_keyword_variant_round: int = 0,
    ) -> Tuple[str, List[Dict[str, object]]]:
        classification = cls._classify_keyword(keyword)
        kind = str(classification["kind"])
        phrase = str(classification["phrase"])
        normalized = str(classification["normalized"])
        compact = re.sub(r"[^a-z0-9]+", "", normalized)
        levels: Dict[int, List[Tuple[str, str]]] = {
            1: [(phrase, "Top"), (compact, "Top"), (f"#{compact}", "Top")],
            2: [(phrase, "Latest")],
            3: [],
        }

        if kind == "entity":
            entity_key = str(classification["entity"])
            profile = SEARCH_ENTITY_PROFILES.get(entity_key, {})
            levels[2].extend(
                (alias, "Latest") for alias in profile.get("aliases", [])
            )
            levels[3].extend(
                (f"{phrase} {context}", "Latest")
                for context in profile.get("contexts", [])
            )
        elif kind == "issue_location":
            issue = str(classification["issue"])
            location = str(classification["location"])
            levels[2].extend(
                (f"{alias} {location}", "Latest")
                for alias in SEARCH_ISSUE_PROFILES.get(issue, [])
            )
            levels[3].extend(
                (f"{issue} {subregion} {location}", "Latest")
                for subregion in SEARCH_LOCATION_PROFILES.get(location, [])
            )
        elif kind == "issue_entity":
            issue = str(classification["issue"])
            entity = str(classification["entity"])
            levels[2].extend(
                (f"{entity} {alias}", "Latest")
                for alias in SEARCH_ISSUE_PROFILES.get(issue, [])
            )
            entity_profile = SEARCH_ENTITY_PROFILES.get(entity, {})
            levels[2].extend(
                (f"{alias} {issue}", "Latest")
                for alias in entity_profile.get("aliases", [])
            )
            levels[3].extend(
                (f"{phrase} {context}", "Latest")
                for context in entity_profile.get("contexts", [])
            )
        elif kind == "special_phrase":
            terms = [token for token in normalized.split() if token != "and"]
            for index, term in enumerate(terms):
                for alias in SEARCH_CONCEPT_ALIASES.get(term, []):
                    expanded = list(terms)
                    expanded[index] = alias
                    levels[2].append((" ".join(expanded), "Latest"))

        # possible_entity intentionally uses only the original phrase in
        # Latest after the conservative Level-1 forms. No alias is invented.

        seen = set()
        normalized_levels: Dict[int, List[Dict[str, object]]] = {1: [], 2: [], 3: []}
        for level in (1, 2, 3):
            for query, mode in levels[level]:
                clean = " ".join(str(query or "").split()).strip()
                key = (clean.casefold(), mode.casefold())
                if not clean or key in seen:
                    continue
                seen.add(key)
                normalized_levels[level].append(
                    {
                        "query": clean,
                        "mode": mode,
                        "level": level,
                        "classification": kind,
                    }
                )
                if len(normalized_levels[level]) >= TIERED_QUERY_LEVEL_LIMIT:
                    break

        selected_level = max(1, min(3, int(tiered_keyword_variant_round or 0) + 1))
        return kind, normalized_levels[selected_level]

    @staticmethod
    def _query_cursor_key(query: str, search_mode: str) -> str:
        clean_query = " ".join(str(query or "").split()).strip()
        clean_mode = str(search_mode or "Top").strip().lower() or "top"
        return f"{clean_query} | {clean_mode}"

    @classmethod
    def _keyword_query_plan(
        cls,
        keyword: str,
        media_only: bool,
        accounts: List[str],
        max_posts: int,
        require_all_terms: bool = False,
        tiered_keyword_variants: bool = False,
        tiered_keyword_variant_round: int = 0,
    ) -> Tuple[str, List[Dict[str, object]]]:
        if tiered_keyword_variants:
            return cls._tiered_keyword_query_plan(
                keyword,
                tiered_keyword_variant_round,
            )
        queries = cls._keyword_direct_queries(
            keyword,
            media_only,
            accounts,
            max_posts,
            require_all_terms,
            False,
            0,
        )
        return "legacy", [
            {
                "query": query,
                "mode": "Top",
                "level": 0,
                "classification": "legacy",
            }
            for query in queries
        ]

    @staticmethod
    def _keyword_direct_queries(
        keyword: str,
        media_only: bool,
        accounts: List[str],
        max_posts: int,
        require_all_terms: bool = False,
        tiered_keyword_variants: bool = False,
        tiered_keyword_variant_round: int = 0,
    ) -> List[str]:
        phrase = " ".join(re.findall(r"[A-Za-z0-9]+", keyword))
        normalized = phrase.lower()
        broad_terms = [token for token in normalized.split() if len(token) >= 3]
        if tiered_keyword_variants:
            _, plan = TikTokSearchScraper._tiered_keyword_query_plan(
                keyword,
                tiered_keyword_variant_round,
            )
            return [str(item["query"]) for item in plan]
        if not media_only:
            if require_all_terms and len(broad_terms) >= 2:
                compact = "".join(broad_terms)
                adjacent_pairs = [
                    f"{broad_terms[index]} {broad_terms[index + 1]}"
                    for index in range(len(broad_terms) - 1)
                ]
                anchor_pair = f"{broad_terms[0]} {broad_terms[-1]}"
                distinctive_terms = sorted(
                    broad_terms,
                    key=lambda token: (-len(token), broad_terms.index(token)),
                )
                # TikTok tidak menyediakan Boolean AND. Prioritaskan query yang
                # mempertahankan konteks sebelum kata tunggal; Core API tetap
                # menjadi penjaga akhir yang mewajibkan seluruh konsep.
                concept_queries = []
                for index, term in enumerate(broad_terms):
                    for alias in SEARCH_CONCEPT_ALIASES.get(term, []):
                        expanded = list(broad_terms)
                        expanded[index] = alias
                        concept_queries.append(" ".join(expanded))
                return TikTokSearchScraper._dedupe_queries(
                    [
                        keyword,
                        *concept_queries,
                        anchor_pair,
                        *reversed(adjacent_pairs),
                        f"#{compact}",
                        *distinctive_terms,
                    ]
                )[:8]
            return TikTokSearchScraper._dedupe_queries([keyword, *broad_terms])

        # Official-media mode keeps the complete issue phrase. Searching each
        # standalone token creates noisy results and multiplied browser calls.
        account_limit = min(MAX_PRIORITY_QUERIES, max(2, min(6, max_posts)))
        selected_accounts = list(dict.fromkeys(accounts))[:account_limit]
        return TikTokSearchScraper._dedupe_queries(
            [keyword, *[f"{keyword} {account}" for account in selected_accounts]]
        )

    def _parse_video_item(self, item: dict, source: str, rank: int) -> Optional[Dict]:
        """
        Parse item dari Challenge API / Search API.
        Field yang diambil: video_id, url, author, stats, caption, hashtags, dll.
        """
        if not item:
            return None

        # video id bisa di 'id' atau 'aweme_id'
        vid_id = str(item.get("id", "") or item.get("aweme_id", "") or "")
        if not vid_id:
            return None

        # Author
        author = item.get("author", {}) or {}
        username    = author.get("uniqueId", "") or author.get("unique_id", "")
        full_name   = author.get("nickname", "")
        is_verified = bool(author.get("verified", False))
        avatar_url = next(
            (
                self._asset_url(author.get(key))
                for key in ("avatarLarger", "avatarMedium", "avatarThumb", "avatar_larger", "avatar_thumb")
                if self._asset_url(author.get(key))
            ),
            "",
        )
        follower_count = int(
            author.get("followerCount", 0) or author.get("follower_count", 0) or 0
        )

        # Caption / desc
        desc = (item.get("desc", "") or "")[:500]

        # Hashtags dari textExtra
        hashtags = []
        for te in (item.get("textExtra", []) or []):
            ht = te.get("hashtagName", "") or te.get("hashtag_name", "")
            if ht:
                hashtags.append(ht)

        # Stats — bisa di 'stats' atau 'statsV2'
        stats   = item.get("stats", {}) or {}
        statsv2 = item.get("statsV2", {}) or {}

        def _s(key):
            v = stats.get(key, 0)
            if not v:
                v = statsv2.get(key, 0)
            try:
                return int(v or 0)
            except (ValueError, TypeError):
                return 0

        play_count    = _s("playCount")
        like_count    = _s("diggCount")
        comment_count = _s("commentCount")
        share_count   = _s("shareCount")
        collect_count = _s("collectCount")

        # Timestamps
        create_time = int(item.get("createTime", 0) or 0)
        try:
            created_iso = datetime.fromtimestamp(create_time).isoformat() if create_time else ""
        except Exception:
            created_iso = ""

        # Video duration
        video_info = item.get("video", {}) or {}
        duration   = int(video_info.get("duration", 0) or 0)

        # Music
        music      = item.get("music", {}) or {}
        music_title = music.get("title", "")

        # Thumbnail can be a string or an object with a URL list depending on
        # whether the item came from Search API, SIGI_STATE, or an embed page.
        thumb = self._video_thumbnail(video_info)

        # URL video
        url = f"https://www.tiktok.com/@{username}/video/{vid_id}" if username else f"https://www.tiktok.com/video/{vid_id}"

        return {
            "video_id":       vid_id,
            "url":            url,
            "username":       username,
            "full_name":      full_name,
            "is_verified":    is_verified,
            "avatar_url":     avatar_url,
            "follower_count": follower_count,
            "caption":        desc,
            "hashtags":       hashtags,
            "like_count":     like_count,
            "comment_count":  comment_count,
            "share_count":    share_count,
            "play_count":     play_count,
            "collect_count":  collect_count,
            "duration":       duration,
            "music_title":    music_title,
            "create_time":    create_time,
            "create_time_iso": created_iso,
            "thumbnail_url":  thumb,
            "source":         source,
            "rank":           rank,
        }

    def _parse_sigi_item(self, item: dict, source: str, rank: int) -> Optional[Dict]:
        """
        Parse item dari SIGI_STATE.ItemModule (format halaman).
        Sedikit berbeda field naming dari API response.
        """
        if not item:
            return None
        vid_id = str(item.get("id", "") or item.get("aweme_id", "") or "")
        if not vid_id:
            return None

        # Di SIGI_STATE, author bisa berupa string (uniqueId)
        author   = item.get("author", {})
        username = author if isinstance(author, str) else (author.get("uniqueId", "") or "")
        author_obj = {} if isinstance(author, str) else (author or {})
        avatar_url = next(
            (
                self._asset_url(author_obj.get(key))
                for key in ("avatarLarger", "avatarMedium", "avatarThumb", "avatar_larger", "avatar_thumb")
                if self._asset_url(author_obj.get(key))
            ),
            "",
        )

        stats = item.get("stats", {}) or {}

        def _s(key):
            try:
                return int(stats.get(key, 0) or 0)
            except Exception:
                return 0

        create_time = int(item.get("createTime", 0) or 0)
        try:
            created_iso = datetime.fromtimestamp(create_time).isoformat() if create_time else ""
        except Exception:
            created_iso = ""

        hashtags = []
        for te in (item.get("textExtra", []) or []):
            ht = te.get("hashtagName", "")
            if ht:
                hashtags.append(ht)

        video_info = item.get("video", {}) or {}
        music      = item.get("music", {}) or {}
        url = f"https://www.tiktok.com/@{username}/video/{vid_id}"

        return {
            "video_id":        vid_id,
            "url":             url,
            "username":        username,
            "full_name":       author_obj.get("nickname", ""),
            "is_verified":     bool(author_obj.get("verified", False)),
            "avatar_url":      avatar_url,
            "follower_count":  int(
                author_obj.get("followerCount", 0)
                or author_obj.get("follower_count", 0)
                or 0
            ),
            "caption":         (item.get("desc", "") or "")[:500],
            "hashtags":        hashtags,
            "like_count":      _s("diggCount"),
            "comment_count":   _s("commentCount"),
            "share_count":     _s("shareCount"),
            "play_count":      _s("playCount"),
            "collect_count":   _s("collectCount"),
            "duration":        int(video_info.get("duration", 0) or 0),
            "music_title":     music.get("title", ""),
            "create_time":     create_time,
            "create_time_iso": created_iso,
            "thumbnail_url":   self._video_thumbnail(video_info),
            "source":          source,
            "rank":            rank,
        }

    # ════════════════════════════════════════════════════════════
    # PUBLIC API
    # ════════════════════════════════════════════════════════════

    def search_hashtag(
        self,
        hashtag: str,
        max_posts: int = 60,
    ) -> Dict:
        """
        Scrape video dari sebuah hashtag TikTok.
        Return dict dengan posts, challenge_info, metadata.
        """
        tag = self._normalize_hashtag(hashtag)
        result: Dict = {
            "query":         hashtag,
            "hashtag":       tag,
            "scraped_at":    datetime.now().isoformat(),
            "scraped_date":  datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "success":       False,
            "total_fetched": 0,
            "method":        "",
            "challenge_info": {},
            "posts":         [],
            "error":         None,
        }
        if not tag:
            result["error"] = "Hashtag tidak valid"
            return result

        print(Fore.CYAN + "\n" + "=" * 70)
        print(Fore.CYAN + f"🔎 TIKTOK SEARCH HASHTAG: #{tag}  (max_posts={max_posts})")
        print(Fore.CYAN + "=" * 70)

        try:
            collected = self._collect_hashtag_posts(tag, max_posts)

            if collected.get("error") == "all_strategies_failed" and not collected["posts"]:
                result["error"] = (
                    "Semua strategy gagal. "
                    "Hashtag mungkin tidak ada atau sesi perlu di-refresh."
                )
                return result

            result.update({
                "posts":          collected["posts"],
                "total_fetched":  len(collected["posts"]),
                "challenge_info": collected.get("challenge_info", {}),
                "method":         collected.get("method", ""),
                "success":        True,
            })
            print(Fore.GREEN + f"\n✅ #{tag}: {result['total_fetched']} post via {result['method']}")

        except Exception as e:
            traceback.print_exc()
            result["error"] = str(e)

        return result

    def search_keyword(
        self,
        keyword: str,
        max_posts: int = 60,
        media_only: bool = True,
        official_media_accounts: Optional[List[str]] = None,
        require_all_terms: bool = False,
        continuation: Optional[Dict] = None,
        tiered_keyword_variants: bool = False,
        tiered_keyword_variant_round: int = 0,
    ) -> Dict:
        """
        Temukan kandidat melalui keyword, hashtag, dan related hashtag yang
        sudah didukung engine. Seluruh kandidat digabung sebelum Core API
        menerapkan filter tanggal, validasi semantik, deduplikasi, dan Top-N.
        """
        result: Dict = {
            "query":             keyword,
            "scraped_at":        datetime.now().isoformat(),
            "scraped_date":      datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "success":           False,
            "total_fetched":     0,
            "searched_sources":  [],
            "posts":             [],
            "error":             None,
        }
        kw = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", (keyword or "").strip())
        if not kw:
            result["error"] = "Keyword kosong"
            return result

        print(Fore.CYAN + "\n" + "=" * 70)
        print(Fore.CYAN + f"🔎 TIKTOK SEARCH KEYWORD: '{kw}'  (max_posts={max_posts})")
        print(Fore.CYAN + "=" * 70)

        try:
            self._search_verification_seen = False
            # The subprocess timeout starts before Chromium is opened. Count
            # browser startup inside the same budget so result serialization
            # and browser teardown retain a predictable safety margin.
            search_started_at = time.monotonic()
            search_deadline = search_started_at + KEYWORD_SEARCH_BUDGET_SECONDS
            normalized_query = " ".join(re.findall(r"[A-Za-z0-9]+", kw)).lower()
            seen: set  = set()
            agg:  List[Dict] = []
            raw_watermarks = (
                continuation.get("cursor_watermarks", {})
                if isinstance(continuation, dict)
                else {}
            )
            cursor_watermarks: Dict[str, Dict] = {
                str(query)[:200]: dict(state)
                for query, state in raw_watermarks.items()
                if isinstance(query, str) and isinstance(state, dict)
            }

            def _add(posts_list: List[Dict], source_tag: str):
                count = 0
                for p in posts_list:
                    key = p.get("video_id", "")
                    if not key or key in seen:
                        continue
                    seen.add(key)
                    p["search_source_tag"] = source_tag
                    agg.append(p)
                    count += 1
                return count

            configured_accounts = [
                _canonical_media_account(username)
                for username in (official_media_accounts or PRIORITY_MEDIA_ACCOUNT_LIST)
                if _canonical_media_account(username) in PRIORITY_MEDIA_ACCOUNTS
            ] or list(PRIORITY_MEDIA_ACCOUNT_LIST)
            allowed_media = set(configured_accounts)
            keyword_classification, query_plan = self._keyword_query_plan(
                kw,
                media_only,
                configured_accounts,
                max_posts,
                require_all_terms,
                tiered_keyword_variants,
                tiered_keyword_variant_round,
            )
            result["search_diagnostics"] = {
                "require_all_terms": require_all_terms,
                "tiered_keyword_variants": tiered_keyword_variants,
                "tiered_keyword_variant_round": max(
                    0, int(tiered_keyword_variant_round or 0)
                ),
                "collection_scope": "all_available",
                "date_filter_applied": False,
                "keyword_classification": keyword_classification,
                "planned_queries": [str(item["query"]) for item in query_plan],
                "planned_query_lanes": list(query_plan),
                "executed_queries": 0,
                "budget_seconds": KEYWORD_SEARCH_BUDGET_SECONDS,
                "recovery_retrieval_mode": RECOVERY_RETRIEVAL_MODE,
                "cursor_watermarks": cursor_watermarks,
            }

            def _checkpoint(stop_reason: str = "in_progress") -> None:
                checkpoint_posts = (
                    [
                        post
                        for post in agg
                        if _canonical_media_account(post.get("username")) in allowed_media
                    ]
                    if media_only
                    else list(agg)
                )
                checkpoint_posts = checkpoint_posts[:max_posts]
                # A zero-result checkpoint is not recoverable progress: if a
                # verification challenge follows, a hard timeout must not
                # turn that challenge into a successful empty search.
                if not checkpoint_posts:
                    return
                checkpoint = {
                    **result,
                    "success": True,
                    "error": None,
                    "posts": checkpoint_posts,
                    "total_fetched": len(checkpoint_posts),
                    "partial": len(checkpoint_posts) < max_posts,
                    "target_shortfall": max(0, max_posts - len(checkpoint_posts)),
                    "search_diagnostics": {
                        **result["search_diagnostics"],
                        "raw_unique_candidates": len(seen),
                        "returned_candidates": len(checkpoint_posts),
                        "elapsed_ms": round((time.monotonic() - search_started_at) * 1000),
                        "deadline_reached": time.monotonic() >= search_deadline,
                        "stop_reason": stop_reason,
                        "searched_sources": result["searched_sources"],
                        "checkpoint": True,
                    },
                }
                _write_search_checkpoint(checkpoint)

            self.initialize_browser()
            if "amran" in normalized_query and "gula" in normalized_query:
                query_plan.append({
                    "query": "mentan amran pabrik gula",
                    "mode": "Top",
                    "level": 0,
                    "classification": "legacy",
                })
            if "gula" in normalized_query and "tebu" in normalized_query:
                query_plan.append({
                    "query": "pabrik gula kebun tebu",
                    "mode": "Top",
                    "level": 0,
                    "classification": "legacy",
                })
            unique_query_plan: List[Dict[str, object]] = []
            planned_lane_keys = set()
            for lane in query_plan:
                direct_query = " ".join(str(lane.get("query") or "").split()).strip()
                search_mode = (
                    "Latest"
                    if str(lane.get("mode") or "Top").lower() == "latest"
                    else "Top"
                )
                lane_key = self._query_cursor_key(direct_query, search_mode).casefold()
                if not direct_query or lane_key in planned_lane_keys:
                    continue
                planned_lane_keys.add(lane_key)
                unique_query_plan.append({**lane, "query": direct_query, "mode": search_mode})
            result["search_diagnostics"]["planned_queries"] = [
                str(item["query"]) for item in unique_query_plan
            ]
            result["search_diagnostics"]["planned_query_lanes"] = list(unique_query_plan)
            for query_index, query_lane in enumerate(unique_query_plan):
                direct_query = str(query_lane["query"])
                search_mode = str(query_lane["mode"])
                if time.monotonic() >= search_deadline:
                    print(
                        Fore.YELLOW
                        + "   Batas waktu pencarian aman tercapai; menyimpan hasil yang sudah ditemukan."
                    )
                    break
                if not media_only and len(agg) >= max_posts:
                    break
                trusted_count = sum(
                    _canonical_media_account(post.get("username")) in allowed_media
                    for post in agg
                )
                if media_only and trusted_count >= max_posts:
                    break
                cursor_key = self._query_cursor_key(direct_query, search_mode)
                # Migrate a legacy Top-only cursor once. New state is always
                # isolated by query + mode so an exhausted Top lane cannot
                # suppress the same phrase in Latest mode.
                if (
                    cursor_key not in cursor_watermarks
                    and search_mode == "Top"
                    and isinstance(cursor_watermarks.get(direct_query), dict)
                ):
                    cursor_watermarks[cursor_key] = dict(cursor_watermarks[direct_query])
                query_state = cursor_watermarks.setdefault(cursor_key, {})
                is_recovery_round = (
                    tiered_keyword_variants
                    and int(tiered_keyword_variant_round or 0) > 0
                )
                page_only_recovery = (
                    is_recovery_round
                    and RECOVERY_RETRIEVAL_MODE == "page_only"
                )
                expected_scope = search_mode.lower()
                if is_recovery_round:
                    expected_scope += f":{RECOVERY_RETRIEVAL_MODE}"
                if query_state.get("retrieval_scope") != expected_scope:
                    query_state.clear()
                    query_state["retrieval_scope"] = expected_scope
                if query_state.get("exhausted") is True:
                    result["searched_sources"].append({
                        "query": direct_query[:80],
                        "mode": search_mode,
                        "cursor_key": cursor_key,
                        "method": f"{query_state.get('retrieval_method') or 'search_api'}_cursor",
                        "fetched": 0,
                        "requested_limit": 0,
                        "duration_ms": 0,
                        "resumed": True,
                        "exhausted": True,
                    })
                    continue
                resumed_from_cursor = bool(
                    query_state.get("offset")
                    or query_state.get("search_id")
                    or query_state.get("pages")
                )
                if not page_only_recovery:
                    print(
                        Fore.CYAN
                        + f"\n   [Direct Search API/{search_mode}] '{direct_query}'..."
                    )
                remaining = max(5, max_posts - trusted_count)
                query_limit = remaining
                query_deadline = search_deadline
                if require_all_terms:
                    query_limit = min(remaining, max(30, min(90, (max_posts + 3) // 4)))
                    queries_left = max(1, len(unique_query_plan) - query_index)
                    remaining_seconds = max(5.0, search_deadline - time.monotonic())
                    query_deadline = min(
                        search_deadline,
                        time.monotonic() + max(12.0, remaining_seconds / queries_left),
                    )
                query_started_at = time.monotonic()
                # Use signed general search with an explicit Top/Latest sort.
                # The Video route is intentionally retired because it can
                # render cards while returning no consumable item-search
                # payload to the actor.
                api_posts = (
                    []
                    if page_only_recovery
                    else self._fetch_via_search_api(
                        direct_query,
                        query_limit,
                        search_type="general",
                        search_mode=search_mode,
                        deadline=query_deadline,
                        continuation_state=query_state,
                    )
                )
                direct_posts = list(api_posts)
                api_fetched = len(api_posts)
                page_fetched = 0
                page_scroll_used = False
                retrieval_method = (
                    "top_page_human_scroll"
                    if page_only_recovery
                    else f"{search_mode.lower()}_search_api"
                )
                query_state["retrieval_method"] = retrieval_method
                allow_page_fallback = (
                    not api_posts
                    and query_index == 0
                    and search_mode == "Top"
                    and (not tiered_keyword_variants or int(tiered_keyword_variant_round or 0) == 0)
                    and time.monotonic() < query_deadline
                )
                if allow_page_fallback:
                    # Compatibility fallback for a cold/changed direct API.
                    # This browser path also stays on Top for collection.
                    query_state["exhausted"] = False
                    query_state["offset"] = 0
                    query_state["search_id"] = ""
                    direct_posts = self._fetch_via_search_page(
                        direct_query,
                        query_limit,
                        deadline=query_deadline,
                        continuation_state=query_state,
                    )
                    retrieval_method = "top_page_fallback"
                    query_state["retrieval_method"] = retrieval_method
                    page_fetched = len(direct_posts)

                # Recovery uses the browser Top page for every still-needed
                # query. In hybrid mode this supplements the signed API lane;
                # in page-only mode it is the sole source. The page lane owns
                # a nested cursor so its scroll watermark cannot corrupt an
                # API offset/search_id cursor. Sources are deduplicated later
                # by video_id in _add().
                recovery_page_scroll = (
                    is_recovery_round
                    and len(agg) < max_posts
                    and time.monotonic() < query_deadline
                )
                if recovery_page_scroll:
                    page_state = query_state.setdefault("top_page_scroll", {})
                    if not isinstance(page_state, dict):
                        page_state = {}
                        query_state["top_page_scroll"] = page_state
                    if page_state.get("exhausted") is not True:
                        page_scroll_used = True
                        page_limit = (
                            max(5, max_posts - len(agg))
                            if page_only_recovery
                            else max(5, min(query_limit, max_posts - len(agg)))
                        )
                        print(
                            Fore.CYAN
                            + f"   [Recovery Top Page/Human Scroll] '{direct_query}'..."
                        )
                        page_posts = self._fetch_via_search_page(
                            direct_query,
                            page_limit,
                            deadline=query_deadline,
                            continuation_state=page_state,
                        )
                        page_fetched = len(page_posts)
                        direct_posts.extend(page_posts)
                        retrieval_method = (
                            "top_page_human_scroll"
                            if page_only_recovery
                            else f"{retrieval_method}+top_page_scroll"
                        )
                        query_state["retrieval_method"] = retrieval_method
                        if page_only_recovery:
                            query_state["pages"] = int(page_state.get("pages", 0) or 0)
                            query_state["exhausted"] = page_state.get("exhausted") is True
                added_direct = _add(
                    direct_posts,
                    f"direct_{search_mode.lower()}_{direct_query[:20]}",
                )
                result["searched_sources"].append({
                    "query": direct_query[:80],
                    "mode": search_mode,
                    "cursor_key": cursor_key,
                    "method": retrieval_method,
                    "fetched": added_direct,
                    "api_fetched": api_fetched,
                    "page_fetched": page_fetched,
                    "page_scroll_used": page_scroll_used,
                    "requested_limit": query_limit,
                    "duration_ms": round((time.monotonic() - query_started_at) * 1000),
                    "resumed": resumed_from_cursor,
                    "next_offset": int(query_state.get("offset", 0) or 0),
                    "exhausted": query_state.get("exhausted") is True,
                })
                result["search_diagnostics"]["executed_queries"] += 1
                _checkpoint()
                print(
                    Fore.CYAN
                    + f"   +{added_direct} posts dari direct search (total: {len(agg)})"
                )
                has_next_query = query_index < len(unique_query_plan) - 1
                target_filled = (
                    len(agg) >= max_posts
                    if not media_only
                    else sum(
                        _canonical_media_account(post.get("username")) in allowed_media
                        for post in agg
                    )
                    >= max_posts
                )
                if has_next_query and not target_filled:
                    cooldown_seconds = random.uniform(QUERY_GAP_MIN, QUERY_GAP_MAX)
                    print(
                        Fore.CYAN
                        + f"   Cooldown antar-query {cooldown_seconds:.1f} detik"
                    )
                    time.sleep(cooldown_seconds)

            if (
                not media_only
                and not tiered_keyword_variants
                and time.monotonic() < search_deadline
            ):
                discovered = self._discover_hashtags(kw)
                compact_query = re.sub(r"[^a-z0-9]+", "", normalized_query)
                hashtag_candidates = [compact_query]
                hashtag_candidates.extend(
                    str(item.get("name") or "").strip().lstrip("#")
                    for item in discovered.get("hashtags", [])
                    if isinstance(item, dict)
                )
                for hashtag in list(dict.fromkeys(filter(None, hashtag_candidates)))[:3]:
                    if time.monotonic() >= search_deadline:
                        break
                    print(Fore.CYAN + f"\n   [Hashtag/Related Discovery] '#{hashtag}'...")
                    hashtag_result = self._collect_hashtag_posts(hashtag, max_posts)
                    added_hashtag = _add(
                        hashtag_result.get("posts", []),
                        f"hashtag_{hashtag[:20]}",
                    )
                    result["searched_sources"].append({
                        "query": f"#{hashtag}"[:80],
                        "method": hashtag_result.get("method") or "hashtag_search",
                        "fetched": added_hashtag,
                    })
                    _checkpoint()
                    time.sleep(random.uniform(QUERY_GAP_MIN, QUERY_GAP_MAX))

            media_posts = [
                post for post in agg
                if _canonical_media_account(post.get("username"))
                in allowed_media
            ]
            if media_only and media_posts:
                for post in media_posts:
                    post["media_canonical_username"] = _canonical_media_account(
                        post.get("username")
                    )
                agg = media_posts
                result["media_first"] = True
                result["media_accounts_found"] = sorted({
                    _canonical_media_account(post.get("username"))
                    for post in media_posts
                })
            elif media_only:
                agg = []
                result["media_first"] = False
                result["media_fallback_reason"] = (
                    "Tidak ada video akun media prioritas yang cocok; akun publik tidak digunakan."
                )

            # Core API applies the requested date window after this step.
            agg.sort(
                key=(
                    self._media_priority_score
                    if media_only
                    else lambda post: (
                        int(post.get("create_time", 0) or 0),
                        int(post.get("play_count", 0) or 0),
                        int(post.get("comment_count", 0) or 0),
                        int(post.get("like_count", 0) or 0),
                    )
                ),
                reverse=True,
            )
            agg = agg[:max_posts]
            for idx, p in enumerate(agg, 1):
                p["rank"] = idx

            if not agg and self._search_verification_seen:
                raise RuntimeError(
                    "TikTok CAPTCHA/verification memblokir pencarian; "
                    "hasil kosong bukan berarti tidak ada video."
                )

            result["posts"]         = agg
            result["total_fetched"] = len(agg)
            deadline_reached = time.monotonic() >= search_deadline
            target_reached = len(agg) >= max_posts
            empty = len(agg) == 0
            executed_states = [
                cursor_watermarks.get(
                    self._query_cursor_key(str(lane["query"]), str(lane["mode"])),
                    {},
                )
                for lane in unique_query_plan
                if isinstance(
                    cursor_watermarks.get(
                        self._query_cursor_key(str(lane["query"]), str(lane["mode"])),
                    ),
                    dict,
                )
                and int(
                    cursor_watermarks.get(
                        self._query_cursor_key(str(lane["query"]), str(lane["mode"])),
                        {},
                    ).get("pages", 0)
                    or 0
                )
                > 0
            ]
            source_exhausted = (
                not deadline_reached
                and len(executed_states) == len(unique_query_plan)
                and bool(executed_states)
                and all(state.get("exhausted") is True for state in executed_states)
            )
            empty_unverified = empty and not source_exhausted
            result["success"] = not empty_unverified
            result["empty"] = empty
            result["target_reached"] = target_reached
            result["partial"] = 0 < len(agg) < max_posts
            result["target_shortfall"] = max(0, max_posts - len(agg))
            result["outcome"] = (
                "target_reached"
                if target_reached
                else "empty_unverified"
                if empty_unverified
                else "empty_exhausted"
                if empty
                else "partial"
            )
            if empty_unverified:
                result["error"] = (
                    "SEARCH_EMPTY_UNVERIFIED: TikTok Top search returned no parsable "
                    "candidates; temporarily retryable without invalidating the session."
                )
            result["search_diagnostics"].update({
                "raw_unique_candidates": len(seen),
                "returned_candidates": len(agg),
                "elapsed_ms": round((time.monotonic() - search_started_at) * 1000),
                "deadline_reached": deadline_reached,
                "source_exhausted": source_exhausted,
                "stop_reason": (
                    "target_reached"
                    if target_reached
                    else "deadline_reached"
                    if deadline_reached
                    else "empty_unverified"
                    if empty_unverified
                    else "source_exhausted"
                    if empty
                    else "query_plan_exhausted"
                ),
                "searched_sources": result["searched_sources"],
            })
            result["retrieval_architecture"] = (
                "media_first_caption_search" if media_only else "general_ranked_caption_search"
            )
            # Persist before __exit__ closes Playwright. If Chromium teardown
            # stalls, the parent process can still return this completed data.
            _write_search_checkpoint(result)
            print(Fore.GREEN + f"\n✅ '{kw}': {len(agg)} post")

        except Exception as e:
            traceback.print_exc()
            result["error"] = str(e)

        return result

    def discover(self, query: str) -> Dict:
        """Temukan hashtag & user yang relevan untuk sebuah query."""
        result = {
            "query":      query,
            "scraped_at": datetime.now().isoformat(),
            "success":    False,
            "hashtags":   [],
            "users":      [],
            "error":      None,
        }
        if not (query or "").strip():
            result["error"] = "Query kosong"
            return result
        try:
            self.initialize_browser()
            disc             = self._discover_hashtags(query.strip())
            result["hashtags"] = disc.get("hashtags", [])
            result["users"]    = disc.get("users", [])
            result["success"]  = True
        except Exception as e:
            traceback.print_exc()
            result["error"] = str(e)
        return result

    def _save(self, data: Dict, filename: str) -> str:
        fp = os.path.join(OUTPUT_DIR, filename)
        with open(fp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2, default=str)
        print(Fore.GREEN + f"💾 Saved: {fp}")
        return fp

    def run(self):
        print(Fore.CYAN + "\n" + "=" * 70)
        print(Fore.CYAN + "  TIKTOK SEARCH SCRAPER")
        print(Fore.CYAN + "  Strategy: Challenge API → Search API → Page Navigate")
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
                res = self.search_hashtag(tag, max_posts=mp)
                self._save(
                    res,
                    f"tiktok_search_tag_{self._normalize_hashtag(tag)}"
                    f"_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json",
                )
            elif choice == "2":
                kw = input("Keyword: ").strip()
                if not kw:
                    continue
                raw = input("Max posts [60]: ").strip()
                mp  = int(raw) if raw.isdigit() else 60
                res = self.search_keyword(kw, max_posts=mp)
                self._save(res, f"tiktok_search_kw_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json")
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
    with TikTokSearchScraper() as scraper:
        scraper.run()
