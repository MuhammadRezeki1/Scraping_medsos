from celery import Celery

from app.core.config import get_settings

settings = get_settings()

celery_app = Celery(
    "instagram_engine",
    broker=settings.redis_url,
    backend=settings.redis_url,
)

celery_app.conf.task_routes = {
    "app.worker.tasks.run_instagram_actor": {"queue": "instagram_public"},
    "app.worker.tasks.deliver_instagram_webhook": {"queue": "instagram_webhooks"},
}
