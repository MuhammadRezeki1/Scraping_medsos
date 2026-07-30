# 01 — Struktur Project Instagram Engine

Project target:

```text
instagram-fastapi-template
```

Project ini harus berdiri sendiri, bukan dicampur ke TikTok Engine.

---

## 1. Struktur folder yang disarankan

```text
instagram-fastapi-template/
├── app/
│   ├── api/
│   │   └── v1/
│   │       ├── endpoints/
│   │       │   ├── instagram_public.py
│   │       │   ├── instagram_admin.py
│   │       │   └── health.py
│   │       └── router.py
│   │
│   ├── application/
│   │   └── instagram/
│   │       ├── actors.py
│   │       ├── public_api.py
│   │       ├── admin_api.py
│   │       ├── credentials.py
│   │       ├── webhook_delivery.py
│   │       ├── limiter.py
│   │       ├── cache.py
│   │       ├── circuit_breaker.py
│   │       └── sessions.py
│   │
│   ├── infrastructure/
│   │   ├── database.py
│   │   ├── repositories/
│   │   │   ├── instagram_clients.py
│   │   │   ├── instagram_webhooks.py
│   │   │   ├── instagram_jobs.py
│   │   │   ├── instagram_results.py
│   │   │   ├── instagram_deliveries.py
│   │   │   ├── instagram_sessions.py
│   │   │   └── instagram_limiter.py
│   │   └── redis/
│   │       └── locks.py
│   │
│   ├── models/
│   │   ├── instagram_client.py
│   │   ├── instagram_webhook_endpoint.py
│   │   ├── instagram_actor_catalog.py
│   │   ├── instagram_scrape_job.py
│   │   ├── instagram_scrape_result.py
│   │   ├── instagram_webhook_delivery.py
│   │   ├── instagram_session_account.py
│   │   └── instagram_limiter_state.py
│   │
│   ├── schemas/
│   │   └── instagram/
│   │       ├── public.py
│   │       ├── admin.py
│   │       ├── jobs.py
│   │       └── webhooks.py
│   │
│   ├── scraping/
│   │   └── instagram/
│   │       ├── engine.py
│   │       ├── profile.py
│   │       ├── posts.py
│   │       ├── comments.py
│   │       ├── likes.py
│   │       ├── reels.py
│   │       ├── search.py
│   │       └── session_cookie.py
│   │
│   ├── worker/
│   │   ├── celery_app.py
│   │   └── tasks.py
│   │
│   ├── core/
│   │   ├── config.py
│   │   ├── security.py
│   │   └── crypto.py
│   │
│   └── main.py
│
├── migrations/
│   └── 001_init_instagram_schema.sql
│
├── docker-compose.yml
├── Dockerfile
├── requirements.txt
├── .env
└── README.md
```

---

## 2. Endpoint yang harus ada

Public Instagram:

```text
GET  /api/v1/public/instagram/actors
POST /api/v1/public/instagram/actors/run
GET  /api/v1/public/instagram/jobs
GET  /api/v1/public/instagram/jobs/{job_id}
GET  /api/v1/public/instagram/jobs/{job_id}/result
```

Admin Instagram:

```text
POST /api/v1/admin/instagram/clients
GET  /api/v1/admin/instagram/clients
GET  /api/v1/admin/instagram/clients/{client_uid}
POST /api/v1/admin/instagram/clients/{client_uid}/webhook-endpoints
POST /api/v1/admin/instagram/webhook-endpoints/{endpoint_uid}/verify
POST /api/v1/admin/instagram/clients/{client_uid}/credentials
GET  /api/v1/admin/instagram/jobs
GET  /api/v1/admin/instagram/webhook-deliveries
POST /api/v1/admin/instagram/webhook-deliveries/{delivery_uid}/retry
```

---

## 3. Actor Instagram awal

```text
profile_summary
profile_posts
post_stats
post_comments
post_likes
reels_stats
hashtag_search
keyword_search
profile_detail  -> alias profile_summary
post_detail     -> alias post_stats
```

---

## 4. Queue

Queue yang disarankan:

```text
instagram_public
→ menjalankan actor scraping Instagram

instagram_webhooks
→ mengirim webhook ke result-instagram
```

---

## 5. Port lokal

```text
Instagram Engine        http://127.0.0.1:8100
Instagram Super Admin   http://127.0.0.1:5183
result-instagram API    http://127.0.0.1:3011
result-instagram UI     http://127.0.0.1:5184
```
