import asyncio
import logging
from typing import Any

from app.core.config import settings
from app.jobs.job_ids import new_delivery_uid
from app.modules.twitter.actors.registry import get_actor
from app.modules.twitter.services.twitter_field_selector import select_fields
from app.modules.twitter.services.twitter_mapper import (
    infer_item_type,
    infer_item_uid,
    normalize_result,
)
from app.repositories.job_repository import JobRepository
from app.repositories.webhook_repository import WebhookRepository
from app.services.twitter_service import TwitterSearchResult, TwitterService


logger = logging.getLogger("uvicorn.error")


class TwitterJobRunner:
    # Satu uvicorn worker dipakai pada compose Dokploy. Registry tingkat kelas
    # membuat endpoint actor dan endpoint job mengendalikan task yang sama,
    # walaupun keduanya membangun instance runner masing-masing.
    _active_tasks: dict[str, asyncio.Task[dict[str, Any] | None]] = {}

    def __init__(
        self,
        job_repository: JobRepository | None = None,
        twitter_service: TwitterService | None = None,
        webhook_repository: WebhookRepository | None = None,
    ) -> None:
        self.job_repository = job_repository or JobRepository()
        self.twitter_service = twitter_service or TwitterService()
        self.webhook_repository = webhook_repository or WebhookRepository()

    async def run(self, job_uid: str) -> dict[str, Any] | None:
        job = self.job_repository.get_job(job_uid)
        if not job or job["status"] == "cancelled":
            return job

        actor = get_actor(job["actor_id"])
        if not actor:
            self.job_repository.update_status(
                job_uid,
                "failed",
                error_code="ACTOR_NOT_FOUND",
                error_message=f"Actor {job['actor_id']} is not registered",
            )
            return self.job_repository.get_job(job_uid)

        self.job_repository.update_status(
            job_uid,
            "running",
            progress_message="Job is running",
        )

        try:
            actor_operation = self._run_actor(job["actor_id"], job["params"])
            actor_result = (
                await asyncio.wait_for(
                    actor_operation,
                    timeout=settings.TWITTER_COMMENT_TIMEOUT_SECONDS,
                )
                if job["actor_id"] == "twitter_tweet_replies"
                else await actor_operation
            )
            diagnostics = actor_result.diagnostics if isinstance(actor_result, TwitterSearchResult) else None
            raw_items = actor_result.items if isinstance(actor_result, TwitterSearchResult) else actor_result
            current_job = self.job_repository.get_job(job_uid)
            if not current_job or current_job["status"] == "cancelled":
                return current_job
            item_type = infer_item_type(job["actor_id"])
            mapped_items = [
                select_fields(normalize_result(job["actor_id"], item), job["requested_fields"])
                for item in raw_items
            ]
            item_uids = [
                infer_item_uid(job["actor_id"], normalize_result(job["actor_id"], item))
                for item in raw_items
            ]

            total = len(mapped_items)
            self.job_repository.replace_results(
                job_uid=job_uid,
                item_type=item_type,
                raw_items=raw_items,
                mapped_items=mapped_items,
                item_uids=item_uids,
            )
            self.job_repository.update_progress(
                job_uid,
                current=total,
                total=total,
                message=f"Scraped {total} item(s)",
            )
            transient_stop_reasons = {
                "SEARCH_TIMEOUT",
                "PROVIDER_COOLDOWN",
                "TIME_BUDGET_EXCEEDED",
                "RATE_LIMITED",
                "SESSION_REQUIRED",
            }
            stop_reason = str((diagnostics or {}).get("stopReason") or "")
            if stop_reason == "PROVIDER_INCOMPATIBLE" and not raw_items:
                raise RuntimeError(
                    "Twitter provider parser is incompatible with the current X web build"
                )
            transient_reason = stop_reason if stop_reason in transient_stop_reasons else None
            cooldown_until = str((diagnostics or {}).get("cooldownUntil") or "").strip()
            transient_detail = (
                f"; cooldown until {cooldown_until}"
                if transient_reason == "PROVIDER_COOLDOWN" and cooldown_until
                else ""
            )
            self.job_repository.update_status(
                job_uid,
                "completed",
                progress_message="Job completed",
                # The existing diagnostic column also carries successful terminal
                # discovery reasons so Core does not infer exhaustion from a
                # post-normalization count that is one item below the raw target.
                error_code=stop_reason or None,
                error_message=(
                    f"Twitter discovery {transient_reason}; "
                    f"{'partial results preserved' if raw_items else 'zero results are transient'}"
                    f"{transient_detail}"
                    if transient_reason
                    else None
                ),
                total_items=total,
            )
            updated_job = self.job_repository.get_job(job_uid)
            if updated_job and updated_job.get("callback_url"):
                self._create_webhook_delivery(updated_job, "twitter.job.completed")
            return updated_job
        except asyncio.CancelledError:
            current_job = self.job_repository.get_job(job_uid)
            if current_job and current_job["status"] != "cancelled":
                self.job_repository.update_status(
                    job_uid,
                    "cancelled",
                    progress_message="Job cancelled",
                )
            return self.job_repository.get_job(job_uid)
        except TimeoutError:
            current_job = self.job_repository.get_job(job_uid)
            if current_job and current_job["status"] == "cancelled":
                return current_job
            logger.warning(
                "twitter_comment_job_timeout job_uid=%s tweet_id=%s timeout_seconds=%s",
                job_uid,
                job["params"].get("tweet_id"),
                settings.TWITTER_COMMENT_TIMEOUT_SECONDS,
            )
            self.job_repository.update_status(
                job_uid,
                "failed",
                progress_message="Twitter comment job timed out",
                error_code="TIME_BUDGET_EXCEEDED",
                error_message=(
                    "TIME_BUDGET_EXCEEDED: Twitter comment retrieval timed out after "
                    f"{settings.TWITTER_COMMENT_TIMEOUT_SECONDS:g} seconds; safe retry required"
                ),
            )
            failed_job = self.job_repository.get_job(job_uid)
            if failed_job and failed_job.get("callback_url"):
                self._create_webhook_delivery(failed_job, "twitter.job.failed")
            return failed_job
        except Exception as exc:  # noqa: BLE001 - persist scraper failures as job state
            current_job = self.job_repository.get_job(job_uid)
            if current_job and current_job["status"] == "cancelled":
                return current_job
            self.job_repository.update_status(
                job_uid,
                "failed",
                progress_message="Job failed",
                error_code=(
                    "PROVIDER_COOLDOWN"
                    if "PROVIDER_COOLDOWN" in str(exc).upper()
                    else "SCRAPER_FAILED"
                ),
                error_message=str(exc),
            )
            failed_job = self.job_repository.get_job(job_uid)
            if failed_job and failed_job.get("callback_url"):
                self._create_webhook_delivery(failed_job, "twitter.job.failed")
            return failed_job

    def enqueue(self, job_uid: str) -> asyncio.Task[dict[str, Any] | None]:
        existing = self._active_tasks.get(job_uid)
        if existing and not existing.done():
            return existing
        task = asyncio.create_task(self.run(job_uid), name=f"twitter-job-{job_uid}")
        self._active_tasks[job_uid] = task
        task.add_done_callback(lambda completed: self._forget_task(job_uid, completed))
        return task

    async def cancel(self, job_uid: str) -> bool:
        task = self._active_tasks.get(job_uid)
        if not task or task.done():
            return False
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        return True

    @classmethod
    async def shutdown_all(cls) -> None:
        tasks = [task for task in cls._active_tasks.values() if not task.done()]
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        cls._active_tasks.clear()

    @classmethod
    def _forget_task(
        cls,
        job_uid: str,
        completed: asyncio.Task[dict[str, Any] | None],
    ) -> None:
        if cls._active_tasks.get(job_uid) is completed:
            cls._active_tasks.pop(job_uid, None)

    async def _run_actor(
        self,
        actor_id: str,
        params: dict[str, Any],
    ) -> list[dict[str, Any]] | TwitterSearchResult:
        if actor_id == "twitter_search_tweets":
            search = (
                self.twitter_service.search_tweets_with_diagnostics
                if hasattr(type(self.twitter_service), "search_tweets_with_diagnostics")
                else self.twitter_service.search_tweets
            )
            return await search(
                keyword=params["keyword"],
                lang=params.get("lang", "id"),
                limit=params.get("limit", 20),
                product=params.get("product", "Latest"),
                since=params.get("since"),
                until=params.get("until"),
                search_scope=params.get("search_scope", "strict"),
                session_concurrency=params.get("session_concurrency", 1),
                use_all_sessions=params.get("use_all_sessions", False),
                query_variants=params.get("query_variants", []),
                unique_candidate_target=params.get("unique_candidate_target", 300),
                new_candidate_target=params.get("new_candidate_target", 300),
                exclude_post_ids=params.get("exclude_post_ids", []),
                continuation=params.get("continuation", {}),
            )
        if actor_id == "twitter_profile":
            profile = await self.twitter_service.get_profile(params["username"])
            return [profile] if profile else []
        if actor_id == "twitter_tweet_detail":
            tweet = await self.twitter_service.get_tweet_detail(params["tweet_id"])
            return [tweet] if tweet else []
        if actor_id == "twitter_tweet_replies":
            return await self.twitter_service.get_tweet_replies(
                tweet_id=params["tweet_id"],
                limit=params.get("limit", 20),
                adaptive=params.get("adaptive", True),
                batch_size=params.get("batch_size", 20),
                confidence_threshold=params.get("confidence_threshold", 0.92),
            )
        if actor_id == "twitter_user_tweets":
            return await self.twitter_service.get_user_tweets(
                username=params["username"],
                limit=params.get("limit", 20),
            )
        if actor_id == "twitter_user_media":
            return await self.twitter_service.get_user_media(
                username=params["username"],
                limit=params.get("limit", 20),
            )
        if actor_id == "twitter_followers":
            return await self.twitter_service.get_followers(
                username=params["username"],
                limit=params.get("limit", 20),
            )
        if actor_id == "twitter_following":
            return await self.twitter_service.get_following(
                username=params["username"],
                limit=params.get("limit", 20),
            )
        if actor_id == "twitter_retweeters":
            return await self.twitter_service.get_retweeters(
                tweet_id=params["tweet_id"],
                limit=params.get("limit", 20),
            )
        if actor_id == "twitter_trends":
            return await self.twitter_service.get_trends(
                category=params.get("category", "news"),
                limit=params.get("limit", 20),
            )
        raise ValueError(f"Actor {actor_id} is not implemented")

    def _create_webhook_delivery(self, job: dict[str, Any], event: str) -> None:
        payload = {
            "event": event,
            "job_id": job["job_uid"],
            "actor": job["actor_id"],
            "status": job["status"],
            "total_items": job["total_items"],
            "created_at": job["created_at"],
            "finished_at": job["finished_at"],
        }
        self.webhook_repository.create_delivery(
            delivery_uid=new_delivery_uid(),
            client_id=job.get("client_id"),
            job_id=job["id"],
            event=event,
            callback_url=job["callback_url"],
            payload=payload,
        )
