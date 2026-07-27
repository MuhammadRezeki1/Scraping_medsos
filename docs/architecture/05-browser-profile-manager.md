# Browser Profile Manager

**Document ID** : SIOS-ARCH-005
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

Browser Profile Manager adalah service yang bertanggung jawab mengelola metadata Browser Profile yang digunakan oleh seluruh Engine dalam platform SIOS.

Browser Profile Manager TIDAK menyimpan:

- Cookie
- Session
- LocalStorage
- IndexedDB
- Password

Seluruh data autentikasi tetap berada di dalam Browser Profile.

Browser Profile Manager hanya menyimpan metadata yang dibutuhkan untuk menemukan dan menggunakan Browser Profile tersebut.

---

# 2. Goals

Browser Profile Manager bertujuan untuk:

- Mengelola Browser Profile secara terpusat.
- Mendukung Persistent Browser Session.
- Mengurangi risiko kebocoran Cookie.
- Mempermudah rotasi Browser Profile.
- Mendukung Multi Workspace.
- Mendukung Multi Platform.
- Menjadi sumber metadata Browser bagi Browser Orchestrator.

---

# 3. Responsibilities

Browser Profile Manager bertanggung jawab terhadap:

- Browser Profile Registry
- Browser Metadata
- Browser Assignment
- Browser Availability
- Browser Health Status
- Browser Lifecycle
- Browser Tagging
- Browser Notes

---

# 4. Out of Scope

Browser Profile Manager TIDAK bertanggung jawab terhadap:

- Login Media Sosial
- Menyimpan Cookie
- Menyimpan Password
- Menjalankan Browser
- Scraping
- Browser Automation

Semua aktivitas tersebut dilakukan oleh Browser Orchestrator.

---

# 5. High Level Architecture

```text
Dashboard
     │
     ▼
Job Service
     │
     ▼
Engine Gateway
     │
     ▼
Browser Profile Manager
     │
     ▼
Browser Orchestrator
     │
     ▼
Persistent Browser
     │
     ▼
Twitter / Facebook / Instagram
```

---

# 6. Browser Profile Concept

Satu Browser Profile adalah satu identitas browser yang telah login.

Contoh:

```
twitter-prod-01

instagram-client-a

facebook-monitoring-01

linkedin-company-02
```

Setiap Browser Profile memiliki:

- Cookie
- Session
- LocalStorage
- IndexedDB
- Cache
- Fingerprint

SIOS tidak mengetahui isi data tersebut.

---

# 7. Browser Profile Metadata

Browser Profile Manager hanya menyimpan metadata berikut.

| Field | Required | Description |
|--------|----------|-------------|
| profileId | Yes | Unique Profile ID |
| name | Yes | Display Name |
| platform | Yes | Target Platform |
| browserProvider | Yes | Playwright / HeadlessX |
| workspace | Yes | Workspace Owner |
| region | No | Browser Region |
| timezone | No | Browser Timezone |
| proxy | No | Proxy Reference |
| status | Yes | ACTIVE / INACTIVE |
| health | Yes | HEALTHY / WARNING / OFFLINE |
| lastUsed | No | Last Execution |
| lastLogin | No | Last Login Time |
| notes | No | Additional Notes |

---

# 8. Browser Providers

Provider yang didukung:

- Playwright Persistent Context
- HeadlessX
- Browserless
- Remote Chrome

Future:

- Camoufox
- Nodriver
- Chrome for Testing
- Selenium Grid

---

# 9. Browser Lifecycle

```
Created

↓

Assigned

↓

Active

↓

Busy

↓

Idle

↓

Maintenance

↓

Archived
```

---

# 10. Browser Status

ACTIVE

Browser dapat digunakan.

BUSY

Sedang menjalankan Job.

IDLE

Tidak sedang digunakan.

MAINTENANCE

Tidak menerima Job.

OFFLINE

Browser tidak tersedia.

---

# 11. Browser Assignment

Satu Browser Profile dapat di-assign ke:

- Workspace
- Project
- Platform
- Engine

Contoh:

Workspace A

↓

Twitter

↓

twitter-prod-01

---

# 12. Browser Selection Strategy

Browser Orchestrator memilih Browser berdasarkan:

1. Platform
2. Workspace
3. Status
4. Health
5. Availability

Jika lebih dari satu Browser tersedia, digunakan strategi Round Robin atau Least Recently Used (LRU).

---

# 13. Browser Health Check

Browser Orchestrator melakukan pemeriksaan berkala.

Parameter yang diperiksa:

- Browser Running
- Profile Accessible
- Session Valid
- Storage Accessible
- Disk Usage

Health Status:

- HEALTHY
- WARNING
- OFFLINE

---

# 14. Browser Session

Session tetap berada di dalam Browser Profile.

Browser Profile Manager hanya menyimpan:

```
Profile ID

Platform

Last Login

Last Used
```

Session tidak pernah dikirim melalui API.

---

# 15. Browser Fingerprint

Fingerprint dikelola oleh Browser Provider.

Contoh:

- User Agent
- Screen Resolution
- Timezone
- Language
- WebGL
- Canvas
- Audio Context

Browser Profile Manager hanya menyimpan referensi provider.

---

# 16. Proxy Integration

Browser Profile dapat memiliki Proxy.

Contoh:

```
proxy-id

country

provider
```

Detail proxy akan dikelola oleh Proxy Manager (future).

---

# 17. API Contract

## Create Profile

POST /api/v1/browser-profiles

## List Profiles

GET /api/v1/browser-profiles

## Detail

GET /api/v1/browser-profiles/{profileId}

## Update

PUT /api/v1/browser-profiles/{profileId}

## Archive

DELETE /api/v1/browser-profiles/{profileId}

## Health Check

POST /api/v1/browser-profiles/{profileId}/health

---

# 18. Audit Log

Setiap perubahan dicatat.

Contoh:

Browser Created

Browser Assigned

Browser Activated

Browser Archived

Health Updated

---

# 19. Permission Matrix

| Role | Create | Read | Update | Delete |
|------|--------|------|--------|--------|
| Super Admin | ✓ | ✓ | ✓ | ✓ |
| Workspace Admin | ✓ | ✓ | ✓ | ✗ |
| Operator | ✗ | ✓ | ✗ | ✗ |
| Viewer | ✗ | ✓ | ✗ | ✗ |

---

# 20. Security

Browser Profile Manager tidak boleh:

- Menampilkan Cookie
- Menampilkan Password
- Menampilkan Session
- Mengekspor Browser Storage

Semua Browser Profile hanya dapat diakses oleh Browser Orchestrator.

---

# 21. Future Expansion

Roadmap:

- Browser Pool
- Browser Auto Scaling
- Browser Snapshot
- Browser Backup
- Browser Migration
- Browser Reservation
- Browser Metrics Dashboard

---

# 22. Success Criteria

Platform mampu:

- Mengelola Browser Profile tanpa menyimpan Cookie.
- Memilih Browser secara otomatis.
- Mendukung banyak Browser Provider.
- Mendukung banyak Workspace.
- Menjaga Session tetap persisten.
- Mengurangi risiko kebocoran Credential.

---

# 23. Implementation Notes for AI Codex

## Technology

- NestJS
- Prisma ORM
- PostgreSQL
- Redis
- UUIDv7

## Coding Rules

- Browser Profile hanya menyimpan metadata.
- Jangan menyimpan Cookie di database.
- Jangan menyimpan Password.
- Browser Orchestrator adalah satu-satunya service yang boleh membuka Browser Profile.
- Semua perubahan dicatat pada Audit Log.
- Gunakan Repository Pattern.
- Semua endpoint menggunakan DTO dan class-validator.
- Gunakan soft delete untuk Profile.
- Status dan Health dipisahkan sebagai field berbeda.

---

# 24. Related Documents

- SIOS-ARCH-001 — Engine Registry
- SIOS-ARCH-002 — Engine Manifest
- SIOS-ARCH-003 — Engine Registration Workflow
- SIOS-ARCH-004 — Engine Package Structure
- SIOS-ARCH-006 — Browser Orchestrator