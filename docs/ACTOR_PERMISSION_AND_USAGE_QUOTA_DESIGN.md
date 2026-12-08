# Actor Permission and Usage Quota Design

Status: **proposed design**  
Scope: O.M.E.G.A / SIOS actor runtime  
Audience: Product, Backend, Frontend, QA, DevOps, and Security

## 1. Purpose

Dokumen ini mendefinisikan rancangan pemberian akses actor dan pembatasan pemakaian
credit per user. Administrator dapat menentukan actor yang boleh digunakan oleh
setiap user, menetapkan limit credit, serta melihat pemakaian dan sisa credit.
Ketika akses actor dicabut atau credit tidak mencukupi, actor tidak boleh dijalankan
dari UI, API credential, scheduler, maupun proses internal lainnya.

Istilah **credit** atau **usage unit** digunakan agar tidak rancu dengan JWT access
token, API key, dan token input/output model AI. Jika kelak biaya berasal dari token
AI aktual, pola reservation dan ledger dalam dokumen ini tetap dapat digunakan.

## 2. Goals

- Administrator dapat memberikan akses actor per user dan workspace.
- Administrator dapat menetapkan limit credit periodik atau lifetime.
- Semua jalur eksekusi actor menggunakan pemeriksaan akses dan kuota yang sama.
- Sistem menolak eksekusi ketika actor tidak diizinkan atau credit tidak cukup.
- Request paralel tidak dapat melampaui limit credit.
- Retry internal tidak menyebabkan double charge.
- Semua perubahan saldo dapat diaudit melalui immutable usage ledger.
- Scheduler berhenti secara terkontrol ketika kuota pemiliknya habis.
- API credential ditagihkan kepada user yang eksplisit, bukan otomatis kepada admin
  yang membuat credential.

## 3. Actors

| Actor | Responsibility |
| --- | --- |
| Administrator | Mengatur user, actor grant, limit, pricing, adjustment, dan melihat usage. |
| User/Analyst | Melihat actor yang tersedia, menjalankan actor, dan melihat usage sendiri. |
| External API Client | Menjalankan actor menggunakan engine credential dan actor scope. |
| Scheduler | Menjalankan actor otomatis atas nama pemilik schedule. |
| Actor Worker | Mendispatch request ke engine upstream dan memproses hasil. |
| Usage Reset Worker | Membuka periode quota baru secara idempotent. |
| Audit/Monitoring Operator | Melihat ledger, anomali, dan histori perubahan. |

## 4. Use Case Diagram

> Mermaid belum memiliki notasi use case UML native. Diagram berikut memakai
> `flowchart` dengan system boundary dan bentuk use case agar tetap dapat dirender
> langsung di Markdown.

```mermaid
flowchart LR
    admin[Administrator]
    user[User / Analyst]
    api[External API Client]
    scheduler[Scheduler]
    resetWorker[Usage Reset Worker]
    auditor[Audit / Monitoring Operator]

    subgraph omega[O.M.E.G.A Actor Access and Usage Quota]
        UC1([Kelola user])
        UC2([Pilih actor yang diizinkan])
        UC3([Tetapkan limit dan periode credit])
        UC4([Atur harga actor])
        UC5([Tambah atau kurangi credit secara manual])
        UC6([Lihat usage seluruh user])
        UC7([Lihat actor yang tersedia])
        UC8([Jalankan actor])
        UC9([Lihat usage sendiri])
        UC10([Validasi RBAC])
        UC11([Validasi actor grant])
        UC12([Estimasi biaya])
        UC13([Reserve credit])
        UC14([Antrekan engine job])
        UC15([Settle pemakaian])
        UC16([Release reservation])
        UC17([Jalankan actor terjadwal])
        UC18([Jalankan actor via API credential])
        UC19([Reset periode quota])
        UC20([Lihat immutable usage ledger])
        UC21([Pause scheduler karena quota habis])
        UC22([Audit perubahan konfigurasi])
        UC23([Batalkan job])
    end

    admin --> UC1
    admin --> UC2
    admin --> UC3
    admin --> UC4
    admin --> UC5
    admin --> UC6
    admin --> UC20

    user --> UC7
    user --> UC8
    user --> UC9
    user --> UC23

    api --> UC18
    scheduler --> UC17
    resetWorker --> UC19
    auditor --> UC20

    UC2 -. includes .-> UC22
    UC3 -. includes .-> UC22
    UC4 -. includes .-> UC22
    UC5 -. includes .-> UC22

    UC8 -. includes .-> UC10
    UC8 -. includes .-> UC11
    UC8 -. includes .-> UC12
    UC8 -. includes .-> UC13
    UC8 -. includes .-> UC14

    UC17 -. includes .-> UC8
    UC17 -. extends on insufficient quota .-> UC21
    UC18 -. includes .-> UC11
    UC18 -. includes .-> UC8

    UC14 -. completed or accepted .-> UC15
    UC14 -. failed before dispatch .-> UC16
    UC23 -. before dispatch .-> UC16
```

## 5. Use Case Specifications

### UC-01 - Configure user actor access

**Primary actor:** Administrator  
**Preconditions:** Administrator aktif, berada pada workspace yang benar, dan
memiliki `user.manage` serta permission pengelolaan actor quota.  
**Trigger:** Administrator membuka detail user.

Main flow:

1. Sistem menampilkan daftar actor dari shared actor catalog.
2. Sistem menampilkan actor grant dan quota user saat ini.
3. Administrator mengaktifkan atau menonaktifkan actor.
4. Administrator menetapkan limit, jenis periode, dan tanggal periode.
5. Backend memvalidasi bahwa platform dan actor ID ada di catalog.
6. Backend menyimpan konfigurasi dalam transaksi.
7. Backend mencatat audit log berisi nilai sebelum dan sesudah perubahan.
8. UI memuat ulang detail user dan menampilkan konfigurasi terbaru.

Alternative flow:

- Actor ID tidak valid: request ditolak dengan `ACTOR_NOT_REGISTERED`.
- User bukan anggota workspace: request ditolak dengan `USER_NOT_IN_WORKSPACE`.
- Administrator kehilangan permission: request ditolak dengan HTTP 403.
- Update bersamaan: optimistic version mismatch menghasilkan HTTP 409.

**Postconditions:** Actor grant dan quota aktif menjadi sumber kebenaran untuk
semua eksekusi berikutnya.

### UC-02 - Execute an actor

**Primary actor:** User/Analyst  
**Supporting actors:** Actor Worker, engine upstream  
**Preconditions:** User aktif, anggota workspace, dan investigation siap atau
sedang berjalan.  
**Trigger:** User memilih actor dan menekan `Jalankan Actor`.

Main flow:

1. Backend memvalidasi autentikasi, workspace, dan RBAC.
2. Backend memastikan user memiliki grant aktif untuk actor.
3. Backend memvalidasi input actor.
4. Backend menghitung estimasi biaya berdasarkan pricing version aktif.
5. Backend melakukan atomic reservation.
6. Backend membuat `EngineJob`, ledger `RESERVE`, dan outbox event dalam satu
   transaksi database.
7. Outbox publisher mengirim job ke queue.
8. Worker menerima job dan melakukan dispatch ke engine upstream.
9. Setelah upstream menerima dispatch, reservation diubah menjadi pemakaian
   melalui ledger `SETTLE`.
10. Worker memproses status dan hasil sampai terminal.
11. User dapat melihat status, hasil, dan pemakaian credit.

Alternative flow:

- Actor tidak diizinkan: HTTP 403 `ACTOR_NOT_ALLOWED`.
- Quota nonaktif: HTTP 403 `USAGE_ACCOUNT_DISABLED`.
- Credit tidak cukup: HTTP 429 `USAGE_QUOTA_EXHAUSTED`.
- Queue publish gagal sebelum dispatch: outbox melakukan retry; jika job
  dibatalkan permanen, reservation di-release.
- Upstream gagal setelah menerima dispatch: job gagal tetapi credit tetap settle.
- Duplicate request/idempotency key: sistem mengembalikan job yang sama tanpa
  reservation baru.
- User membatalkan sebelum dispatch: reservation di-release.
- User membatalkan setelah dispatch: job dibatalkan tetapi credit tetap charged.

**Postconditions:** Setiap eksekusi mempunyai job owner, pricing snapshot,
reservation/settlement, dan audit trail yang dapat direkonsiliasi.

### UC-03 - Execute via scheduler

**Primary actor:** Scheduler  
**Billing subject:** User pemilik scheduler atau service account yang ditetapkan.

1. Scheduler membentuk logical request ID yang stabil.
2. Sistem menjalankan pipeline otorisasi dan quota yang sama dengan eksekusi manual.
3. Jika berhasil, job masuk queue dan diproses normal.
4. Jika quota habis, execution ditandai `QUOTA_EXHAUSTED` dan scheduler masuk
   `PAUSED_QUOTA_EXHAUSTED`.
5. Sistem mengirim notifikasi dan tidak melakukan retry agresif.
6. Setelah quota tersedia dan scheduler di-resume, eksekusi dapat berjalan kembali.

### UC-04 - Execute via API credential

**Primary actor:** External API Client  
**Preconditions:** Credential aktif, belum expired/revoked, memiliki action scope,
actor scope, `ownerUserId`, dan `billToUserId`.

1. Backend memverifikasi client ID dan secret.
2. Backend memverifikasi platform dan actor scope.
3. Backend mengambil `billToUserId` sebagai quota subject.
4. Backend memeriksa membership, actor grant, dan quota subject tersebut.
5. Eksekusi dilanjutkan melalui pipeline reservation yang sama.

### UC-05 - Reset quota period

**Primary actor:** Usage Reset Worker

1. Worker mencari usage account yang periodenya telah berakhir.
2. Worker membuat periode berikutnya berdasarkan timezone `Asia/Jakarta`.
3. Worker tidak mengubah atau menghapus ledger periode lama.
4. Worker membuat account period baru atau menggeser period secara atomik.
5. Operasi memakai idempotency key agar aman ketika worker berjalan ulang.

## 6. Activity Diagrams

### 6.1 Administrator configuration activity

```mermaid
flowchart TD
    A([Start]) --> B[Administrator membuka User Management]
    B --> C[Backend memvalidasi user.manage dan workspace]
    C --> D{Authorized?}
    D -- No --> E[Return 403 Forbidden]
    E --> Z([End])
    D -- Yes --> F[Ambil user, actor catalog, grants, quota, dan usage]
    F --> G[UI menampilkan actor matrix dan quota form]
    G --> H[Administrator mengubah grants atau quota]
    H --> I[Submit konfigurasi dengan version]
    I --> J{User anggota workspace?}
    J -- No --> K[Return USER_NOT_IN_WORKSPACE]
    K --> G
    J -- Yes --> L{Semua actor valid?}
    L -- No --> M[Return ACTOR_NOT_REGISTERED]
    M --> G
    L -- Yes --> N{Version masih sama?}
    N -- No --> O[Return 409 CONFIG_VERSION_CONFLICT]
    O --> F
    N -- Yes --> P[Begin database transaction]
    P --> Q[Upsert UserActorGrant]
    Q --> R[Upsert UserUsagePolicy or account]
    R --> S[Write audit log before and after]
    S --> T[Commit]
    T --> U[Invalidate cache and refresh UI]
    U --> V[Show updated access and remaining credit]
    V --> Z
```

### 6.2 Actor execution and usage lifecycle activity

```mermaid
flowchart TD
    A([Execution request]) --> B[Resolve principal, workspace, and billToUserId]
    B --> C{Authenticated and active?}
    C -- No --> C1[Return 401 Unauthorized]
    C1 --> END([End])
    C -- Yes --> D{Workspace membership valid?}
    D -- No --> D1[Return 403 WORKSPACE_ACCESS_DENIED]
    D1 --> END
    D -- Yes --> E{Has engine.execute permission?}
    E -- No --> E1[Return 403 MISSING_PERMISSION]
    E1 --> END
    E -- Yes --> F{Actor registered?}
    F -- No --> F1[Return 400 ACTOR_NOT_REGISTERED]
    F1 --> END
    F -- Yes --> G{Active actor grant exists?}
    G -- No --> G1[Return 403 ACTOR_NOT_ALLOWED]
    G1 --> END
    G -- Yes --> H[Validate and normalize actor input]
    H --> I{Input valid?}
    I -- No --> I1[Return 400 VALIDATION_ERROR]
    I1 --> END
    I -- Yes --> J[Load active pricing version]
    J --> K[Calculate estimated units]
    K --> L[Begin transaction and lock usage account]
    L --> M{Duplicate idempotency key?}
    M -- Yes --> M1[Return existing EngineJob]
    M1 --> END
    M -- No --> N{Account enabled and period active?}
    N -- No --> N1[Rollback and return USAGE_ACCOUNT_DISABLED]
    N1 --> END
    N -- Yes --> O{Remaining units >= estimate?}
    O -- No --> O1[Rollback and return 429 USAGE_QUOTA_EXHAUSTED]
    O1 --> P{Request source is scheduler?}
    P -- Yes --> P1[Pause scheduler and notify owner]
    P -- No --> END
    P1 --> END
    O -- Yes --> Q[Increment reservedUnits]
    Q --> R[Create EngineJob with owner and pricing snapshot]
    R --> S[Append RESERVE ledger entry]
    S --> T[Create queue outbox event]
    T --> U[Commit transaction]
    U --> V[Outbox publishes job]
    V --> W{Published successfully?}
    W -- No, retryable --> W1[Keep reservation and retry outbox]
    W1 --> V
    W -- No, permanent or cancelled --> X[Atomic RELEASE reservation]
    X --> X1[Append RELEASE ledger and fail or cancel job]
    X1 --> END
    W -- Yes --> Y[Worker receives message]
    Y --> Y1{Job already terminal or dispatched?}
    Y1 -- Yes --> Y2[Return idempotently without new charge]
    Y2 --> END
    Y1 -- No --> AA[Dispatch to upstream actor]
    AA --> AB{Upstream accepted dispatch?}
    AB -- No --> AC{Internal retry available?}
    AC -- Yes --> AA
    AC -- No --> AD[Mark job failed]
    AD --> AE[Atomic RELEASE reservation]
    AE --> END
    AB -- Yes --> AF[Atomic SETTLE reservation]
    AF --> AG[Decrement reservedUnits and increment usedUnits]
    AG --> AH[Append SETTLE ledger with same billing key]
    AH --> AI[Poll status and fetch result]
    AI --> AJ{Cancelled by user?}
    AJ -- Yes --> AK[Cancel upstream and mark CANCELLED]
    AK --> END
    AJ -- No --> AL{Terminal status?}
    AL -- No --> AI
    AL -- Completed --> AM[Persist result and ingest dataset]
    AL -- Failed --> AN[Persist failure and diagnostic]
    AM --> AO[Record audit and usage metadata]
    AN --> AO
    AO --> END
```

### 6.3 Quota period reset activity

```mermaid
flowchart TD
    A([Scheduled reset starts]) --> B[Find accounts with expired period]
    B --> C{Account found?}
    C -- No --> Z([End])
    C -- Yes --> D[Begin transaction and lock account]
    D --> E{Reset idempotency key already exists?}
    E -- Yes --> F[Rollback or no-op]
    F --> H[Continue next account]
    E -- No --> G[Close current period snapshot]
    G --> I[Create next period in Asia/Jakarta timezone]
    I --> J[Set usedUnits and reservedUnits to zero for new period]
    J --> K[Append PERIOD_OPENED ledger or audit event]
    K --> L[Commit]
    L --> H
    H --> C
```

## 7. Sequence Diagrams

### 7.1 Configure grants and quota

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Administrator
    participant Web as Next.js Web
    participant API as NestJS API
    participant Auth as Permission Guard
    participant Catalog as Actor Catalog
    participant Usage as Actor Usage Service
    participant DB as PostgreSQL / Prisma
    participant Audit as Audit Service

    Admin->>Web: Open user detail
    Web->>API: GET /users/{userId}/actor-access
    API->>Auth: Validate JWT, workspace, user.manage
    alt Not authorized
        Auth-->>API: Forbidden
        API-->>Web: 403 MISSING_PERMISSION
    else Authorized
        Auth-->>API: Authenticated principal
        par Load actor catalog
            API->>Catalog: get all registered actors
            Catalog-->>API: platforms and actor definitions
        and Load user grants and usage
            API->>Usage: getUserAccessSummary(workspaceId, userId)
            Usage->>DB: SELECT grants, quota, account, usage
            DB-->>Usage: Access and usage data
            Usage-->>API: Actor access summary
        end
        API-->>Web: Actor matrix, limit, used, reserved, remaining
        Web-->>Admin: Render configuration

        Admin->>Web: Save grants and quota
        Web->>API: PUT /users/{userId}/actor-access
        API->>Auth: Validate management permission
        API->>Catalog: Validate platform and actor IDs
        Catalog-->>API: Valid actor IDs
        API->>DB: BEGIN transaction
        API->>DB: Verify user membership and configuration version
        API->>DB: UPSERT UserActorGrant records
        API->>DB: UPSERT UserUsagePolicy / account
        API->>Audit: Record before and after values
        Audit->>DB: INSERT AuditLog
        API->>DB: COMMIT
        API-->>Web: Updated access summary
        Web-->>Admin: Show saved configuration
    end
```

### 7.2 Manual actor execution with atomic reservation

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Web as Next.js Web
    participant API as Engine Controller
    participant Guard as Auth, Workspace, Permission Guards
    participant Engine as Engine Service
    participant Usage as Actor Usage Service
    participant DB as PostgreSQL / Prisma
    participant Outbox as Transactional Outbox

    User->>Web: Select actor and submit parameters
    Web->>API: POST /engines/{platform}/crawl + Idempotency-Key
    API->>Guard: Validate JWT, workspace, engine.execute
    alt Authentication or permission invalid
        Guard-->>API: Reject
        API-->>Web: 401 or 403
        Web-->>User: Show access error
    else Base authorization valid
        Guard-->>API: Authenticated user
        API->>Engine: crawl(context, platform, input)
        Engine->>Engine: Validate actor and normalize input
        Engine->>Usage: authorizeAndReserve(context, actor, params, idempotencyKey)
        Usage->>DB: BEGIN transaction
        Usage->>DB: SELECT actor grant and pricing
        alt Actor grant missing or disabled
            DB-->>Usage: No active grant
            Usage->>DB: ROLLBACK
            Usage-->>Engine: ACTOR_NOT_ALLOWED
            Engine-->>API: Forbidden
            API-->>Web: 403 ACTOR_NOT_ALLOWED
            Web-->>User: Actor tidak diizinkan
        else Actor allowed
            DB-->>Usage: Active grant and pricing version
            Usage->>DB: Lock current UserUsageAccount row
            Usage->>DB: Check idempotency key
            alt Existing logical request
                DB-->>Usage: Existing reservation and EngineJob
                Usage->>DB: ROLLBACK or no-op
                Usage-->>Engine: Existing EngineJob
                Engine-->>API: Existing job response
                API-->>Web: 200 existing job
            else New request and quota insufficient
                DB-->>Usage: remaining less than estimated units
                Usage->>DB: ROLLBACK
                Usage-->>Engine: USAGE_QUOTA_EXHAUSTED
                Engine-->>API: Too Many Requests
                API-->>Web: 429 with required, remaining, periodEnd
                Web-->>User: Kuota tidak mencukupi
            else New request and quota sufficient
                Usage->>DB: Increment reservedUnits atomically
                Usage->>DB: INSERT EngineJob with requestedByUserId and actorId
                Usage->>DB: INSERT UsageLedger RESERVE
                Usage->>DB: INSERT OutboxEvent
                Usage->>DB: COMMIT
                Usage-->>Engine: Reserved EngineJob
                Engine-->>API: Job queued
                API-->>Web: 202 Accepted with job and usage summary
                Web-->>User: Job queued and credit reserved
                Outbox->>DB: Read unpublished event
                DB-->>Outbox: Actor job event
                Outbox->>Outbox: Publish to engine queue
            end
        end
    end
```

### 7.3 Worker dispatch, settlement, failure, and cancellation

```mermaid
sequenceDiagram
    autonumber
    participant Queue as RabbitMQ
    participant Worker as Engine Job Processor
    participant DB as PostgreSQL / Prisma
    participant Usage as Actor Usage Service
    participant Upstream as Engine Orchestrator / Actor
    participant Dataset as Dataset Ingestion
    participant Audit as Audit Service

    Queue->>Worker: Deliver EngineQueueMessage
    Worker->>DB: Load EngineJob
    alt Job already terminal
        DB-->>Worker: COMPLETED, FAILED, or CANCELLED
        Worker-->>Queue: ACK without dispatch or charge
    else Job active
        DB-->>Worker: QUEUED job and reservation
        Worker->>DB: Atomic QUEUED to RUNNING transition
        Worker->>Upstream: Dispatch actor request
        alt Dispatch not accepted
            Upstream-->>Worker: Transport or availability error
            loop Bounded internal retry
                Worker->>Upstream: Retry same logical request
            end
            alt Eventually accepted
                Upstream-->>Worker: jobId and accepted status
                Worker->>DB: Persist externalJobId and dispatchedAt
                Worker->>Usage: settle(reservationId, dispatch idempotency key)
                Usage->>DB: Atomic reserved decrement and used increment
                Usage->>DB: INSERT UsageLedger SETTLE
            else Permanently failed before acceptance
                Worker->>Usage: release(reservationId, reason)
                Usage->>DB: Atomic reservedUnits decrement
                Usage->>DB: INSERT UsageLedger RELEASE
                Worker->>DB: Mark EngineJob FAILED
                Worker-->>Queue: ACK
            end
        else Dispatch accepted
            Upstream-->>Worker: externalJobId and accepted status
            Worker->>DB: Persist externalJobId and dispatchedAt
            Worker->>Usage: settle(reservationId, dispatch idempotency key)
            Usage->>DB: Atomic reserved decrement and used increment
            Usage->>DB: INSERT UsageLedger SETTLE
        end

        opt Dispatch was accepted
            loop Until terminal or timeout
                Worker->>DB: Check registry cancellation state
                alt User cancelled
                    DB-->>Worker: CANCELLED
                    Worker->>Upstream: Cancel external job
                    Note over Worker,Usage: Credit remains charged because dispatch was accepted
                else Continue polling
                    Worker->>Upstream: Get status
                    Upstream-->>Worker: queued, running, completed, or failed
                end
            end
            alt Completed
                Worker->>Upstream: Fetch result
                Upstream-->>Worker: Actor result
                Worker->>DB: Persist COMPLETED and output
                Worker->>Dataset: Ingest normalized result
            else Failed after acceptance
                Worker->>DB: Persist FAILED and diagnostics
            else Cancelled after acceptance
                Worker->>DB: Persist CANCELLED
            end
            Worker->>Audit: Record execution and charged units
            Audit->>DB: INSERT AuditLog
            Worker-->>Queue: ACK
        end
    end
```

### 7.4 Scheduler execution and quota exhaustion

```mermaid
sequenceDiagram
    autonumber
    participant Clock as Scheduler Clock
    participant Scheduler as Scheduler Service
    participant Engine as Engine Service
    participant Usage as Actor Usage Service
    participant DB as PostgreSQL / Prisma
    participant Notify as Alert / Notification Service

    Clock->>Scheduler: Trigger due schedule
    Scheduler->>DB: Load schedule owner and execution
    DB-->>Scheduler: ownerUserId, workspaceId, tasks
    loop Each actor task
        Scheduler->>Scheduler: Build stable logicalRequestId
        Scheduler->>Engine: crawl with source SCHEDULER and ownerUserId
        Engine->>Usage: authorizeAndReserve(ownerUserId, actor, units)
        Usage->>DB: Atomic grant and quota check
        alt Actor disallowed
            DB-->>Usage: No active actor grant
            Usage-->>Engine: ACTOR_NOT_ALLOWED
            Engine-->>Scheduler: Forbidden
            Scheduler->>DB: Mark task FAILED_ACCESS_REVOKED
            Scheduler->>Notify: Notify schedule owner
        else Quota insufficient
            DB-->>Usage: Insufficient remaining units
            Usage-->>Engine: USAGE_QUOTA_EXHAUSTED
            Engine-->>Scheduler: Quota exhausted
            Scheduler->>DB: Mark execution QUOTA_EXHAUSTED
            Scheduler->>DB: Set scheduler PAUSED_QUOTA_EXHAUSTED
            Scheduler->>Notify: Notify owner and administrator
            Note over Scheduler: Do not perform aggressive retry
        else Authorized and quota available
            Usage->>DB: Reserve units and create job atomically
            Usage-->>Engine: Reserved job
            Engine-->>Scheduler: Job queued
            Scheduler->>DB: Attach job to scheduler execution
        end
    end
```

### 7.5 External API credential execution

```mermaid
sequenceDiagram
    autonumber
    actor Client as External API Client
    participant Access as Engine Access Controller
    participant Credential as Engine Access Service
    participant DB as PostgreSQL / Prisma
    participant Engine as Engine Service
    participant Usage as Actor Usage Service

    Client->>Access: POST /engine-access/{platform}/actors/{actorId}/run
    Note over Client,Access: X-SIOS-Client-ID, X-SIOS-API-Key, Idempotency-Key
    Access->>Credential: authorize(clientId, secret, platform, actorId, execute)
    Credential->>DB: Load credential by clientId
    DB-->>Credential: Credential, engine, ownerUserId, billToUserId, scopes
    Credential->>Credential: Verify hash, active, expiry, revocation, platform
    Credential->>Credential: Verify engine.execute and actor.execute scope
    alt Credential invalid
        Credential-->>Access: Unauthorized
        Access-->>Client: 401 INVALID_CREDENTIAL
    else Scope invalid
        Credential-->>Access: Forbidden
        Access-->>Client: 403 ACTOR_SCOPE_DENIED
    else Credential valid
        Credential-->>Access: Credential principal and billToUserId
        Access->>Engine: crawl with source API_KEY and credentialId
        Engine->>Usage: authorizeAndReserve(billToUserId, actor, units)
        Usage->>DB: Validate billed user membership and actor grant
        Usage->>DB: Atomic quota reservation
        alt Grant or quota invalid
            Usage-->>Engine: ACTOR_NOT_ALLOWED or QUOTA_EXHAUSTED
            Engine-->>Access: Domain error
            Access-->>Client: 403 or 429
        else Reserved
            Usage-->>Engine: Reserved EngineJob
            Engine-->>Access: Job queued
            Access-->>Client: 202 jobId and usage summary
        end
    end
```

### 7.6 Manual adjustment and ledger audit

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Administrator
    participant Web as Next.js Web
    participant API as Usage Admin Controller
    participant Usage as Actor Usage Service
    participant DB as PostgreSQL / Prisma
    participant Audit as Audit Service

    Admin->>Web: Enter adjustment amount and mandatory reason
    Web->>API: POST /users/{userId}/usage-adjustments
    API->>API: Validate permission and non-zero amount
    API->>Usage: adjust(workspaceId, userId, amount, reason)
    Usage->>DB: BEGIN and lock usage account
    Usage->>DB: Ensure resulting balance follows policy
    Usage->>DB: INSERT immutable ADJUSTMENT ledger
    Usage->>DB: Update account projection
    Usage->>Audit: Record administrator, reason, before, and after
    Audit->>DB: INSERT AuditLog
    Usage->>DB: COMMIT
    Usage-->>API: Updated usage summary
    API-->>Web: 201 adjustment result
    Web-->>Admin: Show new remaining credit
```

## 8. Proposed Domain Model

```mermaid
erDiagram
    Workspace ||--o{ UserWorkspace : has
    User ||--o{ UserWorkspace : joins
    User ||--o{ UserActorGrant : receives
    Workspace ||--o{ UserActorGrant : scopes
    Workspace ||--o{ ActorPricing : configures
    User ||--o{ UserUsageAccount : owns
    Workspace ||--o{ UserUsageAccount : scopes
    UserUsageAccount ||--o{ UsageReservation : holds
    UserUsageAccount ||--o{ UsageLedger : records
    EngineJob ||--o| UsageReservation : bills
    EngineJob ||--o{ UsageLedger : references
    User ||--o{ EngineJob : requests
    EngineCredential }o--|| User : owned_by
    EngineCredential }o--|| User : billed_to

    UserActorGrant {
        string id PK
        string workspaceId FK
        string userId FK
        string platform
        string actorId
        boolean enabled
        string createdBy
        datetime createdAt
        datetime updatedAt
    }

    ActorPricing {
        string id PK
        string workspaceId FK
        string platform
        string actorId
        enum pricingMode
        int baseUnits
        json configuration
        int version
        boolean active
        datetime effectiveFrom
    }

    UserUsageAccount {
        string id PK
        string workspaceId FK
        string userId FK
        enum periodType
        datetime periodStart
        datetime periodEnd
        bigint limitUnits
        bigint usedUnits
        bigint reservedUnits
        boolean enabled
        int version
    }

    UsageReservation {
        string id PK
        string usageAccountId FK
        string engineJobId FK
        string idempotencyKey UK
        bigint estimatedUnits
        bigint settledUnits
        enum status
        int pricingVersion
        datetime expiresAt
        datetime createdAt
        datetime settledAt
        datetime releasedAt
    }

    UsageLedger {
        string id PK
        string usageAccountId FK
        string engineJobId FK
        string userId FK
        string platform
        string actorId
        enum entryType
        bigint units
        string idempotencyKey UK
        int pricingVersion
        json metadata
        datetime createdAt
    }

    EngineJob {
        string id PK
        string workspaceId FK
        string requestedByUserId FK
        string actorId
        string logicalRequestId
        bigint estimatedUnits
        bigint chargedUnits
        enum usageStatus
        datetime dispatchedAt
    }

    EngineCredential {
        string id PK
        string ownerUserId FK
        string billToUserId FK
        string clientId
        string credentialHash
        string_array scope
    }
```

Required uniqueness and indexes:

```text
UNIQUE UserActorGrant(workspaceId, userId, platform, actorId)
UNIQUE ActorPricing(workspaceId, platform, actorId, version)
UNIQUE UserUsageAccount(workspaceId, userId, periodStart, periodEnd)
UNIQUE UsageReservation(idempotencyKey)
UNIQUE UsageReservation(engineJobId)
UNIQUE UsageLedger(idempotencyKey)
INDEX  UsageLedger(workspaceId, userId, createdAt)
INDEX  UsageLedger(engineJobId, createdAt)
INDEX  EngineJob(workspaceId, requestedByUserId, createdAt)
```

## 9. State Models

### 9.1 Usage reservation state

```mermaid
stateDiagram-v2
    [*] --> RESERVED: quota reserved and job created
    RESERVED --> SETTLED: upstream accepted dispatch
    RESERVED --> RELEASED: cancelled or failed before dispatch
    RESERVED --> EXPIRED: reconciliation detects abandoned reservation
    EXPIRED --> RELEASED: automatic release
    SETTLED --> [*]
    RELEASED --> [*]
```

### 9.2 Scheduler quota state

```mermaid
stateDiagram-v2
    [*] --> SCHEDULED
    SCHEDULED --> RUNNING: due and quota available
    RUNNING --> SCHEDULED: execution completed
    SCHEDULED --> PAUSED_QUOTA_EXHAUSTED: reservation rejected
    RUNNING --> PAUSED_QUOTA_EXHAUSTED: next task lacks quota
    PAUSED_QUOTA_EXHAUSTED --> SCHEDULED: quota available and explicit resume
    SCHEDULED --> PAUSED: manual pause
    PAUSED --> SCHEDULED: manual resume
```

## 10. Authorization and Quota Decision Matrix

| RBAC | Actor grant | Account | Remaining | Result |
| --- | --- | --- | ---: | --- |
| Denied | Any | Any | Any | 403 `MISSING_PERMISSION` |
| Allowed | Missing/disabled | Any | Any | 403 `ACTOR_NOT_ALLOWED` |
| Allowed | Active | Disabled | Any | 403 `USAGE_ACCOUNT_DISABLED` |
| Allowed | Active | Active | Less than required | 429 `USAGE_QUOTA_EXHAUSTED` |
| Allowed | Active | Active | Sufficient | Reserve and enqueue job |
| Admin bypass | Missing | Active | Sufficient | Allowed only with explicit bypass permission |

Actor grant tetap diperiksa untuk API credential. Credential scope membatasi apa
yang boleh diminta oleh credential, sedangkan user actor grant menentukan hak
subjek yang ditagihkan. Keduanya harus lolos.

## 11. Charging Rules

| Event | Reservation | Used credit | Ledger |
| --- | ---: | ---: | --- |
| Request accepted by API | Increase | No change | `RESERVE` |
| Queue temporarily unavailable | Retained | No change | No duplicate entry |
| Cancel before upstream dispatch | Decrease | No change | `RELEASE` |
| Permanent failure before upstream accepts | Decrease | No change | `RELEASE` |
| Upstream accepts dispatch | Decrease | Increase | `SETTLE` |
| Completed successfully | No change | Remains charged | Execution audit |
| Failed after accepted dispatch | No change | Remains charged | Failure audit |
| Cancel after accepted dispatch | No change | Remains charged | Cancellation audit |
| Internal system retry | No additional reservation | No additional charge | Same idempotency key |
| User starts a new run | New reservation | New charge after dispatch | New logical request ID |

Untuk harga variabel, sistem melakukan reserve terhadap estimasi maksimum. Saat
settlement, `settledUnits` berisi biaya aktual dan selisih reservation dilepas.

## 12. Proposed API Surface

### Administrator

```http
GET  /api/v1/users/{userId}/actor-access
PUT  /api/v1/users/{userId}/actor-access
GET  /api/v1/users/{userId}/usage
GET  /api/v1/users/{userId}/usage/ledger
POST /api/v1/users/{userId}/usage-adjustments
GET  /api/v1/actor-pricing
PUT  /api/v1/actor-pricing/{platform}/{actorId}
```

Example update request:

```json
{
  "version": 4,
  "quota": {
    "periodType": "MONTHLY",
    "limitUnits": 1000,
    "timezone": "Asia/Jakarta",
    "enabled": true
  },
  "grants": [
    {
      "platform": "instagram",
      "actorId": "keyword_search",
      "enabled": true
    },
    {
      "platform": "instagram",
      "actorId": "post_comments",
      "enabled": true
    },
    {
      "platform": "twitter",
      "actorId": "twitter_search_tweets",
      "enabled": false
    }
  ]
}
```

### User

```http
GET  /api/v1/me/actor-access
GET  /api/v1/me/usage
POST /api/v1/engines/{platform}/crawl
```

Actor catalog untuk user dapat difilter hanya ke grant aktif, atau mengembalikan
semua actor dengan properti `allowed` dan `requiredUnits`. Pilihan kedua lebih baik
untuk UI administrator; untuk user biasa, filtering mengurangi kebingungan.

## 13. Error Contract

```json
{
  "statusCode": 429,
  "code": "USAGE_QUOTA_EXHAUSTED",
  "message": "Kuota actor user tidak mencukupi",
  "details": {
    "platform": "instagram",
    "actorId": "post_comments",
    "requiredUnits": 5,
    "remainingUnits": 2,
    "periodEnd": "2026-10-31T16:59:59.999Z"
  },
  "correlationId": "req_..."
}
```

Recommended domain error codes:

| HTTP | Code | Meaning |
| ---: | --- | --- |
| 400 | `ACTOR_NOT_REGISTERED` | Actor tidak ada di shared catalog. |
| 400 | `ACTOR_INPUT_INVALID` | Parameter actor tidak valid. |
| 401 | `INVALID_CREDENTIAL` | API credential salah, expired, atau revoked. |
| 403 | `MISSING_PERMISSION` | RBAC tidak mengizinkan engine execution. |
| 403 | `ACTOR_NOT_ALLOWED` | User tidak mempunyai actor grant aktif. |
| 403 | `ACTOR_SCOPE_DENIED` | API credential tidak memiliki actor scope. |
| 403 | `USAGE_ACCOUNT_DISABLED` | Pemakaian actor user dinonaktifkan. |
| 409 | `CONFIG_VERSION_CONFLICT` | Konfigurasi telah diubah oleh proses lain. |
| 409 | `USAGE_PERIOD_NOT_ACTIVE` | Tidak ada periode penggunaan aktif. |
| 429 | `USAGE_QUOTA_EXHAUSTED` | Credit tidak mencukupi. |

## 14. Security and Consistency Requirements

- Backend adalah sumber kebenaran; menyembunyikan tombol di frontend bukan kontrol
  keamanan.
- Actor grant, pricing, dan quota selalu dibatasi oleh `workspaceId`.
- User target harus menjadi anggota aktif workspace.
- Semua perubahan grant, quota, pricing, dan adjustment wajib masuk audit log.
- Adjustment wajib menyertakan alasan dan administrator pelaku.
- Usage ledger tidak boleh di-update atau di-delete melalui business API.
- Saldo projection boleh diperbaiki, tetapi koreksi harus memiliki ledger
  `ADJUSTMENT` atau reconciliation event.
- Reservation dan pembuatan job harus berada dalam transaksi yang sama.
- Queue publishing menggunakan transactional outbox agar database commit dan
  pengiriman message tidak menghasilkan orphaned reservation.
- Semua operasi settle/release memakai unique idempotency key.
- Jangan memakai nilai `createdBy` credential sebagai billing subject. Gunakan
  `billToUserId` eksplisit.
- Endpoint status/result harus memastikan job berada pada workspace yang sama.
- Detail saldo user lain hanya tersedia bagi permission administratif.

## 15. Reconciliation

Jalankan reconciliation worker secara berkala untuk:

1. mencari reservation `RESERVED` yang melewati TTL;
2. memeriksa apakah job sudah memiliki `dispatchedAt`;
3. settle reservation jika upstream sudah menerima dispatch;
4. release reservation jika job tidak pernah didispatch dan sudah terminal;
5. menghitung ulang `usedUnits` dan `reservedUnits` dari ledger;
6. membuat alert apabila projection berbeda dari hasil ledger;
7. tidak melakukan silent balance mutation tanpa reconciliation record.

## 16. Minimum Test Scenarios

### Access tests

- User tanpa `engine.execute` ditolak.
- User memiliki RBAC tetapi tidak memiliki actor grant ditolak.
- User hanya dapat memakai actor yang grant-nya aktif.
- Grant pada workspace A tidak berlaku pada workspace B.
- API credential scope tidak dapat melewati user actor grant.

### Quota tests

- Pemakaian tepat sama dengan sisa credit berhasil.
- Pemakaian melebihi sisa credit ditolak.
- Dua request paralel saat saldo hanya cukup untuk satu menghasilkan satu sukses.
- Reservation menurunkan nilai remaining yang terlihat user.
- Release mengembalikan remaining.
- Settle memindahkan unit dari reserved ke used tanpa mengubah total remaining dua kali.

### Idempotency tests

- Request dengan idempotency key sama menghasilkan satu job dan satu reservation.
- RabbitMQ redelivery tidak menghasilkan dispatch atau charge kedua.
- Retry internal memakai logical request ID yang sama.
- Settle dan release berulang menjadi no-op setelah transisi pertama.

### Failure tests

- Database commit gagal: job dan reservation sama-sama tidak terbentuk.
- Queue publish sementara gagal: reservation tetap dan outbox retry.
- Queue publish gagal permanen: reservation di-release.
- Upstream gagal sebelum menerima job: reservation di-release.
- Upstream gagal setelah menerima job: credit tetap charged.
- Worker crash setelah dispatch tetapi sebelum settlement dipulihkan reconciliation.

### Scheduler and credential tests

- Scheduler menggunakan quota owner yang benar.
- Scheduler pause ketika quota habis dan tidak melakukan retry loop.
- Credential menggunakan `billToUserId`, bukan `createdBy`.
- Credential expired/revoked ditolak sebelum quota di-reserve.

## 17. Recommended Implementation Boundary

Enforcement utama diletakkan pada satu service domain, misalnya
`ActorUsageService`, dan dipanggil dari `EngineService.crawl()`. Boundary ini
penting karena eksekusi actor saat ini dapat berasal dari controller engine,
external engine-access API, report, dataset workflow, dan scheduler.

Komponen yang disarankan:

```text
ActorAccessService
  - assertActorAllowed()
  - listAllowedActors()

ActorPricingService
  - getActivePricing()
  - estimateUnits()

ActorUsageService
  - authorizeAndReserve()
  - settle()
  - release()
  - adjust()
  - getSummary()

UsageReconciliationService
  - reconcileExpiredReservations()
  - rebuildProjection()

UsagePeriodService
  - openNextPeriod()
  - resetExpiredPeriods()
```

Urutan implementasi yang direkomendasikan:

1. Tambahkan schema, indexes, dan migration.
2. Simpan `requestedByUserId` dan `actorId` secara eksplisit pada `EngineJob`.
3. Implementasikan actor access dan fixed pricing.
4. Implementasikan atomic reserve, settle, release, dan immutable ledger.
5. Tambahkan transactional outbox serta reconciliation.
6. Integrasikan enforcement pada `EngineService.crawl()`.
7. Perbaiki billing identity untuk scheduler dan engine credential.
8. Tambahkan administrator API dan User Management UI.
9. Tambahkan usage display pada actor runtime UI.
10. Jalankan unit, integration, concurrency, queue-redelivery, dan end-to-end tests.

