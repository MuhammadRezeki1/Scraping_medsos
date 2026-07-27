# Dashboard Context Architecture

**Document ID** : SIOS-UI-019

**Version** : 1.0.0

**Status** : Draft


---

# 1. Purpose

Dokumen ini mendefinisikan arsitektur Dashboard Context SIOS.

Dashboard SIOS tidak hanya menampilkan data statis, tetapi menyesuaikan berdasarkan:

- Current User
- User Role
- Active Workspace
- Permission
- Dashboard Configuration


Tujuan:

- Memberikan dashboard yang relevan untuk setiap user.
- Memastikan data sesuai workspace.
- Mengontrol visibility widget berdasarkan role.
- Menjadi acuan implementasi frontend dan backend.


---

# 2. Dashboard Context Concept


Dashboard Context terdiri dari:


```text

Authentication

        |

        |

User Identity

        |

        |

Role

        |

        |

Workspace

        |

        |

Dashboard Configuration

        |

        |

Dashboard Widgets

        |

        |

Business Data


```


---

# 3. Relationship


## User


User adalah identitas pengguna sistem.


User memiliki:


```
id

name

email

role

workspace

permission

```


---

## Role


Role menentukan:

- Responsibility
- Dashboard Type
- Available Feature
- Widget Visibility


Role tidak menentukan data.


Contoh:


```
Operator

Analyst

Administrator

Owner

Viewer

```


---

## Workspace


Workspace menentukan:

- Data scope
- Investigation scope
- Operational context


Contoh:


```
Primary Intel Operation

Cyber Intelligence Hub

OSINT Field Investigation

```


---

# 4. Dashboard Loading Flow


Ketika user membuka dashboard:


```text

Open Dashboard

↓

Check Authentication

↓

Get Current User

↓

Get Role

↓

Get Active Workspace

↓

Load Dashboard Configuration

↓

Load Visible Widgets

↓

Fetch Dashboard Data

↓

Render Dashboard


```


---

# 5. Role Based Dashboard


Dashboard menyesuaikan dengan tanggung jawab user.


---

# 5.1 Owner Dashboard


Purpose:


Executive monitoring.


Responsibility:


- Melihat performa organisasi.
- Monitoring aktivitas keseluruhan.
- Pengambilan keputusan.


Dashboard:


```
Executive Dashboard
```


Widgets:


|Widget|Visibility|
|-|-|
|Total Investigation|Visible|
|Operational Performance|Visible|
|User Activity|Visible|
|AI Usage|Visible|
|System Usage|Visible|
|Cost Monitoring|Visible|


---

# 5.2 Administrator Dashboard


Purpose:


System management.


Responsibility:


- Mengelola user.
- Mengelola konfigurasi.
- Monitoring sistem.


Dashboard:


```
System Dashboard
```


Widgets:


|Widget|Visibility|
|-|-|
|System Health|Visible|
|Runtime Status|Visible|
|Browser Status|Visible|
|Engine Status|Visible|
|Security Event|Visible|
|User Activity|Visible|


---

# 5.3 Operator Dashboard


Purpose:


Operational execution.


Responsibility:


- Menjalankan Investigation.
- Monitoring collection.
- Mengelola runtime.


Dashboard:


```
Operational Dashboard
```


Widgets:


|Widget|Visibility|
|-|-|
|Active Investigation|Visible|
|Running Runtime|Visible|
|Browser Status|Visible|
|Engine Status|Visible|
|Queue Status|Visible|
|Collection Progress|Visible|


---

# 5.4 Analyst Dashboard


Purpose:


Intelligence analysis.


Responsibility:


- Analisis data.
- Membuat insight.
- Membuat report.


Dashboard:


```
Analysis Dashboard
```


Widgets:


|Widget|Visibility|
|-|-|
|Collected Data|Visible|
|AI Analysis Result|Visible|
|Sentiment Overview|Visible|
|Trend Analysis|Visible|
|Report Summary|Visible|


---

# 5.5 Viewer Dashboard


Purpose:


Read only monitoring.


Responsibility:


- Melihat informasi.
- Monitoring laporan.


Dashboard:


```
Summary Dashboard
```


Widgets:


|Widget|Visibility|
|-|-|
|Summary KPI|Visible|
|Report Summary|Visible|
|Public Chart|Visible|


---

# 6. Workspace Context


Workspace menentukan data yang ditampilkan.


Example:


User:


```
Operator User
```


Role:


```
Operator
```


Workspace:


```
OSINT Field Investigation
```


Dashboard:


```
Operational Dashboard

Data Scope:

OSINT Investigation Only

```


---

# 7. Workspace Switching Behavior


Ketika user mengganti workspace:


System harus:


1. Update active workspace.
2. Refresh dashboard configuration.
3. Clear previous dashboard cache.
4. Fetch workspace data baru.
5. Update navigation context.


Flow:


```text

Select Workspace

↓

Update Workspace Context

↓

Invalidate Query Cache

↓

Fetch Dashboard Data

↓

Render New Dashboard


```


---

# 8. Frontend Architecture


Recommended structure:


```text
src/

features/

dashboard/

├── components/

│

├── widgets/

│

├── hooks/

│

├── services/

│

└── types/


stores/

└── workspace.store.ts


```


---

# 9. Workspace State


Menggunakan:


```
Zustand
```


State:


```ts
interface WorkspaceState {


activeWorkspaceId:string;


activeWorkspaceName:string;


setWorkspace(id:string):void;


}

```


---

# 10. Dashboard Query


Dashboard tidak boleh menggunakan hardcoded data.


Incorrect:


```ts
const total = 48;

```


Correct:


```ts
useDashboard(
workspaceId
)

```


---

# 11. API Requirement


Dashboard API:


```
GET /dashboard
```


Parameter:


```
workspaceId

```


Example:


```
GET /dashboard?workspaceId=osint-field

```


Response:


```json
{

"workspace":

"OSINT Field Investigation",


"role":

"Operator",


"widgets":[


{

"name":"active-investigation",

"value":24

}


]


}

```


---

# 12. Widget Configuration


Setiap widget memiliki:


```
Widget ID

Name

Allowed Role

Workspace Scope

Permission

Position

```


Example:


```json
{

"id":"active-runtime",

"allowedRole":[

"Operator",

"Administrator"

],

"workspaceRequired":true

}

```


---

# 13. Permission Relationship


Role menentukan:

```
What user can see

```


Permission menentukan:


```
What user can do

```


Example:


Operator:


Can view:

```
Runtime Status

```


Can action:


```
Run Investigation

Stop Runtime

```


---

# 14. Business Rules


DBR-001


User hanya dapat mengakses workspace yang diberikan.


---


DBR-002


Dashboard harus mengikuti active workspace.


---


DBR-003


Widget harus mengikuti role permission.


---


DBR-004


Dashboard tidak boleh menggunakan data hardcoded.


---


DBR-005


Workspace switching harus memperbarui seluruh dashboard context.


---

# 15. Error Handling


Jika workspace gagal dimuat:


Display:


```
Unable to load workspace context

```


Action:


```
Retry

```


---

Jika user tidak memiliki dashboard permission:


Display:


```
Access Restricted

```


---

# 16. Acceptance Criteria


- Dashboard berubah sesuai workspace.
- Dashboard sesuai role.
- Widget sesuai permission.
- Data tidak bercampur antar workspace.
- Workspace switch berjalan.
- State tersimpan secara global.
- API mendukung workspace context.


---

# 17. Future Enhancement


- Custom Dashboard Builder.
- Drag and Drop Widget.
- User Personalized Dashboard.
- AI Recommended Widget.
- Dashboard Sharing.
- Dashboard Template.


---

# End of Dashboard Context Architecture