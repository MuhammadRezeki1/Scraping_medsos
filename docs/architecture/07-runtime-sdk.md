# Runtime SDK

**Document ID** : SIOS-ARCH-007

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
4. Out of Scope
5. Design Principles
6. SDK Architecture
7. Runtime Client
8. Browser Interface
9. Browser Context Interface
10. Browser Page Interface
11. Lease Management
12. SDK Lifecycle
13. Error Model
14. Retry Policy
15. Configuration
16. SDK Events
17. TypeScript Interface
18. Best Practices
19. Versioning
20. Business Rules

---

# 1. Purpose

Runtime SDK merupakan Developer Interface yang digunakan oleh seluruh Engine untuk berinteraksi dengan Browser Runtime Platform.

Engine tidak berkomunikasi langsung dengan:

- Browser Runtime API
- Runtime Kernel
- Provider
- Redis
- RabbitMQ
- Browser Profile Manager

Seluruh komunikasi dilakukan melalui Runtime SDK.

Runtime SDK menjadi satu-satunya library resmi yang digunakan Engine.

---

# 2. Goals

Runtime SDK dirancang untuk:

- Menyederhanakan penggunaan Browser Runtime.
- Menyembunyikan kompleksitas Platform.
- Menyediakan Type Safe API.
- Mendukung Versioning.
- Mendukung Retry.
- Mendukung Auto Recovery.
- Menjaga konsistensi seluruh Engine.

---

# 3. Scope

Runtime SDK bertanggung jawab terhadap:

- Browser Acquisition
- Browser Release
- Lease Management
- Runtime Discovery
- Browser Context
- Browser Page
- Event Subscription
- Error Translation

---

# 4. Out of Scope

Runtime SDK tidak bertanggung jawab terhadap:

- Browser Allocation
- Runtime Recovery
- Browser Provider
- Metrics Collection
- Health Monitoring
- Queue Processing

Seluruh tanggung jawab tersebut berada pada Browser Runtime Platform.

---

# 5. Design Principles

SDK-001

Engine First.

SDK dirancang untuk mempermudah pengembangan Engine.

---

SDK-002

Provider Agnostic.

SDK tidak mengetahui Provider Browser.

---

SDK-003

Type Safe.

Seluruh Interface wajib memiliki Type Definition.

---

SDK-004

Minimal Configuration.

SDK harus dapat digunakan dengan konfigurasi seminimal mungkin.

---

SDK-005

Backward Compatible.

Perubahan SDK tidak boleh merusak Engine yang sudah berjalan.

---

SDK-006

Resource Safe.

SDK harus memastikan Browser selalu dilepas (Release).

---

# 6. SDK Architecture

```text
Engine
   │
   ▼
====================
     Runtime SDK
====================
   │
   ├── Runtime Client
   ├── Browser Interface
   ├── Context Interface
   ├── Page Interface
   ├── Lease Manager
   ├── Event Client
   └── Error Handler
   │
   ▼
Browser Runtime API
```

SDK merupakan lapisan abstraksi antara Engine dan Browser Runtime Platform.

---

# 7. Runtime Client

Runtime Client merupakan Entry Point seluruh SDK.

Seluruh operasi Runtime dimulai dari Runtime Client.

Contoh penggunaan:

```typescript
const runtime = await Runtime.connect()
```

Runtime Client bertanggung jawab terhadap:

- Authentication
- Connection
- Runtime Discovery
- Lease Request
- Browser Request

Runtime Client bersifat Stateless.

---

# 8. Browser Interface

Browser Interface merepresentasikan Browser Runtime yang berhasil diperoleh.

Contoh:

```typescript
const browser = await runtime.acquire(...)
```

Browser Interface menyediakan operasi:

- newContext()
- getContext()
- release()
- close()
- health()
- metrics()

Browser Interface tidak mengetahui Provider Browser.

---

# 9. Browser Context Interface

Browser Context menyediakan lingkungan isolasi untuk Page.

Operasi minimal:

- newPage()
- pages()
- close()
- clearStorage()

Setiap Context hanya boleh digunakan oleh satu Job.

---

# 10. Browser Page Interface

Browser Page merepresentasikan Tab Browser.

Operasi minimal:

- goto()
- reload()
- screenshot()
- evaluate()
- content()
- waitForSelector()
- close()

Page tidak mengelola Runtime maupun Lease.

---

# 11. Lease Management

SDK mengelola Lease secara otomatis.

Developer tidak perlu mengelola Lock secara manual.

Lifecycle:

```text
Acquire Runtime

↓

Lease Created

↓

Lease Renew

↓

Release Runtime

↓

Lease Released
```

SDK wajib memperbarui Lease sebelum TTL berakhir.

---

# 12. SDK Lifecycle

```text
Initialize

↓

Connect

↓

Acquire Browser

↓

Create Context

↓

Create Page

↓

Execute Task

↓

Close Page

↓

Release Browser

↓

Disconnect
```

SDK harus memastikan Resource dilepas meskipun terjadi Error.

---

# 13. Error Model

SDK menerjemahkan Error Platform menjadi Error yang mudah dipahami Engine.

Kategori Error:

- RuntimeUnavailableError
- LeaseExpiredError
- BrowserBusyError
- InvalidProfileError
- CapabilityNotSupportedError
- TimeoutError
- AuthenticationError

SDK tidak mengekspos Error internal Platform.

---

# 14. Retry Policy

SDK hanya melakukan Retry terhadap Transient Error.

Contoh:

- Network Timeout
- Runtime Busy
- Temporary Connection Lost

Retry menggunakan Exponential Backoff.

Retry tidak dilakukan terhadap:

- Invalid Manifest
- Invalid Profile
- Unauthorized

---

# 15. SDK Configuration

Contoh konfigurasi:

```yaml
runtime:

  endpoint: http://runtime-api

  timeout: 60s

  retry: 3

  heartbeat: 30s

  autoRelease: true

  tracing: true
```

Seluruh konfigurasi bersifat Opsional.

---

# 16. SDK Events

SDK mendukung Event Subscription.

Event minimal:

- BrowserAcquired
- BrowserReleased
- LeaseRenewed
- LeaseExpired
- RuntimeDisconnected
- RuntimeRecovered

SDK menggunakan Event Emitter.

---

# 17. TypeScript Interface

Runtime SDK wajib menyediakan Type Definition resmi.

Minimal Interface:

- RuntimeClient
- Browser
- Context
- Page
- Lease
- Metrics
- RuntimeHealth
- RuntimeEvent

Seluruh Interface harus terdokumentasi.

---

# 18. Best Practices

Engine wajib:

- Acquire Browser sesaat sebelum digunakan.
- Release Browser segera setelah selesai.
- Menggunakan try/finally.
- Tidak menyimpan Browser pada Global Variable.
- Tidak menyimpan Lease secara permanen.

---

# 19. Versioning

SDK mengikuti Semantic Versioning.

Contoh:

```
1.0.0

1.1.0

1.2.0

2.0.0
```

Breaking Change hanya diperbolehkan pada Major Version.

---

# 20. Business Rules

BR-001

Engine wajib menggunakan Runtime SDK.

---

BR-002

Engine dilarang memanggil Runtime API secara langsung.

---

BR-003

Engine dilarang mengakses Browser Provider.

---

BR-004

SDK wajib melakukan Auto Release apabila Engine berhenti secara normal.

---

BR-005

SDK wajib menerjemahkan Error Platform menjadi Error SDK.

---

BR-006

SDK menjadi kontrak resmi antara Engine dan Browser Runtime Platform.

---

## End of Part 1

Part berikutnya akan membahas:

- Fluent API Design
- TypeScript API Specification
- Runtime Client Interface
- Browser Interface
- Context Interface
- Page Interface
- Lease Interface
- Event API
- Plugin API
- Testing API
- Mock Runtime
- AI Codex SDK Guidelines

---

# PART 2 — TypeScript SDK Specification

Bagian ini mendefinisikan spesifikasi teknis Runtime SDK.

Berbeda dengan PART 1 yang menjelaskan konsep dan prinsip, PART 2 mendefinisikan kontrak implementasi yang wajib dipenuhi oleh package `@sios/runtime-sdk`.

Seluruh class, interface, DTO, enum, dan error yang didefinisikan pada bagian ini menjadi acuan implementasi resmi Runtime SDK.

---

# 21. Package Structure

## 21.1 Purpose

Package Structure mendefinisikan organisasi source code Runtime SDK agar konsisten, modular, mudah dipelihara, dan mendukung pengembangan jangka panjang.

---

## 21.2 Standard Package Layout

```text
packages/

└── runtime-sdk/

    ├── src/
    │   ├── client/
    │   ├── browser/
    │   ├── context/
    │   ├── page/
    │   ├── lease/
    │   ├── metrics/
    │   ├── events/
    │   ├── errors/
    │   ├── transport/
    │   ├── plugins/
    │   ├── types/
    │   └── index.ts
    │
    ├── tests/
    ├── package.json
    ├── tsconfig.json
    └── README.md
```

---

## 21.3 Design Rules

Package Runtime SDK harus memenuhi prinsip berikut:

- Modular
- Tree-shakeable
- Provider Agnostic
- Type Safe
- Testable
- Backward Compatible

---

# 22. Namespace Design

Runtime SDK hanya memiliki satu namespace publik.

```typescript
import { Runtime } from "@sios/runtime-sdk"
```

SDK tidak boleh mengekspos namespace berdasarkan provider browser.

Contoh yang tidak diperbolehkan:

```typescript
PlaywrightClient
BrowserlessClient
HeadlessClient
```

Seluruh provider harus diabstraksikan melalui Runtime Platform.

---

# 23. RuntimeClient Interface

RuntimeClient merupakan entry point utama Runtime SDK.

Seluruh operasi Runtime dimulai dari interface ini.

RuntimeClient bertanggung jawab terhadap:

- Authentication
- Runtime Discovery
- Browser Acquisition
- Lease Management
- Health Check
- Metrics Retrieval

RuntimeClient bersifat stateless.

---

## End of Section 23

Bagian berikutnya akan mendefinisikan Browser Interface secara rinci.

---

# 24. Browser Interface Specification

## 24.1 Purpose

Browser Interface merepresentasikan Browser Runtime yang berhasil dialokasikan oleh Browser Runtime Platform.

Browser Interface menjadi root object setelah proses Browser Acquisition berhasil.

Browser Interface tidak merepresentasikan implementasi browser tertentu seperti Playwright, Browserless, atau Headless Chrome.

Browser Interface merupakan abstraksi yang bersifat Provider Agnostic.

---

## 24.2 Responsibilities

Browser Interface bertanggung jawab terhadap:

- Browser Lifecycle
- Context Management
- Runtime Health
- Browser Metrics
- Lease Ownership
- Resource Cleanup

Browser Interface tidak bertanggung jawab terhadap:

- Runtime Allocation
- Provider Selection
- Browser Scheduling
- Runtime Recovery

---

## 24.3 Interface Contract

Browser Interface minimal harus menyediakan operasi berikut.

| Method | Description |
|---------|-------------|
| newContext() | Membuat Browser Context baru |
| contexts() | Mengambil seluruh Context aktif |
| context(id) | Mengambil Context berdasarkan ID |
| release() | Mengembalikan Browser ke Runtime Pool |
| close() | Menutup Browser Runtime |
| metrics() | Mengambil Browser Metrics |
| health() | Mengambil Browser Health |
| lease() | Mengambil informasi Lease |

---

## 24.4 Browser State

Browser memiliki state berikut.

```text
Allocated

↓

Ready

↓

Busy

↓

Idle

↓

Released

↓

Closed
```

Browser hanya boleh berada pada satu state pada satu waktu.

---

## 24.5 Browser Rules

SDK-024-001

Browser wajib memiliki Lease aktif.

---

SDK-024-002

Browser hanya boleh dimiliki oleh satu Job.

---

SDK-024-003

Browser tidak boleh digunakan setelah Release.

---

SDK-024-004

Browser wajib melakukan Cleanup sebelum Release.

---

# 25. Context Interface Specification

## 25.1 Purpose

Context Interface merepresentasikan Browser Context yang digunakan sebagai lingkungan isolasi untuk Browser Page.

Setiap Context memiliki Session Storage, Cookie Storage, Local Storage, dan Cache yang terisolasi.

---

## 25.2 Responsibilities

Context bertanggung jawab terhadap:

- Page Creation
- Cookie Isolation
- Storage Isolation
- Download Management
- Upload Management

---

## 25.3 Interface Contract

| Method | Description |
|---------|-------------|
| newPage() | Membuat Browser Page |
| pages() | Mengambil seluruh Page aktif |
| page(id) | Mengambil Page tertentu |
| close() | Menutup Context |
| clearStorage() | Membersihkan Storage |
| cookies() | Mengambil Cookie |
| addCookies() | Menambahkan Cookie |

---

## 25.4 Context Rules

SDK-025-001

Context hanya boleh dimiliki oleh satu Browser.

---

SDK-025-002

Context hanya boleh digunakan oleh satu Job.

---

SDK-025-003

Context wajib ditutup sebelum Browser dilepas.

---

# 26. Page Interface Specification

## 26.1 Purpose

Page Interface merepresentasikan Browser Tab yang digunakan Engine untuk menjalankan Automation.

Page merupakan unit eksekusi terkecil pada Runtime SDK.

---

## 26.2 Responsibilities

Page bertanggung jawab terhadap:

- Navigation
- DOM Interaction
- JavaScript Evaluation
- Screenshot
- Download
- Upload
- Network Observation

---

## 26.3 Interface Contract

| Method | Description |
|---------|-------------|
| goto() | Navigasi ke URL |
| reload() | Reload halaman |
| close() | Menutup Page |
| screenshot() | Mengambil Screenshot |
| pdf() | Export PDF |
| content() | Mengambil HTML |
| evaluate() | Menjalankan JavaScript |
| locator() | Mengambil Element |
| waitForSelector() | Menunggu Element |
| waitForNavigation() | Menunggu Navigasi |

---

## 26.4 Page Rules

SDK-026-001

Page hanya boleh dimiliki oleh satu Context.

---

SDK-026-002

Page tidak boleh dipindahkan ke Context lain.

---

SDK-026-003

Page wajib ditutup sebelum Context ditutup.

---

# 27. Lease Interface Specification

## 27.1 Purpose

Lease merupakan kontrak kepemilikan Browser Runtime antara Runtime Platform dan Engine.

Lease memastikan tidak terjadi konflik penggunaan Browser oleh beberapa Job secara bersamaan.

---

## 27.2 Lease Information

Lease minimal memiliki informasi berikut.

| Property | Description |
|----------|-------------|
| leaseId | Unique Identifier |
| runtimeId | Runtime Identifier |
| browserId | Browser Identifier |
| owner | Engine Identifier |
| issuedAt | Lease Creation Time |
| expiresAt | Lease Expiration Time |
| status | Lease Status |

---

## 27.3 Lease Lifecycle

```text
Created

↓

Active

↓

Renewed

↓

Expired

↓

Released
```

---

## 27.4 Lease Rules

SDK-027-001

Lease hanya dapat dimiliki oleh satu Browser.

---

SDK-027-002

Lease wajib diperpanjang sebelum TTL habis.

---

SDK-027-003

Lease yang kedaluwarsa harus dianggap tidak valid.

---

# 28. Runtime Health Interface

Runtime Health digunakan untuk menggambarkan kondisi Browser Runtime.

Health minimal menyediakan informasi berikut.

| Property | Description |
|----------|-------------|
| status | Healthy, Degraded, Unhealthy |
| cpuUsage | CPU Utilization |
| memoryUsage | Memory Utilization |
| activeContexts | Active Context Count |
| activePages | Active Page Count |
| lastHeartbeat | Last Heartbeat Timestamp |

---

# 29. Runtime Metrics Interface

Runtime Metrics menyediakan data observabilitas Browser Runtime.

Metric minimal:

- Browser Count
- Context Count
- Page Count
- CPU Usage
- Memory Usage
- Restart Count
- Crash Count
- Average Lifetime
- Average Lease Duration

---

# 30. Runtime Event Interface

Runtime SDK menggunakan Event Driven Architecture.

Event minimal:

- BrowserAcquired
- BrowserReleased
- BrowserRestarted
- ContextCreated
- ContextClosed
- PageCreated
- PageClosed
- LeaseCreated
- LeaseRenewed
- LeaseExpired
- RuntimeRecovered
- RuntimeDisconnected

Seluruh event wajib memiliki Correlation ID.

---

## End of Section 30

Bagian berikutnya akan mendefinisikan DTO Specification, Generic Types, Error Classes, Enum Specification, dan SDK Constants.

---

# 31. DTO Specification

## 31.1 Purpose

Data Transfer Object (DTO) digunakan sebagai kontrak pertukaran data antara Engine, Runtime SDK, dan Browser Runtime Platform.

Seluruh DTO harus bersifat immutable setelah dibuat.

DTO tidak boleh mengandung Business Logic.

DTO hanya berfungsi sebagai representasi data.

---

## 31.2 DTO Design Principles

DTO wajib memenuhi prinsip berikut.

- Immutable
- Serializable
- Versioned
- Type Safe
- JSON Compatible
- Provider Agnostic

---

## 31.3 AcquireBrowserRequest

Digunakan saat Engine meminta Browser Runtime.

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| workspaceId | string | Yes | Workspace Identifier |
| platform | string | Yes | Social Platform |
| profileId | string | Yes | Browser Profile |
| capabilities | string[] | No | Required Capabilities |
| timeout | number | No | Acquire Timeout |
| metadata | object | No | Additional Metadata |

---

## 31.4 AcquireBrowserResponse

| Property | Type | Description |
|----------|------|-------------|
| runtimeId | string | Runtime Identifier |
| browserId | string | Browser Identifier |
| leaseId | string | Lease Identifier |
| status | RuntimeStatus | Allocation Result |

---

## 31.5 BrowserMetricsDTO

| Property | Type |
|----------|------|
| cpuUsage | number |
| memoryUsage | number |
| contextCount | number |
| pageCount | number |
| restartCount | number |
| uptime | number |

---

## 31.6 BrowserHealthDTO

| Property | Type |
|----------|------|
| status | HealthStatus |
| lastHeartbeat | Date |
| latency | number |
| availability | number |

---

## 31.7 LeaseDTO

| Property | Type |
|----------|------|
| leaseId | string |
| runtimeId | string |
| browserId | string |
| owner | string |
| issuedAt | Date |
| expiresAt | Date |
| status | LeaseStatus |

---

## 31.8 RuntimeEventDTO

| Property | Type |
|----------|------|
| eventId | string |
| correlationId | string |
| timestamp | Date |
| eventType | RuntimeEventType |
| payload | object |

---

# 32. Generic Types

## 32.1 Purpose

Generic Type digunakan agar Runtime SDK dapat digunakan secara fleksibel tanpa kehilangan Type Safety.

---

## 32.2 Standard Generic Types

Runtime SDK minimal menyediakan Generic berikut.

```typescript
Result<T>

Response<T>

Event<T>

Metadata<T>

Collection<T>

Optional<T>

Paginated<T>
```

---

## 32.3 Generic Rules

SDK-032-001

Generic wajib menggunakan Type Constraint apabila diperlukan.

---

SDK-032-002

Generic tidak boleh menggunakan any.

---

SDK-032-003

Generic harus kompatibel dengan TypeScript Strict Mode.

---

# 33. Error Classes

## 33.1 Purpose

Runtime SDK menyediakan Error Class standar agar seluruh Engine menerima Error yang konsisten.

Seluruh Error harus diturunkan dari RuntimeError.

---

## 33.2 Error Hierarchy

```text
RuntimeError

├── AuthenticationError

├── AuthorizationError

├── RuntimeUnavailableError

├── RuntimeBusyError

├── LeaseExpiredError

├── LeaseConflictError

├── BrowserClosedError

├── BrowserCrashedError

├── ContextClosedError

├── PageClosedError

├── CapabilityNotSupportedError

├── InvalidProfileError

├── ValidationError

├── TimeoutError

├── TransportError

└── InternalRuntimeError
```

---

## 33.3 Error Properties

Setiap Error minimal memiliki:

| Property | Description |
|----------|-------------|
| code | Error Code |
| message | Human Readable Message |
| timestamp | Error Timestamp |
| correlationId | Correlation Identifier |
| retryable | Retry Flag |

---

## 33.4 Retryable Errors

Error berikut dapat dilakukan Retry.

- RuntimeBusyError
- RuntimeUnavailableError
- TransportError
- TimeoutError

---

## 33.5 Non Retryable Errors

Error berikut tidak boleh dilakukan Retry.

- ValidationError
- AuthorizationError
- InvalidProfileError
- CapabilityNotSupportedError

---

# 34. Enum Specification

## 34.1 Purpose

Enum digunakan untuk menjaga konsistensi nilai pada seluruh Runtime SDK.

---

## 34.2 RuntimeStatus

```text
INITIALIZING

READY

BUSY

DRAINING

STOPPING

STOPPED

FAILED
```

---

## 34.3 BrowserStatus

```text
ALLOCATED

READY

BUSY

IDLE

RELEASED

CLOSED
```

---

## 34.4 ContextStatus

```text
CREATED

ACTIVE

IDLE

CLOSED
```

---

## 34.5 PageStatus

```text
CREATED

LOADING

READY

WAITING

CLOSED
```

---

## 34.6 LeaseStatus

```text
CREATED

ACTIVE

RENEWING

EXPIRED

RELEASED
```

---

## 34.7 HealthStatus

```text
HEALTHY

DEGRADED

UNHEALTHY
```

---

## 34.8 RuntimeEventType

```text
BrowserAcquired

BrowserReleased

BrowserRestarted

ContextCreated

ContextClosed

PageCreated

PageClosed

LeaseCreated

LeaseRenewed

LeaseExpired

RuntimeRecovered

RuntimeDisconnected
```

---

## 34.9 ProviderType

```text
PLAYWRIGHT

BROWSERLESS

HEADLESSX

CUSTOM
```

---

## 34.10 PlatformType

```text
TWITTER

FACEBOOK

INSTAGRAM

LINKEDIN

TIKTOK

YOUTUBE

CUSTOM
```

---

# 35. SDK Constants

## 35.1 Purpose

SDK Constants menyediakan nilai baku yang digunakan oleh seluruh Runtime SDK.

Constants bertujuan menghindari Hardcoded Value.

---

## 35.2 Default Timeout

| Constant | Value |
|----------|------|
| DEFAULT_CONNECT_TIMEOUT | 30000 ms |
| DEFAULT_ACQUIRE_TIMEOUT | 60000 ms |
| DEFAULT_NAVIGATION_TIMEOUT | 30000 ms |
| DEFAULT_WAIT_TIMEOUT | 10000 ms |

---

## 35.3 Lease Constants

| Constant | Value |
|----------|------|
| DEFAULT_LEASE_TTL | 300 Seconds |
| DEFAULT_RENEW_INTERVAL | 60 Seconds |
| MAX_RENEW_RETRY | 3 |

---

## 35.4 Retry Constants

| Constant | Value |
|----------|------|
| DEFAULT_RETRY | 3 |
| MAX_RETRY | 5 |
| INITIAL_BACKOFF | 1000 ms |
| MAX_BACKOFF | 30000 ms |

---

## 35.5 Resource Constants

| Constant | Value |
|----------|------|
| MAX_CONTEXT_PER_BROWSER | Configurable |
| MAX_PAGE_PER_CONTEXT | Configurable |
| MAX_BROWSER_PER_RUNTIME | Configurable |

Nilai di atas harus dapat dioverride melalui konfigurasi Runtime Platform.

---

## 35.6 Event Constants

Runtime SDK wajib menggunakan nama event standar.

- BrowserAcquired
- BrowserReleased
- BrowserRestarted
- ContextCreated
- ContextClosed
- PageCreated
- PageClosed
- LeaseCreated
- LeaseRenewed
- LeaseExpired
- RuntimeRecovered
- RuntimeDisconnected

Nama event tidak boleh diubah tanpa Major Version.

---

## 35.7 Configuration Constants

Konstanta konfigurasi minimal.

- SDK_VERSION
- SDK_NAME
- DEFAULT_NAMESPACE
- DEFAULT_API_VERSION
- DEFAULT_TRANSPORT
- DEFAULT_PROTOCOL

---

## 35.8 Business Rules

SDK-035-001

Constants wajib bersifat Read Only.

---

SDK-035-002

Constants tidak boleh dimodifikasi pada Runtime.

---

SDK-035-003

Perubahan nilai Default Constants harus mempertahankan Backward Compatibility.

---

SDK-035-004

Seluruh Constants harus terdokumentasi dan memiliki satu sumber definisi (Single Source of Truth).

---

## End of PART 2

PART 3 akan membahas Runtime Operations, meliputi:

- Runtime Connection
- Browser Acquisition Workflow
- Browser Release Workflow
- Lease Renewal
- Heartbeat
- Retry Workflow
- Timeout Handling
- Resource Cleanup
- Auto Recovery
- Connection Pool
- Runtime Discovery
- Sequence Diagram
- State Diagram