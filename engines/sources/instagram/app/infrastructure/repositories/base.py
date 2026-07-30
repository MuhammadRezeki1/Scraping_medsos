from typing import Any, Generic, TypeVar

from sqlalchemy import Select, select
from sqlalchemy.ext.asyncio import AsyncSession

ModelT = TypeVar("ModelT")


class BaseRepository(Generic[ModelT]):
    model: type[ModelT]

    def __init__(self, model: type[ModelT]):
        self.model = model

    async def get(self, db: AsyncSession, id_: int) -> ModelT | None:
        return await db.get(self.model, id_)

    async def list(self, db: AsyncSession, *, offset: int = 0, limit: int = 100) -> list[ModelT]:
        result = await db.execute(select(self.model).offset(offset).limit(limit))
        return list(result.scalars().all())

    async def create(self, db: AsyncSession, values: dict[str, Any]) -> ModelT:
        obj = self.model(**values)
        db.add(obj)
        await db.flush()
        await db.refresh(obj)
        return obj

    async def first(self, db: AsyncSession, query: Select[tuple[ModelT]]) -> ModelT | None:
        result = await db.execute(query)
        return result.scalars().first()
