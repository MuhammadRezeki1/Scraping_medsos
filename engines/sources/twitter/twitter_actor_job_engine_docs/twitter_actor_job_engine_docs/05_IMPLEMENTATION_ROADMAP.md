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
