# Role & Permission Module

## Purpose

Role & Permission Module merupakan pusat otorisasi (Authorization) pada SIOS.

Modul ini digunakan untuk mengelola Role, Permission, Module Access, Resource Access, serta Assignment Role kepada User.

Authentication dikelola oleh Authentication Service.

Role & Permission hanya menentukan hak akses pengguna terhadap fitur dan data dalam sistem.

---

# Route

```text
/roles
```

Detail.

```text
/roles/[id]
```

Permission.

```text
/permissions
```

---

# User Story

Sebagai Administrator,

Saya ingin membuat Role baru.

Sehingga hak akses dapat disesuaikan dengan kebutuhan organisasi.

---

Sebagai Administrator,

Saya ingin mengatur Permission setiap Module.

Sehingga pengguna hanya dapat mengakses fitur yang diizinkan.

---

Sebagai Administrator,

Saya ingin memberikan Role kepada User.

Sehingga User memperoleh akses sesuai tanggung jawabnya.

---

# Dashboard Layout

```text
+-----------------------------------------------------------------------+
| Role & Permission Header                                              |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Search | Module | Permission | Create Role                          |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Statistics Cards                                                      |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Role List                                                             |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Permission Matrix                                                     |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Role Assignment                                                       |
+-----------------------------------------------------------------------+
```

---

# Role Statistics

Menampilkan.

- Total Role
- System Role
- Custom Role
- Active Assignment

---

# Role List

## Columns

| Column | Description |
|---------|-------------|
|Role|Role Name|
|Description|Description|
|Users|Assigned User|
|Type|System / Custom|
|Status|Active|
|Action|Menu|

---

# Default Roles

- Super Administrator
- Administrator
- Operator
- Analyst
- Viewer

Default Role tidak dapat dihapus.

---

# Permission Matrix

Permission menggunakan aksi berikut.

- View
- Create
- Update
- Delete
- Execute
- Export
- Import
- Approve
- Manage

---

## Module Access

Permission dapat diberikan pada.

- Dashboard
- Investigation
- Runtime
- Browser
- Engine
- Scheduler
- Monitoring
- Alert
- Report
- User
- Role
- Settings

---

# Resource Permission

Setiap Module mendukung.

- All Resources
- Own Resources
- Assigned Resources
- No Access

---

# Create Role

Field.

- Role Name
- Description
- Clone Existing Role
- Permission Matrix

Administrator dapat membuat Role dari template Role yang sudah ada.

---

# Role Assignment

Role dapat diberikan kepada.

- User
- Group *(opsional untuk pengembangan berikutnya)*

Setiap User minimal memiliki satu Role.

User dapat memiliki lebih dari satu Role apabila kebijakan organisasi mengizinkan.

---

# Actions

Per Role.

- View
- Edit
- Clone
- Assign User
- Export
- Delete

Bulk Action.

- Export
- Delete

---

# API Mapping

```http
GET /roles

GET /roles/{id}

POST /roles

PUT /roles/{id}

DELETE /roles/{id}

GET /permissions

PUT /roles/{id}/permissions

POST /roles/{id}/assign
```

---

# Query Keys

```text
role-list

role-detail

permission-list

permission-matrix

role-assignment
```

---

# Business Rules

RBAC-001

Role Name harus unik.

---

RBAC-002

System Role tidak dapat dihapus.

---

RBAC-003

Minimal terdapat satu Super Administrator.

---

RBAC-004

Permission berlaku setelah User Login kembali atau Token diperbarui.

---

RBAC-005

Permission diperiksa pada Backend dan Frontend.

---

RBAC-006

Seluruh perubahan Role dan Permission dicatat pada Audit Log.

---

# Permission Matrix

| Feature | Administrator | Super Administrator |
|----------|:-------------:|:-------------------:|
| View Role | ✅ | ✅ |
| Create Role | ✅ | ✅ |
| Edit Role | ✅ | ✅ |
| Delete Custom Role | ✅ | ✅ |
| Delete System Role | ❌ | ❌ |
| Assign Role | ✅ | ✅ |
| Manage Permission | ❌ | ✅ |

---

# Performance Requirements

Target.

- Initial Load < 2 detik
- Permission Update < 1 detik
- Role Assignment < 2 detik

---

# Accessibility

Minimal memenuhi WCAG AA.

Mendukung.

- Keyboard Navigation
- Screen Reader
- Focus Indicator
- High Contrast

---

# Acceptance Criteria

- Role dapat dibuat.
- Permission dapat diatur.
- Role dapat diberikan kepada User.
- Permission Matrix berjalan.
- Responsive.
- Dark Mode.

---

# Module Summary

## Scope

Role & Permission Module mencakup.

- Role Management
- Permission Matrix
- Module Access
- Resource Permission
- Role Assignment
- System Roles
- Custom Roles

Role & Permission Module menjadi pusat Authorization pada seluruh SIOS.

---

# End of Role & Permission Module