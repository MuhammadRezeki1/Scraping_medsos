import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.application.instagram.actors import actor_service
from app.application.instagram.credentials import issue_uid
from app.application.instagram.serializers import job_to_dict, normalize_result_item, result_to_dict
from app.application.instagram.session_cookies import cookie_session_service
from app.application.instagram.webhook_delivery import webhook_delivery_service
from app.core.config import get_settings
from app.infrastructure.database import AsyncSessionLocal
from app.infrastructure.repositories.instagram_jobs import InstagramJobRepository
from app.infrastructure.repositories.instagram_results import InstagramResultRepository
from app.infrastructure.repositories.instagram_webhooks import InstagramWebhookRepository
from app.models.instagram_api_client import InstagramApiClient
from app.models.instagram_scrape_job import InstagramScrapeJob
from app.schemas.instagram.public import ActorRunRequest
from app.scraping.instagram.engine import instagram_scraping_engine


class PublicApiService:
    _COMMENT_ACTORS = {
        "post_comments", "post_comments_only", "post_comments_with_replies",
        "reels_comments", "reels_comments_with_replies",
    }

    def __init__(self) -> None:
        self.jobs = InstagramJobRepository()
        self.results = InstagramResultRepository()
        self.webhooks = InstagramWebhookRepository()
        # Search/profile actors remain exclusive. Each comment job leases a
        # different usable cookie session and browser profile, up to two.
        # The scraping engine starts with one lane and promotes to two only
        # after a successful Instagram request.
        self._execution_condition = asyncio.Condition()
        self._exclusive_execution = False
        self._waiting_exclusive_executions = 0
        self._active_comment_executions = 0
        self._comment_concurrency = 2
        self._background_tasks: dict[str, asyncio.Task[None]] = {}

    @asynccontextmanager
    async def _execution_slot(self, actor: str):
        is_comment = actor in self._COMMENT_ACTORS
        async with self._execution_condition:
            if is_comment:
                await self._execution_condition.wait_for(
                    lambda: not self._exclusive_execution
                    and self._waiting_exclusive_executions == 0
                    and self._active_comment_executions < min(
                        self._comment_concurrency,
                        max(1, cookie_session_service.available_session_count()),
                    )
                )
                self._active_comment_executions += 1
            else:
                # Give an exclusive search/profile job priority as soon as it
                # queues: stop admitting new comments, let active comments
                # drain naturally, then run the exclusive job.
                self._waiting_exclusive_executions += 1
                try:
                    await self._execution_condition.wait_for(
                        lambda: not self._exclusive_execution
                        and self._active_comment_executions == 0
                    )
                finally:
                    self._waiting_exclusive_executions = max(
                        0, self._waiting_exclusive_executions - 1
                    )
                    self._execution_condition.notify_all()
                self._exclusive_execution = True
        try:
            yield
        finally:
            async with self._execution_condition:
                if is_comment:
                    self._active_comment_executions = max(
                        0, self._active_comment_executions - 1
                    )
                else:
                    self._exclusive_execution = False
                self._execution_condition.notify_all()

    async def list_actors(self, db: AsyncSession) -> list[dict]:
        return await actor_service.list_catalog(db)

    async def run_actor(self, db: AsyncSession, client: InstagramApiClient, payload: ActorRunRequest) -> dict:
        actor = await actor_service.resolve(db, payload.actor)
        if not actor:
            raise ValueError(f"Unknown Instagram actor: {payload.actor}")
        actor_service.validate_params(actor, payload.params)

        endpoint = None
        if payload.webhook_endpoint_id:
            endpoint = await self.webhooks.get_by_uid(db, payload.webhook_endpoint_id)
            if not endpoint or endpoint.client_id != client.id:
                raise ValueError("Webhook endpoint not found for this client")
        elif not payload.callback_url:
            endpoint = await self.webhooks.get_default_for_client(db, client.id)

        job = await self.jobs.create(
            db,
            {
                "job_uid": issue_uid("ig_job"),
                "client_id": client.id,
                "webhook_endpoint_id": endpoint.id if endpoint else None,
                "actor": actor.actor_id,
                "canonical_actor": actor.canonical_actor_id,
                "mode": payload.mode,
                "status": "queued",
                "params": payload.params,
                "requested_fields": payload.requested_fields,
                "callback_url": payload.callback_url,
                "queue_name": "instagram_public",
            },
        )

        settings = get_settings()
        if payload.mode == "sync":
            async with self._execution_slot(job.canonical_actor):
                await self._execute_inline(db, job, endpoint, payload.callback_url)
        elif settings.instagram_public_job_dispatch_mode == "inline":
            # "async" actor requests must return immediately. The previous implementation
            # executed inline and regularly exceeded the orchestrator's HTTP timeout.
            await db.commit()
            task = asyncio.create_task(
                self._execute_background(
                    job.job_uid,
                    endpoint.id if endpoint else None,
                    payload.callback_url,
                ),
                name=f"instagram-job-{job.job_uid}",
            )
            self._background_tasks[job.job_uid] = task
            task.add_done_callback(
                lambda completed, uid=job.job_uid: self._forget_background_task(uid, completed)
            )

        return job_to_dict(job)

    async def _execute_background(
        self,
        job_uid: str,
        endpoint_id: int | None,
        callback_url: str | None,
    ) -> None:
        async with AsyncSessionLocal() as db:
            job = await self.jobs.get_by_uid(db, job_uid)
            if not job or job.status != "queued":
                return
            actor = job.canonical_actor
        async with self._execution_slot(actor):
            async with AsyncSessionLocal() as db:
                try:
                    job = await self.jobs.get_by_uid(db, job_uid)
                    if not job or job.status != "queued":
                        return
                    endpoint = await self.webhooks.get(db, endpoint_id) if endpoint_id else None
                    await self._execute_inline(db, job, endpoint, callback_url)
                    await db.commit()
                except Exception:
                    await db.rollback()
                    raise

    async def _execute_inline(self, db: AsyncSession, job: InstagramScrapeJob, endpoint: Any, callback_url: str | None) -> None:
        job.status = "running"
        job.started_at = datetime.now(timezone.utc)
        job.progress_current = 0
        job.progress_percentage = 0
        await db.flush()
        # Publish the running state before the long Playwright operation so
        # polling clients do not see the job stuck at queued.
        await db.commit()

        try:
            raw = await instagram_scraping_engine.run(
                job.canonical_actor,
                job.params,
                job_uid=job.job_uid,
            )
            await db.refresh(job)
            if job.status == "cancelled":
                return
            self._raise_for_scraper_error(raw)
            if job.canonical_actor not in self._COMMENT_ACTORS:
                cookie_session_service.mark_active_verified(
                    "Job Instagram terautentikasi berhasil.",
                )
            mapped = self._map_result(job.actor, raw)
            await self.results.create(
                db,
                {
                    "result_uid": issue_uid("ig_res"),
                    "job_id": job.id,
                    "client_id": job.client_id,
                    "actor": job.actor,
                    "item_type": self._item_type(job.canonical_actor),
                    "external_id": self._external_id(mapped),
                    "url": self._url(mapped),
                    "author_username": self._author_username(mapped),
                    "raw_item": raw,
                    "mapped_item": mapped,
                },
            )
            job.status = "completed"
            job.progress_current = 1
            job.progress_percentage = 100
            job.finished_at = datetime.now(timezone.utc)
            await webhook_delivery_service.enqueue_job_completed(db, job, endpoint, callback_url)
        except Exception as exc:
            await db.refresh(job)
            if job.status == "cancelled":
                return
            job.status = "failed"
            job.error_code = (
                "SOURCE_ERROR" if str(exc).startswith("SOURCE_ERROR:") else "SCRAPER_FAILED"
            )
            job.error_message = str(exc)
            job.finished_at = datetime.now(timezone.utc)
        await db.flush()
        await db.refresh(job)

    def _map_result(self, actor: str, raw: dict[str, Any]) -> dict[str, Any]:
        if actor in {
            "post_comments",
            "post_comments_only",
            "post_comments_with_replies",
            "reels_comments",
            "reels_comments_with_replies",
        }:
            return self._map_comment_result(actor, raw)
        if actor in {"post_stats", "post_detail", "reels_stats"}:
            return self._map_media_result(actor, raw)
        if actor in {"profile_summary", "profile_posts", "hashtag_search", "keyword_search", "post_likes"}:
            return normalize_result_item(actor, raw)
        if isinstance(raw.get("data"), dict):
            return normalize_result_item(actor, raw["data"])
        if isinstance(raw.get("profile"), dict):
            return normalize_result_item(actor, raw["profile"])
        return normalize_result_item(actor, raw)

    def _map_comment_result(self, actor: str, raw: dict[str, Any]) -> dict[str, Any]:
        is_reel = self._is_reel_result(actor, raw)
        media_key = "reel" if is_reel else "post"
        media = self._media_payload(raw, media_key)
        comments = raw.get("comments") or raw.get("items") or raw.get("latestComments") or []
        summary = raw.get("summary") if isinstance(raw.get("summary"), dict) else {}
        summary = {
            "returned_comments": summary.get("returned_comments", raw.get("comments_count", len(comments))),
            "returned_replies": summary.get("returned_replies", raw.get("replies_count", 0)),
            "requested_comments": raw.get("comments_count", len(comments)),
            "has_replies": any(bool(comment.get("replies")) for comment in comments if isinstance(comment, dict)),
            "fetch_note": raw.get("comment_fetch_note", ""),
        }
        adaptive = raw.get("adaptive_retrieval")
        if isinstance(adaptive, dict):
            for comment in comments:
                if isinstance(comment, dict):
                    comment.setdefault("adaptive_retrieval", adaptive)
        return {
            "actor": actor,
            "type": "reel_comments" if is_reel else "post_comments",
            media_key: media,
            "summary": summary,
            "comments": comments,
            "adaptive_retrieval": adaptive if isinstance(adaptive, dict) else None,
            "comment_ranking": raw.get("comment_ranking"),
            "ai_sentiment_ready": bool(raw.get("ai_sentiment_ready", comments)),
            "scraped_at": raw.get("scraped_at"),
        }

    def _map_media_result(self, actor: str, raw: dict[str, Any]) -> dict[str, Any]:
        is_reel = self._is_reel_result(actor, raw)
        media_key = "reel" if is_reel else "post"
        return {
            "actor": actor,
            "type": "reel_stats" if is_reel else "post_stats",
            media_key: self._media_payload(raw, media_key),
            "scraped_at": raw.get("scraped_at"),
        }

    def _media_payload(self, raw: dict[str, Any], media_key: str) -> dict[str, Any]:
        post = raw.get("post") if isinstance(raw.get("post"), dict) else {}
        shortcode = raw.get("shortcode") or raw.get("shortCode") or post.get("shortcode")
        url = raw.get("url") or raw.get("inputUrl") or post.get("url")
        media_id = raw.get("media_id") or raw.get("id") or post.get("post_id") or post.get("reel_id")
        payload = {
            f"{media_key}_id": media_id,
            "shortcode": shortcode,
            "url": url,
            "caption": raw.get("caption") or post.get("caption", ""),
            "media_type": raw.get("media_type") or raw.get("type") or post.get("media_type", "UNKNOWN"),
            "product_type": raw.get("product_type") or raw.get("productType") or post.get("product_type", ""),
            "like_count": raw.get("likes_count") or raw.get("likesCount") or raw.get("likes") or post.get("like_count", 0),
            "comment_count": raw.get("comments_count") or raw.get("commentsCount") or post.get("comment_count", 0),
            "reply_count": raw.get("replies_count") or post.get("reply_count", 0),
            "view_count": raw.get("video_views") or raw.get("videoViewCount") or post.get("video_view_count", 0),
            "play_count": raw.get("play_count") or raw.get("videoPlayCount") or post.get("video_play_count", 0),
            "share_count": raw.get("shares_count") or post.get("share_count", 0),
            "save_count": raw.get("saves_count") or post.get("save_count", 0),
            "owner": post.get("owner") or {
                "username": raw.get("owner_username") or raw.get("ownerUsername", ""),
                "full_name": raw.get("owner_full_name") or raw.get("ownerFullName", ""),
                "user_id": raw.get("owner_id") or raw.get("ownerId", ""),
            },
        }
        return payload

    def _is_reel_result(self, actor: str, raw: dict[str, Any]) -> bool:
        url = str(raw.get("url") or raw.get("inputUrl") or "")
        if actor.startswith("reels"):
            return True
        if actor.startswith("post"):
            return False
        return "/reel/" in url or raw.get("product_type") == "clips"

    def _external_id(self, mapped: dict[str, Any]) -> str | None:
        for key in ("post", "reel"):
            media = mapped.get(key)
            if isinstance(media, dict):
                return media.get(f"{key}_id") or media.get("shortcode")
        return mapped.get("id") or mapped.get("shortcode") or mapped.get("username")

    def _url(self, mapped: dict[str, Any]) -> str | None:
        for key in ("post", "reel"):
            media = mapped.get(key)
            if isinstance(media, dict):
                return media.get("url")
        return mapped.get("url")

    def _author_username(self, mapped: dict[str, Any]) -> str | None:
        for key in ("post", "reel"):
            media = mapped.get(key)
            if isinstance(media, dict):
                owner = media.get("owner")
                if isinstance(owner, dict):
                    return owner.get("username")
        return mapped.get("username") or mapped.get("owner_username")

    def _raise_for_scraper_error(self, raw: dict[str, Any]) -> None:
        if isinstance(raw, dict) and raw.get("success") is False:
            message = raw.get("error") or raw.get("message") or "Instagram scraper returned success=false"
            prefix = "SOURCE_ERROR: " if raw.get("error_type") == "SOURCE_ERROR" else ""
            raise RuntimeError(f"{prefix}{message}" if prefix not in str(message) else str(message))

    def _is_session_error(self, message: str) -> bool:
        normalized = message.lower()
        return any(
            marker in normalized
            for marker in (
                "verifikasi keamanan",
                "challenge",
                "feedback_required",
                "session ditolak",
                "session expired",
                "redirect ke login",
                "login required",
            )
        )

    def _item_type(self, actor: str) -> str:
        if actor.startswith("profile"):
            return "profile"
        if actor.startswith("post"):
            return "post"
        if actor.startswith("reels"):
            return "reel"
        if actor.endswith("search"):
            return "search"
        return "generic"

    async def list_jobs(self, db: AsyncSession, client: InstagramApiClient, *, offset: int = 0, limit: int = 100) -> list[dict]:
        jobs = await self.jobs.list_for_client(db, client.id, offset=offset, limit=limit)
        return [job_to_dict(job) for job in jobs]

    async def get_job(self, db: AsyncSession, client: InstagramApiClient, job_uid: str) -> dict | None:
        job = await self.jobs.get_by_uid(db, job_uid)
        if not job or job.client_id != client.id:
            return None
        payload = job_to_dict(job)
        runtime_state = instagram_scraping_engine.comment_job_state(job_uid)
        if runtime_state:
            payload.update(runtime_state)
        return payload

    async def cancel_job(
        self,
        db: AsyncSession,
        client: InstagramApiClient,
        job_uid: str,
    ) -> dict | None:
        job = await self.jobs.get_by_uid(db, job_uid)
        if not job or job.client_id != client.id:
            return None
        if job.status not in {"completed", "failed", "cancelled"}:
            job.status = "cancelled"
            job.error_code = None
            job.error_message = None
            job.finished_at = datetime.now(timezone.utc)
            await db.flush()
            # Commit status terminal sebelum menghentikan subprocess. Dengan ini
            # exception/cancel yang datang dari scraper tidak dapat menimpanya.
            await db.commit()
            await instagram_scraping_engine.cancel(job_uid)
            task = self._background_tasks.get(job_uid)
            if task and not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
            await db.refresh(job)
        return job_to_dict(job)

    def _forget_background_task(
        self,
        job_uid: str,
        completed: asyncio.Task[None],
    ) -> None:
        if self._background_tasks.get(job_uid) is completed:
            self._background_tasks.pop(job_uid, None)
        if not completed.cancelled():
            completed.exception()

    async def get_job_results(self, db: AsyncSession, client: InstagramApiClient, job_uid: str) -> list[dict] | None:
        job = await self.jobs.get_by_uid(db, job_uid)
        if not job or job.client_id != client.id:
            return None
        results = await self.results.list_for_job(db, job.id)
        return [result_to_dict(result) for result in results]


public_api_service = PublicApiService()
