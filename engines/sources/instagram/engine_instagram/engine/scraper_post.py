import os
import re
import json
import time
import random
import requests
from datetime import datetime
from typing import List, Dict, Optional
from collections import Counter
from cookie_injector import inject_cookies_sync, has_valid_session
from ig_fast_config import (
    FAST_POST,
    after_nav_sleep,
    comment_fetch_settle_sleep,
    goto_timeout_ms,
    goto_wait_until,
    homepage_sleep,
    navigate_instagram_home,
    likers_page_delay,
)
from scraper_checkpoint import CheckpointMixin
from request_governor import instagram_request_slot

from dotenv import load_dotenv
from colorama import Fore, init
from playwright.sync_api import sync_playwright, Page, BrowserContext, TimeoutError as PlaywrightTimeout

init(autoreset=True)
load_dotenv()

# ── CONFIG ─────────────────────────────────────────────────────────────────
HEADLESS               = os.getenv("HEADLESS", "true").lower() == "true"
PROXY                  = os.getenv("PROXY", "")
MAX_POSTS              = int(os.getenv("MAX_POSTS", 10))
DELAY_BETWEEN_REQUESTS = int(os.getenv("DELAY_BETWEEN_REQUESTS", 5))
MAX_COMMENTS           = int(os.getenv("MAX_COMMENTS", 100))
SENTIMENT_MODE         = os.getenv("SENTIMENT_MODE", "hybrid")

# ── REPLIES ────────────────────────────────────────────────────────────────
INCLUDE_REPLIES         = os.getenv("INCLUDE_REPLIES", "true").lower() == "true"
MAX_REPLIES_PER_COMMENT = int(os.getenv("MAX_REPLIES_PER_COMMENT", 20))

# ── UNLIMITED / SAFE MAX ───────────────────────────────────────────────────
# max_comments=0 → ambil semua (unlimited), max_pages sangat besar
# Safe maximum sebelum IG biasanya mulai rate-limit agresif
SAFE_MAX_COMMENTS  = int(os.getenv("SAFE_MAX_COMMENTS", 2000))   # batas aman sebelum risiko ban
UNLIMITED_MAX_PAGES = 500   # halaman GraphQL/CDP/REST untuk mode unlimited

# ── LIKERS ────────────────────────────────────────────────────────────────
LIKERS_CHECKPOINT_SIZE      = int(os.getenv("LIKERS_CHECKPOINT_SIZE", 200))
LIKERS_CHECKPOINT_DELAY_MIN = int(os.getenv("LIKERS_CHECKPOINT_DELAY_MIN", 8))
LIKERS_CHECKPOINT_DELAY_MAX = int(os.getenv("LIKERS_CHECKPOINT_DELAY_MAX", 15))
LIKERS_PAGE_DELAY_MIN       = float(os.getenv("LIKERS_PAGE_DELAY_MIN", 1.5))
LIKERS_PAGE_DELAY_MAX       = float(os.getenv("LIKERS_PAGE_DELAY_MAX", 3.0))

PROFILE_DIR    = os.getenv("PROFILE_DIR", "chrome_profile_playwright")
CHROME_PROFILE = os.path.join(os.getcwd(), PROFILE_DIR)

OUTPUT_DIR = "output"
os.makedirs(OUTPUT_DIR, exist_ok=True)
os.makedirs(CHROME_PROFILE, exist_ok=True)

GRAPHQL_QUERY_HASH = "97b41c52301f77ce508f55e66d17620e"


def _resolve_max_comments(max_comments: int) -> tuple[int, bool]:
    """
    Kembalikan (effective_limit, is_unlimited).
    max_comments=0  → unlimited mode (ambil sampai habis / SAFE_MAX_COMMENTS)
    max_comments>0  → pakai nilai tersebut
    """
    if max_comments <= 0:
        return SAFE_MAX_COMMENTS, True
    return max_comments, False


def _parse_compact_metric(value: str) -> int:
    """Ubah format metadata Instagram seperti 16K/1,2M menjadi integer."""
    normalized = re.sub(r"\s+", "", str(value or "").lower())
    suffix_match = re.search(r"(miliar|juta|ribu|rb|jt|[kmb])$", normalized)
    suffix = suffix_match.group(1) if suffix_match else ""
    multiplier = (
        1_000
        if suffix in ("k", "rb", "ribu")
        else 1_000_000
        if suffix in ("m", "jt", "juta")
        else 1_000_000_000
        if suffix in ("b", "miliar")
        else 1
    )
    digits = normalized[: -len(suffix)] if suffix else normalized
    try:
        if multiplier > 1:
            numeric = float(digits.replace(",", "."))
        else:
            numeric = float(re.sub(r"[.,](?=\d{3}(?:\D|$))", "", digits).replace(",", "."))
    except (TypeError, ValueError):
        return 0
    return max(0, int(round(numeric * multiplier)))


def _parse_instagram_meta_description(description: str) -> Dict:
    """Pisahkan engagement dari og:description agar tidak masuk ke caption."""
    text = str(description or "").strip()
    parsed = {"caption": text, "likes": 0, "comments": 0, "views": 0, "shares": 0}
    prefix_match = re.match(r"^(.{1,160}?)\s*[–—-]\s*(.+)$", text, re.S)
    if not prefix_match:
        return parsed

    label_fields = {
        "like": "likes",
        "likes": "likes",
        "suka": "likes",
        "comment": "comments",
        "comments": "comments",
        "komentar": "comments",
        "view": "views",
        "views": "views",
        "tayangan": "views",
        "share": "shares",
        "shares": "shares",
        "bagikan": "shares",
    }
    matches = re.findall(
        r"([\d.,]+\s*(?:k|m|b|rb|ribu|jt|juta|miliar)?)\s*"
        r"(likes?|suka|comments?|komentar|views?|tayangan|shares?|bagikan)\b",
        prefix_match.group(1),
        re.I,
    )
    if not matches:
        return parsed

    for amount, label in matches:
        parsed[label_fields[label.lower()]] = _parse_compact_metric(amount)

    caption = prefix_match.group(2).strip()
    wrapper = re.match(r"^[\w.]+\s+on\s+[^:]+:\s*(.+)$", caption, re.I | re.S)
    if wrapper:
        caption = wrapper.group(1).strip()
    if len(caption) >= 2 and caption[0] == caption[-1] and caption[0] in ('"', "'"):
        caption = caption[1:-1].strip()
    parsed["caption"] = caption
    return parsed


# ============================================================================
# MAIN SCRAPER
# ============================================================================

class InstagramScraperV16(CheckpointMixin):

    def __init__(self, sentiment_mode: str = SENTIMENT_MODE):
        self.context: Optional[BrowserContext] = None
        self.page: Optional[Page] = None
        self.session: Optional[requests.Session] = None
        self.playwright = None
        self._comment_fetch_diagnostics: Dict[str, str] = {}

        os.makedirs(CHROME_PROFILE, exist_ok=True)
        if has_valid_session():
            print(Fore.GREEN + "🍪 Login via cookie session")
        else:
            print(Fore.YELLOW + f"⚠️  Belum ada cookie session, pakai folder {CHROME_PROFILE}")
        print(Fore.GREEN + f"✅ Profile ditemukan: {CHROME_PROFILE}")

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    # ── HELPER ─────────────────────────────────────────────────

    def _require_page(self) -> Page:
        if self.page is None:
            raise RuntimeError("Browser belum di-inisialisasi. Panggil initialize_browser() dulu.")
        return self.page

    def _require_context(self) -> BrowserContext:
        if self.context is None:
            raise RuntimeError("Context belum dibuat. Panggil initialize_browser() dulu.")
        return self.context

    def _require_session(self) -> requests.Session:
        if self.session is None:
            raise RuntimeError("Session belum dibuat.")
        return self.session

    def _note_comment_fetch(self, strategy: str, outcome: str) -> None:
        """Record only bounded status labels; never retain response bodies or cookies."""
        self._comment_fetch_diagnostics[strategy] = outcome[:80]

    def _raise_for_comment_security_diagnostic(self, strategy: str) -> None:
        """Stop fallback fan-out when Instagram is rejecting or challenging the lane."""
        outcome = str(self._comment_fetch_diagnostics.get(strategy) or "").lower()
        self._raise_for_access_outcome(strategy, outcome)

    @staticmethod
    def _raise_for_access_outcome(strategy: str, outcome: str) -> None:
        """Convert provider security responses into a lane-level stop signal."""
        security_outcomes = {"http_401", "http_403", "http_429", "non_json", "provider_fail"}
        if outcome in security_outcomes:
            raise RuntimeError(
                f"Instagram access blocked [{strategy}:{outcome}]"
            )

    def _assert_safe_page_url(self) -> None:
        """Fail closed when Instagram redirects a lane to an account-security page."""
        page = self._require_page()
        normalized = str(page.url or "").lower()
        markers = {
            "/accounts/login": "Redirect login - session expired",
            "/challenge": "Instagram challenge detected",
            "/checkpoint": "Instagram checkpoint detected",
            "/accounts/scraping_warning": "Instagram scraping_warning detected",
            "/accounts/update_risky_contactpoint": "Instagram risky_contactpoint detected",
        }
        for marker, message in markers.items():
            if marker in normalized:
                raise RuntimeError(message)

    # ── BROWSER SETUP ──────────────────────────────────────────

    def _build_context(self) -> BrowserContext:
        self.playwright = sync_playwright().start()

        args = [
            "--start-maximized" if not HEADLESS else "",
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
        args = [a for a in args if a]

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
            viewport={"width": 1920, "height": 1080} if not HEADLESS else {"width": 1366, "height": 768},
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36",
            locale="en-US",
            timezone_id="Asia/Jakarta",
            bypass_csp=True,
            java_script_enabled=True,
        )

        context.on("page", lambda page: page.add_init_script(stealth_script))

        try:
            if has_valid_session():
                n = inject_cookies_sync(context)
                print(Fore.GREEN + f"🍪 Inject {n} cookies dari session file")
        except Exception as e:
            print(Fore.YELLOW + f"⚠️  Cookie inject dilewati: {e}")

        return context

    def initialize_browser(self):
        if self.context:
            return

        print(Fore.CYAN + "\n🌐 Membuka browser (Playwright)...")
        self.context = self._build_context()
        self.page = self.context.pages[0] if self.context.pages else self.context.new_page()
        page = self.page

        def block_heavy_resources(route):
            resource_type = route.request.resource_type
            url = route.request.url.lower()
            if resource_type in ["image", "media", "font"]:
                if "favicon" in url or "icon" in url:
                    route.continue_()
                else:
                    route.abort()
            else:
                route.continue_()

        page.route("**/*", block_heavy_resources)

        navigate_instagram_home(page)
        time.sleep(homepage_sleep())
        self._close_popups()

        if "login" in page.url:
            print(Fore.RED + "❌ Session expired. Jalankan login_helper_playwright.py.")
            self.close()
            raise RuntimeError("Instagram session expired; authenticated login is required")

        print(Fore.GREEN + "✅ Browser siap (LOGGED IN)")

    def _close_popups(self):
        page = self._require_page()
        popup_selectors = [
            "text=Not Now", "text=Sekarang tidak", "text=Cancel",
            "text=Batal", "text=Turn Off", "text=Save Info",
            "button:has-text('Not Now')",
        ]
        for selector in popup_selectors:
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
                self.page = None
            if self.playwright:
                self.playwright.stop()
                self.playwright = None
        except Exception:
            pass

    # ── REQUESTS SESSION ───────────────────────────────────────

    def _build_requests_session(self) -> requests.Session:
        # Reuse the HTTP connection pool together with the authenticated browser
        # lifecycle. Jobs are serialized on the dedicated Instagram session
        # thread, so refreshing cookies here is safe and avoids reconnecting for
        # every post.
        sess = self.session if self.session is not None else requests.Session()
        sess.cookies.clear()
        context = self._require_context()

        cookies = context.cookies()
        for cookie in cookies:
            name = cookie.get("name")
            value = cookie.get("value")
            if not name or value is None:
                continue
            sess.cookies.set(name, value, domain=cookie.get("domain", ".instagram.com"))

        csrf = next((c.get("value", "") for c in cookies if c.get("name") == "csrftoken"), "")

        sess.headers.update({
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
                          '(KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
            'Accept': '*/*',
            'Accept-Language': 'en-US,en;q=0.9',
            'X-IG-App-ID': '936619743392459',
            'X-ASBD-ID': '129477',
            'X-IG-WWW-Claim': '0',
            'X-CSRFToken': csrf,
            'X-Requested-With': 'XMLHttpRequest',
            'Sec-Fetch-Dest': 'empty',
            'Sec-Fetch-Mode': 'cors',
            'Sec-Fetch-Site': 'same-origin',
            'Referer': 'https://www.instagram.com/',
            'Origin': 'https://www.instagram.com',
        })
        return sess

    # ── EXTRACT MEDIA ID ───────────────────────────────────────

    @staticmethod
    def _media_id_from_shortcode(shortcode: str) -> Optional[str]:
        """
        Decode media_id (PK) langsung dari shortcode — deterministik, tanpa
        bergantung ke isi halaman. Instagram kadang TIDAK menyisipkan media_id
        di <script> saat navigasi post ke-2/3 dst dalam sesi browser yang sama,
        bikin REST/CDP gagal & komentar/likers jadi 0. Fallback ini menjamin
        media_id selalu tersedia.

        Shortcode = base64 (alfabet URL-safe IG) dari angka media PK.
        """
        if not shortcode or shortcode == "unknown":
            return None
        alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
        media_id = 0
        for ch in shortcode:
            idx = alphabet.find(ch)
            if idx < 0:
                return None  # karakter tak dikenal → biarkan path lain yang urus
            media_id = media_id * 64 + idx
        return str(media_id) if media_id > 0 else None

    def _get_media_id(self) -> Optional[str]:
        page = self._require_page()
        try:
            return page.evaluate(r"""() => {
                const scripts = Array.from(document.querySelectorAll('script'));
                for (const s of scripts) {
                    const txt = s.textContent || '';
                    const m = txt.match(/"media_id":"(\d+)"/)
                        || txt.match(/"id":"(\d+_\d+)"/)
                        || txt.match(/instagram:\/\/media\?id=(\d+)/);
                    if (m) return m[1].split('_')[0];
                }
                const meta = document.querySelector('meta[property="al:ios:url"]');
                if (meta) {
                    const m = meta.content.match(/id=(\d+)/);
                    if (m) return m[1];
                }
                return null;
            }""")
        except Exception:
            return None

    def _get_owner_username(self) -> str:
        page = self._require_page()
        try:
            owner = page.evaluate(r"""() => {
                const cleanUser = (u) => (u || '').trim().replace(/^@/, '').toLowerCase();

                const title = (document.querySelector('meta[property="og:title"]')?.content) || '';
                const desc  = (document.querySelector('meta[property="og:description"]')?.content) || '';

                let m = title.match(/@([\w.]+)/);
                if (m) return cleanUser(m[1]);

                m = desc.match(/comments?\s*-\s*([\w.]+)\s+on\b/i)
                    || title.match(/comments?\s*-\s*([\w.]+)\s+on\b/i);
                if (m) return cleanUser(m[1]);

                m = title.match(/^([\w.]+)\s+on\s+Instagram/i);
                if (m) return cleanUser(m[1]);

                const scripts = Array.from(document.querySelectorAll('script[type="application/json"]'));
                for (const s of scripts) {
                    const t = s.textContent || '';
                    const mm = t.match(/"owner":\{[^}]*?"username":"([\w.]+)"/);
                    if (mm) return cleanUser(mm[1]);
                }

                return '';
            }""")

            if owner and owner not in ("instagram", "p", "reel", "tv"):
                return owner
        except Exception:
            pass
        return ""

    # ── EXTRACT ENGAGEMENT METRICS ─────────────────────────────

    def _fetch_media_info_rest(self, media_id: str) -> Dict:
        url = f"https://www.instagram.com/api/v1/media/{media_id}/info/"
        try:
            sess = self._require_session()
            with instagram_request_slot("media_info_rest", "/api/v1/media/:id/info/"):
                resp = sess.get(url, timeout=15)
            if resp.status_code != 200:
                self._raise_for_access_outcome("media_info_rest", f"http_{resp.status_code}")
                return {}
            if 'json' not in resp.headers.get('content-type', ''):
                self._raise_for_access_outcome("media_info_rest", "non_json")
                return {}

            data = resp.json()
            items = data.get("items", [])
            if not items:
                return {}

            item = items[0]
            metrics = {}

            view_count = item.get("view_count") or item.get("ig_play_count") or item.get("video_view_count") or 0
            play_count = item.get("play_count") or item.get("ig_play_count") or item.get("video_play_count") or 0
            metrics["video_views"] = int(view_count)
            metrics["play_count"]  = int(play_count)

            reshare   = item.get("reshare_count", 0) or 0
            direct    = item.get("direct_send_count", 0) or 0
            share_alt = item.get("share_count", 0) or 0
            metrics["shares_count"]      = int(reshare + direct) if (reshare or direct) else int(share_alt)
            metrics["reshare_count"]     = int(reshare)
            metrics["direct_send_count"] = int(direct)

            saves_raw = item.get("saved_count") or item.get("save_count") or 0
            metrics["saves_count"] = int(saves_raw)

            like_info = item.get("like_count") or item.get("likes", {})
            if isinstance(like_info, dict):
                metrics["likes"] = int(like_info.get("count", 0))
            else:
                metrics["likes"] = int(like_info or 0)

            user = item.get("user", {}) or item.get("owner", {}) or {}
            uname = user.get("username", "")
            if uname:
                metrics["owner_username"] = uname

            media_type_map = {1: "PHOTO", 2: "VIDEO", 8: "CAROUSEL"}
            metrics["media_type"]   = media_type_map.get(item.get("media_type", 0), "UNKNOWN")
            metrics["product_type"] = item.get("product_type", "")

            # Extract thumbnail URL
            thumb = ""
            img_cands = (item.get("image_versions2") or {}).get("candidates", []) or []
            if img_cands:
                thumb = img_cands[0].get("url", "")
            if not thumb:
                thumb = item.get("thumbnail_src") or item.get("display_url") or ""
            metrics["thumbnail_url"] = thumb

            return metrics

        except Exception as e:
            if str(e).startswith("Instagram access blocked"):
                raise
            if self.session:
                print(Fore.YELLOW + f"   ⚠️  REST media info error: {e}")
            return {}

    def _fetch_media_info_cdp(self, media_id: str) -> Dict:
        page = self._require_page()
        try:
            with instagram_request_slot("media_info_cdp", "/api/v1/media/:id/info/"):
                result = page.evaluate(r"""async (mediaId) => {
                let responseStatus = 0;
                let contentType = '';
                try {
                    const resp = await fetch(`/api/v1/media/${mediaId}/info/`, {
                        method: 'GET',
                        credentials: 'include',
                        headers: {
                            'X-IG-App-ID': '936619743392459',
                            'X-ASBD-ID': '129477',
                            'X-Requested-With': 'XMLHttpRequest',
                            'Accept': '*/*',
                        }
                    });
                    responseStatus = resp.status;
                    contentType = resp.headers.get('content-type') || '';
                    const data = await resp.json();
                    return {ok: true, data: data, status: responseStatus,
                            content_type: contentType};
                } catch(e) {
                    return {ok: false, error: e.toString(), status: responseStatus,
                            content_type: contentType};
                }
                }""", media_id)

            if not result.get("ok"):
                status = int(result.get("status") or 0)
                outcome = (
                    f"http_{status}" if status and status != 200 else
                    "non_json" if "json" not in str(result.get("content_type") or "") else
                    "fetch_error"
                )
                self._raise_for_access_outcome("media_info_cdp", outcome)
                return {}

            status = int(result.get("status") or 0)
            if status and status != 200:
                self._raise_for_access_outcome("media_info_cdp", f"http_{status}")
                return {}

            data = result["data"]
            items = data.get("items", [])
            if not items:
                return {}

            item = items[0]
            metrics = {}

            view_count = item.get("view_count") or item.get("ig_play_count") or item.get("video_view_count") or 0
            play_count = item.get("play_count") or item.get("ig_play_count") or item.get("video_play_count") or 0
            metrics["video_views"] = int(view_count)
            metrics["play_count"]  = int(play_count)

            reshare   = item.get("reshare_count", 0) or 0
            direct    = item.get("direct_send_count", 0) or 0
            share_alt = item.get("share_count", 0) or 0
            metrics["shares_count"]      = int(reshare + direct) if (reshare or direct) else int(share_alt)
            metrics["reshare_count"]     = int(reshare)
            metrics["direct_send_count"] = int(direct)

            metrics["saves_count"] = int(item.get("saved_count") or item.get("save_count") or 0)

            like_info = item.get("like_count") or item.get("likes", {})
            if isinstance(like_info, dict):
                metrics["likes"] = int(like_info.get("count", 0))
            else:
                metrics["likes"] = int(like_info or 0)

            user = item.get("user", {}) or item.get("owner", {}) or {}
            uname = user.get("username", "")
            if uname:
                metrics["owner_username"] = uname

            media_type_map = {1: "PHOTO", 2: "VIDEO", 8: "CAROUSEL"}
            metrics["media_type"]   = media_type_map.get(item.get("media_type", 0), "UNKNOWN")
            metrics["product_type"] = item.get("product_type", "")

            # Extract thumbnail URL
            thumb = ""
            img_cands = (item.get("image_versions2") or {}).get("candidates", []) or []
            if img_cands:
                thumb = img_cands[0].get("url", "")
            if not thumb:
                thumb = item.get("thumbnail_src") or item.get("display_url") or ""
            metrics["thumbnail_url"] = thumb

            return metrics

        except Exception as e:
            if str(e).startswith("Instagram access blocked"):
                raise
            print(Fore.YELLOW + f"   ⚠️  CDP media info error: {e}")
            return {}

    def _fetch_media_info_from_page(self) -> Dict:
        page = self._require_page()
        try:
            metrics = page.evaluate(r"""() => {
                const scripts = Array.from(document.querySelectorAll('script[type="application/json"]'));
                let combined = {};
                for (const s of scripts) {
                    try {
                        const data = JSON.parse(s.textContent);
                        const str  = JSON.stringify(data);
                        const pc = str.match(/"play_count":(\d+)/);
                        if (pc) combined.play_count = parseInt(pc[1]);
                        const vc = str.match(/"video_view_count":(\d+)/);
                        if (vc) combined.video_views = parseInt(vc[1]);
                        const igp = str.match(/"ig_play_count":(\d+)/);
                        if (igp && !combined.play_count) combined.play_count = parseInt(igp[1]);
                        const sv = str.match(/"saved_count":(\d+)/);
                        if (sv) combined.saves_count = parseInt(sv[1]);
                        const rc = str.match(/"reshare_count":(\d+)/);
                        if (rc) combined.reshare_count = parseInt(rc[1]);
                        const sc = str.match(/"share_count":(\d+)/);
                        if (sc) combined.shares_count = parseInt(sc[1]);
                        const mt = str.match(/"media_type":(\d)/);
                        if (mt) {
                            const map = {1:"PHOTO", 2:"VIDEO", 8:"CAROUSEL"};
                            combined.media_type = map[mt[1]] || "UNKNOWN";
                        }
                        const pt = str.match(/"product_type":"([^"]+)"/);
                        if (pt) combined.product_type = pt[1];
                        const ou = str.match(/"owner":\{[^}]*?"username":"([\w.]+)"/);
                        if (ou && !combined.owner_username) combined.owner_username = ou[1];
                    } catch(e) {}
                }
                return combined;
            }""")
            return metrics if metrics else {}
        except Exception as e:
            print(Fore.YELLOW + f"   ⚠️  Page source metrics error: {e}")
            return {}

    def _get_engagement_metrics(self, media_id: str) -> Dict:
        default = {
            "video_views": 0, "play_count": 0,
            "shares_count": 0, "reshare_count": 0,
            "direct_send_count": 0, "saves_count": 0,
            "media_type": "UNKNOWN", "product_type": "",
        }

        print(Fore.CYAN + "\n📊 Mengambil engagement metrics...")

        metrics = {}
        if media_id:
            metrics = self._fetch_media_info_rest(media_id)
            if metrics:
                print(Fore.GREEN + f"   ✅ Metrics via REST: views={metrics.get('video_views',0):,} "
                      f"plays={metrics.get('play_count',0):,} "
                      f"shares={metrics.get('shares_count',0):,} "
                      f"saves={metrics.get('saves_count',0):,}")

        if not metrics and media_id:
            print(Fore.YELLOW + "   ↩️  Fallback ke CDP...")
            metrics = self._fetch_media_info_cdp(media_id)

        if not metrics:
            print(Fore.YELLOW + "   ↩️  Fallback ke page source...")
            metrics = self._fetch_media_info_from_page()

        merged = {**default, **{k: v for k, v in metrics.items() if v}}
        return merged

    # ============================================================
    # STRATEGY 1: GraphQL GET (PRIMARY - parent comments)
    # ============================================================

    def _fetch_via_graphql(self, shortcode: str, max_comments: int) -> List[Dict]:
        """
        max_comments=0 → unlimited (hingga SAFE_MAX_COMMENTS atau sampai habis).
        """
        effective_limit, is_unlimited = _resolve_max_comments(max_comments)

        all_comments: List[Dict] = []
        end_cursor = None
        page_num = 0
        max_pages = UNLIMITED_MAX_PAGES if is_unlimited else 100
        sess = self._require_session()

        if is_unlimited:
            print(Fore.YELLOW + f"   ♾️  Mode UNLIMITED aktif — target maks {effective_limit:,} komentar")

        while len(all_comments) < effective_limit and page_num < max_pages:
            page_num += 1

            variables = {"shortcode": shortcode, "first": 50}
            if end_cursor:
                variables["after"] = end_cursor

            try:
                with instagram_request_slot("comments_graphql", "/graphql/query/"):
                    resp = sess.get(
                        "https://www.instagram.com/graphql/query/",
                        params={"query_hash": GRAPHQL_QUERY_HASH, "variables": json.dumps(variables)},
                        timeout=20,
                    )

                if resp.status_code == 429:
                    self._note_comment_fetch("graphql", "http_429")
                    print(Fore.YELLOW + "   ⚠️  429 Rate limit; hentikan lane")
                    break
                if resp.status_code != 200:
                    self._note_comment_fetch("graphql", f"http_{resp.status_code}")
                    print(Fore.YELLOW + f"   ⚠️  GraphQL status {resp.status_code}")
                    break
                if 'json' not in resp.headers.get('content-type', ''):
                    self._note_comment_fetch("graphql", "non_json")
                    print(Fore.YELLOW + "   ⚠️  GraphQL response bukan JSON")
                    break

                data = resp.json()
                if data.get("status") == "fail":
                    self._note_comment_fetch("graphql", "provider_fail")
                    print(Fore.YELLOW + f"   ⚠️  GraphQL fail: {data.get('message', '')}")
                    break

                media = data.get("data", {}).get("shortcode_media", {})
                comment_edge = media.get("edge_media_to_parent_comment", {})
                edges = comment_edge.get("edges", [])
                page_info = comment_edge.get("page_info", {})

                if not edges:
                    self._note_comment_fetch("graphql", "empty_edges")
                    print(Fore.YELLOW + f"   GraphQL kosong: edge_count={comment_edge.get('count', 0)}")
                    break

                for e in edges:
                    n = e.get("node", {})
                    username = n.get("owner", {}).get("username", "")
                    text = n.get("text", "")
                    if not username or not text:
                        continue

                    all_comments.append({
                        "username":    username,
                        "text":        text,
                        "comment_id":  n.get("id", ""),
                        "like_count":  n.get("edge_liked_by", {}).get("count", 0),
                        "created_at":  n.get("created_at", 0),
                        "reply_count": n.get("edge_threaded_comments", {}).get("count", 0),
                    })

                    if len(all_comments) >= effective_limit:
                        break

                print(Fore.CYAN + f"   📡 GraphQL page {page_num}: +{len(edges)} (total {len(all_comments)})")
                if all_comments:
                    self._note_comment_fetch("graphql", "comments_returned")

                if not page_info.get("has_next_page"):
                    print(Fore.GREEN + "   ✅ Sudah halaman terakhir")
                    break
                end_cursor = page_info.get("end_cursor")
                if not end_cursor:
                    break

                # Unlimited mode: jeda sedikit lebih lama antar halaman
                delay = random.uniform(2.5, 4.5) if is_unlimited else random.uniform(2.0, 3.5)
                time.sleep(delay)

            except Exception as e:
                self._note_comment_fetch("graphql", f"exception_{type(e).__name__}")
                print(Fore.RED + f"   ❌ GraphQL error: {e}")
                break

        return all_comments

    # ============================================================
    # STRATEGY 2: CDP Fetch (FALLBACK - parent comments)
    # ============================================================

    def _fetch_via_cdp(self, media_id: str, max_comments: int) -> List[Dict]:
        """
        max_comments=0 → unlimited.
        """
        effective_limit, is_unlimited = _resolve_max_comments(max_comments)

        all_comments: List[Dict] = []
        next_min_id = None
        page_num = 0
        max_pages = UNLIMITED_MAX_PAGES if is_unlimited else 50
        page = self._require_page()

        while len(all_comments) < effective_limit and page_num < max_pages:
            page_num += 1

            try:
                with instagram_request_slot("comments_cdp", "/api/v1/media/:id/comments/"):
                    result = page.evaluate(r"""(params) => {
                     const { mediaId, minId } = params;
                     return (async () => {
                         let responseStatus = 0;
                         let contentType = '';
                         try {
                            let url = `/api/v1/media/${mediaId}/comments/?can_support_threading=true`;
                            if (minId) url += `&min_id=${encodeURIComponent(minId)}`;
                             const resp = await fetch(url, {
                                method: 'GET',
                                credentials: 'include',
                                headers: {
                                    'X-IG-App-ID': '936619743392459',
                                    'X-ASBD-ID': '129477',
                                    'X-Requested-With': 'XMLHttpRequest',
                                    'Accept': '*/*',
                                }
                             });
                             responseStatus = resp.status;
                             contentType = resp.headers.get('content-type') || '';
                             const data = await resp.json();
                             return {ok: true, data: data, status: responseStatus,
                                     content_type: contentType};
                         } catch(e) {
                             return {ok: false, error: e.name || 'Error', status: responseStatus,
                                     content_type: contentType};
                        }
                    })();
                    }""", {"mediaId": media_id, "minId": next_min_id})

                if not result.get("ok"):
                    status = int(result.get("status") or 0)
                    self._note_comment_fetch(
                        "cdp",
                        f"http_{status}" if status and status != 200 else
                        "non_json" if "json" not in str(result.get("content_type") or "") else
                        f"exception_{result.get('error') or 'unknown'}",
                    )
                    break

                status = int(result.get("status") or 0)
                if status and status != 200:
                    self._note_comment_fetch("cdp", f"http_{status}")

                data = result["data"]
                comments_raw = data.get("comments", [])

                if not comments_raw:
                    if "cdp" not in self._comment_fetch_diagnostics:
                        self._note_comment_fetch("cdp", "empty_response")
                    print(
                        Fore.YELLOW
                        + f"   CDP kosong: comment_count={data.get('comment_count')} "
                          f"has_more={data.get('has_more_comments')} "
                          f"disabled={data.get('comments_disabled')}"
                    )
                    break

                for c in comments_raw:
                    username = c.get("user", {}).get("username", "")
                    text = c.get("text", "")
                    if not username or not text:
                        continue

                    all_comments.append({
                        "username":    username,
                        "text":        text,
                        "comment_id":  str(c.get("pk", "")),
                        "like_count":  c.get("comment_like_count", 0),
                        "created_at":  c.get("created_at", 0),
                        "reply_count": c.get("child_comment_count", 0),
                    })

                    if len(all_comments) >= effective_limit:
                        break

                print(Fore.CYAN + f"   📡 CDP page {page_num}: +{len(comments_raw)} (total {len(all_comments)})")
                if all_comments:
                    self._note_comment_fetch("cdp", "comments_returned")

                next_min_id = data.get("next_min_id")
                if not next_min_id or not data.get("has_more_comments", False):
                    break

                delay = random.uniform(2.5, 4.5) if is_unlimited else random.uniform(2.0, 3.5)
                time.sleep(delay)

            except Exception as e:
                self._note_comment_fetch("cdp", f"exception_{type(e).__name__}")
                print(Fore.RED + f"   ❌ CDP error: {e}")
                break

        return all_comments

    # ============================================================
    # STRATEGY 3: REST API (LAST RESORT - parent comments)
    # ============================================================

    def _fetch_via_rest(self, media_id: str, max_comments: int) -> List[Dict]:
        """
        max_comments=0 → unlimited.
        """
        effective_limit, is_unlimited = _resolve_max_comments(max_comments)

        all_comments: List[Dict] = []
        next_min_id = None
        page_num = 0
        max_pages = UNLIMITED_MAX_PAGES if is_unlimited else 50
        sess = self._require_session()

        while len(all_comments) < effective_limit and page_num < max_pages:
            page_num += 1

            url = f"https://www.instagram.com/api/v1/media/{media_id}/comments/"
            params = {"can_support_threading": "true"}
            if next_min_id:
                params["min_id"] = next_min_id

            try:
                with instagram_request_slot("comments_rest", "/api/v1/media/:id/comments/"):
                    resp = sess.get(url, params=params, timeout=15)

                if resp.status_code == 429:
                    self._note_comment_fetch("rest", "http_429")
                    print(Fore.YELLOW + "   ⚠️  429; hentikan lane")
                    break
                if resp.status_code != 200:
                    self._note_comment_fetch("rest", f"http_{resp.status_code}")
                    break
                if 'json' not in resp.headers.get('content-type', ''):
                    self._note_comment_fetch("rest", "non_json")
                    break

                data = resp.json()
                comments_raw = data.get("comments", [])
                if not comments_raw:
                    self._note_comment_fetch("rest", "empty_response")
                    print(
                        Fore.YELLOW
                        + f"   REST kosong: comment_count={data.get('comment_count')} "
                          f"has_more={data.get('has_more_comments')} "
                          f"disabled={data.get('comments_disabled')}"
                    )
                    break

                for c in comments_raw:
                    username = c.get("user", {}).get("username", "")
                    text = c.get("text", "")
                    if not username or not text:
                        continue

                    all_comments.append({
                        "username":    username,
                        "text":        text,
                        "comment_id":  str(c.get("pk", "")),
                        "like_count":  c.get("comment_like_count", 0),
                        "created_at":  c.get("created_at", 0),
                        "reply_count": c.get("child_comment_count", 0),
                    })

                    if len(all_comments) >= effective_limit:
                        break

                print(Fore.CYAN + f"   📡 REST page {page_num}: +{len(comments_raw)} (total {len(all_comments)})")
                if all_comments:
                    self._note_comment_fetch("rest", "comments_returned")

                next_min_id = data.get("next_min_id")
                if not next_min_id or not data.get("has_more_comments", False):
                    break

                delay = random.uniform(2.5, 4.5) if is_unlimited else random.uniform(2.0, 3.5)
                time.sleep(delay)

            except Exception as e:
                self._note_comment_fetch("rest", f"exception_{type(e).__name__}")
                print(Fore.RED + f"   ❌ REST error: {e}")
                break

        return all_comments

    # ============================================================
    # REPLIES (CHILD COMMENTS)
    # ============================================================

    def _parse_reply(self, c: Dict, parent_pk: str) -> Optional[Dict]:
        username = c.get("user", {}).get("username", "")
        text = c.get("text", "")
        if not username or not text:
            return None
        return {
            "username":          username,
            "text":              text,
            "comment_id":        str(c.get("pk", "")),
            "like_count":        c.get("comment_like_count", 0) or 0,
            "created_at":        c.get("created_at", 0) or 0,
            "parent_comment_id": str(parent_pk),
        }

    def _fetch_replies_via_cdp(self, media_id: str, parent_pk: str, max_replies: int) -> List[Dict]:
        all_replies: List[Dict] = []
        next_max_id: Optional[str] = None
        page_num = 0
        max_pages = 5
        page = self._require_page()

        while len(all_replies) < max_replies and page_num < max_pages:
            page_num += 1
            try:
                with instagram_request_slot(
                    "replies_cdp", "/api/v1/media/:id/comments/:comment/child_comments/"
                ):
                    result = page.evaluate(r"""(params) => {
                    const { mediaId, parentPk, maxId } = params;
                    return (async () => {
                        let responseStatus = 0;
                        let contentType = '';
                        try {
                            let url = `/api/v1/media/${mediaId}/comments/${parentPk}/child_comments/`;
                            if (maxId) url += `?max_id=${encodeURIComponent(maxId)}`;
                            const resp = await fetch(url, {
                                method: 'GET',
                                credentials: 'include',
                                headers: {
                                    'X-IG-App-ID': '936619743392459',
                                    'X-ASBD-ID': '129477',
                                    'X-Requested-With': 'XMLHttpRequest',
                                    'Accept': '*/*',
                                }
                            });
                            responseStatus = resp.status;
                            contentType = resp.headers.get('content-type') || '';
                            const data = await resp.json();
                            return {ok: true, status: responseStatus, data: data,
                                    content_type: contentType};
                        } catch(e) {
                            return {ok: false, error: e.toString(), status: responseStatus,
                                    content_type: contentType};
                        }
                    })();
                    }""", {"mediaId": media_id, "parentPk": parent_pk, "maxId": next_max_id})

                if not result.get("ok"):
                    status = int(result.get("status") or 0)
                    outcome = (
                        f"http_{status}" if status and status != 200 else
                        "non_json" if "json" not in str(result.get("content_type") or "") else
                        "fetch_error"
                    )
                    self._note_comment_fetch("replies_cdp", outcome)
                    self._raise_for_access_outcome("replies_cdp", outcome)
                    break
                if result.get("status") and result["status"] != 200:
                    outcome = f"http_{int(result['status'])}"
                    self._note_comment_fetch("replies_cdp", outcome)
                    self._raise_for_access_outcome("replies_cdp", outcome)
                    break

                data = result.get("data") or {}
                raw = data.get("child_comments") or data.get("comments") or []
                if not raw:
                    break

                for c in raw:
                    parsed = self._parse_reply(c, parent_pk)
                    if parsed:
                        all_replies.append(parsed)
                    if len(all_replies) >= max_replies:
                        break

                next_max_id = data.get("next_max_id") or data.get("next_min_id")
                has_more = data.get("has_more_comments") or data.get("has_more_headload_comments") or False
                if not next_max_id or not has_more:
                    break

                time.sleep(random.uniform(0.5, 1.2))

            except Exception as e:
                if str(e).startswith("Instagram access blocked"):
                    raise
                print(Fore.YELLOW + f"      ⚠️  Reply CDP error: {e}")
                break

        return all_replies

    def _fetch_replies_via_rest(self, media_id: str, parent_pk: str, max_replies: int) -> List[Dict]:
        all_replies: List[Dict] = []
        next_max_id: Optional[str] = None
        page_num = 0
        max_pages = 5
        sess = self._require_session()

        while len(all_replies) < max_replies and page_num < max_pages:
            page_num += 1
            url = f"https://www.instagram.com/api/v1/media/{media_id}/comments/{parent_pk}/child_comments/"
            params: Dict[str, str] = {}
            if next_max_id:
                params["max_id"] = next_max_id

            try:
                with instagram_request_slot(
                    "replies_rest", "/api/v1/media/:id/comments/:comment/child_comments/"
                ):
                    resp = sess.get(url, params=params, timeout=15)
                if resp.status_code == 429:
                    self._note_comment_fetch("replies_rest", "http_429")
                    self._raise_for_access_outcome("replies_rest", "http_429")
                if resp.status_code != 200:
                    outcome = f"http_{resp.status_code}"
                    self._note_comment_fetch("replies_rest", outcome)
                    self._raise_for_access_outcome("replies_rest", outcome)
                    break
                if 'json' not in resp.headers.get('content-type', ''):
                    self._note_comment_fetch("replies_rest", "non_json")
                    self._raise_for_access_outcome("replies_rest", "non_json")
                    break

                data = resp.json()
                raw = data.get("child_comments") or data.get("comments") or []
                if not raw:
                    break

                for c in raw:
                    parsed = self._parse_reply(c, parent_pk)
                    if parsed:
                        all_replies.append(parsed)
                    if len(all_replies) >= max_replies:
                        break

                next_max_id = data.get("next_max_id") or data.get("next_min_id")
                has_more = data.get("has_more_comments") or data.get("has_more_headload_comments") or False
                if not next_max_id or not has_more:
                    break

                time.sleep(random.uniform(0.5, 1.2))

            except Exception as e:
                if str(e).startswith("Instagram access blocked"):
                    raise
                print(Fore.YELLOW + f"      ⚠️  Reply REST error: {e}")
                break

        return all_replies

    def _fetch_replies(self, media_id: str, parent_pk: str, max_replies: int) -> List[Dict]:
        if not media_id or not parent_pk:
            return []
        try:
            replies = self._fetch_replies_via_cdp(media_id, parent_pk, max_replies)
            if replies:
                return replies
        except Exception:
            self._raise_for_comment_security_diagnostic("replies_cdp")
        try:
            return self._fetch_replies_via_rest(media_id, parent_pk, max_replies)
        except Exception:
            self._raise_for_comment_security_diagnostic("replies_rest")
            return []

    # ============================================================
    # LIKERS - dengan checkpoint anti-deteksi + aggressive mode
    # ============================================================

    def _parse_liker(self, u: Dict) -> Dict:
        return {
            "user_id":         str(u.get("pk") or u.get("id") or ""),
            "username":        u.get("username", ""),
            "full_name":       u.get("full_name", ""),
            "is_verified":     bool(u.get("is_verified", False)),
            "is_private":      bool(u.get("is_private", False)),
            "profile_pic_url": u.get("profile_pic_url", ""),
        }

    def _fetch_likers_rest(
        self,
        media_id: str,
        max_likers: int,
        checkpoint_size: int,
        checkpoint_delay_min: int,
        checkpoint_delay_max: int,
        page_delay_min: float,
        page_delay_max: float,
    ) -> Dict:
        all_likers: List[Dict] = []
        seen_ids: set = set()
        sess = self._require_session()

        url = f"https://www.instagram.com/api/v1/media/{media_id}/likers/"
        print(Fore.CYAN + f"\n👍 [Likers REST] {url}")

        try:
            with instagram_request_slot("likers_rest", "/api/v1/media/:id/likers/"):
                resp = sess.get(url, timeout=20)

            if resp.status_code == 404:
                print(Fore.YELLOW + "   ⚠️  Likers tidak tersedia (privat/404)")
                return {"likers": [], "total_fetched": 0, "method": "rest", "error": "not_found"}
            if resp.status_code == 429:
                self._note_comment_fetch("likers_rest", "http_429")
                self._raise_for_access_outcome("likers_rest", "http_429")
                print(Fore.YELLOW + "   ⚠️  Rate limit (429)")
                return {"likers": [], "total_fetched": 0, "method": "rest", "error": "rate_limit"}
            if resp.status_code != 200:
                outcome = f"http_{resp.status_code}"
                self._note_comment_fetch("likers_rest", outcome)
                self._raise_for_access_outcome("likers_rest", outcome)
                print(Fore.YELLOW + f"   ⚠️  Status {resp.status_code}")
                return {"likers": [], "total_fetched": 0, "method": "rest", "error": f"http_{resp.status_code}"}
            if 'json' not in resp.headers.get('content-type', ''):
                self._note_comment_fetch("likers_rest", "non_json")
                self._raise_for_access_outcome("likers_rest", "non_json")
                return {"likers": [], "total_fetched": 0, "method": "rest", "error": "not_json"}

            data = resp.json()
            users = data.get("users", [])

            if not users:
                return {"likers": [], "total_fetched": 0, "method": "rest", "error": "empty"}

            print(Fore.CYAN + f"   📡 REST batch: {len(users)} user")

            for u in users:
                uid = str(u.get("pk") or u.get("id") or "")
                if uid and uid in seen_ids:
                    continue
                if uid:
                    seen_ids.add(uid)

                all_likers.append(self._parse_liker(u))

                if len(all_likers) % checkpoint_size == 0 and len(all_likers) > 0:
                    delay = random.randint(checkpoint_delay_min, checkpoint_delay_max)
                    print(Fore.YELLOW + f"   ⏸️  Checkpoint {len(all_likers)} liker — jeda {delay}s...")
                    time.sleep(delay)

                if max_likers > 0 and len(all_likers) >= max_likers:
                    break

                time.sleep(random.uniform(page_delay_min / 10, page_delay_max / 10))

            print(Fore.GREEN + f"   ✅ REST selesai: {len(all_likers)} liker")
            return {"likers": all_likers, "total_fetched": len(all_likers), "method": "rest", "error": None}

        except Exception as e:
            if str(e).startswith("Instagram access blocked"):
                raise
            print(Fore.RED + f"   ❌ REST likers error: {e}")
            return {"likers": [], "total_fetched": 0, "method": "rest", "error": str(e)}

    def _fetch_likers_graphql(
        self,
        shortcode: str,
        max_likers: int,
        checkpoint_size: int,
        checkpoint_delay_min: int,
        checkpoint_delay_max: int,
        page_delay_min: float,
        page_delay_max: float,
        aggressive: bool = False,
    ) -> Dict:
        all_likers: List[Dict] = []
        seen_ids: set = set()
        end_cursor: Optional[str] = None
        page_num = 0
        max_pages = 500 if aggressive else 200
        sess = self._require_session()

        LIKED_BY_HASH = "e0f59e4a1c8d122843677c40c9d16630"

        print(Fore.CYAN + f"\n👍 [Likers GraphQL{'⚡AGGRESSIVE' if aggressive else ''}] shortcode={shortcode}")

        _page_delay_min = page_delay_min * 0.3 if aggressive else page_delay_min
        _page_delay_max = page_delay_max * 0.5 if aggressive else page_delay_max
        _cp_delay_min   = max(3, checkpoint_delay_min // 2) if aggressive else checkpoint_delay_min
        _cp_delay_max   = max(6, checkpoint_delay_max // 2) if aggressive else checkpoint_delay_max
        _cp_size        = checkpoint_size * 2 if aggressive else checkpoint_size

        while (max_likers == 0 or len(all_likers) < max_likers) and page_num < max_pages:
            page_num += 1

            variables = {"shortcode": shortcode, "include_reel": False, "first": 50}
            if end_cursor:
                variables["after"] = end_cursor

            try:
                with instagram_request_slot("likers_graphql", "/graphql/query/"):
                    resp = sess.get(
                        "https://www.instagram.com/graphql/query/",
                        params={"query_hash": LIKED_BY_HASH, "variables": json.dumps(variables)},
                        timeout=20,
                    )

                if resp.status_code == 429:
                    self._note_comment_fetch("likers_graphql", "http_429")
                    self._raise_for_access_outcome("likers_graphql", "http_429")

                if resp.status_code != 200:
                    outcome = f"http_{resp.status_code}"
                    self._note_comment_fetch("likers_graphql", outcome)
                    self._raise_for_access_outcome("likers_graphql", outcome)
                    print(Fore.YELLOW + f"   ⚠️  GraphQL status {resp.status_code}")
                    break
                if 'json' not in resp.headers.get('content-type', ''):
                    self._note_comment_fetch("likers_graphql", "non_json")
                    self._raise_for_access_outcome("likers_graphql", "non_json")
                    break

                data = resp.json()
                media_data = (
                    data.get("data", {})
                    .get("shortcode_media", {})
                    .get("edge_liked_by", {})
                )
                edges    = media_data.get("edges", [])
                page_info = media_data.get("page_info", {})

                if not edges:
                    print(Fore.GREEN + "   ✅ GraphQL: tidak ada data baru")
                    break

                batch_count = 0
                for e in edges:
                    node = e.get("node", {})
                    uid  = str(node.get("id", ""))
                    if uid and uid in seen_ids:
                        continue
                    if uid:
                        seen_ids.add(uid)

                    all_likers.append({
                        "user_id":         uid,
                        "username":        node.get("username", ""),
                        "full_name":       node.get("full_name", ""),
                        "is_verified":     bool(node.get("is_verified", False)),
                        "is_private":      bool(node.get("is_private", False)),
                        "profile_pic_url": node.get("profile_pic_url", ""),
                    })
                    batch_count += 1

                    if len(all_likers) % _cp_size == 0 and len(all_likers) > 0:
                        delay = random.randint(_cp_delay_min, _cp_delay_max)
                        print(Fore.YELLOW + f"   ⏸️  Checkpoint {len(all_likers)} liker — jeda {delay}s...")
                        time.sleep(delay)

                    if max_likers > 0 and len(all_likers) >= max_likers:
                        break

                mode_tag = "⚡" if aggressive else "  "
                print(Fore.CYAN + f"   {mode_tag}📡 GraphQL page {page_num}: +{batch_count} (total {len(all_likers)})")

                if not page_info.get("has_next_page"):
                    print(Fore.GREEN + "   ✅ GraphQL: halaman terakhir")
                    break

                end_cursor = page_info.get("end_cursor")
                if not end_cursor:
                    break

                time.sleep(random.uniform(_page_delay_min, _page_delay_max))

            except Exception as e:
                if str(e).startswith("Instagram access blocked"):
                    raise
                print(Fore.RED + f"   ❌ GraphQL likers error: {e}")
                break

        print(Fore.GREEN + f"   ✅ GraphQL selesai: {len(all_likers)} liker")
        return {
            "likers": all_likers,
            "total_fetched": len(all_likers),
            "method": "graphql_aggressive" if aggressive else "graphql",
            "error": None,
        }

    # ============================================================
    # UNIFIED SCRAPE: Comments + Likers dalam 1 flow
    # ============================================================

    def scrape_post_unified(
        self,
        post_url: str,
        # Comments config
        max_comments: int = MAX_COMMENTS,      # 0 = unlimited
        include_replies: bool = INCLUDE_REPLIES,
        max_replies_per_comment: int = MAX_REPLIES_PER_COMMENT,
        # Likers config
        scrape_likers: bool = True,
        max_likers: int = 1000,
        aggressive_likers: bool = False,
        checkpoint_size: int = LIKERS_CHECKPOINT_SIZE,
        checkpoint_delay_min: int = LIKERS_CHECKPOINT_DELAY_MIN,
        checkpoint_delay_max: int = LIKERS_CHECKPOINT_DELAY_MAX,
        page_delay_min: float = LIKERS_PAGE_DELAY_MIN,
        page_delay_max: float = LIKERS_PAGE_DELAY_MAX,
        fetch_engagement_metrics: bool = True,
    ) -> Dict:
        effective_limit, is_unlimited = _resolve_max_comments(max_comments)

        print(Fore.CYAN + "\n" + "=" * 70)
        print(Fore.CYAN + f"🚀 UNIFIED SCRAPE: {post_url[:65]}")
        print(Fore.CYAN + f"   comments={'SEMUA (♾️ unlimited)' if is_unlimited else max_comments} "
              f"replies={include_replies} "
              f"likers={(max_likers or 'semua') if scrape_likers else 'disabled'} aggressive={aggressive_likers}")
        print(Fore.CYAN + "=" * 70)

        m = re.search(r'/(p|reel|tv)/([A-Za-z0-9_-]+)', post_url)
        shortcode = m.group(2) if m else "unknown"
        is_reel_url = bool(re.search(r'/reel/', post_url))
        is_tv_url   = bool(re.search(r'/tv/', post_url))

        result: Dict = {
            "url":          post_url,
            "shortcode":    shortcode,
            "scraped_at":   datetime.now().isoformat(),
            "success":      False,
            "scrape_mode":  "unified",
            "is_unlimited_comments": is_unlimited,
            "caption":      "",
            "likes":        0,
            "owner_username": "",
            "media_id":     "",
            "method":       "",
            "media_type":   "UNKNOWN",
            "product_type": "",
            "video_views":       0,
            "play_count":        0,
            "shares_count":      0,
            "reshare_count":     0,
            "direct_send_count": 0,
            "saves_count":       0,
            "include_replies":          include_replies,
            "max_replies_per_comment":  max_replies_per_comment,
            "comments":                 [],
            "comments_count":           0,
            "declared_comment_count":   None,
            "comment_fetch_note":       "",
            "replies_count":            0,
            "likers_enabled":   scrape_likers,
            "likers_mode":      "aggressive" if aggressive_likers else "safe",
            "likes_count":      0,
            "likers_fetched":   0,
            "likers_method":    "",
            "likers":           [],
            "likers_error":     None,
            "thumbnail_url":    "",
        }

        self._comment_fetch_diagnostics = {}
        try:
            self.initialize_browser()
            page = self._require_page()

            clean_match = re.search(r'(https://www\.instagram\.com/(p|reel|tv)/[A-Za-z0-9_-]+)', post_url)
            clean = clean_match.group(1) if clean_match else post_url.split("?")[0].rstrip("/")

            print(Fore.YELLOW + f"\n🌍 Buka halaman: {clean}")
            with instagram_request_slot("post_navigation", "/p-or-reel/:shortcode"):
                page.goto(clean, wait_until=goto_wait_until(), timeout=goto_timeout_ms())
            time.sleep(after_nav_sleep())
            self._close_popups()

            self._assert_safe_page_url()
            if "login" in page.url:
                raise Exception("Redirect login — session expired")
            if "challenge" in page.url:
                raise Exception("Challenge terdeteksi")
            if "checkpoint" in page.url:
                raise Exception("Checkpoint terdeteksi")

            try:
                page.wait_for_selector("article, main", timeout=15000)
            except PlaywrightTimeout:
                pass

            try:
                cap = page.evaluate(r"""() => {
                    const m = document.querySelector('meta[property="og:description"]');
                    return m ? m.content : '';
                }""")
                if cap:
                    meta = _parse_instagram_meta_description(cap)
                    result["caption"] = meta["caption"][:500]
                    if meta["likes"] > 0:
                        result["likes"] = meta["likes"]
                        result["likes_count"] = meta["likes"]
                    if meta["comments"] > 0:
                        result["declared_comment_count"] = meta["comments"]
                    else:
                        cm = re.search(r'([\d,.]+\s*(?:k|m|b)?)\s+comments?', cap, re.I)
                        result["declared_comment_count"] = (
                            _parse_compact_metric(cm.group(1)) if cm else None
                        )
                    print(Fore.CYAN + f"📄 Caption: {cap[:80]}...")
            except Exception:
                pass

            try:
                body_text = page.locator("body").inner_text()
                lm = re.search(r'([\d,]+)\s+likes?', body_text, re.I)
                if lm:
                    result["likes"] = int(lm.group(1).replace(",", ""))
                    print(Fore.CYAN + f"❤️  Likes (page): {result['likes']:,}")
            except Exception:
                pass

            owner = self._get_owner_username()
            if owner:
                result["owner_username"] = owner
                print(Fore.CYAN + f"👤 Owner: @{owner}")

            media_id = self._get_media_id()
            if not media_id:
                # Halaman tidak menyisipkan media_id (sering terjadi pada post
                # ke-2 dst di sesi yang sama) → hitung dari shortcode.
                media_id = self._media_id_from_shortcode(shortcode)
                if media_id:
                    print(Fore.YELLOW + f"🔢 Media ID dari shortcode: {media_id}")
            if media_id:
                result["media_id"] = media_id
                print(Fore.GREEN + f"✅ Media ID: {media_id}")

            self.session = self._build_requests_session()

            # Dedicated comment jobs already collect the caption, declared comment
            # count, owner, and media ID from the page above.  Fetching the private
            # media-info endpoint here is unnecessary and, when Instagram answers
            # with a login/challenge HTML document, used to abort the job before
            # the GraphQL -> CDP -> REST comment fallbacks could even start.
            engagement = (
                self._get_engagement_metrics(media_id or "")
                if fetch_engagement_metrics
                else {}
            )
            if not fetch_engagement_metrics:
                print(
                    Fore.CYAN
                    + "Comment-only mode: engagement media-info request skipped"
                )
            result["media_type"]        = engagement.get("media_type", "UNKNOWN")
            result["product_type"]      = engagement.get("product_type", "")
            result["video_views"]       = engagement.get("video_views", 0)
            result["play_count"]        = engagement.get("play_count", 0)
            result["shares_count"]      = engagement.get("shares_count", 0)
            result["reshare_count"]     = engagement.get("reshare_count", 0)
            result["direct_send_count"] = engagement.get("direct_send_count", 0)
            result["saves_count"]       = engagement.get("saves_count", 0)
            result["thumbnail_url"]      = engagement.get("thumbnail_url", "")

            if engagement.get("likes", 0) > 0:
                result["likes"] = engagement["likes"]
            result["likes_count"] = result["likes"]

            if not result["owner_username"] and engagement.get("owner_username"):
                result["owner_username"] = engagement["owner_username"]

            if result["media_type"] == "UNKNOWN":
                if is_reel_url:
                    result["media_type"] = "VIDEO"
                    if not result["product_type"]:
                        result["product_type"] = "clips"
                elif is_tv_url:
                    result["media_type"] = "VIDEO"
                    if not result["product_type"]:
                        result["product_type"] = "igtv"

            declared_zero_comments = result.get("declared_comment_count") == 0 and not scrape_likers
            if declared_zero_comments:
                result["comment_fetch_note"] = "metadata_declares_zero_comments_verifying"
                print(Fore.YELLOW + "\nPost metadata menunjukkan 0 comments, verifikasi lewat endpoint komentar...")

            # ── PHASE 1: Scrape Comments ────────────────────────
            print(Fore.CYAN + "\n" + "─" * 50)
            print(Fore.CYAN + f"📝 PHASE 1: Scrape Comments {'[♾️  UNLIMITED]' if is_unlimited else f'[max {max_comments}]'}")
            print(Fore.CYAN + "─" * 50)

            raw_comments: List[Dict] = []
            method_used = ""
            settle = comment_fetch_settle_sleep()
            print(Fore.CYAN + f"\nTunggu {settle:.1f}s sebelum fetch komentar...")
            time.sleep(settle)

            print(Fore.CYAN + f"\n📡 [Strategy 1] GraphQL...")
            try:
                raw_comments = self._fetch_via_graphql(shortcode, max_comments)
                if raw_comments:
                    method_used = "graphql"
                    print(Fore.GREEN + f"✅ GraphQL: {len(raw_comments)} komentar")
            except Exception as e:
                print(Fore.YELLOW + f"   ⚠️  GraphQL gagal: {e}")
            self._raise_for_comment_security_diagnostic("graphql")

            if not raw_comments and media_id:
                print(Fore.CYAN + f"\n📡 [Strategy 2] CDP Fetch...")
                try:
                    raw_comments = self._fetch_via_cdp(media_id, max_comments)
                    if raw_comments:
                        method_used = "cdp"
                        print(Fore.GREEN + f"✅ CDP: {len(raw_comments)} komentar")
                except Exception as e:
                    print(Fore.YELLOW + f"   ⚠️  CDP gagal: {e}")
                self._raise_for_comment_security_diagnostic("cdp")

            if not raw_comments and media_id:
                print(Fore.CYAN + f"\n📡 [Strategy 3] REST API...")
                try:
                    raw_comments = self._fetch_via_rest(media_id, max_comments)
                    if raw_comments:
                        method_used = "rest"
                        print(Fore.GREEN + f"✅ REST: {len(raw_comments)} komentar")
                except Exception as e:
                    print(Fore.YELLOW + f"   ⚠️  REST gagal: {e}")
                self._raise_for_comment_security_diagnostic("rest")

            result["method"] = method_used
            result["comment_fetch_diagnostics"] = dict(self._comment_fetch_diagnostics)

            seen_ids = set()
            unique_comments: List[Dict] = []
            for c in raw_comments:
                cid = c.get("comment_id", "")
                if cid and cid in seen_ids:
                    continue
                if cid:
                    seen_ids.add(cid)
                unique_comments.append(c)

            if unique_comments:
                print(Fore.CYAN + f"\nMemproses {len(unique_comments)} komentar...")

            final_comments: List[Dict] = []
            total_replies_fetched = 0

            for i, rc in enumerate(unique_comments, 1):
                text = rc.get("text", "")
                if not text:
                    continue

                entry = self._build_comment_entry(rc, number=i)
                final_comments.append(entry)
                self._print_comment_line(entry, i)

                reply_count_raw = int(rc.get("reply_count", 0) or 0)
                if include_replies and reply_count_raw > 0 and max_replies_per_comment > 0:
                    parent_pk = rc.get("comment_id", "")
                    if parent_pk and media_id:
                        print(Fore.CYAN + f"      ↳ fetch {min(reply_count_raw, max_replies_per_comment)} "
                              f"reply untuk @{rc.get('username','')[:18]}...")
                        raw_replies = self._fetch_replies(media_id, parent_pk, max_replies_per_comment)

                        seen_reply = set()
                        final_replies: List[Dict] = []
                        for j, rr in enumerate(raw_replies, 1):
                            rid = rr.get("comment_id", "")
                            if rid and rid in seen_reply:
                                continue
                            if rid:
                                seen_reply.add(rid)

                            reply_entry = self._build_comment_entry(
                                rr, number=j, is_reply=True, parent_pk=parent_pk
                            )
                            final_replies.append(reply_entry)
                            self._print_reply_line(reply_entry, j)

                        entry["replies"]          = final_replies
                        entry["replies_fetched"]  = len(final_replies)
                        total_replies_fetched += len(final_replies)
                        time.sleep(random.uniform(0.4, 0.9))
                    else:
                        entry["replies"] = []
                        entry["replies_fetched"] = 0
                else:
                    entry["replies"] = []
                    entry["replies_fetched"] = 0

            formatted_comments = [self._to_apify_comment(c) for c in final_comments]
            summary = self._summarize(final_comments, result)

            result["comments"]      = formatted_comments
            result["comments_count"] = len(final_comments)
            result["replies_count"]  = total_replies_fetched
            result["inputUrl"] = post_url
            result["id"] = result.get("media_id") or shortcode
            result["shortCode"] = shortcode
            result["type"] = result.get("media_type") or "UNKNOWN"
            result["commentsCount"] = result["comments_count"]
            result["likesCount"] = result.get("likes_count", 0)
            result["videoViewCount"] = result.get("video_views", 0)
            result["videoPlayCount"] = result.get("play_count", 0)
            result["timestamp"] = result.get("scraped_at")
            result["ownerUsername"] = result.get("owner_username", "")
            result["ownerFullName"] = result.get("owner_full_name", "")
            result["ownerId"] = result.get("owner_id", "")
            result["productType"] = result.get("product_type", "")
            result["displayUrl"] = result.get("thumbnail_url", "")
            result["firstComment"] = final_comments[0]["text"] if final_comments else ""
            result["latestComments"] = formatted_comments
            result["items"] = formatted_comments
            result["summary"] = summary
            result["post"] = self._build_post_payload(result, post_url, shortcode)
            if declared_zero_comments and not formatted_comments:
                result["comment_fetch_note"] = "post_has_zero_comments"
            elif declared_zero_comments and formatted_comments:
                result["comment_fetch_note"] = "metadata_zero_but_comments_fetched"

            declared_comments = result.get("declared_comment_count")
            if not formatted_comments and declared_comments not in (0, "0"):
                diagnostic = ",".join(
                    f"{strategy}:{outcome}"
                    for strategy, outcome in self._comment_fetch_diagnostics.items()
                ) or "unavailable"
                raise RuntimeError(
                    "Endpoint komentar Instagram tidak mengembalikan data dan jumlah komentar "
                    "posting tidak terverifikasi nol; hasil parsial tidak diterima "
                    f"[diagnostic={diagnostic}; declared_comments={declared_comments if declared_comments is not None else 'unknown'}]"
                )


            print(Fore.GREEN + f"\n✅ Phase 1 selesai: {len(final_comments)} komentar + {total_replies_fetched} balasan")

            # ── PHASE 2: Scrape Likers ──────────────────────────
            if scrape_likers:
                print(Fore.CYAN + "\n" + "─" * 50)
                print(Fore.CYAN + f"👍 PHASE 2: Scrape Likers {'[AGGRESSIVE MODE ⚡]' if aggressive_likers else '[SAFE MODE]'}")
                print(Fore.CYAN + "─" * 50)

                _max = max_likers if max_likers > 0 else 999_999

                rest_result = self._fetch_likers_rest(
                    media_id, _max,
                    checkpoint_size, checkpoint_delay_min, checkpoint_delay_max,
                    page_delay_min, page_delay_max,
                ) if media_id else {"likers": [], "total_fetched": 0, "method": "rest", "error": "no_media_id"}

                if rest_result.get("total_fetched", 0) > 0:
                    result["likers"]        = rest_result["likers"]
                    result["likers_fetched"] = rest_result["total_fetched"]
                    result["likers_method"]  = "rest"

                    rest_count = rest_result["total_fetched"]
                    if (max_likers == 0 or rest_count < _max) and (aggressive_likers or max_likers > 500):
                        print(Fore.YELLOW + f"\n   ↩️  REST dapat {rest_count}, lanjut GraphQL untuk push ke {_max}...")
                        remaining = (_max - rest_count) if max_likers > 0 else 999_999
                        seen_from_rest = set(l["user_id"] for l in rest_result["likers"])

                        gql_result = self._fetch_likers_graphql(
                            shortcode, remaining,
                            checkpoint_size, checkpoint_delay_min, checkpoint_delay_max,
                            page_delay_min, page_delay_max,
                            aggressive=aggressive_likers,
                        )

                        new_likers = [l for l in gql_result["likers"] if l["user_id"] not in seen_from_rest]
                        result["likers"].extend(new_likers)
                        result["likers_fetched"] = len(result["likers"])
                        result["likers_method"]  = "rest+graphql_aggressive" if aggressive_likers else "rest+graphql"
                else:
                    print(Fore.YELLOW + "\n   ↩️  REST kosong/gagal → coba GraphQL...")
                    gql_result = self._fetch_likers_graphql(
                        shortcode, _max,
                        checkpoint_size, checkpoint_delay_min, checkpoint_delay_max,
                        page_delay_min, page_delay_max,
                        aggressive=aggressive_likers,
                    )
                    result["likers"]        = gql_result["likers"]
                    result["likers_fetched"] = gql_result["total_fetched"]
                    result["likers_method"]  = "graphql_aggressive" if aggressive_likers else "graphql"
                    if gql_result.get("error"):
                        result["likers_error"] = gql_result["error"]

                print(Fore.GREEN + f"\n✅ Phase 2 selesai: {result['likers_fetched']:,} likers diambil "
                      f"dari {result['likes_count']:,} total likes")
            else:
                print(Fore.YELLOW + "\n⏭️  Phase 2 (Likers) dilewati (disabled)")

            result["success"] = True

        except Exception as e:
            print(Fore.RED + f"\n❌ GAGAL: {e}")
            import traceback
            traceback.print_exc()
            result["success"] = False
            result["error"] = str(e)

        return result

    # ============================================================
    # STANDALONE: Scrape Post Comments only (backward compat)
    # ============================================================

    def scrape_post_comments(
        self,
        post_url: str,
        max_comments: int = MAX_COMMENTS,    # 0 = unlimited
        include_replies: bool = INCLUDE_REPLIES,
        max_replies_per_comment: int = MAX_REPLIES_PER_COMMENT,
    ) -> Dict:
        return self.scrape_post_unified(
            post_url=post_url,
            max_comments=max_comments,
            include_replies=include_replies,
            max_replies_per_comment=max_replies_per_comment,
            scrape_likers=False,
            fetch_engagement_metrics=False,
        )

    # ============================================================
    # STANDALONE: Scrape Likers only (backward compat)
    # ============================================================

    def scrape_post_likers(
        self,
        post_url: str,
        max_likers: int = 0,
        aggressive_likers: bool = False,
        checkpoint_size: int = LIKERS_CHECKPOINT_SIZE,
        checkpoint_delay_min: int = LIKERS_CHECKPOINT_DELAY_MIN,
        checkpoint_delay_max: int = LIKERS_CHECKPOINT_DELAY_MAX,
        page_delay_min: float = LIKERS_PAGE_DELAY_MIN,
        page_delay_max: float = LIKERS_PAGE_DELAY_MAX,
    ) -> Dict:
        print(Fore.CYAN + "\n" + "=" * 70)
        print(Fore.CYAN + f"👍 SCRAPE LIKERS: {post_url[:70]}")
        print(Fore.CYAN + f"   max_likers={max_likers or 'semua'} aggressive={aggressive_likers}")
        print(Fore.CYAN + "=" * 70)

        m = re.search(r'/(p|reel|tv)/([A-Za-z0-9_-]+)', post_url)
        shortcode = m.group(2) if m else "unknown"

        result: Dict = {
            "url":           post_url,
            "shortcode":     shortcode,
            "scraped_at":    datetime.now().isoformat(),
            "media_id":      "",
            "owner_username": "",
            "likes_count":   0,
            "likers_fetched": 0,
            "method":        "",
            "likers_mode":   "aggressive" if aggressive_likers else "safe",
            "likers":        [],
            "error":         None,
        }

        _max = max_likers if max_likers > 0 else 999_999

        try:
            self.initialize_browser()
            page = self._require_page()

            clean_match = re.search(r'(https://www\.instagram\.com/(p|reel|tv)/[A-Za-z0-9_-]+)', post_url)
            clean = clean_match.group(1) if clean_match else post_url.split("?")[0].rstrip("/")

            print(Fore.YELLOW + f"\n🌍 Buka: {clean}")
            with instagram_request_slot("likers_navigation", "/p-or-reel/:shortcode"):
                page.goto(clean, wait_until=goto_wait_until(), timeout=goto_timeout_ms())
            time.sleep(after_nav_sleep())
            self._close_popups()

            self._assert_safe_page_url()
            if "login" in page.url:
                raise Exception("Redirect login — session expired")

            owner = self._get_owner_username()
            if owner:
                result["owner_username"] = owner

            media_id = self._get_media_id()
            if not media_id:
                media_id = self._media_id_from_shortcode(shortcode)
            if media_id:
                result["media_id"] = media_id

            self.session = self._build_requests_session()

            eng = self._get_engagement_metrics(media_id or "")
            result["likes_count"] = eng.get("likes", 0)

            rest_result = self._fetch_likers_rest(
                media_id, _max,
                checkpoint_size, checkpoint_delay_min, checkpoint_delay_max,
                page_delay_min, page_delay_max,
            ) if media_id else {"likers": [], "total_fetched": 0, "method": "rest", "error": "no_media_id"}

            if rest_result.get("total_fetched", 0) > 0:
                result["likers"]         = rest_result["likers"]
                result["likers_fetched"] = rest_result["total_fetched"]
                result["method"]         = "rest"

                rest_count = rest_result["total_fetched"]
                if (max_likers == 0 or rest_count < _max) and (aggressive_likers or max_likers > 500):
                    print(Fore.YELLOW + f"\n   REST dapat {rest_count}, push via GraphQL...")
                    remaining = (_max - rest_count) if max_likers > 0 else 999_999
                    seen_from_rest = set(l["user_id"] for l in rest_result["likers"])
                    gql_result = self._fetch_likers_graphql(
                        shortcode, remaining,
                        checkpoint_size, checkpoint_delay_min, checkpoint_delay_max,
                        page_delay_min, page_delay_max,
                        aggressive=aggressive_likers,
                    )
                    new_likers = [l for l in gql_result["likers"] if l["user_id"] not in seen_from_rest]
                    result["likers"].extend(new_likers)
                    result["likers_fetched"] = len(result["likers"])
                    result["method"] = "rest+graphql_aggressive" if aggressive_likers else "rest+graphql"
            else:
                print(Fore.YELLOW + "\n   ↩️  REST kosong → coba GraphQL...")
                gql_result = self._fetch_likers_graphql(
                    shortcode, _max,
                    checkpoint_size, checkpoint_delay_min, checkpoint_delay_max,
                    page_delay_min, page_delay_max,
                    aggressive=aggressive_likers,
                )
                result["likers"]         = gql_result["likers"]
                result["likers_fetched"] = gql_result["total_fetched"]
                result["method"]         = "graphql_aggressive" if aggressive_likers else "graphql"
                if gql_result.get("error"):
                    result["error"] = gql_result["error"]

            print(Fore.GREEN + f"\n✅ Total likers: {result['likers_fetched']:,}")

        except Exception as e:
            print(Fore.RED + f"\n❌ GAGAL: {e}")
            import traceback
            traceback.print_exc()
            result["error"] = str(e)

        return result

    # ── HELPER: build entry komentar ──────────────────────────

    @staticmethod
    def _to_apify_timestamp(value) -> str:
        if value in (None, ""):
            return ""
        try:
            ts = int(value)
            if ts > 1_000_000_000_000:
                ts = int(ts / 1000)
            return datetime.fromtimestamp(ts).isoformat()
        except (TypeError, ValueError, OSError):
            return str(value)

    def _to_apify_comment(self, entry: Dict) -> Dict:
        username = entry.get("username", "")
        replies = [
            self._to_apify_comment(reply)
            for reply in entry.get("replies") or []
            if isinstance(reply, dict)
        ]
        item = {
            "comment_id": entry.get("comment_id", ""),
            "text": entry.get("text", ""),
            "like_count": int(entry.get("like_count", 0) or 0),
            "reply_count": int(entry.get("reply_count", 0) or 0),
            "created_at": entry.get("created_at", 0),
            "created_at_iso": self._to_apify_timestamp(entry.get("created_at")),
            "author": {
                "username": username,
                "user_id": entry.get("user_id", ""),
                "full_name": entry.get("nickname", ""),
                "profile_pic_url": entry.get("profile_pic_url", ""),
            },
            "replies": replies,
        }
        if entry.get("is_reply"):
            item["is_reply"] = True
        if entry.get("parent_comment_id"):
            item["parent_comment_id"] = entry.get("parent_comment_id", "")
        for key in (
            "ranking_score",
            "sample_type",
            "comment_key",
            "pinned",
            "is_pinned",
            "creator_reply",
            "is_creator_reply",
            "verified",
            "is_verified",
        ):
            if key in entry:
                item[key] = entry[key]
        return item

    def _build_post_payload(self, result: Dict, post_url: str, shortcode: str) -> Dict:
        return {
            "post_id": result.get("media_id") or shortcode,
            "shortcode": shortcode,
            "url": post_url,
            "caption": result.get("caption", ""),
            "media_type": result.get("media_type", "UNKNOWN"),
            "product_type": result.get("product_type", ""),
            "like_count": int(result.get("likes_count", 0) or 0),
            "comment_count": int(result.get("comments_count", 0) or 0),
            "reply_count": int(result.get("replies_count", 0) or 0),
            "video_view_count": int(result.get("video_views", 0) or 0),
            "video_play_count": int(result.get("play_count", 0) or 0),
            "share_count": int(result.get("shares_count", 0) or 0),
            "save_count": int(result.get("saves_count", 0) or 0),
            "scraped_at": result.get("scraped_at"),
            "owner": {
                "username": result.get("owner_username", ""),
                "full_name": result.get("owner_full_name", ""),
                "user_id": result.get("owner_id", ""),
            },
        }

    def _build_comment_entry(
        self,
        rc: Dict,
        number: int,
        is_reply: bool = False,
        parent_pk: str = "",
    ) -> Dict:
        text = rc.get("text", "")

        return {
            "number":            number,
            "username":          rc.get("username", ""),
            "text":              text,
            "comment_id":        rc.get("comment_id", ""),
            "like_count":        rc.get("like_count", 0),
            "created_at":        rc.get("created_at", 0),
            "reply_count":       rc.get("reply_count", 0) if not is_reply else 0,
            "is_reply":          is_reply,
            "parent_comment_id": parent_pk if is_reply else "",
            "user_id":           rc.get("user_id", ""),
            "nickname":          rc.get("nickname", ""),
            "profile_pic_url":   rc.get("profile_pic_url", ""),
        }

    def _print_comment_line(self, entry: Dict, i: int):
        preview = entry["text"][:55].replace("\n", " ")
        likes = entry.get("like_count", 0)
        likes_str = f" [{likes}â¤]" if likes > 0 else ""
        rc_str = f" ðŸ’¬{entry['reply_count']}" if entry.get("reply_count", 0) > 0 else ""
        print(f"{Fore.WHITE}ðŸ’¬ #{i:3d} @{entry['username'][:18]}: {preview}{likes_str}{rc_str}")
        return
        if entry["is_hate_speech"]:
            label = Fore.RED     + "🚨 HATE "
        elif entry["is_toxic"]:
            label = Fore.YELLOW  + "⚠️  TOXIC"
        elif entry["category"] == "POSITIVE":
            label = Fore.GREEN   + "😊 POS  "
        elif entry["category"] == "NEGATIVE":
            label = Fore.MAGENTA + "😞 NEG  "
        elif entry["category"] == "HUMOR":
            label = Fore.CYAN    + "😂 HUMOR"
        else:
            label = Fore.WHITE   + "💬 NEU  "

        indicators = []
        if entry.get("is_sarcasm"):   indicators.append("🎭")
        if entry.get("is_wellwish"):  indicators.append("🙏")
        ind_str = "".join(indicators)

        preview = entry["text"][:55].replace("\n", " ")
        likes = entry.get("like_count", 0)
        likes_str = f" [{likes}❤]" if likes > 0 else ""
        rc_str = f" 💬{entry['reply_count']}" if entry.get("reply_count", 0) > 0 else ""
        print(f"{label} #{i:3d} {ind_str} @{entry['username'][:18]}: {preview}{likes_str}{rc_str}")

    def _print_reply_line(self, entry: Dict, j: int):
        preview = entry["text"][:45].replace("\n", " ")
        likes = entry.get("like_count", 0)
        likes_str = f" [{likes}â¤]" if likes > 0 else ""
        print(f"        â†³ {Fore.WHITE}ðŸ’¬ #{j:2d} @{entry['username'][:15]}: {preview}{likes_str}")
        return
        if entry["is_hate_speech"]:   label = Fore.RED     + "🚨"
        elif entry["is_toxic"]:       label = Fore.YELLOW  + "⚠️"
        elif entry["category"] == "POSITIVE":  label = Fore.GREEN   + "😊"
        elif entry["category"] == "NEGATIVE":  label = Fore.MAGENTA + "😞"
        elif entry["category"] == "HUMOR":     label = Fore.CYAN    + "😂"
        else:                         label = Fore.WHITE   + "💬"

        preview = entry["text"][:45].replace("\n", " ")
        likes = entry.get("like_count", 0)
        likes_str = f" [{likes}❤]" if likes > 0 else ""
        print(f"        ↳ {label} #{j:2d} @{entry['username'][:15]}: {preview}{likes_str}")


    # ── SUMMARY ────────────────────────────────────────────────

    def _summarize(self, comments: List[Dict], post_data: Optional[Dict] = None) -> Dict:
        total_replies = sum(len(c.get("replies", []) or []) for c in comments)
        base: Dict = {
            "returned_comments": len(comments),
            "returned_replies": total_replies,
        }
        if comments:
            base["unique_commenters"] = len({c["username"] for c in comments if c.get("username")})
        if post_data:
            base["engagement"] = self._engagement_summary(post_data)
        return base

        if not comments:
            base: Dict = {"total_comments": 0}
            if post_data:
                base.update(self._engagement_summary(post_data))
            return base

        total = len(comments)
        counts = {k: 0 for k in ("HATE_SPEECH", "TOXIC", "POSITIVE", "NEGATIVE", "NEUTRAL", "HUMOR")}
        hate_ex = []
        toxic_ex = []
        sarcasm_count = 0
        wellwish_count = 0
        decision_sources: Counter = Counter()
        ml_confidences = []
        total_replies = 0
        replies_counts = {k: 0 for k in ("HATE_SPEECH", "TOXIC", "POSITIVE", "NEGATIVE", "NEUTRAL", "HUMOR")}

        for c in comments:
            cat = c.get("category", "NEUTRAL")
            if cat in counts:
                counts[cat] += 1
            if c.get("is_hate_speech"):
                hate_ex.append({
                    "username": c["username"], "text": c["text"],
                    "hate_words": c["hate_words"], "like_count": c.get("like_count", 0),
                })
            if c.get("is_toxic"):
                toxic_ex.append({
                    "username": c["username"], "text": c["text"], "toxic_words": c["toxic_words"],
                })
            if c.get("is_sarcasm"):   sarcasm_count += 1
            if c.get("is_wellwish"):  wellwish_count += 1

            ds = c.get("decision_source", "unknown")
            decision_sources[ds] += 1

            mlc = c.get("ml_confidence", 0)
            if mlc > 0:
                ml_confidences.append(mlc)

            for r in c.get("replies", []) or []:
                total_replies += 1
                rcat = r.get("category", "NEUTRAL")
                if rcat in replies_counts:
                    replies_counts[rcat] += 1

        sorted_by_likes = sorted(comments, key=lambda x: x.get("like_count", 0), reverse=True)
        top_likes = [{
            "username": c["username"], "text": c["text"][:150],
            "like_count": c.get("like_count", 0),
            "category": c.get("category", ""), "sentiment": c.get("sentiment", ""),
        } for c in sorted_by_likes[:10] if c.get("like_count", 0) > 0]

        top_hate = sorted(
            [c for c in comments if c.get("is_hate_speech")],
            key=lambda x: x.get("like_count", 0), reverse=True
        )[:5]

        commenter_stats = Counter([c["username"] for c in comments])
        most_active = [{"username": u, "comment_count": n}
                       for u, n in commenter_stats.most_common(5) if n > 1]

        def pct(n):   return round(n / total * 100, 1)
        def pct_r(n): return round(n / total_replies * 100, 1) if total_replies > 0 else 0.0

        avg_confidence = round(sum(ml_confidences) / len(ml_confidences), 3) if ml_confidences else 0.0

        s = {
            "total_comments":       total,
            "total_replies":        total_replies,
            "hate_speech_count":    counts["HATE_SPEECH"], "hate_percentage":     pct(counts["HATE_SPEECH"]),
            "toxic_count":          counts["TOXIC"],       "toxic_percentage":    pct(counts["TOXIC"]),
            "positive_count":       counts["POSITIVE"],    "positive_percentage": pct(counts["POSITIVE"]),
            "negative_count":       counts["NEGATIVE"],    "negative_percentage": pct(counts["NEGATIVE"]),
            "neutral_count":        counts["NEUTRAL"],     "neutral_percentage":  pct(counts["NEUTRAL"]),
            "humor_count":          counts["HUMOR"],       "humor_percentage":    pct(counts["HUMOR"]),
            "sarcasm_count":        sarcasm_count,         "sarcasm_percentage":  pct(sarcasm_count),
            "wellwish_count":       wellwish_count,        "wellwish_percentage": pct(wellwish_count),
            "avg_ml_confidence":    avg_confidence,
            "decision_source_breakdown": dict(decision_sources),
            "hate_examples":        hate_ex[:10],
            "toxic_examples":       toxic_ex[:10],
            "top_liked":            top_likes,
            "top_hate_liked":       [{"username": c["username"], "text": c["text"][:150],
                                       "like_count": c.get("like_count", 0)} for c in top_hate],
            "most_active_users":    most_active,
            "replies_sentiment_breakdown": {
                "positive_count":    replies_counts["POSITIVE"],
                "negative_count":    replies_counts["NEGATIVE"],
                "neutral_count":     replies_counts["NEUTRAL"],
                "humor_count":       replies_counts["HUMOR"],
                "toxic_count":       replies_counts["TOXIC"],
                "hate_speech_count": replies_counts["HATE_SPEECH"],
                "positive_percentage":    pct_r(replies_counts["POSITIVE"]),
                "negative_percentage":    pct_r(replies_counts["NEGATIVE"]),
                "neutral_percentage":     pct_r(replies_counts["NEUTRAL"]),
                "humor_percentage":       pct_r(replies_counts["HUMOR"]),
                "toxic_percentage":       pct_r(replies_counts["TOXIC"]),
                "hate_percentage":        pct_r(replies_counts["HATE_SPEECH"]),
            },
        }

        if post_data:
            s["engagement"] = self._engagement_summary(post_data)

        return s

    def _engagement_summary(self, post_data: Dict) -> Dict:
        return {
            "media_type":        post_data.get("media_type", "UNKNOWN"),
            "product_type":      post_data.get("product_type", ""),
            "likes":             post_data.get("likes", 0),
            "video_views":       post_data.get("video_views", 0),
            "play_count":        post_data.get("play_count", 0),
            "shares_count":      post_data.get("shares_count", 0),
            "reshare_count":     post_data.get("reshare_count", 0),
            "direct_send_count": post_data.get("direct_send_count", 0),
            "saves_count":       post_data.get("saves_count", 0),
        }

    def save(self, data: Dict, filename: str) -> str:
        fp = os.path.join(OUTPUT_DIR, filename)
        with open(fp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        print(Fore.GREEN + f"\n💾 Tersimpan: {fp}")
        return fp

    # ── CLI ────────────────────────────────────────────────────

    def run(self):
        print(Fore.CYAN + "\n" + "=" * 70)
        print(Fore.CYAN + "  INSTAGRAM SCRAPER V16.4 — Unlimited Comments + Unified + Aggressive Likers")
        print(Fore.CYAN + "  GraphQL → CDP → REST  |  max_comments=0 → SEMUA KOMENTAR")
        print(Fore.CYAN + "=" * 70)

        while True:
            print(Fore.CYAN + "\n📋 MENU")
            print("  1. Unified Scrape (komentar + likers sekaligus)")
            print("  2. Scrape Single Post (komentar + balasan only)")
            print("  3. Scrape Multiple Posts (dari url.txt)")
            print("  4. Scrape Likers Only")
            print("  5. Exit")

            choice = input(Fore.WHITE + "\nPilih [1-5]: ").strip()

            if choice == "1":
                url = input("\n🔗 URL: ").strip()
                if not url:
                    continue

                raw = input(f"Max komentar (0=SEMUA) [{MAX_COMMENTS}]: ").strip()
                max_c = int(raw) if raw.lstrip('-').isdigit() else MAX_COMMENTS

                raw_inc = input("Sertakan balasan? [Y/n]: ").strip().lower()
                inc_replies = raw_inc not in ("n", "no", "0")

                raw_mr = input(f"Max balasan per komentar [{MAX_REPLIES_PER_COMMENT}]: ").strip()
                max_r = int(raw_mr) if raw_mr.isdigit() else MAX_REPLIES_PER_COMMENT

                raw_l = input("Max likers (Enter=1000, 0=semua): ").strip()
                max_l = int(raw_l) if raw_l.isdigit() else 1000

                raw_ag = input("Aggressive mode? [y/N]: ").strip().lower()
                aggressive = raw_ag in ("y", "yes", "1")

                if max_c == 0:
                    print(Fore.YELLOW + f"\n⚠️  Mode UNLIMITED aktif — target hingga {SAFE_MAX_COMMENTS:,} komentar.")
                    print(Fore.YELLOW + "   Ini bisa memakan waktu sangat lama. Pastikan koneksi stabil.")
                    conf = input("Lanjutkan? [y/N]: ").strip().lower()
                    if conf not in ("y", "yes"):
                        continue

                t_start = time.time()
                result = self.scrape_post_unified(
                    url, max_c, inc_replies, max_r,
                    scrape_likers=True, max_likers=max_l, aggressive_likers=aggressive,
                )
                t_elapsed = time.time() - t_start
                print(Fore.CYAN + f"\n⏱️  Total: {t_elapsed:.1f} detik")
                self.save(result, f"unified_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json")

            elif choice == "2":
                url = input("\n🔗 URL: ").strip()
                if not url:
                    continue
                raw = input(f"Max komentar (0=SEMUA) [{MAX_COMMENTS}]: ").strip()
                max_c = int(raw) if raw.lstrip('-').isdigit() else MAX_COMMENTS
                raw_inc = input("Sertakan balasan? [Y/n]: ").strip().lower()
                inc_replies = raw_inc not in ("n", "no", "0")
                raw_mr = input(f"Max balasan per komentar [{MAX_REPLIES_PER_COMMENT}]: ").strip()
                max_r = int(raw_mr) if raw_mr.isdigit() else MAX_REPLIES_PER_COMMENT

                t_start = time.time()
                result = self.scrape_post_comments(url, max_c, inc_replies, max_r)
                t_elapsed = time.time() - t_start
                print(Fore.CYAN + f"\n⏱️  Total: {t_elapsed:.1f} detik")
                self.save(result, f"instagram_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json")

            elif choice == "3":
                url_file = input("\n📄 File URL (default: url.txt): ").strip() or "url.txt"
                if not os.path.exists(url_file):
                    print(Fore.RED + f"❌ {url_file} tidak ditemukan")
                    continue

                with open(url_file, "r", encoding="utf-8") as f:
                    urls = [l.strip() for l in f if l.strip() and not l.startswith("#")]

                total = len(urls)
                raw = input(f"Max post (tersedia {total}, Enter=semua): ").strip()
                urls = urls[:int(raw)] if raw.isdigit() else urls

                raw = input(f"Max komentar per post (0=SEMUA) [{MAX_COMMENTS}]: ").strip()
                max_c = int(raw) if raw.lstrip('-').isdigit() else MAX_COMMENTS

                raw_inc = input("Sertakan balasan? [Y/n]: ").strip().lower()
                inc_replies = raw_inc not in ("n", "no", "0")

                raw_mr = input(f"Max balasan per komentar [{MAX_REPLIES_PER_COMMENT}]: ").strip()
                max_r = int(raw_mr) if raw_mr.isdigit() else MAX_REPLIES_PER_COMMENT

                t_total = time.time()
                for idx, url in enumerate(urls, 1):
                    print(Fore.CYAN + f"\n[{idx}/{len(urls)}]")
                    result = self.scrape_post_comments(url, max_c, inc_replies, max_r)
                    self.save(result, f"instagram_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{idx}.json")
                    if idx < len(urls):
                        d = DELAY_BETWEEN_REQUESTS + random.randint(3, 8)
                        print(Fore.YELLOW + f"⏳ Jeda {d}s antar post...")
                        time.sleep(d)

                print(Fore.GREEN + f"\n✅ Selesai! {len(urls)} post dalam {time.time()-t_total:.1f}s")

            elif choice == "4":
                url = input("\n🔗 URL post: ").strip()
                if not url:
                    continue
                raw = input("Max likers (Enter=1000, 0=semua): ").strip()
                max_l = int(raw) if raw.isdigit() else 1000
                raw_ag = input("Aggressive mode? [y/N]: ").strip().lower()
                aggressive = raw_ag in ("y", "yes", "1")

                t_start = time.time()
                result = self.scrape_post_likers(url, max_l, aggressive_likers=aggressive)
                t_elapsed = time.time() - t_start
                print(Fore.CYAN + f"\n⏱️  Total: {t_elapsed:.1f} detik")
                self.save(result, f"likers_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json")

            elif choice == "5":
                print(Fore.CYAN + "\n👋 Bye!")
                break
            else:
                print(Fore.RED + "❌ Pilihan tidak valid")


if __name__ == "__main__":
    with InstagramScraperV16(sentiment_mode=SENTIMENT_MODE) as scraper:
        scraper.run()
