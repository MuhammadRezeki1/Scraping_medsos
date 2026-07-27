# Engine Module

## Purpose

Engine Module merupakan pusat orkestrasi seluruh proses scraping yang berjalan di dalam Runtime.

Engine bertanggung jawab untuk mengeksekusi Task, mengelola Worker, memproses Queue, melakukan Retry, Recovery, serta memastikan seluruh proses Collection berjalan sesuai konfigurasi Investigation.

Engine menjadi lapisan eksekusi utama yang menghubungkan Investigation, Runtime, Browser, Scheduler, dan Collector.

---

# Document Structure

Part 1

Foundation

Part 2

Engine Pool

Engine Registration

Engine Configuration

Part 3

Engine Workspace

Task Execution

Worker Assignment

Queue Processing

Part 4

Engine Monitoring

Performance

Metrics

Logs

Part 5

Engine Operations

Module Summary

---
# 1. Purpose

Engine merupakan komponen eksekusi yang menjalankan proses Collection berdasarkan Investigation.

Setiap Engine berjalan di dalam Runtime dan menggunakan Browser dari Browser Pool.

Engine dapat menangani satu atau lebih Task sesuai kapasitas dan konfigurasi Concurrency.

---

# 2. Route

```text
/engine
```

Detail.

```text
/engine/[id]
```

---

# 3. User Story

Sebagai Operator,

Saya ingin melihat seluruh Engine yang sedang berjalan.

Sehingga saya dapat mengetahui kapasitas sistem.

---

Sebagai Administrator,

Saya ingin mengonfigurasi Engine.

Sehingga performa scraping dapat dioptimalkan.

---

Sebagai Operator,

Saya ingin melihat Task yang sedang diproses oleh Engine.

Sehingga saya dapat melakukan troubleshooting apabila terjadi kegagalan.

---

Sebagai Administrator,

Saya ingin melakukan Restart Engine.

Sehingga Engine dapat kembali berjalan setelah mengalami kegagalan.

---

# 4. Engine Lifecycle

```text
Provisioning

↓

Initializing

↓

Ready

↓

Idle

↓

Running

↓

Busy

↓

Retrying

↓

Paused

↓

Stopping

↓

Stopped

↓

Archived
```

Jika terjadi kesalahan.

```text
↓

Failed
```

---

# 5. Engine Types

- Collector Engine
- Search Engine
- Profile Engine
- Media Engine
- Streaming Engine
- Custom Engine

---

# 6. Engine Status

- Provisioning
- Initializing
- Ready
- Idle
- Running
- Busy
- Retrying
- Paused
- Failed
- Stopped
- Archived

Seluruh status menggunakan Badge.

---

# 7. Engine Capability

Setiap Engine memiliki konfigurasi.

- Maximum Worker
- Maximum Browser
- Concurrent Task
- Retry Limit
- Timeout
- Queue Capacity
- Auto Recovery

---

# 8. Permission

Viewer

Read Only.

Operator

View.

Pause.

Resume.

Restart.

Administrator

Full Access.

---

# 9. Navigation

Sidebar.

```text
Engine
```

Submenu.

- Overview
- Workspace
- Monitoring
- Logs
- Configuration
- Activity

---

# 10. Acceptance Criteria

- Engine memiliki Lifecycle.
- Engine dapat dikonfigurasi.
- Engine dapat menjalankan Task.
- Engine terhubung dengan Runtime dan Browser.
- Mendukung Responsive Layout.
- Mendukung Dark Mode.

---
---

# Part 2 — Engine Pool, Registration & Configuration

# 11. Engine Pool

## 11.1 Purpose

Engine Pool merupakan kumpulan Engine yang tersedia untuk menjalankan Task Collection.

Engine Pool memungkinkan sistem mendistribusikan beban kerja secara merata, meningkatkan throughput, dan menyediakan mekanisme failover apabila terjadi kegagalan.

Engine dapat digunakan oleh satu atau lebih Investigation sesuai kapasitas yang dimiliki.

---

## 11.2 Layout

```text
+-----------------------------------------------------------------------+
| Engine Pool Header                                                    |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Search | Status | Runtime | Type | Refresh | Register Engine          |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Engine Statistics                                                     |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Engine Pool Table                                                     |
+-----------------------------------------------------------------------+
```

---

## 11.3 Engine Statistics

Menampilkan.

- Total Engine
- Ready
- Running
- Busy
- Idle
- Failed
- Disabled

Card dapat digunakan sebagai Quick Filter.

---

## 11.4 Search

Search berdasarkan.

- Engine Name
- Engine ID
- Runtime
- Version
- Tag

Debounce.

```text
500 ms
```

---

## 11.5 Filter

Status

Engine Type

Runtime

Version

Region

Tag

Filter dapat dikombinasikan.

---

## 11.6 Engine Table

Menggunakan TanStack Table.

Virtualized.

Server Side Pagination.

### Columns

| Column | Description |
|---------|-------------|
|Engine|Engine Name|
|Runtime|Runtime|
|Type|Collector / Search / Media|
|Version|Version|
|Status|Badge|
|Worker|Used / Max|
|Queue|Current Queue|
|Current Task|Task|
|Action|Menu|

---

## 11.7 Row Actions

- View
- Edit
- Restart
- Pause
- Resume
- Disable
- Delete

Danger Action memerlukan Confirmation Dialog.

---

# 12. Engine Registration

## Purpose

Mendaftarkan Engine baru ke Engine Pool.

---

## Wizard

Step 1

Basic Information

Step 2

Runtime Assignment

Step 3

Execution Configuration

Step 4

Recovery Configuration

Step 5

Review

---

## Basic Information

Field.

- Engine Name
- Description
- Engine Type
- Version
- Tags

---

## Runtime Assignment

Field.

- Runtime
- Priority
- Maximum Worker
- Maximum Browser

---

## Execution Configuration

Field.

- Concurrent Task
- Queue Capacity
- Timeout
- Retry Limit
- Batch Size

---

## Recovery Configuration

Field.

- Auto Restart
- Auto Recovery
- Retry Delay
- Heartbeat Interval

---

# 13. Engine Configuration

Engine dapat mengubah.

- Worker Limit
- Queue Capacity
- Retry Policy
- Timeout
- Batch Size
- Tags

Engine ID tidak dapat diubah.

---

# 14. API Mapping

```http
GET /engine

GET /engine/{id}

POST /engine

PUT /engine/{id}

DELETE /engine/{id}

POST /engine/{id}/restart

POST /engine/{id}/pause

POST /engine/{id}/resume
```

---

# 15. Query Keys

```text
engine-list

engine-detail

engine-statistics

engine-pool
```

---

# 16. State Management

Server State.

- Engine List
- Statistics

Local State.

- Search
- Filter
- Selected Engine
- Dialog

---

# 17. Shared UI State

Loading.

- Skeleton Card
- Skeleton Table

Empty.

```text
No Engine Available
```

Error.

Alert.

Retry Button.

Responsive.

Desktop menggunakan Table.

Mobile menggunakan Card.

---

# 18. Business Rules

EN-001

Engine Name harus unik.

---

EN-002

Engine Running tidak dapat dihapus.

---

EN-003

Engine Disabled tidak menerima Task baru.

---

EN-004

Engine hanya dapat berada pada satu Runtime.

---

# 19. Acceptance Criteria

- Engine dapat diregistrasi.
- Engine dapat dikonfigurasi.
- Engine dapat dicari.
- Engine dapat difilter.
- Responsive.
- Dark Mode.

---

# Part 3 — Engine Workspace, Task Execution & Queue Processing

# 20. Engine Workspace

## Purpose

Engine Workspace merupakan pusat observabilitas satu Engine.

Workspace digunakan untuk memonitor Worker, Queue, Task, Browser Assignment, dan aktivitas Engine secara real-time.

---

## Route

```text
/engine/[id]
```

---

## Layout

```text
+-----------------------------------------------------------------------+
| Engine Header                                                         |
+-----------------------------------------------------------------------+

+----------------------+----------------------+--------------------------+
| Worker               | Queue                | Runtime                  |
+----------------------+----------------------+--------------------------+

+-----------------------------------------------------------------------+
| Active Tasks                                                         |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Assigned Browsers                                                    |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Queue Processing                                                     |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Activity Timeline                                                    |
+-----------------------------------------------------------------------+
```

---

# 21. Engine Header

Menampilkan.

- Engine Name
- Engine Type
- Runtime
- Version
- Status
- Health

Action.

- Restart
- Pause
- Resume
- Refresh

---

# 22. Worker Assignment

Menampilkan.

- Total Worker
- Active Worker
- Idle Worker
- Failed Worker

Status.

- Ready
- Busy
- Waiting
- Failed

---

# 23. Task Execution

Task yang sedang diproses.

| Column | Description |
|---------|-------------|
|Task ID|Unique Identifier|
|Investigation|Investigation Name|
|Source|Platform|
|Status|Badge|
|Started At|Datetime|
|Duration|Running Time|
|Worker|Assigned Worker|

---

Task Status.

- Waiting
- Running
- Success
- Failed
- Retrying
- Cancelled

---

# 24. Browser Assignment

Menampilkan Browser yang digunakan Engine.

| Column | Description |
|---------|-------------|
|Browser|Browser Name|
|Lease|Lease Duration|
|Status|Badge|
|Runtime|Runtime|

---

# 25. Queue Processing

Menampilkan.

- Waiting
- Running
- Completed
- Failed
- Retry Queue

Queue diperbarui secara Real-Time.

---

# 26. Activity Timeline

Contoh Event.

```text
Engine Started

↓

Worker Spawned

↓

Browser Assigned

↓

Task Started

↓

Retry Triggered

↓

Task Completed

↓

Browser Released
```

---

# 27. Auto Refresh

Running.

```text
5 detik
```

Idle.

```text
15 detik
```

Stopped.

Auto Refresh dihentikan.

---

# 28. API Mapping

```http
GET /engine/{id}

GET /engine/{id}/workers

GET /engine/{id}/tasks

GET /engine/{id}/queue

GET /engine/{id}/browsers

GET /engine/{id}/activity
```

---

# 29. Query Keys

```text
engine-workers

engine-tasks

engine-queue

engine-browsers

engine-activity
```

---

# 30. State Management

Server State.

- Worker
- Queue
- Tasks
- Browser
- Activity

Local State.

- Auto Refresh
- Active Tab
- Selected Task

---

# 31. Shared UI State

Loading.

Skeleton Dashboard.

Skeleton Table.

Empty.

```text
Engine has no active task.
```

Error.

Alert.

Retry.

Responsive.

Desktop menggunakan Dashboard Grid.

Mobile menggunakan Stack Layout.

---

# 32. Business Rules

EN-005

Task diproses berdasarkan Queue Priority.

---

EN-006

Worker hanya memproses satu Task pada satu waktu.

---

EN-007

Browser dilepas setelah Task selesai.

---

EN-008

Retry mengikuti Retry Policy Engine.

---

# 33. Acceptance Criteria

- Workspace berjalan.
- Worker ditampilkan.
- Queue sinkron.
- Task diperbarui otomatis.
- Browser Assignment akurat.
- Timeline berjalan.
- Responsive.
- Dark Mode.

---
---

# Part 4 — Engine Monitoring, Performance, Metrics & Logs

# 34. Engine Monitoring

## 34.1 Purpose

Engine Monitoring digunakan untuk memantau performa Engine secara real-time.

Monitoring memberikan visibilitas terhadap Worker, Queue, Throughput, Resource Usage, Retry, Error, serta Task Execution sehingga Operator dapat mendeteksi bottleneck lebih cepat.

---

## 34.2 Layout

```text
+-----------------------------------------------------------------------+
| Engine Monitoring Header                                              |
+-----------------------------------------------------------------------+

+----------------------+----------------------+--------------------------+
| Health               | Worker              | Queue                    |
+----------------------+----------------------+--------------------------+

+-----------------------------------------------------------------------+
| Performance KPI                                                     |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Throughput & Latency Chart                                          |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Worker Utilization                                                  |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Engine Logs                                                         |
+-----------------------------------------------------------------------+
```

---

# 35. Engine Health

Health Status.

- Healthy
- Warning
- Critical
- Offline

Health dihitung berdasarkan.

- Heartbeat
- Worker Status
- Queue Backlog
- CPU Usage
- Memory Usage
- Error Rate
- Retry Rate

---

## Diagnostic

Menampilkan.

- Uptime
- Restart Count
- Last Restart
- Last Failure
- Failure Reason
- Current Version

---

# 36. Performance Metrics

## KPI

Menampilkan.

- Active Worker
- Idle Worker
- Busy Worker
- Queue Depth
- Throughput
- Average Latency
- Retry Rate
- Error Rate
- Success Rate
- Completed Task

---

## Performance Chart

Grafik.

- Throughput
- Queue
- Worker Utilization
- Latency
- Error Rate

Interval.

- 1 Minute
- 5 Minute
- 15 Minute
- 1 Hour
- 24 Hour

---

# 37. Worker Utilization

Menampilkan.

| Column | Description |
|---------|-------------|
|Worker|Worker Name|
|Status|Ready / Busy / Failed|
|Current Task|Task Name|
|CPU|Usage|
|Memory|Usage|
|Duration|Running Time|

---

# 38. Engine Logs

## Purpose

Menampilkan seluruh aktivitas Engine secara Streaming.

---

## Columns

| Column | Description |
|---------|-------------|
|Timestamp|Datetime|
|Level|INFO / WARN / ERROR / DEBUG|
|Worker|Worker Name|
|Message|Log|

---

## Filter

- INFO
- WARN
- ERROR
- DEBUG

Search.

Worker.

Task.

Time Range.

---

## Actions

- Pause Stream
- Resume
- Download
- Copy
- Clear Filter

---

## Log Retention

Frontend.

```text
1000 Entries
```

Virtualization wajib digunakan.

---

# 39. API Mapping

```http
GET /engine/{id}/metrics

GET /engine/{id}/performance

GET /engine/{id}/health

GET /engine/{id}/logs

GET /engine/{id}/diagnostic
```

---

# 40. Query Keys

```text
engine-metrics

engine-performance

engine-health

engine-logs

engine-diagnostic
```

---

# 41. State Management

Server State.

- Metrics
- Performance
- Health
- Logs

Local State.

- Auto Refresh
- Log Filter
- Time Range

---

# 42. Shared UI State

Loading.

- Skeleton KPI
- Skeleton Chart
- Skeleton Table

Empty.

```text
No Engine Activity
```

Error.

Alert.

Retry.

Responsive.

Desktop menggunakan Dashboard Grid.

Mobile menggunakan Stack Layout.

---

# 43. Business Rules

EN-009

Health dihitung oleh Backend.

---

EN-010

Worker Failed tidak menerima Task.

---

EN-011

Retry Rate dihitung berdasarkan Retry Policy.

---

EN-012

Frontend hanya menampilkan hasil Monitoring.

---

# 44. Acceptance Criteria

- Monitoring berjalan Real-Time.
- KPI diperbarui otomatis.
- Performance Chart sinkron.
- Worker Utilization akurat.
- Log berjalan.
- Responsive.
- Dark Mode.

---

# Part 5 — Engine Operations & Module Summary

# 45. Engine Operations

## Purpose

Engine Operations menyediakan aksi operasional terhadap Engine untuk mendukung maintenance, recovery, scaling, dan troubleshooting.

---

## Available Actions

| Action | Description |
|---------|-------------|
| View | Melihat Detail Engine |
| Edit | Mengubah Konfigurasi |
| Restart | Restart Engine |
| Pause | Pause Engine |
| Resume | Resume Engine |
| Retry Failed Task | Menjalankan ulang Task gagal |
| Drain Queue | Mengosongkan Queue |
| Clear Queue | Menghapus seluruh Queue |
| Disable | Menonaktifkan Engine |
| Enable | Mengaktifkan kembali Engine |
| Delete | Menghapus Engine |

---

## Bulk Actions

Engine List mendukung.

- Restart
- Pause
- Resume
- Enable
- Disable

Bulk Action hanya tersedia bagi Administrator.

---

## Confirmation Dialog

Action berikut wajib meminta konfirmasi.

- Restart
- Disable
- Delete
- Drain Queue
- Clear Queue

---

# 46. Recovery Strategy

Jika Engine mengalami.

- Worker Crash
- Queue Overflow
- Memory Leak
- Timeout
- High Retry Rate

Sistem dapat.

- Restart Worker
- Restart Engine
- Reassign Browser
- Retry Queue
- Auto Recovery

Recovery Strategy dikendalikan Backend.

---

# 47. Engine Integration

Engine berinteraksi dengan.

```text
Investigation

↓

Scheduler

↓

Runtime

↓

Browser Pool

↓

Engine

↓

Collector

↓

Storage

↓

Monitoring

↓

Reporting
```

---

# 48. Permission Matrix

| Feature | Viewer | Operator | Administrator |
|----------|:------:|:--------:|:-------------:|
| View Engine | ✅ | ✅ | ✅ |
| Register Engine | ❌ | ❌ | ✅ |
| Edit Engine | ❌ | ✅ | ✅ |
| Restart Engine | ❌ | ✅ | ✅ |
| Pause Engine | ❌ | ✅ | ✅ |
| Resume Engine | ❌ | ✅ | ✅ |
| Retry Failed Task | ❌ | ✅ | ✅ |
| Clear Queue | ❌ | ❌ | ✅ |
| Delete Engine | ❌ | ❌ | ✅ |
| View Metrics | ✅ | ✅ | ✅ |
| View Logs | ✅ | ✅ | ✅ |
| Download Logs | ❌ | ❌ | ✅ |

---

# 49. Operational Rules

EN-013

Satu Worker hanya memproses satu Task.

---

EN-014

Queue diproses berdasarkan Priority.

---

EN-015

Browser dilepas setelah Task selesai.

---

EN-016

Retry mengikuti Retry Policy.

---

EN-017

Engine Disabled tidak menerima Task baru.

---

EN-018

Seluruh Action dicatat pada Audit Log.

---

# 50. Performance Requirements

Engine Module harus mampu menangani.

- 2.000+ Engine
- 50.000 Concurrent Task
- 100.000 Queue Item

Target.

- Initial Load < 2 detik
- Search < 300 ms
- Filter < 500 ms
- Dashboard Refresh < 2 detik

Virtualization wajib digunakan pada seluruh Data Table.

---

# 51. Accessibility

Minimal memenuhi WCAG AA.

Seluruh halaman mendukung.

- Keyboard Navigation
- Screen Reader
- Focus Indicator
- High Contrast
- Reduced Motion

---

# 52. Module Acceptance Criteria

Engine Module dianggap selesai apabila.

- Engine dapat diregistrasi.
- Engine Pool berjalan.
- Workspace berjalan.
- Worker ditampilkan.
- Queue dipantau.
- Task diperbarui secara Real-Time.
- Monitoring berjalan.
- Metrics tersedia.
- Log berjalan.
- Recovery berjalan.
- Responsive.
- Dark Mode.
- Accessibility WCAG AA.

---

# Engine Module Summary

## Scope

Engine Module mencakup.

- Engine Pool
- Engine Registration
- Engine Configuration
- Worker Management
- Task Execution
- Queue Processing
- Browser Assignment
- Performance Monitoring
- Metrics
- Logs
- Recovery
- Operational Actions

Engine Module menjadi pusat eksekusi seluruh proses scraping dalam SIOS.

---

# End of Engine Module