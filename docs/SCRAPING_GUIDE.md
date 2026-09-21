# Panduan Scraping O.M.E.G.A

Status: **implementasi aktif**

Terakhir diverifikasi: **21 September 2026**

Dokumen ini menjelaskan jalur scraping yang dipakai scheduler dan laporan.
Actor catalog kanonis berada di `packages/engine-contracts/src/actor.ts`.

## 1. Platform aktif

Environment Engine Registry saat ini hanya mendaftarkan:

| Platform  | Search scheduler                               | Komentar                               | Session                                           |
| --------- | ---------------------------------------------- | -------------------------------------- | ------------------------------------------------- |
| Instagram | `keyword_search` / `hashtag_search`            | `post_comments_only`, `reels_comments` | Cookie/session wajib untuk operasi terautentikasi |
| TikTok    | `keyword_search`; recovery tetap keyword actor | `video_comments`                       | Cookie/session wajib                              |
| Twitter/X | Twitter search actor sesuai kontrak            | `twitter_tweet_replies`                | Account/session twscrape wajib                    |
| News      | `keyword_search`                               | Tidak ada                              | Tidak memakai session sosial                      |

Folder engine lain dapat berada di repository, tetapi tidak otomatis aktif.
Periksa registry Orchestrator, bukan hanya struktur folder.

## 2. Menjalankan stack lokal

```powershell
Copy-Item .env.example .env
Copy-Item services\engine-orchestrator\.env.example services\engine-orchestrator\.env
pnpm install
pnpm dev:engines
pnpm start:local
```

`start:local` menjalankan Web, Core API, dan Engine Orchestrator serta
menghindari proses ganda pada port yang sudah dipakai. Alternatif terminal
terpisah:

```powershell
pnpm dev:engine
pnpm dev:api:manual
pnpm dev:web
```

Periksa:

```powershell
pnpm dev:engines:status
docker compose -f compose.yml ps
pnpm config:check
```

Port lokal default:

| Service             | Port |
| ------------------- | ---- |
| Web                 | 3000 |
| Core API            | 3100 |
| Engine Orchestrator | 3200 |
| Twitter             | 8001 |
| Instagram           | 8100 |
| TikTok backend      | 8600 |
| TikTok adapter      | 8601 |
| News                | 8700 |

## 3. Kontrak actor

Core API eksternal:

```text
POST /api/v1/engine-access/{platform}/actors/{actorId}/run
GET  /api/v1/engine-access/{platform}/actors/{actorId}/jobs/{jobId}
GET  /api/v1/engine-access/{platform}/actors/{actorId}/jobs/{jobId}/result
POST /api/v1/engine-access/{platform}/actors/{actorId}/jobs/{jobId}/cancel
```

Header integrasi:

```http
X-SIOS-Client-ID: <client-id>
X-SIOS-API-Key: <api-key>
```

Credential bersifat platform/actor/scope. Secret hanya boleh disimpan di secret
store atau environment dan tidak boleh dimasukkan ke dokumentasi maupun log.

CLI lokal:

```powershell
$env:SIOS_ENGINE_CLIENT_ID = "<client-id>"
$env:SIOS_ENGINE_API_KEY = "<api-key>"
pnpm engine:actor -- --platform tiktok --actor keyword_search --investigation "<id>" --params '{"keyword":"Haji Isam","max_posts":10}'
```

## 4. Pipeline pencarian scheduler

1. Scheduler membaca cache Dataset Center.
2. Primary acquisition tetap dijalankan.
3. Engine mengembalikan kandidat mentah tanpa filter tanggal/engagement schedule.
4. Core API menormalisasi record dan meng-upsert Dataset Center.
5. Recovery menambah lane bila coverage unik/final belum cukup.
6. Core API menerapkan konsep wajib, tanggal, engagement OR, deduplikasi, dan
   ranking.
7. Jumlah final dipotong sesuai target.
8. Bila komentar diaktifkan, hanya posting final yang eligible yang diteruskan.

Karena itu jumlah `candidate`, `scraped`, dan `hasil final` memang dapat
berbeda. Gunakan `selectionFunnel` untuk mengetahui penyebabnya.

## 5. Relevansi

### Strict

Setiap kelompok konsep wajib harus cocok. Sinonim dalam satu kelompok memakai
OR, sedangkan antar-kelompok memakai AND.

Contoh `karhutla riau`:

```text
(karhutla OR kebakaran hutan/lahan OR titik api)
AND
(riau OR pekanbaru OR dumai OR bengkalis OR kampar OR pelalawan OR siak OR rokan hilir)
```

### Broad

Acquisition boleh lebih luas untuk memperbesar recall, tetapi validasi final
tetap berjalan di Core API. Broad tidak berarti semua hasil engine otomatis
masuk laporan.

### Engagement

Threshold hanya diterapkan pada corpus yang sudah dipanen:

```text
min likes OR min comments OR min views OR min shares
```

Jangan menambahkan tanggal atau minimum engagement ke engine search hanya demi
menyamakan UI; hal itu dapat menghilangkan kandidat sebelum metrik lain dinilai.

## 6. Instagram

### Perilaku

- Search/discovery menggunakan satu scope concurrency.
- Candidate pool scheduler dapat mencapai 300 unik, tetapi hasil final tetap
  mengikuti target.
- Recovery dapat berganti antara keyword dan hashtag recent.
- Komentar post biasa dan Reel memakai actor berbeda.
- Komentar Core API dapat memakai maksimal dua lane; engine menentukan session
  sehat yang benar-benar tersedia.

### Proteksi session

Contoh default engine:

- gap antarpemakaian session: 45–90 detik;
- page gap: 5–10 detik;
- start stagger komentar: 15–30 detik;
- global access cooldown: 300 detik;
- suspected comment cooldown: 90 detik;
- explicit comment access cooldown: 900 detik.

Nilai efektif berasal dari environment deployment. Session juga mempunyai batas
umur, idle, dan jumlah job. Kena challenge, checkpoint, atau CAPTCHA harus
diklasifikasikan sebagai session problem; satu lane dikarantina tanpa langsung
mematikan lane sehat.

Jangan:

- menjalankan verifikasi login berulang saat job aktif;
- menghapus seluruh pool karena satu session gagal;
- menaikkan concurrency discovery;
- melakukan retry cepat saat provider cooldown;
- menyimpan Cookie-Editor JSON di Git atau tiket publik.

## 7. TikTok

### Primary dan recovery

- Primary memakai signed general Search API dengan mode Top/Latest yang eksplisit.
- Recovery scheduler memakai `keyword_search`, bukan actor hashtag terpisah.
- Mode recovery default engine adalah `page_only`: browser membuka halaman Top
  dan melakukan human-scroll.
- Cursor/state terpisah untuk setiap kombinasi `query + mode`.
- Hasil dideduplikasi berdasarkan video ID.
- Ekspansi berhenti ketika target tercapai, source habis, empty-scroll limit,
  deadline, atau challenge.

### Classifier dinamis

| Jenis             | Syarat                             |
| ----------------- | ---------------------------------- |
| `entity`          | Ada di profil entitas terkurasi    |
| `possible_entity` | Frasa 2–4 kata yang belum dikenal  |
| `issue_location`  | Isu dan lokasi sama-sama dikenali  |
| `issue_entity`    | Isu dan entitas sama-sama dikenali |
| `special_phrase`  | Frasa/isu lain                     |

Kapitalisasi tidak cukup untuk menetapkan sebuah nama. `possible_entity` hanya
mendapat bentuk konservatif dan tidak diberi alias spekulatif.

Level query maksimal tiga lane per level:

| Level    | Isi                                                     |
| -------- | ------------------------------------------------------- |
| 1 Top    | frasa asli, rapat, hashtag rapat                        |
| 2 Latest | frasa asli dan alias/sinonim terkurasi                  |
| 3 Latest | konteks/subwilayah terkurasi yang mempertahankan konsep |

Contoh Haji Isam:

- Level 1: `Haji Isam`, `hajiisam`, `#hajiisam`
- Level 2: `Haji Isam`, `Andi Syamsuddin Arsyad`
- Level 3: `Haji Isam Jhonlin`, `Haji Isam BYAN`

Contoh `karhutla riau` tidak pernah diturunkan menjadi `karhutla` atau
`riau` saja. Level 2 menggunakan sinonim isu + Riau; Level 3 memakai karhutla

- subwilayah + Riau.

### Human-scroll

Browser:

1. memasang response listener sebelum navigasi;
2. tetap pada tab Teratas;
3. menunggu warmup;
4. mencari scroll container yang benar;
5. menggerakkan mouse dan wheel dalam langkah acak;
6. menunggu lazy-load;
7. bila tidak bergerak, scroll ke kartu video terakhir dan memicu event;
8. berhenti setelah beberapa empty scroll berturut-turut atau target/deadline.

Jumlah batch bukan konstanta enam. Batas dihitung dari cursor, target, empty
scroll, dan safety cap. Kartu DOM yang tampak belum tentu menghasilkan payload
API yang dapat diparsing; diagnosis harus membandingkan `dom_video_count`,
`page_batches`, `api_fetched`, `page_fetched`, dan video ID unik.

### Rate limit/CAPTCHA

Cooldown antar-query engine default 8–15 detik. Jangan mengurangi gap atau
menambah session discovery. CAPTCHA berarti session/lane tidak aman untuk
diteruskan; ganti ke session siap lain atau tunggu cooldown. Sistem tidak boleh
mengotomatiskan penyelesaian CAPTCHA.

## 8. Twitter/X

- Search dapat memakai varian query yang tetap lolos logical query.
- Broad mode dapat memperluas candidate pool secara bertahap untuk coverage
  kualitas dan engagement.
- Recovery merotasi `Latest`, `Media`, dan `Top`.
- Replies memakai `twitter_tweet_replies` dengan tweet ID dan URL.
- Account/session unavailable dibedakan dari timeout/capacity.

Jangan menganggap jumlah raw tweet sama dengan hasil final. Retweet/duplicate,
relevansi, tanggal, official-original rules, dan threshold dapat mengurangi hasil.

## 9. News

- News hanya ikut keyword search, bukan komentar sosial.
- Pool discovery scheduler dapat lebih besar daripada target akhir.
- Recovery memakai variasi editorial terbatas.
- Setelah satu recovery tidak menambah artikel unik, scheduler tidak mengulang
  permintaan lebih besar yang kemungkinan mengembalikan RSS/source set sama.
- URL artikel dikanonisasi dan dideduplikasi sebelum laporan.

## 10. Scraping komentar

### Endpoint manual

`POST /api/v1/reports/scraping/comments` memerlukan Bearer JWT, workspace
context, dan permission `report.comments.enrich`. Endpoint menerima reference
job search yang sudah dimiliki workspace, investigation ID, dan limit komentar
per platform. Rincian kontrak ada di [api/README.md](api/README.md).

### Scheduler otomatis

Scheduler tidak sekadar memanggil semua post hasil engine. Ia:

- memakai snapshot hasil final;
- menolak News;
- menolak URL non-post;
- menolak posting tanpa indikasi komentar;
- mengurutkan target berdasarkan expected comments/engagement;
- membuat satu bounded job per post;
- memberi task key deterministik;
- menunggu terminal status atau deadline.

Budget komentar per post 1–100, dengan acquisition scheduler minimal 50 agar Top
Comment mempunyai pool memadai. Komentar valid dapat disimpan hingga budget,
sementara card laporan menampilkan Top Comment yang sudah diranking.

### Deduplikasi dan ranking

Identitas utama adalah platform comment ID. Bila ID tidak ada, fallback memakai
author + text + timestamp. Text kosong, emoji-only, pola spam, dan duplikat
dibuang. Likes nol/tidak tersedia tetap dapat disimpan tetapi tidak masuk Top
Comment.

## 11. Session API dan keamanan

Gunakan halaman Active Sessions atau endpoint Core API:

```text
GET    /api/v1/engines/:platform/session
POST   /api/v1/engines/:platform/session
POST   /api/v1/engines/:platform/session/clear
```

Core API meneruskan material session melalui boundary internal. UI tidak boleh
menampilkan kembali secret penuh. Setelah update:

1. cek status ready;
2. jalankan health;
3. lakukan satu smoke search kecil;
4. jangan langsung menjalankan banyak query/comment.

## 12. Troubleshooting cepat

| Gejala                                  | Data yang diperiksa                                              |
| --------------------------------------- | ---------------------------------------------------------------- |
| Kandidat nol                            | status/session, error code, searched sources, parser diagnostics |
| Kandidat banyak/final sedikit           | selection funnel dan filter                                      |
| TikTok kartu terlihat tetapi parsed nol | response payload, DOM count, scroll container, CAPTCHA           |
| Query level dilewati                    | cursor `query + mode`, exhausted state, target sudah tercapai    |
| Komentar tidak mulai                    | selected post snapshot, comment count, requested/queued          |
| Komentar parsial                        | per-platform circuit, timeout, failed target URL                 |
| Hasil berulang                          | external ID, canonical URL, matchedQueries, Dataset upsert       |

## 13. Checklist perubahan scraper

- Actor ID dan parameter tetap cocok dengan engine-contracts.
- Tidak ada date/engagement schedule yang bocor ke search engine.
- Logical query dan matched query tetap tersedia untuk attribution.
- Deduplikasi diuji.
- Cursor/retry idempotent.
- Session failure dan rate limit diklasifikasikan benar.
- Output lama yang masih benar tetap kompatibel.
- Unit/contract test dan satu smoke test staging lulus.
- Dokumentasi dan `.env.example` diperbarui bila konfigurasi berubah.
