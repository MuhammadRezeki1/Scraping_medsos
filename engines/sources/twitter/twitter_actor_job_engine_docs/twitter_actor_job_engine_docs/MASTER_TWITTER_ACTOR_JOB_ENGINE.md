# MASTER — Twitter/X Actor Job Engine Documentation Pack

Generated: 2026-07-02T10:36:10.199674Z

---

# 00 — Index Dokumentasi Twitter/X Actor Job Engine

## Urutan Membaca

1. **01_ARCHITECTURE_BLUEPRINT.md**  
   Berisi konsep besar sistem actor job engine seperti Apify.

2. **02_FEATURES.md**  
   Berisi daftar fitur yang harus dibuat: actor registry, job queue, webhook, limiter, mapper, API key, audit log.

3. **03_DATABASE_SCHEMA_AND_DOCKER_INIT.md**  
   Berisi panduan database PostgreSQL, Docker command, table yang dibuat, dan cara verifikasi schema.

4. **04_API_ENDPOINTS.md**  
   Berisi rancangan endpoint public, admin, dan internal.

5. **05_IMPLEMENTATION_ROADMAP.md**  
   Berisi urutan implementasi paling aman dari tahap awal sampai profesional.

6. **sql/init_twitter_actor_schema.sql**  
   File SQL yang langsung bisa dijalankan ke database `twitter`.

7. **scripts/run_init_twitter_schema.cmd**  
   Script CMD untuk menjalankan schema ke Docker PostgreSQL container `aimos-postgres`.

## Target Project

```text
tweeter-actor/
```

## Target Database

```text
Database: twitter
Schema  : public
Tables  : twitter_*
```

## Target Docker Container

```text
aimos-postgres
```


---

# Twitter/X Actor Job Engine — Blueprint Profesional seperti Apify

Dokumen ini adalah panduan untuk mengubah project `tweeter-actor` dari endpoint scraper biasa menjadi **Actor Job Engine** profesional seperti Apify, lengkap dengan:

- Actor registry
- Public actor API
- Job lifecycle
- Worker queue
- Result mapper
- Webhook outbox + retry
- API key client
- Rate limit per client dan per actor
- Progress tracking
- Database schema
- Struktur folder backend
- Urutan implementasi

Target project:

```text
tweeter-actor/
```

Library scraping utama:

```text
twscrape
```

---

# 1. Konsep Besar Sistem

Sistem jangan langsung expose endpoint scraper mentah ke user luar.

Jangan jadikan ini sebagai endpoint utama public:

```text
POST /api/v1/twitter/search
POST /api/v1/twitter/profile
POST /api/v1/twitter/tweet/replies
GET  /api/v1/twitter/user/{username}/tweets
```

Endpoint di atas tetap boleh ada, tetapi statusnya adalah **internal scraper endpoint** atau **internal service**.

Public API yang profesional harus memakai konsep:

```text
Client / Dashboard
        ↓
Public Actor API
        ↓
Job Service
        ↓
Queue Worker
        ↓
Twitter Scraper Service / twscrape
        ↓
Raw Result
        ↓
Result Mapper
        ↓
Database
        ↓
Webhook Outbox
        ↓
Client Receiver / Dashboard Result
```

---

# 2. Tujuan Actor Job Engine

Tujuan sistem ini:

1. User/client bisa menjalankan actor tertentu.
2. Setiap actor punya input schema sendiri.
3. Request tidak harus menunggu scraping selesai.
4. Scraping berat dijalankan worker queue.
5. Setiap scraping punya `job_id`.
6. Status job bisa dicek kapan saja.
7. Result bisa diambil lewat API.
8. Result bisa dikirim otomatis ke webhook client.
9. Sistem punya limit per client dan per actor.
10. Sistem siap dikembangkan menjadi dashboard seperti Apify.

---

# 3. Actor yang Dibutuhkan untuk Twitter/X

Actor awal yang direkomendasikan:

| Actor ID | Fungsi | Method twscrape |
|---|---|---|
| `twitter_search_tweets` | Search tweet berdasarkan keyword/query | `api.search()` |
| `twitter_profile` | Ambil profile berdasarkan username | `api.user_by_login()` |
| `twitter_tweet_detail` | Ambil detail satu tweet | `api.tweet_details()` |
| `twitter_tweet_replies` | Ambil replies/komentar tweet | `api.tweet_replies()` |
| `twitter_tweet_thread` | Ambil thread tweet | `api.tweet_thread()` |
| `twitter_user_tweets` | Ambil tweet dari satu user | `api.user_tweets()` |
| `twitter_user_media` | Ambil media dari satu user | `api.user_media()` |
| `twitter_followers` | Ambil followers user | `api.followers()` |
| `twitter_following` | Ambil following user | `api.following()` |
| `twitter_retweeters` | Ambil user yang retweet | `api.retweeters()` |
| `twitter_trends` | Ambil trends | `api.trends()` |

Untuk tahap awal, implementasikan dulu 4 actor:

```text
twitter_search_tweets
twitter_profile
twitter_tweet_replies
twitter_user_tweets
```

Setelah stabil, lanjutkan actor lain.

---

# 4. Perbedaan Internal Endpoint dan Public Actor API

## 4.1 Internal Scraper Endpoint

Endpoint internal dipakai untuk development, debugging, atau dipanggil oleh service internal.

Contoh:

```text
POST /api/v1/twitter/search
POST /api/v1/twitter/profile
POST /api/v1/twitter/tweet/replies
GET  /api/v1/twitter/user/{username}/tweets
```

## 4.2 Public Actor API

Endpoint public dipakai oleh dashboard/client.

Contoh:

```text
GET  /api/v1/public/twitter/actors
POST /api/v1/public/twitter/actors/run
GET  /api/v1/public/twitter/jobs
GET  /api/v1/public/twitter/jobs/{job_id}
GET  /api/v1/public/twitter/jobs/{job_id}/result
POST /api/v1/public/twitter/jobs/{job_id}/retry
POST /api/v1/public/twitter/jobs/{job_id}/cancel
```

Public API harus punya:

```text
API key
actor validation
input validation
mode sync/async
job_id
status tracking
result mapper
webhook callback
rate limit
```

---

# 5. Request Public Actor Run

Endpoint:

```text
POST /api/v1/public/twitter/actors/run
```

Header:

```http
X-API-Key: tw_client_xxxxx
Content-Type: application/json
```

Body contoh:

```json
{
  "actor": "twitter_search_tweets",
  "mode": "async",
  "params": {
    "keyword": "prabowo",
    "lang": "id",
    "limit": 50,
    "product": "Latest"
  },
  "fields": [
    "tweet_id",
    "url",
    "content",
    "lang",
    "author.username",
    "author.display_name",
    "stats.like_count",
    "stats.reply_count",
    "stats.retweet_count",
    "stats.view_count",
    "created_at",
    "scraped_at"
  ],
  "callback_url": "https://client-domain.com/webhooks/twitter-engine"
}
```

Response untuk mode `async`:

```json
{
  "success": true,
  "message": "Twitter actor job queued successfully",
  "data": {
    "job_id": "twitter_job_20260702_abc123",
    "actor": "twitter_search_tweets",
    "mode": "async",
    "status": "queued",
    "params": {
      "keyword": "prabowo",
      "lang": "id",
      "limit": 50,
      "product": "Latest"
    },
    "requested_fields": [
      "tweet_id",
      "url",
      "content",
      "author.username",
      "stats.like_count"
    ],
    "callback_url": "https://client-domain.com/webhooks/twitter-engine",
    "created_at": "2026-07-02T10:00:00Z"
  }
}
```

---

# 6. Mode Sync dan Async

## 6.1 Mode Sync

Mode `sync` cocok untuk data kecil dan cepat.

Contoh:

```text
twitter_profile
twitter_tweet_detail
```

Response langsung membawa result.

```json
{
  "actor": "twitter_profile",
  "mode": "sync",
  "status": "completed",
  "data": {
    "username": "xdevelopers",
    "followers_count": 1000000
  }
}
```

## 6.2 Mode Async

Mode `async` cocok untuk scraping berat.

Contoh:

```text
twitter_search_tweets
twitter_tweet_replies
twitter_user_tweets
twitter_followers
twitter_following
```

Response hanya membawa `job_id`, lalu worker memproses job di background.

---

# 7. Job Lifecycle

Status job:

```text
queued
running
completed
failed
cancelled
expired
```

Flow:

```text
Client request actors/run
        ↓
Validate API key
        ↓
Validate actor
        ↓
Validate params
        ↓
Validate fields
        ↓
Create job status queued
        ↓
Push job_id to queue
        ↓
Worker picks job
        ↓
Update status running
        ↓
Run twscrape actor
        ↓
Save raw result
        ↓
Map requested fields
        ↓
Save mapped result
        ↓
Update status completed
        ↓
Create webhook delivery if callback_url exists
```

Jika error:

```text
running
  ↓
failed
  ↓
save error_message
  ↓
send webhook event job.failed
```

---

# 8. Struktur Folder Backend

Gunakan struktur seperti ini:

```text
tweeter-actor/
├── app/
│   ├── main.py
│   ├── core/
│   │   ├── config.py
│   │   ├── security.py
│   │   ├── database.py
│   │   └── redis.py
│   ├── api/
│   │   └── v1/
│   │       ├── internal/
│   │       │   └── twitter.py
│   │       ├── public/
│   │       │   ├── actors.py
│   │       │   ├── jobs.py
│   │       │   └── webhooks.py
│   │       └── admin/
│   │           ├── clients.py
│   │           ├── jobs.py
│   │           ├── actors.py
│   │           └── webhook_deliveries.py
│   ├── modules/
│   │   └── twitter/
│   │       ├── actors/
│   │       │   ├── base.py
│   │       │   ├── registry.py
│   │       │   ├── search_tweets_actor.py
│   │       │   ├── profile_actor.py
│   │       │   ├── tweet_detail_actor.py
│   │       │   ├── tweet_replies_actor.py
│   │       │   └── user_tweets_actor.py
│   │       ├── services/
│   │       │   ├── twitter_client.py
│   │       │   ├── twitter_scraper_service.py
│   │       │   ├── twitter_mapper.py
│   │       │   └── twitter_field_selector.py
│   │       └── schemas/
│   │           ├── actor_inputs.py
│   │           └── actor_outputs.py
│   ├── jobs/
│   │   ├── job_service.py
│   │   ├── job_runner.py
│   │   ├── job_progress.py
│   │   └── job_errors.py
│   ├── webhooks/
│   │   ├── webhook_service.py
│   │   ├── webhook_signer.py
│   │   ├── webhook_sender.py
│   │   └── webhook_retry.py
│   ├── limiter/
│   │   ├── client_limiter.py
│   │   ├── actor_limiter.py
│   │   └── concurrency_limiter.py
│   ├── models/
│   │   ├── client.py
│   │   ├── actor.py
│   │   ├── job.py
│   │   ├── result.py
│   │   ├── webhook.py
│   │   └── audit_log.py
│   ├── repositories/
│   │   ├── client_repository.py
│   │   ├── actor_repository.py
│   │   ├── job_repository.py
│   │   ├── result_repository.py
│   │   └── webhook_repository.py
│   └── workers/
│       ├── celery_app.py
│       ├── twitter_worker.py
│       └── webhook_worker.py
├── data/
│   └── twitter_accounts.db
├── alembic/
├── docker-compose.yml
├── requirements.txt
├── .env
└── README.md
```

---

# 9. Fitur Utama yang Harus Dibuat

## 9.1 Actor Registry

Actor registry adalah daftar actor yang tersedia.

Contoh registry:

```python
ACTOR_REGISTRY = {
    "twitter_search_tweets": {
        "name": "Twitter Search Tweets",
        "description": "Scrape tweets by keyword/search query",
        "mode": ["sync", "async"],
        "recommended_mode": "async",
        "input_schema": "TwitterSearchTweetsInput",
        "output_type": "tweet_list",
        "rate_limit_key": "search_tweets",
        "max_limit": 500
    },
    "twitter_profile": {
        "name": "Twitter Profile",
        "description": "Scrape profile by username",
        "mode": ["sync", "async"],
        "recommended_mode": "sync",
        "input_schema": "TwitterProfileInput",
        "output_type": "profile",
        "rate_limit_key": "profile",
        "max_limit": 1
    }
}
```

Endpoint:

```text
GET /api/v1/public/twitter/actors
```

Response:

```json
{
  "success": true,
  "data": [
    {
      "actor": "twitter_search_tweets",
      "name": "Twitter Search Tweets",
      "description": "Scrape tweets by keyword/search query",
      "recommended_mode": "async",
      "params": {
        "keyword": "string",
        "lang": "string",
        "limit": "number",
        "product": "Latest | Top | Media"
      }
    }
  ]
}
```

---

## 9.2 Job Service

Job service bertugas:

```text
create job
update job status
update progress
save raw result
save mapped result
handle retry
handle cancel
handle error
```

Pseudo-flow:

```python
async def create_actor_job(client, actor, mode, params, fields, callback_url):
    validate_actor(actor)
    validate_params(actor, params)
    validate_fields(actor, fields)
    check_client_limit(client)
    check_actor_limit(actor)

    job = create_job(
        client_id=client.id,
        actor=actor,
        mode=mode,
        params=params,
        fields=fields,
        callback_url=callback_url,
        status="queued"
    )

    if mode == "sync":
        result = await run_job_now(job.id)
        return result

    enqueue_job(job.id)
    return job
```

---

## 9.3 Worker Queue

Gunakan Redis + Celery.

Queue yang disarankan:

```text
twitter_public
webhooks
default
```

Worker command:

```bash
celery -A app.workers.celery_app worker -Q twitter_public --loglevel=INFO --concurrency=1
celery -A app.workers.celery_app worker -Q webhooks --loglevel=INFO --concurrency=3
```

Kenapa scraping worker concurrency rendah?

Karena scraping X/Twitter rentan rate limit. Lebih baik stabil daripada banyak job gagal.

---

## 9.4 Job Runner

Job runner bertugas mengambil `job_id`, membaca actor, lalu menjalankan actor yang sesuai.

Pseudo-code:

```python
async def run_twitter_job(job_id: str):
    job = job_repository.get(job_id)

    job_repository.update_status(job_id, "running")

    try:
        actor = actor_registry.get(job.actor)
        raw_items = await actor.run(job.params, progress_callback)

        mapped_items = field_selector.select(raw_items, job.requested_fields)

        result_repository.save_raw(job_id, raw_items)
        result_repository.save_mapped(job_id, mapped_items)

        job_repository.update_status(job_id, "completed")

        if job.callback_url:
            webhook_service.create_delivery(
                job_id=job_id,
                event="twitter.job.completed"
            )

    except Exception as e:
        job_repository.update_status(
            job_id,
            "failed",
            error_message=str(e)
        )

        if job.callback_url:
            webhook_service.create_delivery(
                job_id=job_id,
                event="twitter.job.failed"
            )
```

---

## 9.5 Result Mapper dan Field Selector

Client tidak selalu butuh semua data mentah.

Contoh client hanya minta:

```json
[
  "tweet_id",
  "content",
  "author.username",
  "stats.like_count"
]
```

Raw item dari twscrape bisa sangat besar, maka buat mapper:

```text
raw twscrape object
        ↓
normalizer
        ↓
standard output schema
        ↓
field selector
        ↓
mapped result
```

Contoh standard output tweet:

```json
{
  "tweet_id": "123",
  "conversation_id": "123",
  "url": "https://x.com/user/status/123",
  "content": "isi tweet",
  "lang": "id",
  "author": {
    "user_id": "999",
    "username": "user",
    "display_name": "User Name",
    "verified": false
  },
  "stats": {
    "like_count": 100,
    "reply_count": 10,
    "retweet_count": 5,
    "quote_count": 2,
    "view_count": 1000
  },
  "media": [],
  "hashtags": [],
  "created_at": "2026-07-02T10:00:00Z",
  "scraped_at": "2026-07-02T10:01:00Z",
  "raw": {}
}
```

---

## 9.6 Webhook Outbox

Webhook jangan dikirim langsung dari job runner.

Gunakan webhook outbox:

```text
job completed
      ↓
create webhook delivery status pending
      ↓
enqueue delivery_id ke queue webhooks
      ↓
webhook worker kirim payload
      ↓
update delivered / retrying / failed
```

Webhook events:

```text
twitter.job.queued
twitter.job.running
twitter.job.completed
twitter.job.failed
twitter.job.cancelled
```

Payload webhook:

```json
{
  "event": "twitter.job.completed",
  "job_id": "twitter_job_20260702_abc123",
  "actor": "twitter_search_tweets",
  "status": "completed",
  "total_items": 50,
  "result_url": "https://engine-domain.com/api/v1/public/twitter/jobs/twitter_job_20260702_abc123/result",
  "created_at": "2026-07-02T10:00:00Z",
  "finished_at": "2026-07-02T10:02:00Z"
}
```

Headers webhook:

```http
X-Twitter-Engine-Event: twitter.job.completed
X-Twitter-Engine-Job-Id: twitter_job_20260702_abc123
X-Twitter-Engine-Delivery-Id: whd_abc123
X-Twitter-Engine-Timestamp: 1783000000
X-Twitter-Engine-Signature: sha256=xxxxxxxx
```

Signature:

```text
HMAC_SHA256(timestamp + "." + raw_body, webhook_secret)
```

Retry schedule:

```text
attempt 1: langsung
attempt 2: 1 menit
attempt 3: 5 menit
attempt 4: 15 menit
attempt 5: 1 jam
```

Status delivery:

```text
pending
processing
delivered
retrying
failed
```

---

## 9.7 Client API Key

Setiap client punya API key.

API key jangan disimpan plaintext.

Simpan hash:

```text
api_key_hash
```

Saat client request:

```text
X-API-Key: tw_client_xxxxxx
```

Server:

```text
hash API key request
compare dengan api_key_hash
valid → lanjut
invalid → 401 Unauthorized
```

Client config:

```json
{
  "client_id": "client_abc123",
  "name": "postman-twitter-client",
  "scopes": [
    "ACTORS:RUN",
    "JOBS:READ",
    "WEBHOOKS:RECEIVE"
  ],
  "rate_limit_per_minute": 30,
  "max_jobs_per_hour": 100,
  "max_concurrent_jobs": 2,
  "priority_weight": 1,
  "is_active": true
}
```

---

## 9.8 Rate Limit Per Client dan Actor

Client limiter:

```text
rate_limit_per_minute
max_jobs_per_hour
max_concurrent_jobs
```

Actor limiter:

```text
min_gap_seconds
max_concurrent
cache_ttl_seconds
```

Contoh actor limit:

```json
{
  "twitter_search_tweets": {
    "min_gap_seconds": 10,
    "max_concurrent": 1,
    "cache_ttl_seconds": 300
  },
  "twitter_profile": {
    "min_gap_seconds": 3,
    "max_concurrent": 3,
    "cache_ttl_seconds": 600
  },
  "twitter_tweet_replies": {
    "min_gap_seconds": 15,
    "max_concurrent": 1,
    "cache_ttl_seconds": 300
  }
}
```

---

## 9.9 Cache dan Dedupe

Tujuan cache:

1. Mengurangi request berulang ke X/Twitter.
2. Menghemat akun/cookie.
3. Mengurangi risiko rate limit.
4. Mempercepat response untuk input yang sama.

Cache key:

```text
actor + hash(params)
```

Contoh:

```text
twitter_search_tweets:hash(keyword=prabowo,lang=id,limit=50,product=Latest)
```

Jika cache masih valid:

```text
return cached result
```

Jika tidak:

```text
run scraper
save cache
```

---

## 9.10 Progress Tracking

Setiap job harus punya progress.

Contoh:

```json
{
  "progress": {
    "current": 25,
    "total": 50,
    "percentage": 50,
    "message": "Scraped 25 of 50 tweets"
  }
}
```

Untuk actor yang tidak tahu total item:

```json
{
  "progress": {
    "current": 25,
    "total": null,
    "percentage": null,
    "message": "Scraped 25 items"
  }
}
```

---

# 10. Database Schema PostgreSQL

## 10.1 clients

```sql
CREATE TABLE twitter_clients (
    id UUID PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    api_key_hash TEXT NOT NULL,
    scopes JSONB NOT NULL DEFAULT '[]',
    rate_limit_per_minute INTEGER NOT NULL DEFAULT 30,
    max_jobs_per_hour INTEGER NOT NULL DEFAULT 100,
    max_concurrent_jobs INTEGER NOT NULL DEFAULT 2,
    priority_weight INTEGER NOT NULL DEFAULT 1,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    metadata JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

## 10.2 actor catalog

```sql
CREATE TABLE twitter_actors (
    id UUID PRIMARY KEY,
    actor_id VARCHAR(100) UNIQUE NOT NULL,
    name VARCHAR(150) NOT NULL,
    description TEXT,
    input_schema JSONB NOT NULL DEFAULT '{}',
    output_schema JSONB NOT NULL DEFAULT '{}',
    recommended_mode VARCHAR(20) NOT NULL DEFAULT 'async',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

## 10.3 jobs

```sql
CREATE TABLE twitter_jobs (
    id UUID PRIMARY KEY,
    job_uid VARCHAR(100) UNIQUE NOT NULL,
    client_id UUID REFERENCES twitter_clients(id),
    actor_id VARCHAR(100) NOT NULL,
    mode VARCHAR(20) NOT NULL,
    status VARCHAR(30) NOT NULL,
    params JSONB NOT NULL DEFAULT '{}',
    requested_fields JSONB NOT NULL DEFAULT '[]',
    callback_url TEXT,
    progress_current INTEGER DEFAULT 0,
    progress_total INTEGER,
    progress_percentage INTEGER,
    progress_message TEXT,
    total_items INTEGER DEFAULT 0,
    error_code VARCHAR(100),
    error_message TEXT,
    started_at TIMESTAMP,
    finished_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

## 10.4 raw results

```sql
CREATE TABLE twitter_job_raw_results (
    id UUID PRIMARY KEY,
    job_id UUID REFERENCES twitter_jobs(id) ON DELETE CASCADE,
    item_type VARCHAR(50) NOT NULL,
    item_uid TEXT,
    raw JSONB NOT NULL,
    scraped_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

## 10.5 mapped results

```sql
CREATE TABLE twitter_job_results (
    id UUID PRIMARY KEY,
    job_id UUID REFERENCES twitter_jobs(id) ON DELETE CASCADE,
    item_type VARCHAR(50) NOT NULL,
    item_uid TEXT,
    data JSONB NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

## 10.6 webhook endpoints

```sql
CREATE TABLE twitter_webhook_endpoints (
    id UUID PRIMARY KEY,
    client_id UUID REFERENCES twitter_clients(id),
    name VARCHAR(150) NOT NULL,
    url TEXT NOT NULL,
    secret_encrypted TEXT NOT NULL,
    events JSONB NOT NULL DEFAULT '[]',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

## 10.7 webhook deliveries

```sql
CREATE TABLE twitter_webhook_deliveries (
    id UUID PRIMARY KEY,
    delivery_uid VARCHAR(100) UNIQUE NOT NULL,
    client_id UUID REFERENCES twitter_clients(id),
    job_id UUID REFERENCES twitter_jobs(id),
    event VARCHAR(100) NOT NULL,
    callback_url TEXT NOT NULL,
    payload JSONB NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'pending',
    http_status INTEGER,
    response_body TEXT,
    error_message TEXT,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    next_retry_at TIMESTAMP,
    delivered_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

## 10.8 audit logs

```sql
CREATE TABLE twitter_audit_logs (
    id UUID PRIMARY KEY,
    client_id UUID,
    actor_id VARCHAR(100),
    job_id UUID,
    action VARCHAR(100) NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}',
    ip_address VARCHAR(100),
    user_agent TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

---

# 11. API Endpoint Lengkap

## Public Client API

```text
GET  /api/v1/public/twitter/actors
GET  /api/v1/public/twitter/actors/{actor_id}
POST /api/v1/public/twitter/actors/run

GET  /api/v1/public/twitter/jobs
GET  /api/v1/public/twitter/jobs/{job_id}
GET  /api/v1/public/twitter/jobs/{job_id}/result
POST /api/v1/public/twitter/jobs/{job_id}/retry
POST /api/v1/public/twitter/jobs/{job_id}/cancel
```

## Admin API

```text
GET  /api/v1/admin/twitter/clients
POST /api/v1/admin/twitter/clients
GET  /api/v1/admin/twitter/clients/{client_id}
PATCH /api/v1/admin/twitter/clients/{client_id}
POST /api/v1/admin/twitter/clients/{client_id}/rotate-api-key

GET  /api/v1/admin/twitter/jobs
GET  /api/v1/admin/twitter/jobs/{job_id}
POST /api/v1/admin/twitter/jobs/{job_id}/retry
POST /api/v1/admin/twitter/jobs/{job_id}/cancel

GET  /api/v1/admin/twitter/webhook-deliveries
GET  /api/v1/admin/twitter/webhook-deliveries/{delivery_id}
POST /api/v1/admin/twitter/webhook-deliveries/{delivery_id}/retry

GET  /api/v1/admin/twitter/actors
PATCH /api/v1/admin/twitter/actors/{actor_id}

GET  /api/v1/admin/twitter/audit-logs
```

## Internal API

```text
POST /api/v1/twitter/search
POST /api/v1/twitter/profile
POST /api/v1/twitter/tweet/detail
POST /api/v1/twitter/tweet/replies
POST /api/v1/twitter/tweet/thread
GET  /api/v1/twitter/user/{username}/tweets
GET  /api/v1/twitter/user/{username}/media
```

---

# 12. Contoh Actor Input Schema

## 12.1 twitter_search_tweets

```json
{
  "keyword": "prabowo",
  "lang": "id",
  "limit": 50,
  "product": "Latest"
}
```

Validation:

```text
keyword wajib
lang default id
limit 1 sampai 500
product: Latest / Top / Media
```

## 12.2 twitter_profile

```json
{
  "username": "xdevelopers"
}
```

Validation:

```text
username wajib
tanpa @
```

## 12.3 twitter_tweet_replies

```json
{
  "tweet_id": "1234567890123456789",
  "limit": 100
}
```

Validation:

```text
tweet_id wajib
limit 1 sampai 500
```

## 12.4 twitter_user_tweets

```json
{
  "username": "xdevelopers",
  "limit": 100
}
```

---

# 13. Contoh Response Job Status

Endpoint:

```text
GET /api/v1/public/twitter/jobs/{job_id}
```

Response:

```json
{
  "success": true,
  "data": {
    "job_id": "twitter_job_20260702_abc123",
    "actor": "twitter_search_tweets",
    "mode": "async",
    "status": "running",
    "params": {
      "keyword": "prabowo",
      "lang": "id",
      "limit": 50
    },
    "progress": {
      "current": 20,
      "total": 50,
      "percentage": 40,
      "message": "Scraped 20 of 50 tweets"
    },
    "total_items": 20,
    "created_at": "2026-07-02T10:00:00Z",
    "started_at": "2026-07-02T10:00:05Z",
    "finished_at": null,
    "error_message": null
  }
}
```

---

# 14. Contoh Response Job Result

Endpoint:

```text
GET /api/v1/public/twitter/jobs/{job_id}/result
```

Response:

```json
{
  "success": true,
  "data": {
    "job_id": "twitter_job_20260702_abc123",
    "actor": "twitter_search_tweets",
    "status": "completed",
    "total_items": 2,
    "items": [
      {
        "tweet_id": "123",
        "content": "isi tweet",
        "author": {
          "username": "user1"
        },
        "stats": {
          "like_count": 100,
          "reply_count": 10
        }
      },
      {
        "tweet_id": "124",
        "content": "isi tweet lain",
        "author": {
          "username": "user2"
        },
        "stats": {
          "like_count": 30,
          "reply_count": 2
        }
      }
    ]
  }
}
```

---

# 15. Docker Compose yang Disarankan

Gunakan minimal service ini:

```yaml
services:
  postgres:
    image: postgres:16
    container_name: twitter_actor_postgres
    environment:
      POSTGRES_DB: twitter_actor
      POSTGRES_USER: twitter_user
      POSTGRES_PASSWORD: twitter_password
    ports:
      - "5434:5432"
    volumes:
      - twitter_actor_pgdata:/var/lib/postgresql/data

  redis:
    image: redis:7
    container_name: twitter_actor_redis
    ports:
      - "6380:6379"

  api:
    build: .
    container_name: twitter_actor_api
    command: uvicorn app.main:app --host 0.0.0.0 --port 8005 --reload
    ports:
      - "8005:8005"
    env_file:
      - .env
    depends_on:
      - postgres
      - redis

  worker-twitter:
    build: .
    container_name: twitter_actor_worker
    command: celery -A app.workers.celery_app worker -Q twitter_public --loglevel=INFO --concurrency=1
    env_file:
      - .env
    depends_on:
      - postgres
      - redis

  worker-webhooks:
    build: .
    container_name: twitter_actor_webhook_worker
    command: celery -A app.workers.celery_app worker -Q webhooks --loglevel=INFO --concurrency=3
    env_file:
      - .env
    depends_on:
      - postgres
      - redis

volumes:
  twitter_actor_pgdata:
```

---

# 16. Environment Variable

Contoh `.env`:

```env
APP_NAME=Twitter Actor Engine
APP_ENV=development
APP_PORT=8005

DATABASE_URL=postgresql+asyncpg://twitter_user:twitter_password@localhost:5434/twitter_actor
REDIS_URL=redis://localhost:6380/0

TWITTER_DB_PATH=data/twitter_accounts.db
TWS_HTTP_BACKEND=curl
TWS_TELEMETRY=0

API_KEY_PEPPER=change_this_random_string
WEBHOOK_ENCRYPTION_KEY=change_this_32_byte_key

DEFAULT_CLIENT_RATE_LIMIT_PER_MINUTE=30
DEFAULT_MAX_JOBS_PER_HOUR=100
DEFAULT_MAX_CONCURRENT_JOBS=2
```

---

# 17. Urutan Implementasi Paling Aman

Jangan langsung semua fitur dibuat. Urutannya:

## Tahap 1 — Internal Scraper Stabil

Checklist:

```text
[ ] twscrape sudah bisa add_cookie
[ ] CLI search berhasil
[ ] Python API search berhasil
[ ] Internal endpoint search berhasil
[ ] Internal endpoint profile berhasil
[ ] Internal endpoint replies berhasil
[ ] Internal endpoint user_tweets berhasil
```

## Tahap 2 — Actor Registry

Checklist:

```text
[ ] Buat actor registry
[ ] Buat actor input schema
[ ] Buat actor base class
[ ] Buat actor search_tweets
[ ] Buat actor profile
[ ] Buat actor replies
[ ] Buat endpoint GET /actors
```

## Tahap 3 — Job Database

Checklist:

```text
[ ] Buat table clients
[ ] Buat table actors
[ ] Buat table jobs
[ ] Buat table raw_results
[ ] Buat table mapped_results
[ ] Buat repository layer
[ ] Buat migration Alembic
```

## Tahap 4 — Public Actor Run Sync

Checklist:

```text
[ ] API key auth
[ ] POST /actors/run
[ ] Validate actor
[ ] Validate params
[ ] Create job
[ ] Run actor sync
[ ] Save result
[ ] Return result
```

## Tahap 5 — Queue Async

Checklist:

```text
[ ] Install Redis
[ ] Install Celery
[ ] Buat celery_app.py
[ ] Buat twitter_worker.py
[ ] Push job_id ke queue
[ ] Worker ambil job
[ ] Worker update status
[ ] Worker save result
```

## Tahap 6 — Result Mapper

Checklist:

```text
[ ] Normalizer tweet
[ ] Normalizer profile
[ ] Field selector
[ ] Save raw JSONB
[ ] Save mapped JSONB
```

## Tahap 7 — Webhook

Checklist:

```text
[ ] Buat webhook endpoint table
[ ] Buat webhook delivery table
[ ] Buat signer HMAC
[ ] Buat webhook worker
[ ] Buat retry logic
[ ] Buat endpoint admin retry delivery
```

## Tahap 8 — Limiter

Checklist:

```text
[ ] Client rate limit
[ ] Max jobs per hour
[ ] Max concurrent jobs
[ ] Actor min gap
[ ] Actor max concurrent
[ ] Cache per actor params
```

## Tahap 9 — Admin Dashboard

Checklist:

```text
[ ] List clients
[ ] Issue API key
[ ] List actors
[ ] List jobs
[ ] Detail job
[ ] Retry job
[ ] Cancel job
[ ] List webhook deliveries
[ ] Retry webhook delivery
[ ] Audit logs
```

---

# 18. Fitur Minimum Viable Professional Version

Untuk versi pertama yang sudah terlihat profesional, cukup buat ini:

```text
1. Actor registry
2. POST /api/v1/public/twitter/actors/run
3. GET /api/v1/public/twitter/jobs/{job_id}
4. GET /api/v1/public/twitter/jobs/{job_id}/result
5. Job table
6. Result table
7. Redis + Celery worker
8. Webhook delivery sederhana
9. API key client
10. Rate limit basic per client
```

Actor awal:

```text
twitter_search_tweets
twitter_profile
twitter_tweet_replies
twitter_user_tweets
```

---

# 19. Contoh Standard Output per Actor

## 19.1 Tweet Item

```json
{
  "tweet_id": "123456789",
  "conversation_id": "123456789",
  "url": "https://x.com/username/status/123456789",
  "content": "isi tweet",
  "lang": "id",
  "author": {
    "user_id": "999",
    "username": "username",
    "display_name": "Display Name",
    "verified": false,
    "followers_count": 1000
  },
  "stats": {
    "like_count": 100,
    "reply_count": 20,
    "retweet_count": 10,
    "quote_count": 2,
    "view_count": 5000
  },
  "media": [],
  "hashtags": [],
  "mentions": [],
  "created_at": "2026-07-02T10:00:00Z",
  "scraped_at": "2026-07-02T10:01:00Z"
}
```

## 19.2 Profile Item

```json
{
  "user_id": "999",
  "username": "xdevelopers",
  "display_name": "Developers",
  "description": "Official X Developers account",
  "location": "",
  "url": "https://x.com/xdevelopers",
  "profile_image_url": "https://...",
  "banner_url": "https://...",
  "verified": true,
  "followers_count": 1000000,
  "following_count": 100,
  "statuses_count": 5000,
  "created_at": "2013-01-01T00:00:00Z",
  "scraped_at": "2026-07-02T10:01:00Z"
}
```

## 19.3 Reply Item

```json
{
  "parent_tweet_id": "123456789",
  "reply_tweet_id": "987654321",
  "content": "isi reply",
  "author": {
    "user_id": "888",
    "username": "replyuser",
    "display_name": "Reply User"
  },
  "stats": {
    "like_count": 3,
    "reply_count": 1,
    "retweet_count": 0
  },
  "created_at": "2026-07-02T10:02:00Z",
  "scraped_at": "2026-07-02T10:03:00Z"
}
```

---

# 20. Error Code yang Disarankan

Gunakan error code konsisten:

```text
INVALID_API_KEY
CLIENT_DISABLED
INSUFFICIENT_SCOPE
ACTOR_NOT_FOUND
ACTOR_DISABLED
INVALID_ACTOR_PARAMS
INVALID_FIELDS
RATE_LIMIT_EXCEEDED
MAX_CONCURRENT_JOBS_REACHED
JOB_NOT_FOUND
JOB_ALREADY_RUNNING
JOB_CANCELLED
SCRAPER_ACCOUNT_NOT_AVAILABLE
SCRAPER_RATE_LIMITED
SCRAPER_FAILED
WEBHOOK_DELIVERY_FAILED
INTERNAL_ERROR
```

Contoh error response:

```json
{
  "success": false,
  "message": "Request validation failed",
  "error": {
    "code": "INVALID_ACTOR_PARAMS",
    "details": [
      {
        "field": "limit",
        "message": "limit must be between 1 and 500"
      }
    ]
  }
}
```

---

# 21. Naming Convention

Gunakan nama konsisten:

```text
actor_id: twitter_search_tweets
job_uid: twitter_job_YYYYMMDD_HHMMSS_random
delivery_uid: twitter_whd_YYYYMMDD_HHMMSS_random
client_id: UUID
```

Contoh:

```text
twitter_job_20260702_101530_a1b2c3
twitter_whd_20260702_101540_d4e5f6
```

---

# 22. Kesimpulan

Untuk membuat Twitter/X scraper seperti Apify, jangan berhenti di endpoint scraper. Endpoint seperti `/search`, `/profile`, dan `/replies` hanya pondasi.

Layer profesional yang harus dibuat adalah:

```text
Actor Registry
Public Actor Run API
Job Table
Worker Queue
Result Mapper
Webhook Outbox
Rate Limiter
Client API Key
Admin Monitoring
```

Implementasi paling aman:

```text
1. Stabilkan internal endpoint twscrape
2. Buat actor registry
3. Buat job database
4. Buat actors/run sync
5. Tambahkan Redis + Celery async
6. Tambahkan result mapper
7. Tambahkan webhook outbox
8. Tambahkan limiter dan admin dashboard
```

Dengan struktur ini, project `tweeter-actor` akan punya pola yang sama dengan TikTok Engine Anda, tetapi actor dan scraper engine-nya memakai `twscrape`.


---

# 02 — Fitur Twitter/X Actor Job Engine

Dokumen ini merangkum fitur yang harus ada agar project `tweeter-actor` menjadi sistem actor profesional seperti Apify.

---

## 1. Actor Registry

Actor registry adalah katalog semua actor yang tersedia.

Actor awal:

```text
twitter_search_tweets
twitter_profile
twitter_tweet_detail
twitter_tweet_replies
twitter_user_tweets
twitter_user_media
twitter_followers
twitter_following
twitter_retweeters
twitter_trends
```

Setiap actor harus punya:

```text
actor_id
name
description
input_schema
output_schema
allowed_fields
supported_modes
recommended_mode
max_limit
min_gap_seconds
max_concurrent
cache_ttl_seconds
is_active
```

---

## 2. Public Actor Run API

Endpoint utama:

```text
POST /api/v1/public/twitter/actors/run
```

Fungsi:

```text
validasi API key
validasi actor
validasi params
buat job_id
jalankan sync atau async
simpan result
kirim webhook jika ada callback_url
```

---

## 3. Job Lifecycle

Status job:

```text
queued
running
completed
failed
cancelled
expired
```

Flow:

```text
actors/run
↓
create job queued
↓
worker mengambil job
↓
status running
↓
run twscrape
↓
save raw result
↓
save mapped result
↓
status completed
↓
create webhook delivery
```

---

## 4. Worker Queue

Gunakan:

```text
Redis sebagai broker
Celery sebagai worker
```

Queue yang disarankan:

```text
twitter_public
webhooks
default
```

Scraping worker pakai concurrency rendah:

```cmd
celery -A app.workers.celery_app worker -Q twitter_public --loglevel=INFO --concurrency=1
```

Webhook worker boleh lebih tinggi:

```cmd
celery -A app.workers.celery_app worker -Q webhooks --loglevel=INFO --concurrency=3
```

---

## 5. Result Mapper

Raw response dari `twscrape` disimpan di:

```text
twitter_job_raw_results
```

Hasil yang sudah dinormalisasi dan difilter disimpan di:

```text
twitter_job_results
```

Tujuan:

```text
raw tetap aman untuk debugging
mapped result ringan untuk dashboard/client
fields bisa dipilih sesuai kebutuhan client
```

---

## 6. Webhook Outbox

Webhook tidak dikirim langsung dari job runner.

Flow:

```text
job completed
↓
create webhook delivery pending
↓
webhook worker mengirim payload
↓
status delivered / retrying / failed
```

Status delivery:

```text
pending
processing
delivered
retrying
failed
```

Header webhook:

```http
X-Twitter-Engine-Event
X-Twitter-Engine-Job-Id
X-Twitter-Engine-Delivery-Id
X-Twitter-Engine-Timestamp
X-Twitter-Engine-Signature
```

Signature:

```text
HMAC_SHA256(timestamp + "." + raw_body, webhook_secret)
```

---

## 7. API Key Client

Setiap client punya API key.

Simpan di database sebagai hash, bukan plaintext:

```text
api_key_hash
```

Header request:

```http
X-API-Key: tw_client_xxxxx
```

Client config:

```json
{
  "client_uid": "dev-twitter-client",
  "scopes": ["ACTORS:RUN", "JOBS:READ", "WEBHOOKS:RECEIVE"],
  "rate_limit_per_minute": 30,
  "max_jobs_per_hour": 100,
  "max_concurrent_jobs": 2
}
```

---

## 8. Rate Limit

Limiter yang diperlukan:

```text
client rate limit per minute
client max jobs per hour
client max concurrent jobs
actor min gap seconds
actor max concurrent
cache ttl per actor
```

---

## 9. Progress Tracking

Setiap job punya progress:

```json
{
  "current": 20,
  "total": 50,
  "percentage": 40,
  "message": "Scraped 20 of 50 tweets"
}
```

---

## 10. Audit Log

Audit log mencatat aktivitas penting:

```text
actor run
job retry
job cancel
client created
webhook retry
rate limit hit
admin action
```


---

# Init Schema Twitter Actor Engine ke Docker PostgreSQL

Dokumen ini dibuat untuk kondisi Anda sekarang:

- Docker container PostgreSQL sudah ada.
- Nama container terlihat di Docker Desktop: `aimos-postgres`.
- Port PostgreSQL terlihat: `5432:5432`.
- Database yang akan dipakai sudah ada: `twitter`.
- User PostgreSQL yang terlihat di pgAdmin: `postgres`.

Target schema ini adalah membuat table untuk **Twitter/X Actor Job Engine** seperti Apify:

```text
actor registry
client API key
job queue status
raw result
mapped result
webhook endpoint
webhook delivery outbox
scraper account metadata
audit log
```

> Schema ini tidak menghapus table lama. Semua table memakai prefix `twitter_`.

---

## 1. Struktur file yang harus dibuat di project

Di folder project `tweeter-actor`, buat folder:

```cmd
mkdir db
```

Lalu simpan file SQL ini:

```text
db\init_twitter_actor_schema.sql
```

Kalau Anda download file SQL dari ChatGPT, taruh file-nya ke:

```text
C:\Users\...\tweeter-actor\db\init_twitter_actor_schema.sql
```

---

## 2. Pastikan container PostgreSQL hidup

Cek container:

```cmd
docker ps
```

Cari container:

```text
aimos-postgres
```

Kalau belum running, jalankan dari Docker Desktop dengan tombol start, atau pakai:

```cmd
docker start aimos-postgres
```

---

## 3. Pastikan database `twitter` ada

Jalankan:

```cmd
docker exec -it aimos-postgres psql -U postgres -l
```

Pastikan ada database:

```text
twitter
```

Kalau database belum ada, buat dengan command:

```cmd
docker exec -it aimos-postgres psql -U postgres -c "CREATE DATABASE twitter;"
```

Kalau database sudah ada, jangan buat ulang.

---

## 4. Jalankan init schema langsung ke database `twitter`

Masuk ke folder project:

```cmd
cd C:\Users\NAMA_USER_ANDA\tweeter-actor
```

Copy file SQL ke dalam container:

```cmd
docker cp db\init_twitter_actor_schema.sql aimos-postgres:/tmp/init_twitter_actor_schema.sql
```

Eksekusi schema ke database `twitter`:

```cmd
docker exec -it aimos-postgres psql -U postgres -d twitter -f /tmp/init_twitter_actor_schema.sql
```

Kalau berhasil, output akan menampilkan banyak:

```text
CREATE TABLE
CREATE INDEX
INSERT 0 ...
COMMIT
```

Kalau table sudah pernah dibuat, biasanya output menjadi:

```text
CREATE TABLE
NOTICE: relation already exists, skipping
```

Itu aman karena schema ini idempotent.

---

## 5. Cara alternatif: jalankan langsung tanpa docker cp

Dari CMD di folder project:

```cmd
type db\init_twitter_actor_schema.sql | docker exec -i aimos-postgres psql -U postgres -d twitter
```

Gunakan cara ini kalau Anda tidak mau copy file ke container.

---

## 6. Verifikasi table sudah masuk

Cek semua table Twitter:

```cmd
docker exec -it aimos-postgres psql -U postgres -d twitter -c "\dt public.twitter_*"
```

Harus muncul table seperti:

```text
twitter_clients
twitter_actors
twitter_jobs
twitter_job_raw_results
twitter_job_results
twitter_webhook_endpoints
twitter_webhook_deliveries
twitter_scraper_accounts
twitter_audit_logs
```

Cek actor yang sudah otomatis di-seed:

```cmd
docker exec -it aimos-postgres psql -U postgres -d twitter -c "SELECT actor_id, recommended_mode, is_active FROM twitter_actors ORDER BY actor_id;"
```

Harus muncul actor seperti:

```text
twitter_search_tweets
twitter_profile
twitter_tweet_detail
twitter_tweet_replies
twitter_user_tweets
twitter_user_media
twitter_followers
twitter_following
twitter_retweeters
twitter_trends
```

Cek client default:

```cmd
docker exec -it aimos-postgres psql -U postgres -d twitter -c "SELECT client_uid, name, scopes, max_jobs_per_hour, max_concurrent_jobs FROM twitter_clients;"
```

---

## 7. Connection string untuk project FastAPI

Karena PostgreSQL Anda berjalan di Docker dan port host adalah `5432`, maka `.env` di project FastAPI bisa memakai:

```env
DATABASE_URL=postgresql+asyncpg://postgres:POSTGRES_PASSWORD_ANDA@localhost:5432/twitter
```

Kalau password container Anda sama seperti project AIMOS lama, gunakan password yang sama.

Contoh kalau password Anda `postgres`:

```env
DATABASE_URL=postgresql+asyncpg://postgres:postgres@localhost:5432/twitter
```

Untuk `psql` dari host bisa pakai:

```cmd
psql -h localhost -p 5432 -U postgres -d twitter
```

Tapi kalau `psql` tidak terinstall di Windows, cukup gunakan `docker exec` seperti langkah di atas.

---

## 8. Table yang dibuat

### 8.1 `twitter_clients`

Menyimpan client/public API consumer.

Fungsi:

```text
API key client
scope akses
rate limit per menit
max jobs per jam
max concurrent jobs
status aktif/nonaktif
```

### 8.2 `twitter_actors`

Menyimpan actor catalog.

Fungsi:

```text
daftar actor
input schema
output schema
allowed fields
recommended mode sync/async
rate limit actor
cache TTL
```

### 8.3 `twitter_jobs`

Menyimpan job lifecycle.

Status:

```text
queued
running
completed
failed
cancelled
expired
```

Fungsi:

```text
job_id
actor_id
mode
params
requested fields
callback_url
progress
error
retry
timestamps
```

### 8.4 `twitter_job_raw_results`

Menyimpan hasil mentah dari `twscrape`.

Fungsi:

```text
raw JSONB
aman kalau mapper belum lengkap
bisa debug response asli
```

### 8.5 `twitter_job_results`

Menyimpan hasil yang sudah dinormalisasi dan difilter sesuai `fields`.

Fungsi:

```text
result yang dikirim ke client/dashboard
lebih ringan daripada raw
```

### 8.6 `twitter_webhook_endpoints`

Menyimpan endpoint webhook client.

Fungsi:

```text
URL webhook
secret terenkripsi
event yang di-subscribe
status verified
```

### 8.7 `twitter_webhook_deliveries`

Webhook outbox.

Fungsi:

```text
delivery queue
attempt count
retry schedule
status delivered/retrying/failed
response body
error message
```

### 8.8 `twitter_scraper_accounts`

Metadata akun scraper.

Catatan penting:

```text
twscrape tetap menyimpan session utama di SQLite:
data/twitter_accounts.db
```

Table ini hanya untuk tracking metadata akun, bukan menyimpan cookie mentah.

### 8.9 `twitter_audit_logs`

Menyimpan log aktivitas penting.

Fungsi:

```text
actor run
job retry
job cancel
client created
webhook retry
rate limit hit
```

---

## 9. Query testing manual di pgAdmin

Di pgAdmin, pilih database:

```text
twitter
```

Buka Query Tool, lalu jalankan:

```sql
SELECT actor_id, name, recommended_mode, max_limit, is_active
FROM twitter_actors
ORDER BY actor_id;
```

Cek table:

```sql
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name LIKE 'twitter_%'
ORDER BY table_name;
```

Cek job kosong:

```sql
SELECT *
FROM twitter_jobs
ORDER BY created_at DESC
LIMIT 10;
```

---

## 10. Kalau error yang mungkin muncul

### Error: container tidak ditemukan

```text
No such container: aimos-postgres
```

Solusi:

```cmd
docker ps -a
```

Cari nama container PostgreSQL yang benar, lalu ganti `aimos-postgres` di semua command.

---

### Error: database twitter tidak ada

```text
FATAL: database "twitter" does not exist
```

Solusi:

```cmd
docker exec -it aimos-postgres psql -U postgres -c "CREATE DATABASE twitter;"
```

Lalu jalankan ulang schema.

---

### Error: password authentication failed

Kalau pakai `docker exec` biasanya tidak perlu password karena masuk langsung dari container. Kalau tetap error, berarti konfigurasi container berbeda.

Cek user:

```cmd
docker exec -it aimos-postgres psql -U postgres -c "\du"
```

---

### Error: relation already exists

Ini aman kalau muncul dalam bentuk notice:

```text
NOTICE: relation "twitter_jobs" already exists, skipping
```

Artinya table sudah ada dan tidak dibuat ulang.

---

## 11. Command ringkas dari awal

```cmd
cd C:\Users\NAMA_USER_ANDA\tweeter-actor

mkdir db

docker ps

docker exec -it aimos-postgres psql -U postgres -l

docker cp db\init_twitter_actor_schema.sql aimos-postgres:/tmp/init_twitter_actor_schema.sql

docker exec -it aimos-postgres psql -U postgres -d twitter -f /tmp/init_twitter_actor_schema.sql

docker exec -it aimos-postgres psql -U postgres -d twitter -c "\dt public.twitter_*"

docker exec -it aimos-postgres psql -U postgres -d twitter -c "SELECT actor_id, recommended_mode, is_active FROM twitter_actors ORDER BY actor_id;"
```

---

## 12. Langkah setelah schema berhasil

Setelah schema masuk ke database `twitter`, lanjutkan implementasi backend:

```text
1. Buat database.py connection pakai DATABASE_URL
2. Buat model SQLAlchemy untuk table twitter_*
3. Buat repository job/client/actor/result
4. Buat endpoint GET /api/v1/public/twitter/actors
5. Buat endpoint POST /api/v1/public/twitter/actors/run
6. Buat job runner sync dulu
7. Baru tambah Redis + Celery worker async
8. Baru tambah webhook outbox
```

Jangan langsung semua dibuat. Mulai dari actor registry dan job sync dulu, baru queue async.


---

# 04 — API Endpoints Twitter/X Actor Engine

Dokumen ini berisi rancangan endpoint untuk project `tweeter-actor`.

---

## 1. Public Client API

Endpoint ini dipakai oleh dashboard/client.

```text
GET  /api/v1/public/twitter/actors
GET  /api/v1/public/twitter/actors/{actor_id}
POST /api/v1/public/twitter/actors/run

GET  /api/v1/public/twitter/jobs
GET  /api/v1/public/twitter/jobs/{job_id}
GET  /api/v1/public/twitter/jobs/{job_id}/result
POST /api/v1/public/twitter/jobs/{job_id}/retry
POST /api/v1/public/twitter/jobs/{job_id}/cancel
```

---

## 2. Admin API

Endpoint ini dipakai oleh local dashboard/admin.

```text
GET  /api/v1/admin/twitter/clients
POST /api/v1/admin/twitter/clients
GET  /api/v1/admin/twitter/clients/{client_id}
PATCH /api/v1/admin/twitter/clients/{client_id}
POST /api/v1/admin/twitter/clients/{client_id}/rotate-api-key

GET  /api/v1/admin/twitter/jobs
GET  /api/v1/admin/twitter/jobs/{job_id}
POST /api/v1/admin/twitter/jobs/{job_id}/retry
POST /api/v1/admin/twitter/jobs/{job_id}/cancel

GET  /api/v1/admin/twitter/webhook-deliveries
GET  /api/v1/admin/twitter/webhook-deliveries/{delivery_id}
POST /api/v1/admin/twitter/webhook-deliveries/{delivery_id}/retry

GET  /api/v1/admin/twitter/actors
PATCH /api/v1/admin/twitter/actors/{actor_id}

GET  /api/v1/admin/twitter/audit-logs
```

---

## 3. Internal API

Endpoint ini hanya untuk internal/debugging.

```text
POST /api/v1/twitter/search
POST /api/v1/twitter/profile
POST /api/v1/twitter/tweet/detail
POST /api/v1/twitter/tweet/replies
POST /api/v1/twitter/tweet/thread
GET  /api/v1/twitter/user/{username}/tweets
GET  /api/v1/twitter/user/{username}/media
```

---

## 4. Contoh Request Run Actor

```http
POST /api/v1/public/twitter/actors/run
X-API-Key: tw_client_xxxxx
Content-Type: application/json
```

Body:

```json
{
  "actor": "twitter_search_tweets",
  "mode": "async",
  "params": {
    "keyword": "prabowo",
    "lang": "id",
    "limit": 50,
    "product": "Latest"
  },
  "fields": [
    "tweet_id",
    "url",
    "content",
    "author.username",
    "stats.like_count",
    "stats.reply_count",
    "created_at",
    "scraped_at"
  ],
  "callback_url": "https://client-domain.com/webhooks/twitter-engine"
}
```

Response:

```json
{
  "success": true,
  "message": "Twitter actor job queued successfully",
  "data": {
    "job_id": "twitter_job_20260702_abc123",
    "actor": "twitter_search_tweets",
    "mode": "async",
    "status": "queued"
  }
}
```

---

## 5. Contoh Response Job Status

```json
{
  "success": true,
  "data": {
    "job_id": "twitter_job_20260702_abc123",
    "actor": "twitter_search_tweets",
    "mode": "async",
    "status": "running",
    "progress": {
      "current": 20,
      "total": 50,
      "percentage": 40,
      "message": "Scraped 20 of 50 tweets"
    },
    "total_items": 20
  }
}
```

---

## 6. Contoh Response Job Result

```json
{
  "success": true,
  "data": {
    "job_id": "twitter_job_20260702_abc123",
    "actor": "twitter_search_tweets",
    "status": "completed",
    "total_items": 2,
    "items": [
      {
        "tweet_id": "123",
        "content": "isi tweet",
        "author": {
          "username": "user1"
        },
        "stats": {
          "like_count": 100,
          "reply_count": 10
        }
      }
    ]
  }
}
```


---

# 05 — Implementation Roadmap Twitter/X Actor Engine

Urutan ini dibuat supaya implementasi tidak berantakan. Jangan langsung membuat semua fitur sekaligus.

---

## Tahap 1 — Internal Scraper Stabil

Checklist:

```text
[ ] twscrape sudah bisa add_cookie
[ ] CLI search berhasil
[ ] Python API search berhasil
[ ] Internal endpoint search berhasil
[ ] Internal endpoint profile berhasil
[ ] Internal endpoint replies berhasil
[ ] Internal endpoint user_tweets berhasil
```

Actor minimal:

```text
twitter_search_tweets
twitter_profile
twitter_tweet_replies
twitter_user_tweets
```

---

## Tahap 2 — Database Schema

Checklist:

```text
[ ] Jalankan init_twitter_actor_schema.sql ke database twitter
[ ] Verifikasi twitter_clients
[ ] Verifikasi twitter_actors
[ ] Verifikasi twitter_jobs
[ ] Verifikasi twitter_job_results
[ ] Verifikasi twitter_webhook_deliveries
```

Command verifikasi:

```cmd
docker exec -it aimos-postgres psql -U postgres -d twitter -c "\dt public.twitter_*"
```

---

## Tahap 3 — Actor Registry

Checklist:

```text
[ ] Buat actor registry
[ ] Buat actor input schema
[ ] Buat actor base class
[ ] Buat actor search_tweets
[ ] Buat actor profile
[ ] Buat actor replies
[ ] Buat endpoint GET /actors
```

---

## Tahap 4 — Public Actor Run Sync

Checklist:

```text
[ ] API key auth sederhana
[ ] POST /actors/run
[ ] Validate actor
[ ] Validate params
[ ] Create job
[ ] Run actor sync
[ ] Save raw result
[ ] Save mapped result
[ ] Return result
```

Target tahap ini:

```text
twitter_profile mode sync berhasil
twitter_tweet_detail mode sync berhasil
```

---

## Tahap 5 — Queue Async

Checklist:

```text
[ ] Install Redis
[ ] Install Celery
[ ] Buat celery_app.py
[ ] Buat twitter_worker.py
[ ] Push job_id ke queue
[ ] Worker ambil job
[ ] Worker update status running
[ ] Worker save result
[ ] Worker update status completed / failed
```

Target tahap ini:

```text
twitter_search_tweets mode async berhasil
twitter_tweet_replies mode async berhasil
twitter_user_tweets mode async berhasil
```

---

## Tahap 6 — Result Mapper

Checklist:

```text
[ ] Normalizer tweet
[ ] Normalizer profile
[ ] Normalizer reply
[ ] Field selector
[ ] Save raw JSONB
[ ] Save mapped JSONB
```

---

## Tahap 7 — Webhook Outbox

Checklist:

```text
[ ] Buat webhook endpoint table
[ ] Buat webhook delivery table
[ ] Buat signer HMAC
[ ] Buat webhook worker
[ ] Buat retry logic
[ ] Buat endpoint admin retry delivery
```

---

## Tahap 8 — Limiter

Checklist:

```text
[ ] Client rate limit
[ ] Max jobs per hour
[ ] Max concurrent jobs
[ ] Actor min gap
[ ] Actor max concurrent
[ ] Cache per actor params
```

---

## Tahap 9 — Admin Dashboard

Checklist:

```text
[ ] List clients
[ ] Issue API key
[ ] List actors
[ ] List jobs
[ ] Detail job
[ ] Retry job
[ ] Cancel job
[ ] List webhook deliveries
[ ] Retry webhook delivery
[ ] Audit logs
```

---

## Minimum Viable Professional Version

Untuk versi awal yang sudah terlihat profesional, cukup buat:

```text
1. Actor registry
2. POST /api/v1/public/twitter/actors/run
3. GET /api/v1/public/twitter/jobs/{job_id}
4. GET /api/v1/public/twitter/jobs/{job_id}/result
5. Job table
6. Result table
7. Redis + Celery worker
8. Webhook delivery sederhana
9. API key client
10. Rate limit basic per client
```

