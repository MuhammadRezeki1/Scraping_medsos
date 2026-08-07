# SIOS Scraping Guide

Status pengujian: 26 Juli 2026

Dokumen ini menjelaskan cara menjalankan scraper dari Web SIOS dan dari API
actor. Actor catalog yang dipakai Web, Core API, dan Engine Orchestrator berada
di `packages/engine-contracts/src/actor.ts`.

## 1. Status Runtime

| Platform  | Registrasi SIOS | Scraper siap          | Pengujian aktual                                                                                           | Prasyarat operator                                           |
| --------- | --------------- | --------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Instagram | Enabled         | Ya                    | `profile_summary` selesai dan menghasilkan 1 record                                                        | Session/cookie diperlukan untuk actor yang membutuhkan login |
| YouTube   | Enabled         | Ya                    | `search` selesai dan menghasilkan 1 record                                                                 | Tidak ada session untuk pencarian publik                     |
| Facebook  | Enabled         | Setelah session valid | Simpan/hapus Cookie-Editor JSON teruji melalui SIOS; session berlaku untuk 11 actor                        | Cookie `c_user` dan `xs`                                     |
| X/Twitter | Enabled         | Setelah session valid | Cookie-Editor JSON teruji dan otomatis dihubungkan ke akun aktif `twscrape` untuk 10 actor                 | Cookie `auth_token` dan `ct0`                                |
| LinkedIn  | Disabled        | Tidak dijalankan      | Dinonaktifkan secara default untuk mengurangi beban runtime; aktifkan profil Compose hanya saat diperlukan | Cookie `li_at` jika diaktifkan                               |
| TikTok    | Enabled         | Setelah session valid | Backend FastAPI dan adapter canonical sehat; seluruh 11 pemetaan actor lulus contract test                 | Cookie TikTok yang valid                                     |
| News      | Enabled         | Ya                    | `keyword_search` selesai dan menghasilkan 5 artikel melalui Wrapper, Orchestrator, dan Core API            | Tidak memerlukan session                                     |

`Enabled` berarti platform boleh dipakai oleh workspace. `Scraper siap` berarti
seluruh prasyarat eksternal seperti session login atau akun scraper juga sudah
tersedia. SIOS sengaja tidak melaporkan engine sehat apabila prasyarat tersebut
belum dipenuhi.

LinkedIn tidak ikut dijalankan oleh `pnpm dev:engines`. Untuk audit khusus
LinkedIn, aktifkan `ENGINE_LINKEDIN_ENABLED=true` dan jalankan Compose dengan
profil `linkedin`.

## 2. Menjalankan Stack

Untuk setup pertama, buat file environment lokal:

```powershell
Copy-Item .env.example .env
Copy-Item engines\runtime\.env.example engines\runtime\.env
Copy-Item engines\sources\instagram\.env.example engines\sources\instagram\.env
Copy-Item engines\sources\facebook\.env.example engines\sources\facebook\.env
Copy-Item services\engine-orchestrator\.env.example services\engine-orchestrator\.env
```

Ganti seluruh nilai `replace-with-*` dan samakan setiap upstream key dengan
`ENGINE_<PLATFORM>_API_KEY` pada `services/engine-orchestrator/.env`. Credential
Instagram dan Facebook dibuat melalui admin API engine masing-masing seperti
yang dijelaskan di `docs/ENGINE_ACTOR_RUNTIME.md`. Jangan commit file `.env`.

Jalankan dari root repository pada terminal terpisah:

```powershell
pnpm dev:engines
```

```powershell
pnpm dev:engine
```

```powershell
pnpm dev:api:manual
```

```powershell
pnpm dev:web
```

Periksa container:

```powershell
pnpm dev:engines:status
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
```

Alamat lokal utama:

| Service             | URL                            |
| ------------------- | ------------------------------ |
| Web                 | `http://127.0.0.1:3000`        |
| Core API            | `http://127.0.0.1:3100/api/v1` |
| Engine Orchestrator | `http://127.0.0.1:3200/api/v1` |
| X/Twitter           | `http://127.0.0.1:8001`        |
| Instagram           | `http://127.0.0.1:8100`        |
| LinkedIn            | `http://127.0.0.1:8200`        |
| Facebook            | `http://127.0.0.1:8300`        |
| YouTube             | `http://127.0.0.1:8500`        |
| TikTok Backend      | `http://127.0.0.1:8600`        |
| TikTok Adapter      | `http://127.0.0.1:8601`        |
| News                | `http://127.0.0.1:8700`        |

Jangan menjalankan dua proses Core API pada port `3100`. Script
`pnpm dev:api:manual` memeriksa port sebelum memulai NestJS.

## 3. Alur dari Web

### Role Administrator

1. Login dengan user yang memiliki role Administrator.
2. Buka `/engines`.
3. Pilih platform.
4. Pastikan engine workspace berstatus `enabled`.
5. Klik `Health` dan selesaikan prasyarat session/account apabila status bukan
   `healthy`.
6. Buka `/engine-sessions` atau tombol `Sessions` di `/engines`.
7. Pilih platform dan isi session sesuai tipe engine:
   - Instagram/Facebook: Cookie-Editor JSON.
   - LinkedIn: Cookie-Editor JSON mentah; SIOS mengonversi otomatis ke Playwright storage state.
   - X/Twitter: Cookie-Editor JSON mentah; SIOS mengimpor `auth_token` dan `ct0` sebagai akun aktif `twscrape`.
   - TikTok: Cookie-Editor JSON mentah; session diteruskan ke backend TikTok dan dipakai bersama oleh seluruh actor TikTok.
   - YouTube: tidak memerlukan session untuk search publik.
8. Simpan session lalu klik `Refresh` atau `Health`.
9. Pada `Integration API Keys`, klik `Buat API Key`.
10. Pilih actor yang boleh dipanggil.
11. Pilih scope `Execute`, `Status`, dan `Read result`.
12. Simpan `Client ID` dan `API Key` yang tampil. Secret API key hanya ditampilkan
    satu kali dan disimpan dalam bentuk hash di PostgreSQL.

Credential bersifat spesifik platform dan actor. Buat credential terpisah untuk
Instagram, Facebook, X/Twitter, LinkedIn, YouTube, dan TikTok.

### Role Operator

1. Buat atau pilih investigation di `/investigations`.
2. Buka `/reports`, klik `Buat Laporan`, lalu gunakan langkah `Scraping data`.
3. Pilih pencarian `Keyword` atau `Hashtag`. Masukkan maksimal 10 query yang
   dipisahkan dengan koma atau baris baru.
4. Isi context analisis agar AI menyimpulkan hasil sesuai tujuan investigasi.
5. Pilih Instagram, TikTok, Twitter/X, dan/atau News. News hanya tersedia untuk
   pencarian keyword. LinkedIn dan Facebook tidak termasuk pencarian laporan.
6. Atur limit setiap platform antara 5 sampai 40 postingan.
7. Klik `Jalankan scraping`. SIOS membuat satu job untuk setiap kombinasi
   query dan platform.
8. Tetap pada langkah scraping untuk melihat caption, media, likes, comments,
   views, dan metrik lain yang tersedia.
9. Refresh browser bila perlu. Job tetap berjalan karena status disimpan di
   PostgreSQL dan dispatch menggunakan RabbitMQ.
10. Setelah job terminal, lanjut ke `AI Analysis` dan klik `Summarize hasil`.
11. Hasil per tanggal juga tersedia pada `/monitoring`. Gunakan tab
    `Keyword Analysis` atau `Hashtag Analysis`, lalu filter tanggal dan jam WIB.
    Analisis muncul setelah hasil AI disimpan sebagai laporan.

### Role Analyst

Analyst menjalankan scraping dari `/reports`, tetapi menu dan endpoint daftar
`/engines` tidak tersedia. Ini memisahkan pekerjaan analisis dari administrasi
engine tanpa memblokir eksekusi aktor yang sudah disetujui.

Analyst juga dapat membuat, menjalankan, memperbarui, pause, dan resume
`Laporan Harian` dari `/schedulers`, sama seperti Operator. Permission
`engine.execute` dipakai melalui Reports dan Scheduler, sedangkan
`engine.read`/`engine.view` tetap tidak diberikan sehingga Engine Registry
tidak muncul di sidebar maupun Command Palette.

Pada form laporan, Analyst dapat mengaktifkan `Top comments` dan menentukan
limit 10 sampai 100 komentar untuk Instagram, TikTok, dan Twitter/X. Setelah
postingan selesai, SIOS memilih maksimal 10 postingan dengan engagement
tertinggi per platform, menjalankan actor komentar yang sesuai, lalu menampilkan
10 komentar dengan like terbanyak pada setiap postingan. News dilewati karena
tidak memiliki actor komentar sosial.

Langkah AI menghasilkan dua dokumen berbeda:

1. Analisis hasil scraping: ringkasan, isu, temuan, sentimen, dan rekomendasi
   berdasarkan context, postingan, artikel, serta komentar yang tersedia.
2. Produk intelijen: executive summary, key judgments, threat assessment,
   aktor/narasi, indikator, intelligence gaps, rekomendasi, dan confidence.

Job platform yang gagal tidak memblokir AI selama minimal satu job memiliki
hasil yang dapat dianalisis. Keduanya disimpan bersama laporan dan dapat dilihat
oleh Analyst serta Administrator sesuai permission workspace.

Beberapa actor dan platform dapat berjalan bersamaan. Default consumer Core API
memproses satu dispatch pada satu waktu melalui `ENGINE_QUEUE_CONCURRENCY=1` agar
container engine bergantian dan urutan prioritas tetap terjaga.
Dispatch untuk platform yang sama diserialkan agar batas concurrent engine tidak
terlampaui.

Konfigurasi AI hanya disimpan pada Core API:

```env
AI_API_BASE_URL=https://9router.netkrida.cloud/v1
AI_API_KEY=isi-api-key-provider
AI_MODEL=nama-model-opsional
```

Jika `AI_MODEL` kosong, Core API membaca model pertama dari endpoint
`/v1/models`. API key tidak pernah dikirim ke browser atau disimpan pada content
laporan. URL provider saja tidak cukup: endpoint `9router` membalas HTTP 401
tanpa API key yang aktif.

Untuk menjalankan Core API dan Engine Orchestrator tanpa watcher:

```powershell
pnpm --filter api build
pnpm --filter api start

pnpm --filter @sios/engine-orchestrator build
pnpm --filter @sios/engine-orchestrator start
```

Gunakan script `dev` hanya ketika memang membutuhkan kompilasi otomatis saat
mengubah source code.

Untuk penggunaan lokal sehari-hari, jalankan engine Docker satu kali lalu pakai
satu launcher yang aman terhadap port yang sudah terpakai:

```powershell
pnpm dev:engines
pnpm start:local
```

`start:local` menjalankan Web, Core API, dan Engine Orchestrator. Service yang
sudah aktif pada port `3000`, `3100`, atau `3200` akan dilewati sehingga tidak
terjadi `EADDRINUSE`.

Jika Facebook menampilkan `Facebook rejected the stored session`, cookie sudah
terbaca tetapi ditolak oleh server Facebook. Impor ulang Cookie-Editor JSON dari
sesi yang masih aktif. Engine akan menandai session sebagai `ready: false` dan
tidak menjalankan browser job berikutnya sampai cookies diganti.

## 4. API Actor SIOS

Semua platform memakai kontrak API yang sama:

```text
POST /api/v1/engine-access/{platform}/actors/{actorId}/run
GET  /api/v1/engine-access/{platform}/actors/{actorId}/jobs/{jobId}
GET  /api/v1/engine-access/{platform}/actors/{actorId}/jobs/{jobId}/result
POST /api/v1/engine-access/{platform}/actors/{actorId}/jobs/{jobId}/cancel
```

Header:

```text
X-SIOS-Client-ID: client_xxx
X-SIOS-API-Key: sios_xxx
```

Simpan credential di environment terminal:

```powershell
$env:SIOS_ENGINE_CLIENT_ID = "client_xxx"
$env:SIOS_ENGINE_API_KEY = "sios_xxx"
$investigationId = "<INVESTIGATION_ID>"
```

Contoh helper request:

```powershell
$headers = @{
  "X-SIOS-Client-ID" = $env:SIOS_ENGINE_CLIENT_ID
  "X-SIOS-API-Key" = $env:SIOS_ENGINE_API_KEY
}

$run = Invoke-RestMethod `
  -Method Post `
  -Uri "http://127.0.0.1:3100/api/v1/engine-access/instagram/actors/profile_summary/run" `
  -Headers $headers `
  -ContentType "application/json" `
  -Body (@{
    investigationId = $investigationId
    mode = "async"
    params = @{ username = "updatenusantaracom" }
  } | ConvertTo-Json -Depth 5)

$jobId = $run.jobId
```

Status:

```powershell
Invoke-RestMethod `
  -Uri "http://127.0.0.1:3100/api/v1/engine-access/instagram/actors/profile_summary/jobs/$jobId" `
  -Headers $headers
```

Hasil:

```powershell
Invoke-RestMethod `
  -Uri "http://127.0.0.1:3100/api/v1/engine-access/instagram/actors/profile_summary/jobs/$jobId/result" `
  -Headers $headers
```

Cancel:

```powershell
Invoke-RestMethod `
  -Method Post `
  -Uri "http://127.0.0.1:3100/api/v1/engine-access/instagram/actors/profile_summary/jobs/$jobId/cancel" `
  -Headers $headers
```

Ganti `platform` dan `actorId` pada URL sesuai credential yang dibuat. `jobId`
yang dipakai endpoint status/result/cancel adalah `jobId` upstream dari response
run, bukan `registryJobId`.

## 5. Instagram

### Profile

Actor: `profile_summary`

```powershell
pnpm engine:actor -- `
  --platform instagram `
  --actor profile_summary `
  --investigation "<INVESTIGATION_ID>" `
  --params '{"username":"updatenusantaracom"}'
```

Username boleh berupa `updatenusantaracom` atau URL profil lengkap. Adapter
menormalisasi URL sebelum dikirim ke scraper.

### Search Keyword

Actor: `keyword_search`

```powershell
pnpm engine:actor -- `
  --platform instagram `
  --actor keyword_search `
  --investigation "<INVESTIGATION_ID>" `
  --params '{"keyword":"Prabowo","max_posts":10,"max_hashtags":1,"per_hashtag_pages":1,"include_recent":true}'
```

Actor lain tersedia di catalog Web, termasuk `profile_posts`,
`hashtag_search`, `post_stats`, komentar, likes, dan reels.

Health:

```powershell
Invoke-RestMethod http://127.0.0.1:8100/api/v1/health
```

## 6. YouTube

YouTube public search tidak memerlukan session login.

Actor: `search`

```powershell
pnpm engine:actor -- `
  --platform youtube `
  --actor search `
  --investigation "<INVESTIGATION_ID>" `
  --params '{"target":"OpenAI","limit":5,"commentsPerVideo":0,"commentMode":"top","repliesPerComment":0}'
```

Actor lain:

| Actor     | Target              |
| --------- | ------------------- |
| `video`   | URL atau ID video   |
| `channel` | URL atau ID channel |
| `search`  | Keyword pencarian   |

Health:

```powershell
Invoke-RestMethod http://127.0.0.1:8500/health
```

## 7. Facebook

Facebook membutuhkan cookie login yang valid.

1. Login Facebook pada Chrome atau Firefox.
2. Export cookies sebagai JSON menggunakan Cookie-Editor.
3. Login ke SIOS sebagai Administrator, buka `/engine-sessions`, lalu pilih
   Facebook.
4. Tempel array JSON mentah, klik `Simpan Session`, dan konfirmasi dialog.
5. Pastikan status berubah menjadi `ready`. Session platform yang sama digunakan
   oleh seluruh actor ID Facebook yang tampil pada halaman tersebut.

Untuk import lewat CLI sebagai alternatif:

```powershell
cd engines\sources\facebook\backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python fb_session_manager.py
```

6. Pilih menu import cookies dan simpan ke `session/fb_session.json`.
7. Kembali ke root dan rebuild backend:

```powershell
cd ..\..\..\..
docker compose -f engines\sources\facebook\docker-compose.yml up -d --build
```

8. Pastikan `session_valid` bernilai `true`:

```powershell
(Invoke-RestMethod http://127.0.0.1:8300/api/v1/health).data.session_valid
```

9. Jalankan search:

```powershell
pnpm engine:actor -- `
  --platform facebook `
  --actor keyword_search `
  --investigation "<INVESTIGATION_ID>" `
  --params '{"keyword":"OpenAI","max_posts":10,"sort_by":"recent"}'
```

Queue producer dan worker Facebook berjalan terpisah. Job tetap dapat dipantau
dan dibatalkan lewat SIOS selama proses scraping.

## 8. X/Twitter

X/Twitter memakai database akun `twscrape`. SIOS dapat membentuk akun aktif
tersebut langsung dari Cookie-Editor JSON tanpa menyimpan password akun.

1. Login X/Twitter pada browser dan export Cookie-Editor JSON.
2. Buka `/engine-sessions`, pilih Twitter/X, lalu tempel JSON mentah.
3. Pastikan JSON mempunyai cookie `auth_token` dan `ct0`.
4. Klik `Simpan Session` dan konfirmasi dialog. Backend menyimpan cookie ke
   volume engine dan mengimpor akun internal `__sios_cookie_session__` ke
   `twitter_accounts.db`.
5. Pastikan status `ready`. Seluruh 10 actor ID Twitter memakai pool `twscrape`
   yang sama.

Import akun/password berikut tetap tersedia sebagai alternatif:

```text
username:password:email:email_password
```

6. Salin dan import ke container:

```powershell
docker cp .\twitter_accounts.txt twitter-engine:/data/twitter_accounts.txt
docker exec twitter-engine twscrape --db /data/twitter_accounts.db add_accounts /data/twitter_accounts.txt username:password:email:email_password
docker exec twitter-engine twscrape --db /data/twitter_accounts.db login_accounts
docker exec twitter-engine twscrape --db /data/twitter_accounts.db stats
```

7. Hapus file sementara dari container:

```powershell
docker exec twitter-engine rm /data/twitter_accounts.txt
```

8. Health harus mengembalikan `scraper.ready: true`:

```powershell
Invoke-RestMethod http://127.0.0.1:8001/health
```

9. Jalankan search:

```powershell
pnpm engine:actor -- `
  --platform twitter `
  --actor twitter_search_tweets `
  --investigation "<INVESTIGATION_ID>" `
  --params '{"keyword":"OpenAI","lang":"id","limit":10,"product":"Latest"}'
```

Tanpa akun aktif, job gagal dengan pesan
`Add and log in at least one Twitter account with twscrape`; job tidak akan
ditandai completed dengan nol data.

## 9. LinkedIn

LinkedIn membutuhkan Playwright storage state dengan cookie `li_at`.

1. Login LinkedIn pada browser dan export Cookie-Editor JSON.
2. Buka `/engine-sessions`, pilih LinkedIn, tempel JSON mentah, lalu klik
   `Simpan Session`.
3. SIOS memvalidasi `li_at`, mengonversi cookie ke Playwright storage state,
   dan menyimpannya pada volume wrapper. Pastikan status berubah menjadi
   `ready`; session ini digunakan oleh seluruh 15 actor ID LinkedIn.

Pembuatan storage state interaktif tetap tersedia sebagai alternatif:

```powershell
cd engines\sources\linkedin
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e .
playwright install chromium
python samples\create_session.py
```

4. Login manual, selesaikan CAPTCHA/2FA, dan tunggu feed terbuka.
5. Salin session ke volume wrapper lalu restart:

```powershell
cd ..\..\..
docker cp engines\sources\linkedin\linkedin_session.json linkedin-engine:/data/linkedin_session.json
docker restart linkedin-engine
```

6. Health harus mengembalikan `ready: true`:

```powershell
Invoke-RestMethod http://127.0.0.1:8200/health
```

7. Jalankan pencarian:

```powershell
pnpm engine:actor -- `
  --platform linkedin `
  --actor search_posts `
  --investigation "<INVESTIGATION_ID>" `
  --params '{"keyword":"OpenAI","limit":10,"max_scrolls":5}'
```

Session mengandung cookie login. File `linkedin_session.json` tidak boleh
di-commit atau dibagikan.

## 10. TikTok

SIOS menggunakan backend FastAPI dari submodule
`engines/sources/tiktok/backend`. Frontend bawaan repository tidak dijalankan.
Adapter tipis pada `engines/wrappers/tiktok-api` menerjemahkan backend tersebut
ke kontrak canonical SIOS tanpa menyalin logika scraper.

Jalankan backend dan adapter:

```powershell
docker compose --env-file .env -f engines/runtime/docker-compose.yml up -d --build tiktok-backend tiktok
```

Simpan Cookie-Editor JSON TikTok dari `/engine-sessions`, lalu periksa:

```powershell
Invoke-RestMethod http://127.0.0.1:8600/api/health
Invoke-RestMethod http://127.0.0.1:8601/health
```

Actor yang tersedia:

| Kategori    | Actor                                                                                 |
| ----------- | ------------------------------------------------------------------------------------- |
| Search      | `discover_search`, `keyword_search`, `hashtag_search`                                 |
| Deep search | `deep_keyword_search`, `deep_hashtag_search`                                          |
| Profile     | `profile_summary`                                                                     |
| Video       | `video_detail`, `video_comments`, `video_comments_replies_likers`, `video_checkpoint` |
| Batch       | `batch_videos`                                                                        |

Contoh keyword search:

```powershell
pnpm engine:actor -- `
  --platform tiktok `
  --actor keyword_search `
  --investigation "<INVESTIGATION_ID>" `
  --params '{"keyword":"OpenAI","max_posts":10,"max_hashtags":3}'
```

Tanpa session, job ditandai `failed` dengan pesan bahwa session TikTok belum
tersedia. Adapter tidak mengubah kegagalan autentikasi menjadi hasil kosong.

Cancel penuh tersedia untuk deep-search job yang menyediakan endpoint cancel
di backend sumber. Untuk job sinkron biasa, SIOS menghentikan polling adapter;
backend sumber belum menyediakan penghentian proses biasa.

## 11. Investigation dan Scheduler

Investigation adalah container kasus pada satu workspace. Engine job, browser
session, evidence, scheduler, dan report menempel pada investigation agar asal
data dan audit trail tidak tercampur.

Alur penggunaan:

1. Buka `/investigations`, buat kasus dengan platform dan target awal.
2. Klik `Run`. SIOS memindahkan status `DRAFT -> READY -> RUNNING`.
3. Buka `/engines`, pilih platform, actor, dan investigation yang sedang
   `READY` atau `RUNNING`.
4. Jalankan actor. Job masuk PostgreSQL lalu dikirim melalui RabbitMQ.
5. Refresh browser tidak membatalkan job. Pantau status pada Persistent Job
   Monitor dan buka hasil setelah `completed`.
6. Gunakan `Pause` untuk menghentikan dispatch baru, lalu `Resume` untuk
   melanjutkan. Gunakan `Stop` atau `Cancel` untuk menutup kasus.
7. Kumpulkan hasil relevan sebagai evidence dan susun report pada investigation
   yang sama.

Untuk scraping berkala, buka `/schedulers`:

1. Pilih investigation aktif.
2. Pilih jenis pencarian `Keyword` atau `Hashtag`.
3. Isi maksimal 10 query, misalnya `prabowo, gibran, makan bergizi`, lalu
   centang satu atau beberapa platform.
4. SIOS membuat task actor untuk setiap kombinasi query dan platform:
   Instagram/TikTok memakai `keyword_search` atau `hashtag_search`, Twitter
   memakai `twitter_search_tweets`, dan News memakai `keyword_search`.
   News hanya tersedia ketika jenis pencarian adalah keyword.
5. Pilih `Jam tertentu`, centang satu atau beberapa jam, lalu tentukan menit.
6. Simpan. Contoh pukul 08:15, 12:15, dan 20:15 menghasilkan cron
   `15 8,12,20 * * *` dengan timezone `Asia/Jakarta`.
7. Klik salah satu scheduler pada daftar untuk melihat detail cron, query,
   platform, actor, dan parameter yang akan dikirim.
8. Pilihan interval menjalankan actor setiap jumlah menit yang dipilih.
9. Pause, resume, atau jalankan manual dari daftar scheduler.

Scheduler mengorkestrasi dispatch lalu otomatis menjalankan AI summarize jika
minimal satu job menghasilkan data. Hasil scraping dan laporan AI tetap
tersimpan pada investigation serta ditampilkan pada detail Laporan Harian dan
Monitoring. Analyst tidak memerlukan akses halaman Engines untuk workflow ini.

Task untuk platform yang sama diproses berurutan agar tidak melewati batas
concurrent engine. Jika Core API restart saat scheduler berjalan, consumer
melanjutkan job yang sudah tersimpan. Job yang melewati timeout dibatalkan
sebelum retry agar slot platform tidak tertinggal dalam status aktif.

## 12. Verifikasi Database

Deploy tabel Prisma ke database `sios_dev`:

```powershell
$env:DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/sios_dev?schema=public"
pnpm --filter api db:generate
pnpm --filter api db:deploy
pnpm --filter api db:seed
```

Periksa tabel engine:

```sql
SELECT "workspaceId", "platform", "enabled"
FROM "Engine"
ORDER BY "workspaceId", "platform";

SELECT e."platform", j."status", j."target", j."externalJobId"
FROM "EngineJob" j
JOIN "Engine" e ON e."id" = j."engineId"
ORDER BY j."createdAt" DESC;

SELECT "name", "active", "scope" FROM "EngineCredential"
ORDER BY "createdAt" DESC;
```

Gunakan migration deploy. Jangan menjalankan `prisma migrate reset` pada
database yang juga berisi tabel aplikasi lain.

## 13. Checklist Troubleshooting

| Gejala                      | Pemeriksaan                                                                                               |
| --------------------------- | --------------------------------------------------------------------------------------------------------- |
| Tombol run disabled         | Pilih investigation, periksa permission `engine.execute`, dan pastikan engine workspace enabled           |
| Job hilang setelah refresh  | Pastikan Core API tersambung ke PostgreSQL dan query job memakai workspace aktif                          |
| Facebook `FB not logged in` | Simpan ulang Cookie-Editor JSON yang mempunyai `c_user` dan `xs`                                          |
| Twitter HTTP 503            | Simpan ulang Cookie-Editor JSON yang mempunyai `auth_token` dan `ct0`                                     |
| LinkedIn HTTP 503           | Simpan ulang Cookie-Editor JSON yang mempunyai `li_at`                                                    |
| TikTok session missing      | Simpan Cookie-Editor JSON TikTok di `/engine-sessions`, lalu ulangi health dan actor                      |
| Result ditolak              | Tunggu status `completed` dan pastikan scope `engine.result.read`                                         |
| External API 401            | Periksa Client ID/API Key dan status credential                                                           |
| External API 403            | Credential tidak memiliki platform, actor, atau action scope yang diminta                                 |
| Core API `EADDRINUSE 3100`  | Jalankan `pnpm dev:api:port`, lalu hentikan proses SIOS lama dengan `pnpm dev:api:stop` bila memang perlu |

## 14. Workflow Analyst dan Laporan Intelijen

Role Analyst dapat membuat dan menjalankan investigation dari
`/investigations`, kemudian menjalankan pengumpulan dari `/reports` atau
`/schedulers`. Menu Engines sengaja tidak ditampilkan untuk Analyst; eksekusi
tetap melalui Engine Orchestrator dan permission backend.

Workflow laporan manual:

1. Pilih investigation berstatus `READY` atau `RUNNING`.
2. Masukkan maksimal 10 keyword atau hashtag dan context analisis.
3. Pilih Instagram, TikTok, Twitter/X, dan/atau News. News hanya mendukung
   keyword.
4. Pilih rentang sumber `7 hari`, `14 hari`, atau `30 hari`. Pilihan ini
   diteruskan ke setiap actor sebagai batas pencarian dan diterapkan lagi oleh
   Core API sebelum data disimpan. Sumber yang mempunyai tanggal di luar
   rentang dibuang; hasil kosong pada rentang yang valid tetap berstatus
   `completed` dengan 0 temuan, bukan kegagalan engine.
5. Aktifkan komentar untuk mengambil maksimal 100 komentar per posting sumber.
   SIOS menyimpan dan menampilkan 10 komentar dengan like tertinggi per
   platform yang benar-benar dikembalikan engine.
6. Setelah minimal satu job memiliki data, buat `Analisis Sumber`. Job lain
   yang gagal tidak menghalangi analisis sumber yang tersedia.
7. Buat `Laporan Eksekutif`. Keluaran ini berisi situasi, dampak, outlook,
   key judgments, dan tindakan prioritas untuk pimpinan, bukan uraian proses
   scraping.
8. Simpan laporan. Detail laporan menyediakan dokumentasi sumber berpaginasi,
   ekspor PDF per bab, dan `Copy WA` untuk brief eksekutif ringkas.

Laporan Harian menjalankan workflow yang sama secara otomatis. Aktifkan
komentar, atur limitnya, dan pilih rentang 7/14/30 hari pada konfigurasi
scheduler. Setelah pengumpulan selesai, scheduler membuat Analisis Sumber lalu
Laporan Eksekutif secara berurutan untuk mengurangi burst ke provider AI.
Hasil tersimpan pada detail Laporan Harian dan pada tab `Analisa Harian` di
Monitoring. Tab `Keyword Analysis` dan `Hashtag Analysis` menampilkan laporan
manual, sedangkan `Hasil Scraping` menampilkan job sumber termasuk artikel
News.
