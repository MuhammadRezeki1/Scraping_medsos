# Browser Orchestrator

**Document ID** : SIOS-ARCH-006

**Version** : 1.0.0

**Status** : Draft

**Author** : SIOS Team

**Last Updated** : YYYY-MM-DD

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
5. Terminology
6. Design Principles
7. Architecture Overview
8. Core Responsibilities
9. Runtime Components
10. Browser Provider Abstraction
11. Browser Instance
12. Browser Allocation
13. Browser Pool
14. Browser Lifecycle
15. Browser Reservation
16. Browser Locking
17. Browser Health
18. Session Management
19. Proxy Integration
20. Fingerprint Integration
21. Metrics
22. Retry Strategy
23. Failover
24. API Contract
25. Events
26. Security
27. Implementation Notes

---

# 1. Purpose

Browser Orchestrator merupakan Runtime Layer yang bertanggung jawab mengelola seluruh Browser yang digunakan oleh Engine pada Platform SIOS.

Browser Orchestrator menjadi satu-satunya komponen yang memiliki hak untuk:

- Membuat Browser
- Membuka Browser
- Mengalokasikan Browser
- Menutup Browser
- Mengganti Browser Provider
- Mengelola Browser Pool
- Mengelola Browser Profile
- Mengelola Browser Lifecycle
- Mengelola Browser Health

Seluruh Engine DILARANG membuat Browser sendiri.

---

# 2. Goals

Browser Orchestrator dirancang untuk mencapai tujuan berikut.

## G-001 Browser Abstraction

Engine tidak mengetahui implementasi Browser.

Engine hanya meminta Browser.

Provider dapat berubah kapan saja tanpa mengubah Engine.

---

## G-002 Browser Reusability

Browser dapat digunakan kembali oleh Job lain.

Mengurangi waktu startup Browser.

Mengurangi penggunaan CPU.

Mengurangi penggunaan Memory.

---

## G-003 Centralized Browser Management

Seluruh Browser dikelola pada satu tempat.

Tidak ada Browser yang dibuat secara langsung oleh Engine.

---

## G-004 Provider Independence

Platform tidak bergantung pada Playwright.

Platform dapat berpindah ke:

- HeadlessX
- Browserless
- Camoufox
- Remote Chrome
- Selenium
- Future Provider

tanpa mengubah kode Engine.

---

## G-005 Horizontal Scalability

Browser dapat dijalankan pada:

- Local Machine
- Docker
- Kubernetes
- Browser Farm
- Remote Browser Cluster

---

## G-006 Browser Isolation

Setiap Browser memiliki Runtime sendiri.

Job tidak boleh saling mempengaruhi.

---

## G-007 High Availability

Jika Browser gagal,

Platform tetap dapat menjalankan Job menggunakan Browser lain.

---

# 3. Scope

Browser Orchestrator bertanggung jawab terhadap:

- Browser Runtime
- Browser Allocation
- Browser Pool
- Browser Reservation
- Browser Locking
- Browser Provider
- Browser Lifecycle
- Browser Health
- Browser Metrics
- Browser Cleanup
- Browser Recovery

---

# 4. Out of Scope

Browser Orchestrator TIDAK bertanggung jawab terhadap:

- Scraping Logic
- Business Logic
- Data Normalization
- Job Scheduling
- Queue Processing
- AI Analysis

Semua berada pada service lain.

---

# 5. Terminology

## Browser Provider

Implementasi browser yang digunakan.

Contoh:

- Playwright
- Browserless
- HeadlessX
- Camoufox

---

## Browser Instance

Runtime Browser yang sedang aktif.

Contoh:

Chrome Process

Chromium Process

Firefox Process

---

## Browser Profile

Persistent Browser Storage.

Berisi:

- Cookie
- Session
- Local Storage
- IndexedDB
- Cache

Browser Profile tidak pernah dibaca oleh Engine.

---

## Browser Pool

Sekumpulan Browser yang siap digunakan.

---

## Browser Allocation

Proses memilih Browser yang paling sesuai.

---

## Browser Reservation

Proses memesan Browser agar tidak dipakai Job lain.

---

## Browser Lock

Status yang menunjukkan Browser sedang dipakai.

---

## Browser Health

Status kesehatan Browser.

---

## Browser Runtime

Keseluruhan proses Browser yang sedang berjalan.

---

# 6. Design Principles

Browser Orchestrator mengikuti prinsip berikut.

## DP-001

Single Entry Point.

Semua Browser harus melalui Browser Orchestrator.

---

## DP-002

Engine Agnostic.

Engine tidak mengetahui Browser Provider.

---

## DP-003

Stateless Engine.

Engine tidak menyimpan Session Browser.

---

## DP-004

Persistent Browser.

Browser Profile tetap hidup meskipun Job selesai.

---

## DP-005

Runtime Isolation.

Setiap Browser berjalan secara independen.

---

## DP-006

Provider Agnostic.

Playwright dapat diganti tanpa mengubah Engine.

---

## DP-007

Failure Isolation.

Crash pada satu Browser tidak mempengaruhi Browser lain.

---

## DP-008

Reusable Runtime.

Browser dapat digunakan kembali.

---

# 7. High Level Architecture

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
=========================================
         Browser Orchestrator
=========================================
                     │
         ┌───────────┼────────────┐
         ▼           ▼            ▼
 Browser Pool   Profile Manager   Health Manager
         │           │            │
         └───────────┼────────────┘
                     ▼
             Provider Manager
         ┌───────────┼────────────┐
         ▼           ▼            ▼
    Playwright   HeadlessX   Browserless
                     │
                     ▼
               Social Platforms
```

---

# 8. Core Responsibilities

Browser Orchestrator WAJIB memiliki tanggung jawab berikut.

| ID | Responsibility |
|----|---------------|
| BO-001 | Browser Creation |
| BO-002 | Browser Allocation |
| BO-003 | Browser Release |
| BO-004 | Browser Reservation |
| BO-005 | Browser Locking |
| BO-006 | Browser Health Monitoring |
| BO-007 | Provider Selection |
| BO-008 | Runtime Recovery |
| BO-009 | Metrics Collection |
| BO-010 | Browser Cleanup |

---

# 9. Runtime Components

Browser Orchestrator terdiri atas beberapa komponen internal.

```text
Browser Orchestrator

├── Allocation Manager

├── Runtime Manager

├── Pool Manager

├── Lock Manager

├── Reservation Manager

├── Provider Manager

├── Health Manager

├── Metrics Manager

├── Cleanup Manager

├── Recovery Manager

├── Session Coordinator

└── Event Dispatcher
```

Masing-masing komponen memiliki tanggung jawab tunggal (Single Responsibility Principle) dan berkomunikasi melalui event internal atau antarmuka layanan, bukan saling mengakses implementasi secara langsung.

---

# 10. Provider Abstraction

Seluruh Browser Provider WAJIB mengimplementasikan kontrak yang sama.

Browser Orchestrator tidak boleh mengetahui implementasi internal Provider.

Seluruh Provider harus mendukung kemampuan minimum berikut:

- Create Browser Instance
- Connect to Existing Browser
- Open Persistent Profile
- Close Browser
- Restart Browser
- Health Check
- Get Browser Metrics
- Acquire Page/Context
- Release Page/Context
- Capture Screenshot
- Execute Cleanup

Provider tambahan dapat diintegrasikan tanpa mengubah Engine maupun Browser Orchestrator selama memenuhi kontrak tersebut.

---

**-- END OF PART 1 --**

**Lanjutkan dengan Part 2** tanpa mengubah bagian di atas. Part berikutnya akan membahas secara mendalam:
- Browser Provider Interface
- Browser Pool Management
- Allocation Algorithm (Round Robin, Least Busy, Weighted)
- Browser Reservation
- Lock Manager
- Concurrency Control
- Runtime State Machine
- Sequence Diagram
- Mermaid Component Diagram
- Business Rules (FR/NFR)
- Edge Cases

---

# 11. Browser Provider Architecture

## 11.1 Purpose

Browser Provider adalah lapisan abstraksi (Abstraction Layer) yang memisahkan Browser Orchestrator dari implementasi Browser tertentu.

Browser Orchestrator **tidak boleh** mengetahui implementasi internal Playwright, Browserless, HeadlessX, maupun Provider lainnya.

Seluruh interaksi dilakukan melalui kontrak yang sama.

---

## 11.2 Goals

Browser Provider dirancang agar:

- Engine tidak bergantung pada Playwright.
- Browser dapat diganti tanpa mengubah Engine.
- Provider baru dapat ditambahkan sebagai Plugin.
- Browser Orchestrator tetap sederhana.
- Mendukung Multi Provider.

---

## 11.3 Provider Architecture

```text
                 Browser Orchestrator
                         │
                         ▼
              Browser Provider Interface
                         │
      ┌──────────────────┼──────────────────┐
      ▼                  ▼                  ▼
 Playwright        HeadlessX        Browserless
      │                  │                  │
      ▼                  ▼                  ▼
 Chromium          Chromium         Remote Browser
```

---

## 11.4 Supported Providers

Current:

- Playwright
- HeadlessX
- Browserless

Future:

- Camoufox
- Nodriver
- Selenium Grid
- Remote Chrome
- ZenRows Browser
- Chrome for Testing

---

## 11.5 Provider Capability Matrix

| Capability | Required |
|------------|----------|
| Launch Browser | Yes |
| Connect Browser | Yes |
| Persistent Profile | Yes |
| New Context | Yes |
| New Page | Yes |
| Close Page | Yes |
| Health Check | Yes |
| Metrics | Yes |
| Screenshot | Yes |
| Cleanup | Yes |

---

# 12. Browser Instance

## 12.1 Definition

Browser Instance adalah Runtime Browser yang sedang aktif.

Contoh:

```
Chromium Process #001

Chromium Process #002

Chromium Process #003
```

Setiap Browser Instance memiliki:

- Process
- Browser Provider
- Browser Profile
- Proxy
- Runtime State
- Health State
- Metrics

---

## 12.2 Browser Instance Metadata

| Field | Description |
|--------|-------------|
| instanceId | UUID |
| provider | Playwright |
| profileId | Browser Profile |
| workspaceId | Workspace |
| status | Current Status |
| health | Health Status |
| activeJobs | Running Job |
| createdAt | Runtime Created |
| lastHeartbeat | Last Heartbeat |
| memoryUsage | RAM |
| cpuUsage | CPU |

---

## 12.3 Browser Instance Rules

Browser Instance wajib:

- mempunyai UUID unik
- hanya boleh dipakai satu Job pada satu waktu (default)
- mempunyai Heartbeat
- mempunyai Metrics
- mempunyai Health Status

---

# 13. Browser Pool

## 13.1 Purpose

Browser Pool adalah kumpulan Browser Instance yang siap digunakan.

Tujuannya:

- mengurangi startup time
- mengurangi penggunaan CPU
- meningkatkan throughput
- mengurangi Browser Launch

---

## 13.2 Pool Architecture

```text
Browser Pool

├── Idle Browser

├── Reserved Browser

├── Busy Browser

├── Maintenance Browser

└── Offline Browser
```

---

## 13.3 Pool Categories

### Idle

Browser siap digunakan.

### Reserved

Sudah dipilih tetapi belum dipakai.

### Busy

Sedang menjalankan Job.

### Maintenance

Tidak menerima Job.

### Offline

Tidak aktif.

---

## 13.4 Pool Configuration

Contoh konfigurasi:

```yaml
browserPool:

  minimum: 5

  maximum: 30

  idleTimeout: 20m

  acquireTimeout: 60s

  heartbeat: 30s
```

---

## 13.5 Pool Strategy

Browser Orchestrator WAJIB menjaga jumlah Browser minimum.

Jika jumlah Browser < minimum

↓

otomatis membuat Browser baru.

---

Jika Browser > maximum

↓

Browser Idle paling lama akan ditutup.

---

# 14. Browser Allocation

## 14.1 Purpose

Allocation adalah proses memilih Browser terbaik untuk Job.

---

## 14.2 Allocation Criteria

Prioritas:

1. Platform
2. Browser Provider
3. Workspace
4. Region
5. Browser Status
6. Browser Health
7. Proxy
8. Browser Load

---

## 14.3 Allocation Flow

```text
Receive Job

↓

Read Manifest

↓

Find Compatible Browser

↓

Check Provider

↓

Check Status

↓

Check Health

↓

Reserve Browser

↓

Lock Browser

↓

Return Browser
```

---

## 14.4 Allocation Rules

Browser harus memenuhi:

✓ Provider tersedia

✓ Status ACTIVE

✓ Health HEALTHY

✓ Tidak sedang di-lock

✓ Tidak Reserved

✓ Tidak Maintenance

---

Jika tidak ada Browser tersedia

↓

buat Browser baru.

---

Jika gagal

↓

Job masuk Waiting Queue.

---

# 15. Allocation Algorithms

Browser Orchestrator mendukung beberapa strategi.

---

## Round Robin

Digunakan secara default.

Browser dipilih bergiliran.

Kelebihan:

- sederhana
- adil
- ringan

---

## Least Busy

Browser dengan Job paling sedikit dipilih.

Cocok untuk:

- High Throughput

---

## Least Recently Used (LRU)

Browser yang paling lama tidak digunakan dipilih.

Mengurangi Browser Idle terlalu lama.

---

## Weighted

Browser dengan Resource lebih tinggi mempunyai bobot lebih besar.

Contoh:

```
Browser A

Weight 5

Browser B

Weight 2
```

Browser A diprioritaskan.

---

## Random

Dipilih secara acak.

Biasanya digunakan untuk Testing.

---

# 16. Browser Reservation

Reservation mencegah dua Job memilih Browser yang sama.

Workflow:

```text
Job A

↓

Reserve Browser

↓

Status = RESERVED

↓

Lock Browser

↓

Start Job
```

Browser tidak boleh dipilih Job lain.

---

Reservation Timeout:

Default:

```
30 Seconds
```

Jika Job tidak dimulai

↓

Reservation dibatalkan.

---

# 17. Browser Locking

## Purpose

Locking memastikan Browser hanya digunakan oleh Job yang memiliki hak.

---

## Lock Types

### Soft Lock

Browser masih dapat dipindahkan.

---

### Hard Lock

Browser tidak boleh digunakan siapa pun.

---

## Lock Flow

```text
Acquire Browser

↓

Create Lock

↓

Run Job

↓

Release Lock
```

---

## Lock Metadata

| Field | Description |
|--------|-------------|
| lockId | UUID |
| browserId | Browser |
| jobId | Current Job |
| owner | Worker |
| createdAt | Timestamp |
| expiredAt | TTL |

---

## Lock Timeout

Default:

```
2 Minutes
```

Jika Worker mati

↓

Lock otomatis dilepas.

---

# 18. Concurrency Control

## Rules

FR-018-001

Satu Browser hanya boleh digunakan oleh satu Job secara default.

---

FR-018-002

Concurrency lebih dari satu hanya diperbolehkan jika Provider mendukung Multi Context.

---

FR-018-003

Browser Orchestrator harus menolak Acquire apabila Browser sedang Hard Lock.

---

FR-018-004

Lock harus menggunakan Distributed Lock (Redis).

---

FR-018-005

Seluruh Acquire dan Release wajib bersifat Atomic.

---

# 19. Redis Lock Strategy

Redis digunakan sebagai Distributed Lock.

Key Format:

```
browser:lock:{browserId}
```

TTL:

```
120 Seconds
```

Renewal:

Heartbeat Worker memperbarui TTL setiap 30 detik.

Jika TTL habis

↓

Browser otomatis dianggap Released.

---

# 20. Business Rules

BR-001

Engine tidak boleh membuat Browser sendiri.

---

BR-002

Engine tidak mengetahui Browser Provider.

---

BR-003

Browser hanya diperoleh melalui Browser Orchestrator.

---

BR-004

Browser wajib di-release setelah Job selesai.

---

BR-005

Browser yang Crash tidak boleh langsung digunakan kembali.

Harus melewati Recovery Manager.

---

BR-006

Browser yang gagal Health Check tiga kali berturut-turut otomatis masuk status MAINTENANCE.

---

BR-007

Setiap Acquire Browser harus menghasilkan Audit Log.

---

BR-008

Setiap Release Browser harus menghasilkan Audit Log.

---

BR-009

Browser Profile tidak boleh digunakan oleh dua Browser Instance secara bersamaan kecuali provider mendukung mekanisme tersebut dan telah dikonfigurasi secara eksplisit.

---

## End of Part 2

Part selanjutnya akan membahas:

- Browser Lifecycle
- Runtime State Machine
- Health Monitoring
- Heartbeat
- Metrics
- Cleanup Manager
- Recovery Manager
- Retry Strategy
- Failover Strategy
- Auto Healing
- Mermaid Sequence Diagram
- Mermaid State Diagram
- Mermaid Component Diagram

---

# 21. Browser Runtime Model

## 21.1 Purpose

Browser Runtime merupakan representasi tertinggi dari sebuah proses Browser yang berjalan pada suatu Provider.

Browser Runtime bertanggung jawab menyediakan lingkungan eksekusi yang stabil untuk Browser Instance, Browser Context, dan Browser Page.

Runtime dapat berupa:

- Chromium Process
- Remote Browser Session
- Browserless Instance
- HeadlessX Runtime

Browser Runtime bukan Browser Page.

Browser Runtime bukan Browser Context.

Browser Runtime adalah container utama.

---

## 21.2 Runtime Hierarchy

```text
Browser Runtime
│
├── Browser Instance
│      │
│      ├── Context
│      │      │
│      │      ├── Page
│      │      ├── Page
│      │      └── Page
│      │
│      └── Context
│             │
│             └── Page
│
└── Metrics
```

---

## 21.3 Runtime Responsibilities

Browser Runtime bertanggung jawab terhadap:

- Process Lifecycle
- Resource Allocation
- Browser Startup
- Browser Shutdown
- Memory Monitoring
- CPU Monitoring
- Heartbeat
- Recovery

Runtime tidak mengetahui scraping logic.

---

# 22. Browser Instance

Browser Instance merupakan representasi Browser yang aktif.

Setiap Instance memiliki:

- Runtime
- Provider
- Profile
- Proxy
- Health
- Status

Contoh:

```
Runtime #001

└── Browser Instance #A
```

---

## 22.1 Instance Rules

Satu Browser Instance:

- hanya memiliki satu Runtime
- hanya memiliki satu Provider
- dapat memiliki banyak Context
- memiliki Metrics sendiri

---

# 23. Browser Context

## Purpose

Browser Context adalah lingkungan isolasi di dalam Browser Instance.

Context memungkinkan:

- Cookie terpisah
- LocalStorage terpisah
- Session terpisah
- Permission terpisah

Tanpa membuat Browser baru.

---

## Context Architecture

```text
Browser Instance

├── Context A

├── Context B

└── Context C
```

---

## Context Responsibilities

Context bertanggung jawab terhadap:

- Cookie Isolation
- Storage Isolation
- Permission Isolation
- Session Isolation

---

## Context Rules

FR-023-001

Context tidak boleh digunakan oleh dua Job berbeda secara bersamaan.

---

FR-023-002

Context wajib dihapus setelah Job selesai apabila bersifat Ephemeral.

---

FR-023-003

Persistent Context hanya boleh dibuat oleh Browser Profile Manager.

---

# 24. Browser Page

Browser Page merupakan Tab Browser.

Contoh:

```
Twitter Timeline

Twitter Search

Twitter Profile
```

Setiap Context dapat memiliki banyak Page.

---

## Page Responsibilities

Page bertanggung jawab terhadap:

- Navigation
- Screenshot
- DOM
- JavaScript Execution

Page tidak bertanggung jawab terhadap Browser Lifecycle.

---

# 25. Runtime Lifecycle

```
CREATED

↓

STARTING

↓

READY

↓

ALLOCATED

↓

BUSY

↓

IDLE

↓

RESTARTING

↓

STOPPING

↓

STOPPED

↓

DESTROYED
```

---

## Lifecycle Description

### CREATED

Runtime baru dibuat.

---

### STARTING

Provider sedang menjalankan Browser.

---

### READY

Browser siap digunakan.

---

### ALLOCATED

Runtime telah dipilih.

Belum menjalankan Job.

---

### BUSY

Sedang menjalankan Job.

---

### IDLE

Tidak ada Job.

---

### RESTARTING

Recovery sedang berjalan.

---

### STOPPING

Browser akan ditutup.

---

### STOPPED

Browser berhenti.

---

### DESTROYED

Runtime dihapus permanen.

---

# 26. Runtime State Machine

```text
CREATED
    │
    ▼
STARTING
    │
    ▼
READY
    │
    ▼
ALLOCATED
    │
    ▼
BUSY
    │
    ▼
IDLE
    │
 ┌──┴─────────────┐
 ▼                ▼
READY        RESTARTING
                  │
                  ▼
               READY

```

Runtime tidak boleh berpindah state secara langsung tanpa transisi yang valid.

---

# 27. Runtime Health Monitoring

Health Manager melakukan pemeriksaan berkala.

Default:

```
30 Seconds
```

---

Parameter:

- Runtime Alive
- Browser Alive
- CPU
- Memory
- Disk
- Network
- Crash Count

---

Health Status:

```
HEALTHY

WARNING

DEGRADED

OFFLINE

FAILED
```

---

# 28. Heartbeat

Setiap Runtime mengirim Heartbeat.

Isi Heartbeat:

- Runtime ID
- Browser ID
- CPU
- RAM
- Active Context
- Active Page
- Timestamp

Jika Heartbeat gagal tiga kali berturut-turut:

↓

Runtime masuk status FAILED.

---

# 29. Runtime Metrics

Browser Orchestrator wajib mengumpulkan Metrics.

Minimal:

CPU Usage

Memory Usage

Disk Usage

Network Usage

Open Context

Open Page

Browser Restart Count

Browser Crash Count

Average Job Duration

Current Job

Queue Length

---

## Metrics Collection

Default Interval

```
15 Seconds
```

Metrics disimpan ke Monitoring Service.

---

# 30. Resource Threshold

Default Threshold:

CPU

```
80%
```

Memory

```
75%
```

Disk

```
85%
```

Open Page

```
100
```

Open Context

```
20
```

Jika melewati Threshold:

↓

Runtime masuk WARNING.

---

# 31. Runtime Cleanup

Cleanup Manager dijalankan ketika:

- Job selesai
- Runtime Restart
- Runtime Destroy
- Shutdown

---

Cleanup meliputi:

- Close Page
- Close Context
- Clear Temporary Files
- Release Lock
- Release Reservation

---

Cleanup tidak menghapus Browser Profile Persistent.

---

# 32. Cleanup Policy

Ephemeral Context

↓

Delete

Persistent Context

↓

Keep

Temporary Page

↓

Delete

Runtime

↓

Keep

---

## End of Part 3

Part berikutnya akan membahas:

- Recovery Manager
- Retry Strategy
- Failover
- Auto Healing
- Crash Detection
- Browser Migration
- Provider Switching
- Health Decision Engine
- Circuit Breaker
- Sequence Diagram
- Mermaid Component Diagram
- Deployment Diagram

---

# 33. Runtime Recovery Manager

## 33.1 Purpose

Runtime Recovery Manager bertanggung jawab mendeteksi, mengisolasi, memulihkan, dan mengganti Browser Runtime yang mengalami kegagalan.

Recovery Manager memastikan kegagalan pada satu Runtime tidak menyebabkan kegagalan pada Job lain.

Recovery Manager bekerja secara otomatis tanpa intervensi Operator.

---

## 33.2 Goals

Recovery Manager dirancang untuk:

- Meminimalkan downtime.
- Menghindari Browser Crash berulang.
- Mengurangi Job Failure.
- Menjaga Browser Pool tetap sehat.
- Menyediakan Auto Recovery.
- Mendukung Self Healing Infrastructure.

---

## 33.3 Responsibilities

Recovery Manager bertanggung jawab terhadap:

- Crash Detection
- Runtime Restart
- Browser Replacement
- Runtime Draining
- Browser Migration
- Automatic Recovery
- Recovery Metrics
- Recovery Audit

---

# 34. Runtime Failure Detection

Recovery Manager harus mampu mendeteksi kegagalan berikut.

## Browser Crash

Contoh:

- Chromium Crash
- Browser Process Exit
- Playwright Disconnect

---

## Memory Leak

Contoh:

```
Memory Usage

>

Configured Threshold
```

---

## CPU Saturation

CPU berada di atas threshold terlalu lama.

---

## Dead Browser

Browser masih hidup tetapi tidak merespons.

---

## Zombie Process

Browser Process masih ada.

Tetapi:

- tidak menerima command
- tidak mengirim heartbeat

---

## Provider Disconnect

Koneksi ke Browserless atau HeadlessX terputus.

---

# 35. Failure Severity

| Severity | Description |
|----------|-------------|
| INFO | Minor Event |
| WARNING | Resource High |
| ERROR | Runtime Failure |
| CRITICAL | Browser Lost |
| FATAL | Runtime Corruption |

---

# 36. Runtime Draining

## Purpose

Runtime Draining adalah proses menghentikan penerimaan Job baru tanpa mengganggu Job yang sedang berjalan.

---

## Draining Flow

```text
Runtime Healthy

↓

CPU 95%

↓

Status

↓

DRAINING

↓

Reject New Job

↓

Wait Existing Job

↓

Job Finish

↓

Shutdown Runtime
```

---

## Draining Rules

FR-036-001

Runtime dengan status DRAINING tidak boleh menerima Job baru.

---

FR-036-002

Job yang sedang berjalan tetap dilanjutkan.

---

FR-036-003

Browser Profile tidak boleh ditutup sebelum seluruh Context selesai.

---

FR-036-004

Runtime baru harus tersedia sebelum Runtime lama dihentikan.

---

# 37. Browser Migration

## Purpose

Browser Migration memungkinkan Browser Runtime diganti tanpa menghentikan Platform.

---

## Migration Trigger

Migration dapat dipicu apabila:

- Memory Leak
- CPU High
- Provider Maintenance
- Browser Upgrade
- Runtime Corruption
- Node Maintenance

---

## Migration Workflow

```text
Runtime A

↓

Health WARNING

↓

Create Runtime B

↓

Warmup Runtime B

↓

Redirect New Jobs

↓

Drain Runtime A

↓

Shutdown Runtime A

↓

Destroy Runtime A
```

---

## Migration Policy

Migration hanya memindahkan:

- New Jobs

Migration TIDAK memindahkan:

- Browser Context aktif
- Browser Page aktif
- Session aktif

Job yang sedang berjalan tetap diselesaikan pada Runtime lama.

---

# 38. Runtime Replacement

Recovery Manager dapat mengganti Runtime.

Workflow:

```text
Runtime Crash

↓

Recovery Manager

↓

Create Runtime

↓

Health Check

↓

Register Runtime

↓

Join Browser Pool
```

Runtime lama dipindahkan ke:

FAILED

---

# 39. Retry Strategy

Retry hanya dilakukan untuk kesalahan yang bersifat sementara (Transient Failure).

Contoh:

- Browser Launch Timeout
- Provider Timeout
- Temporary Network Failure

Retry TIDAK dilakukan untuk:

- Manifest Invalid
- Invalid Browser Profile
- Invalid Provider Configuration

---

## Retry Policy

Default:

```
Attempt

3

Strategy

Exponential Backoff
```

---

## Retry Delay

Attempt 1

```
1 Second
```

Attempt 2

```
5 Seconds
```

Attempt 3

```
15 Seconds
```

---

# 40. Circuit Breaker

## Purpose

Melindungi Platform dari Provider yang mengalami kegagalan berulang.

---

## State

```text
Closed

↓

Open

↓

Half Open

↓

Closed
```

---

## Rules

Jika Provider gagal lebih dari:

```
5 kali
```

dalam:

```
60 detik
```

↓

Circuit menjadi OPEN.

Provider tidak menerima request baru.

---

# 41. Auto Healing

## Purpose

Browser Orchestrator harus mampu memperbaiki dirinya sendiri.

---

## Healing Trigger

- Browser Crash
- Runtime Hang
- Memory Leak
- CPU Leak
- Dead Browser

---

## Healing Action

Recovery Manager dapat:

- Restart Browser
- Restart Runtime
- Replace Browser
- Replace Runtime
- Notify Monitoring

---

# 42. Runtime Health Decision Engine

Health Manager tidak hanya membaca Metrics.

Tetapi juga mengambil keputusan.

Contoh:

CPU

95%

Memory

90%

Crash

0

↓

Decision

DRAIN

---

Contoh lain:

CPU

30%

Memory

25%

Heartbeat Missing

↓

Decision

RESTART

---

# 43. Browser Provider Failover

Apabila Provider utama gagal.

Contoh:

```text
Playwright

↓

Provider Down

↓

Browserless

↓

Healthy

↓

Switch Provider
```

Failover hanya berlaku jika Browser Profile kompatibel.

---

# 44. Provider Priority

Contoh konfigurasi:

```yaml
providers:

- playwright

- browserless

- headlessx
```

Provider pertama menjadi prioritas.

---

# 45. Runtime Warmup

Runtime baru tidak langsung menerima Job.

Tahapan:

```text
Launch Browser

↓

Health Check

↓

Load Profile

↓

Provider Validation

↓

Metrics Ready

↓

READY
```

Baru setelah itu Runtime masuk Browser Pool.

---

# 46. Runtime Cooldown

Runtime yang selesai Restart tidak langsung menerima Job.

Cooldown default:

```
60 Seconds
```

Selama Cooldown:

- Health dipantau.
- Metrics dikumpulkan.
- Browser Distabilkan.

---

# 47. Recovery Metrics

Recovery Manager wajib mencatat:

- Recovery Count
- Restart Count
- Crash Count
- Migration Count
- Replacement Count
- Mean Recovery Time
- Mean Restart Time
- Recovery Success Rate

---

# 48. Recovery Audit

Setiap Recovery wajib dicatat.

Contoh:

```
Runtime Restarted

Runtime Replaced

Migration Started

Migration Finished

Browser Crash

Recovery Success

Recovery Failed
```

---

# 49. Business Rules

BR-049-001

Runtime yang berada pada status FAILED tidak boleh digunakan kembali.

---

BR-049-002

Runtime DRAINING tidak boleh menerima Job baru.

---

BR-049-003

Migration tidak boleh memutus Job aktif.

---

BR-049-004

Provider Failover harus transparan terhadap Engine.

---

BR-049-005

Engine tidak boleh mengetahui bahwa terjadi Migration.

---

BR-049-006

Recovery Manager merupakan satu-satunya komponen yang boleh melakukan Restart Runtime.

---

## End of Part 4

Part berikutnya akan membahas:

- Browser Scheduler
- Resource Manager
- Metrics Engine
- Event Bus
- OpenTelemetry
- Prometheus Metrics
- Distributed Tracing
- API Specification
- Event Contract
- Sequence Diagram (Mermaid)
- State Diagram (Mermaid)
- Deployment Diagram
- Database Schema
- Redis Schema
- AI Codex Implementation Notes

---

# 50. Browser Runtime Kernel

## 50.1 Purpose

Browser Runtime Kernel merupakan inti (Core Runtime) dari Browser Orchestrator.

Kernel bertanggung jawab mengoordinasikan seluruh modul internal tanpa mengetahui implementasi bisnis masing-masing.

Kernel tidak melakukan scraping.

Kernel tidak menjalankan AI.

Kernel hanya mengatur siklus hidup (Lifecycle) Browser Runtime dan mengoordinasikan modul-modul internal.

---

## 50.2 Architecture Overview

```text
                   Browser Runtime Kernel
┌──────────────────────────────────────────────────────┐
│                                                      │
│  Allocation Engine                                   │
│  Scheduler Engine                                    │
│  Provider Manager                                    │
│  Runtime Manager                                     │
│  Health Engine                                       │
│  Recovery Engine                                     │
│  Metrics Engine                                      │
│  Resource Manager                                    │
│  Policy Engine                                       │
│  Lock Manager                                        │
│  Event Dispatcher                                    │
│                                                      │
└──────────────────────────────────────────────────────┘
```

Seluruh modul bersifat independen.

Tidak ada modul yang boleh mengakses data internal modul lain secara langsung.

Komunikasi dilakukan melalui Event Dispatcher atau Service Contract.

---

# 51. Allocation Engine

## Purpose

Allocation Engine bertanggung jawab memilih Browser Runtime terbaik untuk menjalankan Job.

Allocation Engine tidak membuat Browser.

Allocation Engine hanya memilih Runtime.

---

## Responsibilities

- Runtime Selection
- Pool Lookup
- Provider Validation
- Lock Validation
- Reservation
- Allocation Decision

---

## Input

Allocation Request

```text
Workspace

Platform

Provider

Profile

Priority

Region
```

---

## Output

Allocation Result

```text
RuntimeID

Provider

BrowserID

ReservationID
```

---

## Allocation Pipeline

```text
Receive Request

↓

Validate Request

↓

Filter Runtime

↓

Apply Policy

↓

Score Runtime

↓

Select Runtime

↓

Reserve Runtime

↓

Return Result
```

---

# 52. Scheduler Engine

## Purpose

Scheduler menentukan urutan Browser Runtime yang digunakan.

Scheduler bukan Job Scheduler.

Scheduler hanya mengatur penggunaan Browser Runtime.

---

## Responsibilities

- Queue Runtime Request
- Prioritization
- Fair Scheduling
- Load Distribution
- Starvation Prevention

---

## Scheduling Policy

Supported Policy:

- Round Robin
- Least Busy
- Least Recently Used
- Weighted
- Priority Based

---

## Priority Level

| Priority | Description |
|-----------|-------------|
| P0 | Critical |
| P1 | High |
| P2 | Normal |
| P3 | Low |

Priority hanya memengaruhi urutan alokasi, bukan hak eksklusif atas Runtime.

---

# 53. Resource Manager

## Purpose

Resource Manager bertanggung jawab mengontrol konsumsi sumber daya Browser Runtime.

---

## Managed Resource

- CPU
- Memory
- Disk
- Network
- Browser Context
- Browser Page

---

## Responsibilities

- Resource Monitoring
- Resource Limiting
- Threshold Detection
- Capacity Planning

---

## Default Resource Limit

```yaml
runtime:

  cpu: 80%

  memory: 75%

  page: 100

  context: 20
```

---

## Threshold Action

| Threshold | Action |
|------------|--------|
| 70% | Monitor |
| 80% | Warning |
| 90% | Draining |
| 95% | Replace Runtime |

---

# 54. Policy Engine

## Purpose

Policy Engine bertanggung jawab menentukan keputusan operasional Browser Runtime.

Seluruh keputusan dilakukan berdasarkan Rule.

---

## Example Policy

```
IF

CPU > 90%

AND

Memory > 80%

THEN

Drain Runtime
```

---

Contoh lain

```
IF

Heartbeat Missing

3 Times

THEN

Restart Runtime
```

---

## Supported Policy

- Allocation Policy
- Retry Policy
- Recovery Policy
- Failover Policy
- Cleanup Policy
- Provider Policy
- Scheduling Policy

---

# 55. Runtime Manager

Runtime Manager bertanggung jawab terhadap Lifecycle Browser Runtime.

---

## Responsibilities

- Create Runtime
- Register Runtime
- Destroy Runtime
- Restart Runtime
- Suspend Runtime
- Resume Runtime

---

## Runtime Registry

Runtime Manager mempertahankan Runtime Registry.

```text
Runtime Registry

├── Runtime A

├── Runtime B

├── Runtime C

└── Runtime D
```

Runtime Registry merupakan sumber data utama seluruh Runtime aktif.

---

# 56. Lock Manager

Lock Manager menjamin tidak ada dua Worker menggunakan Runtime yang sama secara bersamaan.

---

## Responsibilities

- Acquire Lock
- Renew Lock
- Release Lock
- Expire Lock
- Lock Audit

---

## Lock Lifecycle

```text
Acquire

↓

Granted

↓

Renew

↓

Release

↓

Expired
```

---

# 57. Event Dispatcher

## Purpose

Event Dispatcher menjadi mekanisme komunikasi internal antar modul.

Tidak diperbolehkan memanggil modul lain secara langsung apabila komunikasi dapat dilakukan melalui Event.

---

## Event Flow

```text
Runtime Created

↓

Event Dispatcher

↓

Health Engine

↓

Metrics Engine

↓

Audit Service

↓

Monitoring
```

---

## Internal Event

Minimal Event yang harus tersedia:

- RuntimeCreated
- RuntimeDestroyed
- RuntimeRestarted
- RuntimeDraining
- RuntimeRecovered
- RuntimeFailed
- BrowserAllocated
- BrowserReleased
- BrowserLocked
- BrowserUnlocked
- ContextCreated
- ContextDestroyed
- PageCreated
- PageDestroyed

---

# 58. Metrics Engine

Metrics Engine bertanggung jawab mengumpulkan seluruh statistik Runtime.

---

## Responsibilities

- Runtime Metrics
- Browser Metrics
- Context Metrics
- Page Metrics
- Recovery Metrics
- Provider Metrics

---

## Collection Interval

Default:

```
15 Seconds
```

---

## Aggregation

Metrics harus tersedia dalam:

- 1 Minute
- 5 Minute
- 15 Minute
- 1 Hour
- 24 Hour

---

# 59. Audit Engine

Audit Engine mencatat seluruh aktivitas penting Browser Runtime.

---

## Audit Event

Minimal:

- Browser Created
- Browser Closed
- Runtime Restart
- Runtime Recovery
- Runtime Migration
- Runtime Failure
- Lock Acquired
- Lock Released
- Provider Changed
- Browser Allocated
- Browser Released

---

## Audit Record

```text
Timestamp

Workspace

Runtime

Browser

Provider

Worker

Job

Action

Result
```

---

# 60. Browser Runtime Event Bus

Event Bus digunakan untuk komunikasi asynchronous.

Browser Runtime tidak boleh bergantung pada komunikasi synchronous untuk seluruh operasi.

---

## Event Category

Lifecycle

```text
RuntimeCreated

RuntimeStarted

RuntimeReady

RuntimeStopped

RuntimeDestroyed
```

Allocation

```text
BrowserReserved

BrowserAllocated

BrowserReleased
```

Recovery

```text
RuntimeRecovered

RuntimeRestarted

RuntimeFailed

MigrationStarted

MigrationCompleted
```

Monitoring

```text
HeartbeatReceived

HeartbeatLost

ThresholdExceeded

ResourceRecovered
```

---

# 61. Kernel Design Principles

Kernel harus memenuhi prinsip berikut.

KP-001

Single Responsibility.

---

KP-002

Event Driven.

---

KP-003

Provider Agnostic.

---

KP-004

Stateless Module.

---

KP-005

Hot Swappable Component.

---

KP-006

Failure Isolation.

---

KP-007

Open for Extension.

---

KP-008

Closed for Modification.

---

# 62. Functional Requirements

FR-062-001

Kernel wajib menjadi satu-satunya entry point untuk seluruh operasi Browser Runtime.

---

FR-062-002

Seluruh modul wajib didaftarkan ke Kernel saat Startup.

---

FR-062-003

Kernel wajib mendukung penambahan modul baru tanpa mengubah modul lama.

---

FR-062-004

Kernel wajib mendukung Event Driven Communication.

---

FR-062-005

Kernel wajib mendukung Runtime Recovery tanpa menghentikan Platform.

---

# 63. Non-Functional Requirements

NFR-063-001

Runtime Allocation < 100 ms.

---

NFR-063-002

Lock Acquisition < 50 ms.

---

NFR-063-003

Recovery Detection < 30 detik.

---

NFR-063-004

Kernel Availability ≥ 99.95%.

---

NFR-063-005

Kernel harus mampu mengelola minimal 1.000 Browser Runtime secara bersamaan dengan konfigurasi cluster yang memadai.

---

## End of Part 5

Part berikutnya akan membahas:

- Browser Runtime API
- Internal Service Contract
- OpenTelemetry
- Prometheus Metrics
- Grafana Dashboard
- RabbitMQ Event Contract
- Redis Schema
- PostgreSQL Schema
- Mermaid Component Diagram
- Mermaid Sequence Diagram
- Mermaid Deployment Diagram
- AI Codex Implementation Guide

---

# 64. Browser Runtime API

## 64.1 Purpose

Browser Runtime API merupakan satu-satunya antarmuka (Public Contract) yang dapat digunakan oleh Engine untuk berinteraksi dengan Browser Runtime.

Engine tidak diperbolehkan mengakses Runtime Kernel secara langsung.

Engine tidak diperbolehkan mengakses Provider secara langsung.

Engine tidak diperbolehkan mengakses Browser Pool secara langsung.

Seluruh operasi Browser harus melalui Browser Runtime API.

---

## 64.2 Design Goals

Browser Runtime API dirancang agar:

- Stabil
- Versioned
- Provider Agnostic
- Stateless
- Idempotent
- Backward Compatible

---

## 64.3 API Architecture

```text
Engine

↓

Browser Runtime API

↓

Browser Runtime Kernel

↓

Internal Modules

↓

Browser Provider
```

---

## 64.4 API Principles

API-001

Engine hanya mengenal Browser Runtime API.

---

API-002

Seluruh implementasi internal disembunyikan.

---

API-003

API harus versioned.

Contoh:

```
v1

v2

v3
```

---

API-004

Breaking Change tidak diperbolehkan dalam Major Version yang sama.

---

# 65. Runtime Service Contract

Seluruh implementasi Browser Runtime wajib memenuhi kontrak berikut.

---

## Acquire Browser

Purpose

Meminta Browser Runtime.

Input

```text
Workspace

Platform

Profile

Priority

Region
```

Output

```text
Runtime ID

Browser ID

Lease ID
```

---

## Release Browser

Purpose

Mengembalikan Browser ke Browser Pool.

Input

```
Lease ID
```

Output

```
Success
```

---

## Extend Lease

Purpose

Memperpanjang masa penggunaan Browser.

---

Input

```
Lease ID

TTL
```

---

Output

```
Success
```

---

## Get Runtime

Purpose

Mengambil informasi Runtime.

---

Input

```
Runtime ID
```

---

Output

```
Runtime Metadata
```

---

## Restart Runtime

Purpose

Restart Runtime.

Hak akses:

Recovery Manager saja.

---

## Destroy Runtime

Purpose

Menghapus Runtime.

---

## Get Metrics

Purpose

Mengambil Metrics Runtime.

---

## Get Health

Purpose

Mengambil Health Runtime.

---

# 66. Lease Management

## Purpose

Lease merupakan bukti kepemilikan sementara terhadap Browser Runtime.

Lease menggantikan konsep Lock tradisional.

---

## Lease Lifecycle

```text
Acquire

↓

Lease Created

↓

Lease Active

↓

Lease Renew

↓

Lease Expired

↓

Release Runtime
```

---

## Lease Metadata

| Field | Description |
|--------|-------------|
| leaseId | UUID |
| runtimeId | Runtime |
| browserId | Browser |
| workspaceId | Workspace |
| workerId | Worker |
| jobId | Job |
| createdAt | Timestamp |
| expiredAt | Timestamp |

---

## Lease Rules

Lease wajib memiliki TTL.

Lease hanya dimiliki satu Worker.

Lease dapat diperpanjang.

Lease otomatis berakhir apabila Worker mati.

---

# 67. Runtime Registry

Runtime Registry merupakan sumber data utama seluruh Runtime aktif.

Runtime Registry hanya menyimpan Runtime yang aktif.

---

## Registry Metadata

Minimal:

- Runtime ID
- Browser ID
- Provider
- Workspace
- Status
- Health
- Lease
- CPU
- Memory
- Active Context
- Active Page
- Last Heartbeat

---

## Registry Responsibilities

- Runtime Lookup
- Runtime Discovery
- Runtime Availability
- Runtime Status

---

# 68. Internal Event Contract

Seluruh modul Browser Runtime berkomunikasi menggunakan Event.

---

## Runtime Event

```text
RuntimeCreated

RuntimeStarted

RuntimeReady

RuntimeStopping

RuntimeStopped

RuntimeDestroyed
```

---

## Allocation Event

```text
BrowserReserved

BrowserAllocated

BrowserReleased

LeaseCreated

LeaseExpired

LeaseReleased
```

---

## Recovery Event

```text
RuntimeRecovered

RuntimeRestarted

RuntimeReplaced

RuntimeMigrated

RuntimeFailed
```

---

## Monitoring Event

```text
HeartbeatReceived

HeartbeatLost

ThresholdExceeded

HealthChanged

MetricCollected
```

---

## Provider Event

```text
ProviderConnected

ProviderDisconnected

ProviderUnavailable

ProviderRecovered
```

---

# 69. Event Envelope

Seluruh Event wajib memiliki format yang konsisten.

```json
{
  "eventId": "uuid",
  "eventType": "RuntimeCreated",
  "eventVersion": "1.0",
  "timestamp": "ISO8601",
  "workspaceId": "...",
  "runtimeId": "...",
  "payload": {}
}
```

---

## Event Rules

Event wajib immutable.

Event tidak boleh diubah setelah dipublikasikan.

Event wajib memiliki Version.

Event wajib memiliki Timestamp.

Event wajib memiliki Correlation ID.

---

# 70. Correlation ID

Setiap Request harus memiliki Correlation ID.

Contoh:

```
Job

↓

Correlation ID

↓

Acquire Browser

↓

Metrics

↓

Recovery

↓

Audit
```

Correlation ID digunakan untuk Distributed Tracing.

---

# 71. RabbitMQ Topics

Contoh Exchange

```
browser.runtime
```

Routing Key

```
runtime.created

runtime.failed

runtime.recovered

runtime.restarted

browser.allocated

browser.released

lease.created

lease.expired
```

---

# 72. Redis Schema

## Runtime Registry

Key

```
runtime:{runtimeId}
```

---

Lease

```
lease:{leaseId}
```

---

Browser Lock

```
browser:lock:{browserId}
```

---

Heartbeat

```
heartbeat:{runtimeId}
```

---

Metrics Cache

```
metrics:{runtimeId}
```

---

Allocation Queue

```
queue:allocation
```

---

Recovery Queue

```
queue:recovery
```

---

# 73. PostgreSQL Schema

## browser_runtime

| Column | Type |
|---------|------|
| id | UUID |
| provider | varchar |
| profile_id | UUID |
| status | varchar |
| health | varchar |
| created_at | timestamp |

---

## browser_lease

| Column | Type |
|---------|------|
| id | UUID |
| runtime_id | UUID |
| worker_id | UUID |
| job_id | UUID |
| expired_at | timestamp |

---

## browser_metrics

| Column | Type |
|---------|------|
| runtime_id | UUID |
| cpu | decimal |
| memory | decimal |
| page_count | integer |
| context_count | integer |
| collected_at | timestamp |

---

## browser_audit

| Column | Type |
|---------|------|
| id | UUID |
| runtime_id | UUID |
| action | varchar |
| result | varchar |
| timestamp | timestamp |

---

# 74. OpenTelemetry

Browser Runtime wajib mendukung Distributed Tracing.

Minimal Trace:

```
Acquire Browser

↓

Allocation

↓

Lease

↓

Job Execution

↓

Release

↓

Metrics
```

---

## Required Span

- Acquire Runtime
- Release Runtime
- Recovery
- Restart
- Migration
- Allocation
- Health Check

---

# 75. Prometheus Metrics

Minimal Metric

```
browser_runtime_total

browser_runtime_busy

browser_runtime_idle

browser_runtime_failed

browser_runtime_restart_total

browser_runtime_recovery_total

browser_runtime_cpu

browser_runtime_memory

browser_context_total

browser_page_total
```

---

## End of Part 6

Part berikutnya:

- Grafana Dashboard
- Mermaid Deployment Diagram
- Mermaid Sequence Diagram
- Mermaid Component Diagram
- Mermaid State Diagram
- Kubernetes Deployment
- Docker Deployment
- Browser Farm
- High Availability
- Multi Node Cluster
- AI Codex Implementation Guide

---

# PART 6.5 — Browser Runtime Specification (Architecture Freeze)

---

# 76. Browser Runtime Specification

## 76.1 Purpose

Browser Runtime Specification merupakan kontrak deklaratif (Declarative Contract) yang mendefinisikan kondisi yang diinginkan (Desired State) dari sebuah Browser Runtime.

Browser Runtime tidak dibuat menggunakan imperative command.

Sebaliknya, Browser Runtime dideklarasikan menggunakan Runtime Specification dan diproses oleh Browser Runtime Kernel.

Konsep ini mengadopsi pendekatan Declarative Infrastructure yang digunakan oleh Kubernetes.

---

## 76.2 Goals

Browser Runtime Specification bertujuan untuk:

- Menjadi Single Source of Truth untuk Runtime.
- Memisahkan Desired State dan Actual State.
- Mendukung Runtime Automation.
- Mempermudah Runtime Validation.
- Memungkinkan Runtime direproduksi secara konsisten.
- Menjadi dasar seluruh Runtime Lifecycle.

---

## 76.3 Design Principles

RS-001

Runtime harus bersifat Declarative.

---

RS-002

Runtime tidak dibuat menggunakan kode imperative.

---

RS-003

Kernel bertanggung jawab menyamakan Actual State dengan Desired State.

---

RS-004

Runtime Specification bersifat immutable setelah Runtime aktif.

Perubahan dilakukan melalui proses Update Runtime.

---

RS-005

Specification harus dapat divalidasi sebelum Runtime dibuat.

---

# 77. Browser Runtime Manifest

Seluruh Browser Runtime harus direpresentasikan menggunakan Manifest.

Contoh:

```yaml
apiVersion: runtime.sios/v1

kind: BrowserRuntime

metadata:

  name: twitter-runtime

  workspace: workspace-001

  labels:

    platform: twitter

    provider: playwright

    region: asia

spec:

  provider:

    name: playwright

    version: latest

  profile:

    persistent: true

    profileId: profile-001

  proxy:

    required: true

  resources:

    cpu: "2"

    memory: "2Gi"

  limits:

    contexts: 20

    pages: 100

status:

  phase: READY

  health: HEALTHY
```

---

# 78. Runtime Metadata

Metadata digunakan untuk identifikasi Runtime.

Minimal metadata:

| Field | Description |
|---------|-------------|
| runtimeId | UUID |
| name | Runtime Name |
| workspace | Workspace |
| createdBy | Creator |
| createdAt | Timestamp |
| version | Runtime Version |
| labels | Runtime Labels |
| annotations | Additional Metadata |

Metadata tidak digunakan untuk konfigurasi Runtime.

---

# 79. Runtime Specification Object

Specification mendefinisikan konfigurasi Runtime.

Specification minimal terdiri atas:

```text
spec

├── provider

├── profile

├── proxy

├── capability

├── resources

├── limits

├── recovery

├── observability

└── policy
```

Specification merupakan Desired State.

---

# 80. Runtime Status Object

Status menggambarkan kondisi Runtime saat ini.

Status dihasilkan oleh Runtime Kernel.

Status tidak boleh diubah secara langsung oleh Engine.

---

Status minimal:

```text
status

├── phase

├── health

├── runtimeId

├── browserId

├── provider

├── cpu

├── memory

├── activeContexts

├── activePages

├── restartCount

├── crashCount

├── lastHeartbeat

└── lastUpdated
```

Status merupakan Actual State.

---

# 81. Runtime Labels

Runtime Labels merupakan pasangan Key-Value yang digunakan untuk proses pencarian Runtime.

Labels tidak mempengaruhi perilaku Runtime.

---

Contoh:

```yaml
labels:

  platform: twitter

  provider: playwright

  proxy: residential

  region: asia

  browser: chromium

  antiDetect: true

  gpu: false
```

---

## Label Rules

Label harus:

- sederhana
- immutable selama Runtime aktif
- mudah dicari
- tidak mengandung informasi sensitif

---

# 82. Runtime Selectors

Allocation Engine memilih Runtime menggunakan Selector.

Contoh:

```text
platform=twitter

AND

proxy=residential

AND

provider=playwright
```

---

Contoh lain:

```text
region=asia

AND

antiDetect=true
```

Selector menggantikan penggunaan IF-ELSE terhadap Provider.

---

# 83. Browser Capability Model

Browser Runtime tidak memilih Provider.

Browser Runtime memilih Capability.

---

Capability minimal:

- Persistent Profile
- Multi Context
- CDP
- Screenshot
- Video Recording
- Tracing
- Download
- Upload
- HAR Capture
- Proxy Authentication
- WebSocket Support
- Extension Support

---

# 84. Capability Registry

Setiap Provider wajib mendaftarkan Capability yang dimiliki.

Contoh:

| Capability | Playwright | Browserless | HeadlessX |
|------------|------------|-------------|------------|
| Persistent Profile | ✓ | ✓ | ✓ |
| Multi Context | ✓ | ✓ | ✓ |
| CDP | ✓ | ✓ | ✓ |
| Tracing | ✓ | ✗ | ✓ |
| HAR | ✓ | ✗ | ✓ |
| Video Recording | ✓ | ✗ | ✗ |
| Anti Detect | ✗ | ✗ | ✓ |

Allocation Engine melakukan pencarian berdasarkan Capability.

Bukan berdasarkan nama Provider.

---

# 85. Runtime Policy Object

Seluruh kebijakan Runtime dikonfigurasi menggunakan Policy Object.

Contoh:

```yaml
policy:

  allocation:

    strategy: weighted

  health:

    heartbeat: 30s

    cpuWarning: 80

    memoryWarning: 75

  recovery:

    retry: 3

    restart: true

  cleanup:

    auto: true

  observability:

    metrics: true

    tracing: true
```

Policy dapat diubah tanpa mengubah Runtime Kernel.

---

# 86. Runtime Admission Controller

Seluruh Runtime harus melalui proses validasi sebelum dibuat.

Workflow:

```text
Runtime Manifest

↓

Admission Controller

↓

Validation

↓

Policy Validation

↓

Quota Validation

↓

Provider Validation

↓

Profile Validation

↓

Approved

↓

Runtime Created
```

Runtime yang gagal validasi tidak boleh dibuat.

---

# 87. Runtime Validation Rules

Admission Controller minimal melakukan validasi berikut.

- Manifest Schema
- API Version
- Runtime Name
- Workspace
- Provider
- Browser Profile
- Proxy Configuration
- Capability Requirement
- Resource Limit
- Policy Configuration

Jika salah satu validasi gagal maka Runtime ditolak.

---

# 88. Desired State Reconciliation

Runtime Kernel secara berkala membandingkan:

Desired State

dan

Actual State.

Workflow:

```text
Desired State

↓

Runtime Kernel

↓

Actual State

↓

Difference?

↓

YES

↓

Reconcile

↓

Runtime Updated
```

Reconciliation dilakukan secara otomatis.

---

# 89. Runtime Ownership

Setiap Runtime harus memiliki Owner.

Owner digunakan untuk:

- Audit
- Quota
- Authorization
- Monitoring
- Billing (future)

---

Owner dapat berupa:

- Workspace
- System
- Service Account

Engine tidak boleh menjadi Owner Runtime.

---

# 90. Architecture Freeze Rules

Mulai bagian ini Browser Runtime dianggap sebagai kontrak resmi Platform.

Seluruh komponen wajib mengikuti Browser Runtime Specification.

Komponen berikut tidak diperbolehkan mendefinisikan Runtime sendiri:

- Engine
- SDK
- Provider
- Worker
- Recovery Manager

Seluruh perubahan Runtime harus dilakukan melalui Runtime Specification.

Browser Runtime Specification menjadi Single Source of Truth untuk:

- Runtime API
- Runtime SDK
- Deployment
- Monitoring
- Recovery
- Metrics
- AI Codex Implementation

---

## End of PART 6.5

Browser Runtime Architecture dinyatakan **Architecture Freeze**.

Seluruh dokumen berikutnya wajib mengacu pada Browser Runtime Specification sebagai kontrak utama Platform.