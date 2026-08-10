# Panduan Repository O.M.E.G.A

## Bentuk repository

Project ini adalah **monorepo pnpm dan Turborepo**. Satu repository mengelola beberapa aplikasi, service, package bersama, wrapper, engine source, infrastructure, dan dokumentasi. Workspace ditentukan oleh `pnpm-workspace.yaml`; orkestrasi build/test/typecheck ditentukan oleh `turbo.json` dan script root `package.json`.

Engine tetap memiliki boundary service independen. Artinya source berada di monorepo agar versi integrasi dapat dipin, tetapi Core API tidak mengimpor scraper Python secara langsung. Core API berbicara ke Engine Orchestrator atau wrapper melalui kontrak `packages/engine-contracts`.

## Kepemilikan direktori

| Direktori                      | Fungsi                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------ |
| `apps/web`                     | Dashboard Next.js, routing UI, state client, PDF dan Copy WA.                              |
| `apps/api`                     | Core API NestJS, Prisma, auth/RBAC, dataset, scheduler, report, AI, queue, dan monitoring. |
| `services/engine-orchestrator` | Boundary HTTP internal yang menormalkan komunikasi ke engine platform.                     |
| `packages`                     | Kontrak, konfigurasi TypeScript/ESLint/Prettier yang dipakai bersama.                      |
| `engines/sources`              | Source scraper per platform; LinkedIn/YouTube dipin sebagai submodule.                     |
| `engines/wrappers`             | Adapter API untuk engine/library yang tidak memiliki boundary seragam.                     |
| `infrastructure`               | Docker Compose dan konfigurasi service pendukung.                                          |
| `tools`                        | Otomasi start/stop, validasi config, engine runtime, seed export, dan inventory.           |
| `docs`                         | Arsitektur, operasi, deployment, keamanan, dan panduan scraping.                           |
| `output`                       | Artefak laporan yang sengaja disimpan; log runtime di dalamnya tidak dilacak.              |

## Pipeline utama

Web mengirim request ke Core API. API memvalidasi workspace/RBAC, membuat queue/job, dan mengirim pekerjaan platform ke Engine Orchestrator/RabbitMQ. Engine mengumpulkan posting dan komentar, API menormalisasi serta menyimpan hasil ke PostgreSQL/Dataset Center, kemudian Report AI atau fallback lokal menyusun analisis, PDF, dan Copy WA.

## Aturan penghapusan file

File hanya boleh dihapus bila termasuk generated artifact atau sudah dibuktikan tidak direferensikan dan seluruh test/build tetap lulus. Jangan menyimpulkan file tidak dipakai hanya dari nama `debug`, `legacy`, atau karena tidak diimpor TypeScript; engine Python dapat memanggil modul secara dinamis atau melalui CLI.

Artefak aman dibersihkan setelah proses aktif diperiksa: `__pycache__`, `.pytest_cache`, `.turbo`, log lama, dan `tmp`. Jangan menghapus migration, `.env.example`, lockfile, dataset seed, submodule pointer, Dockerfile, atau file session/credential yang masih dipakai engine.

## Inventaris lengkap

Daftar tujuan setiap file repository-owned berada di `docs/FILE_INVENTORY.md`. Perbarui setelah perubahan struktur:

```bash
node tools/generate-file-inventory.mjs
```
