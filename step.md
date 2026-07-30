# Langkah Instalasi SIOS dan Cloudflare Tunnel

Dokumen ini mencatat instalasi SIOS di Windows sampai berhasil diakses melalui:

```text
https://asmorostudio.my.id
```

Arsitektur publik yang digunakan:

```text
Internet
  -> Cloudflare HTTPS
  -> Cloudflare Tunnel
  -> SIOS Web 127.0.0.1:3300
  -> rewrite /api/v1/*
  -> Core API 127.0.0.1:3310
  -> Engine Orchestrator 127.0.0.1:3320
  -> scraping engines lokal
```

Hanya Web yang dipublikasikan. API, orchestrator, database, Redis, RabbitMQ,
dan scraping engines tidak boleh dibuat sebagai ingress Cloudflare terpisah.

## 1. Daftar Kredensial Sistem

Jangan menaruh nilai asli kredensial di dokumentasi, commit Git, screenshot,
issue, atau chat. Semua nilai di bawah harus berada di `.env`, secret manager,
database terenkripsi, atau folder runtime yang diabaikan Git.

### 1.1 Akun pengguna SIOS

Seed menyediakan identitas berikut:

| Role | Email seed | Variabel password |
| --- | --- | --- |
| Owner | `owner@sios.local` | `SIOS_SEED_OWNER_PASSWORD` |
| Administrator | `admin@sios.local` | `SIOS_SEED_ADMIN_PASSWORD` |
| Operator | `operator@sios.local` | `SIOS_SEED_OPERATOR_PASSWORD` |
| Analyst | `analyst@sios.local` | `SIOS_SEED_ANALYST_PASSWORD` |
| Viewer | `viewer@sios.local` | `SIOS_SEED_VIEWER_PASSWORD` |

Seed source mempunyai password fallback khusus development. Jangan memakai
fallback tersebut pada deployment publik. Pada production, isi password kuat
melalui environment dan ubah kembali password setelah login pertama.

### 1.2 Kredensial Core API

- `JWT_SECRET`: menandatangani access token dan refresh token.
- `ENGINE_ORCHESTRATOR_INTERNAL_KEY`: autentikasi API ke orchestrator.
- `DATABASE_URL`: memuat alamat, user, dan password PostgreSQL.
- `POSTGRES_PASSWORD`: password user PostgreSQL.
- `REDIS_URL`: alamat Redis dan password jika autentikasi Redis diaktifkan.
- `RABBITMQ_URL`: memuat user dan password RabbitMQ.
- `AI_API_KEY`: API key provider LLM.
- `AI_API_BASE_URL`: endpoint provider LLM.
- `AI_MODEL`: model runtime; pada instalasi ini menggunakan `ComboChatBot`.

### 1.3 Kredensial engine

- `ENGINE_TWITTER_API_KEY`
- `TWITTER_API_KEY_PEPPER`
- `ENGINE_INSTAGRAM_API_KEY`
- `ENGINE_INSTAGRAM_ADMIN_KEY`
- `INSTAGRAM_DB_PASSWORD`
- `INSTAGRAM_PUBLIC_ADMIN_KEY`
- `INSTAGRAM_APP_ENCRYPTION_KEY`
- `INSTAGRAM_PUBLIC_WEBHOOK_SECRET`
- `ENGINE_TIKTOK_API_KEY`
- `ENGINE_TIKTOK_ADMIN_KEY`
- `ENGINE_FACEBOOK_API_KEY`
- `ENGINE_FACEBOOK_ADMIN_KEY`
- `FACEBOOK_DB_PASSWORD`
- `FACEBOOK_INTERNAL_KEY`
- `FACEBOOK_API_KEY_PEPPER`
- `ENGINE_LINKEDIN_API_KEY`
- `ENGINE_LINKEDIN_ADMIN_KEY`
- `LINKEDIN_EMAIL`
- `LINKEDIN_PASSWORD`
- `ENGINE_YOUTUBE_API_KEY`
- `ENGINE_YOUTUBE_ADMIN_KEY`
- `ENGINE_NEWS_API_KEY`
- `ENGINE_NEWS_ADMIN_KEY`

Nilai API key pada Core API, Engine Orchestrator, wrapper, dan source engine
harus sama untuk platform yang sama. Salah satu sisi berbeda akan menghasilkan
`Invalid API key`, HTTP 401, atau engine gagal dipanggil.

### 1.4 Session scraping

Beberapa engine membutuhkan cookie atau session akun sosial:

- Instagram session file
- Facebook browser profile/session
- LinkedIn session file
- TikTok browser session
- Twitter session/database lokal

Lokasi session sudah dicakup oleh `.gitignore`. Session harus diperlakukan
seperti password karena dapat memberi akses langsung ke akun sosial.

### 1.5 Kredensial integrasi dalam database

SIOS dapat membuat integration credential melalui menu atau endpoint engine.
Secret hanya ditampilkan saat dibuat, kemudian disimpan sebagai hash Argon2.
Credential dapat dicabut melalui fitur revoke.

Development seed juga membuat API credential per workspace. Jangan memakai
development credential untuk production; buat credential baru dari aplikasi.

### 1.6 Kredensial Cloudflare

Cloudflare local-managed tunnel menggunakan:

- `%USERPROFILE%\.cloudflared\cert.pem`
- `%USERPROFILE%\.cloudflared\<TUNNEL_UUID>.json`
- `C:\Windows\System32\config\systemprofile\.cloudflared\<TUNNEL_UUID>.json`

`cert.pem` dapat mengelola tunnel dalam akun Cloudflare. File UUID JSON hanya
memberi kemampuan menjalankan tunnel terkait. Keduanya tidak boleh masuk Git.

### 1.7 Kredensial ngrok lama

Konfigurasi ngrok berada di:

```text
%LOCALAPPDATA%\ngrok\ngrok.yml
```

File ini biasanya memuat authtoken. Jangan commit file tersebut. Jika ngrok
tidak lagi dipakai setelah migrasi ke Cloudflare, hentikan prosesnya dan rotasi
authtoken bila pernah dibagikan.

## 2. Prasyarat

Siapkan:

- Windows 10/11 atau Windows Server 64-bit.
- Git.
- Node.js sesuai versi project.
- `pnpm` sesuai `packageManager` di `package.json`.
- Docker Desktop dengan Docker Compose.
- Domain `asmorostudio.my.id` yang nameserver-nya dikelola Cloudflare.
- Akses Administrator Windows untuk memasang service.

Periksa:

```powershell
git --version
node --version
pnpm --version
docker version
docker compose version
```

## 3. Clone repository

Clone beserta submodule engine:

```powershell
Set-Location "$env:USERPROFILE\Documents"
git clone --recurse-submodules https://github.com/rezeki-ux/SIOS.git
Set-Location .\SIOS
git submodule update --init --recursive
```

Install dependency:

```powershell
pnpm install
```

## 4. Membuat environment production

Salin template:

```powershell
Copy-Item .env.example .env
```

Isi seluruh secret dengan nilai baru. Jangan menyalin key dari instalasi lain.
Nilai jaringan utama untuk instalasi Windows ini:

```env
NODE_ENV=production
WEB_ORIGIN=http://127.0.0.1:3300,https://asmorostudio.my.id
SIOS_API_URL=http://127.0.0.1:3310
ENGINE_ORCHESTRATOR_URL=http://127.0.0.1:3320
AI_MODEL=ComboChatBot
```

Buat secret acak minimal 32 byte. Contoh PowerShell:

```powershell
$bytes = New-Object byte[] 48
[System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
[Convert]::ToBase64String($bytes)
```

Gunakan hasil berbeda untuk setiap secret.

## 5. Menjalankan infrastruktur dan engine

Jalankan PostgreSQL, Redis, RabbitMQ, dan scraping engines:

```powershell
pnpm dev:engines
```

Periksa container:

```powershell
docker compose ps
pnpm dev:engines:status
```

Pastikan engine hanya bind ke localhost. Port engine yang digunakan sistem:

| Komponen | Port lokal |
| --- | ---: |
| Twitter/X | 8001 |
| Instagram | 8100 |
| LinkedIn | 8200 |
| Facebook | 8300 |
| YouTube | 8500 |
| TikTok | 8601 |
| News | 8700 |

Engine yang dinonaktifkan tidak harus membuka port.

## 6. Database migration dan seed

Generate Prisma client dan deploy migration:

```powershell
pnpm --filter api db:generate
pnpm --filter api db:deploy
```

Pastikan seluruh `SIOS_SEED_*_PASSWORD` sudah diisi sebelum production seed:

```powershell
pnpm --filter api db:seed
```

Seed dapat dijalankan ulang karena menggunakan operasi upsert, tetapi password
akun seed akan mengikuti nilai environment terbaru.

## 7. Build aplikasi

```powershell
pnpm build
```

Pastikan build berikut tersedia:

- `apps/api/dist`
- `services/engine-orchestrator/dist`
- `apps/web/.next`

## 8. Menjalankan SIOS pada port production

Gunakan tiga PowerShell terpisah.

Core API:

```powershell
Set-Location "$env:USERPROFILE\Documents\SIOS"
$env:PORT = "3310"
pnpm --filter api start
```

Engine Orchestrator:

```powershell
Set-Location "$env:USERPROFILE\Documents\SIOS"
$env:PORT = "3320"
pnpm --filter @sios/engine-orchestrator start
```

SIOS Web:

```powershell
Set-Location "$env:USERPROFILE\Documents\SIOS"
$env:SIOS_API_URL = "http://127.0.0.1:3310"
pnpm --filter web start -- -H 127.0.0.1 -p 3300
```

Periksa endpoint lokal:

```powershell
curl.exe -I http://127.0.0.1:3300
curl.exe http://127.0.0.1:3310/api/v1/health
curl.exe -H "x-sios-internal-key: <INTERNAL_KEY>" http://127.0.0.1:3320/health
```

Jangan mempublikasikan port `3310`, `3320`, port database, broker, atau engine.

## 9. Download cloudflared

Buat folder tool:

```powershell
New-Item -ItemType Directory -Path .\.tools -Force
```

Download executable resmi 64-bit:

```powershell
curl.exe -L --fail `
  -o .\.tools\cloudflared.exe `
  https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe
```

Periksa:

```powershell
.\.tools\cloudflared.exe --version
```

Folder `.tools` harus tetap berada di `.gitignore`.

## 10. Login Cloudflare

```powershell
.\.tools\cloudflared.exe tunnel login
```

Browser akan terbuka. Login ke akun Cloudflare dan pilih zone
`asmorostudio.my.id`.

Setelah berhasil, periksa:

```powershell
Get-ChildItem "$env:USERPROFILE\.cloudflared"
```

Harus ada `cert.pem`.

## 11. Membuat tunnel dan DNS

Periksa tunnel agar tidak membuat duplikat:

```powershell
.\.tools\cloudflared.exe tunnel list
```

Buat tunnel:

```powershell
.\.tools\cloudflared.exe tunnel create sios-asmorostudio
```

Catat UUID yang dikeluarkan. Buat DNS route:

```powershell
.\.tools\cloudflared.exe tunnel route dns `
  sios-asmorostudio `
  asmorostudio.my.id
```

Cloudflare akan membuat CNAME menuju `<TUNNEL_UUID>.cfargotunnel.com`.

## 12. Membuat config tunnel manual

Buat `.runtime\cloudflared\config.yml`:

```yaml
tunnel: sios-asmorostudio
credentials-file: C:/Users/<WINDOWS_USER>/.cloudflared/<TUNNEL_UUID>.json

ingress:
  - hostname: asmorostudio.my.id
    service: http://127.0.0.1:3300

  - service: http_status:404
```

Validasi:

```powershell
.\.tools\cloudflared.exe tunnel `
  --config .\.runtime\cloudflared\config.yml `
  ingress validate
```

Jalankan manual:

```powershell
.\.tools\cloudflared.exe tunnel `
  --config .\.runtime\cloudflared\config.yml `
  run sios-asmorostudio
```

Jangan menutup proses manual sampai Windows Service berhasil diverifikasi.

## 13. Uji domain sebelum memasang service

```powershell
curl.exe -I https://asmorostudio.my.id
curl.exe -I https://asmorostudio.my.id/login
curl.exe https://asmorostudio.my.id/api/v1/health
```

Hasil yang diharapkan adalah HTTP 200.

Jika Cloudflare menampilkan 502, pastikan Web masih hidup pada
`http://127.0.0.1:3300`.

## 14. Memasang cloudflared sebagai Windows Service

Buka PowerShell sebagai Administrator.

Siapkan variabel:

```powershell
$SiosRoot = "$env:USERPROFILE\Documents\SIOS"
$TunnelId = "<TUNNEL_UUID>"
$InstallRoot = "C:\Cloudflared"
$InstallBin = "$InstallRoot\bin"
$ServiceProfile = "$env:WINDIR\System32\config\systemprofile\.cloudflared"
```

Buat folder dan salin binary:

```powershell
New-Item -ItemType Directory -Path $InstallBin -Force
New-Item -ItemType Directory -Path $ServiceProfile -Force
Copy-Item "$SiosRoot\.tools\cloudflared.exe" "$InstallBin\cloudflared.exe" -Force
Copy-Item `
  "$env:USERPROFILE\.cloudflared\$TunnelId.json" `
  "$ServiceProfile\$TunnelId.json" `
  -Force
```

Buat `$ServiceProfile\config.yml`:

```yaml
tunnel: sios-asmorostudio
credentials-file: C:/Windows/System32/config/systemprofile/.cloudflared/<TUNNEL_UUID>.json
logfile: C:/Cloudflared/cloudflared.log

ingress:
  - hostname: asmorostudio.my.id
    service: http://127.0.0.1:3300

  - service: http_status:404
```

Install service:

```powershell
& "$InstallBin\cloudflared.exe" service install
```

Atur `ImagePath` agar service memakai config milik `LocalSystem`:

```powershell
Stop-Service cloudflared -Force
$ImagePath = `
  "`"$InstallBin\cloudflared.exe`" --config=$ServiceProfile\config.yml tunnel run"
Set-ItemProperty `
  -Path "HKLM:\SYSTEM\CurrentControlSet\Services\cloudflared" `
  -Name ImagePath `
  -Value $ImagePath
Set-Service cloudflared -StartupType Automatic
Start-Service cloudflared
```

Periksa:

```powershell
Get-Service cloudflared
sc.exe qc cloudflared
Get-Content C:\Cloudflared\cloudflared.log -Tail 50
```

Hasil yang benar:

- status `Running`;
- startup `Automatic`;
- `ImagePath` memuat `--config=...config.yml tunnel run`;
- log memuat `Registered tunnel connection`;
- tidak ada error credential atau ingress.

## 15. Memperbaiki service yang macet di StopPending

Periksa PID service:

```powershell
sc.exe queryex cloudflared
```

Pastikan PID tersebut adalah PID service, bukan connector manual. Hentikan hanya
PID service yang macet dari PowerShell Administrator:

```powershell
taskkill.exe /PID <SERVICE_PID> /F /T
```

Setelah PID macet berhenti, ulangi pengaturan `ImagePath`, kemudian:

```powershell
Start-Service cloudflared
Get-Service cloudflared
```

Pada instalasi ini, penyebab `StopPending` adalah service lama berjalan tanpa
argumen `--config ... tunnel run`.

## 16. Verifikasi connector service

```powershell
.\.tools\cloudflared.exe tunnel info sios-asmorostudio
```

Pastikan connector baru milik Windows Service terlihat. Uji domain kembali:

```powershell
curl.exe -I https://asmorostudio.my.id
curl.exe -I https://asmorostudio.my.id/login
curl.exe https://asmorostudio.my.id/api/v1/health
```

Setelah semuanya HTTP 200, connector manual boleh dihentikan. Jangan
menghentikan PID service.

## 17. Pemeriksaan keamanan

- Web bind ke `127.0.0.1:3300`.
- API bind ke `127.0.0.1:3310`.
- Orchestrator bind ke `127.0.0.1:3320`.
- Hanya hostname `asmorostudio.my.id` yang mempunyai ingress publik.
- Rule terakhir Cloudflare harus `http_status:404`.
- `.env`, `.runtime`, `.tools`, session, `cert.pem`, dan credential JSON
  tidak boleh masuk Git.
- Jangan membuka port database, Redis, RabbitMQ, atau engine pada router.
- Aktifkan Cloudflare Access jika aplikasi hanya untuk pengguna internal.
- Pertahankan login SIOS, JWT expiry, rate limit, dan audit log.
- Rotasi seluruh key yang pernah dibagikan melalui chat.

Periksa file yang akan masuk commit:

```powershell
git status --short
git diff --cached
```

Jangan lanjut push jika terlihat `.env`, session, cookie, `cert.pem`,
credential JSON, atau token.

## 18. Status instalasi saat dokumen dibuat

Status yang telah diverifikasi:

```text
https://asmorostudio.my.id/              -> HTTP 200
https://asmorostudio.my.id/login         -> HTTP 200
https://asmorostudio.my.id/api/v1/health -> HTTP 200
cloudflared service                      -> Running
cloudflared startup                      -> Automatic
```

Cloudflare Tunnel sudah otomatis setelah reboot. Proses SIOS Web, Core API,
dan Engine Orchestrator dipulihkan oleh:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File .\tools\start-sios-stack.ps1
```

Task Scheduler `SIOS Stack Startup` menjalankan skrip tersebut saat user
`Netkrida-server` login. Container core dan engine menggunakan restart policy
`unless-stopped`.

Untuk VPS yang tidak melakukan login otomatis, buka PowerShell sebagai
Administrator dan ubah task menjadi trigger startup yang berjalan sebagai
`SYSTEM`, dengan action yang menunjuk ke skrip yang sama. Cloudflare dapat tetap
aktif tanpa Web/API/orchestrator, tetapi origin yang mati akan menghasilkan
HTTP 502.

```powershell
$Script = "C:\Users\Netkrida-server\Documents\SIOS\tools\start-sios-stack.ps1"
$Action = New-ScheduledTaskAction `
  -Execute "powershell.exe" `
  -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$Script`""
$Trigger = New-ScheduledTaskTrigger -AtStartup
$Settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -RestartCount 10 `
  -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask `
  -TaskName "SIOS Stack Startup" `
  -Action $Action `
  -Trigger $Trigger `
  -Settings $Settings `
  -User "SYSTEM" `
  -RunLevel Highest `
  -Force
```

## 19. Rujukan

- Dokumentasi project: `README.md`
- Konfigurasi contoh: `deploy/cloudflare/config.example.yml`
- Panduan ringkas Cloudflare: `deploy/cloudflare/README.md`
- Dokumentasi Windows Service Cloudflare:
  `https://developers.cloudflare.com/tunnel/advanced/local-management/as-a-service/windows/`
- Dokumentasi published application:
  `https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/`
