# Dashboard Layout

**Document ID** : SIOS-UI-003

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
2. Layout Structure
3. Sidebar
4. Header
5. Content Area
6. Footer
7. Responsive Layout
8. Page Container
9. Loading State
10. Empty State
11. Error State
12. Business Rules
13. ADR

---

# 1. Purpose

Dashboard Layout mendefinisikan struktur utama seluruh halaman aplikasi SIOS.

Semua halaman setelah Login harus menggunakan Layout yang sama agar pengalaman pengguna tetap konsisten.

---

# 2. Layout Structure

```text
+------------------------------------------------------------+
| Sidebar | Header                                            |
|         +--------------------------------------------------+
|         | Breadcrumb                                        |
|         +--------------------------------------------------+
|         |                                                  |
|         |                 Page Content                     |
|         |                                                  |
|         |                                                  |
|         +--------------------------------------------------+
|         | Footer                                           |
+------------------------------------------------------------+
```

Komponen utama.

- Sidebar
- Header
- Breadcrumb
- Main Content
- Footer

---

# 3. Sidebar

Sidebar berada di sisi kiri.

Berisi Navigation utama.

Menu.

- Dashboard
- Investigation
- Runtime
- Browser
- Engines
- Reports
- Settings

Sidebar mendukung.

- Collapse
- Expand
- Active Menu
- Nested Menu

Menggunakan komponen.

- Sidebar
- Scroll Area
- Separator
- Tooltip
- Button

---

# 4. Header

Header selalu berada di atas.

Berisi.

- Workspace Switcher
- Breadcrumb
- Search
- Notification
- Theme Toggle
- User Menu

Header bersifat Sticky.

Menggunakan.

- Dropdown Menu
- Avatar
- Input
- Button

---

# 5. Content Area

Content Area menampilkan halaman aktif.

Content harus.

- Responsive
- Scrollable
- Memiliki Page Header
- Memiliki Page Action

Lebar maksimal.

```text
1600px
```

Padding.

```text
24px
```

---

# 6. Footer

Footer sederhana.

Menampilkan.

- Version
- Copyright
- Environment

Footer tidak Sticky.

---

# 7. Responsive Layout

Desktop

```text
Sidebar Expanded
```

Tablet

```text
Sidebar Collapse
```

Mobile

```text
Sidebar berubah menjadi Drawer.
```

Header tetap ditampilkan pada seluruh ukuran layar.

---

# 8. Page Container

Urutan setiap halaman.

```text
Page Header

↓

Toolbar

↓

Filter

↓

Content

↓

Pagination
```

Page Header terdiri dari.

- Title
- Description
- Action Button

---

# 9. Loading State

Seluruh halaman wajib memiliki Loading State.

Menggunakan.

- Skeleton
- Spinner

Data Table menggunakan Skeleton Table.

Card menggunakan Skeleton Card.

---

# 10. Empty State

Jika tidak ada data.

Tampilkan.

- Illustration
- Title
- Description
- Primary Button

Contoh.

```text
No Investigation Found

Create your first investigation.
```

---

# 11. Error State

Jika gagal memuat data.

Tampilkan.

- Alert
- Retry Button

Error tidak boleh menampilkan Stack Trace.

---

# 12. Business Rules

LAY-001

Semua halaman menggunakan Dashboard Layout.

---

LAY-002

Sidebar selalu tersedia setelah Login.

---

LAY-003

Header selalu Sticky.

---

LAY-004

Content maksimal 1600px.

---

LAY-005

Seluruh halaman memiliki Loading State.

---

LAY-006

Seluruh halaman memiliki Empty State.

---

LAY-007

Seluruh halaman memiliki Error State.

---

LAY-008

Sidebar mendukung Collapse.

---

# 13. Architecture Decision Record

ADR-001

Single Dashboard Layout digunakan untuk seluruh halaman.

---

ADR-002

Sidebar menjadi navigasi utama aplikasi.

---

ADR-003

Header dibuat Sticky agar Action selalu mudah diakses.

---

ADR-004

Layout dibuat Responsive untuk Desktop, Tablet, dan Mobile.

---

# End of Document