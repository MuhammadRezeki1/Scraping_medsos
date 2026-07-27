# Engine Registration Workflow

**Document ID** : SIOS-ARCH-003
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

Dokumen ini mendefinisikan proses registrasi sebuah Engine ke dalam platform SIOS.

Workflow ini memastikan seluruh Engine memiliki standar yang sama sehingga dapat ditemukan, divalidasi, dijalankan, dimonitor, dan dipelihara secara konsisten.

---

# 2. Goals

Engine Registration Workflow dirancang untuk:

- Menstandarkan proses registrasi Engine.
- Mencegah Engine tidak valid masuk ke Platform.
- Mendukung Auto Discovery.
- Mendukung Version Management.
- Mendukung Health Monitoring.
- Mendukung Future Marketplace.

---

# 3. Scope

Workflow mencakup:

- Engine Discovery
- Manifest Validation
- Engine Validation
- Endpoint Validation
- Credential Validation
- Registration
- Activation
- Maintenance
- Deprecation

---

# 4. Out of Scope

Workflow ini tidak mencakup:

- Engine Development
- Engine Deployment
- Job Execution
- Scheduler
- Browser Selection
- Normalization

---

# 5. Actors

| Actor | Responsibility |
|--------|---------------|
| Super Admin | Register Engine |
| Engine Registry | Menyimpan Metadata |
| Engine Gateway | Health Check |
| Credential Manager | Validasi Credential |
| Browser Orchestrator | Validasi Browser Capability |
| Scheduler | Menggunakan Engine |
| Dashboard | Menampilkan Engine |

---

# 6. High Level Workflow

```text
Developer
      │
      ▼
Create Engine
      │
      ▼
Create engine.yaml
      │
      ▼
Register Engine
      │
      ▼
Manifest Validation
      │
      ▼
Health Check
      │
      ▼
Credential Validation
      │
      ▼
Save Metadata
      │
      ▼
Engine Active
```

---

# 7. Engine Lifecycle

```
Draft

↓

Registered

↓

Validated

↓

Active

↓

Maintenance

↓

Deprecated

↓

Archived
```

---

# 8. Lifecycle Description

## Draft

Engine masih dalam pengembangan.

Belum dapat digunakan.

---

## Registered

Manifest telah ditemukan.

Belum divalidasi.

---

## Validated

Seluruh validasi berhasil.

Engine siap diaktifkan.

---

## Active

Engine dapat digunakan oleh Job Service.

---

## Maintenance

Engine dinonaktifkan sementara.

Tidak menerima Job baru.

---

## Deprecated

Engine masih tersedia.

Disarankan menggunakan versi baru.

---

## Archived

Engine tidak lagi tersedia.

Hanya disimpan sebagai histori.

---

# 9. Registration Flow

## Step 1

Developer membuat folder Engine.

```
twitter-search/
```

---

## Step 2

Menambahkan Manifest.

```
engine.yaml
```

---

## Step 3

Engine Registry melakukan Discovery.

---

## Step 4

Manifest dibaca.

---

## Step 5

Schema Validation.

---

## Step 6

Engine ID Validation.

---

## Step 7

Version Validation.

---

## Step 8

Credential Validation.

---

## Step 9

Endpoint Validation.

---

## Step 10

Health Check.

---

## Step 11

Metadata disimpan.

---

## Step 12

Status menjadi ACTIVE.

---

# 10. Manifest Validation

Registry WAJIB memvalidasi:

- id
- name
- description
- version
- platform
- category
- credential
- endpoint
- browser
- input
- output

Jika salah satu gagal:

Registrasi dibatalkan.

---

# 11. Engine ID Validation

Rules:

- unique
- lowercase
- immutable
- dot notation

Valid:

```
twitter.search.posts
```

Tidak Valid:

```
Twitter Search

twitter search

twitter-search

twitter/search
```

---

# 12. Version Validation

Menggunakan Semantic Version.

Valid:

```
1.0.0

1.1.0

2.0.0
```

Tidak valid:

```
v1

latest

beta

1
```

---

# 13. Credential Validation

Engine Registry memastikan:

Credential Type terdaftar.

Contoh:

```
TWITTER_COOKIE

FACEBOOK_COOKIE

YOUTUBE_API_KEY
```

Jika Credential tidak dikenal:

Registrasi ditolak.

---

# 14. Endpoint Validation

Endpoint minimum:

```
POST /crawl

GET /health
```

Opsional:

```
GET /status/{jobId}

POST /cancel/{jobId}
```

Jika endpoint wajib tidak ditemukan:

Registrasi gagal.

---

# 15. Browser Validation

Manifest dapat mendeklarasikan browser.

Contoh:

```
playwright

headlessx
```

Browser Orchestrator memverifikasi provider tersebut tersedia.

---

# 16. Health Check Workflow

```text
Registry

↓

Gateway

↓

GET /health

↓

Healthy ?

↓

YES

↓

ACTIVE

NO

↓

WARNING
```

---

# 17. Registration State Diagram

```
Draft

↓

Registered

↓

Validated

↓

Active

↓

Maintenance

↓

Deprecated

↓

Archived
```

State hanya boleh berpindah sesuai diagram.

---

# 18. Error Handling

| Error | Action |
|--------|--------|
| Manifest Invalid | Reject |
| Duplicate Engine ID | Reject |
| Invalid Version | Reject |
| Endpoint Missing | Reject |
| Health Failed | Warning |
| Credential Invalid | Reject |

---

# 19. Audit Log

Setiap perubahan WAJIB dicatat.

Contoh:

```
Engine Registered

Engine Activated

Engine Deprecated

Version Updated

Visibility Changed
```

---

# 20. Permission Matrix

| Role | Register | Update | Delete |
|------|----------|--------|--------|
| Super Admin | Yes | Yes | Yes |
| Workspace Admin | No | No | No |
| Operator | No | No | No |
| Viewer | No | No | No |

---

# 21. API Contract

## Register

```
POST /api/v1/engines
```

## Update

```
PUT /api/v1/engines/{id}
```

## Delete

```
DELETE /api/v1/engines/{id}
```

## List

```
GET /api/v1/engines
```

## Detail

```
GET /api/v1/engines/{id}
```

---

# 22. Sequence Diagram

```text
Developer
    │
    ▼
Engine Folder
    │
    ▼
engine.yaml
    │
    ▼
Engine Registry
    │
    ▼
Validate Manifest
    │
    ▼
Health Check
    │
    ▼
Save Metadata
    │
    ▼
ACTIVE
```

---

# 23. Security

Manifest tidak boleh berisi:

- Password
- Session
- Cookie
- Token
- API Key
- Secret

Semua credential dikelola oleh Credential Manager.

---

# 24. Future Expansion

Roadmap:

- Auto Discovery
- Engine Marketplace
- Docker Registry
- Kubernetes Operator
- Engine Signing
- Digital Signature
- Plugin Marketplace
- Engine Certification

---

# 25. Success Criteria

Platform mampu:

- Menemukan Engine baru secara otomatis.
- Memvalidasi Manifest.
- Menolak Engine yang tidak valid.
- Mengaktifkan Engine tanpa restart Platform.
- Menampilkan Engine di Dashboard secara otomatis.

---

# 26. Implementation Notes for AI Codex

## Technology

- NestJS
- Prisma ORM
- PostgreSQL
- YAML Parser
- AJV Schema Validator

## Coding Rules

- Startup Scanner wajib membaca seluruh Manifest.
- Manifest di-cache untuk meningkatkan performa.
- Semua validasi menggunakan Schema Validator.
- Semua perubahan dicatat pada Audit Log.
- Jangan mengimplementasikan Business Logic di Registry.
- Gunakan Repository Pattern.
- Gunakan DTO + class-validator.
- Seluruh endpoint menggunakan `/api/v1`.

---

# 27. Related Documents

- SIOS-ARCH-001 — Engine Registry
- SIOS-ARCH-002 — Engine Manifest
- SIOS-ARCH-004 — Credential Manager
- SIOS-ARCH-005 — Browser Orchestrator
- SIOS-ARCH-006 — Engine Gateway