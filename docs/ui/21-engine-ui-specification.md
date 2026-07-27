# Engine UI Specification

Document ID: SIOS-UI-021

Version: 1.0.0

Status: Draft


---

# 1. Purpose

Dokumen ini menjelaskan rancangan UI dan behavior Engine Module SIOS.

Engine Module digunakan untuk:

- Mengelola engine yang tersedia
- Monitoring engine health
- Menghubungkan external integration
- Mengatur engine permission
- Menjalankan engine sesuai role


---

# 2. Route

```
/engines
```


---

# 3. Role Overview


| Role | Purpose |
|-|-|
| Owner | Melihat performa engine |
| Administrator | Mengelola engine system |
| Operator | Menggunakan engine |
| Analyst | Melihat hasil processing |
| Viewer | Tidak memiliki akses |


---

# 4. Owner View


## Purpose

Executive engine overview.


## Display


Cards:

- Total Engine
- Active Engine
- Usage Summary
- Performance


Table:

|Engine|Status|Usage|
|-|-|-|
|Collector A|Active|High|


## Actions

Allowed:

```
engine.view
```


No configuration action.


---

# 5. Administrator View


## Purpose

Engine Management.


## Layout


```
Engine Dashboard

↓

Engine Registry

↓

Integration

↓

Credential Management

```


## Components


Engine Table:


Columns:

- Engine Name
- Engine ID
- Type
- Version
- Status
- Runtime
- Action


Actions:


- View
- Edit
- Enable
- Disable
- Configure
- Copy Engine ID


Permission:


```
engine.view

engine.configure

engine.enable

engine.disable

engine.integration.manage

```


---

# 6. Operator View


## Purpose

Operational Engine Usage.


Display:


Available Engine:


```
Twitter Collector

Facebook Collector

AI Analyzer

```


Information:


- Engine Status
- Availability
- Version


Actions:


```
engine.view

engine.select
```


Tidak boleh:


- Configure
- Disable
- Delete


---

# 7. Analyst View


## Purpose

Processing Result.


Display:


- Engine Result
- Processing Status
- AI Output
- Analysis Data


Permission:


```
engine.view

ai.result.view

```


Read Only.


---

# 8. Viewer View


No Engine Management.


Display:


```
No Access
```


---

# 9. Administrator Integration UI


Route:


```
/settings/integrations/engine
```


Layout:


```
Engine Integration


Integration Name

Selected Engine

Engine ID

Credential

Scope

Status

Action

```


Action:


- Create Credential
- Copy Engine ID
- Revoke Credential


---

# 10. Security Requirement


Credential:

- Never display again after creation
- Can be revoked
- Has scope permission


---

# 11. UI State


Loading:

- Skeleton Table
- Skeleton Card


Empty:


```
No Engine Available
```


Error:


```
Failed Loading Engine

Retry
```


---

# End Document