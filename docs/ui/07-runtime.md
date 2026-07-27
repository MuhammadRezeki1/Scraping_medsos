# 1. Purpose

Runtime merupakan resource yang menjalankan scraping task.

Runtime dapat berupa container, VM, maupun worker process.

Setiap Runtime dapat menjalankan satu atau beberapa Engine sesuai kapasitas yang dimiliki.

---

# 2. Route

```text
/runtime
```

Detail.

```text
/runtime/[id]
```

Create.

```text
/runtime/new
```

Edit.

```text
/runtime/[id]/edit
```

---

# 3. User Story

Sebagai Operator,

Saya ingin melihat seluruh Runtime,

Sehingga saya mengetahui kapasitas sistem.

---

Sebagai Administrator,

Saya ingin membuat Runtime baru,

Sehingga kapasitas scraping dapat ditingkatkan.

---

Sebagai Operator,

Saya ingin memonitor Runtime secara realtime,

Sehingga dapat mendeteksi kegagalan lebih cepat.

---

Sebagai Administrator,

Saya ingin menghentikan Runtime,

Sehingga maintenance dapat dilakukan.

---

# 4. Runtime Lifecycle

```text
Provisioning

↓

Initializing

↓

Idle

↓

Ready

↓

Busy

↓

Paused

↓

Stopping

↓

Stopped

↓

Archived
```

Jika gagal.

```text
↓

Failed
```

---

# 5. Runtime Status

- Provisioning
- Initializing
- Ready
- Busy
- Idle
- Paused
- Failed
- Stopping
- Stopped
- Archived

Semua menggunakan Badge.

---

# 6. Runtime Types

- Dedicated
- Shared
- Cloud
- Local
- Kubernetes
- Docker

---

# 7. Runtime Capacity

Setiap Runtime memiliki.

- Maximum Browser
- Maximum Engine
- CPU
- Memory
- Queue Limit
- Concurrent Task

---

# 8. Permission

Administrator

Full Access.

---

Operator

View.

Restart.

Pause.

Resume.

---

Viewer

Read Only.

---

# 9. Navigation

Sidebar.

```text
Runtime
```

Submenu.

Overview

Monitoring

Health

Logs

Metrics

Configuration

Activity

---

# 10. Acceptance Criteria

- Runtime dapat dibuat.
- Runtime dapat dimonitor.
- Runtime memiliki Lifecycle.
- Runtime memiliki Health Status.
- Runtime mendukung Responsive Layout.

---

# Part 2 — Runtime List & Runtime Configuration

# 11. Runtime List

## 11.1 Purpose

Runtime List digunakan untuk mengelola seluruh Runtime yang tersedia dalam sistem.

Halaman ini menjadi pusat monitoring kapasitas, status operasional, serta entry point untuk konfigurasi Runtime.

---

## 11.2 Layout

```text
+-----------------------------------------------------------------------+
| Runtime Header                                                        |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Search | Status | Type | Health | Refresh | Create Runtime            |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Statistics Cards                                                     |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Runtime Table                                                        |
+-----------------------------------------------------------------------+
```

---

## 11.3 Statistics

Menampilkan.

- Total Runtime
- Running
- Idle
- Busy
- Failed
- Offline
- Total Browser
- Total Engine

Card dapat diklik sebagai Quick Filter.

---

## 11.4 Search

Mendukung pencarian berdasarkan.

- Runtime Name
- Runtime ID
- Hostname
- Node
- Engine

Debounce.

```text
500 ms
```

---

## 11.5 Filter

Status.

- Ready
- Busy
- Idle
- Failed
- Offline

Type.

- Docker
- Kubernetes
- Dedicated
- Shared

Health.

- Healthy
- Warning
- Critical

Location.

Version.

Tag.

Semua filter dapat dikombinasikan.

---

## 11.6 Runtime Table

Menggunakan TanStack Table.

Server Side Pagination.

Virtualized.

### Columns

| Column | Description |
|---------|-------------|
|Runtime|Nama Runtime|
|Host|Hostname|
|Type|Runtime Type|
|Status|Badge|
|Health|Indicator|
|CPU|Percentage|
|Memory|Percentage|
|Browser|Used / Max|
|Engine|Used / Max|
|Queue|Current Queue|
|Last Heartbeat|Datetime|
|Action|Menu|

---

## 11.7 Row Action

- View
- Edit
- Restart
- Drain
- Pause
- Resume
- Delete

Danger Action memerlukan Confirmation Dialog.

---

# 12. Create Runtime

## Purpose

Mendaftarkan Runtime baru ke dalam Runtime Pool.

---

## Wizard

Step 1

Basic Information

Step 2

Infrastructure

Step 3

Resource Configuration

Step 4

Engine Configuration

Step 5

Review

---

## Basic Information

Field.

- Runtime Name
- Description
- Environment
- Region
- Tags

---

## Infrastructure

Field.

- Runtime Type
- Hostname
- IP Address
- Operating System
- Container Platform

---

## Resource Configuration

Field.

- CPU Limit
- Memory Limit
- Max Browser
- Max Engine
- Concurrent Task
- Queue Size

Validation.

Semua nilai numerik harus lebih besar dari nol.

---

## Engine Configuration

Field.

- Default Engine
- Auto Assignment
- Auto Recovery
- Auto Restart
- Heartbeat Interval

---

## Review

Menampilkan seluruh konfigurasi sebelum Runtime dibuat.

---

# 13. Edit Runtime

Runtime dapat mengubah.

- Resource
- Engine
- Browser Limit
- Queue
- Tags

Tidak dapat mengubah Runtime ID.

---

# 14. API Mapping

```http
GET /runtime

GET /runtime/{id}

POST /runtime

PUT /runtime/{id}

DELETE /runtime/{id}

POST /runtime/{id}/restart

POST /runtime/{id}/pause

POST /runtime/{id}/resume

POST /runtime/{id}/drain
```

---

# 15. Query Keys

```text
runtime-list

runtime-detail

runtime-summary

runtime-statistics
```

---

# 16. State Management

Server State.

- Runtime List
- Statistics

Local State.

- Filter
- Search
- Selected Runtime
- Dialog
- Drawer

---

# 17. Shared UI State

Loading.

- Skeleton Card
- Skeleton Table

Empty.

```text
No Runtime Available
```

Error.

Retry Button.

Responsive.

Desktop menggunakan Table.

Mobile menggunakan Card List.

---

# 18. Business Rules

RT-001

Runtime Name harus unik.

---

RT-002

Runtime tidak boleh dihapus ketika masih Running.

---

RT-003

Drain hanya dapat dilakukan pada Runtime Ready atau Busy.

---

RT-004

Restart memerlukan Confirmation Dialog.

---

# 19. Acceptance Criteria

- Runtime dapat dibuat.
- Runtime dapat diperbarui.
- Runtime dapat dicari.
- Runtime dapat difilter.
- Runtime Table mendukung Virtualization.
- Responsive.
- Dark Mode.

---

---

# Part 3 — Runtime Detail Workspace & Runtime Monitoring

# 20. Runtime Detail Workspace

## Purpose

Runtime Detail Workspace merupakan halaman observabilitas untuk satu Runtime.

Halaman ini menyajikan seluruh informasi operasional secara real-time.

---

## Route

```text
/runtime/[id]
```

---

## Layout

```text
+-----------------------------------------------------------------------+
| Runtime Header                                                        |
+-----------------------------------------------------------------------+

+----------------------+----------------------+--------------------------+
| Health               | Resource             | Capacity                 |
+----------------------+----------------------+--------------------------+

+-----------------------------------------------------------------------+
| Metrics Overview                                                     |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Active Engines                                                       |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Active Browsers                                                      |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Current Queue                                                        |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Recent Activity                                                      |
+-----------------------------------------------------------------------+
```

---

# 21. Runtime Header

Menampilkan.

- Runtime Name
- Runtime Type
- Version
- Status
- Health
- Environment
- Region

Action.

- Restart
- Drain
- Pause
- Resume
- Refresh

---

# 22. Health Summary

Status.

- Healthy
- Warning
- Critical
- Offline

Health dihitung dari.

- CPU
- Memory
- Browser
- Engine
- Heartbeat
- Queue

---

# 23. Resource Usage

Menampilkan.

- CPU Usage
- Memory Usage
- Disk Usage
- Network
- Thread

Menggunakan Gauge Chart.

---

# 24. Capacity

Menampilkan.

- Max Browser
- Browser Used
- Max Engine
- Engine Used
- Queue Capacity
- Active Task

---

# 25. Runtime Monitoring

Monitoring berjalan secara Real-Time.

Polling.

```text
5 detik
```

Metrik.

- CPU
- Memory
- Queue
- Active Browser
- Active Engine
- Throughput
- Error Rate

---

# 26. Active Engine

Kolom.

| Column | Description |
|---------|-------------|
|Engine|Engine Name|
|Status|Badge|
|Current Task|Task|
|Duration|Running Time|
|CPU|Usage|
|Memory|Usage|

---

# 27. Active Browser

Kolom.

| Column | Description |
|---------|-------------|
|Browser|Profile|
|Engine|Assigned Engine|
|Lease Time|Duration|
|Status|Badge|

---

# 28. Queue Monitoring

Menampilkan.

- Waiting
- Running
- Completed
- Failed

Queue ditampilkan menggunakan KPI Card dan Trend Chart.

---

# 29. Activity Timeline

Menampilkan Event.

- Runtime Started
- Browser Assigned
- Engine Started
- Queue Created
- Task Completed
- Runtime Restarted

Timeline menggunakan Relative Time.

---

# 30. Auto Refresh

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

# 31. API Mapping

```http
GET /runtime/{id}

GET /runtime/{id}/metrics

GET /runtime/{id}/health

GET /runtime/{id}/engines

GET /runtime/{id}/browsers

GET /runtime/{id}/queue

GET /runtime/{id}/activity
```

---

# 32. Query Keys

```text
runtime-health

runtime-metrics

runtime-engines

runtime-browsers

runtime-queue

runtime-activity
```

---

# 33. State Management

Server State.

- Metrics
- Health
- Queue
- Browser
- Engine
- Timeline

Local State.

- Auto Refresh
- Selected Engine
- Selected Browser

---

# 34. Shared UI State

Loading.

Skeleton Dashboard.

Skeleton Chart.

Skeleton Table.

---

Empty.

```text
Runtime has not processed any task.
```

---

Error.

Alert + Retry.

---

Responsive.

Desktop.

Dashboard Grid.

Mobile.

Stack Layout.

---

# 35. Business Rules

RT-005

Health diperbarui secara Real-Time.

---

RT-006

Runtime Offline tidak dapat menerima Task.

---

RT-007

Browser Lease tidak boleh melebihi Lease Timeout.

---

RT-008

Queue Capacity tidak boleh melebihi Maximum Queue Size.

---

# 36. Acceptance Criteria

- Dashboard diperbarui otomatis.
- Health akurat.
- Metrics akurat.
- Queue sinkron.
- Browser sinkron.
- Engine sinkron.
- Responsive.
- Dark Mode.

---

---

# Part 4 — Browser Management & Engine Assignment

# 37. Browser Management

## 37.1 Purpose

Browser Management digunakan untuk mengelola seluruh Browser Instance yang berada pada Runtime.

Browser dapat berupa Browser Profile, Headless Browser, ataupun Remote Browser yang digunakan oleh Engine untuk melakukan scraping.

Browser Pool dikelola secara terpusat untuk memaksimalkan utilisasi resource dan menghindari konflik penggunaan.

---

## 37.2 Layout

```text
+-----------------------------------------------------------------------+
| Browser Pool Header                                                   |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Search | Status | Engine | Runtime | Refresh | Create Browser         |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Browser Statistics                                                    |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Browser Pool Table                                                    |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Browser Detail Drawer                                                 |
+-----------------------------------------------------------------------+
```

---

## 37.3 Browser Statistics

Menampilkan.

- Total Browser
- Available
- Leased
- Busy
- Failed
- Expired Session

---

## 37.4 Browser Table

| Column | Description |
|---------|-------------|
|Browser ID|Unique Identifier|
|Profile|Browser Profile|
|Runtime|Assigned Runtime|
|Engine|Assigned Engine|
|Status|Badge|
|Lease Time|Duration|
|Session Age|Duration|
|Fingerprint|Browser Fingerprint|
|Action|Menu|

---

## 37.5 Browser Status

- Available
- Reserved
- Busy
- Leased
- Expired
- Failed
- Offline

---

## 37.6 Browser Actions

- View Detail
- Release Lease
- Restart Browser
- Refresh Session
- Delete Browser

Danger Action memerlukan Confirmation Dialog.

---

## 37.7 Browser Detail

Menampilkan.

- Browser Version
- User Agent
- Viewport
- Proxy
- Cookies
- Current URL
- Engine Assignment
- Runtime Assignment
- Session Started
- Session Duration

---

# 38. Engine Assignment

## Purpose

Engine Assignment digunakan untuk menentukan Engine mana yang menjalankan Browser tertentu.

Assignment dilakukan secara otomatis maupun manual.

---

## Assignment Mode

Automatic

Manual

Priority

Weighted

---

## Engine Table

| Column | Description |
|---------|-------------|
|Engine|Engine Name|
|Version|Version|
|Runtime|Runtime|
|Assigned Browser|Count|
|Current Task|Task|
|Status|Badge|

---

## Engine Status

- Ready
- Busy
- Waiting
- Failed
- Restarting
- Disabled

---

## Assignment Rules

Browser hanya boleh digunakan oleh satu Engine dalam satu waktu.

Engine hanya boleh menerima Browser jika kapasitas belum penuh.

Assignment harus dilepas setelah Task selesai.

---

## Queue Assignment

Menampilkan.

- Waiting Browser
- Available Browser
- Busy Browser
- Queue Depth

---

## API Mapping

```http
GET /runtime/{id}/browsers

GET /runtime/{id}/engines

POST /runtime/{id}/browser

POST /runtime/{id}/browser/{browserId}/release

POST /runtime/{id}/browser/{browserId}/restart

POST /runtime/{id}/engine/assign

POST /runtime/{id}/engine/unassign
```

---

## Query Keys

```text
runtime-browser-list

runtime-browser-detail

runtime-engine-list

runtime-engine-assignment
```

---

## State Management

Server State.

- Browser Pool
- Engine Pool
- Assignment

Local State.

- Selected Browser
- Selected Engine
- Assignment Dialog

---

## Shared UI State

Loading.

Skeleton Card.

Skeleton Table.

Empty.

```text
No Browser Available
```

Error.

Retry Button.

Responsive.

Desktop menggunakan Table.

Mobile menggunakan Card.

---

## Business Rules

RT-009

Browser hanya boleh memiliki satu Lease aktif.

---

RT-010

Lease otomatis dilepas ketika Task selesai.

---

RT-011

Browser Failed tidak dapat di-assign.

---

RT-012

Engine Disabled tidak menerima Assignment.

---

## Acceptance Criteria

- Browser Pool tampil.
- Assignment berhasil.
- Release berhasil.
- Restart berhasil.
- Responsive.
- Dark Mode.

---

# Part 5 — Runtime Metrics, Logs & Health

# 39. Runtime Metrics

## Purpose

Runtime Metrics memberikan observabilitas terhadap performa Runtime secara real-time.

---

## KPI

- CPU Usage
- Memory Usage
- Disk Usage
- Network Traffic
- Active Browser
- Active Engine
- Queue Length
- Task Throughput
- Error Rate
- Success Rate

---

## Metrics Dashboard

```text
+--------------------------------------------------------------+
| KPI Cards                                                    |
+--------------------------------------------------------------+

+--------------------------------------------------------------+
| CPU & Memory Chart                                           |
+--------------------------------------------------------------+

+--------------------------------------------------------------+
| Throughput Chart                                              |
+--------------------------------------------------------------+

+--------------------------------------------------------------+
| Queue Trend                                                   |
+--------------------------------------------------------------+
```

---

## Chart

Menggunakan Time Series.

Interval.

- 1 Minute
- 5 Minute
- 15 Minute
- 1 Hour
- 24 Hour

---

# 40. Runtime Logs

## Purpose

Menampilkan seluruh aktivitas Runtime secara Streaming.

---

## Log Table

| Column | Description |
|---------|-------------|
|Timestamp|Datetime|
|Level|INFO/WARN/ERROR|
|Component|Engine/Browser/Runtime|
|Message|Log Message|

---

## Log Filter

- INFO
- WARN
- ERROR
- DEBUG

Search.

Component.

Time Range.

Runtime.

---

## Log Action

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

Menggunakan Virtual List.

---

# 41. Runtime Health

## Purpose

Health merupakan ringkasan kondisi Runtime.

---

## Health Indicator

Healthy

Warning

Critical

Offline

---

## Health Check

CPU

Memory

Disk

Heartbeat

Queue

Browser

Engine

Network

---

## Diagnostic

Menampilkan.

- Last Heartbeat
- Uptime
- Restart Count
- Last Failure
- Failure Reason

---

## Health Rule

Healthy

Semua indikator normal.

Warning

Minimal satu indikator melewati Threshold.

Critical

Lebih dari dua indikator melewati Threshold.

Offline

Heartbeat tidak diterima.

---

## Auto Refresh

Running.

```text
5 detik
```

Idle.

```text
15 detik
```

Offline.

```text
30 detik
```

---

## API Mapping

```http
GET /runtime/{id}/metrics

GET /runtime/{id}/logs

GET /runtime/{id}/health

GET /runtime/{id}/diagnostic
```

---

## Query Keys

```text
runtime-metrics

runtime-log

runtime-health

runtime-diagnostic
```

---

## State Management

Server State.

- Metrics
- Logs
- Health
- Diagnostic

Local State.

- Log Filter
- Time Range
- Auto Refresh

---

## Shared UI State

Loading.

Skeleton KPI.

Skeleton Chart.

Skeleton Log.

Empty.

```text
No Metrics Available
```

Error.

Alert.

Retry.

Responsive.

Desktop menggunakan Grid.

Mobile menggunakan Stack Layout.

---

## Business Rules

RT-013

Metrics diperbarui secara Real-Time.

---

RT-014

Log hanya dapat diunduh oleh Administrator.

---

RT-015

Health Status dihitung oleh Backend.

---

RT-016

Frontend hanya menampilkan hasil evaluasi Health.

---

## Acceptance Criteria

- KPI diperbarui otomatis.
- Chart sinkron.
- Log berjalan Real-Time.
- Health akurat.
- Responsive.
- Dark Mode.

---
---

# Part 6 — Runtime Operations & Module Summary

# 42. Runtime Actions

## 42.1 Purpose

Runtime Actions merupakan kumpulan operasi yang dapat dilakukan terhadap Runtime untuk mendukung aktivitas operasional, maintenance, scaling, dan recovery.

Semua aksi harus mengikuti Role-Based Access Control (RBAC) dan dicatat pada Audit Log.

---

## 42.2 Available Actions

| Action | Description |
|----------|-------------|
| View | Melihat detail Runtime |
| Edit | Mengubah konfigurasi Runtime |
| Restart | Melakukan restart Runtime |
| Pause | Menghentikan sementara Runtime |
| Resume | Melanjutkan Runtime |
| Drain | Menyelesaikan task aktif tanpa menerima task baru |
| Maintenance Mode | Menonaktifkan Runtime sementara dari Pool |
| Delete | Menghapus Runtime |
| Refresh | Memuat ulang informasi Runtime |

---

## 42.3 Action Availability

| Runtime Status | Allowed Actions |
|----------------|-----------------|
| Ready | Edit, Pause, Drain, Restart |
| Busy | Drain, Restart |
| Paused | Resume, Restart |
| Failed | Restart, Delete |
| Offline | Delete |
| Maintenance | Resume, Restart |

---

## 42.4 Confirmation Dialog

Action berikut wajib meminta konfirmasi.

- Restart Runtime
- Delete Runtime
- Drain Runtime
- Enable Maintenance Mode
- Disable Maintenance Mode

---

## 42.5 Bulk Actions

Runtime List mendukung.

- Bulk Restart
- Bulk Pause
- Bulk Resume
- Bulk Drain
- Bulk Delete

Bulk Action hanya tersedia bagi Administrator.

---

# 43. Activity Timeline

Timeline digunakan untuk mencatat seluruh aktivitas Runtime.

Contoh.

```text
Runtime Created

↓

Runtime Started

↓

Browser Assigned

↓

Engine Started

↓

Queue Created

↓

Task Completed

↓

Runtime Drained

↓

Maintenance Enabled

↓

Runtime Restarted

↓

Runtime Deleted
```

Timeline mendukung.

- Infinite Scroll
- Relative Time
- Search
- Filter
- Export

---

# 44. Shared Components

Runtime menggunakan komponen reusable berikut.

## Cards

- RuntimeSummaryCard
- RuntimeHealthCard
- RuntimeCapacityCard
- RuntimeMetricCard

---

## Tables

- RuntimeTable
- BrowserTable
- EngineTable
- QueueTable
- ActivityTable

---

## Charts

- CpuChart
- MemoryChart
- QueueChart
- ThroughputChart
- ErrorRateChart

---

## Monitoring

- HealthIndicator
- StatusBadge
- ProgressIndicator
- MetricGauge
- Timeline

---

## Dialog

- RestartDialog
- DeleteDialog
- DrainDialog
- MaintenanceDialog

---

## Form

- RuntimeForm
- ResourceForm
- EngineAssignmentForm

---

# 45. Runtime Module Integration

Runtime berinteraksi dengan modul berikut.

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

# 46. Permission Matrix

| Feature | Viewer | Operator | Administrator |
|----------|:------:|:--------:|:-------------:|
| View Runtime | ✅ | ✅ | ✅ |
| Create Runtime | ❌ | ❌ | ✅ |
| Edit Runtime | ❌ | ✅ | ✅ |
| Restart Runtime | ❌ | ✅ | ✅ |
| Pause Runtime | ❌ | ✅ | ✅ |
| Drain Runtime | ❌ | ✅ | ✅ |
| Delete Runtime | ❌ | ❌ | ✅ |
| View Metrics | ✅ | ✅ | ✅ |
| View Logs | ✅ | ✅ | ✅ |
| Download Logs | ❌ | ❌ | ✅ |

---

# 47. Runtime Operational Rules

RT-017

Runtime harus mengirim Heartbeat secara berkala.

---

RT-018

Runtime yang tidak mengirim Heartbeat akan berstatus Offline.

---

RT-019

Browser Lease dilepas otomatis ketika Runtime berhenti.

---

RT-020

Drain Mode tidak menerima Task baru.

---

RT-021

Maintenance Mode mengeluarkan Runtime dari Scheduler Pool.

---

RT-022

Restart akan membersihkan Assignment sementara.

---

RT-023

Delete hanya diperbolehkan jika Runtime tidak memiliki Task aktif.

---

RT-024

Seluruh Action dicatat pada Audit Log.

---

# 48. Performance Requirements

Dashboard harus mampu menangani.

- 500+ Runtime
- 5.000+ Browser
- 10.000+ Engine Assignment

Target performa.

- Initial Load < 2 detik
- Filter < 500 ms
- Search < 300 ms
- Refresh < 2 detik

Virtualization wajib digunakan pada seluruh Data Table.

---

# 49. Accessibility

Minimal memenuhi WCAG AA.

Semua komponen harus mendukung.

- Keyboard Navigation
- Focus Indicator
- Screen Reader
- Color Contrast
- Reduced Motion

---

# 50. Module Acceptance Criteria

Runtime Module dianggap selesai apabila.

- Runtime dapat dibuat.
- Runtime dapat dikonfigurasi.
- Runtime dapat dimonitor.
- Browser Pool terintegrasi.
- Engine Assignment berjalan.
- Metrics diperbarui secara Real-Time.
- Health Dashboard akurat.
- Log dapat dipantau.
- Runtime Action berjalan.
- Responsive pada seluruh viewport.
- Mendukung Dark Mode.
- Seluruh halaman memenuhi Accessibility WCAG AA.

---

# Runtime Module Summary

## Scope

Runtime Module mencakup.

- Runtime Lifecycle
- Runtime Configuration
- Runtime Monitoring
- Browser Pool
- Engine Assignment
- Queue Monitoring
- Metrics
- Logs
- Health
- Operational Actions

Runtime menjadi pusat orkestrasi seluruh resource scraping dalam SIOS.

---

# End of Runtime Module