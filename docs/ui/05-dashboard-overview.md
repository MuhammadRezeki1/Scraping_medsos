# Dashboard Overview

**Document ID** : SIOS-UI-005

**Version** : 1.0.0

**Status** : Draft

---

# Revision History

| Version | Date | Description |
|----------|------|-------------|
|1.0.0|YYYY-MM-DD|Initial Dashboard Specification|

---

# Table of Contents

1. Purpose
2. Route
3. User Goals
4. Layout
5. Sections
6. Components
7. API Integration
8. Loading State
9. Empty State
10. Error State
11. Responsive Behavior
12. Permissions
13. Acceptance Criteria
14. Future Enhancements

---

# 1. Purpose

Dashboard Overview merupakan halaman pertama setelah pengguna berhasil login.

Halaman ini memberikan ringkasan kondisi sistem secara real-time sehingga pengguna dapat memahami status platform tanpa harus membuka halaman lain.

Dashboard harus dapat dipahami dalam waktu kurang dari 30 detik.

---

# 2. Route

```text
/dashboard
```

Page Structure.

```text
app

└── (dashboard)

    └── dashboard

        ├── page.tsx

        ├── loading.tsx

        ├── error.tsx
```

---

# 3. User Goals

Setelah membuka Dashboard pengguna harus dapat mengetahui.

- Jumlah Investigation aktif
- Runtime yang sedang berjalan
- Browser yang sedang digunakan
- Status Queue
- Aktivitas terbaru
- Ringkasan kesehatan platform

---

# 4. Layout

```text
---------------------------------------------------------

Header

---------------------------------------------------------

Breadcrumb

---------------------------------------------------------

KPI Cards

---------------------------------------------------------

Investigation Chart

---------------------------------------------------------

Runtime Status | Browser Status

---------------------------------------------------------

Queue Status | Recent Activity

---------------------------------------------------------
```

Layout menggunakan Grid Responsive.

Desktop

```text
4 Columns
```

Tablet

```text
2 Columns
```

Mobile

```text
1 Column
```

---

# 5. Sections

## 5.1 KPI Cards

Menampilkan informasi utama.

- Total Investigation
- Active Runtime
- Active Browser
- Success Rate

Setiap Card dapat diklik untuk membuka halaman terkait.

---

## 5.2 Investigation Trend

Menampilkan grafik.

Default.

7 Hari terakhir.

Filter.

- 7 Hari
- 30 Hari
- 90 Hari

Menggunakan Area Chart.

---

## 5.3 Runtime Status

Menampilkan.

- Total Runtime
- Running
- Busy
- Idle
- Failed

Menggunakan Badge dan Progress.

---

## 5.4 Browser Status

Menampilkan.

- Active Browser
- Leased Browser
- Available Browser
- Offline Browser

---

## 5.5 Queue Status

Menampilkan.

- Waiting Job
- Running Job
- Failed Job

Jika Queue terlalu panjang tampilkan Warning.

---

## 5.6 Recent Activity

Menampilkan aktivitas terakhir.

Contoh.

- Investigation dibuat
- Runtime dimulai
- Engine dijalankan
- Browser gagal
- Report selesai

Maksimal 20 aktivitas.

---

# 6. Components

Komponen yang digunakan.

| Component | Source |
|------------|--------|
|Card|shadcn/ui|
|Button|shadcn/ui|
|Badge|shadcn/ui|
|Separator|shadcn/ui|
|Skeleton|shadcn/ui|
|Tooltip|shadcn/ui|
|Scroll Area|shadcn/ui|

Custom Component.

```text
KPICard

ChartCard

StatusCard

ActivityTimeline

QueueCard
```

---

# 7. API Integration

Dashboard menggunakan endpoint berikut.

```text
GET /dashboard/summary

GET /dashboard/runtime

GET /dashboard/browser

GET /dashboard/activity

GET /dashboard/chart
```

Seluruh Request menggunakan TanStack Query.

Refetch otomatis setiap 30 detik.

---

# 8. Loading State

Saat Loading.

Tampilkan.

- Skeleton KPI
- Skeleton Chart
- Skeleton Table

Header tetap ditampilkan.

Sidebar tetap dapat digunakan.

---

# 9. Empty State

Jika belum ada data.

Tampilkan.

Icon

↓

Title

↓

Description

↓

Create Investigation Button

Pesan.

```text
No investigation found.

Create your first investigation to start collecting data.
```

---

# 10. Error State

Jika API gagal.

Tampilkan.

- Alert
- Retry Button

Pesan Error tidak menampilkan Detail Internal.

---

# 11. Responsive Behavior

Desktop.

Sidebar Expanded.

Grid 4 Kolom.

---

Tablet.

Sidebar Collapse.

Grid 2 Kolom.

---

Mobile.

Sidebar Drawer.

Grid 1 Kolom.

Chart menggunakan Full Width.

---

# 12. Permissions

| Role | Access |
|------|--------|
|Owner|Full|
|Administrator|Full|
|Operator|Full|
|Analyst|View|
|Viewer|View|

Semua Role dapat melihat Dashboard.

Hanya Owner dan Administrator yang dapat melihat informasi konfigurasi sistem.

---

# 13. Acceptance Criteria

Dashboard berhasil apabila.

- Halaman dimuat kurang dari 2 detik.
- KPI tampil dengan benar.
- Data diperbarui otomatis.
- Layout responsif.
- Loading State tersedia.
- Empty State tersedia.
- Error State tersedia.
- Seluruh Card dapat diklik.
- Navigasi berfungsi.
- Dark Mode didukung.

---

# 14. Future Enhancements

Dashboard akan mendukung.

- AI Summary
- AI Insight
- Notification Center
- Widget Customization
- Saved Dashboard
- Export Dashboard
- Real-Time Monitoring

---

# End of Document