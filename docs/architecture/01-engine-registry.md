# Engine Registry Architecture

**Document ID** : SIOS-ARCH-001  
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

Engine Registry adalah **Single Source of Truth** yang menyimpan seluruh metadata Engine yang tersedia di dalam platform SIOS.

Engine Registry memungkinkan seluruh komponen platform menemukan, memvalidasi, dan menggunakan Engine secara konsisten tanpa mengetahui implementasi internal Engine tersebut.

---

# 2. Goals

Tujuan Engine Registry adalah:

- Menyediakan daftar seluruh Engine.
- Menyediakan metadata resmi setiap Engine.
- Mendukung versioning Engine.
- Menyediakan informasi endpoint Engine.
- Mendukung validasi credential.
- Mendukung health monitoring.
- Menjadi fondasi Dashboard, Scheduler, Job Service, dan Engine Gateway.
- Memungkinkan penambahan Engine baru tanpa perubahan pada Platform Core.

---

# 3. Scope

Engine Registry mencakup:

- Engine Metadata
- Engine Discovery
- Manifest Registration
- Engine Version
- Engine Visibility
- Endpoint Metadata
- Health Metadata
- Required Credential

---

# 4. Out of Scope

Engine Registry **tidak bertanggung jawab** terhadap:

- Menjalankan Engine
- Melakukan Scraping
- Menyimpan Credential
- Menyimpan Raw Data
- Menyimpan Normalized Data
- Menyimpan Job
- Menjadwalkan Job

Seluruh tanggung jawab tersebut dimiliki oleh service lain.

---

# 5. High Level Architecture

```text
Dashboard
     │
     ▼
Engine Registry
     │
     ├──────────────┐
     │              │
     ▼              ▼
Job Service   Engine Gateway
     │              │
     └──────────────┘
            │
            ▼
      Twitter Engine
      Facebook Engine
      Instagram Engine
      LinkedIn Engine
      YouTube Engine
```

---

# 6. Responsibilities

Engine Registry bertanggung jawab terhadap:

- Engine Discovery
- Engine Metadata
- Version Management
- Endpoint Metadata
- Manifest Metadata
- Visibility
- Required Credential
- Health Information

---

# 7. Non Responsibilities

Engine Registry **tidak boleh**:

- Menjalankan HTTP Request ke Engine
- Menyimpan Business Logic
- Menyimpan Session
- Menyimpan Cookie
- Melakukan Retry
- Menjalankan Browser

---

# 8. Engine Metadata

Setiap Engine wajib memiliki metadata berikut.

| Field | Required | Description |
|--------|----------|-------------|
| id | Yes | Unique Engine Identifier |
| name | Yes | Display Name |
| description | Yes | Engine Description |
| platform | Yes | Twitter, Facebook, dll |
| category | Yes | Search, Profile, Timeline |
| version | Yes | Semantic Version |
| status | Yes | ACTIVE / INACTIVE |
| visibility | Yes | PUBLIC / PRIVATE |
| credentialType | Yes | Required Credential |
| endpoint | Yes | Engine Endpoint |
| health | Yes | Health Status |
| tags | Optional | Search Tags |
| author | Yes | Engine Author |
| createdAt | Yes | Created Timestamp |
| updatedAt | Yes | Updated Timestamp |

---

# 9. Engine ID Convention

Format:

```
platform.resource.action
```

Contoh:

```
twitter.search.posts

twitter.profile.user

twitter.timeline.user

facebook.page.posts

facebook.group.posts

instagram.profile.posts

instagram.hashtag.search

youtube.search.video

youtube.channel.video

linkedin.company.posts
```

Rules:

- lowercase
- immutable
- unique
- dot notation
- tidak boleh menggunakan spasi

---

# 10. Platform

Platform yang didukung.

- Twitter
- Facebook
- Instagram
- LinkedIn
- YouTube
- TikTok

Platform baru dapat ditambahkan tanpa mengubah struktur Registry.

---

# 11. Category

Kategori Engine.

- Search
- Profile
- Timeline
- Comment
- Media
- Monitoring
- Analytics
- Export

---

# 12. Visibility

PUBLIC

Dapat digunakan seluruh Workspace.

PRIVATE

Hanya Workspace tertentu.

INTERNAL

Hanya digunakan Platform.

---

# 13. Status

ACTIVE

Engine dapat dijalankan.

INACTIVE

Engine dinonaktifkan.

MAINTENANCE

Sedang maintenance.

DEPRECATED

Masih tersedia tetapi tidak direkomendasikan.

---

# 14. Required Credential

Engine Registry hanya mendeklarasikan kebutuhan credential.

Contoh:

```
NONE

TWITTER_COOKIE

TWITTER_OAUTH

FACEBOOK_COOKIE

INSTAGRAM_COOKIE

LINKEDIN_SESSION

YOUTUBE_API_KEY
```

Credential akan dikelola oleh Credential Manager.

---

# 15. Endpoint Metadata

Engine Registry hanya menyimpan metadata endpoint.

Contoh:

```
POST /crawl

GET /health

GET /status/{jobId}

POST /cancel/{jobId}
```

Engine Gateway bertanggung jawab memanggil endpoint tersebut.

---

# 16. Versioning

Menggunakan Semantic Versioning.

```
1.0.0

1.1.0

1.2.0

2.0.0
```

Major

Breaking Change

Minor

Feature

Patch

Bug Fix

---

# 17. Health Monitoring

Health akan diperbarui oleh Engine Gateway.

Status:

- Healthy
- Warning
- Offline

Dashboard hanya membaca metadata tersebut.

---

# 18. Permission Matrix

| Role | Permission |
|------|------------|
| Super Admin | CRUD |
| Workspace Admin | Read |
| Operator | Read |
| Viewer | Read |

---

# 19. Dependencies

Engine Registry digunakan oleh:

- Dashboard
- Engine Gateway
- Job Service
- Scheduler
- Browser Orchestrator
- Credential Manager

---

# 20. Design Principles

Engine Registry hanya menyimpan metadata.

Engine Registry tidak mengetahui implementasi internal Engine.

Engine Registry tidak memiliki Business Logic.

Engine Registry hanya menjadi pusat informasi seluruh Engine.

---

# 21. Success Criteria

Platform mampu:

- Menambahkan Engine baru tanpa perubahan kode Platform Core.
- Menampilkan seluruh Engine secara otomatis.
- Mendukung versioning.
- Memvalidasi credential berdasarkan metadata.
- Menjadi Single Source of Truth seluruh Engine.

---

# 22. Future Expansion

Roadmap:

- Engine Marketplace
- Plugin Engine
- Remote Engine
- Docker Engine
- Kubernetes Engine
- Auto Discovery
- Engine Rating
- Engine Documentation
- Engine Metrics
- Multi Version Engine

---

# 23. Implementation Notes for AI Codex

## Technology

- NestJS
- Prisma ORM
- PostgreSQL
- UUID v7
- REST API
- Swagger
- class-validator

## Coding Rules

- Gunakan Repository Pattern.
- Controller tidak boleh memiliki business logic.
- Semua endpoint menggunakan `/api/v1`.
- Gunakan DTO untuk seluruh request dan response.
- Semua entity menggunakan soft delete.
- Semua perubahan metadata dicatat dalam Audit Log.

---

# 24. Open Questions

Beberapa keputusan akan dibahas pada dokumen berikutnya:

- Engine Manifest Specification
- Credential Manager
- Browser Orchestrator
- Engine Gateway
- Engine Registration Workflow