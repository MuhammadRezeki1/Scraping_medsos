from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import pytest

from linkedin_wrapper.application.job_service import JobService
from linkedin_wrapper.domain.job import CrawlCommand
from linkedin_wrapper.infrastructure.file_job_repository import FileJobRepository


class FakeEngine:
    async def execute(self, actor: str, params: dict[str, Any]) -> list[dict[str, Any]]:
        return [{"actor": actor, "params": params}]


@pytest.mark.asyncio
async def test_job_completes_and_persists_result(tmp_path: Path) -> None:
    service = JobService(FakeEngine(), FileJobRepository(tmp_path))
    created = await service.start(CrawlCommand(actor="person", params={"url": "test"}))

    for _ in range(50):
        job, result = await service.get(created.job_id)
        if job.status == "completed":
            break
        await asyncio.sleep(0.01)

    assert job.status == "completed"
    assert job.records == 1
    assert result == [{"actor": "person", "params": {"url": "test"}}]
