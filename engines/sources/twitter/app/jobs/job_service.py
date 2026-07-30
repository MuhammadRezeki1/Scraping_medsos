from typing import Any

from fastapi import HTTPException, status
from pydantic import ValidationError

from app.jobs.job_ids import new_job_uid
from app.jobs.job_runner import TwitterJobRunner
from app.modules.twitter.actors.registry import get_actor
from app.modules.twitter.schemas.actor_inputs import ACTOR_INPUT_MODELS
from app.repositories.job_repository import JobRepository


class JobService:
    def __init__(
        self,
        job_repository: JobRepository | None = None,
        job_runner: TwitterJobRunner | None = None,
    ) -> None:
        self.job_repository = job_repository or JobRepository()
        self.job_runner = job_runner or TwitterJobRunner(self.job_repository)

    async def create_and_maybe_run(
        self,
        *,
        client: dict[str, Any],
        actor_id: str,
        mode: str,
        params: dict[str, Any],
        requested_fields: list[str],
        callback_url: str | None,
        run_now: bool,
    ) -> dict[str, Any]:
        actor = get_actor(actor_id)
        if not actor or not actor.is_active:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "ACTOR_NOT_FOUND", "message": f"Actor {actor_id} not found"},
            )
        if mode not in actor.supported_modes:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={"code": "INVALID_ACTOR_MODE", "message": f"Mode {mode} is not supported"},
            )

        validated_params = self._validate_params(actor_id, params)
        self._validate_fields(actor.allowed_fields, requested_fields)

        job = self.job_repository.create_job(
            job_uid=new_job_uid(),
            client_id=client["id"],
            actor_id=actor_id,
            mode=mode,
            params=validated_params,
            requested_fields=requested_fields,
            callback_url=callback_url,
        )

        if run_now:
            return await self.job_runner.run(job["job_uid"]) or job
        return job

    def _validate_params(self, actor_id: str, params: dict[str, Any]) -> dict[str, Any]:
        model = ACTOR_INPUT_MODELS.get(actor_id)
        if not model:
            raise HTTPException(
                status_code=status.HTTP_501_NOT_IMPLEMENTED,
                detail={"code": "ACTOR_NOT_IMPLEMENTED", "message": f"Actor {actor_id} has no input model"},
            )
        try:
            return model(**params).model_dump()
        except ValidationError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={"code": "INVALID_ACTOR_PARAMS", "details": exc.errors()},
            ) from exc

    def _validate_fields(self, allowed_fields: list[str], requested_fields: list[str]) -> None:
        invalid = [field for field in requested_fields if field not in allowed_fields]
        if invalid:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "code": "INVALID_FIELDS",
                    "message": "One or more fields are not allowed for this actor",
                    "fields": invalid,
                },
            )
