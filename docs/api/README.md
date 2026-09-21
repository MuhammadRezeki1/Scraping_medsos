# Core API O.M.E.G.A

Versi aplikasi: `0.1.0`

Base path: `/api/v1`

Terakhir diverifikasi: **21 September 2026**

Core API adalah gateway autentikasi, workspace isolation, RBAC, job persistence,
dataset, scheduler, report, dan AI. Browser tidak memanggil engine platform
secara langsung.

## 1. Konvensi HTTP

### Header aplikasi

```http
Authorization: Bearer <access-token>
X-Workspace-ID: <workspace-id>
Content-Type: application/json
X-Request-ID: <optional-correlation-id>
```

`X-Request-ID` yang valid diteruskan; bila tidak ada, server membuat UUID dan
mengembalikannya sebagai response header. Semua response API mendapat
`Cache-Control: no-store`.

Endpoint authenticated yang ditandai workspace-optional tidak memerlukan header
workspace. Endpoint lain memvalidasi membership workspace sebelum controller.
`workspaceId` pada query/body bukan pengganti context header yang tervalidasi.

### Validasi

Global validation melakukan transform, whitelist, dan menolak field yang tidak
dikenal. BigInt diserialisasi sebagai string. Error mempunyai bentuk:

```json
{
  "statusCode": 400,
  "message": "Pesan atau daftar pesan validasi",
  "requestId": "<request-id>",
  "timestamp": "<ISO-8601>"
}
```

### Swagger

Swagger tersedia di `/docs` hanya bila `API_DOCS_ENABLED=true`. Jangan
mengaktifkan Swagger publik tanpa access control pada reverse proxy.

## 2. Endpoint publik

| Method | Path                    | Catatan                        |
| ------ | ----------------------- | ------------------------------ |
| GET    | `/health`               | Health Core API                |
| POST   | `/auth/login`           | 5 request/menit, block 5 menit |
| POST   | `/auth/refresh`         | Refresh session                |
| POST   | `/auth/forgot-password` | Rate limit ketat               |
| POST   | `/auth/reset-password`  | Token reset                    |

Endpoint `engine-access` memakai decorator public terhadap JWT, tetapi **bukan
tanpa autentikasi**. Endpoint itu memakai credential integrasi khusus seperti
dijelaskan di bagian 7.

## 3. Auth dan workspace

| Method         | Path                                | Fungsi                                  |
| -------------- | ----------------------------------- | --------------------------------------- |
| GET            | `/auth/me`, `/auth/profile`         | Profil dan context session              |
| GET            | `/auth/context`                     | User, role, permission, workspace aktif |
| GET            | `/auth/sessions`                    | Daftar sesi login                       |
| DELETE         | `/auth/sessions/:id`                | Revoke sesi                             |
| POST           | `/auth/change-password`             | Ganti password dan lifecycle sesi       |
| POST           | `/auth/logout`                      | Revoke sesi aktif                       |
| GET/POST       | `/workspaces`                       | List/create workspace                   |
| GET/PUT/DELETE | `/workspaces/:id`                   | Detail/lifecycle workspace              |
| GET            | `/workspaces/:id/members`           | Anggota                                 |
| POST           | `/workspaces/:id/invite`            | Undang anggota                          |
| DELETE         | `/workspaces/:id/members/:memberId` | Hapus membership                        |

Token, refresh token, reset token, password, dan session platform tidak boleh
ditulis ke log atau dokumentasi.

## 4. Katalog modul

Tabel ini adalah indeks route. Permission tepat tetap berada pada decorator
`@RequirePermissions` controller.

| Modul                | Prefix dan operasi utama                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------ |
| Dashboard            | `GET /dashboard`, `/dashboard/overview`                                                          |
| Investigation        | CRUD, ready/start/run/pause/resume/cancel/stop, timeline, evidence, reports di `/investigations` |
| Runtime              | CRUD, start/stop/restart, heartbeat, health, metrics, jobs, logs di `/runtime`                   |
| Browser              | CRUD, session, lease/restart/release, health/metrics/sessions di `/browser`                      |
| Engine               | Registry, job, actor, credential, session, crawl/status/result/cancel, runtime di `/engines`     |
| Scheduler            | CRUD, run/refresh/stop, executions, reanalysis, queue, metrics di `/schedulers`                  |
| Dataset              | Topic, keyword collector, posts/comments/export, analyses dan step jobs di `/dataset`            |
| Report               | Scraping, comment enrichment, AI/intelligence, CRUD/version/export di `/reports`                 |
| Monitoring           | Dashboard, scraping runs/analysis, health, metrics, incident dan service di `/monitoring`        |
| Adaptive Reliability | Dashboard, platform health/check di `/adaptive-reliability`                                      |
| System workload      | Policy serta pause/resume queue di `/system-workload`                                            |
| Alerts               | Alert/rule CRUD, acknowledge, resolve di `/alerts`                                               |
| Settings/RBAC        | AI routing, settings, users, roles, permissions, system settings                                 |
| Audit                | `GET /audit-logs`                                                                                |
| Media                | `GET /media/thumbnails/:filename`                                                                |

## 5. Engine API internal untuk user aplikasi

| Method | Path                               | Permission utama                 |
| ------ | ---------------------------------- | -------------------------------- |
| GET    | `/engines`, `/engines/:platform`   | `engine.read` atau `engine.view` |
| GET    | `/engines/jobs`                    | status/view                      |
| GET    | `/engines/:platform/actors`        | read/view                        |
| GET    | `/engines/:platform/health`        | health/view                      |
| POST   | `/engines/:platform/crawl`         | execute/select                   |
| GET    | `/engines/:platform/status/:jobId` | status/view                      |
| GET    | `/engines/:platform/result/:jobId` | `engine.result.read`             |
| POST   | `/engines/:platform/cancel/:jobId` | execute/select                   |
| POST   | `/engines/:platform/configure`     | configure/integration manage     |
| POST   | `/engines/:platform/enable`        | `engine.enable`                  |
| POST   | `/engines/:platform/disable`       | `engine.disable`                 |
| POST   | `/engines/:platform/runtime/start` | `engine.enable`                  |
| POST   | `/engines/:platform/runtime/stop`  | `engine.disable`                 |

Request crawl:

```json
{
  "investigationId": "<investigation-id>",
  "actor": "keyword_search",
  "mode": "async",
  "params": {
    "keyword": "contoh"
  },
  "priority": 3
}
```

Parameter actor harus mengikuti catalog. Jangan meneruskan minimum engagement
atau rentang tanggal scheduler sebagai parameter search engine.

## 6. Endpoint session engine yang sensitif

| Method | Path                                           | Permission                  |
| ------ | ---------------------------------------------- | --------------------------- |
| GET    | `/engines/:platform/session`                   | `engine.integration.manage` |
| POST   | `/engines/:platform/session`                   | `engine.integration.manage` |
| POST   | `/engines/:platform/session/clear`             | `engine.integration.manage` |
| GET    | `/engines/integrations/credentials`            | `engine.integration.manage` |
| POST   | `/engines/integrations/credentials`            | create/integration manage   |
| POST   | `/engines/integrations/credentials/:id/revoke` | revoke/integration manage   |

Jenis session yang diterima: `cookies`, `session-json`, `account-db`,
`not-required`, atau `unsupported`, sesuai kemampuan platform.

Contoh aman:

```json
{
  "kind": "cookies",
  "payload": "<COOKIE-EDITOR-JSON-DIKIRIM-DARI-SECRET-INPUT>"
}
```

Jangan menaruh payload nyata di shell history. Response status harus teredaksi
dan hanya menyatakan readiness, session ID, verification, failure count, dan
cooldown yang aman ditampilkan. Credential integrasi hanya ditampilkan sekali
saat dibuat dan nilai yang disimpan server berupa hash.

## 7. External actor API

External actor API memakai:

```http
X-SIOS-Client-ID: <client-id>
X-SIOS-API-Key: <api-key>
```

Route:

```text
POST /engine-access/:platform/actors/:actorId/run
GET  /engine-access/:platform/actors/:actorId/jobs/:jobId
GET  /engine-access/:platform/actors/:actorId/jobs/:jobId/result
POST /engine-access/:platform/actors/:actorId/jobs/:jobId/cancel
```

Credential divatasi platform, actor ID, scope (`execute`, `status`,
`result`, `cancel`), workspace, dan optional expiry. Jangan memakai
credential ini sebagai JWT user.

## 8. Report scraping

### Mulai pencarian manual

`POST /reports/scraping` memerlukan `engine.execute` atau `engine.select`.
Field utama:

- `investigationId`;
- `mode`: `keyword` atau `hashtag`;
- `relevanceMode`: `strict` atau `broad`;
- `queries`: 1–10 query unik, masing-masing 2–100 karakter;
- `platforms`: subset Instagram/TikTok/Twitter/News;
- `limits`: 5–40 per platform;
- lookback 7/14/30 atau custom date;
- optional kelompok istilah wajib, excluded terms, dan platform queries;
- optional `includeTopComments` serta `commentLimits`.

Status dan hasil diambil dengan `POST /reports/scraping/results`; request
berisi reference job, bukan payload hasil mentah dari client.

### Enrichment komentar manual

`POST /reports/scraping/comments` memerlukan
`report.comments.enrich`.

```json
{
  "investigationId": "<investigation-id>",
  "jobs": [
    {
      "platform": "tiktok",
      "registryJobId": "<registry-job-id>",
      "query": "Haji Isam",
      "kind": "search"
    }
  ],
  "commentLimits": {
    "instagram": 50,
    "tiktok": 50,
    "twitter": 50
  }
}
```

Aturan keamanan dan bisnis:

- job harus ada dan dimiliki workspace aktif;
- hanya hasil search completed yang menjadi target;
- platform komentar hanya Instagram/TikTok/Twitter;
- URL harus dikenali sebagai URL post/video/tweet;
- target dideduplikasi dan diurutkan dengan comment count/engagement;
- limit valid 1–100 komentar per post;
- satu job dibuat per post dan statusnya dipoll melalui registry job;
- response dapat berisi `errors` parsial tanpa membatalkan job yang berhasil.

Response ringkas memuat `requestedPosts`, `queuedJobs`,
`requestedByPlatform`, `queuedByPlatform`, daftar job, error teredaksi, dan
`createdAt`.

Jangan memanggil endpoint ini berkali-kali untuk target sama hanya karena UI
belum refresh. Scheduler otomatis menggunakan task key deterministik; caller
manual harus menyimpan job reference yang sudah diterima.

### AI dan intelligence

| Method | Path                                  | Fungsi                           |
| ------ | ------------------------------------- | -------------------------------- |
| POST   | `/reports/scraping/summarize`         | Analisis scraping sinkron/legacy |
| POST   | `/reports/scraping/ai-jobs`           | Mulai job analisis               |
| POST   | `/reports/scraping/intelligence-jobs` | Mulai produk intelijen           |
| GET    | `/reports/scraping/ai-jobs/:jobId`    | Status AI                        |
| POST   | `/reports/scraping/intelligence`      | Generate intelligence langsung   |

Analisis hanya memakai job yang sudah terminal/tersedia. Source coverage dan
partial warnings harus dipertahankan pada output.

## 9. Scheduler API

Lihat katalog dan state machine lengkap di
[arsitektur scheduler](../architecture/023-scheduler-architecture.md).
Permission utama:

- baca: `scheduler.read`;
- create/update/delete;
- run;
- pause/resume;
- alternatif administratif: `scheduler.manage`.

Jangan memakai delete untuk menghentikan schedule running. Gunakan stop/pause
dan tunggu cancellation propagation.

## 10. Dataset API

Read path utama:

- `GET /dataset/overview`
- `GET /dataset/topics`
- `GET /dataset/keywords`
- `GET /dataset/posts`
- `GET /dataset/comments`
- `GET /dataset/posts/:id`
- `GET /dataset/posts/:id/analysis`
- `GET /dataset/analyses/:id`

Control path keyword dan mutation dataset memerlukan `engine.execute`,
`operational.control`, `system.manage`, atau permission export sesuai route.
Jangan memanggil run-all saat scheduler prioritas sedang memakai session platform.

## 11. RBAC maintenance

Backend decorator adalah enforcement utama. UI matrix dan sidebar tidak boleh
menjadi satu-satunya pembatas.

Checklist perubahan:

1. ubah/seed permission backend;
2. pasang `@RequirePermissions`;
3. perbarui matrix frontend;
4. perbarui sidebar/command palette bila perlu;
5. uji Administrator dan Analyst pada workspace yang sama dan berbeda;
6. uji bahwa ID resource workspace lain tetap ditolak.

## 12. Engine Orchestrator internal

Core API memanggil Orchestrator pada `/api/v1/engines`:

- list;
- actor catalog;
- crawl;
- status/result;
- health;
- session get/update/clear;
- cancel.

Request internal dapat mewajibkan `X-SIOS-Internal-Key`. API key transport
platform hanya berada pada Orchestrator/deployment secret dan tidak dikirim ke
browser.

## 13. Perubahan kontrak

Jika menambah/mengubah endpoint:

- update DTO dan validation;
- update permission decorator;
- pastikan workspace berasal dari validated context;
- update OpenAPI decorator;
- update frontend service/hook;
- update contract dan Orchestrator bila menyentuh engine;
- tambah security/spec test;
- update dokumen ini tanpa payload secret.
