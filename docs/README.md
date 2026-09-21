# Dokumentasi O.M.E.G.A

Status: **aktif**

Terakhir diverifikasi terhadap source: **21 September 2026**

Direktori ini berisi dokumentasi produk, arsitektur, API, scraping, deployment,
dan operasi O.M.E.G.A. Untuk maintenance, source code dan migration tetap
menjadi sumber kebenaran terakhir. Dokumen kanonis di bawah menjelaskan
implementasi yang sedang aktif; dokumen proposal, roadmap, dan laporan historis
tidak boleh dipakai sebagai runbook produksi tanpa verifikasi ulang.

## Mulai dari sini

| Kebutuhan                                                  | Dokumen kanonis                                                                          |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Gambaran repository dan ownership                          | [REPOSITORY_GUIDE.md](REPOSITORY_GUIDE.md)                                               |
| Arsitektur, business flow, data, dan checklist maintenance | [MAINTENANCE_HANDBOOK.md](MAINTENANCE_HANDBOOK.md)                                       |
| Operasi harian, insiden, backup, dan deployment            | [OPERATIONS_MAINTENANCE.md](OPERATIONS_MAINTENANCE.md)                                   |
| Scheduler, recovery, komentar, dan AI                      | [architecture/023-scheduler-architecture.md](architecture/023-scheduler-architecture.md) |
| Scraping dan perilaku tiap platform                        | [SCRAPING_GUIDE.md](SCRAPING_GUIDE.md)                                                   |
| Core API dan endpoint sensitif                             | [api/README.md](api/README.md)                                                           |
| Boundary actor dan Engine Orchestrator                     | [ENGINE_ACTOR_RUNTIME.md](ENGINE_ACTOR_RUNTIME.md)                                       |
| Database dan migration                                     | [database/README.md](database/README.md)                                                 |
| Deployment VPS/Dokploy                                     | [VPS_DEPLOYMENT.md](VPS_DEPLOYMENT.md)                                                   |
| Pemulihan setelah reinstall Windows                        | [WINDOWS_REINSTALL.md](WINDOWS_REINSTALL.md)                                             |
| Inventaris file repository                                 | [FILE_INVENTORY.md](FILE_INVENTORY.md)                                                   |

## Batas sistem aktif

Jalur scheduler produksi saat ini memakai empat platform:

- Instagram
- TikTok
- X/Twitter
- News

Source atau wrapper platform lain dapat tetap ada di repository untuk riset,
kompatibilitas, atau integrasi lama. Keberadaan folder tidak berarti platform
tersebut terdaftar pada Engine Orchestrator. Registry aktif berada di
`services/engine-orchestrator/src/infrastructure/registry/environment-engine.registry.ts`.

## Urutan baca untuk maintainer

1. Baca repository guide dan maintenance handbook.
2. Baca scheduler architecture sebelum mengubah pengumpulan, filter, recovery,
   komentar, atau AI.
3. Baca scraping guide dan actor catalog sebelum mengubah engine platform.
4. Baca Core API guide sebelum menambah route atau permission.
5. Periksa migration Prisma, contoh environment, Compose yang dipakai, dan test
   di area yang akan diubah.

## Aturan pemeliharaan dokumentasi

- Jangan menyalin cookie, token, API key, password, atau payload session nyata
  ke dokumentasi, issue, log contoh, maupun commit.
- Tuliskan nama environment variable, bukan nilainya.
- Bedakan nilai default source, nilai contoh `.env.example`, dan override pada
  Compose. Nilai runtime efektif dapat berbeda.
- Dokumentasikan perubahan kontrak pada Core API, Engine Orchestrator, actor
  catalog, Prisma schema, queue, atau RBAC pada commit yang sama.
- Tandai proposal sebagai proposal. Jangan menyajikan fitur roadmap sebagai
  perilaku produksi.
- Contoh perintah yang menghapus volume harus disertai peringatan bahwa data
  persisten akan hilang.

## Sumber kebenaran teknis

| Area                       | Sumber utama                                                                  |
| -------------------------- | ----------------------------------------------------------------------------- |
| Route API dan permission   | Controller dan decorator di `apps/api/src/modules`                            |
| Model dan status persisten | `apps/api/prisma/schema.prisma` serta migration                               |
| RBAC UI                    | `apps/web/src/features/auth/services/permission.service.ts` dan `Sidebar.tsx` |
| Actor/parameter platform   | `packages/engine-contracts/src/actor.ts`                                      |
| Platform yang aktif        | Environment Engine Registry                                                   |
| Pipeline scheduler         | `scheduler.service.ts` dan `scheduler-job.processor.ts`                       |
| Filter relevansi           | `scheduler-query.ts` dan engine result normalizer                             |
| Filter engagement          | `scheduler-display-filter.ts`                                                 |
| Seleksi komentar           | `report.service.ts` dan `comment-selection.ts`                                |
| Queue dan retry engine     | `engine-queue.service.ts` dan `engine-job.processor.ts`                       |
| Deployment                 | `compose.yml`, `compose.dokploy.yml`, dan `infrastructure/*.yml`              |

## Validasi dokumentasi

Sesudah mengubah dokumentasi:

```powershell
git diff --check
git diff --name-only
pnpm exec prettier --check README.md "docs/**/*.md"
```

Pastikan daftar file yang berubah hanya berisi dokumentasi apabila pekerjaan
memang dibatasi pada dokumentasi.
