# Engine Integration Architecture

**Document ID** : SIOS-ARCH-009

**Version** : 1.0.0

**Status** : Draft


---

# Revision History


| Version | Date | Description |
|---|---|---|
|1.0.0|YYYY-MM-DD|Initial Engine Integration Architecture|


---

# 1. Purpose


Dokumen ini menjelaskan arsitektur integrasi Engine SIOS dengan sistem eksternal.

Engine Integration memungkinkan sistem lain menggunakan kemampuan Engine SIOS secara aman melalui mekanisme:

- Engine Identifier
- Integration Client
- Credential Authentication
- Permission Scope
- API Gateway
- Audit Logging


---

# 2. Scope


Dokumen ini mencakup:


- Engine Registry
- Engine ID Management
- External Client Registration
- Credential Generation
- Engine Access Permission
- API Authentication
- Engine Execution Flow
- Security Requirement


Tidak termasuk:


- Implementasi Engine Runtime
- Logic scraping
- AI Model Development


---

# 3. Architecture Overview


```text

External System

        |

        |

Integration Credential

        |

        |

SIOS API Gateway

        |

        |

Authentication Service

        |

        |

Engine Access Control

        |

        |

Engine Registry

        |

        |

Engine Runtime


```


---

# 4. Engine Registry


Engine Registry adalah pusat informasi seluruh Engine yang tersedia pada SIOS.


Setiap Engine memiliki:


| Attribute | Description |
|-|-|
|Engine ID|Unique identifier engine|
|Engine Name|Nama engine|
|Version|Versi engine|
|Status|Active/Inactive|
|Type|Collector/Processor/AI Engine|
|Runtime|Environment engine berjalan|


Example:


```json
{
"engineId":"ENG-TW-001",

"name":"Twitter Collector Engine",

"version":"1.0.0",

"status":"Active",

"type":"Collector"

}
```


---

# 5. Engine ID Management


## Definition


Engine ID adalah identifier unik untuk setiap Engine pada SIOS.


Example:


```
ENG-TW-001
```


Engine ID digunakan untuk:


- Referensi Engine
- API Request
- Integration Mapping
- Audit Tracking


---

# 6. Engine ID Access


Engine ID dapat dilihat oleh:


|Role|Access|
|-|-|
|Administrator|Full Access|
|Operator|Limited Access|
|Owner|View Summary|
|Analyst|No Direct Access|
|Viewer|No Access|


---

# 7. External Integration Client


External System yang ingin menggunakan Engine SIOS harus melakukan registrasi.


Contoh:


```
External Intelligence Platform

↓

Integration Registration

↓

Generate Credential

↓

Engine Access Granted

```


---

# 8. Integration Credential


Credential digunakan untuk autentikasi sistem eksternal.


Credential terdiri dari:


```
Client ID

Client Secret

Access Scope

Expiration

Status

```


Example:


```json
{
"clientId":"sios-ext-001",

"clientSecret":"********",

"scope":[

"engine.execute",

"engine.status"

]

}
```


---

# 9. Credential Lifecycle


## Create


Administrator membuat integration credential.


Flow:


```
Create Integration

↓

Select Engine

↓

Assign Permission

↓

Generate Credential

↓

Save

```


---

## Rotate


Credential dapat diperbarui:


```
Old Credential

↓

Generate New Credential

↓

Deactivate Old Credential

```


---

## Revoke


Jika credential tidak digunakan:


```
Credential

↓

Revoke

↓

Access Disabled

```


---

# 10. Engine Permission Scope


Access tidak hanya berdasarkan Engine ID.


Setiap credential memiliki permission scope.


Example:


```json
{
"scope":[

"engine.read",

"engine.execute",

"engine.result.read"

]

}
```


Permission:


|Permission|Description|
|-|-|
|engine.read|Melihat informasi engine|
|engine.status|Melihat status engine|
|engine.execute|Menjalankan engine|
|engine.result.read|Mengambil hasil execution|


---

# 11. API Authentication Flow


```text

External System

↓

Send Client Credential

↓

SIOS Authentication Service

↓

Validate Credential

↓

Check Permission Scope

↓

Allow Engine Access

↓

Execute Request


```


---

# 12. Engine Execution Flow


Example:


External System menjalankan Engine:


```
POST /api/engine/run

```


Request:


```json
{
"engineId":"ENG-TW-001",

"target":"example-user"

}
```


Process:


```
Receive Request

↓

Validate Client

↓

Validate Engine Permission

↓

Create Execution Task

↓

Send To Runtime

↓

Return Execution ID

```


Response:


```json
{
"executionId":"EXEC-001",

"status":"Running"

}
```


---

# 13. Security Requirement


Credential wajib:


- Tidak disimpan plaintext.
- Memiliki expiration.
- Memiliki permission scope.
- Dapat direvoke.


Secret hanya ditampilkan sekali saat generate.


Example:


```
Client Secret:

sk_xxxxxxxxx

Copy now.

Cannot be viewed again.

```


---

# 14. Database Concept


## Integration Client


|Field|Description|
|-|-|
|id|Primary Key|
|client_id|Public Identifier|
|secret_hash|Encrypted Secret|
|name|Integration Name|
|status|Active/Revoked|
|created_by|Administrator|


---

## Engine Access Permission


|Field|Description|
|-|-|
|client_id|Integration Client|
|engine_id|Target Engine|
|scope|Allowed Action|


---

# 15. Audit Logging


Semua akses Engine harus tercatat.


Audit Event:


|Event|Description|
|-|-|
|Credential Created|Credential dibuat|
|Credential Used|Credential digunakan|
|Engine Executed|Engine dijalankan|
|Credential Revoked|Credential dinonaktifkan|


Example:


```json
{
"user":"admin",

"event":"engine.execute",

"engineId":"ENG-TW-001",

"time":"2026-01-01"

}
```


---

# 16. UI Requirement


Menu:


```
Settings

└── Integrations

    └── Engine Access

```


Administrator dapat:


- View Engine ID
- Create Integration
- Generate Credential
- Assign Scope
- Revoke Credential


---

# 17. Permission Requirement


Required Permission:


```
engine.integration.manage

engine.credential.create

engine.credential.revoke

engine.access.manage

```


---

# 18. Business Rules


BR-ENGINE-001


Setiap Engine harus memiliki Engine ID unik.


---


BR-ENGINE-002


External system tidak boleh mengakses Engine tanpa credential valid.


---


BR-ENGINE-003


Credential hanya dapat dibuat oleh Administrator.


---


BR-ENGINE-004


Engine access harus memiliki permission scope.


---


BR-ENGINE-005


Semua Engine execution harus tercatat pada Audit Log.


---

# 19. Acceptance Criteria


- Administrator dapat membuat Engine Integration.
- System menghasilkan Client Credential.
- External System dapat melakukan authentication.
- Engine permission dapat dibatasi.
- Engine ID dapat digunakan sebagai reference.
- Credential dapat direvoke.
- Semua aktivitas tercatat.


---

# 20. Future Enhancement


- OAuth2 Client Credential Flow
- API Key Management
- Webhook Integration
- Engine Marketplace
- Multi Tenant Engine Sharing
- Rate Limiting


---

# End Of Engine Integration Architecture