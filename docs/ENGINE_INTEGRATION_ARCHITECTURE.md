# Engine Integration Architecture

## Scope

SIOS orchestrates collection engines; it does not implement scraping. Available
engine source is pinned as independent Git submodules under `engines/sources`.
SIOS-owned integration code lives in `services/engine-orchestrator`,
`packages/engine-contracts`, and the minimal wrappers under
`engines/wrappers/*-api`.

## Current Engine Audit

| Platform  | Runtime in repository                        | Integration API                                         | Cancel                                     | SIOS state  |
| --------- | -------------------------------------------- | ------------------------------------------------------- | ------------------------------------------ | ----------- |
| Twitter/X | Python, FastAPI, Celery, Redis, PostgreSQL   | Existing `/api/v1/public/twitter` API                   | Available                                  | `api-ready` |
| Instagram | Python, FastAPI, Celery, Redis, PostgreSQL   | Existing `/api/v1/public/instagram` API                 | Queued jobs only                           | `api-ready` |
| TikTok    | Python FastAPI and Playwright                | Thin canonical wrapper at `engines/wrappers/tiktok-api` | Deep jobs; adapter abort for ordinary jobs | `api-ready` |
| Facebook  | Python Flask/Uvicorn and Node BullMQ workers | Existing `/api/v1/public/facebook` API                  | Queued jobs only                           | `api-ready` |
| LinkedIn  | Python async Playwright library              | FastAPI wrapper at `engines/wrappers/linkedin-api`      | Available                                  | `api-ready` |
| YouTube   | TypeScript library and Node CLI              | Fastify wrapper at `engines/wrappers/youtube-api`       | Available                                  | `api-ready` |

The status above is based on inspected source. Facebook is pinned under
`engines/sources/facebook` to the upstream revision that includes the audited
public actor/cancel API.

## Ownership Boundaries

```text
apps/web
  -> user-facing dashboard

services/engine-orchestrator
  -> stable SIOS HTTP boundary
  -> authentication translation
  -> endpoint and response translation
  -> capability checks

packages/engine-contracts
  -> platform and job contracts
  -> normalized social-content model

engines/sources/*
  -> independent scraping implementations
  -> independently versioned and deployable

engines/wrappers/*-api
  -> thin HTTP wrappers only where the source has no backend
```

The orchestrator uses clean architecture layers:

```text
presentation/http
  -> application/services
    -> application/ports
      <- infrastructure/http
      <- infrastructure/registry
  -> domain/engine
```

Domain and application code do not depend on a specific scraping library.
Infrastructure adapters contain the knowledge of engine URLs, authentication
headers, endpoint paths, and upstream response envelopes.

## Canonical SIOS API

The orchestrator exposes versioned routes:

```text
GET  /api/v1/engines
POST /api/v1/engines/{platform}/crawl
GET  /api/v1/engines/{platform}/status/{jobId}
GET  /api/v1/engines/{platform}/health
POST /api/v1/engines/{platform}/cancel/{jobId}
```

Example crawl request:

```json
{
  "actor": "twitter_search_tweets",
  "mode": "async",
  "params": {
    "keyword": "SIOS",
    "limit": 100
  },
  "fields": ["tweet_id", "content", "stats.like_count"]
}
```

Canonical job response:

```json
{
  "platform": "twitter",
  "jobId": "123456",
  "status": "queued",
  "records": 0,
  "actor": "twitter_search_tweets"
}
```

Swagger UI is available at `/docs` when the orchestrator is running.

## Configuration

Copy the values from `services/engine-orchestrator/.env.example` into the
deployment secret provider. API keys must never be committed. Twitter and
Instagram retain their existing defaults. Facebook, LinkedIn, and YouTube are
API-ready but remain disabled until their independently deployed services and
credentials are configured. TikTok is enabled through the canonical adapter on
port `8601`; its source FastAPI backend remains independently deployable on
port `8600`.

## Gap Closure

1. Add cooperative or process-level interruption before allowing Instagram or
   Facebook jobs in `running` state to be cancelled.
2. Add cooperative cancellation to ordinary TikTok backend jobs. Deep-search
   cancellation is already translated by the adapter.
3. Deploy the pinned Facebook engine revision and configure its production
   credentials; SIOS already consumes its public API directly.
4. Add normalizer workers after raw result retrieval. Normalization does not
   belong in the scraping repositories.
5. Route asynchronous jobs through RabbitMQ after the queue foundation sprint;
   keep the canonical HTTP contract unchanged.

## Adding Another Engine

Add the source repository as a submodule, extend `SourcePlatform`, register one
`EngineDefinition`, and implement a new infrastructure adapter only when its
API differs from the existing actor or canonical drivers. Core orchestration
use cases and controllers should remain unchanged.
