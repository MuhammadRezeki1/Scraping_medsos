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
