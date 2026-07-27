# Existing Engine Backend Audit

Audit date: 2026-07-26

## Decision Summary

| Engine    | Language              | Framework                                     | Existing Backend | Wrapper Required | Recommendation                            |
| --------- | --------------------- | --------------------------------------------- | ---------------- | ---------------- | ----------------------------------------- |
| Instagram | Python                | FastAPI and Celery                            | Yes              | No               | Option A: reuse the public actor/job API  |
| Facebook  | Python and Node.js    | Flask behind Uvicorn; Express/BullMQ producer | Yes              | No               | Option A: reuse the public actor/job API  |
| TikTok    | Python                | FastAPI and Playwright                        | Yes              | Yes              | Reuse backend; thin canonical API adapter |
| LinkedIn  | Python                | Async Playwright library                      | No               | Yes              | Option B: thin FastAPI wrapper            |
| YouTube   | JavaScript/TypeScript | YouTube.js library and custom Node CLI        | No               | Yes              | Option C: thin Fastify process wrapper    |
| News      | Python                | FastAPI and persistent threaded job manager   | Yes              | Yes              | Reuse backend; thin canonical API adapter |

No scraper implementation was copied or rewritten.

## News

The source is imported from `fikri1337/news-scraper` commit
`907d53deede3ddd128641649b4613efca1867a59`. Only its existing `backend/`
directory is stored at `engines/sources/news`; the upstream frontend is
intentionally excluded.

Question 1: **YES**. The repository already contains a FastAPI backend with
persistent jobs, status, result, and cancellation. Question 2: **YES**,
`backend/main.py`. Question 3: **NO** for direct use of the SIOS canonical
contract because its route and payload names differ.

Decision: keep the existing backend and add
`engines/wrappers/news-api`, a thin FastAPI protocol adapter. The wrapper calls
the upstream `job_manager` and exposes `/crawl`, `/status/{jobId}`,
`/cancel/{jobId}`, and `/health`. It does not contain scraper logic. Reports
expose only the upstream keyword capability as actor `keyword_search`.

## TikTok

The source repository is pinned at `engines/sources/tiktok`. Its existing
FastAPI backend is kept intact and its frontend is excluded from the SIOS
runtime checkout. SIOS adds only `engines/wrappers/tiktok-api`, which translates
the existing search, profile, video, job, cookie, and deep-search endpoints to
`/crawl`, `/status/{jobId}`, `/cancel/{jobId}`, `/health`, and `/session`.

The actor catalog contains 11 capabilities derived from inspected backend
routes: discover, keyword, hashtag, deep keyword, deep hashtag, profile,
video detail, video comments, replies/likers, checkpoint, and batch video.

## Facebook

### Repository State

The target repository was found locally at
`C:\Users\Muhammad Rezeki\fb_scraper`. Its `origin` matches the requested URL and
the audited/pinned commit is
`5984e5932e2870b1d9f08e216f09faa682a4f83b` on `master`.

SIOS does not copy or modify scraper internals. The source submodule at
`engines/sources/facebook` pins the upstream revision that contains the public
actor/job API and queued-job cancel support.

### Structure

| Concern                      | Path                                                             |
| ---------------------------- | ---------------------------------------------------------------- |
| Main entry point             | `backend/main.py`                                                |
| Flask application            | `backend/facebook_api_server.py`                                 |
| ASGI adapter                 | `backend/main.py` (`WsgiToAsgi`)                                 |
| Public/admin/internal routes | `backend/facebook_api_server.py`                                 |
| Deep-search blueprint        | `backend/fb_deep_endpoints.py`                                   |
| OpenAPI and Swagger          | `backend/openapi_docs.py`                                        |
| CLI                          | `backend/facebook_cli.py`                                        |
| Scraper modules              | `backend/fb_scraper_v21.py`, `backend/fb_profile_scraper_v21.py` |
| Queue producer API           | `queue-worker/src/producer-api.js`                               |
| Queue consumers              | `queue-worker/src/*-worker.js`                                   |
| Python dependencies          | `backend/requirements.txt`                                       |
| Node dependencies            | `queue-worker/package.json`                                      |
| Backend container            | `backend/Dockerfile`                                             |
| Full deployment              | `docker-compose.yml`                                             |

### HTTP API

Question 1: **YES**. Question 2: **YES**, Flask, Uvicorn/ASGI, and a supporting
Express queue producer. Question 3: **YES**, SIOS can directly consume the
Bearer-authenticated public actor/job API. No wrapper is justified.

Documentation routes:

```text
GET    /openapi.json
GET    /api/v1/openapi.json
GET    /docs
GET    /docs/
```

System, auth, and legacy scraping routes:

```text
GET    /api/v1/health
GET    /api/v1/dashboard
POST   /api/v1/auth/login
GET    /api/v1/auth/status
GET    /api/v1/auth/session-info
POST   /api/v1/auth/import-cookies
POST   /api/v1/auth/logout
POST   /api/v1/scrape/post
POST   /api/v1/scrape/posts/batch
POST   /api/v1/scrape/profile
POST   /api/v1/scrape/profiles/batch
GET    /api/v1/scrape/job/{job_id}
GET    /api/v1/scrape/last-result
```

Tracking and monitoring routes:

```text
GET    /api/v1/profiles
GET    /api/v1/profiles/{username}
GET    /api/v1/profiles/{username}/history
GET    /api/v1/profiles/{username}/growth
POST   /api/v1/profiles/{username}/track
POST   /api/v1/monitor/keyword
POST   /api/v1/monitor/hashtag
POST   /api/v1/monitor/trending
POST   /api/v1/monitor/deep/keyword
POST   /api/v1/monitor/deep/hashtag
POST   /api/v1/monitor/deep/trending
GET    /api/v1/monitor/deep/jobs
GET    /api/v1/monitor/deep/jobs/{job_id}
GET    /api/v1/monitor/deep/jobs/{job_id}/posts
GET    /api/v1/monitor/deep/jobs/{job_id}/posts/partial
POST   /api/v1/monitor/deep/jobs/{job_id}/cancel
DELETE /api/v1/monitor/deep/jobs/{job_id}
```

Public engine routes consumed by SIOS:

```text
GET    /api/v1/public/facebook/actors
POST   /api/v1/public/facebook/actors/run
GET    /api/v1/public/facebook/jobs
GET    /api/v1/public/facebook/jobs/{job_uid}
GET    /api/v1/public/facebook/jobs/{job_uid}/result
POST   /api/v1/public/facebook/jobs/{job_uid}/cancel
```

Admin routes:

```text
GET    /api/v1/admin/facebook/actors
POST   /api/v1/admin/facebook/clients
GET    /api/v1/admin/facebook/clients
GET    /api/v1/admin/facebook/clients/{client_uid}
PUT    /api/v1/admin/facebook/clients/{client_uid}
DELETE /api/v1/admin/facebook/clients/{client_uid}
POST   /api/v1/admin/facebook/clients/{client_uid}/credentials
GET    /api/v1/admin/facebook/clients/{client_uid}/credentials
DELETE /api/v1/admin/facebook/credentials/{key_uid}
POST   /api/v1/admin/facebook/clients/{client_uid}/disable
POST   /api/v1/admin/facebook/clients/{client_uid}/enable
GET    /api/v1/admin/facebook/clients/{client_uid}/webhook-endpoints
POST   /api/v1/admin/facebook/clients/{client_uid}/webhook-endpoints
POST   /api/v1/admin/facebook/webhook-endpoints/{endpoint_uid}/verify
DELETE /api/v1/admin/facebook/webhook-endpoints/{endpoint_uid}
GET    /api/v1/admin/facebook/jobs
GET    /api/v1/admin/facebook/runtime
GET    /api/v1/admin/facebook/queue/status
GET    /api/v1/admin/facebook/webhook-deliveries
POST   /api/v1/admin/facebook/webhook-deliveries/{delivery_uid}/retry
```

Internal worker routes:

```text
GET    /api/v1/internal/facebook/jobs/{job_uid}
POST   /api/v1/internal/facebook/jobs/{job_uid}/fail
POST   /api/v1/internal/facebook/jobs/{job_uid}/execute
POST   /api/v1/internal/facebook/webhook-deliveries/{delivery_uid}/deliver
POST   /api/v1/internal/facebook/maintenance/tick
```

The separate Express queue producer exposes:

```text
GET  /health
GET  /queues/status
POST /queues/{queue}/jobs
```

### Production Readiness

The backend implementation is sufficiently complete to reuse, but production
deployment is conditional on hardening. Replace all default admin/internal/API
pepper values, terminate TLS at the ingress, commit the current dirty checkout,
pin Node queue dependencies with a lockfile, and avoid `npm install` during
container startup. These gaps do not justify another backend.

The public cancel route is ownership-scoped and cancels only jobs whose current
status is `queued`. It returns HTTP `409` after execution has started because the
backend does not retain a per-job subprocess handle for safe termination. SIOS
therefore reuses this endpoint and does not add a Facebook wrapper.

## Instagram Cancellation

Instagram already has a FastAPI backend, so no wrapper was introduced. Its
public API now exposes:

```text
POST /api/v1/public/instagram/jobs/{job_uid}/cancel
```

The update is ownership-scoped and uses one conditional database statement to
transition `queued` to `cancelled`, preventing a concurrent worker from winning
the same state transition. A stored queued Celery task is revoked without
terminating a worker process. Running and terminal jobs return HTTP `409`.

## LinkedIn

### Structure

| Concern                    | Path                               |
| -------------------------- | ---------------------------------- |
| Public library exports     | `linkedin_scraper/__init__.py`     |
| Browser/session runtime    | `linkedin_scraper/core/browser.py` |
| Scraper modules            | `linkedin_scraper/scrapers/*.py`   |
| Example entry points       | `samples/*.py`                     |
| Package configuration      | `pyproject.toml`, `setup.py`       |
| Dependencies               | `requirements.txt`                 |
| Existing Docker/API server | None                               |

Question 1: **NO**. It has no HTTP routes. Question 2: **NO** HTTP framework;
Playwright and Pydantic form an async Python library. Question 3: **NO** for
direct network consumption, although the library itself is reusable.

Decision: **Option B**. `engines/wrappers/linkedin-api` is a thin FastAPI wrapper. Its
adapter imports `BrowserManager`, `PersonScraper`, `CompanyScraper`, job,
company-post, and search scraper classes directly. It adds only job lifecycle,
persistence, authentication, and the four standard routes.

## YouTube

### Structure

| Concern                    | Path                                   |
| -------------------------- | -------------------------------------- |
| CLI entry point            | `scrape-youtube.mjs`                   |
| Library entry/export       | `src/platform/node.ts`, `package.json` |
| Core library               | `src/core`, `src/parser`, `src/utils`  |
| CLI modes                  | `video`, `channel`, `search`           |
| Package configuration      | `package.json`, `tsconfig.json`        |
| Existing Docker/API server | None                                   |

Question 1: **NO**. It has no HTTP routes. Question 2: **NO** HTTP framework;
it is a TypeScript library plus a custom Node CLI. Question 3: **NO** for direct
network consumption.

Decision: **Option C**. `engines/wrappers/youtube-api` is a thin Fastify wrapper. It
spawns the existing CLI unchanged, gives each job an isolated working
directory, persists its JSON output, and maps cancellation to the child process.
Calling the CLI is less invasive than exporting its internal functions or
introducing Python solely to launch Node.

## Wrapper Contract

Both wrappers expose only:

```text
POST /crawl
GET  /status/{jobId}
GET  /health
POST /cancel/{jobId}
```

Completed status responses include the original JSON result so the SIOS
normalizer can consume it without adding a fifth endpoint.
