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
