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
