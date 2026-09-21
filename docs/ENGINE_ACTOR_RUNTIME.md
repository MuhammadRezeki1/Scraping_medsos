# SIOS Engine Actor Runtime

Status: **referensi boundary actor dan pengujian lokal**

Terakhir ditinjau: **21 September 2026**

> Catatan cakupan: tabel katalog di dokumen ini mencatat actor yang tersedia di
> kontrak bersama, bukan daftar platform scheduler yang aktif. Registry produksi
> saat ini hanya mengaktifkan Instagram, TikTok, X/Twitter, dan News. Gunakan
> [Panduan Scraping](SCRAPING_GUIDE.md),
> [API Core](api/README.md), dan
> [Handbook Maintenance](MAINTENANCE_HANDBOOK.md) sebagai referensi operasional.
> Semua credential pada contoh wajib berupa placeholder; jangan menyalin secret
> runtime ke dokumentasi atau commit.

## Scope

SIOS exposes one shared actor catalog for platform integrations present in the
repository:

| Platform  | Actor count | Integration                                 |
| --------- | ----------: | ------------------------------------------- |
| Instagram |          15 | Native actor API                            |
| Facebook  |          11 | Native actor API                            |
| X/Twitter |          10 | Native actor API                            |
| TikTok    |          11 | FastAPI backend with thin canonical adapter |
| LinkedIn  |          15 | SIOS thin wrapper                           |
| YouTube   |           3 | SIOS thin wrapper                           |

The catalog is defined in `packages/engine-contracts/src/actor.ts`. Catalog
availability does not imply that an engine is registered in a deployment. Core
API, Engine Orchestrator, and Web use the same actor IDs and parameter
definitions for integrations that are enabled.

## Runtime Flow

```text
Web or external client
  -> SIOS Core API
  -> PostgreSQL EngineJob (QUEUED)
  -> durable RabbitMQ queue sios.engine.jobs
  -> concurrent Core API consumer
  -> Engine Orchestrator
  -> selected social engine and actor
```

`ENGINE_QUEUE_CONCURRENCY` controls the Core API consumer prefetch count. The
default is `4`, so multiple engines can be dispatched concurrently. Individual
source engines remain responsible for their own actor concurrency and rate
limits.

The Web job monitor reads PostgreSQL every five seconds. Browser refresh does
not cancel a job and does not remove it from the UI.

## RBAC

| Action                      | Required permission                                        |
| --------------------------- | ---------------------------------------------------------- |
| View actor catalog and jobs | `engine.read`, `engine.view`, or `engine.status`           |
| Run and cancel an actor     | `engine.execute` or `engine.select`                        |
| Create actor API keys       | `engine.credential.create` and `engine.integration.manage` |
| Revoke actor API keys       | `engine.credential.revoke` and `engine.integration.manage` |
| Enable or disable engines   | `engine.enable` or `engine.disable`                        |

Administrator owns integration and API key management. Operator can execute
actors but cannot create or revoke integration credentials.

## Two API Key Layers

1. Upstream engine key

   The Engine Orchestrator uses this key to call an independently deployed
   source engine. It is configured through `ENGINE_<PLATFORM>_API_KEY`.

2. SIOS actor integration key

   An Administrator creates this key in `/engines`. It allows an external
   client or the project CLI to execute only the selected platform and actor
   IDs. The secret is hashed in PostgreSQL and displayed only once.

Never put an upstream engine key in the browser.

## Core API

Authenticated workspace endpoints:

```text
GET  /api/v1/engines
GET  /api/v1/engines/{platform}/actors
GET  /api/v1/engines/jobs
POST /api/v1/engines/{platform}/crawl
GET  /api/v1/engines/{platform}/status/{jobId}
GET  /api/v1/engines/{platform}/result/{jobId}
POST /api/v1/engines/{platform}/cancel/{jobId}
GET  /api/v1/engines/integrations/credentials
POST /api/v1/engines/integrations/credentials
POST /api/v1/engines/integrations/credentials/{id}/revoke
```

External actor-key endpoints:

```text
POST /api/v1/engine-access/{platform}/actors/{actorId}/run
GET  /api/v1/engine-access/{platform}/actors/{actorId}/jobs/{jobId}
GET  /api/v1/engine-access/{platform}/actors/{actorId}/jobs/{jobId}/result
POST /api/v1/engine-access/{platform}/actors/{actorId}/jobs/{jobId}/cancel
```

External requests require:

```text
X-SIOS-Client-ID: client_xxx
X-SIOS-API-Key: sios_xxx
```

## Instagram Keyword Search Test

### 1. Start shared infrastructure

From the SIOS repository root:

```powershell
pnpm dev:db
```

### 2. Start Instagram Engine

```powershell
docker compose -f engines/sources/instagram/docker-compose.yml up -d --build
```

Verify:

```powershell
Invoke-RestMethod http://127.0.0.1:8100/api/v1/health
```

### 3. Generate the upstream Instagram key

```powershell
$adminHeaders = @{
  "X-Instagram-Admin-Key" = "admin_instagram_local_123456789"
}

$client = Invoke-RestMethod `
  -Method Post `
  -Uri "http://127.0.0.1:8100/api/v1/admin/instagram/clients" `
  -Headers $adminHeaders `
  -ContentType "application/json" `
  -Body '{"name":"SIOS Orchestrator"}'

$credential = Invoke-RestMethod `
  -Method Post `
  -Uri "http://127.0.0.1:8100/api/v1/admin/instagram/clients/$($client.data.client_uid)/credentials" `
  -Headers $adminHeaders `
  -ContentType "application/json" `
  -Body '{"activate":true}'
```

If the scraper requires an authenticated Instagram session, inject Cookie
Editor JSON through `POST /api/v1/admin/instagram/session/cookies` as documented
in `engines/sources/instagram/README.md`.

The Instagram API returns a durable `job_uid` immediately. A Celery worker
consumes the engine-local Redis queue, while the SIOS Core API continues to use
RabbitMQ for cross-engine dispatch. Browser session and Chromium profile data
are stored in Docker volumes and survive container recreation.

### 4. Start Engine Orchestrator

In the same terminal:

```powershell
cd C:\Users\Muhammad Rezeki\SIOS
$env:ENGINE_INSTAGRAM_API_KEY = $credential.data.api_key
pnpm dev:engine
```

The Instagram adapter sends this value through `X-Instagram-API-Key`.

### 5. Start Core API and Web

Use separate terminals:

```powershell
pnpm dev:api:manual
```

```powershell
pnpm dev:web
```

Restart an API process that was started before this implementation so its
RabbitMQ consumer and new routes are loaded.

### 6. Run from the UI

1. Login as Administrator or Operator.
2. Create an Instagram investigation at `/investigations`.
3. Open `/engines` and select `Instagram Engine`.
4. Select actor `keyword_search`.
5. Fill `Keyword`, for example `Prabowo`, and set `Max posts`.
6. Select the investigation and click `Jalankan Actor`.
7. Watch `Persistent Job Monitor`; refresh the page to verify the job remains.

### 7. Run directly by actor ID

As Administrator, create an API key from `/engines`, select Instagram and actor
`keyword_search`, then run:

```powershell
$env:SIOS_ENGINE_CLIENT_ID = "client_xxx"
$env:SIOS_ENGINE_API_KEY = "sios_xxx"

pnpm engine:actor -- `
  --platform instagram `
  --actor keyword_search `
  --investigation "<INVESTIGATION_ID>" `
  --params '{"keyword":"Prabowo","max_posts":10,"max_hashtags":1,"per_hashtag_pages":1,"include_recent":true}'
```

The command returns `registryJobId` immediately. The same job appears in the Web
job monitor and can be queried or cancelled through the external endpoints.

## Instagram Profile Summary Test

The actor accepts either a username or a full Instagram profile URL:

```powershell
pnpm engine:actor -- `
  --platform instagram `
  --actor profile_summary `
  --investigation "<INVESTIGATION_ID>" `
  --params '{"username":"https://www.instagram.com/updatenusantaracom/"}'
```

The adapter normalizes the URL to `updatenusantaracom`. A successful local
verification on 24 July 2026 returned one persisted result with approximately
58,000 followers, 17 following, and 6,780 posts.

## Local Prisma Database

To deploy the existing Prisma migrations into `sios_dev`:

```powershell
$env:DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/sios_dev?schema=public"
pnpm --filter api db:deploy
pnpm --filter api db:seed
```

This applies migrations only. Do not use `prisma migrate reset` on a database
that also contains tables owned by another application.

For startup, session provisioning, API-key usage, actor examples for every
platform, and the current verified readiness matrix, see
`docs/SCRAPING_GUIDE.md`.
