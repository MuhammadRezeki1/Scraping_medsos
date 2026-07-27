# Runtime API Specification

**Document ID** : SIOS-ARCH-008

**Version** : 1.0.0

**Status** : Draft

**Author** : SIOS Team

---

# Revision History

| Version | Date | Author | Description |
|----------|------|--------|-------------|
|1.0.0|YYYY-MM-DD|SIOS Team|Initial Draft|

---

# Table of Contents

1. Purpose
2. Goals
3. Scope
4. Design Principles
5. API Architecture
6. Authentication
7. Authorization
8. API Versioning
9. Standard Request
10. Standard Response
11. Error Response
12. Rate Limiting
13. Idempotency
14. Pagination
15. Filtering
16. Sorting
17. Business Rules

---

# 1. Purpose

Runtime API merupakan Service Contract antara Runtime SDK dan Browser Runtime Platform.

Seluruh komunikasi Runtime wajib melalui Runtime API.

Runtime API menjadi satu-satunya pintu masuk ke Browser Runtime Platform.

---

# 2. Goals

Runtime API dirancang untuk:

- Provider Agnostic
- Stateless
- Versioned
- Secure
- Observable
- Scalable
- Backward Compatible

---

# 3. Scope

Runtime API bertanggung jawab terhadap:

- Runtime Management
- Browser Acquisition
- Browser Release
- Lease Management
- Runtime Discovery
- Health
- Metrics

---

# 4. Design Principles

API-001

REST First.

---

API-002

Stateless.

---

API-003

JSON Only.

---

API-004

Versioned Endpoint.

---

API-005

Backward Compatible.

---

API-006

Provider Agnostic.

---

# 5. API Architecture

```text
Engine

↓

Runtime SDK

↓

Runtime API

↓

Runtime Kernel

↓

Browser Runtime

↓

Browser Provider
```

Runtime API tidak berkomunikasi langsung dengan Browser Provider.

Seluruh operasi diteruskan ke Runtime Kernel.

---

# 6. Authentication

Runtime API menggunakan:

- JWT Bearer Token
- Service Account
- API Key (Internal)

Seluruh request wajib terautentikasi.

---

# 7. Authorization

Authorization menggunakan RBAC.

Minimal Role:

- Super Admin
- Workspace Admin
- Service Account
- Runtime Operator
- Read Only

---

# 8. API Versioning

Endpoint menggunakan URI Versioning.

```text
/api/v1/runtime
```

Major Version menunjukkan Breaking Change.

Minor Version tidak mengubah URI.

---

# 9. Standard Request

Header wajib:

```http
Authorization: Bearer <token>

Content-Type: application/json

Accept: application/json

X-Correlation-ID: UUID

X-Workspace-ID: workspace-id
```

---

# 10. Standard Response

Seluruh Response menggunakan format berikut.

```json
{
  "success": true,
  "data": {},
  "metadata": {},
  "correlationId": "...",
  "timestamp": "..."
}
```

---

# 11. Error Response

Format Error.

```json
{
  "success": false,
  "error": {
    "code": "RUNTIME_BUSY",
    "message": "...",
    "details": {}
  },
  "correlationId": "...",
  "timestamp": "..."
}
```

---

# 12. Rate Limiting

Default:

- 100 Request / Minute / Workspace

Header:

```http
X-RateLimit-Limit

X-RateLimit-Remaining

X-RateLimit-Reset
```

---

# 13. Idempotency

Operasi berikut wajib mendukung Idempotency.

- Acquire Browser
- Release Browser
- Lease Renew
- Runtime Restart

Menggunakan Header:

```http
Idempotency-Key
```

---

# 14. Pagination

Format:

```text
?page=1

&limit=20
```

---

# 15. Filtering

Format:

```text
?status=READY

&platform=twitter

&provider=playwright
```

---

# 16. Sorting

Format:

```text
?sort=createdAt

&order=desc
```

---

# 17. Business Rules

API-017-001

Seluruh endpoint wajib memiliki Correlation ID.

---

API-017-002

Seluruh endpoint wajib terversi.

---

API-017-003

Runtime API tidak boleh mengekspos Provider.

---

API-017-004

Seluruh Response wajib JSON.

---

API-017-005

Seluruh endpoint wajib terdokumentasi OpenAPI.

---

## End of Part 1

Part berikutnya akan mendefinisikan seluruh Runtime Endpoint secara rinci.
---

# PART 2 — Runtime Endpoint Specification

Bagian ini mendefinisikan seluruh endpoint Runtime API yang digunakan oleh Runtime SDK.

Seluruh endpoint berada pada prefix:

```text
/api/v1/runtime
```

---

# 18. Acquire Browser

## Endpoint

```http
POST /api/v1/runtime/acquire
```

---

## Description

Mengalokasikan Browser Runtime berdasarkan Capability dan Browser Profile.

---

## Request

```json
{
  "workspaceId": "workspace-001",
  "platform": "twitter",
  "profileId": "profile-001",
  "capabilities": [
    "persistent-profile",
    "download",
    "tracing"
  ],
  "timeout": 60000
}
```

---

## Success Response

HTTP 200

```json
{
  "success": true,
  "data": {
    "runtimeId": "...",
    "browserId": "...",
    "leaseId": "...",
    "status": "READY"
  }
}
```

---

## Error Codes

| HTTP | Code |
|------|------|
|400|INVALID_REQUEST|
|401|UNAUTHORIZED|
|404|PROFILE_NOT_FOUND|
|409|NO_RUNTIME_AVAILABLE|
|500|INTERNAL_ERROR|

---

## Business Rules

- Runtime dipilih berdasarkan Capability.
- Browser wajib memiliki Lease aktif.
- Runtime harus berstatus READY.

---

# 19. Release Browser

## Endpoint

```http
POST /api/v1/runtime/release
```

---

## Request

```json
{
  "browserId": "...",
  "leaseId": "..."
}
```

---

## Success Response

```json
{
  "success": true
}
```

---

## Business Rules

- Lease harus masih aktif.
- Browser harus dibersihkan sebelum Release.
- Browser dikembalikan ke Runtime Pool.

---

# 20. Restart Runtime

## Endpoint

```http
POST /api/v1/runtime/{runtimeId}/restart
```

---

## Description

Merestart Browser Runtime.

---

## Success Response

```json
{
  "success": true,
  "status": "RESTARTING"
}
```

---

## Business Rules

- Runtime masuk status DRAINING.
- Seluruh Job selesai terlebih dahulu.
- Restart dilakukan oleh Runtime Kernel.

---

# 21. Drain Runtime

## Endpoint

```http
POST /api/v1/runtime/{runtimeId}/drain
```

---

## Description

Menghentikan penerimaan Job baru.

Runtime tetap menyelesaikan Job aktif.

---

## Success Response

```json
{
  "success": true,
  "status": "DRAINING"
}
```

---

# 22. Get Runtime

## Endpoint

```http
GET /api/v1/runtime
```

---

## Query Parameters

| Name | Description |
|------|-------------|
|status|Runtime Status|
|provider|Browser Provider|
|workspace|Workspace ID|
|platform|Social Platform|

---

## Success Response

```json
{
  "success": true,
  "data": [
    {
      "runtimeId": "...",
      "status": "READY"
    }
  ]
}
```

---

# 23. Get Runtime Detail

## Endpoint

```http
GET /api/v1/runtime/{runtimeId}
```

---

## Success Response

```json
{
  "success": true,
  "data": {
    "runtimeId": "...",
    "browserId": "...",
    "provider": "...",
    "status": "READY",
    "health": "HEALTHY"
  }
}
```

---

# 24. Runtime Health

## Endpoint

```http
GET /api/v1/runtime/health
```

---

## Description

Mengambil kondisi seluruh Browser Runtime.

---

## Response

```json
{
  "success": true,
  "data": {
    "healthy": 18,
    "degraded": 2,
    "failed": 0
  }
}
```

---

# 25. Runtime Metrics

## Endpoint

```http
GET /api/v1/runtime/metrics
```

---

## Response

```json
{
  "success": true,
  "data": {
    "cpuUsage": 52,
    "memoryUsage": 61,
    "browserCount": 24,
    "contextCount": 41,
    "pageCount": 88
  }
}
```

---

# 26. Runtime Events

## Endpoint

```http
GET /api/v1/runtime/events
```

---

## Description

Mengambil Event Runtime terbaru.

---

## Response

```json
{
  "success": true,
  "data": [
    {
      "event": "BrowserReleased",
      "timestamp": "..."
    }
  ]
}
```

---

# 27. Renew Lease

## Endpoint

```http
POST /api/v1/runtime/lease/renew
```

---

## Request

```json
{
  "leaseId": "..."
}
```

---

## Success Response

```json
{
  "success": true,
  "expiresAt": "..."
}
```

---

## Business Rules

- Lease masih aktif.
- Lease belum kedaluwarsa.
- Renewal dilakukan sebelum TTL habis.

---

# 28. Release Lease

## Endpoint

```http
DELETE /api/v1/runtime/lease/{leaseId}
```

---

## Description

Mengakhiri Lease sebelum TTL selesai.

---

## Success Response

```json
{
  "success": true
}
```

---

# 29. Runtime Capabilities

## Endpoint

```http
GET /api/v1/runtime/capabilities
```

---

## Response

```json
{
  "success": true,
  "data": [
    "persistent-profile",
    "tracing",
    "download",
    "upload",
    "har",
    "video"
  ]
}
```

---

# 30. Runtime Providers

## Endpoint

```http
GET /api/v1/runtime/providers
```

---

## Response

```json
{
  "success": true,
  "data": [
    "playwright",
    "browserless",
    "headlessx"
  ]
}
```

---

# 31. API Status Codes

| HTTP | Meaning |
|------|---------|
|200|Success|
|201|Created|
|202|Accepted|
|204|No Content|
|400|Bad Request|
|401|Unauthorized|
|403|Forbidden|
|404|Not Found|
|409|Conflict|
|422|Validation Error|
|429|Rate Limit|
|500|Internal Error|
|503|Service Unavailable|

---

# 32. Business Rules

API-032-001

Seluruh endpoint harus menghasilkan Correlation ID.

---

API-032-002

Seluruh endpoint harus menghasilkan Audit Log.

---

API-032-003

Seluruh endpoint harus tervalidasi sebelum diproses.

---

API-032-004

Runtime API tidak boleh mengekspos Browser Provider secara langsung kepada Engine.

---

API-032-005

Runtime API harus mendukung Idempotency untuk operasi Acquire, Release, Restart, dan Renew Lease.

---
---

# PART 3 — OpenAPI & Contract Specification

PART 3 mendefinisikan kontrak API resmi yang menjadi acuan implementasi Runtime Service.

Seluruh implementasi Runtime API wajib mengikuti spesifikasi pada bagian ini.

---

# 33. API Design Standard

Runtime API mengikuti standar berikut.

- RESTful API
- OpenAPI 3.1
- JSON Request/Response
- HTTPS Only
- UTF-8 Encoding
- Stateless Communication

---

# 34. OpenAPI Information

```yaml
openapi: 3.1.0

info:

  title: SIOS Runtime API

  version: 1.0.0

  description: Browser Runtime Platform API
```

---

# 35. Base URL

Development

```text
http://localhost:3000/api/v1
```

---

Staging

```text
https://staging-runtime.sios/api/v1
```

---

Production

```text
https://runtime.sios/api/v1
```

---

# 36. Content Types

Supported

```text
application/json
```

---

Unsupported

```text
application/xml

multipart/form-data

text/plain
```

---

# 37. Request Schema

Semua request memiliki struktur berikut.

```json
{
  "data": {},
  "metadata": {}
}
```

Metadata bersifat opsional.

---

# 38. Response Schema

Seluruh endpoint mengembalikan format yang sama.

```json
{
  "success": true,
  "data": {},
  "metadata": {},
  "correlationId": "",
  "timestamp": ""
}
```

---

# 39. Metadata Schema

Metadata minimal berisi:

```json
{
  "requestId": "",
  "workspaceId": "",
  "sdkVersion": "",
  "apiVersion": ""
}
```

---

# 40. Error Schema

Seluruh Error menggunakan schema berikut.

```json
{
  "success": false,
  "error": {
    "code": "",
    "message": "",
    "details": {},
    "retryable": false
  },
  "correlationId": "",
  "timestamp": ""
}
```

---

# 41. Validation Rules

Runtime API wajib melakukan validasi terhadap:

- Required Field
- Data Type
- Enum
- UUID
- Capability
- Workspace
- Profile
- Runtime State

Request yang gagal validasi harus mengembalikan HTTP 422.

---

# 42. Security Scheme

Authentication

```text
Bearer JWT
```

Authorization

```text
RBAC
```

Transport

```text
HTTPS
```

---

# 43. Correlation ID

Setiap request wajib memiliki:

```http
X-Correlation-ID
```

Apabila tidak dikirim client, Runtime API wajib membuat Correlation ID baru.

---

# 44. Workspace Isolation

Setiap request wajib membawa:

```http
X-Workspace-ID
```

Runtime API tidak boleh mengakses Runtime milik Workspace lain.

---

# 45. Idempotency

Endpoint berikut wajib idempotent.

- Acquire
- Release
- Restart
- Renew Lease

Header

```http
Idempotency-Key
```

---

# 46. Audit Log

Seluruh endpoint menghasilkan Audit Log.

Minimal informasi.

- User
- Workspace
- Endpoint
- Method
- Runtime
- Browser
- Lease
- Timestamp
- Duration
- Result

---

# 47. API Compatibility

Backward Compatibility wajib dipertahankan.

Perubahan berikut diperbolehkan.

- Menambah Endpoint
- Menambah Optional Field
- Menambah Enum

Perubahan berikut tidak diperbolehkan.

- Menghapus Field
- Mengubah Type
- Mengubah URI
- Menghapus Endpoint

---

# 48. API Deprecation

Endpoint yang akan dihentikan harus melalui status.

```text
ACTIVE

↓

DEPRECATED

↓

SUNSET

↓

REMOVED
```

Minimal waktu Deprecation adalah satu Major Release.

---

# 49. API Documentation

Seluruh endpoint wajib memiliki dokumentasi.

Minimal berisi:

- Summary
- Description
- Request
- Response
- Error
- Example
- Business Rule

---

# 50. DTO Catalog

Runtime API menggunakan DTO berikut.

- AcquireBrowserRequest
- AcquireBrowserResponse
- ReleaseBrowserRequest
- RuntimeHealthResponse
- RuntimeMetricsResponse
- LeaseResponse
- RuntimeResponse
- RuntimeEventResponse
- ErrorResponse

---

# 51. Error Code Catalog

Kode Error harus unik.

Kategori.

```text
AUTH

VALIDATION

RUNTIME

LEASE

BROWSER

PROFILE

PROVIDER

NETWORK

SYSTEM
```

Contoh.

```text
AUTH_001

LEASE_002

RUNTIME_004

PROFILE_003
```

---

# 52. API Lifecycle

```text
Receive Request

↓

Authenticate

↓

Authorize

↓

Validate

↓

Execute

↓

Audit Log

↓

Response
```

---

# 53. Performance Target

| Item | Target |
|------|--------|
|Acquire Browser|< 2 Second|
|Release Browser|< 500 ms|
|Health|< 200 ms|
|Metrics|< 300 ms|
|Restart Runtime|< 5 Second|

---

# 54. Non Functional Requirements

NFR-API-001

Availability minimal 99.9%.

---

NFR-API-002

Semua endpoint harus mendukung Horizontal Scaling.

---

NFR-API-003

Semua endpoint harus Stateless.

---

NFR-API-004

Response wajib JSON.

---

NFR-API-005

API harus mendukung minimal 10.000 Request per menit.

---

# 55. Business Rules

API-055-001

Runtime API tidak boleh mengetahui implementasi Browser Provider.

---

API-055-002

SDK menjadi satu-satunya Client resmi Runtime API.

---

API-055-003

Engine dilarang memanggil Runtime Kernel secara langsung.

---

API-055-004

Semua komunikasi Runtime harus melalui Runtime API.

---

API-055-005

OpenAPI Specification menjadi Single Source of Truth implementasi Controller, SDK, dan AI Codex.

---

## End of PART 3
---

# Appendix A — API Naming Convention

Seluruh endpoint Runtime API harus mengikuti aturan berikut.

- Menggunakan kata benda (noun) sebagai resource.
- Menggunakan HTTP Method sebagai aksi.
- Tidak menggunakan nama provider pada URI.
- Menggunakan huruf kecil (lowercase).
- Menggunakan tanda hubung (-) bila diperlukan.

Contoh:

```text
GET    /runtime

GET    /runtime/{id}

POST   /runtime/acquire

POST   /runtime/release

POST   /runtime/restart

POST   /runtime/drain

GET    /runtime/health

GET    /runtime/metrics

POST   /runtime/lease/renew
```

---

# Appendix B — HTTP Method Usage

| Method | Usage |
|---------|-------|
| GET | Read Resource |
| POST | Execute Command |
| PUT | Replace Resource |
| PATCH | Partial Update |
| DELETE | Remove Resource |

---

# Appendix C — API Design Checklist

Sebelum Runtime API dipublikasikan, implementasi wajib memenuhi checklist berikut.

- Stateless
- RESTful
- Versioned
- Authenticated
- Authorized
- Observable
- Documented
- Tested
- Backward Compatible
- Provider Agnostic

---

# Architecture Decision

ADR-API-001

Runtime API menjadi satu-satunya kontrak komunikasi antara Runtime SDK dan Browser Runtime Platform.

---

ADR-API-002

Browser Provider tidak boleh diekspos kepada Engine.

---

ADR-API-003

Runtime API menggunakan REST sebagai protokol utama.

---

ADR-API-004

OpenAPI Specification menjadi Single Source of Truth implementasi Runtime Service.

---

ADR-API-005

Seluruh implementasi Runtime API harus mengikuti spesifikasi pada dokumen ini.

---

## End of Document

Runtime API Specification selesai.

Dokumen selanjutnya:

09-event-contract.md