from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.instagram.public_api import public_api_service
from app.core.responses import ok
from app.core.security import get_current_client
from app.infrastructure.database import get_db
from app.models.instagram_api_client import InstagramApiClient
from app.schemas.instagram.public import ActorRunRequest

router = APIRouter(prefix="/public/instagram", tags=["instagram-public"])


@router.get("/actors")
async def list_actors(db: AsyncSession = Depends(get_db)) -> dict:
    actors = await public_api_service.list_actors(db)
    return ok("Instagram actor catalog loaded", actors, {"total": len(actors)})


@router.post("/actors/run", status_code=status.HTTP_202_ACCEPTED)
async def run_actor(
    payload: ActorRunRequest,
    db: AsyncSession = Depends(get_db),
    client: InstagramApiClient = Depends(get_current_client),
) -> dict:
    try:
        job = await public_api_service.run_actor(db, client, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return ok("Instagram actor job accepted", job)


@router.get("/jobs")
async def list_jobs(
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    client: InstagramApiClient = Depends(get_current_client),
) -> dict:
    jobs = await public_api_service.list_jobs(db, client, offset=offset, limit=limit)
    return ok("Instagram jobs loaded", jobs, {"offset": offset, "limit": limit, "total": len(jobs)})


@router.get("/jobs/{job_id}")
async def get_job(
    job_id: str,
    db: AsyncSession = Depends(get_db),
    client: InstagramApiClient = Depends(get_current_client),
) -> dict:
    job = await public_api_service.get_job(db, client, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Instagram job not found")
    return ok("Instagram job loaded", job)


@router.post("/jobs/{job_id}/cancel")
async def cancel_job(
    job_id: str,
    db: AsyncSession = Depends(get_db),
    client: InstagramApiClient = Depends(get_current_client),
) -> dict:
    job = await public_api_service.cancel_job(db, client, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Instagram job not found")
    return ok("Instagram job cancelled", job)


@router.get("/jobs/{job_id}/result")
async def get_job_result(
    job_id: str,
    db: AsyncSession = Depends(get_db),
    client: InstagramApiClient = Depends(get_current_client),
) -> dict:
    results = await public_api_service.get_job_results(db, client, job_id)
    if results is None:
        raise HTTPException(status_code=404, detail="Instagram job not found")
    return ok("Instagram job result loaded", {"job_uid": job_id, "items": results}, {"total": len(results)})
