# Frontend Architecture

**Document ID** : SIOS-UI-001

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
2. Architecture Goals
3. Technology Stack
4. Architecture Principles
5. Folder Structure
6. Layer Architecture
7. Module Architecture
8. Data Flow
9. State Management
10. Routing Strategy
11. API Layer
12. Component Layer
13. Feature Layer
14. Code Standards
15. Business Rules
16. Architecture Decision Record

---

# 1. Purpose

Dokumen ini mendefinisikan arsitektur Frontend SIOS sebagai acuan implementasi menggunakan Next.js App Router.

Seluruh halaman, komponen, service, state, dan business module harus mengikuti struktur pada dokumen ini agar pengembangan tetap konsisten dan mudah dipelihara.

---

# 2. Architecture Goals

Frontend dirancang untuk memenuhi tujuan berikut.

- Modular
- Reusable
- Scalable
- Maintainable
- Testable
- Type Safe
- Responsive
- AI Friendly

---

# 3. Technology Stack

| Layer | Technology |
|--------|------------|
|Framework|Next.js App Router|
|Language|TypeScript|
|Styling|Tailwind CSS v4|
|UI Library|shadcn/ui|
|Icons|Lucide React|
|State|Zustand|
|Server State|TanStack Query|
|Form|React Hook Form|
|Validation|Zod|

---

# 4. Architecture Principles

Frontend mengikuti prinsip berikut.

- Separation of Concerns
- Feature First
- Composition over Inheritance
- Reusable Component
- Single Responsibility
- Type Safety
- Clean Code

Business Logic tidak ditulis pada halaman (`page.tsx`).

---

# 5. Folder Structure

```text
src/
│
├── app/
│
├── components/
│   ├── ui/
│   ├── common/
│   ├── layouts/
│   └── shared/
│
├── features/
│
├── hooks/
│
├── services/
│
├── stores/
│
├── providers/
│
├── types/
│
├── lib/
│
├── config/
│
├── constants/
│
└── styles/
```

---

# 6. Layer Architecture

```text
Page

↓

Feature

↓

Service

↓

API

↓

Backend
```

Rule.

Page hanya bertugas merender Layout.

Feature berisi Business Logic.

Service menangani komunikasi API.

---

# 7. Module Architecture

Setiap fitur memiliki struktur sendiri.

Contoh.

```text
features/

investigation/

components/

hooks/

services/

schemas/

types/

utils/

constants/

index.ts
```

Setiap Feature bersifat independen.

---

# 8. Data Flow

```text
User

↓

Page

↓

Feature

↓

Service

↓

API

↓

Backend
```

Response.

```text
Backend

↓

Service

↓

TanStack Query

↓

Feature

↓

Component
```

---

# 9. State Management

Global State hanya digunakan untuk.

- Authentication
- Workspace
- Sidebar
- Theme
- Notification

Data API menggunakan TanStack Query.

Tidak diperbolehkan menyimpan Server Data pada Zustand.

---

# 10. Routing Strategy

Menggunakan App Router.

```text
app/

(auth)

(dashboard)

dashboard/

investigations/

runtime/

browser/

reports/

settings/
```

Setiap Route minimal memiliki.

```text
page.tsx

loading.tsx

error.tsx
```

Jika diperlukan.

```text
layout.tsx
```

---

# 11. API Layer

Seluruh komunikasi Backend dilakukan melalui Service.

Contoh.

```text
services/

auth.service.ts

runtime.service.ts

investigation.service.ts
```

Component tidak boleh memanggil fetch() secara langsung.

---

# 12. Component Layer

Component dibagi menjadi.

## UI Component

Reusable.

```text
components/ui
```

Contoh.

- Button
- Card
- Table
- Dialog
- Badge

---

## Common Component

Digunakan lintas fitur.

Contoh.

- Page Header
- Search Box
- Empty State
- Loading
- Breadcrumb

---

## Feature Component

Khusus satu fitur.

Contoh.

```text
features/runtime/components
```

---

# 13. Feature Layer

Setiap Feature bertanggung jawab terhadap.

- UI
- Business Logic
- Validation
- API
- Types

Feature tidak boleh bergantung pada Feature lain.

Jika digunakan bersama, pindahkan ke Shared Component.

---

# 14. Code Standards

Naming.

Component

```text
PascalCase
```

Hook

```text
camelCase
```

Store

```text
feature.store.ts
```

Service

```text
feature.service.ts
```

Type

```text
feature.type.ts
```

Schema

```text
feature.schema.ts
```

---

# 15. Business Rules

FE-001

Seluruh halaman menggunakan App Router.

---

FE-002

Business Logic berada pada Feature.

---

FE-003

API hanya diakses melalui Service Layer.

---

FE-004

UI Component harus reusable.

---

FE-005

Setiap Feature memiliki Folder sendiri.

---

FE-006

Server State menggunakan TanStack Query.

---

FE-007

Global State menggunakan Zustand.

---

FE-008

Validasi menggunakan Zod.

---

FE-009

Form menggunakan React Hook Form.

---

FE-010

Komponen UI menggunakan shadcn/ui.

---

# 16. Architecture Decision Record

ADR-001

Feature First dipilih agar setiap modul independen.

---

ADR-002

TanStack Query digunakan untuk mengelola Server State.

---

ADR-003

Zustand digunakan hanya untuk Global State.

---

ADR-004

Service Layer menjadi satu-satunya akses ke Backend API.

---

ADR-005

shadcn/ui dipilih sebagai dasar Design System.

---

# End of Document