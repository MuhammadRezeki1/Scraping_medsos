from fastapi import APIRouter

from app.api.v1.endpoints import health, instagram_admin, instagram_public

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(instagram_admin.router)
api_router.include_router(instagram_public.router)
