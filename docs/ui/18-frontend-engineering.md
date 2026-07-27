# Frontend Engineering Guidelines

## Purpose

Dokumen ini menjadi standar implementasi Frontend SIOS.

Seluruh fitur wajib mengikuti struktur, arsitektur, konvensi penamaan, dan pola implementasi yang ditetapkan agar kode konsisten, mudah dipelihara, scalable, dan mudah dipahami oleh Developer maupun AI Coding Agent.

---

# Technology Stack

- Next.js (App Router)
- React
- TypeScript
- Tailwind CSS v4
- shadcn/ui
- Radix UI
- TanStack Query
- Zustand
- React Hook Form
- Zod
- Axios
- Lucide Icons

---

# Folder Structure

```text
src/

app/
components/
features/
services/
hooks/
stores/
lib/
types/
utils/
constants/
styles/
```

---

# Feature Structure

```text
features/

investigation/
runtime/
browser/
engine/
scheduler/
monitoring/
alert/
report/
user/
role/
settings/
```

Setiap Feature memiliki struktur.

```text
components/
hooks/
services/
schemas/
types/
store/
utils/
```

---

# Routing

Menggunakan Next.js App Router.

```text
app/

dashboard/

investigation/

runtime/

browser/

engine/

scheduler/

monitoring/

alert/

report/

settings/
```

---

# State Management

## Server State

Menggunakan.

TanStack Query.

Digunakan untuk.

- API
- Cache
- Pagination
- Mutation

---

## Client State

Menggunakan.

Zustand.

Digunakan untuk.

- Sidebar
- Theme
- Filter
- Selected Item
- Wizard Step

---

# Form Standard

Semua Form menggunakan.

- React Hook Form
- Zod Validation

Validation dilakukan sebelum Request API.

---

# API Layer

Struktur.

```text
services/

api.ts

investigation.service.ts

runtime.service.ts

engine.service.ts
```

Component tidak boleh memanggil Axios secara langsung.

---

# Data Fetching

Semua Request menggunakan.

TanStack Query.

Gunakan.

- useQuery
- useMutation
- invalidateQueries

Hindari fetch manual.

---

# Error Handling

Semua Request harus menangani.

- Loading
- Empty
- Error
- Success

Gunakan Error Boundary untuk Error yang tidak dapat dipulihkan.

---

# Authentication

Frontend menggunakan.

- Access Token
- Refresh Token
- Protected Route

Permission diperiksa pada.

- Route
- Menu
- Button
- Action

Backend tetap menjadi sumber validasi utama.

---

# Component Standard

Gunakan Shared Components.

Dilarang membuat komponen baru apabila fungsi yang sama sudah tersedia.

---

# Styling

Gunakan.

- Tailwind CSS
- Design Token
- CSS Variables

Dilarang menggunakan Inline Style.

---

# Icons

Seluruh Icon menggunakan.

Lucide React.

---

# Responsive

Breakpoint.

```text
sm
md
lg
xl
2xl
```

Mobile First.

---

# Accessibility

Minimal memenuhi WCAG AA.

- Keyboard Navigation
- Screen Reader
- Focus Indicator
- Contrast Ratio

---

# Performance

Gunakan.

- React Lazy
- Dynamic Import
- Virtualization
- Memoization
- Image Optimization

Target.

Initial Page < 2 detik.

---

# Code Convention

Gunakan.

PascalCase.

```text
InvestigationCard.tsx
```

camelCase.

```text
fetchInvestigation()
```

CONSTANT_CASE.

```text
DEFAULT_PAGE_SIZE
```

---

# Naming Convention

Component.

```text
UserCard
```

Hook.

```text
useUser()
```

Store.

```text
useUserStore()
```

Service.

```text
user.service.ts
```

Schema.

```text
user.schema.ts
```

Type.

```text
user.type.ts
```

---

# Testing

Minimal.

- Unit Test
- Integration Test

Critical Flow.

- Login
- Investigation
- Scheduler
- Report

---

# Logging

Frontend hanya mencatat.

- Error
- Warning

Console.log tidak boleh digunakan pada Production.

---

# Security

Jangan menyimpan.

- Password
- Secret
- API Key

di Frontend.

Seluruh Input wajib divalidasi.

---

# AI Coding Guidelines

AI harus.

- Menggunakan Shared Components.
- Tidak membuat komponen duplikat.
- Mengikuti Folder Structure.
- Menggunakan TanStack Query.
- Menggunakan React Hook Form.
- Menggunakan Zod.
- Menggunakan TypeScript Strict Mode.
- Menggunakan Design System.
- Menghasilkan kode yang reusable.

---

# Definition of Done

Sebuah fitur dianggap selesai apabila.

- UI selesai.
- Responsive.
- Dark Mode.
- Validation berjalan.
- API terintegrasi.
- Loading tersedia.
- Empty State tersedia.
- Error State tersedia.
- Permission diterapkan.
- Accessibility memenuhi WCAG AA.
- Tidak terdapat Error TypeScript.
- Tidak terdapat Warning ESLint.

---

# Frontend Engineering Summary

Dokumen ini menjadi acuan utama seluruh implementasi Frontend SIOS agar konsisten, scalable, mudah dipelihara, dan siap dikembangkan oleh Developer maupun AI Coding Agent.

---

# End of Frontend Engineering Guidelines