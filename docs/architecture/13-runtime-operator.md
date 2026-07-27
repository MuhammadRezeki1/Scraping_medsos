# Runtime Operator Architecture

**Document ID** : SIOS-ARCH-013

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
2. Scope
3. Responsibilities
4. Architecture
5. Runtime Lifecycle
6. Lease Management
7. Health Monitoring
8. Auto Recovery
9. Scaling
10. Business Rules
11. ADR

---

# 1. Purpose

Runtime Operator bertanggung jawab mengelola seluruh Browser Runtime agar tetap tersedia, sehat, dan siap menjalankan Scraping Engine.

Operator menjadi penghubung antara Runtime API, RabbitMQ, Browser Runtime, dan Kubernetes.

---

# 2. Scope

Runtime Operator mengelola.

- Runtime Registration
- Runtime Lease
- Browser Allocation
- Runtime Health
- Runtime Restart
- Runtime Recovery
- Runtime Scaling

---

# 3. Responsibilities

Runtime Operator bertugas untuk.

- Mendaftarkan Runtime baru
- Memvalidasi Runtime
- Memantau Health Check
- Mengalokasikan Browser
- Melepaskan Lease
- Restart Runtime gagal
- Menghapus Runtime mati
- Sinkronisasi Status Runtime

---

# 4. Architecture

```text
Runtime API
      │
      ▼
Runtime Operator
      │
 ┌────┼─────┐
 ▼    ▼     ▼
RabbitMQ Runtime Database
      │
      ▼
Browser Runtime
      │
      ▼
Scraping Engine
```

---

# 5. Runtime Lifecycle

```text
Register

↓

Ready

↓

Leased

↓

Busy

↓

Idle

↓

Released

↓

Stopped
```

Status Runtime.

| Status | Description |
|---------|-------------|
|REGISTERING|Sedang didaftarkan|
|READY|Siap digunakan|
|LEASED|Dipinjam Job|
|BUSY|Menjalankan Task|
|IDLE|Menunggu Task|
|STOPPED|Berhenti|
|FAILED|Mengalami kegagalan|

---

# 6. Lease Management

Setiap Browser Runtime hanya boleh memiliki satu Lease aktif.

Lease berisi.

- leaseId
- runtimeId
- browserId
- investigationId
- workspaceId
- startTime
- expireTime

Lease berakhir ketika.

- Job selesai
- Timeout
- Runtime gagal
- Dibatalkan

---

# 7. Health Monitoring

Runtime mengirim Heartbeat secara berkala.

Informasi.

- CPU Usage
- Memory Usage
- Browser Status
- Active Job
- Last Activity
- Queue Status

Jika Heartbeat tidak diterima dalam batas waktu, Runtime dianggap tidak sehat.

---

# 8. Auto Recovery

Operator akan melakukan.

- Restart Runtime
- Release Lease
- Requeue Job
- Update Status
- Kirim Event

Recovery dilakukan otomatis tanpa intervensi manual.

---

# 9. Scaling

Scaling dapat dipicu oleh.

- Queue Length
- Active Investigation
- CPU Usage
- Memory Usage
- Jumlah Browser aktif

Operator dapat menambah atau mengurangi Runtime sesuai kebutuhan.

---

# 10. Business Rules

RUN-001

Satu Runtime hanya boleh memiliki satu Lease aktif.

---

RUN-002

Runtime wajib mengirim Heartbeat.

---

RUN-003

Runtime gagal harus dipulihkan otomatis.

---

RUN-004

Lease kedaluwarsa harus dilepas otomatis.

---

RUN-005

Runtime hanya dapat digunakan jika Status READY.

---

RUN-006

Job gagal dikembalikan ke Queue.

---

# 11. Architecture Decision Record

ADR-001

Runtime dikelola oleh Runtime Operator.

---

ADR-002

RabbitMQ digunakan sebagai Message Broker.

---

ADR-003

Heartbeat digunakan untuk mendeteksi Runtime gagal.

---

ADR-004

Lease memastikan Browser tidak digunakan bersamaan.

---

ADR-005

Recovery dilakukan otomatis oleh Operator.

---

# End of Document