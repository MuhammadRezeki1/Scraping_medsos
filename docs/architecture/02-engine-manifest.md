# Engine Manifest Specification

**Document ID** : SIOS-ARCH-002  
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

Engine Manifest adalah dokumen deklaratif yang menjelaskan kemampuan (capability) sebuah Engine.

Manifest menjadi kontrak antara Engine dengan Platform SIOS.

Platform tidak perlu mengetahui implementasi internal Engine, cukup membaca Manifest untuk mengetahui bagaimana Engine harus digunakan.

---

# 2. Goals

Engine Manifest dirancang untuk:

- Menjadi kontrak resmi setiap Engine.
- Memungkinkan Engine Discovery.
- Mendukung Auto Registration.
- Menjadi sumber Dynamic UI Generation.
- Menjadi dasar validasi input.
- Menjadi dasar validasi credential.
- Menjadi dasar versioning Engine.

---

# 3. Scope

Manifest hanya mendeskripsikan metadata Engine.

Manifest tidak boleh berisi:

- Business Logic
- Source Code
- Session
- Cookie
- Password
- API Secret
- Environment Variable

---

# 4. Manifest Architecture

```text
Engine

│

├── engine.yaml

├── src/

├── README.md

└── Dockerfile
```

Setiap Engine WAJIB memiliki satu file Manifest.

---

# 5. File Format

Format utama yang digunakan adalah:

```
engine.yaml
```

Alternatif di masa depan:

- engine.json

Namun standar resmi SIOS adalah YAML.

---

# 6. Required Fields

Manifest wajib memiliki field berikut.

| Field | Required | Description |
|--------|----------|-------------|
| id | Yes | Unique Engine ID |
| name | Yes | Display Name |
| description | Yes | Engine Description |
| version | Yes | Semantic Version |
| platform | Yes | Platform Target |
| category | Yes | Engine Category |
| visibility | Yes | Public / Private |
| credential | Yes | Required Credential |
| endpoints | Yes | API Endpoint |
| input | Yes | Input Schema |
| output | Yes | Output Schema |
| browser | Yes | Browser Requirement |
| status | Yes | Engine Status |

---

# 7. Manifest Example

```yaml
id: twitter.search.posts

name: Twitter Search Posts

description: Search public Twitter posts

version: 1.0.0

platform: twitter

category: Search

visibility: PUBLIC

credential:

  - TWITTER_COOKIE

browser:

  provider: playwright

  allowHeadlessX: true

endpoints:

  run: /crawl

  status: /status/{jobId}

  cancel: /cancel/{jobId}

  health: /health

input:

  keyword:

    type: string

    required: true

  limit:

    type: integer

    default: 100

output:

  entity:

    - posts

status: ACTIVE
```

---

# 8. Input Schema

Manifest harus mendeskripsikan seluruh parameter input.

Contoh:

| Name | Type | Required | Default |
|------|------|----------|----------|
| keyword | string | Yes | - |
| limit | integer | No | 100 |
| language | string | No | all |
| since | datetime | No | null |

Input Schema digunakan Dashboard untuk membuat Form secara otomatis.

---

# 9. Output Schema

Manifest harus menjelaskan output utama Engine.

Contoh:

```
posts

profiles

comments

media

hashtags

metrics
```

Normalisasi output dilakukan oleh Normalization Service.

---

# 10. Browser Requirement

Manifest harus mendeklarasikan browser yang didukung.

Contoh:

```yaml
browser:

  default: playwright

  supported:

    - playwright

    - headlessx
```

Browser Orchestrator menentukan browser yang digunakan saat runtime.

---

# 11. Credential Requirement

Manifest hanya mendeklarasikan credential.

Contoh:

```yaml
credential:

- TWITTER_COOKIE
```

Credential Manager bertanggung jawab menyediakan credential tersebut.

---

# 12. Endpoint Definition

Manifest mendeskripsikan endpoint yang dimiliki Engine.

Contoh:

```yaml
run: /crawl

status: /status/{jobId}

cancel: /cancel/{jobId}

health: /health
```

Engine Gateway akan membaca endpoint ini.

---

# 13. Versioning

Menggunakan Semantic Versioning.

```
1.0.0

1.1.0

1.2.0

2.0.0
```

Breaking Change hanya boleh dilakukan pada Major Version.

---

# 14. Validation Rules

Manifest dianggap valid apabila:

- Seluruh Required Field tersedia.
- Engine ID unik.
- Version valid.
- Endpoint lengkap.
- Credential valid.
- Browser valid.

Jika salah satu gagal, Engine tidak boleh diregistrasikan.

---

# 15. Security Rules

Manifest tidak boleh menyimpan:

- Password
- Cookie
- API Key
- Token
- Session
- Secret

Manifest hanya boleh menyimpan referensi metadata.

---

# 16. Dependency

Manifest digunakan oleh:

- Engine Registry
- Dashboard
- Engine Gateway
- Job Service
- Browser Orchestrator
- Credential Manager

---

# 17. Future Expansion

Roadmap:

- Docker Image
- Resource Limit
- Required CPU
- Required Memory
- Proxy Requirement
- Supported Region
- Cost Estimation
- Engine Capability Score
- Engine Documentation URL

---

# 18. Success Criteria

Platform mampu:

- Membaca Manifest secara otomatis.
- Membuat Form Input secara otomatis.
- Menentukan Credential secara otomatis.
- Menentukan Browser secara otomatis.
- Menjalankan Engine tanpa konfigurasi manual.

---

# 19. Implementation Notes for AI Codex

## Technology

- YAML Parser
- AJV Schema Validator
- NestJS
- class-validator

## Coding Rules

- Validasi Manifest saat startup.
- Tolak Manifest yang tidak valid.
- Cache hasil parsing Manifest.
- Reload Manifest tanpa restart Platform.
- Semua error dicatat pada Audit Log.

---

# 20. Open Questions

Dokumen berikutnya akan menjelaskan:

- Engine Registration Workflow
- Credential Manager
- Browser Orchestrator
- Engine Gateway