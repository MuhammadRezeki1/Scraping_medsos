# Handbook Maintenance O.M.E.G.A

Status: **kanonis untuk implementasi aktif**

Terakhir diverifikasi: **21 September 2026**

Dokumen ini memetakan codebase, business flow, boundary service, data penting,
queue, RBAC, serta titik rawan maintenance. Gunakan bersama runbook operasi,
scraping guide, dan dokumentasi API.

## 1. Gambaran sistem

```text
Browser pengguna
  -> apps/web (Next.js)
  -> apps/api (NestJS Core API, auth, RBAC, scheduler, dataset, report, AI)
  -> RabbitMQ (scheduler dan engine job)
  -> services/engine-orchestrator (kontrak HTTP internal)
  -> engine Instagram / TikTok / Twitter / News
  -> apps/api (normalisasi dan ingestion)
  -> PostgreSQL (job, dataset, komentar, analisis, laporan, audit)
  -> apps/web (monitoring dan hasil)

Redis
  -> read cache, lock eksekusi, dan state ringan
```

Core API adalah boundary autentikasi dan workspace. Engine Orchestrator tidak
menggantikan Core API; service itu menormalkan HTTP/auth/status platform.
Scraper Python tidak diimpor langsung oleh Core API.

## 2. Peta codebase dan ownership

| Area                              | Tanggung jawab                                                   | Titik masuk penting                                          |
| --------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------ |
| `apps/web`                        | UI, route dashboard, permission-aware navigation, polling status | `src/app`, `src/features`, `src/components/layout`           |
| `apps/api`                        | Auth, RBAC, scheduler, queue, dataset, laporan, AI, audit        | `src/app.module.ts`, `src/modules`, `prisma/schema.prisma`   |
| `services/engine-orchestrator`    | Registry dan translasi request/response engine                   | registry, HTTP client, engine controller                     |
| `packages/engine-contracts`       | Platform, actor, parameter, dan kontrak bersama                  | `src/actor.ts`, `src/session.ts`                             |
| `engines/sources/instagram`       | Search, detail, komentar, pool session Instagram                 | FastAPI/worker dan `engine_instagram`                        |
| `engines/sources/tiktok`          | Adapter, search bertingkat, browser/session, komentar            | adapter dan `backend/engine`                                 |
| `engines/sources/twitter`         | Search X/Twitter dan replies melalui account pool                | API dan worker Twitter                                       |
| `engines/sources/news`            | Pencarian artikel dan normalisasi sumber berita                  | API/worker News                                              |
| `infrastructure` dan Compose root | Service, network, healthcheck, volume                            | `compose.yml`, `compose.dokploy.yml`, `infrastructure/*.yml` |
| `tools`                           | Launcher, pemeriksaan config/port, actor CLI, export seed        | script `.mjs`/PowerShell                                     |

Daftar file lengkap berada di [FILE_INVENTORY.md](FILE_INVENTORY.md). Inventaris
menjelaskan keberadaan file, sedangkan handbook ini menjelaskan hubungan bisnisnya.

## 3. Domain Core API

| Modul                               | Fungsi bisnis                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------------- |
| Auth, Settings, Workspace           | Login, sesi user, context workspace, user, role, permission                       |
| Engine                              | Registry workspace, credential integrasi, dispatch, status, result, session       |
| Scheduler                           | Jadwal, execution, queue, recovery, komentar otomatis, analisis                   |
| Dataset                             | Corpus posting/komentar, keyword, snapshot metrik, deduplikasi, analysis workflow |
| Report                              | Scrape manual, enrichment komentar, ringkasan AI, produk intelijen, export        |
| Monitoring dan Adaptive Reliability | Health, trace, incident, heartbeat, metrik misi                                   |
| Runtime dan Browser                 | Lifecycle runtime/browser yang dikelola Core API                                  |
| Alert dan Audit                     | Alert/rule, acknowledgement, resolution, serta jejak tindakan                     |

## 4. Business flow scheduler

### 4.1 Pembuatan dan pemicu

Scheduler menyimpan trigger, cron/interval, priority, retry, konfigurasi, dan
investigation. Eksekusi dapat berasal dari clock/cron, run manual, atau refresh.
Setiap execution dan queue item selalu terikat `workspaceId`.

### 4.2 Preflight dan acquisition

1. Execution berubah dari queued ke running.
2. Scheduler membatalkan collector otomatis berprioritas lebih rendah agar tidak
   berebut session dengan misi aktif.
3. Dataset Center dibaca sebagai cache dan konteks deduplikasi.
4. Primary acquisition tetap dijalankan; cache tidak membatalkan fixed run.
5. Per keyword, platform berjalan dalam dua wave seimbang:
   `instagram + news`, lalu `tiktok + twitter`.
6. Pada mode keyword terpisah, jeda acak antar-keyword mengikuti
   `SCHEDULER_INTER_KEYWORD_COOLDOWN_MIN_MS` sampai
   `SCHEDULER_INTER_KEYWORD_COOLDOWN_MAX_MS`.

Budget kandidat mentah bukan jumlah hasil final:

| Platform  | Budget/target acquisition scheduler                                     |
| --------- | ----------------------------------------------------------------------- |
| Instagram | sampai 300 kandidat unik                                                |
| TikTok    | 50 kandidat per job/lane scheduler                                      |
| Twitter   | sampai 300 kandidat unik; broad dapat memperluas pool sampai batas aman |
| News      | pool discovery sampai 350 artikel                                       |

Jumlah final tetap dibatasi target UI per keyword/platform setelah semua filter.

### 4.3 Recovery

- Keyword-platform baru mendapat primary acquisition dan maksimal dua recovery.
- Keyword yang sudah memiliki state Dataset Center mendapat primary dan maksimal
  satu recovery.
- Recovery bersifat best-effort dan berhenti bila target tercapai, sumber habis,
  tidak ada pertumbuhan unik, batas waktu tercapai, atau provider membatasi akses.
- TikTok primary memakai signed Search API. Recovery memakai keyword actor dan
  Top page human-scroll sesuai query level; cursor dipisahkan berdasarkan
  `query + mode`.
- Instagram mengganti lane keyword/hashtag secara terkendali.
- Twitter merotasi Latest/Media/Top dan dapat memperluas pool bila coverage
  engagement belum cukup.
- News menggunakan variasi editorial terbatas dan berhenti setelah ronde tanpa
  artikel unik.

### 4.4 Validasi dan hasil final

```text
kandidat engine
  -> normalisasi identitas dan metrik
  -> deduplikasi platform + URL/external ID
  -> atribusi keyword dan validasi konsep wajib
  -> rentang tanggal
  -> filter engagement dari Dataset Center
  -> ranking
  -> target final per keyword/platform
```

Filter engagement (`minLikes`, `minComments`, `minViews`, `minShares`)
memakai semantik **OR**: posting lolos bila memenuhi salah satu threshold yang
diisi. Threshold ini tidak dikirim ke search engine. Pemisahan ini mencegah
engine membuang kandidat yang sebenarnya dapat lolos pada metrik lain.

Mode strict/all-terms mempertahankan seluruh kelompok konsep wajib. Contoh
`karhutla riau` harus memuat konsep kebakaran hutan/lahan dan lokasi Riau atau
alias wilayah yang dikurasi; query tidak boleh turun menjadi hanya `karhutla`
atau hanya `riau`.

### 4.5 Komentar

Jika `includeTopComments=true`:

1. Scheduler membekukan snapshot posting final.
2. News dilewati karena tidak memiliki actor komentar sosial.
3. Postingan Instagram/TikTok/Twitter hanya diantrikan bila metadata menyatakan
   ada komentar atau komentar sudah tersimpan.
4. Target dikelompokkan per platform untuk menghindari cold-start engine bolak-balik.
5. Actor yang dipakai:
   - Instagram post: `post_comments_only`
   - Instagram Reel: `reels_comments`
   - TikTok: `video_comments`
   - Twitter: `twitter_tweet_replies`
6. Setiap post memiliki `schedulerTaskKey` deterministik agar redelivery/retry
   tidak membuat target yang sama tanpa kendali.
7. Scheduler menunggu terminal status, tetapi meneruskan laporan dengan hasil
   parsial bila deadline/circuit breaker tercapai.

Budget acquisition komentar scheduler minimal 50 dan maksimal 100 komentar per
post. Semua komentar valid yang berhasil diambil dapat disimpan. Tampilan Top
Comment memilih komentar dengan like positif dan default scheduler mengurutkan
berdasarkan engagement. Kandidat kosong, emoji-only, spam, dan duplikat dibuang.

`Menyiapkan antrean komentar` bukan otomatis berarti macet. Periksa
`commentCoverage`, `commentProgress`, engine jobs, session wait, dan deadline
sebelum melakukan restart.

### 4.6 Analisis AI dan laporan

Setelah posting dan komentar mencapai kondisi terminal, pipeline AI menjalankan:

1. persiapan sumber;
2. klasifikasi stance komentar;
3. analisis per platform;
4. sintesis lintas platform;
5. analisis eksekutif;
6. pembentukan laporan dan Copy WA.

Analisis memiliki retry terbatas dan fallback parsial/lokal sesuai service.
Jangan menghentikan execution hanya karena UI sudah menampilkan tahap AI.

## 5. TikTok classifier dan variasi query

Classifier tidak menggunakan kapitalisasi sebagai bukti bahwa input adalah nama
orang. Jenis yang dikenal:

- `entity`: entitas dengan profil alias terkurasi;
- `possible_entity`: frasa 2–4 kata yang belum terverifikasi;
- `issue_location`: isu dan lokasi yang keduanya dikenal;
- `issue_entity`: isu dan entitas yang keduanya dikenal;
- `special_phrase`: frasa/isu lain.

Tiap level dibatasi maksimal tiga lane:

- Level 1: frasa asli, bentuk rapat, hashtag rapat dalam mode Top.
- Level 2: frasa asli mode Latest serta alias/sinonim terkurasi.
- Level 3: konteks/subwilayah terkurasi yang tetap mempertahankan konsep wajib.

Contoh profil aktif mencakup Haji Isam, Prabowo, banjir Demak, KKB Papua, dan
karhutla Riau. Frasa asing yang hanya tampak seperti nama tidak diberi alias
atau konteks spekulatif. Tambahkan alias hanya jika identitasnya terverifikasi,
kemudian tambahkan test classifier dan test relevansi Core API.

Known edge case: suatu level recovery dapat mempunyai rencana query kosong.
Job `EMPTY_RESULT` pada kondisi ini bersifat nonfatal dan tidak berarti session
invalid. Diagnosis harus melihat `planned_query_lanes`, `executed_queries`,
dan pertumbuhan video ID unik.

## 6. Session, rate limit, dan data sensitif

- Session platform dikelola melalui endpoint Core API/Orchestrator; jangan
  membagikan file cookie antar pengguna atau memasukkannya ke Git.
- Instagram discovery menggunakan satu lane; komentar dapat memakai maksimal
  dua lane. TikTok discovery satu lane; komentar memiliki scope concurrency
  tersendiri dan jumlah efektif tetap bergantung pada session sehat.
- Session yang challenged/invalid dikarantina oleh engine. Platform baru
  dihentikan ketika semua lane/session yang dapat dipakai tidak tersedia.
- `rate_limited` dan provider cooldown tidak boleh dipaksa retry cepat karena
  dapat memperpanjang blok.
- Log hanya boleh menyimpan ID session/job dan alasan teredaksi, bukan cookie,
  authorization header, API key, atau payload session.
- Backup session dan `.env` harus disimpan di media privat terenkripsi, terpisah
  dari repository.

## 7. Data persisten dan deduplikasi

| Model                                                                   | Fungsi                                      |
| ----------------------------------------------------------------------- | ------------------------------------------- |
| `Scheduler`, `SchedulerExecution`, `SchedulerQueue`, `SchedulerHistory` | Definisi jadwal, execution, queue, timeline |
| `Engine`, `EngineJob`, credential/session engine                        | Dispatch dan hasil upstream                 |
| `DatasetKeyword`, `DatasetPost`, `DatasetSnapshot`, `DatasetComment`    | Corpus ter-normalisasi dan histori metrik   |
| `ScrapingTrace`, `PlatformHealth`, `WorkerHeartbeat`                    | Observability dan diagnosis                 |
| `Report`, `ReportVersion`, `ReportAiJob`                                | Produk laporan dan job AI                   |
| `User`, `Role`, `Permission`, `UserWorkspace`                           | Identitas, workspace, dan RBAC              |

`DatasetPost` unik berdasarkan workspace, platform, dan external ID. Deduplikasi
tambahan memakai URL kanonis; domain Twitter dinormalisasi ke X, query string
dihapus, dan path post/reel/video/status distabilkan. `DatasetComment` unik per
post dan external comment ID.

## 8. RBAC dan menu

Backend permission adalah kontrol keamanan; penyembunyian menu frontend hanya
lapisan presentasi. Role aktif UI adalah Administrator dan Analyst.

- Administrator mengelola session, engine, AI routing, workload, user/role, dan
  seluruh operasi scheduler.
- Analyst dapat melihat collection per platform, membuat/menjalankan scheduler,
  mengolah dataset/monitoring sesuai permission, tetapi tidak memperoleh menu
  Active Sessions, AI Routing, System Monitor, atau User Access tanpa permission.
- Sidebar memeriksa permission efektif dari context user. Perubahan matrix UI
  harus selalu disertai pemeriksaan decorator `@RequirePermissions` di backend.

Jangan menganggap role default sama dengan permission efektif. Membership
workspace dan daftar permission dari server tetap otoritatif.

## 9. Queue, retry, dan idempotensi

- RabbitMQ memisahkan queue scheduler dan queue engine.
- Scheduler queue default serial (`SCHEDULER_QUEUE_CONCURRENCY=1`).
- Rate limiter Core API mempunyai scope platform terpisah; komentar Instagram
  dan TikTok mempunyai scope khusus.
- Engine job persisten menyimpan external job ID. Setelah restart/redelivery,
  worker melanjutkan polling job upstream yang sama bila ID tersebut tersedia.
- Ingestion menggunakan upsert/deduplikasi sehingga terminal job yang dipolling
  ulang tidak seharusnya menggandakan dataset.
- Retry hanya untuk kegagalan yang diklasifikasikan retryable. Session invalid
  dan rate limit/provider cooldown memerlukan tindakan/cooldown, bukan retry loop.

## 10. Kontrak perubahan

| Perubahan        | Wajib diperiksa                                                                |
| ---------------- | ------------------------------------------------------------------------------ |
| Actor/parameter  | actor catalog, DTO, Orchestrator client, engine route, contract test           |
| Scheduler/filter | DTO, processor, query matcher, display filter, progress UI, spec               |
| Komentar         | actor mapping, budget, queue gap, timeout, ingestion, Top Comment, AI coverage |
| Session          | session contract, sanitasi log, persistence volume, failover/cooldown          |
| Database         | schema, migration baru, seed idempotent, rollback/restore plan                 |
| RBAC             | backend permission, seed role, UI matrix, sidebar/command palette              |
| AI               | routing secret, timeout, retry, fallback, persisted provenance                 |

Jangan mengubah output publik atau nama status hanya di satu layer. Web, Core
API, database, queue, dan engine harus tetap memahami kontrak yang sama.

## 11. Checklist release

```powershell
git status --short
pnpm config:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
docker compose ps
```

Untuk perubahan platform, tambahkan smoke test actor yang relevan pada staging.
Verifikasi health, session readiness, satu search kecil, ingestion Dataset
Center, komentar bila relevan, dan pembentukan laporan. Jangan memakai akun
produksi untuk eksperimen agresif.

## 12. Referensi silang

- [Runbook operasi](OPERATIONS_MAINTENANCE.md)
- [Panduan scraping](SCRAPING_GUIDE.md)
- [Core API](api/README.md)
- [Arsitektur scheduler](architecture/023-scheduler-architecture.md)
- [Engine actor runtime](ENGINE_ACTOR_RUNTIME.md)
