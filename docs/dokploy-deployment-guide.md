# 🚀 Panduan Deployment SIOS di Dokploy

Panduan lengkap untuk men-deploy stack SIOS (O.M.E.G.A) di Dokploy menggunakan Docker Compose.

---

## Prasyarat

- **Dokploy** sudah terinstall dan berjalan di server
- **PostgreSQL** database sudah tersedia (managed/external) dan bisa diakses dari server Dokploy
- **Domain** sudah di-pointing ke IP server Dokploy (via DNS A record)
- **Git repository** sudah terhubung ke Dokploy (atau upload compose secara manual)

---

## Langkah 1: Buat Project Docker Compose di Dokploy

1. Buka dashboard Dokploy
2. Klik **"Create Service"** → pilih **"Compose"**
3. Beri nama project, misal: `sios`
4. Pilih sumber: **Git Repository** (arahkan ke repo ini) atau **Raw Compose** (paste isi `compose.dokploy.yml`)

> **Penting:** Gunakan file `compose.dokploy.yml` — **BUKAN** `compose.yml` (yang untuk development lokal).

---

## Langkah 2: Isi Environment Variables

Buka tab **"Environment"** di project Dokploy, lalu masukkan semua variable berikut.

### 🔴 Wajib Diisi (Tidak Ada Default)

```env
# ══════════════════════════════════════════════════════════════
# DATABASE
# ══════════════════════════════════════════════════════════════
# Connection string ke PostgreSQL external/managed.
# Gunakan hostname yang bisa diakses dari Docker network.
# Contoh: postgresql://user:pass@db.provider.com:5432/sios?schema=public
DATABASE_URL=postgresql://USER:PASSWORD@DB_HOST:5432/sios?schema=public

# ══════════════════════════════════════════════════════════════
# RABBITMQ
# ══════════════════════════════════════════════════════════════
RABBITMQ_DEFAULT_USER=sios
RABBITMQ_DEFAULT_PASS=ganti-dengan-password-kuat

# ══════════════════════════════════════════════════════════════
# JWT & AUTHENTICATION
# ══════════════════════════════════════════════════════════════
# Minimal 32 karakter random. Bisa generate dengan:
# openssl rand -base64 48
JWT_SECRET=ganti-dengan-minimal-32-karakter-random

# Password untuk akun owner pertama (seed)
SIOS_SEED_OWNER_PASSWORD=ganti-dengan-password-owner

# ══════════════════════════════════════════════════════════════
# ENGINE API KEYS
# ══════════════════════════════════════════════════════════════
# Generate masing-masing dengan: openssl rand -hex 32
ENGINE_ORCHESTRATOR_INTERNAL_KEY=ganti-random
ENGINE_TWITTER_API_KEY=ganti-random
TWITTER_API_KEY_PEPPER=ganti-random
ENGINE_INSTAGRAM_API_KEY=ganti-random
ENGINE_INSTAGRAM_ADMIN_KEY=ganti-random
INSTAGRAM_APP_ENCRYPTION_KEY=ganti-random
ENGINE_TIKTOK_API_KEY=ganti-random
ENGINE_NEWS_API_KEY=ganti-random

# ══════════════════════════════════════════════════════════════
# DOMAIN URLs
# ══════════════════════════════════════════════════════════════
# ⚠️ ISI SETELAH ASSIGN DOMAIN DI LANGKAH 4!
# Setelah assign domain, isi dengan URL lengkap (https://...)
# lalu REDEPLOY.
#
# WEB_ORIGIN = Domain frontend web (untuk CORS di API)
# SIOS_API_URL = Domain API (untuk frontend mengakses API)
WEB_ORIGIN=https://sios.example.com
SIOS_API_URL=https://api-sios.example.com

# ══════════════════════════════════════════════════════════════
# AI CONFIGURATION
# ══════════════════════════════════════════════════════════════
AI_API_BASE_URL=https://your-ai-router/v1
AI_API_KEY=your-ai-api-key
AI_MODEL=nama-model
AI_ROUTER_ENCRYPTION_KEY=ganti-minimal-32-karakter-random
AI_ROUTER_ALLOWED_HOSTS=your-ai-router-host
```

### 🟡 Opsional (Sudah Ada Default, Ubah Jika Perlu)

```env
# ── Migration & Seed ──
RUN_MIGRATIONS=false        # Set 'true' untuk deploy pertama kali
SIOS_SEED_DEMO_USERS=false

# ── Seed passwords (opsional, hanya jika butuh user tambahan) ──
SIOS_SEED_ADMIN_PASSWORD=
SIOS_SEED_OPERATOR_PASSWORD=
SIOS_SEED_ANALYST_PASSWORD=
SIOS_SEED_VIEWER_PASSWORD=

# ── Redis ──
REDIS_MAX_MEMORY=256mb

# ── JWT ──
JWT_EXPIRES_SECONDS=28800

# ── API ──
REQUEST_BODY_LIMIT=5mb
API_DOCS_ENABLED=false

# ── Engine Runtime ──
ENGINE_RUNTIME_AUTOMATION=false
ENGINE_QUEUE_CONCURRENCY=1
ENGINE_GLOBAL_SERIAL_EXECUTION=true

# ── TikTok Resources ──
TIKTOK_CPU_LIMIT=2.0
TIKTOK_MEMORY_LIMIT=1536M

# ── Frontend ──
NEXT_PUBLIC_API_TIMEOUT_MS=30000
NEXT_PUBLIC_LONG_API_TIMEOUT_MS=240000

# ── System Metrics ──
SYSTEM_METRICS_INTERVAL_MS=30000
SYSTEM_METRICS_PROBE_TIMEOUT_MS=15000
```

> **Catatan:** Untuk daftar lengkap env opsional (AI timeouts, engine intervals, dll), lihat file `.env.example` di repository.

---

## Langkah 3: Deploy Pertama Kali

1. Pastikan semua env variable **wajib** sudah terisi
2. Set `RUN_MIGRATIONS=true` untuk deploy pertama (agar schema database dibuat)
3. Klik **"Deploy"** di Dokploy
4. Tunggu sampai semua service healthy (cek tab **"Deployments"** / **"Logs"**)
5. Setelah berhasil, ubah `RUN_MIGRATIONS=false` lalu redeploy (agar migration tidak jalan berulang)

---

## Langkah 4: Assign Domain ke Services

Buka tab **"Domains"** di project Dokploy. Anda perlu assign domain ke **4 service**:

### ✅ Wajib

| Service | Port Target | Domain Contoh | Keterangan |
|---|---|---|---|
| `web` | `3000` | `sios.example.com` | Frontend utama yang diakses user |
| `api` | `3100` | `api-sios.example.com` | Backend API |

### ⚠️ Perlu (Monitoring/Management)

| Service | Port Target | Domain Contoh | Keterangan |
|---|---|---|---|
| `engine-orchestrator` | `3200` | `orchestrator-sios.example.com` | Engine management & monitoring |
| `rabbitmq` | `15672` | `rmq-sios.example.com` | RabbitMQ Management UI |

### Cara Assign Domain di Dokploy:

1. Buka project compose → tab **"Domains"**
2. Klik **"Add Domain"**
3. Isi:
   - **Host**: domain anda (misal `sios.example.com`)
   - **Container Name**: nama service (misal `sios-web-1`)
   - **Port**: port internal service (misal `3000`)
   - **HTTPS**: aktifkan (Dokploy otomatis generate SSL via Let's Encrypt)
4. Klik **Save**
5. Ulangi untuk setiap service yang butuh domain

---

## Langkah 5: Update Environment Variables dengan Domain

Setelah domain di-assign dan aktif, **kembali ke tab Environment** dan update:

```env
# Ganti dengan domain ASLI yang sudah di-assign
WEB_ORIGIN=https://sios.example.com
SIOS_API_URL=https://api-sios.example.com
```

**Lalu REDEPLOY** agar perubahan env berlaku.

### Mengapa Ini Penting?

| Variable | Dipakai Oleh | Fungsi |
|---|---|---|
| `WEB_ORIGIN` | Service `api` | CORS — API hanya menerima request dari domain frontend ini |
| `SIOS_API_URL` | Service `web` | Frontend tahu ke mana harus mengirim API request |

---

## Arsitektur Network

```
┌─────────────────────────────────────────────────────────────┐
│                      DOKPLOY SERVER                         │
│                                                             │
│  ┌─────────────────── dokploy-network ──────────────────┐   │
│  │  Traefik (reverse proxy + SSL)                       │   │
│  │     │                                                │   │
│  │     ├── sios.example.com ──────────► web:3000        │   │
│  │     ├── api-sios.example.com ──────► api:3100        │   │
│  │     ├── orchestrator-sios... ──────► orchestrator:3200│  │
│  │     └── rmq-sios.example.com ──────► rabbitmq:15672  │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                             │
│  ┌─────────────────── sios-internal ────────────────────┐   │
│  │                                                      │   │
│  │  web ◄──► api ◄──► engine-orchestrator               │   │
│  │                      │                               │   │
│  │              ┌───────┼───────┬──────────┐            │   │
│  │              ▼       ▼       ▼          ▼            │   │
│  │          twitter  instagram  tiktok    news           │   │
│  │                                 │                    │   │
│  │                           tiktok-backend             │   │
│  │                                                      │   │
│  │  api ◄──► redis     api ◄──► rabbitmq                │   │
│  │                                                      │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                             │
│  ┌─────────────────── External ─────────────────────────┐   │
│  │  PostgreSQL (managed database)                       │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

---

## Troubleshooting

### Service tidak bisa konek ke database

- Pastikan `DATABASE_URL` menggunakan hostname yang reachable dari Docker container
- **Jangan** gunakan `localhost` atau `127.0.0.1` — itu merujuk ke container itu sendiri
- Jika database di server yang sama, gunakan IP private server atau hostname yang benar
- Cek firewall: port 5432 harus terbuka dari Docker network ke database

### Domain tidak bisa diakses

- Pastikan DNS A record sudah pointing ke IP server Dokploy
- Pastikan service yang di-assign domain sudah terhubung ke `dokploy-network`
- Cek tab Logs di Dokploy untuk error Traefik
- Pastikan port target sesuai (3000 untuk web, 3100 untuk api, dll)

### Service gagal start (exit code 1)

- Cek logs di tab **"Logs"** Dokploy
- Pastikan semua env variable wajib sudah terisi
- Untuk deploy pertama, pastikan `RUN_MIGRATIONS=true`

### RabbitMQ management UI tidak bisa login

- Gunakan credentials dari env: `RABBITMQ_DEFAULT_USER` dan `RABBITMQ_DEFAULT_PASS`

### Frontend error "CORS" atau "Network Error"

- Pastikan `WEB_ORIGIN` di env sesuai dengan domain frontend yang di-assign
- Pastikan `SIOS_API_URL` di env sesuai dengan domain API yang di-assign
- Setelah update env, **wajib redeploy**

### TikTok engine OOM (Out of Memory)

- Tingkatkan `TIKTOK_MEMORY_LIMIT` di env (default: `1536M`)
- TikTok engine menggunakan headless Chrome yang membutuhkan RAM cukup besar

---

## Checklist Deploy

- [ ] PostgreSQL database sudah siap dan bisa diakses
- [ ] DNS A record sudah pointing ke IP server
- [ ] Semua env variable wajib sudah diisi di panel Dokploy
- [ ] `RUN_MIGRATIONS=true` untuk deploy pertama
- [ ] Deploy berhasil, semua service healthy
- [ ] Domain di-assign untuk: `web`, `api`, `engine-orchestrator`, `rabbitmq`
- [ ] `WEB_ORIGIN` dan `SIOS_API_URL` di-update sesuai domain yang di-assign
- [ ] Redeploy setelah update domain env
- [ ] `RUN_MIGRATIONS` dikembalikan ke `false`
- [ ] Test akses frontend via domain
- [ ] Test login dengan owner credentials
