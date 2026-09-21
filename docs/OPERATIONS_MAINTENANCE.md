# Operasi dan Perawatan O.M.E.G.A

Status: **runbook produksi**

Terakhir diverifikasi: **21 September 2026**

Runbook ini mengutamakan pemeriksaan read-only dan tindakan yang dapat dipulihkan.
Gunakan file Compose yang benar untuk deployment yang sedang dioperasikan:

- lokal lengkap: `compose.yml`;
- Dokploy: `compose.dokploy.yml`;
- infrastruktur lokal terpisah: `infrastructure/docker-compose.local.yml`;
- stack inti lama/minimal: `infrastructure/docker-compose.yml`.

Jangan mencampur project name atau file Compose ketika membaca log, restart,
backup, maupun membersihkan resource.

## 1. Pemeriksaan harian

1. Buka System Monitor dan periksa umur snapshot telemetri.
2. Pastikan Core API, Engine Orchestrator, RabbitMQ, Redis, dan engine yang aktif
   sehat.
3. Periksa scheduler running, queue depth, worker heartbeat, job retrying,
   timeout, dan execution yang tidak memperbarui `progressState`.
4. Periksa Active Sessions tanpa membuka atau menyalin isi cookie.
5. Periksa storage database, volume engine, dan pertumbuhan log.
6. Periksa AI Routing. Bedakan provider down, credential ditolak, quota habis,
   timeout, dan fallback parsial.

Telemetri server default disimpan tiap 30 detik. Dashboard membaca snapshot
terakhir; tampilan stale lebih dari dua interval perlu diperiksa.

## 2. Pemeriksaan mingguan

- Buat backup PostgreSQL dan uji restore ke database staging.
- Periksa expiry/validitas session Instagram, TikTok, dan akun Twitter.
- Tinjau `ScrapingTrace`, `PlatformHealth`, dan kegagalan berulang per platform.
- Periksa pertumbuhan `DatasetPost`, `DatasetComment`, thumbnail, dan output.
- Jalankan `pnpm config:check`, lint, typecheck, test, dan build di staging.
- Periksa perubahan upstream platform sebelum menaikkan concurrency.
- Verifikasi queue consumer tidak ganda setelah restart atau deployment.

## 3. Health check

```powershell
docker compose -f compose.yml ps
docker compose -f compose.yml logs --tail 100 api
docker compose -f compose.yml logs --tail 100 engine-orchestrator
docker compose -f compose.yml logs --tail 100 instagram tiktok twitter news
```

Endpoint lokal yang lazim:

| Service             | Endpoint                               |
| ------------------- | -------------------------------------- |
| Core API            | `http://127.0.0.1:3100/api/v1/health`  |
| Engine Orchestrator | `http://127.0.0.1:3200/api/v1/engines` |
| Instagram           | `http://127.0.0.1:8100/api/v1/health`  |
| TikTok adapter      | `http://127.0.0.1:8601/health`         |
| News                | `http://127.0.0.1:8700/health`         |

Engine Orchestrator dapat mewajibkan `X-SIOS-Internal-Key`. Jangan menaruh nilai
key pada shell history, screenshot, atau dokumentasi.

## 4. Membaca status scheduler

Urutan normal:

```text
queued
  -> sinkronisasi Dataset Center
  -> scrape posting primary
  -> recovery bila perlu
  -> seleksi hasil final
  -> menyiapkan antrean komentar
  -> scrape komentar
  -> analisis AI
  -> completed atau partial success
```

Diagnosis minimum:

1. Baca detail execution dan `currentTask`.
2. Bandingkan `scrapedDatasets` dengan `datasets`. Yang pertama adalah hasil
   engine; yang kedua adalah hasil final setelah filter.
3. Baca `selectionFunnel` untuk kandidat mentah, duplikat, relevansi, tanggal,
   engagement, dan jumlah final.
4. Pada komentar, baca `commentCoverage`, `commentProgress`, dan EngineJob.
5. Pada AI, periksa stage, attempt, timeout, serta status route/provider.

Jangan menghentikan scheduler ketika sudah masuk AI. Stop/cancel hanya bila
operator memang ingin membatalkan misi, bukan sebagai cara refresh UI.

## 5. Insiden scraping

### Kandidat banyak tetapi hasil final sedikit

Periksa secara berurutan:

- video/post tidak dapat diparsing menjadi record normal;
- URL/external ID duplikat;
- konsep wajib tidak lengkap;
- tanggal di luar window atau tidak tersedia;
- seluruh threshold engagement gagal;
- jumlah unik setelah filter lebih kecil dari target.

Filter engagement scheduler adalah OR. Contoh minimum 50 like dan 50 komentar
berarti lolos bila like **atau** komentar memenuhi 50.

### Instagram kena challenge atau blok

1. Hentikan pengujian manual berulang pada session yang sama.
2. Baca reason dan cooldown dari status session/engine.
3. Biarkan lane challenged dikarantina; jangan langsung menghapus semua session.
4. Pastikan discovery tetap satu lane dan concurrency komentar tidak melebihi
   dua.
5. Verifikasi jeda session 45–90 detik, page gap, start stagger komentar, dan
   global cooldown dari environment deployment.
6. Ganti hanya session yang benar-benar invalid setelah verifikasi melalui UI.

### TikTok CAPTCHA atau hasil kosong

1. Bedakan `session_required`, `rate_limited`, timeout, dan
   `SEARCH_EMPTY_UNVERIFIED`.
2. Periksa `planned_query_lanes`, `searched_sources`, cursor key, API/page
   fetched, jumlah video ID unik, dan stop reason.
3. Jangan menyelesaikan CAPTCHA secara otomatis atau mempercepat query.
4. Session challenged harus cooldown atau diganti dengan session siap lain.
5. Level recovery kosong dapat menghasilkan EMPTY_RESULT nonfatal.

### Komentar terlihat berhenti di “menyiapkan”

Periksa:

- apakah post final benar-benar memiliki `commentCount > 0`;
- jumlah requested versus queued;
- session wait Instagram;
- antrian TikTok yang serial di engine walau job sudah terbentuk;
- circuit breaker platform;
- deadline komentar;
- retry job false-empty TikTok.

Jangan restart seluruh stack sebelum memastikan job tidak masih berjalan di
upstream. Restart dapat memicu redelivery; worker memang dirancang melanjutkan
external job ID yang sudah tersimpan.

## 6. Queue dan worker

- Pause queue dari System Monitor agar RBAC dan audit tercatat.
- Job aktif dibiarkan selesai ketika queue dijeda.
- Naikkan concurrency satu tingkat per perubahan dan ukur rate error, CPU, RAM,
  latency database, serta challenge rate.
- Scheduler queue dan Report AI queue default serial.
- Engine rate limiter mempunyai scope terpisah per platform dan scope komentar
  khusus untuk Instagram/TikTok.
- Worker dianggap stale bila heartbeat tidak diperbarui sesuai policy. Pastikan
  instance lama benar-benar mati sebelum menambah pengganti.

## 7. Backup PostgreSQL

Contoh PowerShell yang tidak menuliskan password ke dokumentasi:

```powershell
$backupDir = Join-Path (Get-Location) "private-backups"
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupFile = Join-Path $backupDir "omega-$stamp.dump"
docker compose -f compose.yml exec -T postgres pg_dump -U $env:POSTGRES_USER -d $env:POSTGRES_DB -Fc > $backupFile
```

Jika database dikelola eksternal, jalankan `pg_dump` terhadap host tersebut dan
ikuti kebijakan provider. Uji restore ke database kosong/staging. Hentikan worker
penulis sebelum restore produksi agar tidak ada write bersamaan.

Selain database, backup privat:

- file `.env` deployment;
- volume/session Instagram dan TikTok;
- database/account state Twitter;
- konfigurasi Cloudflare/Dokploy yang tidak tersimpan di Git;
- output laporan yang wajib dipertahankan.

## 8. Deployment aman

1. Catat commit aktif dan health awal.
2. Backup database dan data session.
3. Ambil perubahan dengan fast-forward only.
4. Install dependency berdasarkan lockfile.
5. Build image/service yang berubah.
6. Terapkan migration dengan `db:deploy`; jangan memakai reset di produksi.
7. Recreate service.
8. Verifikasi health, login, workspace context, consumer queue, session readiness,
   satu search staging, ingestion, dan laporan.

```powershell
git pull --ff-only
pnpm install --frozen-lockfile
pnpm config:check
pnpm typecheck
pnpm test
docker compose -f compose.yml build
docker compose -f compose.yml up -d
docker compose -f compose.yml ps
```

Sesuaikan file Compose dengan deployment. Dokploy umumnya memakai environment
dan database eksternal; jangan berasumsi service PostgreSQL berada dalam project
yang sama.

## 9. Pembersihan Docker

Pemeriksaan read-only:

```powershell
docker system df
docker compose -f compose.yml ps
docker volume ls
```

Pembersihan cache build yang tidak menghapus named volume:

```powershell
docker builder prune -f
```

Recreate container tanpa menghapus data:

```powershell
docker compose -f compose.yml down
docker compose -f compose.yml up -d --build
```

**Jangan menjalankan `docker compose down -v` dalam maintenance rutin.** Opsi
`-v` menghapus named volume project, termasuk session, queue state, cache
persisten, dan database lokal bila ada. Penghapusan volume hanya dilakukan jika
target volume sudah diinventarisasi, backup teruji, dan kehilangan datanya memang
disetujui.

## 10. Kebijakan log dan secret

- Jangan log request header authorization, cookie, session JSON, API key, token
  reset password, atau full environment.
- Request dapat ditelusuri melalui `X-Request-ID`, correlation ID, execution ID,
  registry job ID, dan external job ID.
- Log runtime, `.turbo`, `.next`, `dist`, `__pycache__`, dan `tmp`
  adalah generated artifact dan tidak boleh di-commit.
- Terapkan rotasi log Docker. Tindak storage sebelum 90%.
- Pertahankan migration, seed yang dibutuhkan, dan laporan final sesuai retention.

## 11. Matriks respons insiden

| Gejala              | Pemeriksaan pertama                              | Hindari                               |
| ------------------- | ------------------------------------------------ | ------------------------------------- |
| API tidak sehat     | log API, DB, Redis, RabbitMQ, migration          | rebuild semua tanpa membaca error     |
| Queue menumpuk      | consumer, heartbeat, rate limit, upstream status | menaikkan concurrency langsung        |
| Session invalid     | status session dan failure classification        | retry cepat pada cookie yang sama     |
| Hasil final sedikit | selection funnel                                 | menambah limit tanpa melihat filter   |
| Komentar lambat     | requested/queued/pending dan session wait        | membatalkan job yang masih progres    |
| AI lama             | stage, provider route, timeout, attempt          | stop execution saat analisis berjalan |
| Disk penuh          | `docker system df`, log, output, DB              | menghapus named volume secara massal  |

## 12. Checklist selesai

- Seluruh service yang diperlukan healthy.
- Tidak ada migration pending yang tidak direncanakan.
- Queue consumer tunggal/berjumlah sesuai konfigurasi.
- Session ready tidak menampilkan material rahasia.
- Scheduler uji mencapai terminal status.
- Dataset dan komentar tidak berulang.
- Laporan menyebut coverage parsial bila ada kegagalan.
- Tidak ada secret atau file non-dokumentasi ikut ter-commit.
