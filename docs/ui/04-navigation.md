# Navigation Architecture

**Document ID** : SIOS-UI-004

**Version** : 1.0.0

**Status** : Draft

---

# Revision History

| Version | Date | Description |
|----------|------|-------------|
|1.0.0|YYYY-MM-DD|Initial Draft|

---

# Table of Contents

1. Purpose
2. Navigation Principles
3. Navigation Structure
4. Sidebar Menu
5. Header Navigation
6. Breadcrumb
7. Search
8. User Menu
9. Permission
10. Mobile Navigation
11. Business Rules
12. ADR

---

# 1. Purpose

Dokumen ini mendefinisikan struktur navigasi utama aplikasi SIOS agar seluruh halaman memiliki pengalaman penggunaan yang konsisten.

Navigasi harus sederhana, mudah dipelajari, dan mampu menangani pertumbuhan fitur di masa depan.

---

# 2. Navigation Principles

Navigasi mengikuti prinsip berikut.

- Simple
- Predictable
- Consistent
- Minimal Click
- Scalable
- Permission Based

Pengguna harus dapat mencapai halaman utama dalam maksimal tiga klik.

---

# 3. Navigation Structure

```text
Dashboard
│
├── Dashboard
│
├── Investigation
│
├── Runtime
│
├── Browser
│
├── Engines
│
├── Reports
│
└── Settings
```

Seluruh halaman menggunakan Sidebar sebagai navigasi utama.

---

# 4. Sidebar Menu

| Menu | Route | Icon |
|-------|-------|------|
|Dashboard|/dashboard|LayoutDashboard|
|Investigation|/investigations|Search|
|Runtime|/runtime|Activity|
|Browser|/browser|Monitor|
|Engines|/engines|Boxes|
|Reports|/reports|FileText|
|Settings|/settings|Settings|

Sidebar mendukung.

- Active State
- Collapse
- Expand
- Tooltip
- Scroll

Menu aktif harus memiliki indikator visual yang jelas.

---

# 5. Header Navigation

Header menampilkan.

- Workspace Switcher
- Global Search
- Notification
- Theme Toggle
- User Menu

Header selalu terlihat saat pengguna melakukan scroll.

---

# 6. Breadcrumb

Semua halaman selain Dashboard wajib memiliki Breadcrumb.

Contoh.

```text
Dashboard

↓

Investigation

↓

Detail Investigation
```

Breadcrumb digunakan untuk memudahkan navigasi kembali.

---

# 7. Global Search

Global Search digunakan untuk mencari.

- Investigation
- Browser
- Runtime
- Engine
- Report

Hasil pencarian ditampilkan secara langsung (autocomplete) jika memungkinkan.

---

# 8. User Menu

User Menu berisi.

- Profile
- Workspace
- Preferences
- Theme
- Logout

Menu ditampilkan melalui Dropdown.

---

# 9. Permission

Navigasi mengikuti Role pengguna.

| Role | Access |
|------|--------|
|Owner|Semua Menu|
|Administrator|Semua kecuali Workspace Owner Settings|
|Operator|Dashboard, Investigation, Runtime, Browser|
|Analyst|Dashboard, Investigation, Reports|
|Viewer|Dashboard, Reports|

Menu yang tidak memiliki izin tidak ditampilkan.

---

# 10. Mobile Navigation

Pada Mobile.

Sidebar berubah menjadi Drawer.

Header tetap menampilkan.

- Menu Button
- Search
- Notification
- User Menu

Navigation harus dapat dioperasikan menggunakan satu tangan.

---

# 11. Business Rules

NAV-001

Sidebar menjadi navigasi utama aplikasi.

---

NAV-002

Menu mengikuti Permission pengguna.

---

NAV-003

Header selalu Sticky.

---

NAV-004

Semua halaman selain Dashboard memiliki Breadcrumb.

---

NAV-005

Navigation harus mendukung Desktop, Tablet, dan Mobile.

---

NAV-006

Ikon menggunakan Lucide React.

---

NAV-007

Route harus konsisten dengan struktur App Router.

---

# 12. Architecture Decision Record

ADR-001

Sidebar dipilih sebagai navigasi utama.

---

ADR-002

Navigasi berbasis Role untuk meningkatkan keamanan dan pengalaman pengguna.

---

ADR-003

Header dibuat Sticky agar fungsi penting selalu mudah diakses.

---

ADR-004

Global Search disediakan untuk mempercepat akses ke data.

---

# End of Document