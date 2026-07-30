# Facebook Engine

Facebook collection engine with a Flask application served through Uvicorn,
PostgreSQL job persistence, Redis/BullMQ workers, and Playwright scrapers.

## Backend

The repository already exposes a directly consumable HTTP API. SIOS should use
this backend and must not add another API wrapper.

Entry point:

```text
backend/main.py
```

Public engine contract:

```text
GET  /api/v1/health
GET  /api/v1/public/facebook/actors
POST /api/v1/public/facebook/actors/run
GET  /api/v1/public/facebook/jobs
GET  /api/v1/public/facebook/jobs/{job_uid}
GET  /api/v1/public/facebook/jobs/{job_uid}/result
POST /api/v1/public/facebook/jobs/{job_uid}/cancel
```

Public job routes use a Bearer API key. Cancellation is ownership-scoped and
atomically changes only `queued` jobs to `cancelled`. Once a worker has claimed
a job as `running`, cancellation returns HTTP `409`.

## Run With Docker

Create `.env` from `.env.example.docker`, replace every development secret,
then run:

```bash
docker compose up --build
```

The default engine URL is `http://127.0.0.1:8300`; Swagger UI is available at
`http://127.0.0.1:8300/docs`.

## Tests

From `backend` with the project virtual environment active:

```bash
python -m unittest -v test_fb_deep_helpers test_public_engine_db test_public_cancel_api
```
