# tiktok_scraper_checkpoint.py  → taruh di ENGINE_DIR (folder yang sama dgn tiktok_scraper.py)
"""
TikTokCheckpointMixin — scraping komentar TikTok BATCH-PER-BATCH.

v2 (FIX ANTI-CAPTCHA):
  - scrape_all_checkpointed() sekarang NAVIGASI + WARM-UP HANYA SEKALI,
    lalu loop fetch komentar langsung TANPA reload halaman antar batch.
    (versi lama reload tiap batch → memicu CAPTCHA + logout + timeout.)
  - Cooldown antar batch tetap ada (anti rate-limit), tapi tanpa goto ulang.
  - Berhenti cepat kalau halaman ke-challenge / batch kosong → tidak loop 180s berkali.

v3 (FIX METADATA views/likes):
  - Pakai self._resolve_metadata(parsed) (didefinisikan di TikTokScraperV58):
    SSR (UNIVERSAL_DATA/SIGI) → statsV2 → fallback API item detail.
    Ini bikin play_count/digg_count/share_count/comment_count keisi.

Cara pasang di tiktok_scraper.py:
    from tiktok_scraper_checkpoint import TikTokCheckpointMixin
    class TikTokScraperV58(TikTokCheckpointMixin):
        ...
"""
import os
import time
import random
from datetime import datetime, timezone
from typing import List, Dict, Optional, Tuple

from colorama import Fore
from adaptive_comments import (
    comment_key,
    evaluate,
    load_snapshot,
    save_snapshot,
    should_stop_adaptive,
)


DEFAULT_SORT_TYPE = int(os.getenv("TIKTOK_CHECKPOINT_SORT_TYPE", "0"))


class TikTokCheckpointMixin:

    # ════════════════════════════════════════════════════════════
    # BATCH FETCHER — ambil komentar HINGGA batch_size lalu berhenti
    # di BATAS HALAMAN (count=20). TIDAK melakukan navigasi apa pun.
    # ════════════════════════════════════════════════════════════
    def _fetch_batch_cdp_tiktok(
        self,
        video_id: str,
        batch_size: int,
        start_cursor: Optional[int],
        sort_type: int,
        request_deadline: Optional[float] = None,
        page_limit: int = 200,
    ) -> Tuple[List[Dict], Optional[int], bool]:
        all_comments: List[Dict] = []
        cursor = start_cursor or 0
        has_more = True
        page_num = 0
        max_pages = max(1, min(200, int(page_limit)))
        captcha_fail = 0
        rate_limit_events = 0
        request_timeout_events = 0
        max_rate_limit_events = max(
            1, int(os.getenv("TIKTOK_ADAPTIVE_MAX_RATE_LIMIT_EVENTS", "2"))
        )
        max_request_timeout_events = max(
            1, int(os.getenv("TIKTOK_COMMENT_REQUEST_TIMEOUT_RETRIES", "3"))
        )
        request_timeout_seconds = max(
            5.0,
            min(
                45.0,
                float(os.getenv("TIKTOK_COMMENT_REQUEST_TIMEOUT_SECONDS", "25")),
            ),
        )
        self._checkpoint_interrupted_reason = None

        self._block_images_enabled = True
        try:
            while len(all_comments) < batch_size and page_num < max_pages:
                try:
                    if request_deadline is not None:
                        remaining = request_deadline - time.monotonic()
                        if remaining <= 0.5:
                            self._checkpoint_interrupted_reason = "request_deadline"
                            break
                        request_timeout_ms = max(
                            500,
                            min(
                                int(request_timeout_seconds * 1000),
                                int((remaining - 0.25) * 1000),
                            ),
                        )
                    else:
                        request_timeout_ms = int(request_timeout_seconds * 1000)
                    result = self.page.evaluate("""async ({awemeId, cursor, sortType, timeoutMs}) => {
                        const url = `/api/comment/list/?aweme_id=${awemeId}&cursor=${cursor}&count=20&sort_type=${sortType}&aid=1988`;
                        try {
                            const controller = new AbortController();
                            const timer = setTimeout(() => controller.abort(), timeoutMs);
                            try {
                                const resp = await fetch(url, {
                                    credentials: 'include',
                                    signal: controller.signal,
                                });
                                const text = await resp.text();
                                if (resp.status === 429) {
                                    return {error: 'rate_limit', raw: text.slice(0,300)};
                                }
                                try {
                                    return JSON.parse(text);
                                } catch(e) {
                                    return {error: 'not_json', raw: text.slice(0,300)};
                                }
                            } finally {
                                clearTimeout(timer);
                            }
                        } catch(e) {
                            return {
                                error: e && e.name === 'AbortError' ? 'request_timeout' : 'fetch_failed',
                                raw: String(e || '').slice(0,300),
                            };
                        }
                    }""", {
                        "awemeId": video_id,
                        "cursor": cursor,
                        "sortType": sort_type,
                        "timeoutMs": request_timeout_ms,
                    })

                    if not result or result.get("error"):
                        raw = (result or {}).get("raw", "")
                        print(Fore.YELLOW + f"   ⚠️  CDP response error: {raw[:80]}")
                        error_code = str((result or {}).get("error") or "")
                        if error_code == "rate_limit" or "too many requests" in raw.lower():
                            self._checkpoint_interrupted_reason = "rate_limit_guard"
                            break
                        if error_code == "challenge" or any(
                            marker in raw.lower()
                            for marker in ("captcha", "verify to continue", "challenge required")
                        ):
                            self._checkpoint_interrupted_reason = "captcha_unresolved"
                            break
                        if error_code == "request_timeout":
                            request_timeout_events += 1
                            deadline_reached = (
                                request_deadline is not None
                                and time.monotonic() >= request_deadline - 0.5
                            )
                            if deadline_reached:
                                self._checkpoint_interrupted_reason = "request_deadline"
                                break
                            if request_timeout_events >= max_request_timeout_events:
                                self._checkpoint_interrupted_reason = "request_timeout_exhausted"
                                break
                            print(
                                Fore.YELLOW
                                + "   CDP request timeout; ulangi cursor yang sama "
                                + f"({request_timeout_events}/{max_request_timeout_events})."
                            )
                            time.sleep(1.0)
                            continue
                        if self._detect_captcha():
                            captcha_fail += 1
                            if captcha_fail > 1 or not self._wait_for_captcha_solve():
                                self._checkpoint_interrupted_reason = "captcha_unresolved"
                                print(Fore.RED + "   ❌ CAPTCHA tidak teratasi — hentikan batch.")
                                break
                            continue
                        break

                    request_timeout_events = 0

                    if str(result.get("status_code")) == "5":
                        rate_limit_events += 1
                        print(Fore.YELLOW + "   ⏳ Rate limit (status 5), tunggu 30s...")
                        wait_seconds = 30.0
                        if request_deadline is not None:
                            wait_seconds = max(
                                0.0,
                                min(wait_seconds, request_deadline - time.monotonic()),
                            )
                        if wait_seconds <= 0:
                            self._checkpoint_interrupted_reason = "rate_limit_guard"
                            break
                        time.sleep(wait_seconds)
                        if request_deadline is not None and time.monotonic() >= request_deadline:
                            self._checkpoint_interrupted_reason = "rate_limit_guard"
                            break
                        if rate_limit_events >= max_rate_limit_events:
                            self._checkpoint_interrupted_reason = "rate_limit_guard"
                            print(Fore.YELLOW + "   Rate-limit berulang; sampling tambahan dihentikan.")
                            break
                        continue

                    comments_raw = result.get("comments", []) or []
                    page_num += 1
                    if not comments_raw:
                        has_more = False
                        break

                    for c in comments_raw:
                        user = c.get("user", {}) or {}
                        username = user.get("unique_id", "")
                        text = c.get("text", "")
                        if not username or not text:
                            continue
                        like_count = c.get("digg_count", 0) or c.get("like_count", 0)
                        all_comments.append({
                            "username":    username,
                            "nickname":    user.get("nickname", ""),
                            "text":        text,
                            "comment_id":  str(c.get("cid", "")),
                            "like_count":  like_count,
                            "created_at":  c.get("create_time", 0),
                            "reply_count": c.get("reply_comment_total", 0),
                        })

                    new_cursor = result.get("cursor", 0)
                    print(Fore.CYAN + f"   📡 CDP page {page_num}: total batch {len(all_comments)} "
                                      f"(cursor={new_cursor})")
                    cursor = new_cursor

                    if not result.get("has_more", False):
                        has_more = False
                        break

                    if page_num < max_pages and len(all_comments) < batch_size:
                        time.sleep(random.uniform(2.0, 4.0))

                except Exception as e:
                    print(Fore.RED + f"   ❌ CDP batch error: {e}")
                    if self._detect_captcha():
                        self._wait_for_captcha_solve()
                        self._checkpoint_interrupted_reason = "captcha_unresolved"
                    else:
                        self._checkpoint_interrupted_reason = "source_error"
                    break
        finally:
            self._block_images_enabled = False

        return all_comments, cursor, has_more

    # ── helper: bangun entry komentar + sentimen (dipakai bersama) ──
    def _build_ckpt_entry(self, rc: Dict, number: int, analyze_sentiment: bool = True) -> Dict:
        text = rc.get("text", "")
        entry: Dict = {
            "number":      number,
            "username":    rc.get("username", ""),
            "nickname":    rc.get("nickname", ""),
            "text":        text,
            "comment_id":  rc.get("comment_id", ""),
            "like_count":  rc.get("like_count", 0),
            "created_at":  rc.get("created_at", 0),
            "reply_count": rc.get("reply_count", 0),
        }
        if analyze_sentiment and text:
            analysis = self.sentiment.analyze_sentiment(text)
            category = self.sentiment.categorize_comment(text)
            entry.update({
                "category":        category,
                "sentiment":       analysis["sentiment"],
                "language":        analysis["language"],
                "is_hate_speech":  analysis["is_hate_speech"],
                "is_toxic":        analysis["is_toxic"],
                "is_sarcasm":      analysis.get("is_sarcasm", False),
                "is_wellwish":     analysis.get("is_wellwish", False),
                "hate_score":      analysis["hate_score"],
                "hate_words":      analysis["hate_words"],
                "toxic_words":     analysis["toxic_words"],
                "positive_words":  analysis["positive_words"],
                "negative_words":  analysis.get("negative_words", []),
                "humor_words":     analysis["humor_words"],
                "emojis":          analysis["emojis"],
                "ml_confidence":   analysis.get("ml_confidence", 0),
                "decision_source": analysis.get("decision_source", "rule"),
            })
        return entry

    # ════════════════════════════════════════════════════════════
    # PUBLIC: scrape SATU batch (stateless — cursor dibawa pemanggil).
    # Tetap navigasi tiap dipanggil → cocok utk pemakaian API per-batch,
    # JANGAN dipakai untuk loop banyak batch (pakai scrape_all_checkpointed).
    # ════════════════════════════════════════════════════════════
    def scrape_checkpoint_batch(
        self,
        post_url: str,
        batch_size: int = 300,
        cursor: Optional[Dict] = None,
        fetch_meta: bool = True,
        analyze_sentiment: bool = True,
        sort_type: Optional[int] = None,
        do_warmup: Optional[bool] = None,
    ) -> Dict:
        parsed = self._parse_url(post_url)
        out: Dict = {
            "url": post_url, "video_id": "", "username": "",
            "batch_comments": [], "batch_count": 0,
            "next_cursor": None, "has_more": False,
            "method": "cdp", "meta": {}, "error": None,
        }
        if do_warmup is None:
            do_warmup = fetch_meta

        try:
            self.initialize_browser()

            if parsed.get("is_shortlink"):
                resolved = self._resolve_shortlink(post_url)
                parsed = self._parse_url(resolved)
                clean_url = resolved
            else:
                clean_url = post_url.split("?")[0].rstrip("/")

            if do_warmup:
                self._warm_up_session()

            print(Fore.YELLOW + f"\n🌍 [Checkpoint] Buka: {clean_url}")
            self.page.goto(clean_url, wait_until="domcontentloaded", timeout=45000)
            time.sleep(random.uniform(4, 7))
            if self._detect_captcha():
                if not self._wait_for_captcha_solve():
                    raise Exception("CAPTCHA tidak diselesaikan")
            self._close_popups()

            # ── METADATA: SSR + fallback API (views/likes) ──
            meta = self._resolve_metadata(parsed)
            video_id = meta.get("video_id") or parsed.get("video_id", "")
            if not video_id:
                raise Exception("Tidak bisa extract video_id")
            out["video_id"] = video_id
            out["username"] = meta.get("username") or parsed.get("username", "")

            if fetch_meta:
                caption = self._extract_caption_multi_strategy()
                out["meta"] = {
                    "video_id": video_id, "username": out["username"],
                    "description": caption or meta.get("description", ""),
                    "play_count": meta.get("play_count", 0),
                    "digg_count": meta.get("digg_count", 0),
                    "share_count": meta.get("share_count", 0),
                    "comment_count": meta.get("comment_count", 0),
                    "music_title": meta.get("music_title", ""),
                }

            if cursor and cursor.get("sort_type") is not None:
                st = int(cursor["sort_type"])
            elif sort_type is not None:
                st = int(sort_type)
            else:
                st = DEFAULT_SORT_TYPE
            cursor_value = cursor.get("value") if cursor else None

            raw, new_cursor, has_more = self._fetch_batch_cdp_tiktok(
                video_id, batch_size, cursor_value, st
            )

            seen = set()
            final: List[Dict] = []
            n = 0
            for c in raw:
                cid = c.get("comment_id", "")
                key = cid or hashlib.md5(f"{c.get('username','')}::{c.get('text','')}".encode()).hexdigest()
                if key in seen:
                    continue
                seen.add(key)
                n += 1
                final.append(self._build_ckpt_entry(c, n, analyze_sentiment))

            cursor_advanced = (new_cursor is not None) and (new_cursor != (cursor_value or 0))
            can_continue = bool(has_more and cursor_advanced)
            out.update({
                "batch_comments": final,
                "batch_count": len(final),
                "next_cursor": {"method": "cdp", "value": new_cursor, "sort_type": st} if can_continue else None,
                "has_more": can_continue,
            })

        except Exception as e:
            import traceback
            traceback.print_exc()
            out["error"] = str(e)
        return out

    # ════════════════════════════════════════════════════════════
    # PUBLIC: loop semua batch dalam SATU sesi — NAVIGASI SEKALI saja.
    # (Ini yang dipakai endpoint /api/scrape/video/checkpoint.)
    # ════════════════════════════════════════════════════════════
    def scrape_all_checkpointed(
        self,
        post_url: str,
        batch_size: int = 300,
        max_total: int = 2000,
        analyze_sentiment: bool = True,
        sort_type: Optional[int] = None,
        cooldown_min: int = 10,
        cooldown_max: int = 20,
        adaptive: bool = False,
        confidence_threshold: float = 0.92,
        snapshot_dir: Optional[str] = None,
        soft_timeout_seconds: float = 55,
        hard_timeout_seconds: float = 75,
        prefer_direct_fetch: bool = False,
        expected_comment_count: int = 0,
    ) -> Dict:
        started_monotonic = time.monotonic()
        soft_timeout_seconds = max(1.0, float(soft_timeout_seconds))
        hard_timeout_seconds = max(soft_timeout_seconds, float(hard_timeout_seconds))

        def elapsed_seconds() -> float:
            return time.monotonic() - started_monotonic

        def enforce_hard_deadline() -> None:
            if elapsed_seconds() >= hard_timeout_seconds:
                raise TimeoutError("TIKTOK_COMMENT_HARD_DEADLINE_REACHED")

        st = DEFAULT_SORT_TYPE if sort_type is None else int(sort_type)
        all_comments: List[Dict] = []
        seen = set()
        meta_out: Dict = {}
        video_id = ""
        username = ""
        batch_idx = 0
        cursor = 0
        run_error: Optional[str] = None
        parsed = self._parse_url(post_url)
        snapshot_directory = snapshot_dir or os.getenv(
            "TIKTOK_ADAPTIVE_SNAPSHOT_DIR",
            os.path.join(os.path.dirname(os.path.abspath(__file__)), "session", "adaptive-comments"),
        )
        previous_snapshot = load_snapshot(snapshot_directory, "tiktok", post_url) if adaptive else {}
        resume_directory = os.path.join(snapshot_directory, "comment-cursors")
        resume_snapshot = (
            load_snapshot(resume_directory, "tiktok", post_url) if not adaptive else {}
        )
        resume_updated = str(resume_snapshot.get("updated_at") or "")
        try:
            resume_age = (
                datetime.now(timezone.utc)
                - datetime.fromisoformat(resume_updated.replace("Z", "+00:00"))
            ).total_seconds()
        except (TypeError, ValueError):
            resume_age = float("inf")
        can_resume = (
            not adaptive
            and not bool(resume_snapshot.get("complete"))
            and bool(resume_snapshot.get("comments"))
            and int(resume_snapshot.get("cursor") or 0) > 0
            and 0 <= resume_age <= 3600
            and int(resume_snapshot.get("max_total") or 0) == max_total
            and int(resume_snapshot.get("sort_type", -1)) == st
            and int(resume_snapshot.get("expected_comment_count") or 0)
            == int(expected_comment_count or 0)
        )
        if can_resume:
            for previous in resume_snapshot.get("comments") or []:
                if not isinstance(previous, dict) or len(all_comments) >= max_total:
                    continue
                key = comment_key(previous)
                if key not in seen:
                    seen.add(key)
                    all_comments.append(dict(previous))
            if all_comments:
                cursor = max(0, int(resume_snapshot.get("cursor") or 0))
        previous_top_keys = list(previous_snapshot.get("top_keys") or [])
        if adaptive:
            for previous in previous_snapshot.get("representative_comments") or []:
                if len(all_comments) >= max_total:
                    break
                if not isinstance(previous, dict):
                    continue
                key = comment_key(previous)
                if key in seen:
                    continue
                seen.add(key)
                all_comments.append(dict(previous))
        fetched_this_run = 0
        adaptive_state: Dict = {}
        stable_batch_count = 0
        stop_reason = "SOURCE_EXHAUSTED"
        self._checkpoint_interrupted_reason = None
        direct_fetch_attempted = False
        direct_fetch_succeeded = False
        navigation_fallback_used = False

        def persist_resume(next_cursor: Optional[int] = None) -> None:
            if adaptive or not all_comments:
                return
            save_snapshot(
                resume_directory,
                "tiktok",
                post_url,
                {
                    "max_total": max_total,
                    "sort_type": st,
                    "expected_comment_count": int(expected_comment_count or 0),
                    "cursor": cursor if next_cursor is None else int(next_cursor),
                    "comments": all_comments[:max_total],
                },
            )

        def navigate_and_resolve() -> None:
            nonlocal parsed, video_id, username, meta_out
            if parsed.get("is_shortlink"):
                resolved = self._resolve_shortlink(post_url)
                parsed = self._parse_url(resolved)
                clean_url = resolved
            else:
                clean_url = post_url.split("?")[0].rstrip("/")

            self._warm_up_session()
            self.page.goto(clean_url, wait_until="domcontentloaded", timeout=45000)
            time.sleep(random.uniform(4, 7))
            if self._detect_captcha() and not self._wait_for_captcha_solve():
                self._checkpoint_interrupted_reason = "captcha_unresolved"
                raise Exception("CAPTCHA tidak diselesaikan")
            self._close_popups()
            for _ in range(3):
                try:
                    self.page.evaluate(f"window.scrollBy(0, {random.randint(200, 400)});")
                except Exception:
                    pass
                time.sleep(1)

            meta = self._resolve_metadata(parsed)
            video_id = meta.get("video_id") or parsed.get("video_id", "")
            if not video_id:
                raise Exception("Tidak bisa extract video_id")
            username = meta.get("username") or parsed.get("username", "")
            caption = self._extract_caption_multi_strategy()
            meta_out = {
                "description": caption or meta.get("description", ""),
                "music_title": meta.get("music_title", ""),
                "play_count": meta.get("play_count", 0),
                "digg_count": meta.get("digg_count", 0),
                "share_count": meta.get("share_count", 0),
                "comment_count": max(
                    int(expected_comment_count or 0),
                    int(meta.get("comment_count", 0) or 0),
                ),
            }

        try:
            self.initialize_browser()

            current_url = str(getattr(self.page, "url", "") or "")
            direct_fetch_attempted = bool(
                prefer_direct_fetch
                and not parsed.get("is_shortlink")
                and parsed.get("video_id")
                and current_url.lower().startswith(
                    ("https://www.tiktok.com/", "https://tiktok.com/")
                )
            )
            if direct_fetch_attempted:
                video_id = str(parsed.get("video_id") or "")
                username = str(parsed.get("username") or "")
                meta_out = {"comment_count": int(expected_comment_count or 0)}
                print(Fore.CYAN + f"[Checkpoint] Direct fetch video_id={video_id}")
            else:
                navigate_and_resolve()

            # ── LOOP BATCH: TANPA navigasi ulang ──
            while len(all_comments) < max_total:
                enforce_hard_deadline()
                if elapsed_seconds() >= soft_timeout_seconds:
                    stop_reason = (
                        "SOFT_DEADLINE_REACHED" if all_comments else "EMPTY_DEADLINE_REACHED"
                    )
                    break
                batch_idx += 1
                remaining = max_total - len(all_comments)
                this_batch = min(batch_size, remaining)

                print(Fore.MAGENTA + f"\n{'='*70}\n🔁 CHECKPOINT BATCH #{batch_idx} "
                                     f"(terkumpul: {len(all_comments)}/{max_total}, cursor={cursor})\n{'='*70}")

                request_deadline = started_monotonic + soft_timeout_seconds
                probing = (
                    direct_fetch_attempted
                    and not direct_fetch_succeeded
                    and not navigation_fallback_used
                    and batch_idx == 1
                    and not can_resume
                )
                if probing:
                    probe_timeout = max(
                        5.0,
                        min(
                            30.0,
                            float(
                                os.getenv(
                                    "TIKTOK_COMMENT_DIRECT_FETCH_TIMEOUT_SECONDS",
                                    "15",
                                )
                            ),
                        ),
                    )
                    request_deadline = min(
                        request_deadline,
                        time.monotonic() + probe_timeout,
                    )

                raw, new_cursor, has_more = self._fetch_batch_cdp_tiktok(
                    video_id,
                    this_batch,
                    cursor,
                    st,
                    request_deadline,
                    1 if probing else 200,
                )
                enforce_hard_deadline()

                if not raw:
                    interrupted_reason = getattr(
                        self, "_checkpoint_interrupted_reason", None
                    )
                    can_fallback = (
                        direct_fetch_attempted
                        and not navigation_fallback_used
                        and interrupted_reason
                        not in {"rate_limit_guard", "captcha_unresolved"}
                        and elapsed_seconds() < soft_timeout_seconds
                    )
                    if can_fallback:
                        navigation_fallback_used = True
                        self._checkpoint_interrupted_reason = None
                        navigate_and_resolve()
                        batch_idx -= 1
                        continue
                    print(Fore.YELLOW + "   ℹ️  Batch kosong / ke-challenge — hentikan loop.")
                    if getattr(self, "_checkpoint_interrupted_reason", None) == "request_deadline":
                        stop_reason = (
                            "SOFT_DEADLINE_REACHED" if all_comments else "EMPTY_DEADLINE_REACHED"
                        )
                    elif getattr(self, "_checkpoint_interrupted_reason", None):
                        stop_reason = "SOURCE_INTERRUPTED"
                    break

                if direct_fetch_attempted and not navigation_fallback_used:
                    direct_fetch_succeeded = True

                # Some TikTok responses ignore the requested page size and return
                # more rows. Enforce the remaining adaptive budget locally so a
                # run can never exceed the platform maximum.
                for c in raw[:this_batch]:
                    if fetched_this_run >= max_total:
                        break
                    key = comment_key(c)
                    if key in seen:
                        continue
                    seen.add(key)
                    all_comments.append(self._build_ckpt_entry(c, len(all_comments) + 1, analyze_sentiment))
                    fetched_this_run += 1

                if new_cursor is not None and new_cursor != cursor:
                    persist_resume(new_cursor)

                if adaptive:
                    adaptive_state = evaluate(
                        all_comments,
                        previous_top_keys=previous_top_keys,
                        declared_total=int(meta_out.get("comment_count", 0) or 0),
                        max_total=max_total,
                        batch_count=batch_idx,
                    )
                    previous_top_keys = list(adaptive_state.get("top_keys") or [])
                    confidence = float(adaptive_state.get("confidence_score", 0) or 0)
                    if batch_idx >= 2 and bool(adaptive_state.get("is_stable", False)):
                        stable_batch_count += 1
                    else:
                        stable_batch_count = 0
                    print(
                        Fore.CYAN
                        + f"   Adaptive confidence={confidence:.3f} "
                        f"coverage={adaptive_state.get('coverage', 0)} "
                        f"overlap={adaptive_state.get('membership_overlap', 0)} "
                        f"rank_movement={adaptive_state.get('rank_movement', 1)} "
                        f"new_entrants={adaptive_state.get('new_entrant_ratio', 1)} "
                        f"stable_batches={stable_batch_count} "
                        f"candidates={len(all_comments)}/{max_total}"
                    )
                    save_snapshot(
                        snapshot_directory,
                        "tiktok",
                        post_url,
                        {
                            "top_keys": adaptive_state.get("top_keys", []),
                            "representative_comments": adaptive_state.get("top_comments", []),
                            "confidence_score": adaptive_state.get("confidence_score", 0),
                            "coverage": adaptive_state.get("coverage", 0),
                            "retrieval_stage": batch_idx,
                        },
                    )
                    if should_stop_adaptive(
                        adaptive_state,
                        confidence_threshold=confidence_threshold,
                        batch_count=batch_idx,
                        stable_batch_count=stable_batch_count,
                    ):
                        stop_reason = "CONFIDENCE_REACHED"
                        break
                    if len(all_comments) >= max_total:
                        stop_reason = "MAX_BUDGET_REACHED"
                        break

                if fetched_this_run > 0 and elapsed_seconds() >= soft_timeout_seconds:
                    if new_cursor is not None:
                        cursor = new_cursor
                    stop_reason = "SOFT_DEADLINE_REACHED"
                    print(
                        Fore.YELLOW
                        + f"   Soft deadline {soft_timeout_seconds:.0f}s tercapai; "
                        + f"simpan {len(all_comments)} komentar valid."
                    )
                    break

                if getattr(self, "_checkpoint_interrupted_reason", None):
                    if new_cursor is not None:
                        cursor = new_cursor
                    stop_reason = "SOURCE_INTERRUPTED"
                    break

                if not has_more:
                    print(Fore.GREEN + "\n🏁 Semua komentar sudah habis.")
                    stop_reason = "SOURCE_EXHAUSTED"
                    break
                if new_cursor is None or new_cursor == cursor:
                    print(Fore.YELLOW + "   ℹ️  Cursor tidak maju — hentikan loop.")
                    stop_reason = "SOURCE_EXHAUSTED"
                    break
                cursor = new_cursor

                if fetched_this_run < max_total and cooldown_max > 0:
                    enforce_hard_deadline()
                    cd = random.uniform(cooldown_min, cooldown_max)
                    print(Fore.YELLOW + f"\n😴 Cooldown antar batch {cd:.0f}s (tanpa reload)...")
                    time.sleep(cd)

            if len(all_comments) >= max_total and stop_reason == "SOURCE_EXHAUSTED":
                stop_reason = "MAX_BUDGET_REACHED"

        except Exception as e:
            import traceback
            traceback.print_exc()
            run_error = str(e)
            stop_reason = "SOURCE_INTERRUPTED"

        if (
            not all_comments
            and video_id
            and run_error == "TIKTOK_COMMENT_HARD_DEADLINE_REACHED"
        ):
            # A valid public post that produced no comment rows is a completed
            # empty result. It must not turn the whole schedule partial/failed.
            stop_reason = "EMPTY_DEADLINE_REACHED"
            run_error = None

        if adaptive and not adaptive_state:
            adaptive_state = evaluate(
                all_comments,
                previous_top_keys=list(previous_snapshot.get("top_keys") or []),
                declared_total=int(meta_out.get("comment_count", 0) or 0),
                max_total=max_total,
                batch_count=batch_idx,
            )
        candidate_count = len(all_comments)
        representative_comments = list(adaptive_state.get("top_comments") or [])[:10]
        if adaptive:
            # Return the complete bounded ranked pool to the API. The previous
            # implementation returned only Top 10, so a schedule configured to
            # display 11-50 comments could never be satisfied even when those
            # candidates had already been fetched.
            all_comments = list(adaptive_state.get("ranked") or [])[:max_total]
            save_snapshot(
                snapshot_directory,
                "tiktok",
                post_url,
                {
                    "top_keys": adaptive_state.get("top_keys", []),
                    "representative_comments": representative_comments,
                    "confidence_score": adaptive_state.get("confidence_score", 0),
                    "coverage": adaptive_state.get("coverage", 0),
                    "retrieval_stage": batch_idx,
                },
            )
        else:
            all_comments = all_comments[:max_total]

        # renumber
        for i, c in enumerate(all_comments, 1):
            c["number"] = i

        result: Dict = {
            "url":           post_url,
            "scraped_at":    datetime.now().isoformat(),
            "sentiment_mode": getattr(self.sentiment, "mode", ""),
            "platform":      "tiktok",
            "video_id":      video_id,
            "username":      username,
            "description":   meta_out.get("description", ""),
            "music_title":   meta_out.get("music_title", ""),
            "play_count":    meta_out.get("play_count", 0),
            "digg_count":    meta_out.get("digg_count", 0),
            "share_count":   meta_out.get("share_count", 0),
            "comment_count": meta_out.get("comment_count", 0),
            "method":        "checkpoint",
            "comments":      all_comments,
            "comments_count": len(all_comments),
            "batches":       batch_idx,
            "checkpoint":    {"batch_size": batch_size, "max_total": max_total, "batches": batch_idx},
            "retrieval": {
                "adaptive": bool(adaptive),
                "maximum": max_total,
                "fetched_this_run": fetched_this_run,
                "direct_fetch_attempted": direct_fetch_attempted,
                "direct_fetch_succeeded": direct_fetch_succeeded,
                "navigation_fallback_used": navigation_fallback_used,
                "stop_reason": stop_reason,
                "interrupted_reason": getattr(self, "_checkpoint_interrupted_reason", None),
                "complete": stop_reason
                in {
                    "SOURCE_EXHAUSTED",
                    "MAX_BUDGET_REACHED",
                    "CONFIDENCE_REACHED",
                    "EMPTY_DEADLINE_REACHED",
                },
                "partial": stop_reason == "SOFT_DEADLINE_REACHED" and bool(all_comments),
                "resume_cursor": cursor if all_comments and not adaptive else None,
                "resumed_from_cursor": bool(can_resume and resume_snapshot.get("comments")),
            },
        }

        if adaptive:
            result["adaptive_retrieval"] = {
                "confidence_score": adaptive_state.get("confidence_score", 0),
                "coverage": adaptive_state.get("coverage", 0),
                "top10_stability": adaptive_state.get("top10_stability", 0),
                "membership_overlap": adaptive_state.get("membership_overlap", 0),
                "rank_movement": adaptive_state.get("rank_movement", 1),
                "new_entrant_ratio": adaptive_state.get("new_entrant_ratio", 1),
                "variance_score": adaptive_state.get("variance_score", 0),
                "like_distribution": adaptive_state.get("like_distribution", 0),
                "retrieval_stage": batch_idx,
                "batch_count": batch_idx,
                "stable_batch_count": stable_batch_count,
                "batch_size": batch_size,
                "maximum": max_total,
                "fetched_this_run": fetched_this_run,
                "quality_count": adaptive_state.get("quality_count", 0),
                "quality_rejected": adaptive_state.get("quality_rejected", {}),
                "candidate_count": candidate_count,
                "duplicate_count": int(
                    (adaptive_state.get("quality_rejected") or {}).get("duplicate", 0)
                ),
                "early_stop": stop_reason in {"SOURCE_EXHAUSTED", "CONFIDENCE_REACHED"},
                "stop_reason": stop_reason,
                "sampling_status": stop_reason,
                "interrupted_reason": getattr(self, "_checkpoint_interrupted_reason", None),
                "failure_reason": run_error or getattr(self, "_checkpoint_interrupted_reason", None),
                "incremental_refresh": bool(previous_snapshot),
                "last_update": datetime.now().isoformat(),
            }
            result["comment_ranking"] = {
                "formula": "likes_desc,replies_desc,posted_at_desc,comment_id_asc",
                "top10": adaptive_state.get("top_comments", []),
            }
            result["representative_comments"] = representative_comments
            result["ai_sentiment_ready"] = len(representative_comments) > 0

        if run_error:
            if all_comments:
                result["partial_error"] = run_error
            else:
                result["error"] = run_error

        if not adaptive and result["retrieval"]["complete"] and all_comments:
            save_snapshot(
                resume_directory,
                "tiktok",
                post_url,
                {
                    "complete": True,
                    "max_total": max_total,
                    "sort_type": st,
                    "expected_comment_count": int(expected_comment_count or 0),
                    "cursor": cursor,
                    "comments": [],
                },
            )

        try:
            result["sentiment_summary"] = self._summarize(all_comments, result)
        except Exception:
            result["sentiment_summary"] = {}
        try:
            ac = self._build_active_commenters(all_comments)
            result["active_commenters"] = ac
            result["active_commenters_count"] = len(ac)
        except Exception:
            result["active_commenters"] = []
            result["active_commenters_count"] = 0
        try:
            sl = sorted(all_comments, key=lambda x: x.get("like_count", 0), reverse=True)
            result["top_5_liked_comments"] = [{
                "rank": r, "username": c.get("username", ""), "nickname": c.get("nickname", ""),
                "text": c.get("text", "")[:300], "like_count": c.get("like_count", 0),
                "category": c.get("category", "NEUTRAL"), "sentiment": c.get("sentiment", ""),
            } for r, c in enumerate(sl[:5], 1)]
        except Exception:
            result["top_5_liked_comments"] = []

        return result
