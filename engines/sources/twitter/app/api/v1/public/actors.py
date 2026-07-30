from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status

from app.core.security import get_api_key_header
from app.jobs.job_runner import TwitterJobRunner
from app.jobs.job_service import JobService
from app.modules.twitter.actors.registry import get_actor, list_actors
from app.repositories.client_repository import ClientRepository
from app.schemas.actor_engine_schema import ActorRunRequest

router = APIRouter(
    prefix="/api/v1/public/twitter/actors",
    tags=["Twitter Public Actors"],
)

client_repository = ClientRepository()
job_runner = TwitterJobRunner()
job_service = JobService(job_runner=job_runner)


@router.get("")
async def get_actors():
    return {
        "success": True,
        "data": [actor.public_dict() for actor in list_actors()],
    }


@router.get("/{actor_id}")
async def get_actor_detail(actor_id: str):
    actor = get_actor(actor_id)
    if not actor:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "ACTOR_NOT_FOUND", "message": f"Actor {actor_id} not found"},
        )
    return {"success": True, "data": actor.public_dict()}


@router.post("/run")
async def run_actor(
    payload: ActorRunRequest,
    background_tasks: BackgroundTasks,
    api_key: str = Depends(get_api_key_header),
):
    client = client_repository.authenticate(api_key, "ACTORS:RUN")
    run_now = payload.mode == "sync"
    job = await job_service.create_and_maybe_run(
        client=client,
        actor_id=payload.actor,
        mode=payload.mode,
        params=payload.params,
        requested_fields=payload.fields,
        callback_url=str(payload.callback_url) if payload.callback_url else None,
        run_now=run_now,
    )

    if payload.mode == "async":
        background_tasks.add_task(job_runner.run, job["job_uid"])

    response_data = {
        "job_id": job["job_uid"],
        "actor": job["actor_id"],
        "mode": job["mode"],
        "status": job["status"],
        "params": job["params"],
        "requested_fields": job["requested_fields"],
        "callback_url": job["callback_url"],
        "created_at": job["created_at"],
    }

    if payload.mode == "sync":
        response_data["total_items"] = job["total_items"]
        response_data["items"] = job_service.job_repository.get_results(job["job_uid"])

    return {
        "success": True,
        "message": (
            "Twitter actor job completed successfully"
            if payload.mode == "sync"
            else "Twitter actor job queued successfully"
        ),
        "data": response_data,
    }
