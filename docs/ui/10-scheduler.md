# Scheduler Module

## Purpose

Scheduler Module merupakan pusat orkestrasi seluruh Job dan Schedule pada SIOS.

Scheduler bertanggung jawab menentukan kapan Investigation dijalankan, bagaimana Job diprioritaskan, bagaimana Queue diproses, serta bagaimana Retry dan Recovery dilakukan.

Scheduler tidak menjalankan scraping secara langsung.

Scheduler hanya mengatur Job yang akan dikirim ke Engine.

---

# Document Structure

Part 1

Foundation

Part 2

Schedule Management

Job Queue

Execution Plan

Calendar

Part 3

Monitoring

Operations

Module Summary

---
# 1. Purpose

Scheduler mengatur seluruh proses penjadwalan Investigation.

Scheduler memastikan Job dijalankan sesuai konfigurasi waktu, prioritas, kapasitas Runtime, dan ketersediaan Engine.

---

# 2. Route

```text
/scheduler
```

Detail

```text
/scheduler/[id]
```

---

# 3. User Story

Sebagai Administrator,

Saya ingin membuat Schedule.

Sehingga Investigation dapat berjalan otomatis.

---

Sebagai Operator,

Saya ingin melihat Queue.

Sehingga mengetahui Job yang sedang menunggu.

---

Sebagai Administrator,

Saya ingin mengubah Prioritas Job.

Sehingga Job penting diproses lebih dahulu.

---

# 4. Scheduler Lifecycle

Draft

↓

Scheduled

↓

Queued

↓

Running

↓

Completed

↓

Archived

Jika gagal.

↓

Failed

---

# 5. Schedule Type

- Manual
- Once
- Hourly
- Daily
- Weekly
- Monthly
- Cron

---

# 6. Schedule Status

- Draft
- Scheduled
- Queued
- Running
- Completed
- Failed
- Cancelled

---

# 7. Permission

Viewer

Read Only.

Operator

Run.

Pause.

Resume.

Administrator

Full Access.

---

# 8. Acceptance Criteria

- Scheduler dapat membuat Schedule.
- Scheduler mendukung Cron.
- Scheduler memiliki Queue.
- Scheduler dapat mengatur Prioritas.
---

# Part 2 — Schedule Management, Queue & Execution

# 9. Schedule List

## Layout

```text
+--------------------------------------------------------------------+
| Scheduler Header                                                   |
+--------------------------------------------------------------------+

+--------------------------------------------------------------------+
| Search | Status | Priority | Schedule | Create Schedule           |
+--------------------------------------------------------------------+

+--------------------------------------------------------------------+
| Statistics Cards                                                   |
+--------------------------------------------------------------------+

+--------------------------------------------------------------------+
| Schedule Table                                                     |
+--------------------------------------------------------------------+
```

---

## Statistics

- Total Schedule
- Running
- Queued
- Completed
- Failed
- Paused

---

## Table

| Column | Description |
|---------|-------------|
|Schedule|Name|
|Investigation|Investigation|
|Trigger|Cron|
|Priority|Priority|
|Next Run|Datetime|
|Status|Badge|
|Action|Menu|

---

## Row Action

- View
- Edit
- Run Now
- Pause
- Resume
- Delete

---

# 10. Create Schedule

Wizard.

Basic Information

↓

Trigger

↓

Execution Policy

↓

Review

---

## Basic Information

- Name
- Investigation
- Description

---

## Trigger

- Once
- Hourly
- Daily
- Weekly
- Monthly
- Cron Expression

---

## Execution Policy

- Priority
- Retry
- Timeout
- Max Concurrent Run
- Queue Strategy

---

# 11. Queue Management

Menampilkan.

- Waiting Queue
- Running Queue
- Retry Queue
- Failed Queue
- Dead Letter Queue

---

# 12. Priority

Priority.

- Critical
- High
- Normal
- Low

Queue diproses berdasarkan Priority.

---

# 13. Calendar View

Mode.

Month

Week

Day

Agenda

Menampilkan seluruh Schedule.

---

# 14. API Mapping

```http
GET /scheduler

GET /scheduler/{id}

POST /scheduler

PUT /scheduler/{id}

DELETE /scheduler/{id}

POST /scheduler/{id}/run

POST /scheduler/{id}/pause

POST /scheduler/{id}/resume

GET /scheduler/queue
```

---

# 15. Query Keys

```text
scheduler-list

scheduler-detail

scheduler-queue

scheduler-calendar
```

---

# 16. Business Rules

SCH-001

Cron harus valid.

---

SCH-002

Priority menentukan urutan Queue.

---

SCH-003

Schedule Disabled tidak dijalankan.

---

SCH-004

Job Retry mengikuti Retry Policy.

---

# 17. Acceptance Criteria

- Schedule dapat dibuat.
- Queue berjalan.
- Calendar tampil.
- Priority berjalan.
- Responsive.
---

# Part 3 — Monitoring, Operations & Module Summary

# 18. Scheduler Monitoring

Dashboard menampilkan.

- Queue Depth
- Running Job
- Completed Job
- Failed Job
- Retry Queue
- Average Waiting Time
- Average Execution Time

---

## Chart

- Queue Trend
- Throughput
- Success Rate
- Failure Rate

---

# 19. Scheduler Operations

Action.

- Run Now
- Pause
- Resume
- Restart Queue
- Retry Failed Job
- Clear Queue
- Cancel Job

Bulk Action.

- Pause
- Resume
- Retry
- Delete

---

# 20. Scheduler Health

Status.

- Healthy
- Warning
- Critical

Health dihitung berdasarkan.

- Queue
- Worker
- Runtime
- Engine

---

# 21. Permission Matrix

| Feature | Viewer | Operator | Admin |
|----------|:------:|:--------:|:----:|
| View | ✅ | ✅ | ✅ |
| Create | ❌ | ❌ | ✅ |
| Edit | ❌ | ✅ | ✅ |
| Run | ❌ | ✅ | ✅ |
| Pause | ❌ | ✅ | ✅ |
| Delete | ❌ | ❌ | ✅ |

---

# 22. Operational Rules

SCH-005

Schedule hanya dijalankan jika Investigation Ready.

---

SCH-006

Runtime harus tersedia.

---

SCH-007

Engine harus Ready.

---

SCH-008

Job gagal masuk Retry Queue.

---

SCH-009

Retry gagal masuk Dead Letter Queue.

---

SCH-010

Semua Action dicatat pada Audit Log.

---

# 23. Module Acceptance Criteria

Scheduler dianggap selesai apabila.

- Schedule berjalan otomatis.
- Cron berjalan.
- Queue berjalan.
- Retry berjalan.
- Monitoring tersedia.
- Calendar tersedia.
- Responsive.
- Dark Mode.

---

# Scheduler Module Summary

## Scope

Scheduler Module mencakup.

- Schedule
- Queue
- Priority
- Cron
- Calendar
- Retry
- Dead Letter Queue
- Monitoring
- Operations

Scheduler merupakan pusat orkestrasi waktu eksekusi seluruh Investigation.

---

# End of Scheduler Module