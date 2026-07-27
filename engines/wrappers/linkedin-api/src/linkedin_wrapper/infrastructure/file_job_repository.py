from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

from linkedin_wrapper.domain.job import JobRecord, utc_now


class FileJobRepository:
    def __init__(self, root: Path) -> None:
        self._root = root
        self._lock = asyncio.Lock()

    async def recover_interrupted(self) -> None:
        paths = await asyncio.to_thread(lambda: list(self._root.glob("*/job.json")))
        for path in paths:
            job = await asyncio.to_thread(self._read_job, path)
            if job.status in {"queued", "running"}:
                await self.update(
                    job.job_id,
                    status="failed",
                    error_message="Wrapper restarted before the job completed",
                    finished_at=utc_now(),
                )

    async def create(self, job: JobRecord) -> JobRecord:
        async with self._lock:
            await asyncio.to_thread(self._write_job, job)
        return job

    async def get(self, job_id: str) -> JobRecord | None:
        path = self._job_path(job_id)
        if not await asyncio.to_thread(path.exists):
            return None
        return await asyncio.to_thread(self._read_job, path)

    async def update(self, job_id: str, **changes: Any) -> JobRecord:
        async with self._lock:
            path = self._job_path(job_id)
            if not await asyncio.to_thread(path.exists):
                raise LookupError(job_id)
            job = self._read_job(path).model_copy(update=changes)
            await asyncio.to_thread(self._write_job, job)
            return job

    async def save_result(self, job_id: str, result: Any) -> str:
        path = self._job_directory(job_id) / "result.json"
        await asyncio.to_thread(self._write_json, path, result)
        return str(path)

    async def load_result(self, job: JobRecord) -> Any | None:
        if not job.result_path:
            return None
        path = Path(job.result_path)
        if not await asyncio.to_thread(path.exists):
            return None
        return await asyncio.to_thread(self._read_json, path)

    def _job_directory(self, job_id: str) -> Path:
        return self._root / job_id

    def _job_path(self, job_id: str) -> Path:
        return self._job_directory(job_id) / "job.json"

    def _write_job(self, job: JobRecord) -> None:
        self._write_json(self._job_path(job.job_id), job.model_dump(mode="json"))

    @staticmethod
    def _read_job(path: Path) -> JobRecord:
        return JobRecord.model_validate(FileJobRepository._read_json(path))

    @staticmethod
    def _read_json(path: Path) -> Any:
        with path.open(encoding="utf-8") as file:
            return json.load(file)

    @staticmethod
    def _write_json(path: Path, value: Any) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(f"{path.suffix}.tmp")
        with temporary.open("w", encoding="utf-8") as file:
            json.dump(value, file, ensure_ascii=True, indent=2, default=str)
        temporary.replace(path)
