# Browser Module

## Purpose

Browser Module merupakan pusat pengelolaan seluruh Browser Resource yang digunakan oleh Runtime dan Engine.

Browser bertanggung jawab terhadap lifecycle browser, browser profile, proxy, fingerprint, cookies, session, lease management, serta browser health.

Browser dikelola sebagai shared resource sehingga dapat digunakan kembali oleh Investigation tanpa harus membuat browser baru setiap kali proses scraping dijalankan.

---

# Document Structure

Part 1

Foundation

Part 2

Browser Pool

Browser Registration

Browser Configuration

Part 3

Browser Workspace

Browser Session

Browser Lease

Part 4

Browser Monitoring

Browser Health

Browser Metrics

Browser Logs

Part 5

Browser Operations

Module Summary

---
# 1. Purpose

Browser merupakan resource yang digunakan Engine untuk melakukan interaksi dengan platform target.

Browser dapat berupa Local Browser, Remote Browser, maupun Headless Browser.

Browser selalu berada di dalam Runtime.

---

# 2. Route

```text
/browser
```

Detail.

```text
/browser/[id]
```

---

# 3. User Story

Sebagai Operator,

Saya ingin mengetahui Browser mana yang sedang digunakan.

---

Sebagai Administrator,

Saya ingin membuat Browser Pool.

---

Sebagai Operator,

Saya ingin melihat Session Browser.

---

Sebagai Administrator,

Saya ingin me-release Browser yang macet.

---

# 4. Browser Lifecycle

Provisioning

↓

Starting

↓

Available

↓

Reserved

↓

Leased

↓

Busy

↓

Released

↓

Stopped

↓

Archived

Jika gagal.

↓

Failed

---

# 5. Browser Type

- Chromium
- Chrome
- Edge
- Firefox
- WebKit
- Remote Browser

---

# 6. Browser Status

- Available
- Reserved
- Busy
- Leased
- Released
- Failed
- Offline

---

# 7. Browser Capability

Browser memiliki.

- Proxy
- Cookie Storage
- Fingerprint
- Session
- User Agent
- Viewport
- Extension
- Download Directory

---

# 8. Permission

Viewer.

Read Only.

Operator.

Restart.

Release.

Administrator.

Full Access.

---

# 9. Acceptance Criteria

- Browser memiliki Lifecycle.
- Browser memiliki Status.
- Browser dapat digunakan oleh Engine.
- Browser mendukung Session.
---

# Part 2 — Browser Pool, Registration & Configuration

# 10. Browser Pool

## 10.1 Purpose

Browser Pool merupakan kumpulan Browser yang tersedia dan siap digunakan oleh Runtime maupun Engine.

Browser dikelola sebagai reusable resource sehingga tidak perlu membuat Browser baru setiap kali Investigation dijalankan.

Browser Pool menjadi sumber utama Browser Assignment.

---

## 10.2 Layout

```text
+-----------------------------------------------------------------------+
| Browser Pool Header                                                   |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Search | Status | Runtime | Proxy | Refresh | Register Browser        |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Browser Statistics                                                    |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Browser Pool Table                                                    |
+-----------------------------------------------------------------------+
```

---

## 10.3 Browser Statistics

Menampilkan.

- Total Browser
- Available
- Busy
- Leased
- Failed
- Offline
- Expired Session

Card dapat digunakan sebagai Quick Filter.

---

## 10.4 Search

Search berdasarkan.

- Browser Name
- Browser ID
- Runtime
- Proxy
- User Agent
- Fingerprint

Debounce.

```text
500 ms
```

---

## 10.5 Filter

Status

Runtime

Browser Type

Proxy

Platform

Browser Version

Tag

Filter dapat dikombinasikan.

---

## 10.6 Browser Table

Menggunakan TanStack Table.

Server Side Pagination.

Virtualized.

### Columns

| Column | Description |
|---------|-------------|
|Browser|Browser Name|
|Runtime|Runtime|
|Status|Badge|
|Type|Chromium / Firefox / WebKit|
|Proxy|Proxy Name|
|Session|Current Session|
|Lease|Lease Status|
|Last Activity|Datetime|
|Action|Menu|

---

## 10.7 Row Actions

- View
- Edit
- Restart
- Release Lease
- Delete

Danger Action memerlukan Confirmation Dialog.

---

# 11. Browser Registration

## Purpose

Mendaftarkan Browser baru ke Browser Pool.

---

## Wizard

Step 1

Basic Information

Step 2

Browser Configuration

Step 3

Proxy Configuration

Step 4

Fingerprint Configuration

Step 5

Review

---

## Basic Information

Field.

- Browser Name
- Description
- Runtime
- Browser Type
- Tags

---

## Browser Configuration

Field.

- Browser Version
- Headless
- Default Viewport
- Download Directory
- Language
- Timezone

---

## Proxy Configuration

Field.

- Proxy Provider
- Proxy Host
- Port
- Username
- Password
- Rotation Strategy

---

## Fingerprint Configuration

Field.

- User Agent
- Platform
- Screen Resolution
- WebGL
- Canvas
- Timezone
- Locale

Fingerprint dapat menggunakan Profile bawaan.

---

# 12. Browser Configuration

Browser dapat mengubah.

- Viewport
- User Agent
- Proxy
- Cookies
- Storage
- Extensions
- Download Directory

Browser ID tidak dapat diubah.

---

# 13. API Mapping

```http
GET /browser

GET /browser/{id}

POST /browser

PUT /browser/{id}

DELETE /browser/{id}

POST /browser/{id}/restart

POST /browser/{id}/release
```

---

# 14. Query Keys

```text
browser-list

browser-detail

browser-statistics

browser-pool
```

---

# 15. State Management

Server State.

- Browser List
- Browser Statistics

Local State.

- Search
- Filter
- Selected Browser
- Dialog

---

# 16. Shared UI State

Loading

- Skeleton Card
- Skeleton Table

Empty

```text
No Browser Available
```

Error

Alert + Retry

Responsive

Desktop menggunakan Table.

Mobile menggunakan Card.

---

# 17. Business Rules

BR-001

Browser Name harus unik.

---

BR-002

Browser yang sedang Leased tidak dapat dihapus.

---

BR-003

Browser Failed tidak dapat digunakan.

---

BR-004

Browser hanya dapat berada pada satu Runtime.

---

# 18. Acceptance Criteria

- Browser dapat diregistrasi.
- Browser dapat dikonfigurasi.
- Browser dapat dicari.
- Browser dapat difilter.
- Responsive.
- Dark Mode.

---

# Part 3 — Browser Workspace, Session & Lease

# 19. Browser Workspace

## Purpose

Browser Workspace merupakan halaman observabilitas untuk satu Browser.

Workspace memberikan informasi mengenai Session, Fingerprint, Proxy, Lease, Health, dan Activity.

---

## Route

```text
/browser/[id]
```

---

## Layout

```text
+-----------------------------------------------------------------------+
| Browser Header                                                        |
+-----------------------------------------------------------------------+

+----------------------+----------------------+--------------------------+
| Session              | Fingerprint          | Proxy                    |
+----------------------+----------------------+--------------------------+

+-----------------------------------------------------------------------+
| Browser Information                                                  |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Current Lease                                                       |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Current Activity                                                    |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Recent Timeline                                                     |
+-----------------------------------------------------------------------+
```

---

# 20. Browser Header

Menampilkan.

- Browser Name
- Browser Type
- Version
- Runtime
- Status
- Health

Action.

- Restart
- Release Lease
- Refresh

---

# 21. Browser Session

Menampilkan.

- Session ID
- Session Status
- Started At
- Duration
- Current URL
- Cookies
- Local Storage
- Session Storage

Session diperbarui secara Real-Time.

---

# 22. Fingerprint

Menampilkan.

- User Agent
- Platform
- Language
- Viewport
- Screen Size
- Timezone
- WebGL
- Canvas

Fingerprint bersifat Read Only saat Browser aktif.

---

# 23. Proxy

Menampilkan.

- Provider
- Endpoint
- Country
- Rotation
- Current IP
- Last Rotation

---

# 24. Browser Lease

Lease menunjukkan Browser sedang digunakan oleh siapa.

Menampilkan.

- Investigation
- Runtime
- Engine
- Started At
- Remaining Time

Status.

- Available
- Reserved
- Leased
- Expired

---

# 25. Browser Activity

Menampilkan aktivitas Browser.

- Open Page
- Navigate
- Login
- Scroll
- Collect Data
- Screenshot
- Close Page

---

# 26. Timeline

Contoh Event.

Browser Created

↓

Session Started

↓

Lease Assigned

↓

Engine Connected

↓

Collection Started

↓

Collection Finished

↓

Lease Released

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
GET /browser/{id}

GET /browser/{id}/session

GET /browser/{id}/fingerprint

GET /browser/{id}/proxy

GET /browser/{id}/lease

GET /browser/{id}/activity
```

---

# 29. Query Keys

```text
browser-session

browser-fingerprint

browser-proxy

browser-lease

browser-activity
```

---

# 30. State Management

Server State.

- Session
- Fingerprint
- Proxy
- Lease
- Activity

Local State.

- Auto Refresh
- Active Tab

---

# 31. Shared UI State

Loading

Skeleton Dashboard.

Skeleton Detail.

Empty

```text
Browser has no active session.
```

Error

Alert + Retry.

Responsive

Desktop menggunakan Dashboard Grid.

Mobile menggunakan Stack Layout.

---

# 32. Business Rules

BR-005

Satu Browser hanya boleh memiliki satu Lease aktif.

---

BR-006

Lease dilepas otomatis setelah Task selesai.

---

BR-007

Session yang Expired harus dibuat ulang.

---

BR-008

Browser Busy tidak dapat digunakan Investigation lain.

---

# 33. Acceptance Criteria

- Workspace menampilkan Browser secara lengkap.
- Session diperbarui otomatis.
- Lease akurat.
- Timeline berjalan.
- Responsive.
- Dark Mode.

---
---

# Part 4 — Browser Monitoring, Health, Metrics & Logs

# 34. Browser Monitoring

## 34.1 Purpose

Browser Monitoring digunakan untuk memantau kondisi Browser secara real-time.

Monitoring membantu Operator mendeteksi Browser yang mengalami crash, timeout, memory leak, maupun session yang tidak valid.

---

## 34.2 Layout

```text
+-----------------------------------------------------------------------+
| Browser Monitoring Header                                             |
+-----------------------------------------------------------------------+

+----------------------+----------------------+--------------------------+
| Health               | Session              | Resource                 |
+----------------------+----------------------+--------------------------+

+-----------------------------------------------------------------------+
| Browser Metrics                                                     |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Performance Chart                                                   |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Browser Logs                                                        |
+-----------------------------------------------------------------------+
```

---

# 35. Browser Health

## Health Status

- Healthy
- Warning
- Critical
- Offline

---

## Health Indicator

Health dihitung berdasarkan.

- Browser Process
- Session Status
- Proxy Connection
- Memory Usage
- CPU Usage
- Browser Response
- Last Heartbeat

---

## Diagnostic

Menampilkan.

- Browser Uptime
- Restart Count
- Crash Count
- Last Crash
- Recovery Status

---

# 36. Browser Metrics

## KPI

Menampilkan.

- CPU Usage
- Memory Usage
- Active Tabs
- Network Usage
- Page Load Time
- Session Duration
- Lease Duration
- Error Count

---

## Chart

Time Series.

Interval.

- 1 Minute
- 5 Minute
- 15 Minute
- 1 Hour
- 24 Hour

---

## Performance Trend

Grafik.

- CPU
- Memory
- Network
- Response Time
- Active Session

---

# 37. Browser Logs

## Purpose

Menampilkan aktivitas Browser secara Streaming.

---

## Log Columns

| Column | Description |
|---------|-------------|
|Timestamp|Datetime|
|Level|INFO/WARN/ERROR|
|Component|Browser|
|Message|Log|

---

## Filter

- INFO
- WARN
- ERROR
- DEBUG

Search.

Time Range.

Component.

---

## Action

- Pause Stream
- Resume
- Download
- Copy
- Clear Filter

---

## Retention

Frontend.

```text
1000 Entries
```

Menggunakan Virtual List.

---

# 38. API Mapping

```http
GET /browser/{id}/metrics

GET /browser/{id}/health

GET /browser/{id}/diagnostic

GET /browser/{id}/logs
```

---

# 39. Query Keys

```text
browser-health

browser-metrics

browser-diagnostic

browser-logs
```

---

# 40. State Management

Server State.

- Metrics
- Health
- Diagnostic
- Logs

Local State.

- Auto Refresh
- Log Filter
- Time Range

---

# 41. Shared UI State

Loading.

- Skeleton KPI
- Skeleton Chart
- Skeleton Log

Empty.

```text
No Browser Activity
```

Error.

Alert.

Retry.

Responsive.

Desktop menggunakan Dashboard Grid.

Mobile menggunakan Stack Layout.

---

# 42. Business Rules

BR-009

Health dihitung oleh Backend.

---

BR-010

Browser Offline tidak dapat menerima Lease.

---

BR-011

Browser Critical direkomendasikan untuk Restart.

---

BR-012

Frontend hanya menampilkan hasil Monitoring.

---

# 43. Acceptance Criteria

- Metrics diperbarui otomatis.
- Health akurat.
- Log berjalan Real-Time.
- Responsive.
- Dark Mode.

---

# Part 5 — Browser Operations & Module Summary

# 44. Browser Operations

## Purpose

Browser Operations menyediakan seluruh aksi operasional terhadap Browser untuk mendukung maintenance, recovery, dan lifecycle management.

---

## Available Actions

| Action | Description |
|---------|-------------|
| View | Melihat Detail Browser |
| Edit | Mengubah Konfigurasi |
| Restart | Restart Browser |
| Release Lease | Melepaskan Browser dari Engine |
| Refresh Session | Membuat Session Baru |
| Rotate Proxy | Mengganti Proxy |
| Clear Cookies | Menghapus Cookies |
| Reset Storage | Menghapus Local & Session Storage |
| Delete | Menghapus Browser |

---

## Bulk Actions

Browser List mendukung.

- Restart
- Release Lease
- Rotate Proxy
- Delete

Bulk Action hanya tersedia bagi Administrator.

---

## Confirmation Dialog

Action berikut memerlukan konfirmasi.

- Restart
- Delete
- Rotate Proxy
- Clear Cookies
- Reset Storage

---

# 45. Browser Security

Browser harus mendukung.

- Secure Cookie Storage
- Proxy Authentication
- Fingerprint Protection
- Session Isolation
- Sandbox Mode

Sensitive Data tidak boleh ditampilkan pada Frontend.

---

# 46. Browser Recovery

Jika Browser mengalami.

- Crash
- Timeout
- Proxy Failure
- Session Expired

Sistem dapat.

- Restart Browser
- Refresh Session
- Reassign Engine
- Rotate Proxy

Recovery Strategy ditentukan Backend.

---

# 47. Browser Integration

Browser terhubung dengan.

```text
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
```

---

# 48. Permission Matrix

| Feature | Viewer | Operator | Administrator |
|----------|:------:|:--------:|:-------------:|
| View Browser | ✅ | ✅ | ✅ |
| Register Browser | ❌ | ❌ | ✅ |
| Edit Browser | ❌ | ✅ | ✅ |
| Restart Browser | ❌ | ✅ | ✅ |
| Release Lease | ❌ | ✅ | ✅ |
| Rotate Proxy | ❌ | ❌ | ✅ |
| Delete Browser | ❌ | ❌ | ✅ |
| View Metrics | ✅ | ✅ | ✅ |
| View Logs | ✅ | ✅ | ✅ |
| Download Logs | ❌ | ❌ | ✅ |

---

# 49. Operational Rules

BR-013

Browser hanya boleh memiliki satu Session aktif.

---

BR-014

Browser hanya boleh digunakan oleh satu Engine dalam satu waktu.

---

BR-015

Lease dilepas otomatis ketika Investigation selesai.

---

BR-016

Browser Offline otomatis dikeluarkan dari Browser Pool.

---

BR-017

Restart Browser menghasilkan Session baru.

---

BR-018

Seluruh Action dicatat pada Audit Log.

---

# 50. Performance Requirements

Browser Module harus mampu menangani.

- 10.000+ Browser
- 5.000 Session Aktif
- 50.000 Lease per Hari

Target.

- Initial Load < 2 detik
- Search < 300 ms
- Filter < 500 ms
- Auto Refresh < 2 detik

Virtualization wajib digunakan pada seluruh Table.

---

# 51. Accessibility

Minimal memenuhi WCAG AA.

Seluruh halaman harus mendukung.

- Keyboard Navigation
- Screen Reader
- Focus Indicator
- High Contrast
- Reduced Motion

---

# 52. Module Acceptance Criteria

Browser Module dianggap selesai apabila.

- Browser dapat diregistrasi.
- Browser Pool berjalan.
- Browser Workspace berjalan.
- Session dapat dipantau.
- Lease berjalan.
- Monitoring Real-Time.
- Health akurat.
- Metrics tersedia.
- Logs dapat dipantau.
- Browser Operations berjalan.
- Responsive.
- Dark Mode.
- Accessibility WCAG AA.

---

# Browser Module Summary

## Scope

Browser Module mencakup.

- Browser Pool
- Browser Registration
- Browser Configuration
- Browser Workspace
- Session Management
- Lease Management
- Fingerprint
- Proxy
- Monitoring
- Health
- Metrics
- Logs
- Operational Actions

Browser Module menjadi pusat pengelolaan seluruh Browser Resource yang digunakan oleh Runtime dan Engine.

---

# End of Browser Module