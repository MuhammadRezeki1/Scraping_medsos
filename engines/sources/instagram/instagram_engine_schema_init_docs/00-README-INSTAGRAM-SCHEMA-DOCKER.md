# Instagram Engine — Database Schema dan Docker Init

Dokumen ini untuk project baru:

```text
instagram-fastapi-template
```

Kondisi kamu sekarang: database `instagram` sudah dibuat di pgAdmin. Langkah berikutnya adalah membuat table, index, trigger, seed actor catalog, dan konfigurasi docker agar schema bisa di-init otomatis.

---

## 1. Tujuan schema

Schema ini mengikuti konsep yang sudah kamu buat di TikTok Engine, tetapi dipisah total untuk Instagram.

TikTok tetap:

```text
Database: tiktok
Tables  : tiktok_api_clients, tiktok_scrape_jobs, ...
```

Instagram baru:

```text
Database: instagram
Tables  : instagram_api_clients, instagram_scrape_jobs, ...
```

Jadi tidak dicampur satu folder atau satu database logic.

---

## 2. Struktur file yang dibuat

```text
instagram_engine_schema_init_docs/
├── 00-README-INSTAGRAM-SCHEMA-DOCKER.md
├── 01-STRUKTUR-PROJECT-INSTAGRAM-ENGINE.md
├── 02-DATABASE-TABLE-DESIGN.md
├── 03-DOCKER-INIT-POSTGRES.md
├── 04-ENV-INSTAGRAM-ENGINE.md
├── 05-PROMPT-CODEX-INSTAGRAM-SCHEMA.md
├── docker/
│   └── docker-compose.instagram-db.yml
└── sql/
    └── 001_init_instagram_schema.sql
```

---

## 3. Cara paling cepat menjalankan schema ke database `instagram`

Jika kamu sudah punya PostgreSQL container yang sedang jalan dan database `instagram` sudah ada, jalankan dari PowerShell:

```powershell
Get-Content .\sql\001_init_instagram_schema.sql | docker exec -i <NAMA_CONTAINER_POSTGRES> psql -U postgres -d instagram
```

Contoh jika container kamu bernama `postgres`:

```powershell
Get-Content .\sql\001_init_instagram_schema.sql | docker exec -i postgres psql -U postgres -d instagram
```

Contoh jika container kamu bernama `localdb`:

```powershell
Get-Content .\sql\001_init_instagram_schema.sql | docker exec -i localdb psql -U postgres -d instagram
```

Untuk cek nama container:

```powershell
docker ps
```

---

## 4. Cara init dari Docker Compose baru

Kalau kamu ingin database Instagram berdiri sendiri, gunakan:

```text
docker/docker-compose.instagram-db.yml
```

Jalankan dari folder dokumen ini:

```powershell
docker compose -f .\docker\docker-compose.instagram-db.yml up -d
```

Catatan penting:

```text
File init di /docker-entrypoint-initdb.d hanya berjalan saat volume PostgreSQL masih kosong.
Kalau volume sudah pernah dibuat, script init tidak akan otomatis jalan lagi.
```

Jika ingin mengulang dari nol:

```powershell
docker compose -f .\docker\docker-compose.instagram-db.yml down -v
docker compose -f .\docker\docker-compose.instagram-db.yml up -d
```

---

## 5. Tabel utama yang dibuat

```text
instagram_api_clients
instagram_webhook_endpoints
instagram_actor_catalog
instagram_scrape_jobs
instagram_scrape_results
instagram_webhook_deliveries
instagram_public_api_logs
instagram_session_accounts
instagram_limiter_state
instagram_admin_audit_logs
```

---

## 6. Urutan implementasi di project Instagram Engine

```text
1. Buat database instagram.
2. Jalankan sql/001_init_instagram_schema.sql.
3. Update .env Instagram Engine.
4. Buat repository untuk setiap table.
5. Buat admin endpoint:
   - create client
   - add webhook endpoint
   - verify endpoint
   - issue credentials
6. Buat public endpoint:
   - actor catalog
   - run actor
   - job status
   - job result
7. Buat queue worker:
   - instagram_public worker
   - instagram_webhooks worker
8. Buat limiter:
   - global limiter
   - client limiter
   - actor limiter
9. Buat result-instagram dashboard.
```
