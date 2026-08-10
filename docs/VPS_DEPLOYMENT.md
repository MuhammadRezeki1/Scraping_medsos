# Deployment VPS O.M.E.G.A

Dokumen ini adalah prosedur deployment untuk monorepo pada VPS Linux. Compose yang benar untuk core stack adalah `infrastructure/docker-compose.yml`; `compose.yml` di root adalah agregasi lingkungan pengembangan dan engine tambahan.

## Prasyarat

- Ubuntu 22.04/24.04 atau distribusi Linux setara.
- Git, Docker Engine, dan Docker Compose plugin.
- DNS/domain dan reverse proxy atau Cloudflare Tunnel.
- Minimal 4 vCPU, RAM 8 GB, dan storage 80 GB untuk core stack plus engine aktif. Kapasitas aktual harus mengikuti System Monitor.

## Persiapan repository

```bash
git clone --recurse-submodules https://github.com/ATIOSLab/Open-Source-Media-Extraction-Graph-Analytics-O.M.E.G.A-.git
cd Open-Source-Media-Extraction-Graph-Analytics-O.M.E.G.A-
git submodule update --init --recursive
```

Repository deployment menyertakan environment snapshot. Sebelum service dijalankan, periksa nilainya dan ganti seluruh secret untuk VPS tujuan. Jangan memakai password seed atau secret mesin lain sebagai secret produksi. Variabel minimum mencakup PostgreSQL, RabbitMQ, `DATABASE_URL`, `JWT_SECRET`, `ENGINE_ORCHESTRATOR_INTERNAL_KEY`, `WEB_ORIGIN`, URL engine, dan kredensial provider AI. Jalankan pemeriksaan tanpa mencetak nilai secret:

```bash
corepack enable
corepack prepare pnpm@11.15.1 --activate
pnpm install --frozen-lockfile
pnpm config:check
```

## Menjalankan core stack

```bash
docker compose --env-file .env -f infrastructure/docker-compose.yml build
docker compose --env-file .env -f infrastructure/docker-compose.yml up -d postgres redis rabbitmq engine-orchestrator
docker compose --env-file .env -f infrastructure/docker-compose.yml run --rm api pnpm --filter api db:deploy
docker compose --env-file .env -f infrastructure/docker-compose.yml run --rm api pnpm --filter api db:seed
docker compose --env-file .env -f infrastructure/docker-compose.yml up -d api web
```

`db:seed` wajib berhasil dengan exit code `0` sebelum API/Web dianggap siap.
Perintah tersebut membaca `apps/api/prisma/dataset-snapshot.seed.json` dan
mengimpor Dataset Center bersama role, workspace, user awal, registry engine,
serta konfigurasi sistem. Script memakai upsert untuk data utama dan aman
dijalankan kembali setelah `db:deploy`; jangan menggantinya dengan
`prisma migrate reset`.

Core API, database, Redis, RabbitMQ, dan Orchestrator hanya dipublikasikan ke loopback VPS. Hanya Web port 3000 yang perlu diteruskan oleh reverse proxy ke HTTPS.

## Engine scraping

Engine adalah service independen. Aktifkan hanya platform yang digunakan dan isi URL-nya di `.env`. Referensi per engine terdapat di `docs/SCRAPING_GUIDE.md` dan `docs/ENGINE_ACTOR_RUNTIME.md`. Jangan membuka port engine ke internet; hubungkan melalui network internal atau loopback.

## Verifikasi setelah deploy

```bash
docker compose --env-file .env -f infrastructure/docker-compose.yml ps
curl --fail http://127.0.0.1:3100/api/v1/health
curl --fail http://127.0.0.1:3000/login
docker compose --env-file .env -f infrastructure/docker-compose.yml logs --tail=100 api web engine-orchestrator
```

Login sebagai administrator, buka System Monitor, lalu pastikan database sehat, RabbitMQ connected, worker heartbeat aktif, dan snapshot CPU/RAM/storage memiliki waktu observasi terbaru.

## Update tanpa menghapus data

```bash
git fetch origin
git pull --ff-only origin main
git submodule update --init --recursive
docker compose --env-file .env -f infrastructure/docker-compose.yml build
docker compose --env-file .env -f infrastructure/docker-compose.yml run --rm api pnpm --filter api db:deploy
docker compose --env-file .env -f infrastructure/docker-compose.yml run --rm api pnpm --filter api db:seed
docker compose --env-file .env -f infrastructure/docker-compose.yml up -d
```

Jangan menjalankan `prisma migrate reset`, `docker compose down -v`, atau menghapus volume pada server produksi.

## Rollback

Catat commit sebelum update. Jika aplikasi gagal setelah update, checkout commit stabil, build ulang image, dan jalankan `up -d`. Migration database harus dibuat backward-compatible; pemulihan database menggunakan backup, bukan migration reset.

## Catatan `.env` dan dataset seed

`.env`, environment Web, dan dataset snapshot disertakan untuk kebutuhan deployment. Karena itu repository wajib diperlakukan sebagai repository privat, secret harus dirotasi untuk setiap lingkungan, dan akses anggota harus diaudit. `apps/api/prisma/dataset-snapshot.seed.json` adalah snapshot bootstrap yang dijalankan oleh `pnpm --filter api db:seed`; perbarui dengan `pnpm db:seed:export` hanya dari database yang memang diizinkan untuk didistribusikan.
