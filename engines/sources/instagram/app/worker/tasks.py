from app.worker.celery_app import celery_app


@celery_app.task(name="app.worker.tasks.run_instagram_actor")
def run_instagram_actor(job_uid: str) -> dict:
    return {"job_uid": job_uid, "status": "queued_worker_placeholder"}


@celery_app.task(name="app.worker.tasks.deliver_instagram_webhook")
def deliver_instagram_webhook(delivery_uid: str) -> dict:
    return {"delivery_uid": delivery_uid, "status": "queued_worker_placeholder"}
