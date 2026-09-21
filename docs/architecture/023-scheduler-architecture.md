# Arsitektur Scheduler O.M.E.G.A

Status: **implemented**

Versi dokumentasi: **2.0**

Terakhir diverifikasi: **21 September 2026**

## Tujuan

Scheduler mengorkestrasi pengumpulan posting, adaptive recovery, seleksi dataset,
pengambilan komentar, dan analisis AI. Scheduler tidak mengimplementasikan
scraper; pekerjaan platform dikirim melalui Engine service dan Engine
Orchestrator.

## Komponen

```text
SchedulerController
  -> SchedulerService
     -> SchedulerRepository (PostgreSQL)
     -> QueueInfrastructureService (RabbitMQ)
        -> SchedulerJobProcessor
           -> EngineService
              -> engine queue
              -> Engine Orchestrator
              -> platform engine
           -> Dataset ingestion / Dataset Center
           -> ReportService (comments)
           -> ReportAiService
```

State eksekusi disimpan pada PostgreSQL. RabbitMQ adalah transport pekerjaan,
bukan sumber kebenaran tunggal. Redis dipakai untuk cache dan execution lock.

## Model persisten

### Scheduler

Menyimpan workspace, investigation, nama unik dalam workspace, trigger type,
cron/interval, priority, status, retry policy, konfigurasi, dan waktu run.

Status scheduler:

- `CREATED`
- `SCHEDULED`
- `QUEUED`
- `RUNNING`
- `PAUSED`
- `FAILED`
- `COMPLETED`
- `CANCELLED`

### SchedulerExecution

Menyimpan satu pelaksanaan konkret: status job, attempt, waktu, error,
correlation ID, validation status, planned target, dan `progressState`.

### SchedulerQueue

Menyimpan payload dispatch, priority, lock owner/time, `availableAt`, dan
status queue.

### SchedulerHistory

Menyimpan event timeline yang ditampilkan pada riwayat schedule.

## API

Semua path di bawah memakai prefix `/api/v1`, Bearer JWT, workspace context,
dan permission yang sesuai.

| Method | Path                                                             | Fungsi                                      |
| ------ | ---------------------------------------------------------------- | ------------------------------------------- |
| GET    | `/schedulers`                                                    | Daftar schedule                             |
| POST   | `/schedulers`                                                    | Membuat schedule                            |
| GET    | `/schedulers/:id`                                                | Detail, termasuk schedule yang soft-deleted |
| PUT    | `/schedulers/:id`                                                | Memperbarui konfigurasi                     |
| DELETE | `/schedulers/:id`                                                | Menghapus schedule                          |
| POST   | `/schedulers/:id/pause`                                          | Menjeda trigger berikutnya                  |
| POST   | `/schedulers/:id/resume`                                         | Melanjutkan schedule                        |
| POST   | `/schedulers/:id/run`                                            | Menjalankan sekarang                        |
| POST   | `/schedulers/:id/refresh`                                        | Membuat refresh manual                      |
| POST   | `/schedulers/:id/stop`                                           | Menghentikan execution aktif                |
| GET    | `/schedulers/:id/history`                                        | Timeline                                    |
| GET    | `/schedulers/:id/executions`                                     | Daftar execution                            |
| GET    | `/schedulers/:id/executions/:executionId`                        | Detail execution                            |
| GET    | `/schedulers/:id/executions/:executionId/status`                 | Status ringkas                              |
| DELETE | `/schedulers/:id/executions/:executionId`                        | Hapus execution sesuai policy               |
| POST   | `/schedulers/:id/executions/:executionId/reanalyze`              | Analisis ulang sinkron/legacy               |
| POST   | `/schedulers/:id/executions/:executionId/reanalysis-jobs`        | Mulai job analisis ulang                    |
| GET    | `/schedulers/:id/executions/:executionId/reanalysis-jobs/:jobId` | Status reanalysis                           |
| GET    | `/schedulers/:id/queue`                                          | Queue schedule                              |
| GET    | `/schedulers/:id/metrics`                                        | Metrik schedule                             |

Create/Update memvalidasi trigger. Interval minimum adalah 30 detik; retry
delay 1–3600 detik; max retry 0–10.

## Pipeline execution

### 1. Claim dan progress plan

Processor hanya mengambil execution berstatus queued/running. Execution queued
ditandai running secara atomik. Platform plan, target, comment plan, dan window
tanggal dipublikasikan sebelum preflight agar UI tidak menampilkan placeholder
yang keliru.

### 2. Dataset preflight

Dataset Center menyediakan:

- candidate cache;
- exclusion ID untuk deduplikasi;
- coverage per keyword/platform;
- sumber yang sudah pernah dinormalisasi.

Cache tidak membatalkan fixed primary acquisition. Tujuannya memperkaya dan
mencegah pengulangan, bukan mengganti pengambilan data baru.

### 3. Primary acquisition

Keyword adalah unit kerja. Frasa dengan spasi tetap satu logical query; hanya
input yang memang dipisah menjadi beberapa keyword menjadi grup terpisah.

Per keyword:

1. wave 1 menjalankan Instagram dan News paralel;
2. wave 2 menjalankan TikTok dan Twitter paralel;
3. masing-masing lane platform tetap mengikuti rate limiter;
4. mode `separate` memberi cooldown acak 60–120 detik secara default sebelum
   keyword berikutnya.

Search/discovery Instagram dan TikTok serial pada scope platformnya.

### 4. Adaptive recovery

Recovery budget:

- keyword baru: dua ronde;
- keyword yang sudah ada di Dataset Center: satu ronde.

Recovery tetap dilakukan per platform sesuai shortfall dan health. Scheduler
berhenti bila target tercapai, sumber habis, ronde tidak menambah kandidat unik,
provider cooldown, atau budget waktu habis.

| Platform  | Strategi recovery                                                   |
| --------- | ------------------------------------------------------------------- |
| Instagram | Rotasi keyword/hashtag recent dan variasi hashtag terkendali        |
| TikTok    | `keyword_search`, query levels, recovery Top page human-scroll      |
| Twitter   | Query variants serta produk Latest/Media/Top                        |
| News      | Variasi editorial terbatas; berhenti setelah tidak ada artikel unik |

TikTok menonaktifkan inline scheduler retry agar timeout transport tidak
berlipat sebelum recovery. Cursor TikTok disimpan per `query + mode`.

### 5. Normalisasi, relevansi, dan deduplikasi

Logical query tetap dipertahankan walaupun retrieval memakai alias. Hasil hanya
dapat diatribusikan ke keyword bila matcher konsep wajib lolos.

- `single`: pencarian/frasa tunggal yang lebih longgar.
- `all_terms`: semua kelompok istilah wajib cocok.
- `separate`: setiap input keyword diproses dan dihitung sendiri.
- `strict`: context lengkap wajib.
- `broad`: acquisition boleh luas, tetapi hasil final tetap divalidasi.

Deduplikasi memakai identitas platform, external ID, dan URL kanonis. Satu URL
yang relevan pada dua keyword dapat mengisi coverage kedua keyword, tetapi card
final tetap hanya satu.

### 6. Filter display

Filter tanggal, engagement, dan target final diterapkan di Core API/Dataset
Center, bukan dimasukkan ke request search engine.

```text
minLikes OR minComments OR minViews OR minShares
```

Hanya threshold yang diisi yang berpartisipasi. Bila tidak ada threshold,
engagement filter otomatis lolos.

### 7. Snapshot final dan komentar

Snapshot final digunakan bersama oleh card UI dan denominator komentar. Ini
mencegah posting yang masuk belakangan ke Dataset Center mengubah jumlah target
di tengah execution.

Komentar hanya untuk Instagram, TikTok, dan Twitter, serta hanya untuk posting
yang memiliki indikasi komentar. Target dikelompokkan per platform. Queue
creation diberi gap kecil dan cooldown per batch; engine tetap menerapkan
session gap dan concurrency sendiri.

Kondisi komentar:

- satu session gagal: engine mencoba lane/session sehat lain;
- semua lane tidak tersedia: circuit breaker platform dibuka dan platform lain
  dilanjutkan;
- false-empty/timeout retryable: retry terminal terbatas sesuai environment;
- deadline tercapai: pending job dibatalkan dan hasil sukses dipakai;
- kegagalan parsial: laporan tetap dibuat dan execution ditandai partial bila
  coverage tidak lengkap.

## Seleksi komentar

Kandidat maksimal 100 per post. Validasi membuang:

- teks kosong atau kurang dari tiga karakter alfanumerik;
- pola spam;
- duplikat berdasarkan comment ID atau fallback author/text/time.

Data valid disimpan. Top Comment hanya memakai komentar dengan like positif.
Tie-breaker: like, reply, waktu, lalu external ID. Scheduler memilih
`top_engagement` kecuali `latest_activity` diminta.

## Analisis AI

Tahapan progress:

- `preparing_analysis`
- `comment_stance`
- `platform_analysis`
- `cross_platform_synthesis`
- `executive_analysis`
- `report_generation`

Retry analisis dan timeout dibatasi environment. Degraded/fallback bukan alasan
untuk menghentikan execution secara manual. Produk akhir memakai snapshot sumber
execution agar provenance tetap stabil.

## Status selesai

- **Completed**: target dan coverage wajib terpenuhi.
- **Partial success**: ada hasil berguna, tetapi validation, platform, posting,
  atau komentar tidak lengkap.
- **Failed**: pipeline tidak dapat menghasilkan hasil yang dapat dipakai.
- **Cancelled**: operator atau lifecycle membatalkan execution.

Schedule recurring kembali ke status scheduled setelah execution sukses.

## Observability

Gunakan:

- `progressState.currentTask` dan worker;
- `scrapedDatasets` untuk coverage engine;
- `datasets` untuk hasil final;
- `selectionFunnel` untuk penyebab penyusutan;
- `dedupeDiagnostics`;
- `commentCoverage` dan `commentProgress`;
- `ScrapingTrace` dengan correlation/execution ID;
- EngineJob beserta external job ID.

Status UI bukan satu-satunya bukti. Cocokkan dengan database dan upstream status
sebelum memutuskan job macet.

## Invariant keamanan

- Seluruh operasi workspace-isolated.
- Permission backend tetap otoritatif.
- Display threshold tidak boleh masuk ke request engine.
- Search TikTok/Instagram tidak boleh dinaikkan concurrency tanpa menilai risiko
  session.
- Rate limit/provider cooldown bukan kegagalan untuk retry cepat.
- Cookie, API key, dan session payload tidak boleh berada di progress state,
  trace detail, atau log.

## Test yang relevan

- `scheduler.service.spec.ts`
- `scheduler-job.processor.spec.ts`
- `scheduler-query.spec.ts`
- `scheduler-time-spacing.spec.ts`
- `comment-selection.spec.ts`
- `engine-session-lifecycle.spec.ts`
- `engine-terminal-ingestion.spec.ts`
- test classifier/search TikTok di source engine

Perubahan pipeline harus menambah atau memperbarui test terdekat, bukan hanya
mengandalkan satu schedule manual.
