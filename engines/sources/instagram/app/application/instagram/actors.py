from sqlalchemy.ext.asyncio import AsyncSession

from app.application.instagram.serializers import actor_to_dict
from app.infrastructure.repositories.instagram_actors import InstagramActorRepository
from app.models.instagram_actor_catalog import InstagramActorCatalog


class ActorService:
    def __init__(self) -> None:
        self.repository = InstagramActorRepository()

    async def list_catalog(self, db: AsyncSession) -> list[dict]:
        actors = await self.repository.list_active(db)
        return [actor_to_dict(actor) for actor in actors]

    async def resolve(self, db: AsyncSession, actor_id: str) -> InstagramActorCatalog | None:
        return await self.repository.get_by_actor_id(db, actor_id)

    def validate_params(self, actor: InstagramActorCatalog, params: dict) -> None:
        missing = [name for name in actor.required_params if name not in params or params[name] in (None, "")]
        if missing:
            raise ValueError(f"Missing required params for {actor.actor_id}: {', '.join(missing)}")


actor_service = ActorService()
