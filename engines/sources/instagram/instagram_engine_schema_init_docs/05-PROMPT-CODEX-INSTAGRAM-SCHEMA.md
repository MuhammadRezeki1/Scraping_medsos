# 05 — Prompt Codex/Antigravity Instagram Schema dan Init Docker

Gunakan prompt ini di project:

```text
instagram-fastapi-template
```

---

## Prompt

```text
Saya ingin membuat Instagram Engine baru sebagai project terpisah dari TikTok Engine.

Project target:
instagram-fastapi-template

Database target:
instagram

Saya sudah membuat database instagram di PostgreSQL/pgAdmin. Tolong implementasikan schema, repository, migration/init docker, dan struktur awal backend berdasarkan referensi TikTok Engine yang sudah ada, tetapi semua prefix harus instagram_ dan tidak boleh memakai tabel tiktok_.

Requirement database:
1. Tambahkan migration SQL untuk membuat tabel:
   - instagram_api_clients
   - instagram_webhook_endpoints
   - instagram_actor_catalog
   - instagram_scrape_jobs
   - instagram_scrape_results
   - instagram_webhook_deliveries
   - instagram_public_api_logs
   - instagram_session_accounts
   - instagram_limiter_state
   - instagram_admin_audit_logs

2. Tambahkan indexes, constraints, foreign keys, updated_at trigger.

3. Seed actor catalog:
   - profile_summary
   - profile_posts
   - post_stats
   - post_comments
   - post_likes
   - reels_stats
   - hashtag_search
   - keyword_search
   - profile_detail alias profile_summary
   - post_detail alias post_stats

4. Tambahkan docker compose untuk PostgreSQL + Redis Instagram:
   - service instagram-postgres
   - service instagram-redis
   - database instagram
   - mount sql/001_init_instagram_schema.sql ke /docker-entrypoint-initdb.d/

5. Tambahkan command runbook:
   - docker compose up
   - apply SQL ke database existing via docker exec psql
   - validate tables

6. Buat SQLAlchemy models sesuai tabel.

7. Buat repositories:
   - instagram_clients.py
   - instagram_webhooks.py
   - instagram_jobs.py
   - instagram_results.py
   - instagram_deliveries.py
   - instagram_sessions.py
   - instagram_limiter.py

8. Buat endpoint admin Instagram:
   - POST /api/v1/admin/instagram/clients
   - GET /api/v1/admin/instagram/clients
   - GET /api/v1/admin/instagram/clients/{client_uid}
   - POST /api/v1/admin/instagram/clients/{client_uid}/webhook-endpoints
   - POST /api/v1/admin/instagram/webhook-endpoints/{endpoint_uid}/verify
   - POST /api/v1/admin/instagram/clients/{client_uid}/credentials
   - GET /api/v1/admin/instagram/jobs
   - GET /api/v1/admin/instagram/webhook-deliveries
   - POST /api/v1/admin/instagram/webhook-deliveries/{delivery_uid}/retry

9. Buat endpoint public Instagram:
   - GET /api/v1/public/instagram/actors
   - POST /api/v1/public/instagram/actors/run
   - GET /api/v1/public/instagram/jobs
   - GET /api/v1/public/instagram/jobs/{job_id}
   - GET /api/v1/public/instagram/jobs/{job_id}/result

10. Pastikan credential menggunakan:
    - INSTAGRAM_PUBLIC_ADMIN_KEY
    - INSTAGRAM_ENGINE_API_KEY untuk client
    - INSTAGRAM_WEBHOOK_SECRET untuk receiver
    - INSTAGRAM_WEBHOOK_ENDPOINT_ID untuk run actor

11. Jangan campur dengan tiktok_* table, route, env, atau model.
12. Instagram Engine harus bisa berjalan sendiri di port 8100.
13. Database URL harus mengarah ke database instagram.
14. Redis boleh pakai db terpisah dari TikTok.
15. Semua response API pakai format success/message/data/error/meta yang konsisten seperti TikTok Engine.
```
