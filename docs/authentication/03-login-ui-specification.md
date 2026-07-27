# Login UI Specification

**Document ID** : SIOS-AUTH-003

**Version** : 1.0.0

**Status** : Draft


---

# 1. Purpose

Dokumen ini mendefinisikan spesifikasi User Interface untuk halaman Login SIOS.

Login menggunakan design system yang sama dengan seluruh aplikasi:

- shadcn/ui
- Tailwind CSS
- Radix UI
- Existing SIOS Design Token


Tujuan:

- Memberikan pengalaman login yang konsisten.
- Mendukung Authentication Flow.
- Menampilkan feedback yang jelas kepada user.


---

# 2. Route


Login Page:


```
/login
```


Redirect setelah berhasil:


```
/dashboard
```


---

# 3. UI Framework


Required Components:


| Component | Usage |
|-|-|
|Card|Login Container|
|Input|Email dan Password|
|Button|Submit Action|
|Label|Form Label|
|Form|Validation Wrapper|
|Alert|Error Message|
|Separator|Visual Divider|


---

# 4. Page Layout


## Desktop


```text

+------------------------------------------------+

|                                                |

|                 SIOS LOGO                      |

|                                                |

|             Welcome Back                       |

|      Sign in to continue to SIOS               |

|                                                |

|   +----------------------------------------+   |

|   | Email                                  |   |

|   | [____________________________]         |   |

|   |                                        |   |

|   | Password                               |   |

|   | [____________________________]         |   |

|   |                                        |   |

|   |          [ Sign In ]                    |   |

|   +----------------------------------------+   |

|                                                |

+------------------------------------------------+

```


---

# 5. Component Tree


```text
LoginPage

├── LoginCard

│

├── Logo

│

├── Heading

│

├── LoginForm

│

│   ├── EmailField

│   │

│   ├── PasswordField

│   │

│   ├── ErrorAlert

│   │

│   └── SubmitButton

│

└── Footer

```


---

# 6. Form Specification


## Email Field


Type:

```
email
```


Required:

```
true
```


Validation:


```
Must be valid email format
```


Example:


```
operator@sios.local
```


---

## Password Field


Type:

```
password
```


Required:

```
true
```


Minimum length:


```
8 characters
```


---

# 7. User Interaction Flow


```text

User Open Login Page

↓

Input Email

↓

Input Password

↓

Click Sign In

↓

Validate Form

↓

Authenticate User

↓

Create Session

↓

Redirect Dashboard


```


---

# 8. Component State


## Default State


Form aktif.


Button:


```
Sign In
```


---

## Loading State


Saat authentication berjalan:


Button:


```
Signing In...
```


Behavior:


- Button disabled.
- Input disabled.
- Show loading indicator.


---

## Success State


Authentication berhasil.


Action:


```
Redirect /dashboard
```


---

## Error State


Jika credential salah:


Display:


```
Invalid email or password.
```


Behavior:


- Form tetap terbuka.
- User dapat mencoba kembali.


---

# 9. Validation Rules


## Empty Field


Message:


```
Email is required.

Password is required.
```


---

## Invalid Email


Message:


```
Please enter a valid email address.
```


---

## Invalid Credential


Message:


```
Invalid email or password.
```


---

# 10. Responsive Behavior


## Desktop


Layout:


```
Centered Card
```


---

## Tablet


Card width menyesuaikan viewport.


---

## Mobile


Requirement:


- Full width card.
- Padding 16px.
- Input height minimum 44px.
- Button full width.


---

# 11. Accessibility


Login wajib memenuhi:


## Keyboard Navigation


Support:


- Tab navigation.
- Enter submit.


---

## Focus State


Semua input wajib memiliki:


- Visible focus ring.
- Keyboard indicator.


---

## Screen Reader


Required:


- Label pada setiap input.
- Error message menggunakan aria-live.


---

# 12. Dark Mode


Login harus mendukung:


```
Light Mode

Dark Mode
```


Menggunakan SIOS Design Token.


---

# 13. Security UX


Password:


- Tidak ditampilkan plaintext.
- Browser autocomplete mengikuti security policy.


Error:


Tidak boleh memberikan informasi:


```
Email tidak ditemukan
```

atau


```
Password salah
```


Gunakan:


```
Invalid email or password
```


---

# 14. Loading Experience


Tidak boleh terjadi:


- Blank screen.
- Frozen button.


Gunakan:


- Spinner.
- Disabled state.
- Feedback text.


---

# 15. Acceptance Criteria


- Login page menggunakan shadcn/ui.
- Form validation berjalan.
- Error state tersedia.
- Loading state tersedia.
- Responsive pada mobile.
- Dark mode tersedia.
- Keyboard accessible.
- Successful login redirect ke dashboard.


---

# End of Login UI Specification