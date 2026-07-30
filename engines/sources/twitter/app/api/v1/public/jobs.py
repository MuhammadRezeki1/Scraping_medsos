from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status

from app.core.security import get_api_key_header
from app.jobs.job_runner import TwitterJobRunner
from app.repositories.client_repository import ClientRepository
from app.repositories.job_repository import JobRepository

router = APIRouter(
    prefix="/api/v1/public/twitter/jobs",
    tags=["Twitter Public Jobs"],
)

client_repository = ClientRepository()
job_repository = JobRepository()
job_runner = TwitterJobRunner(job_repository)


@router.get("")
async def list_jobs(
    limit: int = Query(default=50, ge=1, le=100),
    api_key: str = Depends(get_api_key_header),
):
    client = client_repository.authenticate(api_key, "JOBS:READ")
    jobs = job_repository.list_jobs(client["id"], limit=limit)
    return {"success": True, "data": [_public_job(job) for job in jobs]}


@router.get("/{job_id}")
async def get_job(job_id: str, api_key: str = Depends(get_api_key_header)):
    client = client_repository.authenticate(api_key, "JOBS:READ")
    job = _get_owned_job(job_id, client["id"])
    return {"success": True, "data": _public_job(job)}


@router.get("/{job_id}/result")
async def get_job_result(job_id: str, api_key: str = Depends(get_api_key_header)):
    client = client_repository.authenticate(api_key, "JOBS:READ")
    job = _get_owned_job(job_id, client["id"])
    return {
        "success": True,
        "data": {
            "job_id": job["job_uid"],
            "actor": job["actor_id"],
            "status": job["status"],
            "total_items": job["total_items"],
            "items": job_repository.get_results(job_id),
        },
    }


@router.post("/{job_id}/retry")
async def retry_job(
    job_id: str,
    background_tasks: BackgroundTasks,
    api_key: str = Depends(get_api_key_header),
):
    client = client_repository.authenticate(api_key, "ACTORS:RUN")
    job = _get_owned_job(job_id, client["id"])
    if job["status"] not in {"failed", "cancelled", "expired"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "JOB_ALREADY_RUNNING", "message": "Only failed/cancelled/expired jobs can be retried"},
        )

    job_repository.increment_retry(job_id)
    background_tasks.add_task(job_runner.run, job_id)
    return {
        "success": True,
        "message": "Twitter actor job queued for retry",
        "data": _public_job(job_repository.get_job(job_id)),
    }


@router.post("/{job_id}/cancel")
async def cancel_job(job_id: str, api_key: str = Depends(get_api_key_header)):
    client = client_repository.authenticate(api_key, "ACTORS:RUN")
    job = _get_owned_job(job_id, client["id"])
    if job["status"] in {"completed", "failed", "cancelled", "expired"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "JOB_CANCELLED", "message": f"Job already {job['status']}"},
        )
    job_repository.update_status(job_id, "cancelled", progress_message="Job cancelled")
    return {
        "success": True,
        "message": "Twitter actor job cancelled",
        "data": _public_job(job_repository.get_job(job_id)),
    }


def _get_owned_job(job_id: str, client_id: str) -> dict:
    job = job_repository.get_job(job_id)
    if not job or job["client_id"] != client_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "JOB_NOT_FOUND", "message": f"Job {job_id} not found"},
        )
    return job


def _public_job(job: dict | None) -> dict | None:
    if not job:
        return None
    return {
        "job_id": job["job_uid"],
        "actor": job["actor_id"],
        "mode": job["mode"],
        "status": job["status"],
        "params": job["params"],
        "requested_fields": job["requested_fields"],
        "callback_url": job["callback_url"],
        "progress": job["progress"],
        "total_items": job["total_items"],
        "created_at": job["created_at"],
        "started_at": job["started_at"],
        "finished_at": job["finished_at"],
        "error_code": job["error_code"],
        "error_message": job["error_message"],
    }
