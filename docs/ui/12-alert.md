# Alert Module

## Purpose

Alert Module merupakan pusat manajemen Alert dan Incident pada SIOS.

Modul ini digunakan untuk mendeteksi kondisi abnormal, mengelola aturan Alert (Alert Rules), mengirim notifikasi ke berbagai Channel, serta membantu Operator melakukan penanganan Incident hingga selesai.

Alert dihasilkan secara otomatis berdasarkan Event, Metrics, maupun Health Status dari seluruh komponen sistem.

---

# Route

```text
/alert
```

Detail.

```text
/alert/[id]
```

Rules.

```text
/alert/rules
```

---

# User Story

Sebagai Operator,

Saya ingin menerima Alert ketika terjadi gangguan.

Sehingga saya dapat segera melakukan tindakan.

---

Sebagai Administrator,

Saya ingin mengatur Rule Alert.

Sehingga sistem hanya mengirim Alert yang relevan.

---

Sebagai Viewer,

Saya ingin melihat riwayat Alert.

Sehingga saya mengetahui kondisi sistem.

---

# Dashboard Layout

```text
+-----------------------------------------------------------------------+
| Alert Header                                                          |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Search | Severity | Status | Source | Create Rule                    |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Statistics Cards                                                      |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Active Alerts                                                         |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Incident Timeline                                                     |
+-----------------------------------------------------------------------+

+-----------------------------------------------------------------------+
| Alert Rules                                                           |
+-----------------------------------------------------------------------+
```

---

# Alert Statistics

Menampilkan.

- Active Alert
- Critical
- Warning
- Info
- Resolved
- Acknowledged

Card dapat digunakan sebagai Quick Filter.

---

# Alert List

## Columns

| Column | Description |
|---------|-------------|
|Time|Created Time|
|Severity|Critical / High / Medium / Low|
|Source|Runtime / Engine / Browser / Scheduler|
|Title|Alert Title|
|Status|Open / Acknowledged / Resolved|
|Assigned To|User|
|Action|Menu|

---

# Severity

- Critical
- High
- Medium
- Low
- Info

Severity menggunakan Badge berwarna.

---

# Alert Status

- Open
- Acknowledged
- Resolved
- Closed

---

# Alert Rules

Rule dapat dibuat berdasarkan.

- CPU Usage
- Memory Usage
- Disk Usage
- Queue Depth
- Retry Rate
- Error Rate
- API Response Time
- Runtime Health
- Engine Health
- Browser Health
- Investigation Failure
- Scheduler Failure

---

# Rule Configuration

Field.

- Rule Name
- Description
- Source
- Metric
- Condition
- Threshold
- Duration
- Severity
- Notification Channel
- Auto Resolve

---

# Notification Channel

Mendukung.

- In App
- Email
- Webhook
- Slack
- Telegram
- Microsoft Teams

Satu Rule dapat memiliki lebih dari satu Channel.

---

# Incident Timeline

Menampilkan.

- Alert Triggered
- Notification Sent
- Acknowledged
- Escalated
- Resolved
- Closed

Timeline mendukung Filter dan Search.

---

# Actions

Per Alert.

- View
- Acknowledge
- Assign
- Resolve
- Close

Bulk Action.

- Acknowledge
- Resolve
- Close

---

# API Mapping

```http
GET /alerts

GET /alerts/{id}

POST /alerts/rules

PUT /alerts/rules/{id}

DELETE /alerts/rules/{id}

POST /alerts/{id}/acknowledge

POST /alerts/{id}/resolve

POST /alerts/{id}/close
```

---

# Query Keys

```text
alert-list

alert-detail

alert-rules

alert-statistics

alert-timeline
```

---

# Business Rules

ALT-001

Alert dibuat secara otomatis oleh Backend.

---

ALT-002

Severity ditentukan berdasarkan Rule.

---

ALT-003

Alert yang telah Closed tidak dapat diubah.

---

ALT-004

Satu Alert dapat dikirim ke beberapa Notification Channel.

---

ALT-005

Seluruh perubahan Status dicatat pada Audit Log.

---

# Permission Matrix

| Feature | Viewer | Operator | Administrator |
|----------|:------:|:--------:|:-------------:|
| View Alert | ✅ | ✅ | ✅ |
| Acknowledge | ❌ | ✅ | ✅ |
| Resolve | ❌ | ✅ | ✅ |
| Close | ❌ | ✅ | ✅ |
| Create Rule | ❌ | ❌ | ✅ |
| Edit Rule | ❌ | ❌ | ✅ |
| Delete Rule | ❌ | ❌ | ✅ |

---

# Performance Requirements

Target.

- Initial Load < 2 detik
- Alert Refresh < 2 detik
- Notification Delivery < 5 detik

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

- Alert muncul otomatis.
- Rule dapat dikonfigurasi.
- Notification terkirim.
- Incident Timeline berjalan.
- Bulk Action berfungsi.
- Responsive.
- Dark Mode.

---

# Module Summary

## Scope

Alert Module mencakup.

- Alert Dashboard
- Alert Rules
- Incident Timeline
- Notification Channel
- Alert Assignment
- Alert Resolution
- Alert History

Alert Module menjadi pusat Incident Management pada SIOS.

---

# End of Alert Module