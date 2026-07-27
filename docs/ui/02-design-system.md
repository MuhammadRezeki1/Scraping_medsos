# Design System

**Document ID** : SIOS-UI-002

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
2. Design Principles
3. Theme
4. Color System
5. Typography
6. Spacing
7. Border Radius
8. Shadow
9. Iconography
10. Layout
11. Component Standards
12. Motion
13. Accessibility
14. Business Rules
15. ADR

---

# 1. Purpose

Dokumen ini mendefinisikan Design System yang digunakan oleh seluruh halaman SIOS.

Seluruh UI harus menggunakan token, komponen, dan aturan yang sama agar konsisten dan mudah dipelihara.

---

# 2. Design Principles

SIOS menggunakan prinsip.

- Simple
- Modern
- Enterprise
- Data First
- Consistent
- Accessible

Fokus utama dashboard adalah menyajikan informasi, bukan dekorasi.

---

# 3. Theme

SIOS mendukung.

- Light Mode
- Dark Mode

Theme menggunakan next-themes.

Semua warna harus berasal dari CSS Variables.

Tidak diperbolehkan menggunakan warna hardcoded.

---

# 4. Color System

## Primary

Digunakan untuk.

- Primary Button
- Active Menu
- Link
- Focus

---

## Secondary

Digunakan untuk.

- Secondary Button
- Badge
- Supporting Element

---

## Success

Digunakan untuk.

- Success Alert
- Success Badge
- Completed Status

---

## Warning

Digunakan untuk.

- Warning Alert
- Pending Status

---

## Destructive

Digunakan untuk.

- Delete
- Error
- Critical Alert

---

## Muted

Digunakan untuk.

- Secondary Text
- Disabled State
- Placeholder

---

## Border

Digunakan untuk.

- Card
- Table
- Input
- Dialog

---

## Background

Digunakan untuk.

- Page
- Sidebar
- Card
- Popover

---

# 5. Typography

Menggunakan.

```text
Geist Sans
```

Fallback.

```text
Inter

System UI
```

Hierarchy.

| Element | Weight |
|----------|--------|
|Display|Bold|
|H1|Bold|
|H2|Semibold|
|H3|Semibold|
|Body|Regular|
|Caption|Regular|

---

# 6. Spacing

Menggunakan 8px Grid System.

```text
4

8

12

16

24

32

40

48

64

96
```

Tidak diperbolehkan menggunakan spacing acak.

---

# 7. Border Radius

Standar.

| Component | Radius |
|------------|--------|
|Button|md|
|Card|xl|
|Dialog|xl|
|Input|md|
|Badge|full|

Mengikuti default shadcn/ui.

---

# 8. Shadow

Level.

None

SM

MD

LG

XL

Shadow hanya digunakan untuk.

- Dialog
- Popover
- Dropdown
- Floating Card

Card biasa menggunakan Border.

---

# 9. Iconography

Menggunakan.

```text
Lucide React
```

Tidak menggunakan Icon Library lain.

Ukuran.

16

18

20

24

---

# 10. Layout

Desktop.

```text
Sidebar

+

Header

+

Content
```

Content maksimal.

```text
1600px
```

Padding.

```text
24px
```

---

# 11. Component Standards

Komponen menggunakan shadcn/ui.

Standar.

- Button
- Card
- Table
- Input
- Select
- Dialog
- Sheet
- Tabs
- Badge
- Tooltip
- Dropdown Menu
- Alert
- Skeleton
- Scroll Area

Custom Component.

- Page Header
- KPI Card
- Data Table
- Status Badge
- Search Filter
- Empty State
- Loading State

---

# 12. Motion

Durasi.

Fast

```text
150ms
```

Normal

```text
200ms
```

Slow

```text
300ms
```

Gunakan Motion seperlunya.

Tidak menggunakan animasi berlebihan.

---

# 13. Accessibility

Minimal memenuhi WCAG AA.

Semua komponen harus memiliki.

- Keyboard Navigation
- Focus State
- Visible Hover
- Screen Reader Support
- Contrast yang cukup

---

# 14. Business Rules

DS-001

Gunakan Design Token.

---

DS-002

Tidak menggunakan warna hardcoded.

---

DS-003

Komponen berasal dari shadcn/ui.

---

DS-004

Icon menggunakan Lucide.

---

DS-005

Spacing mengikuti 8px Grid.

---

DS-006

Typography mengikuti Design System.

---

DS-007

Seluruh halaman mendukung Dark Mode.

---

DS-008

Komponen baru harus reusable.

---

# 15. Architecture Decision Record

ADR-001

shadcn/ui dipilih sebagai dasar Component Library.

---

ADR-002

Tailwind CSS digunakan sebagai Styling Framework.

---

ADR-003

CSS Variables digunakan untuk Theme.

---

ADR-004

Lucide dipilih sebagai Icon Library.

---

ADR-005

8px Grid digunakan untuk menjaga konsistensi Layout.

---

# End of Document