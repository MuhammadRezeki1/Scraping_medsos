# Engine Package Structure

**Document ID** : SIOS-ARCH-004  
**Version** : 1.0.0  
**Status** : Draft  
**Author** : SIOS Team  
**Last Updated** : YYYY-MM-DD

---

# Revision History

| Version | Date | Author | Description |
|----------|------|--------|-------------|
| 1.0.0 | YYYY-MM-DD | SIOS Team | Initial Draft |

---

# 1. Purpose

Dokumen ini mendefinisikan struktur standar yang WAJIB digunakan oleh setiap Engine di dalam ekosistem SIOS.

Seluruh Engine harus memiliki struktur yang identik agar mudah dipelihara, dikembangkan, diuji, dan diintegrasikan ke Platform Core.

Dokumen ini berlaku untuk seluruh Engine:

- Twitter
- Facebook
- Instagram
- TikTok
- LinkedIn
- YouTube
- Reddit (Future)
- Telegram (Future)
- Discord (Future)

---

# 2. Goals

Standar ini dibuat untuk:

- Menyamakan struktur seluruh Engine.
- Memudahkan onboarding developer.
- Memudahkan AI Codex menghasilkan Engine baru.
- Mempermudah maintenance.
- Mempermudah deployment.
- Mempermudah testing.
- Mendukung Auto Discovery.

---

# 3. Engine Directory Layout

Setiap Engine WAJIB mengikuti struktur berikut.

```text
engine-name/

├── engine.yaml
├── README.md
├── CHANGELOG.md
├── Dockerfile
├── docker-compose.yml
├── .dockerignore
├── .gitignore
├── .env.example
├── package.json
├── tsconfig.json

├── src/
│
├── config/
│
├── browser/
│
├── provider/
│
├── dto/
│
├── interfaces/
│
├── middleware/
│
├── utils/
│
├── tests/
│
├── docs/
│
└── scripts/
```

---

# 4. Root Files

## engine.yaml

Manifest resmi Engine.

Digunakan oleh:

- Engine Registry
- Dashboard
- Engine Gateway

---

## README.md

Menjelaskan:

- Tujuan Engine
- Cara menjalankan
- Environment
- Input
- Output

---

## CHANGELOG.md

Mencatat seluruh perubahan Engine.

Menggunakan Semantic Versioning.

---

## Dockerfile

Digunakan untuk deployment container.

WAJIB tersedia.

---

## docker-compose.yml

Digunakan untuk local development.

---

## .env.example

Berisi seluruh Environment Variable.

Tidak boleh berisi Secret.

---

# 5. Source Directory

```text
src/

main.ts

app.module.ts

controller/

service/

provider/

browser/

dto/

interfaces/

middleware/

utils/
```

---

# 6. Controller

Controller hanya bertugas:

- menerima request
- validasi DTO
- mengembalikan response

Controller DILARANG:

- scraping
- browser automation
- business logic

---

# 7. Service

Service bertanggung jawab terhadap:

- business logic
- workflow crawling
- orchestration

---

# 8. Browser

Folder browser berisi implementasi browser.

Contoh:

```text
browser/

browser.provider.ts

playwright.provider.ts

headlessx.provider.ts
```

Engine tidak boleh langsung menggunakan Playwright.

Semua browser melalui Browser Provider.

---

# 9. Provider

Provider berisi integrasi external.

Misalnya:

- Proxy
- Captcha
- Cookie
- Session

---

# 10. DTO

DTO digunakan untuk:

- Request
- Response
- Validation

WAJIB menggunakan class-validator.

---

# 11. Interfaces

Berisi seluruh Interface.

Contoh:

```text
Crawler

Browser

Session

Proxy

Provider
```

---

# 12. Middleware

Digunakan untuk:

- Logging
- Request ID
- Authentication
- Exception

---

# 13. Utils

Berisi helper.

Tidak boleh memiliki Business Logic.

---

# 14. Config

```text
config/

engine.config.ts

browser.config.ts

proxy.config.ts

logger.config.ts
```

Seluruh konfigurasi dipisahkan.

---

# 15. Tests

Minimal memiliki:

```text
tests/

health.test.ts

crawl.test.ts

manifest.test.ts
```

Target Coverage minimal:

80%

---

# 16. Docs

Setiap Engine wajib memiliki:

```text
docs/

USAGE.md

API.md

TROUBLESHOOTING.md
```

---

# 17. Scripts

Contoh:

```text
scripts/

seed.ts

health.ts

cleanup.ts
```

---

# 18. API Contract

Seluruh Engine WAJIB memiliki endpoint berikut.

| Method | Endpoint | Required |
|---------|----------|----------|
| POST | /crawl | Yes |
| GET | /health | Yes |
| GET | /status/{jobId} | Yes |
| POST | /cancel/{jobId} | Optional |

Endpoint lain diperbolehkan.

---

# 19. Logging Standard

Engine wajib menggunakan Structured Logging.

Minimal field:

- timestamp
- requestId
- engineId
- level
- message

---

# 20. Error Handling

Gunakan format standar.

```json
{
  "success": false,
  "error": {
    "code": "ENGINE_TIMEOUT",
    "message": "Crawler timeout."
  }
}
```

---

# 21. Browser Standard

Engine tidak boleh membuat Browser sendiri.

Seluruh Browser berasal dari Browser Orchestrator.

Supported:

- Playwright
- HeadlessX
- Remote Browser

Future:

- Camoufox
- Nodriver
- Browserless

---

# 22. Dependency Rules

Engine boleh bergantung pada:

- Browser Provider
- Shared Package
- Logger
- DTO

Engine tidak boleh bergantung pada Engine lain.

---

# 23. Naming Convention

Folder

```
twitter-search
```

Manifest

```
engine.yaml
```

Engine ID

```
twitter.search.posts
```

Docker Image

```
sios/twitter-search
```

---

# 24. Development Rules

Setiap Engine wajib:

✓ Docker Ready

✓ Health Endpoint

✓ Manifest

✓ README

✓ Unit Test

✓ Structured Logging

✓ DTO Validation

✓ Environment Validation

---

# 25. Security

Engine tidak boleh:

- menyimpan password
- menyimpan cookie permanen
- menyimpan API key di source code

Semua secret berasal dari:

Credential Manager.

---

# 26. Future Expansion

Standar ini dipersiapkan untuk:

- Kubernetes
- Multi Region
- Marketplace
- Plugin
- Auto Update
- Auto Scaling

---

# 27. Success Criteria

Engine dianggap memenuhi standar apabila:

- Struktur folder sesuai spesifikasi.
- Manifest valid.
- Health endpoint tersedia.
- Docker dapat dijalankan.
- Unit Test lulus.
- Engine dapat diregistrasikan otomatis.

---

# 28. Implementation Notes for AI Codex

## Technology

- NestJS
- TypeScript
- Docker
- Playwright
- HeadlessX
- Prisma (jika diperlukan)

## Coding Rules

- Ikuti struktur folder ini tanpa pengecualian.
- Jangan menambahkan folder baru tanpa persetujuan arsitektur.
- Semua endpoint menggunakan DTO.
- Semua error menggunakan format standar.
- Jangan menaruh business logic di Controller.
- Browser harus melalui Browser Provider.
- Manifest wajib berada di root folder.
- Semua konfigurasi dipisahkan ke folder config.