# Report Module

## Purpose

Report Module merupakan pusat pembuatan, pengelolaan, dan distribusi laporan hasil Investigation pada SIOS.

Modul ini memungkinkan pengguna membuat Report berdasarkan hasil Collection, menyimpan Template, menjadwalkan Report, serta mengekspor laporan ke berbagai format.

Report bersifat read-only dan tidak mengubah data Investigation.

---

# Route

```text
/report
```

Detail.

```text
/report/[id]
```

Template.

```text
/report/template
```

---

# User Story

Sebagai Analyst,

Saya ingin membuat Report dari hasil Investigation.

Sehingga saya dapat menganalisis dan membagikan hasil kepada stakeholder.

---

Sebagai Administrator,

Saya ingin menjadwalkan Report.

Sehingga laporan dikirim otomatis.

---

Sebagai Viewer,

Saya ingin membaca Report yang telah dibuat.

Sehingga saya memperoleh insight tanpa mengakses Investigation.

---

# Dashboard Layout

```text
+-----------------------------------------------------------------------+
| Report Header                                                         |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Search | Type | Status | Date | Create Report                        |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Statistics Cards                                                      |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Report List                                                           |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Report Templates                                                      |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Scheduled Reports                                                     |
+-----------------------------------------------------------------------+
```

---

# Report Statistics

Menampilkan.

- Total Report
- Draft
- Published
- Scheduled
- Archived

---

# Report List

## Columns

| Column | Description |
|---------|-------------|
|Report|Report Name|
|Investigation|Source Investigation|
|Template|Template Name|
|Created By|User|
|Created At|Datetime|
|Status|Draft / Published|
|Action|Menu|

---

# Report Builder

Komponen.

- Cover
- Executive Summary
- Investigation Summary
- Charts
- Tables
- Screenshots
- Findings
- Attachments
- Conclusion

Section dapat diaktifkan atau dinonaktifkan.

---

# Report Template

Template dapat disimpan dan digunakan kembali.

Field.

- Template Name
- Description
- Default Sections
- Branding
- Logo

---

# Scheduled Report

Mendukung.

- Once
- Daily
- Weekly
- Monthly
- Cron

Output.

- PDF
- Excel
- CSV

Delivery.

- Download
- Email
- Webhook

---

# Export

Format.

- PDF
- Excel
- CSV
- JSON

Export mengikuti Filter aktif.

---

# Actions

Per Report.

- View
- Edit
- Duplicate
- Export
- Publish
- Archive
- Delete

Bulk Action.

- Export
- Archive
- Delete

---

# API Mapping

```http
GET /reports

GET /reports/{id}

POST /reports

PUT /reports/{id}

DELETE /reports/{id}

POST /reports/{id}/publish

POST /reports/{id}/export

GET /report/templates

POST /report/templates
```

---

# Query Keys

```text
report-list

report-detail

report-template

report-statistics

scheduled-report
```

---

# Business Rules

REP-001

Report hanya dapat dibuat dari Investigation yang selesai.

---

REP-002

Published Report tidak dapat diubah.

---

REP-003

Export mengikuti Permission pengguna.

---

REP-004

Scheduled Report dijalankan oleh Scheduler.

---

REP-005

Semua aktivitas Report dicatat pada Audit Log.

---

# Permission Matrix

| Feature | Viewer | Analyst | Administrator |
|----------|:------:|:-------:|:-------------:|
| View Report | ✅ | ✅ | ✅ |
| Create Report | ❌ | ✅ | ✅ |
| Edit Draft | ❌ | ✅ | ✅ |
| Publish | ❌ | ✅ | ✅ |
| Export | ✅ | ✅ | ✅ |
| Manage Template | ❌ | ❌ | ✅ |
| Delete | ❌ | ❌ | ✅ |

---

# Performance Requirements

Target.

- Initial Load < 2 detik
- Report Generation < 10 detik
- Export PDF < 30 detik
- Export Excel < 15 detik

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

- Report dapat dibuat.
- Template dapat digunakan kembali.
- Scheduled Report berjalan.
- Export berhasil.
- Responsive.
- Dark Mode.

---

# Module Summary

## Scope

Report Module mencakup.

- Report Dashboard
- Report Builder
- Report Template
- Scheduled Report
- Export
- Distribution
- Report Archive

Report Module menjadi pusat pelaporan seluruh hasil Investigation pada SIOS.

---

# End of Report Module