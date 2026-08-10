# Deployment VPS O.M.E.G.A

Dokumen ini adalah prosedur deployment untuk monorepo pada VPS Linux. Compose yang benar untuk core stack adalah `infrastructure/docker-compose.yml`; `compose.yml` di root adalah agregasi lingkungan pengembangan dan engine tambahan.

## Prasyarat

- Ubuntu 22.04/24.04 atau distribusi Linux setara.
- Git, Docker Engine, dan Docker Compose plugin.
- DNS/domain dan reverse proxy atau Cloudflare Tunnel.
- Minimal 4 vCPU, RAM 8 GB, dan storage 80 GB untuk core stack plus engine aktif. Kapasitas aktual harus mengikuti System Monitor.

## Persiapan repository

```bash
git clone --recurse-submodules https://github.com/rezeki-ux/OMEGA.git
cd OMEGA
git submodule update --init --recursive
cp .env.example .env
```

Isi `.env` dengan secret produksi yang baru. Jangan memakai password seed atau secret dari mesin pengembangan. Variabel minimum mencakup PostgreSQL, RabbitMQ, `DATABASE_URL`, `JWT_SECRET`, `ENGINE_ORCHESTRATOR_INTERNAL_KEY`, `WEB_ORIGIN`, URL engine, dan kredensial provider AI. Jalankan pemeriksaan tanpa mencetak nilai secret:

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
docker compose --env-file .env -f infrastructure/docker-compose.yml up -d
```

Jangan menjalankan `prisma migrate reset`, `docker compose down -v`, atau menghapus volume pada server produksi.

## Rollback

Catat commit sebelum update. Jika aplikasi gagal setelah update, checkout commit stabil, build ulang image, dan jalankan `up -d`. Migration database harus dibuat backward-compatible; pemulihan database menggunakan backup, bukan migration reset.

## Catatan `.env` dan dataset seed

Repository saat ini tidak dapat dibaca melalui GitHub API publik, konsisten dengan repository privat. `.env` sudah terlacak secara historis. Untuk VPS tetap buat secret baru dan batasi akses repository. `apps/api/prisma/dataset-snapshot.seed.json` adalah snapshot data untuk bootstrap; perbarui dengan `pnpm db:seed:export` hanya dari database yang memang diizinkan untuk didistribusikan.
