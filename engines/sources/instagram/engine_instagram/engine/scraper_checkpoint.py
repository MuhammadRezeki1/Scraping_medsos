# scraper_checkpoint.py  → taruh di folder engine/ (sama dgn scraper_post.py)
"""
CheckpointMixin — scraping komentar BATCH-PER-BATCH dengan dukungan resume.

Konsep:
  - Tiap pemanggilan mengambil SATU batch (mis. 300 komentar terbaru).
  - Mengembalikan `next_cursor` (end_cursor GraphQL / next_min_id REST-CDP)
    supaya batch berikutnya bisa lanjut PERSIS dari titik berhenti → tanpa duplikat.
  - `has_more=False` artinya semua komentar pada postingan sudah habis.

Cara pasang di scraper_post.py:

    from scraper_checkpoint import CheckpointMixin

    class InstagramScraperV16(CheckpointMixin):   # <- tambahkan (CheckpointMixin)
        ...

Mixin ini memakai infrastruktur milik kelas induk:
  initialize_browser, _require_page, _require_session, _build_requests_session,
  _get_media_id, _get_owner_username, _get_engagement_metrics, _close_popups,
  _build_comment_entry, _fetch_replies, self.sentiment
"""
import os
import re
import json
import time
import random
from typing import List, Dict, Optional, Tuple

from colorama import Fore
from datetime import datetime
from adaptive_comments import comment_key, evaluate, load_snapshot, save_snapshot
from request_governor import instagram_request_slot

# HARUS sama dengan GRAPHQL_QUERY_HASH di scraper_post.py
CHECKPOINT_GRAPHQL_QUERY_HASH = "97b41c52301f77ce508f55e66d17620e"


class CheckpointMixin:

    # ════════════════════════════════════════════════════════════
    # BATCH FETCHERS — ambil komentar HINGGA batch_size lalu berhenti
    # di batas HALAMAN (tidak memotong di tengah halaman → tidak ada
    # komentar terlewat saat resume).
    # ════════════════════════════════════════════════════════════

    def _fetch_batch_graphql(
        self, shortcode: str, batch_size: int, start_cursor: Optional[str]
    ) -> Tuple[List[Dict], Optional[str], bool]:
        all_comments: List[Dict] = []
        end_cursor = start_cursor
        has_more = True
        sess = self._require_session()
        page_num = 0

        while len(all_comments) < batch_size:
            page_num += 1
            variables = {"shortcode": shortcode, "first": min(50, max(1, batch_size - len(all_comments)))}
            if end_cursor:
                variables["after"] = end_cursor

            try:
                with instagram_request_slot("adaptive_comments_graphql", "/graphql/query/"):
                    resp = sess.get(
                        "https://www.instagram.com/graphql/query/",
                        params={
                            "query_hash": CHECKPOINT_GRAPHQL_QUERY_HASH,
                            "variables": json.dumps(variables),
                        },
                        timeout=20,
                    )
                if resp.status_code == 429:
                    self._note_comment_fetch("graphql", "http_429")
                    print(Fore.YELLOW + "   ⚠️  429 rate limit; hentikan lane")
                    break
                if resp.status_code != 200:
                    self._note_comment_fetch("graphql", f"http_{resp.status_code}")
                    print(Fore.YELLOW + f"   ⚠️  GraphQL status {resp.status_code}")
                    break
                if "json" not in resp.headers.get("content-type", ""):
                    self._note_comment_fetch("graphql", "non_json")
                    break

                data = resp.json()
                if data.get("status") == "fail":
                    self._note_comment_fetch("graphql", "provider_fail")
                    print(Fore.YELLOW + f"   ⚠️  GraphQL fail: {data.get('message','')}")
                    break

                media = data.get("data", {}).get("shortcode_media", {})
                edge = media.get("edge_media_to_parent_comment", {})
                edges = edge.get("edges", [])
                page_info = edge.get("page_info", {})

                if not edges:
                    has_more = False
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

                end_cursor = page_info.get("end_cursor")
                print(Fore.CYAN + f"   📡 GraphQL page {page_num}: total batch {len(all_comments)}")

                if not page_info.get("has_next_page") or not end_cursor:
                    has_more = False
                    break

                time.sleep(random.uniform(2.0, 3.5))

            except Exception as e:
                print(Fore.RED + f"   ❌ GraphQL batch error: {e}")
                self._raise_for_comment_security_diagnostic("graphql")
                break

            self._raise_for_comment_security_diagnostic("graphql")

        self._raise_for_comment_security_diagnostic("graphql")
        return all_comments, end_cursor, has_more

    def _fetch_batch_cdp(
        self, media_id: str, batch_size: int, start_cursor: Optional[str]
    ) -> Tuple[List[Dict], Optional[str], bool]:
        all_comments: List[Dict] = []
        next_min_id = start_cursor
        has_more = True
        page = self._require_page()
        page_num = 0

        while len(all_comments) < batch_size:
            page_num += 1
            try:
                with instagram_request_slot(
                    "adaptive_comments_cdp", "/api/v1/media/:id/comments/"
                ):
                    result = page.evaluate(r"""(params) => {
                    const { mediaId, minId, count } = params;
                    return (async () => {
                        let responseStatus = 0;
                        let contentType = '';
                        try {
                            let url = `/api/v1/media/${mediaId}/comments/?can_support_threading=true&count=${count}`;
                            if (minId) url += `&min_id=${encodeURIComponent(minId)}`;
                            const resp = await fetch(url, {
                                method: 'GET', credentials: 'include',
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
                    })();
                    }""", {
                        "mediaId": media_id,
                        "minId": next_min_id,
                        "count": min(50, max(1, batch_size - len(all_comments))),
                    })

                if not result.get("ok"):
                    status = int(result.get("status") or 0)
                    self._note_comment_fetch(
                        "cdp",
                        f"http_{status}" if status and status != 200 else
                        "non_json" if "json" not in str(result.get("content_type") or "") else
                        "fetch_error",
                    )
                    break
                status = int(result.get("status") or 0)
                if status and status != 200:
                    self._note_comment_fetch("cdp", f"http_{status}")
                    break
                data = result["data"]
                raw = data.get("comments", [])
                if not raw:
                    has_more = False
                    break

                for c in raw:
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

                next_min_id = data.get("next_min_id")
                print(Fore.CYAN + f"   📡 CDP page {page_num}: total batch {len(all_comments)}")

                if not next_min_id or not data.get("has_more_comments", False):
                    has_more = False
                    break

                time.sleep(random.uniform(2.0, 3.5))

            except Exception as e:
                print(Fore.RED + f"   ❌ CDP batch error: {e}")
                self._raise_for_comment_security_diagnostic("cdp")
                break

            self._raise_for_comment_security_diagnostic("cdp")

        self._raise_for_comment_security_diagnostic("cdp")
        return all_comments, next_min_id, has_more

    def _fetch_batch_rest(
        self, media_id: str, batch_size: int, start_cursor: Optional[str]
    ) -> Tuple[List[Dict], Optional[str], bool]:
        all_comments: List[Dict] = []
        next_min_id = start_cursor
        has_more = True
        sess = self._require_session()
        page_num = 0

        while len(all_comments) < batch_size:
            page_num += 1
            url = f"https://www.instagram.com/api/v1/media/{media_id}/comments/"
            params = {
                "can_support_threading": "true",
                "count": min(50, max(1, batch_size - len(all_comments))),
            }
            if next_min_id:
                params["min_id"] = next_min_id
            try:
                with instagram_request_slot(
                    "adaptive_comments_rest", "/api/v1/media/:id/comments/"
                ):
                    resp = sess.get(url, params=params, timeout=15)
                if resp.status_code == 429:
                    self._note_comment_fetch("rest", "http_429")
                    print(Fore.YELLOW + "   ⚠️  429; hentikan lane")
                    break
                if resp.status_code != 200:
                    self._note_comment_fetch("rest", f"http_{resp.status_code}")
                    break
                if "json" not in resp.headers.get("content-type", ""):
                    self._note_comment_fetch("rest", "non_json")
                    break
                data = resp.json()
                raw = data.get("comments", [])
                if not raw:
                    has_more = False
                    break
                for c in raw:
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
                next_min_id = data.get("next_min_id")
                print(Fore.CYAN + f"   📡 REST page {page_num}: total batch {len(all_comments)}")
                if not next_min_id or not data.get("has_more_comments", False):
                    has_more = False
                    break
                time.sleep(random.uniform(2.0, 3.5))
            except Exception as e:
                print(Fore.RED + f"   ❌ REST batch error: {e}")
                self._raise_for_comment_security_diagnostic("rest")
                break

            self._raise_for_comment_security_diagnostic("rest")

        self._raise_for_comment_security_diagnostic("rest")
        return all_comments, next_min_id, has_more

    def _fetch_one_batch(
        self, shortcode: str, media_id: str, batch_size: int,
        method: Optional[str], cursor_value: Optional[str],
    ) -> Tuple[List[Dict], Optional[str], bool, str]:
        """Pilih metode. Kalau method sudah ditentukan (resume), pakai itu.
        Kalau None (batch pertama), auto-detect GraphQL → CDP → REST."""
        if method == "graphql":
            c, cur, hm = self._fetch_batch_graphql(shortcode, batch_size, cursor_value)
            return c, cur, hm, "graphql"
        if method == "cdp":
            c, cur, hm = self._fetch_batch_cdp(media_id, batch_size, cursor_value)
            return c, cur, hm, "cdp"
        if method == "rest":
            c, cur, hm = self._fetch_batch_rest(media_id, batch_size, cursor_value)
            return c, cur, hm, "rest"

        # auto-detect (batch pertama)
        c, cur, hm = self._fetch_batch_graphql(shortcode, batch_size, cursor_value)
        if c:
            return c, cur, hm, "graphql"
        if media_id:
            c, cur, hm = self._fetch_batch_cdp(media_id, batch_size, cursor_value)
            if c:
                return c, cur, hm, "cdp"
            c, cur, hm = self._fetch_batch_rest(media_id, batch_size, cursor_value)
            if c:
                return c, cur, hm, "rest"
        return [], None, False, "graphql"

    # ════════════════════════════════════════════════════════════
    # PUBLIC: scrape SATU batch
    # ════════════════════════════════════════════════════════════

    def scrape_checkpoint_batch(
        self,
        post_url: str,
        batch_size: int = 300,
        cursor: Optional[Dict] = None,          # {"method": "...", "value": "..."}
        include_replies: bool = False,
        max_replies_per_comment: int = 20,
        fetch_meta: bool = True,                # True hanya pada batch pertama
    ) -> Dict:
        m = re.search(r"/(p|reel|tv)/([A-Za-z0-9_-]+)", post_url)
        shortcode = m.group(2) if m else "unknown"
        is_reel_url = bool(re.search(r"/reel/", post_url))
        is_tv_url = bool(re.search(r"/tv/", post_url))

        out: Dict = {
            "shortcode":      shortcode,
            "batch_comments": [],
            "batch_count":    0,
            "batch_replies":  0,
            "next_cursor":    None,
            "has_more":       False,
            "method":         "",
            "meta":           {},
            "error":          None,
        }

        try:
            self.initialize_browser()
            page = self._require_page()

            cm = re.search(r"(https://www\.instagram\.com/(p|reel|tv)/[A-Za-z0-9_-]+)", post_url)
            clean = cm.group(1) if cm else post_url.split("?")[0].rstrip("/")

            print(Fore.YELLOW + f"\n🌍 [Checkpoint] Buka: {clean}")
            with instagram_request_slot("checkpoint_navigation", "/p-or-reel/:shortcode"):
                page.goto(clean)
            time.sleep(5)
            self._close_popups()
            self._assert_safe_page_url()

            if "login" in page.url:
                raise Exception("Redirect login — session expired")
            if "challenge" in page.url:
                raise Exception("Challenge terdeteksi")

            media_id = self._get_media_id()
            self.session = self._build_requests_session()

            # Metadata hanya di batch pertama (hemat waktu di batch berikutnya)
            if fetch_meta:
                meta: Dict = {"media_id": media_id or ""}
                try:
                    cap = page.evaluate(r"""() => {
                        const m = document.querySelector('meta[property="og:description"]');
                        return m ? m.content : '';
                    }""")
                    if cap:
                        meta["caption"] = cap[:500]
                except Exception:
                    pass
                try:
                    body_text = page.locator("body").inner_text()
                    lm = re.search(r"([\d,]+)\s+likes?", body_text, re.I)
                    if lm:
                        meta["likes"] = int(lm.group(1).replace(",", ""))
                except Exception:
                    pass
                owner = self._get_owner_username()
                if owner:
                    meta["owner_username"] = owner

                eng = self._get_engagement_metrics(media_id or "")
                default_eng = {
                    "media_type": "UNKNOWN", "product_type": "",
                    "video_views": 0, "play_count": 0, "shares_count": 0,
                    "reshare_count": 0, "direct_send_count": 0, "saves_count": 0,
                }
                for k, dv in default_eng.items():
                    meta[k] = eng.get(k, dv)
                if eng.get("likes", 0) > 0:
                    meta["likes"] = eng["likes"]
                if not meta.get("owner_username") and eng.get("owner_username"):
                    meta["owner_username"] = eng["owner_username"]

                if meta.get("media_type", "UNKNOWN") == "UNKNOWN":
                    if is_reel_url:
                        meta["media_type"] = "VIDEO"
                        meta["product_type"] = meta.get("product_type") or "clips"
                    elif is_tv_url:
                        meta["media_type"] = "VIDEO"
                        meta["product_type"] = meta.get("product_type") or "igtv"

                out["meta"] = meta

            method = cursor.get("method") if cursor else None
            cursor_value = cursor.get("value") if cursor else None

            print(Fore.CYAN + f"\n📝 [Checkpoint] Ambil 1 batch (size={batch_size}, "
                  f"method={method or 'auto'}, resume={'ya' if cursor_value else 'tidak'})")

            raw, new_cursor, has_more, used_method = self._fetch_one_batch(
                shortcode, media_id or "", batch_size, method, cursor_value
            )

            # dedupe di dalam batch (jaga-jaga)
            seen = set()
            unique: List[Dict] = []
            for c in raw:
                cid = c.get("comment_id", "")
                if cid and cid in seen:
                    continue
                if cid:
                    seen.add(cid)
                unique.append(c)

            # bangun entry + sentimen + balasan
            final: List[Dict] = []
            total_replies = 0
            for i, rc in enumerate(unique, 1):
                entry = self._build_comment_entry(rc, number=i)
                rcount = int(rc.get("reply_count", 0) or 0)
                if include_replies and rcount > 0 and max_replies_per_comment > 0 and media_id:
                    parent_pk = rc.get("comment_id", "")
                    raw_replies = self._fetch_replies(media_id, parent_pk, max_replies_per_comment)
                    rseen = set()
                    freplies: List[Dict] = []
                    for j, rr in enumerate(raw_replies, 1):
                        rid = rr.get("comment_id", "")
                        if rid and rid in rseen:
                            continue
                        if rid:
                            rseen.add(rid)
                        freplies.append(self._build_comment_entry(
                            rr, number=j, is_reply=True, parent_pk=parent_pk))
                    entry["replies"] = freplies
                    entry["replies_fetched"] = len(freplies)
                    total_replies += len(freplies)
                    time.sleep(random.uniform(0.3, 0.7))
                else:
                    entry["replies"] = []
                    entry["replies_fetched"] = 0
                final.append(entry)

            can_continue = bool(has_more and new_cursor)
            out.update({
                "batch_comments": final,
                "batch_count":    len(final),
                "batch_replies":  total_replies,
                "next_cursor":    {"method": used_method, "value": new_cursor} if can_continue else None,
                "has_more":       can_continue,
                "method":         used_method,
            })

            print(Fore.GREEN + f"\n✅ [Checkpoint] Batch selesai: {len(final)} komentar "
                  f"+ {total_replies} balasan | has_more={can_continue}")

        except Exception as e:
            import traceback
            traceback.print_exc()
            out["error"] = str(e)

        return out

    def scrape_adaptive_comments(
        self,
        post_url: str,
        batch_size: int = 20,
        max_total: int = 80,
        confidence_threshold: float = 0.92,
        include_replies: bool = True,
        max_replies_per_comment: int = 5,
        snapshot_dir: Optional[str] = None,
    ) -> Dict:
        """Retrieve candidates in batches and return the deterministic Top 10.

        Instagram does not expose a verified engagement-descending pagination
        guarantee here, so confidence/stability are diagnostics only. Collection
        stops only at the per-post candidate limit or a terminal source condition.
        """
        match = re.search(r"/(p|reel|tv)/([A-Za-z0-9_-]+)", post_url)
        shortcode = match.group(2) if match else "unknown"
        snapshot_directory = snapshot_dir or os.getenv(
            "INSTAGRAM_ADAPTIVE_SNAPSHOT_DIR",
            os.path.join(
                os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                "session",
                "adaptive-comments",
            ),
        )
        previous_snapshot = load_snapshot(snapshot_directory, "instagram", post_url)
        previous_top_keys = list(previous_snapshot.get("top_keys") or [])
        collected: List[Dict] = []
        seen = set()
        for previous in previous_snapshot.get("representative_comments") or []:
            if len(collected) >= max_total:
                break
            if not isinstance(previous, dict):
                continue
            key = comment_key(previous)
            if key in seen:
                continue
            seen.add(key)
            collected.append(dict(previous))

        meta: Dict = {}
        state: Dict = {}
        method: Optional[str] = None
        cursor_value: Optional[str] = None
        has_more = True
        batch_count = 0
        fetched_this_run = 0
        stop_reason = "source_exhausted"
        run_error: Optional[str] = None

        try:
            self.initialize_browser()
            page = self._require_page()
            clean_match = re.search(
                r"(https://www\.instagram\.com/(p|reel|tv)/[A-Za-z0-9_-]+)", post_url
            )
            clean = clean_match.group(1) if clean_match else post_url.split("?")[0].rstrip("/")
            with instagram_request_slot("adaptive_navigation", "/p-or-reel/:shortcode"):
                page.goto(clean, wait_until="domcontentloaded", timeout=45_000)
            time.sleep(random.uniform(2.5, 3.8))
            self._close_popups()
            self._assert_safe_page_url()
            if "login" in page.url:
                raise RuntimeError("Redirect login - session expired")
            if "challenge" in page.url:
                raise RuntimeError("Instagram challenge detected")

            media_id = self._get_media_id() or self._media_id_from_shortcode(shortcode)
            self.session = self._build_requests_session()
            engagement = self._get_engagement_metrics(media_id or "")
            meta = {
                "media_id": media_id or "",
                "owner_username": self._get_owner_username() or engagement.get("owner_username", ""),
                "likes": int(engagement.get("likes", 0) or 0),
                "comment_count": int(engagement.get("comment_count", 0) or 0),
                "video_views": int(engagement.get("video_views", 0) or 0),
                "play_count": int(engagement.get("play_count", 0) or 0),
                "shares_count": int(engagement.get("shares_count", 0) or 0),
                "saves_count": int(engagement.get("saves_count", 0) or 0),
                "media_type": engagement.get("media_type", "UNKNOWN"),
                "product_type": engagement.get("product_type", ""),
                "thumbnail_url": engagement.get("thumbnail_url", ""),
            }
            try:
                caption = page.evaluate(
                    """() => document.querySelector('meta[property="og:description"]')?.content || ''"""
                )
                meta["caption"] = str(caption or "")[:500]
            except Exception:
                meta["caption"] = ""

            while len(collected) < max_total and has_more:
                batch_count += 1
                current_size = min(batch_size, max_total - len(collected))
                raw, new_cursor, has_more, method = self._fetch_one_batch(
                    shortcode,
                    media_id or "",
                    current_size,
                    method,
                    cursor_value,
                )
                if not raw:
                    stop_reason = "empty_batch"
                    break
                for comment in raw[:current_size]:
                    key = comment_key(comment)
                    if key in seen:
                        continue
                    seen.add(key)
                    collected.append(dict(comment))
                    fetched_this_run += 1

                state = evaluate(
                    collected,
                    previous_top_keys=previous_top_keys,
                    declared_total=int(meta.get("comment_count", 0) or 0),
                    max_total=max_total,
                    batch_count=batch_count,
                )
                previous_top_keys = list(state.get("top_keys") or [])
                confidence = float(state.get("confidence_score", 0) or 0)
                print(
                    Fore.CYAN
                    + f"   Adaptive confidence={confidence:.3f} "
                    f"coverage={state.get('coverage', 0)} candidates={len(collected)}/{max_total}"
                )
                # Persist the current valid Top 10 so the existing job retry can
                # resume without losing completed batches. The cursor/session
                # mechanism remains unchanged.
                save_snapshot(
                    snapshot_directory,
                    "instagram",
                    post_url,
                    {
                        "top_keys": state.get("top_keys", []),
                        "representative_comments": state.get("top_comments", []),
                        "confidence_score": state.get("confidence_score", 0),
                        "coverage": state.get("coverage", 0),
                        "retrieval_stage": batch_count,
                    },
                )
                if len(collected) >= max_total:
                    stop_reason = "candidate_limit_reached"
                    break
                if not has_more or not new_cursor:
                    stop_reason = "source_exhausted"
                    break
                cursor_value = new_cursor
                time.sleep(random.uniform(3.0, 6.0))
        except Exception as error:
            run_error = str(error)
            stop_reason = "source_interrupted"
            if not collected:
                return {
                    "success": False,
                    "error": run_error,
                    "url": post_url,
                    "comments": [],
                    "comments_count": 0,
                }

        if not state:
            state = evaluate(
                collected,
                previous_top_keys=list(previous_snapshot.get("top_keys") or []),
                declared_total=int(meta.get("comment_count", 0) or 0),
                max_total=max_total,
                batch_count=batch_count,
            )
        representatives = list(state.get("top_comments") or [])[:10]
        total_replies = 0
        final_comments: List[Dict] = []
        for index, raw in enumerate(representatives, 1):
            entry = self._build_comment_entry(raw, number=index)
            entry["ranking_score"] = raw.get("ranking_score", 0)
            entry["sample_type"] = raw.get("sample_type", "representative")
            replies: List[Dict] = []
            if include_replies and int(raw.get("reply_count", 0) or 0) > 0 and meta.get("media_id"):
                parent_id = str(raw.get("comment_id") or "")
                for reply_index, reply in enumerate(
                    self._fetch_replies(
                        str(meta["media_id"]), parent_id, min(5, max_replies_per_comment)
                    ),
                    1,
                ):
                    replies.append(
                        self._build_comment_entry(
                            reply,
                            number=reply_index,
                            is_reply=True,
                            parent_pk=parent_id,
                        )
                    )
            entry["replies"] = replies
            entry["replies_fetched"] = len(replies)
            total_replies += len(replies)
            final_comments.append(entry)

        save_snapshot(
            snapshot_directory,
            "instagram",
            post_url,
            {
                "top_keys": state.get("top_keys", []),
                "representative_comments": representatives,
                "confidence_score": state.get("confidence_score", 0),
                "coverage": state.get("coverage", 0),
                "retrieval_stage": batch_count,
            },
        )
        formatted = [self._to_apify_comment(comment) for comment in final_comments]
        result = {
            "success": True,
            "url": post_url,
            "inputUrl": post_url,
            "shortcode": shortcode,
            "shortCode": shortcode,
            "id": meta.get("media_id") or shortcode,
            "scraped_at": datetime.now().isoformat(),
            "caption": meta.get("caption", ""),
            "owner_username": meta.get("owner_username", ""),
            "likes_count": meta.get("likes", 0),
            "comments": formatted,
            "items": formatted,
            "latestComments": formatted,
            "comments_count": len(formatted),
            "commentsCount": len(formatted),
            # Keep the post-level metric separate from the number of ranked
            # candidates returned by this actor. The API uses it to reject a
            # false-success empty response and safely redispatch the job.
            "declared_comment_count": int(meta.get("comment_count", 0) or 0),
            "replies_count": total_replies,
            "video_views": meta.get("video_views", 0),
            "play_count": meta.get("play_count", 0),
            "shares_count": meta.get("shares_count", 0),
            "saves_count": meta.get("saves_count", 0),
            "thumbnail_url": meta.get("thumbnail_url", ""),
            "method": f"adaptive-{method or 'none'}",
            "representative_comments": formatted,
            "comment_ranking": {
                "formula": "likes_desc,replies_desc,posted_at_desc,comment_id_asc",
                "top10": state.get("top_comments", []),
            },
            "adaptive_retrieval": {
                "confidence_score": state.get("confidence_score", 0),
                "coverage": state.get("coverage", 0),
                "top10_stability": state.get("top10_stability", 0),
                "variance_score": state.get("variance_score", 0),
                "like_distribution": state.get("like_distribution", 0),
                "retrieval_stage": batch_count,
                "batch_count": batch_count,
                "batch_size": batch_size,
                "maximum": max_total,
                "fetched_this_run": fetched_this_run,
                "quality_count": state.get("quality_count", 0),
                "quality_rejected": state.get("quality_rejected", {}),
                "candidate_count": len(collected),
                "duplicate_count": int((state.get("quality_rejected") or {}).get("duplicate", 0)),
                "early_stop": stop_reason in {"source_exhausted", "empty_batch"},
                "stop_reason": stop_reason,
                "failure_reason": run_error,
                "incremental_refresh": bool(previous_snapshot),
                "last_update": datetime.now().isoformat(),
            },
            "ai_sentiment_ready": len(formatted) > 0,
        }
        if run_error:
            result["partial_error"] = run_error
        result["post"] = self._build_post_payload(result, post_url, shortcode)
        return result
