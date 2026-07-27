# User Management Module

## Purpose

User Management Module merupakan pusat pengelolaan seluruh pengguna SIOS.

Modul ini digunakan untuk mengelola akun pengguna, status akun, profil, organisasi, sesi login, serta lifecycle pengguna tanpa mengatur Role dan Permission.

Role & Permission dikelola melalui Role & Permission Module.

---

# Route

```text
/user
```

Detail.

```text
/user/[id]
```

Profile.

```text
/profile
```

---

# User Story

Sebagai Administrator,

Saya ingin mengelola seluruh pengguna.

Sehingga saya dapat mengontrol siapa yang dapat menggunakan sistem.

---

Sebagai Administrator,

Saya ingin mengundang pengguna baru.

Sehingga mereka dapat bergabung ke organisasi.

---

Sebagai User,

Saya ingin memperbarui profil saya.

Sehingga informasi akun selalu terbaru.

---

# Dashboard Layout

```text
+-----------------------------------------------------------------------+
| User Management Header                                                |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Search | Status | Department | Create User | Invite User             |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Statistics Cards                                                      |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| User Directory                                                        |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Active Sessions                                                       |
+-----------------------------------------------------------------------+
```

---

# User Statistics

Menampilkan.

- Total User
- Active
- Inactive
- Pending Invitation
- Locked
- Suspended

---

# User Directory

## Columns

| Column | Description |
|---------|-------------|
|Avatar|Profile Photo|
|Name|Full Name|
|Email|Email|
|Department|Department|
|Status|Badge|
|Last Login|Datetime|
|Action|Menu|

---

# User Status

- Pending
- Active
- Inactive
- Suspended
- Locked

---

# Create User

Field.

- Full Name
- Email
- Username
- Department
- Job Title
- Phone Number

Administrator dapat mengirim Invitation Email setelah User dibuat.

---

# User Profile

Field.

- Avatar
- Full Name
- Email
- Username
- Phone
- Department
- Job Title
- Time Zone
- Language

User dapat mengubah profil sendiri.

Email hanya dapat diubah melalui proses verifikasi.

---

# Invitation

Status.

- Pending
- Accepted
- Expired
- Revoked

Administrator dapat.

- Resend Invitation
- Revoke Invitation

---

# User Session

Menampilkan.

- Device
- Browser
- Operating System
- IP Address
- Login Time
- Last Activity

Action.

- Terminate Session
- Logout All Devices

---

# Account Lifecycle

```text
Invited

↓

Pending

↓

Active

↓

Inactive

↓

Suspended

↓

Archived
```

---

# Actions

Per User.

- View
- Edit
- Activate
- Suspend
- Unlock
- Reset Password
- Send Invitation
- Delete

Bulk Action.

- Activate
- Suspend
- Delete

---

# API Mapping

```http
GET /users

GET /users/{id}

POST /users

PUT /users/{id}

DELETE /users/{id}

POST /users/{id}/invite

POST /users/{id}/activate

POST /users/{id}/suspend

POST /users/{id}/unlock

POST /users/{id}/reset-password

GET /users/{id}/sessions

DELETE /users/{id}/sessions
```

---

# Query Keys

```text
user-list

user-detail

user-statistics

user-session

user-profile
```

---

# Business Rules

USR-001

Email harus unik.

---

USR-002

Username harus unik.

---

USR-003

User yang dihapus tidak dapat Login.

---

USR-004

Invitation memiliki masa berlaku.

---

USR-005

Password tidak dapat dilihat oleh Administrator.

---

USR-006

Seluruh aktivitas User dicatat pada Audit Log.

---

# Permission Matrix

| Feature | User | Administrator |
|----------|:----:|:-------------:|
| View Own Profile | ✅ | ✅ |
| Edit Own Profile | ✅ | ✅ |
| View User List | ❌ | ✅ |
| Create User | ❌ | ✅ |
| Invite User | ❌ | ✅ |
| Suspend User | ❌ | ✅ |
| Reset Password | ❌ | ✅ |
| Delete User | ❌ | ✅ |
| View Sessions | ❌ | ✅ |
| Terminate Session | ❌ | ✅ |

---

# Performance Requirements

Target.

- Initial Load < 2 detik
- User Search < 300 ms
- Invitation < 5 detik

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

- User dapat dibuat.
- Invitation berjalan.
- Profile dapat diperbarui.
- Session dapat dikelola.
- Responsive.
- Dark Mode.

---

# Module Summary

## Scope

User Management Module mencakup.

- User Directory
- User Profile
- Invitation
- User Session
- Account Lifecycle
- User Activation
- Password Reset

Role dan Permission tidak termasuk dalam modul ini.

---

# End of User Management Module