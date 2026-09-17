# Panduan Reinstall Windows untuk O.M.E.G.A

Dokumen ini memisahkan dua hal yang berbeda:

- source code disimpan di GitHub;
- data runtime, secret, database, dan session browser disimpan dalam backup privat.

GitHub saja tidak cukup untuk memulihkan instalasi yang sedang berjalan. File `.env`,
database, Docker volume, cookie/session platform, dan credential Cloudflare tidak boleh
dimasukkan ke repository.

## 1. Yang perlu dicadangkan sebelum reinstall

Buat folder backup di drive eksternal atau penyimpanan terenkripsi, bukan di folder
repository. Contoh berikut memakai `D:\OMEGA-backup`.

### Environment dan konfigurasi privat

Salin jika tersedia:

- `.env` di root repository;
- file `.env` lokal di service/engine;
- konfigurasi Cloudflare Tunnel;
- credential tunnel JSON dan `cert.pem`;
- SSH key GitHub jika tidak ingin membuat key baru.

Contoh PowerShell:

```powershell
$backupDir = 'D:\OMEGA-backup'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
Copy-Item -LiteralPath '.env' -Destination "$backupDir\root.env"
```

Jangan upload folder backup ini ke GitHub, Google Drive publik, atau layanan tanpa
enkripsi. File tersebut mengandung credential dan data privat.

Cloudflare Tunnel yang dipasang sebagai Windows Service biasanya memakai:

```text
C:\Windows\System32\config\systemprofile\.cloudflared\config.yml
C:\Windows\System32\config\systemprofile\.cloudflared\<TUNNEL_UUID>.json
```

File tersebut memerlukan PowerShell Administrator untuk dibaca. Tunnel juga dapat
dibuat ulang setelah reinstall apabila credential lama tidak ingin dipertahankan.

### Database PostgreSQL

Root `compose.yml` memakai PostgreSQL melalui `DATABASE_URL`; database bukan volume
yang dikelola Compose root. Buat dump database secara terpisah:

```powershell
$backupDir = 'D:\OMEGA-backup'
docker run --rm --env-file .env `
  -v "${backupDir}:/backup" `
  postgres:17-alpine `
  sh -lc 'pg_dump "$DATABASE_URL" --format=custom --file=/backup/omega-postgres.dump'
```

Pastikan file `omega-postgres.dump` ada dan ukurannya masuk akal sebelum melanjutkan.
Jika PostgreSQL dikelola provider eksternal, gunakan mekanisme backup provider juga.

### Docker volume dan session platform

Volume menyimpan session Instagram/TikTok, data Twitter, antrean, cache, dan hasil
engine. Hentikan stack terlebih dahulu agar arsip konsisten:

```powershell
docker compose -f compose.yml stop
```

Cadangkan semua volume milik project Compose `sios`:

```powershell
$backupDir = 'D:\OMEGA-backup\docker-volumes'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null

$volumes = docker volume ls `
  --filter 'label=com.docker.compose.project=sios' `
  --format '{{.Name}}'

foreach ($volume in $volumes) {
  docker run --rm `
    -v "${volume}:/source:ro" `
    -v "${backupDir}:/backup" `
    alpine:3.20 `
    sh -lc "cd /source && tar -czf /backup/$volume.tar.gz ."
}
```

Periksa bahwa setiap volume menghasilkan berkas `.tar.gz`. Session media sosial tetap
dapat kedaluwarsa setelah reinstall atau perubahan perangkat/IP; siapkan kemungkinan
login atau inject cookie ulang.

### Pemeriksaan backup

Sebelum menghapus Windows, pastikan folder backup setidaknya berisi:

```text
root.env
omega-postgres.dump
docker-volumes/*.tar.gz
cloudflared/config.yml atau catatan untuk membuat tunnel baru
cloudflared/<TUNNEL_UUID>.json jika tunnel lama dipertahankan
```

Catat pula domain, akun Cloudflare, akun GitHub, dan akun/session platform yang dipakai.

## 2. Aplikasi yang perlu diinstal setelah reinstall

Wajib:

1. Git for Windows.
2. WSL 2 dengan virtualisasi BIOS/UEFI aktif.
3. Docker Desktop dengan backend WSL 2 dan Docker Compose plugin.
4. Node.js 24 sesuai `.nvmrc`.
5. PNPM 11.15.1 sesuai `packageManager` di `package.json`.

Disarankan:

- Google Chrome untuk login/session dan pengujian browser terlihat;
- Visual Studio Code;
- `cloudflared` jika domain `asmorostudio.my.id` tetap dipublikasikan dari komputer;
- GitHub CLI atau SSH key untuk autentikasi GitHub.

Contoh instalasi dasar melalui PowerShell Administrator:

```powershell
wsl --install
winget install --exact --id Git.Git
winget install --exact --id Docker.DockerDesktop
winget install --exact --id OpenJS.NodeJS
winget install --exact --id Google.Chrome
winget install --exact --id Cloudflare.cloudflared
```

Reboot setelah WSL/Docker dipasang. Jika paket Node dari `winget` tidak menyediakan
Node 24, gunakan nvm-windows lalu pasang versi yang tercantum di `.nvmrc`.

Aktifkan PNPM:

```powershell
corepack enable
corepack prepare pnpm@11.15.1 --activate
node --version
pnpm --version
docker version
docker compose version
git --version
```

Jika perintah `corepack` tidak tersedia, jalankan `npm install --global corepack`
terlebih dahulu.

## 3. Clone dan siapkan kembali project

```powershell
git clone --recurse-submodules https://github.com/ATIOSLab/Open-Source-Media-Extraction-Graph-Analytics-O.M.E.G.A-.git
Set-Location Open-Source-Media-Extraction-Graph-Analytics-O.M.E.G.A-
git submodule update --init --recursive
corepack enable
pnpm install --frozen-lockfile
Copy-Item .env.example .env
```

Kembalikan nilai dari `root.env` ke `.env` lokal. Jangan menyalin secret ke
`.env.example`.

Validasi konfigurasi sebelum start:

```powershell
pnpm config:check
docker compose --env-file .env -f compose.yml config --quiet
```

## 4. Pulihkan database dan Docker volume

Pulihkan database hanya ke database tujuan yang benar. Contoh:

```powershell
$backupDir = 'D:\OMEGA-backup'
docker run --rm --env-file .env `
  -v "${backupDir}:/backup:ro" `
  postgres:17-alpine `
  sh -lc 'pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" /backup/omega-postgres.dump'
```

`--clean` menghapus object database yang akan diganti. Jangan menjalankan perintah ini
ke database produksi yang salah. Untuk instalasi kosong tanpa data lama, lewati restore
dan biarkan migration/seed membuat struktur baru.

Pulihkan volume sebelum stack dijalankan. Nama volume dibuat ulang oleh Compose:

```powershell
docker compose --env-file .env -f compose.yml create

$backupDir = 'D:\OMEGA-backup\docker-volumes'
Get-ChildItem -LiteralPath $backupDir -Filter '*.tar.gz' | ForEach-Object {
  $volume = $_.Name -replace '\.tar\.gz$', ''
  docker volume inspect $volume | Out-Null
  docker run --rm `
    -v "${volume}:/target" `
    -v "${backupDir}:/backup:ro" `
    alpine:3.20 `
    sh -lc "cd /target && tar -xzf /backup/$($_.Name)"
}
```

## 5. Build, start, dan validasi

Untuk instalasi baru atau setelah ada migration, set sementara:

```env
RUN_MIGRATIONS=true
```

Kemudian jalankan:

```powershell
docker compose --env-file .env -f compose.yml up -d --build
docker compose -f compose.yml ps
docker compose -f compose.yml logs --tail 200 api web engine-orchestrator instagram tiktok twitter news
```

Setelah migration berhasil, kembalikan `RUN_MIGRATIONS=false` dan restart API.

Pemeriksaan minimal:

- Web terbuka di `http://127.0.0.1:3000`;
- health API berhasil;
- database, Redis, RabbitMQ, dan orchestrator sehat;
- session Instagram/TikTok muncul di Active Sessions;
- satu pencarian kecil per platform berhasil;
- satu pengambilan komentar kecil berhasil;
- Cloudflare Tunnel mengarah ke Web, bukan langsung ke service internal.

## 6. Hal yang tidak dipulihkan dari GitHub

- `.env` dan API key;
- database dan isi Dataset Center;
- cookie/session login media sosial;
- Docker volume;
- credential Cloudflare Tunnel;
- file output, screenshot, dan browser profile lokal.

Karena itu jangan reinstall sebelum backup privat selesai diverifikasi.
