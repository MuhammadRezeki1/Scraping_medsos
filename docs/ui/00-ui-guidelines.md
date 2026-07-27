# UI Development Guidelines

**Document ID** : SIOS-UI-000

**Version** : 1.0.0

**Status** : Draft

---

# 1. Purpose

Dokumen ini menjadi pedoman pengembangan Frontend SIOS menggunakan Next.js, TypeScript, Tailwind CSS v4, dan shadcn/ui.

Seluruh halaman, komponen, dan fitur harus mengikuti standar pada dokumen ini agar implementasi tetap konsisten, mudah dipelihara, dan mudah dikembangkan.

---

# 2. Technology Stack

Frontend menggunakan teknologi berikut.

| Layer | Technology |
|---------|------------|
|Framework|Next.js App Router|
|Language|TypeScript|
|Styling|Tailwind CSS v4|
|Component Library|shadcn/ui|
|Icons|Lucide React|
|State Management|Zustand|
|Data Fetching|TanStack Query|
|Form|React Hook Form|
|Validation|Zod|
|Theme|next-themes|

---

# 3. UI Principles

Seluruh halaman harus mengikuti prinsip berikut.

- Clean
- Consistent
- Responsive
- Accessible
- Reusable
- Minimal
- Fast
- Scalable

---

# 4. Design Philosophy

SIOS menggunakan gaya modern enterprise dashboard.

Karakteristik.

- Banyak whitespace
- Border halus
- Radius medium
- Shadow ringan
- Typography jelas
- Fokus pada data
- Tidak menggunakan dekorasi berlebihan

Dashboard harus mudah dibaca dalam waktu kurang dari 5 detik.

---

# 5. Folder Structure

```text
src/

app/

components/

features/

hooks/

services/

stores/

providers/

types/

lib/

styles/

config/

constants/

```

Penjelasan.

| Folder | Purpose |
|---------|----------|
|app|Next.js App Router|
|components|Reusable UI Component|
|features|Business Module|
|hooks|Custom Hook|
|services|API Service|
|stores|Global State|
|providers|React Provider|
|types|TypeScript Types|
|lib|Utilities|
|styles|Global Style|
|config|Application Config|
|constants|Constant Value|

---

# 6. Component Rules

Komponen dibagi menjadi dua kategori.

## Shared Component

Komponen umum.

Contoh.

- Button
- Card
- Dialog
- Table
- Badge
- Avatar

Disimpan pada.

```text
components/ui
```

---

## Feature Component

Komponen khusus fitur.

Contoh.

```text
features/investigation/components
```

Komponen tidak boleh digunakan lintas Feature.

---

# 7. Naming Convention

Component

```text
PascalCase
```

Contoh.

```text
InvestigationCard.tsx
```

Hook

```text
camelCase
```

Contoh.

```text
useInvestigation.ts
```

Store

```text
investigation.store.ts
```

API

```text
investigation.service.ts
```

Type

```text
investigation.type.ts
```

---

# 8. Routing Convention

Menggunakan App Router.

```text
/dashboard

/investigations

/runtime

/engines

/browser

/reports

/settings
```

Setiap Route memiliki.

- page.tsx
- loading.tsx
- error.tsx

Jika diperlukan.

- layout.tsx

---

# 9. State Management

Global State hanya digunakan untuk.

- Authentication
- Workspace
- Theme
- Sidebar
- Notification

Business Data menggunakan TanStack Query.

---

# 10. Data Fetching

Seluruh Request API melalui Service Layer.

Contoh.

```text
services/

investigation.service.ts

runtime.service.ts
```

Component tidak boleh memanggil fetch() secara langsung.

---

# 11. Styling Rules

Menggunakan Tailwind Utility.

Tidak diperbolehkan.

- Inline CSS
- CSS Module
- Styled Component

Global Style hanya untuk.

- Typography
- Theme
- Animation
- Scrollbar

---

# 12. Responsive Breakpoint

| Device | Width |
|----------|---------|
|Mobile|<768px|
|Tablet|768px|
|Laptop|1024px|
|Desktop|1280px|
|Large Desktop|1536px|

---

# 13. Loading State

Seluruh halaman wajib memiliki.

- Skeleton
- Spinner
- Progress Indicator

Tidak diperbolehkan halaman kosong saat Loading.

---

# 14. Empty State

Setiap halaman wajib memiliki Empty State.

Isi minimal.

- Icon
- Title
- Description
- Primary Action

---

# 15. Error State

Error harus menggunakan Alert Component.

Tidak boleh menampilkan Error bawaan Browser.

---

# 16. Permission

UI mengikuti Role.

- Owner
- Admin
- Operator
- Analyst
- Viewer

Menu disembunyikan berdasarkan Permission.

---

# 17. Accessibility

Minimal mengikuti WCAG AA.

- Keyboard Navigation
- Focus State
- Contrast
- Screen Reader Friendly

---

# 18. Business Rules

UI-001

Seluruh halaman menggunakan App Router.

---

UI-002

Seluruh komponen menggunakan TypeScript.

---

UI-003

Seluruh Form menggunakan React Hook Form.

---

UI-004

Seluruh Validasi menggunakan Zod.

---

UI-005

Seluruh API melalui Service Layer.

---

UI-006

Business Logic tidak ditulis pada UI Component.

---

UI-007

Komponen dibuat reusable.

---

UI-008

Dashboard wajib Responsive.

---

# End of Document