# 03 — Docker Init PostgreSQL Instagram

## 1. Jika ingin memakai PostgreSQL container baru

Gunakan file:

```text
docker/docker-compose.instagram-db.yml
```

Jalankan:

```powershell
docker compose -f .\docker\docker-compose.instagram-db.yml up -d
```

Service:

```text
instagram-postgres
instagram-redis
```

Port:

```text
PostgreSQL container: 5433 -> 5432
Redis container     : 6380 -> 6379
```

Connection string:

```env
DATABASE_URL="postgresql+asyncpg://postgres:postgres@localhost:5433/instagram"
REDIS_URL="redis://localhost:6380/0"
```

---

## 2. Jika database `instagram` sudah ada di PostgreSQL yang sama

Dari PowerShell, jalankan:

```powershell
Get-Content .\sql\001_init_instagram_schema.sql | docker exec -i <NAMA_CONTAINER_POSTGRES> psql -U postgres -d instagram
```

Cek container:

```powershell
docker ps
```

Contoh:

```powershell
Get-Content .\sql\001_init_instagram_schema.sql | docker exec -i localdb psql -U postgres -d instagram
```

---

## 3. Jika PostgreSQL berjalan lokal, bukan Docker

Jalankan:

```powershell
psql -U postgres -d instagram -f .\sql\001_init_instagram_schema.sql
```

Jika `psql` belum dikenal di Windows, gunakan pgAdmin Query Tool dan paste isi file:

```text
sql/001_init_instagram_schema.sql
```

---

## 4. Validasi table berhasil dibuat

Jalankan di pgAdmin:

```sql
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name LIKE 'instagram_%'
ORDER BY table_name;
```

Harus muncul:

```text
instagram_actor_catalog
instagram_admin_audit_logs
instagram_api_clients
instagram_limiter_state
instagram_public_api_logs
instagram_scrape_jobs
instagram_scrape_results
instagram_session_accounts
instagram_webhook_deliveries
instagram_webhook_endpoints
```

Validasi actor:

```sql
SELECT actor_id, canonical_actor_id, category, status
FROM instagram_actor_catalog
ORDER BY id;
```
