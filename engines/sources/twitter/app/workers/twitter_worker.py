import asyncio

from app.jobs.job_runner import TwitterJobRunner
from app.workers.celery_app import celery_app


@celery_app.task(name="app.workers.twitter_worker.run_twitter_job")
def run_twitter_job(job_uid: str) -> dict | None:
    runner = TwitterJobRunner()
    return asyncio.run(runner.run(job_uid))
