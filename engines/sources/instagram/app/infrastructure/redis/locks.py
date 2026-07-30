from contextlib import asynccontextmanager

import redis.asyncio as redis

from app.core.config import get_settings


@asynccontextmanager
async def redis_lock(name: str, timeout: int = 60):
    client = redis.from_url(get_settings().redis_url)
    lock = client.lock(name, timeout=timeout)
    acquired = await lock.acquire(blocking=False)
    try:
        yield acquired
    finally:
        if acquired:
            await lock.release()
        await client.aclose()
