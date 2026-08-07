# Panduan Deploy SIOS via Cloudflare Tunnel di Windows

Dokumen ini dipakai untuk menjalankan SIOS di komputer Windows lain tanpa banyak
mengubah port. Prinsipnya: Cloudflare hanya membuka akses ke Web, sedangkan API,
database, Redis, RabbitMQ, orchestrator, dan engine tetap lokal.

## Port Tetap

Gunakan port berikut di semua komputer:

| Komponen | URL / Port |
| --- | --- |
| Web SIOS | `http://127.0.0.1:3000` |
| Core API | `http://127.0.0.1:3310` |
| Engine Orchestrator | `http://127.0.0.1:3320` |
| PostgreSQL | `127.0.0.1:5432` |
| Redis | `127.0.0.1:6380` |
| RabbitMQ AMQP | `127.0.0.1:5673` |
| RabbitMQ Management | `http://127.0.0.1:15673` |
| Instagram engine API | `http://127.0.0.1:8100` |

Cloudflare Tunnel diarahkan ke:

```text
https://domain-anda.com -> http://127.0.0.1:3000
```

Jangan expose port `3310`, `3320`, `5432`, `6380`, `5673`, `15673`, atau port
engine langsung ke internet.

## Prasyarat di Komputer Teman

Install:

1. Docker Desktop.
2. Node.js LTS.
3. pnpm.
4. Git.
5. cloudflared.

Periksa dari PowerShell:

```powershell
docker --version
node --version
pnpm --version
git --version
cloudflared --version
```

Jika `pnpm` belum ada:

```powershell
corepack enable
corepack prepare pnpm@11.15.1 --activate
```

## Setup Project

Clone atau salin project ke komputer teman, lalu masuk ke folder repo:

```powershell
cd C:\SIOS
pnpm install
```

Pastikan file environment tersedia:

```text
.env
apps\web\.env.local
apps\api\.env
services\engine-orchestrator\.env
```

Untuk web, nilai pentingnya:

```env
SIOS_API_URL=http://127.0.0.1:3310
```

## Migrasi dan Seed Database

Di komputer sumber, sebelum project dipindah, export dataset yang sudah ada:

```powershell
pnpm db:seed:export
```

Perintah itu membuat file:

```text
apps/api/prisma/dataset-snapshot.seed.json
```

File tersebut akan dibaca otomatis oleh seed Prisma. Di komputer teman, setelah
PostgreSQL hidup, jalankan:

```powershell
pnpm --filter api db:deploy
pnpm --filter api db:seed
```

Seed ini mengisi:

- role dan permission akun;
- workspace default `Primary Intel Operation`;
- registry engine Instagram, TikTok, Twitter/X, dan News;
- master topic IPOLEKSOSBUDHANKAM;
- keyword prioritas harian;
- dataset resmi dari snapshot jika file tersedia, atau dataset baseline jika
  snapshot belum ada.

## Menjalankan Lokal

Jalankan stack sekali perintah:

```powershell
pnpm start:local
```

Perintah ini menyiapkan:

- Docker core: PostgreSQL, Redis, RabbitMQ.
- API di `3310`.
- Orchestrator di `3320`.
- Web di `3000`.

Kalau hanya ingin memperbaiki web yang macet:

```powershell
pnpm dev:web
```

atau restart proses web yang sedang hidup, lalu jalankan lagi:

```powershell
pnpm --filter web dev -H 0.0.0.0 -p 3000
```

## Cek Koneksi Lokal

Jalankan:

```powershell
curl.exe http://127.0.0.1:3000
curl.exe http://127.0.0.1:3000/api/v1/health
curl.exe http://127.0.0.1:3310/api/v1/health
curl.exe http://127.0.0.1:3320/api/v1/health
docker ps
```

Hasil sehat:

- Web memberi HTTP 200.
- `/api/v1/health` lewat web memberi HTTP 200.
- API memberi status `healthy`.
- Docker menampilkan `sios-local-postgres`, `sios-local-redis`, dan
  `sios-local-rabbitmq` dalam status `healthy`.

Jika browser mutar terus, buka:

```text
http://127.0.0.1:3000
```

Lalu hard refresh dengan `Ctrl+Shift+R`.

## Membuat Cloudflare Tunnel

Login Cloudflare:

```powershell
cloudflared tunnel login
```

Buat tunnel:

```powershell
cloudflared tunnel create sios-platform
```

Hubungkan domain:

```powershell
cloudflared tunnel route dns sios-platform domain-anda.com
```

Salin contoh konfigurasi:

```powershell
New-Item -ItemType Directory -Force .runtime\cloudflared
Copy-Item deploy\cloudflare\config.example.yml .runtime\cloudflared\config.yml
```

Edit `.runtime\cloudflared\config.yml`:

```yaml
tunnel: sios-platform
credentials-file: C:/Users/NAMA_USER/.cloudflared/TUNNEL_UUID.json

ingress:
  - hostname: domain-anda.com
    service: http://127.0.0.1:3000

  - service: http_status:404
```

Jalankan manual dulu:

```powershell
cloudflared tunnel --config .runtime\cloudflared\config.yml run sios-platform
```

Cek:

```powershell
curl.exe -I https://domain-anda.com
curl.exe https://domain-anda.com/api/v1/health
```

## Menjadikan Cloudflare Service

Setelah tunnel manual berhasil, buka PowerShell sebagai Administrator:

```powershell
cloudflared service install
```

Jika memakai config custom, pastikan service mengarah ke file config yang benar.
Cek:

```powershell
Get-Service cloudflared
sc.exe qc cloudflared
```

Status yang diharapkan:

```text
Status  : Running
Startup : Automatic
```

## Urutan Start Harian

Di komputer host:

```powershell
cd C:\SIOS
pnpm start:local
```

Jika Cloudflare dipasang sebagai service, domain akan otomatis tersambung selama
web lokal `3000` hidup.

## Troubleshooting Cepat

Port 3000 mutar atau timeout:

```powershell
Get-NetTCPConnection -LocalPort 3000 -State Listen
pnpm --filter web dev -H 0.0.0.0 -p 3000
```

API tidak tersambung dari web:

```powershell
curl.exe http://127.0.0.1:3310/api/v1/health
curl.exe http://127.0.0.1:3000/api/v1/health
```

Docker core tidak hidup:

```powershell
docker compose --env-file .env -f infrastructure\docker-compose.local.yml up -d postgres redis rabbitmq
docker ps
```

Cloudflare domain 502 atau 1033:

```powershell
curl.exe http://127.0.0.1:3000
cloudflared tunnel list
cloudflared tunnel info sios-platform
```

## Catatan Keamanan

- Jangan commit `.env`, token tunnel, `cert.pem`, atau file credential tunnel.
- Jangan expose API, database, Redis, RabbitMQ, atau engine langsung ke publik.
- Jika sistem hanya untuk tim internal, aktifkan Cloudflare Access di hostname.
- Rotasi API key yang pernah dibagikan di chat sebelum dipakai produksi.
