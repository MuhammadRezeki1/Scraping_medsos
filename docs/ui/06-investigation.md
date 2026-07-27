# Investigation

**Document ID** : SIOS-UI-006

**Version** : 1.0.0

**Status** : Draft

---

# Revision History

| Version | Date | Description |
|----------|------|-------------|
|1.0.0|YYYY-MM-DD|Initial Investigation Screen Specification|

---

# Table of Contents

1. Purpose
2. Route
3. User Story
4. User Flow
5. Screen Layout
6. Component Tree
7. Investigation List
8. Investigation Detail
9. Investigation Status
10. API Integration
11. State Management
12. Loading State
13. Empty State
14. Error State
15. Responsive Behavior
16. Permission
17. Keyboard Shortcut
18. Acceptance Criteria
19. Future Enhancement

---

# 1. Purpose

Halaman Investigation digunakan untuk membuat, menjalankan, memonitor, dan mengelola seluruh proses pengumpulan data sosial media.

Investigation menjadi pusat aktivitas pengguna dalam menggunakan SIOS.

---

# 2. Route

```text
/investigations
```

Detail.

```text
/investigations/[id]
```

Create.

```text
/investigations/new
```

Edit.

```text
/investigations/[id]/edit
```

---

# 3. User Story

Sebagai Operator,

Saya ingin membuat Investigation baru,

Sehingga sistem dapat menjalankan proses scraping sesuai kebutuhan.

---

Sebagai Analyst,

Saya ingin melihat hasil Investigation,

Sehingga saya dapat menganalisis data yang berhasil dikumpulkan.

---

# 4. User Flow

```text
Investigation List

↓

Create Investigation

↓

Isi Form

↓

Validation

↓

Save

↓

Ready

↓

Run Investigation

↓

Processing

↓

Completed

↓

View Result
```

---

# 5. Screen Layout

```text
------------------------------------------------

Header

------------------------------------------------

Page Header

------------------------------------------------

Search

Filter

Create Button

------------------------------------------------

Investigation Table

------------------------------------------------

Pagination

------------------------------------------------
```

---

# 6. Component Tree

```text
InvestigationPage

├── PageHeader

├── SearchInput

├── FilterDropdown

├── StatusFilter

├── CreateButton

├── InvestigationTable

├── Pagination

└── DeleteDialog
```

---

# 7. Investigation List

Kolom.

| Column | Description |
|---------|-------------|
|Name|Nama Investigation|
|Platform|Target Platform|
|Keywords|Jumlah Keyword|
|Status|Current Status|
|Created By|Pembuat|
|Created At|Tanggal dibuat|
|Action|Menu Aksi|

Action.

- View
- Edit
- Run
- Stop
- Duplicate
- Delete

---

# 8. Investigation Detail

Tab.

Overview

Keywords

Platforms

Execution

Collected Data

Reports

Activity Log

Overview menampilkan.

- Basic Information
- Status
- Runtime Summary
- Browser Summary
- Engine Summary

---

# 9. Investigation Status

Status.

Draft

Ready

Running

Paused

Completed

Failed

Cancelled

Status menggunakan Badge.

Perubahan Status dilakukan secara Real-Time.

---

# 10. API Integration

```text
GET /investigations

GET /investigations/{id}

POST /investigations

PUT /investigations/{id}

DELETE /investigations/{id}

POST /investigations/{id}/run

POST /investigations/{id}/pause

POST /investigations/{id}/stop
```

Refresh otomatis.

```text
30 detik
```

Saat Status Running.

```text
5 detik
```

---

# 11. State Management

Global State.

Tidak digunakan.

Server State.

TanStack Query.

Local State.

- Search
- Filter
- Selected Row
- Active Tab
- Dialog

---

# 12. Loading State

Saat memuat.

- Skeleton Header
- Skeleton Table
- Skeleton Detail
- Skeleton Tabs

Action Button dinonaktifkan.

---

# 13. Empty State

Jika belum ada Investigation.

```text
No Investigation Found
```

Button.

```text
Create Investigation
```

Deskripsi.

Mulai membuat Investigation pertama untuk menjalankan proses pengumpulan data.

---

# 14. Error State

Jika API gagal.

Tampilkan.

- Alert
- Retry Button

Jika gagal menjalankan Investigation.

Tampilkan Toast Notification.

---

# 15. Responsive Behavior

Desktop.

Table penuh.

---

Tablet.

Table Scroll Horizontal.

---

Mobile.

Card List.

Action menggunakan Bottom Sheet.

---

# 16. Permission

| Role | Permission |
|------|------------|
|Owner|Full Access|
|Administrator|Full Access|
|Operator|Create, Run, Edit|
|Analyst|View Only|
|Viewer|View Only|

---

# 17. Keyboard Shortcut

| Shortcut | Action |
|-----------|--------|
|Ctrl + N|Create Investigation|
|Ctrl + F|Focus Search|
|Ctrl + R|Run Investigation|
|Esc|Close Dialog|

---

# 18. Acceptance Criteria

- Investigation dapat dibuat.
- Validation berjalan.
- Search berfungsi.
- Filter berfungsi.
- Pagination berfungsi.
- Status diperbarui otomatis.
- Table Responsive.
- Detail Investigation dapat dibuka.
- Run dan Stop berjalan.
- Loading, Empty, dan Error State tersedia.

---

# 19. Future Enhancement

- Investigation Template
- Duplicate Investigation
- Bulk Run
- Bulk Delete
- AI Investigation Assistant
- Investigation Scheduler
- Share Investigation
- Archive Investigation
- Favorite Investigation

---

---

# 20. Investigation List Specification

## 20.1 Purpose

Halaman Investigation List merupakan entry point utama untuk mengelola seluruh Investigation.

Pengguna harus dapat menemukan, memfilter, menjalankan, menghentikan, serta mengelola Investigation tanpa harus membuka halaman detail.

---

## 20.2 Page Layout

```text
+---------------------------------------------------------------+
| Page Header                                                   |
|---------------------------------------------------------------|
| Search | Status | Platform | Owner | Date | Reset | Create    |
|---------------------------------------------------------------|
| Bulk Action Bar (muncul jika ada row dipilih)                 |
|---------------------------------------------------------------|
| Investigation Data Table                                      |
|---------------------------------------------------------------|
| Pagination                                    Rows Per Page   |
+---------------------------------------------------------------+
```

---

## 20.3 Toolbar

Toolbar berada di atas tabel.

Toolbar terdiri dari:

- Search Investigation
- Status Filter
- Platform Filter
- Owner Filter
- Date Range
- Refresh
- Export
- Create Investigation

Semua filter dapat digunakan bersamaan.

---

## 20.4 Search

Placeholder

```text
Search investigation...
```

Pencarian dilakukan terhadap field berikut.

- Name
- Description
- Keyword
- Owner

Search menggunakan Debounce.

```text
500ms
```

Search harus mempertahankan nilai ketika halaman direfresh menggunakan URL Query Parameter.

Contoh.

```text
/investigations?q=crypto
```

---

## 20.5 Filters

Status.

- Draft
- Ready
- Running
- Paused
- Completed
- Failed
- Cancelled

Platform.

- Twitter/X
- Instagram
- Facebook
- LinkedIn
- TikTok
- YouTube

Owner.

Mengambil daftar User.

Date Range.

- Today
- Yesterday
- Last 7 Days
- Last 30 Days
- Custom

---

## 20.6 Bulk Action

Bulk Action hanya muncul jika minimal satu baris dipilih.

Action.

- Run
- Pause
- Stop
- Archive
- Delete
- Export

Bulk Delete memerlukan Confirmation Dialog.

---

## 20.7 Data Table

Menggunakan TanStack Table.

Default Sorting.

```text
UpdatedAt DESC
```

Default Page Size.

```text
25
```

Pilihan.

- 25
- 50
- 100
- 200

---

## 20.8 Columns

| Field | Type | Sort | Filter | Width |
|--------|------|------|---------|------|
|Checkbox|Selection|-|-|48|
|Name|Text|Yes|Yes|280|
|Platform|Badge|Yes|Yes|180|
|Status|Badge|Yes|Yes|150|
|Keywords|Number|Yes|-|100|
|Runtime|Number|Yes|-|120|
|Browser|Number|Yes|-|120|
|Owner|User|Yes|Yes|180|
|Updated At|Datetime|Yes|Yes|180|
|Action|Menu|-|-|72|

Kolom dapat diatur tampil/sembunyi menggunakan Column Visibility.

---

## 20.9 Row Action

Setiap baris memiliki Action Menu.

Action.

- View
- Edit
- Duplicate
- Run
- Pause
- Stop
- Export
- Archive
- Delete

Action disesuaikan dengan Status Investigation.

Contoh.

Running tidak dapat dijalankan kembali.

Completed tidak dapat Pause.

---

## 20.10 Status Badge

Status menggunakan warna berikut.

| Status | Variant |
|----------|---------|
|Draft|Secondary|
|Ready|Default|
|Running|Success|
|Paused|Warning|
|Completed|Success|
|Failed|Destructive|
|Cancelled|Outline|

Badge selalu menampilkan Icon.

---

## 20.11 Pagination

Pagination menggunakan Server Side Pagination.

Response API harus mengembalikan.

```json
{
  "page": 1,
  "pageSize": 25,
  "total": 250,
  "totalPages": 10
}
```

---

## 20.12 URL State

Seluruh filter harus disimpan pada URL.

Contoh.

```text
/investigations?page=2

/investigations?status=running

/investigations?q=bitcoin

/investigations?platform=twitter
```

---

## 20.13 Auto Refresh

Saat tidak ada Investigation Running.

```text
Tidak melakukan Auto Refresh.
```

Saat terdapat Investigation Running.

Refresh otomatis.

```text
5 detik
```

Pengguna dapat mematikan Auto Refresh.

---

## 20.14 Loading

Loading awal.

- Skeleton Toolbar
- Skeleton Table
- Skeleton Pagination

Refresh Data.

Tidak menampilkan Skeleton.

Gunakan Loading Indicator kecil pada Toolbar.

---

## 20.15 Empty State

Jika belum memiliki Investigation.

```text
No Investigation Found
```

Description.

```text
Create your first Investigation to start collecting social media data.
```

Button.

```text
Create Investigation
```

---

## 20.16 Error State

Jika gagal mengambil data.

Tampilkan.

- Alert
- Retry Button

Jika terjadi Timeout.

Tampilkan Toast.

```text
Request timeout. Please try again.
```

---

## 20.17 Accessibility

- Keyboard Navigation
- Focus Ring
- Screen Reader
- Sort Announcement
- Table Header Scope
- Minimum Touch Area 44px

---

## 20.18 Performance

Target.

- Initial Load < 2 detik
- Search Response < 500 ms
- Pagination < 500 ms
- Filter < 500 ms

Menggunakan.

- TanStack Query Cache
- Virtual Table
- Memoization
- Lazy Loading

---

## 20.19 Acceptance Criteria

- Search berjalan.
- Semua Filter berjalan.
- URL sinkron dengan Filter.
- Pagination berjalan.
- Sorting berjalan.
- Bulk Action berjalan.
- Auto Refresh berjalan.
- Responsive pada Desktop, Tablet, dan Mobile.
- Permission diterapkan.
- Loading, Empty, dan Error State tersedia.

---

---

# 21. Create & Edit Investigation

## 21.1 Purpose

Halaman Create Investigation digunakan untuk membuat Investigation baru yang akan dijalankan oleh Runtime Engine.

Halaman Edit Investigation digunakan untuk memperbarui konfigurasi Investigation sebelum atau setelah dijalankan, sesuai dengan aturan bisnis yang berlaku.

Create dan Edit menggunakan layout, komponen, dan validasi yang sama.

---

## 21.2 Routes

Create

```text
/investigations/new
```

Edit

```text
/investigations/[id]/edit
```

---

## 21.3 User Flow

```text
Open Form

↓

Fill Basic Information

↓

Select Platforms

↓

Configure Keywords

↓

Configure Runtime

↓

Review Configuration

↓

Save Draft / Create

↓

Redirect to Detail
```

---

## 21.4 Page Layout

```text
+-----------------------------------------------------------+
| Breadcrumb                                                 |
+-----------------------------------------------------------+
| Page Header                                                |
|-----------------------------------------------------------|
| Stepper                                                    |
|-----------------------------------------------------------|
| Form Content                                               |
|                                                           |
|                                                           |
|-----------------------------------------------------------|
| Cancel | Save Draft | Create Investigation                |
+-----------------------------------------------------------+
```

---

## 21.5 Stepper

Wizard terdiri dari lima langkah.

| Step | Description |
|-------|-------------|
|1|Basic Information|
|2|Platform Configuration|
|3|Keyword Configuration|
|4|Runtime Configuration|
|5|Review & Submit|

User dapat kembali ke langkah sebelumnya.

Progress harus disimpan selama sesi masih aktif.

---

# 21.6 Form Structure

```text
InvestigationForm

├── Basic Information

├── Platform Configuration

├── Keyword Configuration

├── Runtime Configuration

└── Review
```

---

# 21.7 Basic Information

Field.

| Field | Type | Required |
|---------|------|----------|
|Name|Text|Yes|
|Description|Textarea|No|
|Priority|Select|Yes|
|Category|Select|No|
|Tags|Multi Select|No|

---

### Validation

Name.

- Required
- Minimal 3 karakter
- Maksimal 100 karakter

Description.

- Maksimal 1000 karakter

Priority.

- Low
- Normal
- High
- Critical

---

# 21.8 Platform Configuration

User memilih platform target.

Pilihan.

- Twitter/X
- Instagram
- Facebook
- LinkedIn
- TikTok
- YouTube

Minimal satu Platform dipilih.

Setiap Platform memiliki konfigurasi tersendiri.

Contoh.

Twitter.

- Language
- Include Replies
- Include Retweets
- Verified Only

Instagram.

- Include Stories
- Include Reels
- Include Comments

---

# 21.9 Keyword Configuration

Keyword Editor menggunakan Tag Input.

Fitur.

- Add Keyword
- Remove Keyword
- Import CSV
- Duplicate Detection
- Keyword Counter

Batas.

Minimal.

```text
1 Keyword
```

Maksimal.

```text
500 Keyword
```

---

## Keyword Rules

Keyword tidak boleh kosong.

Keyword tidak boleh duplikat.

Keyword otomatis di-trim.

Keyword maksimal.

```text
100 karakter
```

---

# 21.10 Runtime Configuration

Field.

| Field | Type |
|---------|------|
|Browser Profile|Select|
|Engine|Select|
|Concurrency|Number|
|Schedule|Switch|
|Proxy|Select|
|Headless|Switch|

Default.

Concurrency.

```text
1
```

Minimum.

```text
1
```

Maximum.

```text
20
```

---

# 21.11 Review

Halaman Review menampilkan ringkasan.

- Basic Information
- Platform
- Keyword
- Runtime
- Estimated Execution

User dapat kembali ke langkah sebelumnya.

---

# 21.12 Buttons

Primary.

Create Investigation

Secondary.

Save Draft

Ghost.

Cancel

---

# 21.13 Validation

Validasi dilakukan.

Realtime.

↓

Saat Submit.

↓

Sebelum Request API.

Semua Error muncul di bawah Field.

Tidak menggunakan Alert Global.

---

# 21.14 Confirmation Dialog

Jika user menekan Cancel.

Dialog.

```text
Discard changes?

Your changes have not been saved.
```

Button.

Cancel

Discard

---

# 21.15 Save Draft

Draft dapat dibuat tanpa Runtime Configuration.

Draft memiliki Status.

```text
Draft
```

Draft dapat diedit kembali.

---

# 21.16 Submit

Saat Submit.

Disable seluruh Input.

↓

Tampilkan Loading Button.

↓

Kirim Request.

↓

Redirect.

---

# 21.17 API Mapping

Create.

```http
POST /investigations
```

Edit.

```http
PUT /investigations/{id}
```

Draft.

```http
POST /investigations/draft
```

---

# 21.18 State Management

Local State.

- Current Step
- Form Value
- Validation Error

Server State.

- Platform List
- Browser List
- Engine List

Menggunakan TanStack Query.

Form menggunakan React Hook Form.

Validation menggunakan Zod.

---

# 21.19 Loading

Saat membuka halaman.

- Skeleton Stepper
- Skeleton Form

Saat Submit.

Loading Button.

Tidak boleh menampilkan Skeleton.

---

# 21.20 Empty State

Jika Platform belum tersedia.

```text
No Platform Available
```

Jika Browser belum tersedia.

```text
No Browser Profile Available
```

---

# 21.21 Error State

Jika Request gagal.

Tampilkan Toast.

```text
Failed to save Investigation.
```

Jika Validation gagal.

Scroll otomatis ke Field pertama yang Error.

---

# 21.22 Responsive

Desktop.

Wizard Horizontal.

Tablet.

Wizard Horizontal Scroll.

Mobile.

Wizard Vertical.

Seluruh Input Full Width.

---

# 21.23 Accessibility

- Semua Input memiliki Label.
- Field Required memiliki indikator.
- Error menggunakan aria-describedby.
- Wizard dapat dinavigasi menggunakan Keyboard.
- Tab Order konsisten.

---

# 21.24 Business Rules

INV-FORM-001

Nama Investigation harus unik dalam Workspace.

---

INV-FORM-002

Minimal satu Platform dipilih.

---

INV-FORM-003

Minimal satu Keyword.

---

INV-FORM-004

Draft dapat dibuat tanpa Runtime Configuration.

---

INV-FORM-005

Investigation dengan Status Running tidak dapat diedit.

---

# 21.25 Acceptance Criteria

- Wizard berjalan dengan baik.
- Validation berjalan.
- Save Draft berhasil.
- Submit berhasil.
- Edit berhasil.
- Loading State tersedia.
- Empty State tersedia.
- Error State tersedia.
- Responsive pada Desktop, Tablet, dan Mobile.
- Mendukung Dark Mode.

---
---

# 22. Investigation Detail Workspace

## 22.1 Purpose

Halaman Investigation Detail merupakan workspace utama untuk memonitor, mengelola, dan menganalisis satu Investigation.

Seluruh aktivitas yang berkaitan dengan Investigation dilakukan melalui halaman ini.

Halaman ini menjadi pusat koordinasi antara Runtime, Browser, Engine, Result, dan Report.

---

## 22.2 Route

```text
/investigations/[id]
```

---

## 22.3 Layout

```text
+---------------------------------------------------------------------+
| Breadcrumb                                                          |
+---------------------------------------------------------------------+
| Investigation Header                                                |
|---------------------------------------------------------------------|
| Name                     Status Badge           Action Buttons       |
| Description                                                   Menu  |
+---------------------------------------------------------------------+
| Overview | Execution | Results | Reports | Activity | Settings      |
+---------------------------------------------------------------------+
|                                                             |
|                     Active Tab Content                      |
|                                                             |
+---------------------------------------------------------------------+
```

---

## 22.4 Header

Header menampilkan.

- Investigation Name
- Description
- Current Status
- Created By
- Created Date
- Last Updated

Action Button.

- Run
- Pause
- Stop
- Edit
- Duplicate
- Export
- Delete

---

## 22.5 Tab Navigation

Tab yang tersedia.

| Tab | Description |
|------|-------------|
|Overview|Ringkasan Investigation|
|Execution|Monitoring Runtime|
|Results|Collected Data|
|Reports|Generated Reports|
|Activity|Timeline Aktivitas|
|Settings|Konfigurasi Investigation|

Tab menggunakan lazy loading.

---

# 22.6 Overview Tab

Overview menampilkan ringkasan Investigation.

Section.

- Summary Card
- Runtime Summary
- Browser Summary
- Engine Summary
- Collection Summary
- Last Activity

---

## Summary Card

Menampilkan.

- Investigation Name
- Status
- Total Keywords
- Platform
- Created Date
- Last Run

---

## Runtime Summary

Menampilkan.

- Runtime Active
- Runtime Idle
- Runtime Failed

Menggunakan KPI Card.

---

## Browser Summary

Menampilkan.

- Browser Active
- Browser Available
- Browser Failed

---

## Engine Summary

Menampilkan.

- Engine Version
- Active Engine
- Success Rate

---

## Collection Summary

Menampilkan.

- Posts Collected
- Comments Collected
- Profiles Collected
- Media Collected

Nilai diperbarui secara real-time.

---

## Last Activity

Menampilkan maksimal.

```text
20 aktivitas terakhir
```

Format.

- Time
- Event
- User
- Status

---

# 22.7 Header Actions

## Run

Menjalankan Investigation.

Status harus.

```text
Ready
```

---

## Pause

Mengubah Status menjadi.

```text
Paused
```

---

## Stop

Menghentikan Runtime.

Confirmation Dialog wajib ditampilkan.

---

## Duplicate

Membuat salinan Investigation.

Status awal.

```text
Draft
```

---

## Delete

Hanya dapat dilakukan jika.

Status.

```text
Draft

Completed

Failed

Cancelled
```

---

# 22.8 Status Lifecycle

```text
Draft

↓

Ready

↓

Running

↓

Paused

↓

Running

↓

Completed
```

Failure.

```text
Running

↓

Failed

↓

Retry

↓

Running
```

Cancelled.

```text
Running

↓

Cancelled
```

---

# 22.9 Auto Refresh

Jika Status.

Running.

Refresh.

```text
5 detik
```

Jika selain Running.

Tidak melakukan Auto Refresh.

---

# 22.10 URL Structure

Default.

```text
/investigations/123
```

Execution.

```text
/investigations/123?tab=execution
```

Results.

```text
/investigations/123?tab=results
```

Reports.

```text
/investigations/123?tab=reports
```

Activity.

```text
/investigations/123?tab=activity
```

Settings.

```text
/investigations/123?tab=settings
```

---

# 22.11 API Mapping

```http
GET /investigations/{id}

GET /investigations/{id}/summary

GET /investigations/{id}/activity

POST /investigations/{id}/run

POST /investigations/{id}/pause

POST /investigations/{id}/stop

POST /investigations/{id}/duplicate

DELETE /investigations/{id}
```

---

# 22.12 State Management

Server State.

- Investigation Detail
- Runtime Summary
- Browser Summary
- Activity
- Result Summary

TanStack Query.

Local State.

- Active Tab
- Dialog
- Refresh Toggle

---

# 22.13 Loading State

Loading awal.

- Skeleton Header
- Skeleton KPI
- Skeleton Timeline

Pergantian Tab.

Gunakan Skeleton hanya pada Content Area.

Header tetap terlihat.

---

# 22.14 Empty State

Jika belum pernah dijalankan.

```text
This Investigation has not been executed.
```

Button.

```text
Run Investigation
```

---

# 22.15 Error State

Jika gagal memuat.

Tampilkan.

- Alert
- Retry Button

Jika gagal menjalankan Action.

Gunakan Toast.

---

# 22.16 Responsive

Desktop.

Tabs Horizontal.

---

Tablet.

Tabs Scrollable.

---

Mobile.

Tabs berubah menjadi Dropdown.

Action Button dipindahkan ke Floating Menu.

---

# 22.17 Permission

| Role | Permission |
|------|------------|
|Owner|Full|
|Administrator|Full|
|Operator|Run, Pause, Stop, Edit|
|Analyst|View|
|Viewer|View|

---

# 22.18 Accessibility

- Seluruh Action dapat diakses Keyboard.
- Status diumumkan melalui aria-live.
- Tab mendukung Arrow Navigation.
- Dialog memiliki Focus Trap.
- Tombol memiliki aria-label.

---

# 22.19 Business Rules

INV-DETAIL-001

Investigation yang sedang Running tidak dapat dihapus.

---

INV-DETAIL-002

Duplicate selalu menghasilkan Investigation baru dengan Status Draft.

---

INV-DETAIL-003

Tab aktif disimpan pada URL.

---

INV-DETAIL-004

Overview selalu menjadi tab default.

---

INV-DETAIL-005

Action mengikuti Permission pengguna.

---

# 22.20 Acceptance Criteria

- Header menampilkan informasi Investigation.
- Semua Tab dapat diakses.
- URL mengikuti Tab aktif.
- Auto Refresh berjalan saat Running.
- Loading, Empty, dan Error State tersedia.
- Permission diterapkan.
- Responsive pada Desktop, Tablet, dan Mobile.
- Mendukung Dark Mode.

---
---

# 23. Execution Monitoring

## 23.1 Purpose

Execution Monitoring digunakan untuk memantau proses Investigation secara real-time.

Halaman ini memberikan visibilitas terhadap Runtime, Browser, Engine, Queue, Progress, Metrics, dan Log selama proses scraping berlangsung.

Execution Monitoring merupakan pusat observabilitas Investigation.

---

## 23.2 Route

```text
/investigations/[id]?tab=execution
```

---

## 23.3 Layout

```text
+-----------------------------------------------------------------------+
| Execution Header                                                      |
+-----------------------------------------------------------------------+

+----------------------+----------------------+--------------------------+
| Progress             | Runtime             | Browser                  |
+----------------------+----------------------+--------------------------+

+---------------------------------------------------------------+
| Overall Metrics                                              |
+---------------------------------------------------------------+

+---------------------------------------------------------------+
| Runtime Table                                                |
+---------------------------------------------------------------+

+---------------------------------------------------------------+
| Browser Table                                                |
+---------------------------------------------------------------+

+---------------------------------------------------------------+
| Queue Status                                                 |
+---------------------------------------------------------------+

+---------------------------------------------------------------+
| Live Log                                                     |
+---------------------------------------------------------------+
```

---

# 23.4 Execution Header

Menampilkan.

- Investigation Name
- Current Status
- Start Time
- Running Duration
- Estimated Finish
- Total Runtime
- Active Runtime

Action.

- Pause
- Resume
- Stop
- Refresh

---

# 23.5 Progress Card

Progress terdiri dari.

| Item | Description |
|------|-------------|
|Overall Progress|Persentase keseluruhan|
|Completed Task|Task selesai|
|Running Task|Task berjalan|
|Remaining Task|Task tersisa|

Progress menggunakan Progress Bar.

Progress diperbarui otomatis.

---

# 23.6 Runtime Summary

Menampilkan.

- Total Runtime
- Running
- Busy
- Idle
- Failed
- Offline

Runtime Card dapat diklik untuk membuka Detail Runtime.

---

# 23.7 Browser Summary

Menampilkan.

- Total Browser
- Active Browser
- Idle Browser
- Failed Browser
- Available Browser

Status menggunakan Badge.

---

# 23.8 Metrics

Metrics utama.

- Posts Collected
- Profiles Collected
- Comments Collected
- Media Collected
- Error Count
- Success Rate

Update setiap.

```text
5 detik
```

---

# 23.9 Runtime Table

Kolom.

| Column | Description |
|---------|-------------|
|Runtime ID|Identitas Runtime|
|Status|Status Runtime|
|Engine|Engine Aktif|
|Browser|Browser Digunakan|
|Progress|Persentase|
|Started At|Waktu Mulai|
|Duration|Durasi|
|Action|Menu|

Action.

- View
- Restart
- Stop

---

# 23.10 Browser Table

Kolom.

| Column | Description |
|---------|-------------|
|Browser Profile|Nama Browser|
|Runtime|Runtime Aktif|
|Status|Status|
|Lease Time|Durasi|
|Engine|Engine|
|Action|Menu|

Action.

- View
- Release
- Restart

---

# 23.11 Queue Status

Menampilkan.

- Waiting
- Running
- Completed
- Failed

Menggunakan Card.

Jika Waiting terlalu banyak.

Status berubah Warning.

---

# 23.12 Live Log

Log ditampilkan secara Streaming.

Format.

```text
Timestamp

↓

Level

↓

Component

↓

Message
```

Level.

- INFO
- WARNING
- ERROR
- DEBUG

User dapat.

- Pause Log
- Resume Log
- Download Log
- Copy Log
- Filter Level

---

# 23.13 Timeline

Timeline menampilkan Event.

Contoh.

Runtime Created

↓

Browser Assigned

↓

Engine Started

↓

Collection Started

↓

Collection Finished

↓

Runtime Finished

---

# 23.14 Auto Refresh

Saat Running.

Refresh.

```text
5 detik
```

Saat Paused.

```text
10 detik
```

Saat Completed.

Auto Refresh dihentikan.

---

# 23.15 API Mapping

```http
GET /investigations/{id}/execution

GET /investigations/{id}/runtime

GET /investigations/{id}/browser

GET /investigations/{id}/metrics

GET /investigations/{id}/queue

GET /investigations/{id}/logs

POST /investigations/{id}/pause

POST /investigations/{id}/resume

POST /investigations/{id}/stop
```

---

# 23.16 Query Keys

```text
investigation-execution

runtime-summary

browser-summary

queue-summary

metrics

execution-log
```

---

# 23.17 State Management

Server State.

- Runtime
- Browser
- Queue
- Metrics
- Timeline
- Log

Local State.

- Selected Runtime
- Selected Browser
- Auto Refresh
- Log Filter

---

# 23.18 Loading State

Saat halaman dibuka.

- Skeleton Header
- Skeleton KPI
- Skeleton Table
- Skeleton Log

Refresh data.

Tidak menggunakan Skeleton.

Gunakan Spinner kecil.

---

# 23.19 Empty State

Jika Investigation belum dijalankan.

```text
Execution has not started.
```

Button.

```text
Run Investigation
```

---

# 23.20 Error State

Jika Metrics gagal.

Tampilkan Card Error.

Jika Log gagal.

Tampilkan Retry.

Jika Runtime gagal.

Gunakan Toast.

---

# 23.21 Responsive

Desktop.

Grid 3 Kolom.

---

Tablet.

Grid 2 Kolom.

---

Mobile.

Semua Card menjadi 1 Kolom.

Table berubah menjadi Card List.

Log menggunakan Full Width.

---

# 23.22 Accessibility

- Live Region untuk Progress.
- Table dapat dinavigasi Keyboard.
- Log mendukung Screen Reader.
- Progress memiliki aria-valuenow.
- Focus Indicator wajib tersedia.

---

# 23.23 Performance

Polling.

```text
5 detik
```

Virtualization digunakan pada.

- Runtime Table
- Browser Table
- Live Log

Log maksimal.

```text
1000 entries
```

Log lama dihapus dari Memory.

---

# 23.24 Business Rules

INV-EXEC-001

Execution hanya dapat dimulai jika Status Ready.

---

INV-EXEC-002

Pause hanya tersedia saat Running.

---

INV-EXEC-003

Resume hanya tersedia saat Paused.

---

INV-EXEC-004

Stop memerlukan Confirmation Dialog.

---

INV-EXEC-005

Log hanya dapat diunduh oleh Owner dan Administrator.

---

INV-EXEC-006

Metrics diperbarui secara Real-Time selama Execution berlangsung.

---

# 23.25 Acceptance Criteria

- Progress diperbarui otomatis.
- Runtime Table menampilkan data terbaru.
- Browser Table sinkron dengan Runtime.
- Queue Status akurat.
- Metrics akurat.
- Log dapat difilter.
- Timeline berjalan.
- Auto Refresh bekerja.
- Responsive pada semua ukuran layar.
- Mendukung Dark Mode.

---
---

# 24. Results (Data Explorer)

## 24.1 Purpose

Results merupakan pusat eksplorasi seluruh data yang berhasil dikumpulkan oleh Investigation.

Pengguna dapat mencari, memfilter, mengelompokkan, melihat detail, dan mengekspor data tanpa harus meninggalkan halaman.

Results menggunakan konsep **Data Explorer** sehingga mampu menangani jutaan record.

---

## 24.2 Route

```text
/investigations/[id]?tab=results
```

---

## 24.3 Layout

```text
+-----------------------------------------------------------------------+
| Header                                                                |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Search | Filter | Saved View | Export | Refresh                      |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Statistics Card                                                      |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Data Explorer Table                                                  |
+-----------------------------------------------------------------------+

+-----------------------------+-----------------------------------------+
| Preview Panel               | Metadata                               |
+-----------------------------+-----------------------------------------+
```

---

# 24.4 Statistics

Menampilkan ringkasan.

- Total Records
- Posts
- Profiles
- Comments
- Media
- Failed Records

Semua Card dapat diklik untuk memfilter data.

---

# 24.5 Search

Placeholder.

```text
Search collected data...
```

Search dilakukan pada.

- Content
- Username
- Display Name
- Keyword
- Hashtag

Search menggunakan Debounce.

```text
500 ms
```

Search harus mendukung Full Text Search.

---

# 24.6 Filters

Filter terdiri dari.

Platform.

- Twitter/X
- Instagram
- Facebook
- LinkedIn
- TikTok
- YouTube

Status.

- Success
- Failed

Language

Country

Keyword

Date Range

Sentiment

Media Type

Verified Account

Filter dapat dikombinasikan.

---

# 24.7 Saved View

User dapat menyimpan Filter.

Contoh.

```text
Twitter Indonesia

Negative Sentiment

Top Influencer

Crypto Discussion
```

Saved View bersifat personal.

---

# 24.8 Data Explorer Table

Menggunakan TanStack Table.

Virtualized.

Server Side Pagination.

---

## Columns

| Column | Description |
|----------|-------------|
|Platform|Badge|
|Author|Username|
|Content|Preview|
|Keyword|Matched Keyword|
|Collected At|Datetime|
|Language|Language|
|Sentiment|Badge|
|Engagement|Number|
|Action|Menu|

---

# 24.9 Row Action

Setiap Record memiliki Action.

- View Detail
- Copy Link
- Export JSON
- Export CSV
- Open Original Post

---

# 24.10 Preview Panel

Saat Row dipilih.

Panel kanan menampilkan.

- Full Content
- Images
- Videos
- Metadata
- Engagement
- URL
- Profile Information

Preview menggunakan Drawer pada Mobile.

---

# 24.11 Metadata

Metadata.

- Platform
- Author
- Followers
- Following
- Language
- Country
- Device
- Collected Time
- Runtime
- Engine

---

# 24.12 Export

Export mendukung.

CSV

JSON

Excel

Export mengikuti Filter aktif.

---

# 24.13 API Mapping

```http
GET /investigations/{id}/results

GET /investigations/{id}/results/{recordId}

POST /investigations/{id}/results/export
```

---

# 24.14 Query Keys

```text
investigation-results

result-detail

result-export
```

---

# 24.15 State Management

Server State.

- Results
- Statistics
- Metadata

Local State.

- Search
- Filter
- Selected Row
- Preview
- Saved View

---

# 24.16 Loading

Initial.

- Skeleton Cards
- Skeleton Table

Preview.

Skeleton Detail.

---

# 24.17 Empty State

```text
No Data Collected Yet
```

Description.

Investigation belum menghasilkan data.

Button.

Refresh.

---

# 24.18 Error State

Jika Request gagal.

- Alert
- Retry Button

Jika Export gagal.

Gunakan Toast.

---

# 24.19 Responsive

Desktop.

Table + Preview.

Tablet.

Table + Drawer.

Mobile.

Card List.

---

# 24.20 Accessibility

- Keyboard Navigation
- Screen Reader
- Table Scope
- Drawer Focus Trap

---

# 24.21 Performance

Menggunakan.

- Infinite Scroll
- Virtual Table
- Lazy Preview
- Query Cache

Target.

Initial Load.

```text
< 2 detik
```

---

# 24.22 Business Rules

INV-RESULT-001

Export mengikuti Filter aktif.

---

INV-RESULT-002

Preview hanya memuat saat Record dipilih.

---

INV-RESULT-003

Hasil Investigation bersifat Read Only.

---

INV-RESULT-004

Saved View hanya dapat diakses oleh pembuatnya.

---

INV-RESULT-005

Maximum Export.

```text
100.000 records
```

---

# 24.23 Acceptance Criteria

- Search berjalan.
- Filter berjalan.
- Preview tampil.
- Export berhasil.
- Saved View berhasil.
- Responsive.
- Dark Mode.
- Virtualization aktif.

---
---

# 25. Reports

## 25.1 Purpose

Reports digunakan untuk menghasilkan laporan berdasarkan hasil Investigation.

Report dapat dibuat secara manual maupun otomatis, kemudian diekspor atau dibagikan kepada pihak lain.

Report bersifat read-only terhadap data Investigation.

---

## 25.2 Route

```text
/investigations/[id]?tab=reports
```

---

## 25.3 Layout

```text
+-----------------------------------------------------------------------+
| Report Header                                                         |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Create Report | Search | Filter | Export | Refresh                    |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Report List                                                           |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Preview Panel                                                         |
+-----------------------------------------------------------------------+
```

---

# 25.4 Report List

Kolom.

| Column | Description |
|---------|-------------|
|Name|Nama Report|
|Template|Template Digunakan|
|Status|Draft / Ready / Generating / Failed|
|Created By|Pembuat|
|Created At|Tanggal|
|Updated At|Terakhir Diubah|
|Action|Menu|

---

## 25.5 Report Status

Status.

- Draft
- Generating
- Ready
- Failed
- Archived

Status menggunakan Badge.

---

## 25.6 Create Report

Button.

```text
Create Report
```

Wizard.

1. Select Template
2. Configure Content
3. Preview
4. Generate

---

## 25.7 Report Template

Template bawaan.

- Executive Summary
- Investigation Summary
- Technical Report
- Social Media Report
- Custom Report

Template dapat dikembangkan di masa depan.

---

## 25.8 Report Sections

Section yang dapat ditampilkan.

- Cover
- Executive Summary
- Investigation Information
- Platform Summary
- Keyword Summary
- Collection Statistics
- Charts
- Top Accounts
- Top Hashtags
- Top Posts
- Timeline
- Conclusion

Section dapat diaktifkan atau dinonaktifkan.

---

## 25.9 Preview

Preview menampilkan hasil laporan sebelum dibuat.

Preview mendukung.

- Scroll
- Zoom
- Print Preview

---

## 25.10 Export

Format.

- PDF
- DOCX
- HTML

Export mengikuti konfigurasi report.

---

## 25.11 Share

Pengguna dapat membagikan report.

Metode.

- Download
- Copy Link
- Internal Share (Future)

---

## 25.12 API Mapping

```http
GET /investigations/{id}/reports

GET /reports/{id}

POST /investigations/{id}/reports

PUT /reports/{id}

DELETE /reports/{id}

POST /reports/{id}/generate

POST /reports/{id}/export
```

---

## 25.13 Query Keys

```text
reports

report-detail

report-preview

report-export
```

---

## 25.14 State Management

Server State.

- Report List
- Report Detail
- Preview

Local State.

- Selected Template
- Preview Mode
- Filters
- Dialog

---

## 25.15 Loading

- Skeleton Table
- Skeleton Preview
- Loading Button saat Generate

---

## 25.16 Empty State

```text
No Reports Available
```

Description.

Create your first report from this Investigation.

Button.

Create Report

---

## 25.17 Error State

Jika Generate gagal.

Toast.

```text
Failed to generate report.
```

Jika Preview gagal.

Alert.

Retry Button.

---

## 25.18 Responsive

Desktop.

List + Preview Panel.

Tablet.

Preview sebagai Drawer.

Mobile.

List menjadi Card.

Preview Full Screen.

---

## 25.19 Accessibility

- Keyboard Navigation.
- Screen Reader Support.
- Zoom Controls dapat diakses keyboard.
- Preview memiliki Focus Management.

---

## 25.20 Business Rules

INV-REPORT-001

Report hanya dapat dibuat dari Investigation yang memiliki hasil.

---

INV-REPORT-002

Report bersifat snapshot terhadap data saat dibuat.

---

INV-REPORT-003

Menghapus Investigation tidak otomatis menghapus Report jika kebijakan retensi mengizinkannya.

---

INV-REPORT-004

Generate Report bersifat asynchronous.

---

INV-REPORT-005

Report yang sedang dibuat tidak dapat dihapus.

---

## 25.21 Acceptance Criteria

- Report dapat dibuat.
- Template dapat dipilih.
- Preview berjalan.
- Generate berhasil.
- Export PDF berjalan.
- Export DOCX berjalan.
- Export HTML berjalan.
- Loading, Empty, dan Error State tersedia.
- Responsive.
- Mendukung Dark Mode.

---
---

# 26. Shared Components

## 26.1 Purpose

Shared Components merupakan kumpulan komponen reusable yang digunakan oleh seluruh halaman pada modul Investigation.

Komponen harus bersifat reusable, composable, dan tidak mengandung business logic.

Business logic berada pada Feature Layer.

---

# 26.2 Component Architecture

```text
features/

investigation/

├── components/

│   ├── investigation-table.tsx

│   ├── investigation-card.tsx

│   ├── investigation-status-badge.tsx

│   ├── keyword-editor.tsx

│   ├── platform-selector.tsx

│   ├── runtime-summary-card.tsx

│   ├── browser-summary-card.tsx

│   ├── metrics-card.tsx

│   ├── activity-timeline.tsx

│   ├── report-card.tsx

│   └── execution-progress.tsx
```

---

# 26.3 InvestigationTable

## Purpose

Menampilkan daftar Investigation.

---

### Props

```typescript
interface InvestigationTableProps {
  data: Investigation[]
  loading: boolean
  pagination: Pagination
  onView(id: string): void
  onEdit(id: string): void
  onDelete(id: string): void
}
```

---

### Features

- Sorting
- Filtering
- Pagination
- Bulk Selection
- Responsive

---

### Empty State

```text
No Investigation Found
```

---

### Loading

Skeleton Table.

---

# 26.4 InvestigationStatusBadge

Status.

- Draft
- Ready
- Running
- Paused
- Completed
- Failed
- Cancelled

Menggunakan Badge Variant.

---

# 26.5 KeywordEditor

Function.

- Add
- Remove
- Import
- Duplicate Detection

Validation.

- Required
- Unique
- Maximum 500

---

# 26.6 PlatformSelector

Platform.

- Twitter/X
- Instagram
- Facebook
- LinkedIn
- TikTok
- YouTube

Multiple Selection.

Menggunakan Card Selector.

---

# 26.7 RuntimeSummaryCard

Menampilkan.

- Running
- Idle
- Failed
- Busy

Card dapat diklik.

---

# 26.8 BrowserSummaryCard

Menampilkan.

- Active
- Available
- Offline
- Failed

---

# 26.9 MetricsCard

Menampilkan.

- Total Records
- Success Rate
- Error Count
- Runtime

Menggunakan KPI Card.

---

# 26.10 ActivityTimeline

Menampilkan Event.

```text
Time

↓

User

↓

Action

↓

Status
```

Support.

- Infinite Scroll
- Relative Time
- Color Indicator

---

# 26.11 ExecutionProgress

Menampilkan.

- Progress Bar
- Percentage
- Remaining Time

Realtime Update.

---

# 26.12 ReportCard

Menampilkan.

- Report Name
- Template
- Status
- Export

---

# 26.13 Component Rules

COMP-001

Komponen bersifat Presentational.

---

COMP-002

Tidak melakukan Request API.

---

COMP-003

Tidak memiliki Business Logic.

---

COMP-004

Menggunakan Props.

---

COMP-005

Harus Responsive.

---

COMP-006

Harus mendukung Dark Mode.

---

COMP-007

Menggunakan Design Token.

---

COMP-008

Menggunakan shadcn/ui.

---

# 26.14 Accessibility

Semua komponen harus.

- Keyboard Accessible
- Screen Reader Friendly
- Focus Indicator
- WCAG AA
- ARIA Label

---

# 26.15 Testing

Minimal.

- Render Test
- Interaction Test
- Accessibility Test

---

# 26.16 Acceptance Criteria

- Semua komponen reusable.
- Tidak ada business logic.
- Props terdokumentasi.
- Responsive.
- Accessible.
- Mendukung Dark Mode.

---
---

# 27. Frontend Engineering Specification

## 27.1 Purpose

Dokumen ini mendefinisikan standar implementasi frontend untuk seluruh modul Investigation.

Seluruh implementasi harus mengikuti arsitektur Frontend SIOS.

Business Logic tidak diperbolehkan berada pada UI Component.

---

# 27.2 Folder Structure

```text
features/

investigation/

├── api/

│   ├── investigation.api.ts

│   ├── execution.api.ts

│   ├── report.api.ts

│   └── result.api.ts

│

├── components/

│   ├── cards/

│   ├── dialogs/

│   ├── forms/

│   ├── tables/

│   ├── timeline/

│   ├── charts/

│   └── shared/

│

├── hooks/

│   ├── use-investigations.ts

│   ├── use-investigation.ts

│   ├── use-run-investigation.ts

│   ├── use-results.ts

│   ├── use-reports.ts

│   └── use-execution.ts

│

├── services/

│   └── investigation.service.ts

│

├── stores/

│   └── investigation.store.ts

│

├── schemas/

│   └── investigation.schema.ts

│

├── types/

│   └── investigation.ts

│

├── utils/

│   └── investigation.util.ts

│

└── pages/
```

---

# 27.3 Layer Responsibility

```text
Page

↓

Feature

↓

Hook

↓

Service

↓

API

↓

Backend
```

Rule.

Page tidak boleh memanggil API secara langsung.

---

# 27.4 Query Keys

Seluruh Query Key didefinisikan pada satu tempat.

```typescript
investigations

investigation-detail

investigation-summary

investigation-results

investigation-reports

investigation-runtime

investigation-browser

investigation-metrics

investigation-logs
```

Tidak diperbolehkan menggunakan string literal di Component.

---

# 27.5 Service Layer

Service bertanggung jawab terhadap.

- Request
- Response Mapping
- Error Mapping

Service tidak memiliki UI Logic.

Contoh.

```text
InvestigationService

↓

getAll()

↓

getDetail()

↓

create()

↓

update()

↓

delete()

↓

run()

↓

pause()

↓

stop()
```

---

# 27.6 API Layer

API Layer hanya berisi HTTP Request.

Tidak ada Business Logic.

Contoh.

```typescript
GET

POST

PUT

DELETE
```

---

# 27.7 Hooks

Custom Hook.

```text
useInvestigations()

useInvestigation()

useCreateInvestigation()

useUpdateInvestigation()

useDeleteInvestigation()

useRunInvestigation()

usePauseInvestigation()

useStopInvestigation()

useExecution()

useResults()

useReports()
```

Hook menggunakan.

TanStack Query.

---

# 27.8 Zustand Store

Global State hanya digunakan untuk.

- Selected Investigation
- Active Workspace
- Drawer
- Dialog
- Selected Runtime

Server Data tidak boleh disimpan pada Zustand.

---

# 27.9 Form

Semua Form menggunakan.

React Hook Form.

Validation.

Zod.

Tidak menggunakan useState.

---

# 27.10 Type Definition

Seluruh Interface berada pada.

```text
types/
```

Tidak mendefinisikan Interface di dalam Component.

---

# 27.11 Component Rules

Component terdiri dari.

Presentational Component.

Container Component.

Presentational.

Tidak memiliki API.

Container.

Memanggil Hook.

---

# 27.12 Error Handling

API Error.

↓

Service Mapping.

↓

Toast.

↓

Fallback UI.

Tidak menampilkan Error Internal.

---

# 27.13 Cache Strategy

Default.

```text
staleTime

30 detik
```

Execution.

```text
5 detik
```

Report.

```text
5 menit
```

Result.

```text
1 menit
```

---

# 27.14 Mutation Strategy

Create.

Invalidate Investigation List.

Update.

Invalidate Detail.

Delete.

Invalidate List.

Run.

Invalidate Execution.

Stop.

Invalidate Runtime.

---

# 27.15 Route Convention

```text
/investigations

/investigations/new

/investigations/:id

/investigations/:id/edit
```

Tab.

```text
?tab=overview

?tab=execution

?tab=results

?tab=reports

?tab=activity
```

---

# 27.16 Naming Convention

Component.

PascalCase.

Hook.

camelCase.

Store.

camelCase.

Type.

PascalCase.

File.

kebab-case.

---

# 27.17 Code Style

- Functional Component
- Arrow Function
- Strict TypeScript
- Async/Await
- Early Return
- No Nested Ternary
- No Any Type

---

# 27.18 Performance Rules

Harus menggunakan.

React.memo.

useMemo.

useCallback.

Lazy Import.

Dynamic Import.

Virtual Table.

Infinite Scroll.

Code Splitting.

---

# 27.19 Security

- Escape HTML.
- Tidak menggunakan dangerouslySetInnerHTML.
- Sanitasi seluruh Input.
- Authorization melalui Backend.
- Tidak menyimpan Secret pada Client.

---

# 27.20 Accessibility

Minimal.

WCAG AA.

Semua Button.

Keyboard.

Semua Dialog.

Focus Trap.

Semua Form.

aria-describedby.

---

# 27.21 Testing Strategy

Unit Test.

- Hook
- Service
- Utility

Integration Test.

- Form
- Table
- Dialog

E2E.

- Create Investigation
- Edit Investigation
- Run Investigation
- View Result
- Generate Report

---

# 27.22 Logging

Frontend hanya mengirim.

- Warning
- Error
- Performance

Tidak mengirim Sensitive Data.

---

# 27.23 Monitoring

Frontend harus mendukung.

- Error Tracking
- Performance Monitoring
- User Session Replay (Opsional)

---

# 27.24 Business Rules

FE-001

Business Logic berada pada Feature Layer.

---

FE-002

Component bersifat Reusable.

---

FE-003

Server State menggunakan TanStack Query.

---

FE-004

Global State menggunakan Zustand.

---

FE-005

Semua Request melalui Service Layer.

---

FE-006

Form menggunakan React Hook Form + Zod.

---

FE-007

Tidak boleh ada Fetch API di Component.

---

FE-008

Semua Error menggunakan Error Mapping.

---

FE-009

Seluruh Component mendukung Dark Mode.

---

FE-010

Seluruh Component memenuhi WCAG AA.

---

# 27.25 Implementation Checklist

## Page

- [ ] Menggunakan Dashboard Layout
- [ ] Responsive
- [ ] Dark Mode
- [ ] Breadcrumb
- [ ] Permission

---

## Data

- [ ] TanStack Query
- [ ] Query Key
- [ ] Cache
- [ ] Mutation
- [ ] Error Mapping

---

## UI

- [ ] Loading State
- [ ] Empty State
- [ ] Error State
- [ ] Skeleton
- [ ] Toast

---

## Form

- [ ] React Hook Form
- [ ] Zod
- [ ] Validation
- [ ] Submit Loading

---

## Component

- [ ] Reusable
- [ ] Accessible
- [ ] Responsive
- [ ] Typed

---

## Testing

- [ ] Unit Test
- [ ] Integration Test
- [ ] E2E Test

---

# 27.26 Acceptance Criteria

Frontend dianggap selesai apabila.

- Seluruh Requirement pada dokumen ini telah diimplementasikan.
- Tidak terdapat Business Logic pada Component.
- Seluruh API melalui Service Layer.
- Seluruh Hook menggunakan TanStack Query.
- Seluruh Form menggunakan React Hook Form + Zod.
- Seluruh Component memenuhi Design System.
- Seluruh halaman mendukung Responsive Layout.
- Seluruh halaman mendukung Dark Mode.
- Seluruh halaman memenuhi Accessibility WCAG AA.
- Unit Test, Integration Test, dan E2E Test lulus.

---

# End of Document