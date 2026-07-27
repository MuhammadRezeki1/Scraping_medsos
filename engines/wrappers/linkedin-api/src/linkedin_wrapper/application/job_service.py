from __future__ import annotations

import asyncio
from typing import Any
from uuid import uuid4

from linkedin_wrapper.application.ports import JobRepository, LinkedInEngine
from linkedin_wrapper.domain.job import CrawlCommand, JobRecord, utc_now


class JobNotFoundError(LookupError):
    pass


class JobService:
    def __init__(
        self,
        engine: LinkedInEngine,
        repository: JobRepository,
        max_concurrent_jobs: int = 1,
    ) -> None:
        self._engine = engine
        self._repository = repository
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._semaphore = asyncio.Semaphore(max(1, max_concurrent_jobs))

    async def startup(self) -> None:
        await self._repository.recover_interrupted()

    async def start(self, command: CrawlCommand) -> JobRecord:
        job = await self._repository.create(
            JobRecord(
                job_id=uuid4().hex,
                actor=command.actor,
                params=command.params,
            )
        )
        task = asyncio.create_task(self._run(job), name=f"linkedin-job-{job.job_id}")
        self._tasks[job.job_id] = task
        task.add_done_callback(lambda _: self._tasks.pop(job.job_id, None))
        return job

    async def get(self, job_id: str) -> tuple[JobRecord, Any | None]:
        job = await self._repository.get(job_id)
        if job is None:
            raise JobNotFoundError(job_id)
        result = await self._repository.load_result(job) if job.status == "completed" else None
        return job, result

    async def cancel(self, job_id: str) -> JobRecord:
        job = await self._repository.get(job_id)
        if job is None:
            raise JobNotFoundError(job_id)
        if job.status in {"completed", "failed", "cancelled"}:
            return job

        task = self._tasks.get(job_id)
        if task is not None:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass

        return await self._repository.update(
            job_id,
            status="cancelled",
            finished_at=utc_now(),
        )

    async def shutdown(self) -> None:
        tasks = list(self._tasks.values())
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    async def _run(self, job: JobRecord) -> None:
        try:
            async with self._semaphore:
                await self._repository.update(job.job_id, status="running", started_at=utc_now())
                result = await self._engine.execute(job.actor, job.params)
                result_path = await self._repository.save_result(job.job_id, result)
                records = len(result) if isinstance(result, list) else 1
                await self._repository.update(
                    job.job_id,
                    status="completed",
                    records=records,
                    result_path=result_path,
                    finished_at=utc_now(),
                )
        except asyncio.CancelledError:
            await self._repository.update(
                job.job_id,
                status="cancelled",
                finished_at=utc_now(),
            )
            raise
        except Exception as error:
            await self._repository.update(
                job.job_id,
                status="failed",
                error_message=str(error),
                finished_at=utc_now(),
            )
