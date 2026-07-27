# Authentication Implementation Guide

**Document ID** : SIOS-AUTH-004

**Version** : 1.0.0

**Status** : Draft


---

# 1. Purpose

Dokumen ini menjelaskan panduan implementasi Authentication pada frontend SIOS.

Dokumen menjadi acuan untuk:

- AI Coding Agent
- Frontend Developer
- React Engineer


Implementasi harus mengikuti:

- Next.js App Router
- TypeScript
- shadcn/ui
- Zustand
- Existing Frontend Architecture


---

# 2. Authentication Architecture


```text

Login Page

      |

      |

Login Form Component

      |

      |

useAuth Hook

      |

      |

Auth Service

      |

      |

Mock User Repository

      |

      |

Auth Store

      |

      |

User Context

      |

      |

Dashboard


```


---

# 3. Recommended Folder Structure


Implementasi menggunakan feature based architecture.


```text
src/

features/

└── auth/

    ├── components/

    │   └── login-form.tsx

    │

    ├── services/

    │   └── auth.service.ts

    │

    ├── hooks/

    │   └── use-auth.ts

    │

    ├── stores/

    │   └── auth.store.ts

    │

    ├── types/

    │   └── auth.type.ts

    │

    └── constants/

        └── mock-users.ts


```


---

# 4. Authentication Responsibility


## Login Component


Responsibility:


- Render login form.
- Handle user input.
- Display validation.
- Submit credential.


Tidak boleh:

- Menyimpan user logic.
- Melakukan permission check.


---

# Auth Service


File:

```
auth.service.ts
```


Responsibility:


- Validate credential.
- Return user profile.
- Handle authentication process.


Example:


```ts
login(
email,
password
)

```


Return:


```ts
{
user,
role,
workspace
}

```


---

# Auth Store


Menggunakan:


```
Zustand
```


Store menyimpan:


```ts
interface AuthState {

user:User | null;

role:string | null;

workspace:Workspace | null;

isAuthenticated:boolean;

login():void;

logout():void;

}

```


---

# 5. Mock Authentication


Current development menggunakan:


```
mock-users.ts
```


Example:


```ts
export const users = [

{
email:"operator@sios.local",

password:"Operator@123",

role:"Operator",

workspace:"OSINT Field Investigation"

}

]

```


---

# 6. Login Flow Implementation


```text

User Submit Form

↓

Validate Input

↓

Call auth.service

↓

Check Credential

↓

Save Auth State

↓

Save Workspace Context

↓

Redirect Dashboard


```


---

# 7. Route Protection


Protected route:


```text
/dashboard

/investigations

/runtime

/reports

/settings

```


Jika user belum login:


```
Redirect /login

```


---

# 8. Role Context


Setelah login:


System harus mengetahui:


```
Current User

Current Role

Current Workspace

Permission


```


Example:


```json
{
"user":"Operator",

"role":"Operator",

"workspace":
"OSINT Field Investigation"

}

```


---

# 9. Logout Flow


Flow:


```text

User Click Logout

↓

Clear Auth Store

↓

Clear Session

↓

Redirect Login


```


---

# 10. Error Handling


Authentication Error:


Message:


```
Invalid email or password

```


System Error:


Message:


```
Unable to login. Please try again.

```


---

# 11. Security Rules


Development:


Allowed:

```
Mock Credential
```


Production:


Required:


- Password hashing
- JWT Token
- Secure Cookie
- Refresh Token
- MFA Support


---

# 12. AI Coding Rules


AI Coding Agent wajib:


1. Membaca dokumentasi sebelum membuat code.


2. Tidak membuat folder baru tanpa alasan.


3. Mengikuti existing frontend architecture.


4. Menggunakan shadcn/ui component.


5. Menggunakan TypeScript strict mode.


6. Tidak membuat hardcoded logic di component.


7. Memisahkan:

UI

Logic

Service

State


---

# 13. Implementation Checklist


## UI

- Login page created.
- shadcn component used.
- Responsive layout.
- Error state.


## Authentication

- Mock login working.
- Session stored.
- Logout working.


## Context

- Role loaded.
- Workspace loaded.
- Dashboard receives context.


---

# 14. Future Migration


Mock authentication akan diganti:


Current:


```
auth.service.ts

↓

mock-users.ts

```


Future:


```
auth.service.ts

↓

Backend API

↓

JWT Authentication

```


Interface frontend tidak perlu berubah.


---

# End of Authentication Implementation Guide