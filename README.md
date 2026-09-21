# O.M.E.G.A

O.M.E.G.A (Open-source Media Extraction & Graph Analytics) adalah platform intelligence untuk mengelola pengumpulan data media sosial, mengorkestrasi engine eksternal, menyimpan hasil ke database, lalu mengubah hasil itu menjadi monitoring, intelligence graph, dan analisis AI.

O.M.E.G.A bukan scraper tunggal. O.M.E.G.A adalah lapisan kontrol yang mengatur beberapa engine independen, antrean pekerjaan, normalisasi hasil, Dataset Center, Schedule Report, Analysis Workflow, dan Trending Topics melalui satu dashboard operasional.

## Gambaran Singkat

Alur kerjanya seperti ini:

1. User login ke Web O.M.E.G.A.
2. Web memanggil Core API.
3. Core API memvalidasi user, menyimpan data, dan membuat job laporan atau scraping.
4. Core API meneruskan permintaan ke Engine Orchestrator.
5. Engine Orchestrator menerjemahkan permintaan ke engine masing-masing platform.
6. Engine mengembalikan hasil mentah.
7. Core API menyimpan hasil, menjalankan analisis AI, lalu menampilkan laporan dan monitoring.

## Fitur Utama

- Login dan role-based access.
- Monitoring antrean dan hasil eksekusi job harian.
- Laporan scraping per platform dan per kata kunci.
- AI summary untuk merangkum hasil temuan.
- Dataset Center untuk posting, snapshot, komentar, dan keyword.
- Intelligence Graph per posting, per keyword, dan gabungan dataset.
- Analysis Workflow dan Trending Topics lintas platform.
- Manajemen session/credential untuk engine yang butuh login.
- Orkestrasi engine lintas platform.
- Dukungan deployment lokal maupun VPS.

## Arsitektur

```text
apps/web
  -> UI dashboard Next.js

apps/api
  -> Core API NestJS
  -> auth, laporan, monitoring, session, AI summary
  -> konek ke database dan engine orchestrator

services/engine-orchestrator
  -> jembatan HTTP yang stabil ke engine-platform
  -> validasi internal key
  -> translasi endpoint dan response

engines/sources/*
  -> source engine independen per platform

engines/wrappers/*-api
  -> wrapper tipis untuk engine yang perlu API boundary

packages/engine-contracts
  -> contract dan tipe data bersama
```

## Struktur Repo

```text
apps/       Web dan Core API
services/   Engine Orchestrator
engines/    Source engine dan wrapper
packages/   Shared contracts dan config
docs/       Dokumentasi teknis dan operasional
infrastructure/   Compose untuk stack lokal dan runtime
compose.yml  Entry point compose di root repo
```

## Komponen Sistem

### Web

Frontend utama berbasis Next.js. Web bertugas:

- menampilkan dashboard,
- menampilkan monitoring,
- mengelola laporan,
- menampilkan status job,
- mengirim request ke Core API.

### Core API

Backend utama berbasis NestJS. Core API bertanggung jawab untuk:

- autentikasi dan authorization,
- pengelolaan user dan role,
- laporan harian,
- penyimpanan hasil ke PostgreSQL,
- integrasi AI summary,
- dispatch job melalui queue,
- komunikasi ke Engine Orchestrator.

### Engine Orchestrator

Service ini adalah boundary stabil antara O.M.E.G.A dan engine eksternal. Fungsinya:

- menerima request internal dari Core API,
- menyalurkan request ke engine per platform,
- menerjemahkan endpoint dan response,
- menjaga integrasi tetap rapi walaupun engine source berbeda-beda.

### Engine Sources dan Wrappers

O.M.E.G.A memakai beberapa engine yang berjalan terpisah. Sebagiannya berasal dari source repo yang dipin sebagai submodule, sebagian lain dibungkus dengan wrapper tipis agar kontraknya konsisten.

Platform yang dikenal di repo ini:

- Twitter / X
- Instagram
- TikTok
- Facebook
- LinkedIn
- YouTube
- News

Tidak semua platform aktif di setiap deployment. Beberapa platform butuh session login atau credential khusus.

## Role Pengguna

### Administrator

- Mengelola pengguna dan role.
- Mengelola engine session.
- Mengelola API key integrasi.
- Mengakses seluruh monitoring dan laporan.

### Operator

- Menjalankan scraping dan laporan.
- Melihat hasil analisis.
- Mengelola investigasi dan schedule yang relevan.

### Analyst

- Menjalankan laporan dan analisis.
- Melihat hasil scraping dan AI summary.
- Fokus ke pekerjaan analisis, bukan administrasi engine.

### Viewer

- Akses baca saja.
- Fokus ke monitoring dan hasil yang sudah tersedia.

## Data Flow

### 1. Authentication

User login melalui Web. Core API memverifikasi kredensial dan mengembalikan sesi JWT.

### 2. Job Dispatch

Saat user menjalankan laporan atau scraping, Core API membuat job dan mengirim permintaan ke Engine Orchestrator.

### 3. Engine Execution

Engine Orchestrator meneruskan job ke engine platform yang sesuai. Engine memproses request dan mengembalikan data mentah.

### 4. Storage

Core API menyimpan job, hasil, status, dan metadata ke PostgreSQL. Redis dan RabbitMQ dipakai untuk cache dan queue internal.

### 5. AI Summary

Core API dapat memanggil provider AI untuk membuat ringkasan eksekutif, insight, dan narasi laporan.

## Stack Teknologi

- Next.js 16 untuk Web.
- NestJS 11 untuk Core API dan Engine Orchestrator.
- PostgreSQL untuk database utama.
- Redis untuk cache dan state ringan.
- RabbitMQ untuk queue dan dispatch job.
- Prisma untuk akses database.
- Docker dan Docker Compose untuk deployment.

## Konfigurasi AI

AI disimpan sebagai konfigurasi runtime, bukan hardcode di source.

Contoh konfigurasi:

```env
AI_API_BASE_URL=https://9router.netkrida.cloud/v1
AI_API_KEY=isi-api-key-provider
AI_MODEL=ChatabotMini
AI_ANALYSIS_CHUNK_CONCURRENCY=1
AI_ROUTER_PREFLIGHT_INTERVAL_MS=900000
AI_ROUTER_AUTO_CHECK_INTERVAL_MS=86400000
SCHEDULER_AI_ANALYSIS_ATTEMPTS=2
```

Kalau `AI_MODEL` dikosongkan, Core API akan mencoba membaca model yang tersedia dari provider. Jadi model tidak dikunci di source code.
Sebelum laporan memakai AI, Core API menyinkronkan daftar combo aktif secara otomatis. Route
yang gagal karena timeout atau gangguan sementara tetap tersedia untuk reconnect/retry, sedangkan
route dengan key ditolak atau kuota habis dinonaktifkan. Inferensi combo aktif juga diuji ulang
otomatis setiap 24 jam; combo sehat lain pada route yang sama menjadi failover.

## Setup Lokal

Prasyarat:

- Node.js 24+
- PNPM
- Docker Desktop / Docker Engine
- Git dengan submodule support

Clone repo bersama submodule:

```bash
git clone --recurse-submodules https://github.com/ATIOSLab/Open-Source-Media-Extraction-Graph-Analytics-O.M.E.G.A-.git
cd Open-Source-Media-Extraction-Graph-Analytics-O.M.E.G.A-
```

Kalau repo sudah terlanjur di-clone, jalankan:

```bash
git submodule update --init --recursive
```

Install dependency:

```bash
pnpm install
```

Copy file environment:

```powershell
Copy-Item .env.example .env
Copy-Item services\engine-orchestrator\.env.example services\engine-orchestrator\.env
```

Kalau kamu menjalankan engine source tertentu secara lokal, ikuti juga `*.env.example` yang ada di folder engine terkait.

Jalankan stack lokal:

```bash
pnpm dev:engines
pnpm dev:engine
pnpm dev:api
pnpm dev:web
```

Kalau ingin mode yang lebih aman terhadap port yang sudah terpakai:

```bash
pnpm start:local
```

### Reinstall Windows atau pindah komputer

GitHub hanya menyimpan source code. Database, `.env`, Docker volume, session
Instagram/TikTok, dan credential Cloudflare harus dicadangkan secara privat sebelum
Windows dihapus. Ikuti [Panduan Reinstall Windows](docs/WINDOWS_REINSTALL.md) untuk
daftar aplikasi, perintah backup, restore, build, dan pemeriksaan setelah instalasi.

## Publikasi Windows dengan Cloudflare Tunnel

Instalasi Windows saat ini mempublikasikan O.M.E.G.A melalui:

```text
https://asmorostudio.my.id -> http://127.0.0.1:3000
```

Hanya Web yang menjadi origin publik. Core API, Engine Orchestrator, database,
message broker, cache, dan scraping engines tetap berada di jaringan lokal.
`cloudflared` dipasang sebagai Windows Service dengan startup otomatis.

Contoh konfigurasi, langkah instalasi, pemeriksaan, dan catatan keamanan tersedia
di [Panduan Deploy Cloudflare Windows](docs/PANDUAN_DEPLOY_CLOUDFLARE_WINDOWS.md).

## Deploy ke VPS Tanpa Ngrok

### Menjalankan seluruh stack dari root Compose

[`compose.yml`](compose.yml) menjalankan Core API, Web, Redis, RabbitMQ,
Orchestrator, serta empat engine aktif: Instagram, TikTok, X/Twitter, dan News.
Compose ini tidak membuat container PostgreSQL. Isi satu `DATABASE_URL` di `.env`
yang dapat dijangkau dari container; Core API serta tabel internal engine memakai
database yang sama. Tabel engine diberi prefix `instagram_` dan `twitter_`.

```bash
cp .env.example .env
# isi DATABASE_URL dan seluruh secret/key pada .env
docker compose -f compose.yml config
docker compose -f compose.yml up -d --build
```

Untuk database yang berjalan pada host Docker gunakan `host.docker.internal`,
bukan `localhost`. Untuk Dokploy/managed PostgreSQL gunakan hostname internal
database tersebut. Pada deployment pertama atau saat ada migration baru, set
`RUN_MIGRATIONS=true`; setelah sukses kembalikan ke `false`.

```bash
docker compose -f compose.yml ps
docker compose -f compose.yml logs -f api engine-orchestrator instagram tiktok twitter news
```

Ngrok hanya dipakai untuk expose localhost secara sementara. Kalau sistem dijalankan di VPS, ngrok tidak dibutuhkan lagi karena aplikasi sudah berada di server yang punya IP publik atau domain sendiri.

Alur deploy yang disarankan:

1. Siapkan VPS Ubuntu atau distro Linux lain.
2. Install Docker dan Docker Compose plugin.
3. Clone repo ke VPS dengan submodule:

```bash
git clone --recurse-submodules https://github.com/ATIOSLab/Open-Source-Media-Extraction-Graph-Analytics-O.M.E.G.A-.git
cd Open-Source-Media-Extraction-Graph-Analytics-O.M.E.G.A-
```

4. Periksa seluruh file environment yang disertakan.
5. Ganti secret dan URL untuk lingkungan produksi.
6. Set `WEB_ORIGIN` ke domain publik VPS.
7. Set `SIOS_API_URL` ke URL internal API service yang dipakai oleh Next.js.
8. Set `RUN_MIGRATIONS=true` untuk deployment pertama atau saat migration/seed
   perlu diterapkan, lalu jalankan Docker Compose core dari
   `infrastructure/docker-compose.yml`. Service API menunggu healthcheck
   PostgreSQL, menjalankan migration dan seed, lalu baru memulai aplikasi.
9. Setelah deployment berhasil, kembalikan `RUN_MIGRATIONS=false` agar restart
   rutin hanya menjalankan aplikasi. Seed wajib pada instalasi baru karena mengimpor
   `apps/api/prisma/dataset-snapshot.seed.json`, selain membuat role, workspace,
   akun awal, registry engine, dan konfigurasi sistem.

Jangan melewati perintah `db:seed`. Script menggunakan upsert untuk data utama,
sehingga dapat dijalankan kembali setelah migrasi atau ketika snapshot seed
diperbarui. Jika seed gagal, jangan menjalankan Web/API sebagai deployment siap
pakai sampai penyebabnya diperbaiki dan perintah tersebut selesai dengan exit
code `0`.

Contoh nilai penting untuk VPS:

```env
WEB_ORIGIN=https://sios.example.com
SIOS_API_URL=http://api:3100
ENGINE_ORCHESTRATOR_URL=http://engine-orchestrator:3200
JWT_SECRET=isi-random-string-panjang
ENGINE_ORCHESTRATOR_INTERNAL_KEY=isi-random-string-panjang
AI_MODEL=ComboChatBot
RUN_MIGRATIONS=true
```

Contoh start stack:

```bash
docker compose --env-file .env -f infrastructure/docker-compose.yml up -d --build
```

Kalau ingin akses yang lebih rapi dan aman, letakkan reverse proxy seperti Caddy, Nginx, atau Traefik di depan Web. Dengan begitu yang dibuka ke internet cukup domain publik dan port 80/443, bukan port internal service.

### Kenapa Tidak Perlu Ngrok di VPS

- Web sudah bisa diakses lewat domain atau IP publik.
- API dan orchestrator berjalan di jaringan internal Docker.
- Browser user hanya bertemu Web.
- Web meneruskan request API lewat rewrite `/api/v1`.

Jadi untuk deployment berikutnya, alurnya:

```text
clone repo -> periksa env -> RUN_MIGRATIONS=true -> jalankan Compose -> API migration/seed -> buka domain
```

## Keamanan

Hal yang wajib dijaga:

- Jangan commit `.env`, cookie/session, dump database, credential tunnel, atau
  environment snapshot yang berisi secret. Gunakan `.env.example` sebagai template.
- Jangan menggunakan kembali token, cookie session, JWT secret, atau internal
  key yang telah tersebar di luar pihak berwenang.
- Rotate semua secret sebelum deployment baru dan setelah akses repository berubah.
- Jangan expose PostgreSQL, Redis, RabbitMQ, atau engine internal ke internet kalau tidak perlu.
- Pakai HTTPS untuk deployment publik.
- Batasi akses admin dan engine management ke user yang benar-benar butuh.

## Troubleshooting Cepat

### Web tidak bisa fetch API

Pastikan:

- Core API aktif,
- `SIOS_API_URL` benar,
- `WEB_ORIGIN` sesuai domain atau origin yang dipakai,
- port internal tidak bentrok.

### Summary AI gagal

Pastikan:

- `AI_API_KEY` terisi,
- `AI_API_BASE_URL` benar,
- `AI_MODEL` valid atau provider memang menyediakan daftar model.

### Engine tidak jalan

Pastikan:

- engine service aktif,
- credential engine benar,
- session/cookie sudah diisi kalau platform membutuhkannya,
- submodule sudah di-init.

### Job stuck atau 500

Biasanya karena:

- database belum migrasi,
- queue belum jalan,
- engine orchestrator belum tersambung,
- internal key atau URL salah.

## Dokumentasi Teknis Tambahan

- [Handbook Maintenance](docs/MAINTENANCE_HANDBOOK.md)
- [Arsitektur Scheduler Aktif](docs/architecture/023-scheduler-architecture.md)
- [Engine Integration Architecture](docs/ENGINE_INTEGRATION_ARCHITECTURE.md)
- [Scraping Guide](docs/SCRAPING_GUIDE.md)
- [Core API Docs](docs/api/README.md)
- [Database Docs](docs/database/README.md)
- [Enterprise Implementation Report](docs/ENTERPRISE_IMPLEMENTATION_REPORT.md)
- [Panduan Repository dan Monorepo](docs/REPOSITORY_GUIDE.md)
- [Deployment VPS](docs/VPS_DEPLOYMENT.md)
- [Operasi dan Perawatan](docs/OPERATIONS_MAINTENANCE.md)
- [Inventaris Fungsi Setiap File](docs/FILE_INVENTORY.md)

## Catatan Untuk Sharing Ke Orang Lain

Kalau repo ini mau dibagikan ke teman untuk di-clone dan di-deploy sendiri:

- pastikan semua secret sudah diganti,
- pastikan submodule ikut ter-push dan bisa diakses,
- pastikan env example lengkap,
- pastikan temanmu tahu bahwa ngrok tidak dipakai di VPS,
- pastikan mereka menjalankan Docker Compose di server mereka sendiri.

Kalau mau, langkah berikutnya adalah menyiapkan file compose produksi yang lebih tegas untuk VPS supaya proses deploy tinggal satu perintah dan tanpa perlu menebak konfigurasi lokal.
