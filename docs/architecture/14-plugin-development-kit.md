# Plugin Development Kit (PDK)

**Document ID** : SIOS-ARCH-014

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
3. Objectives
4. Plugin Architecture
5. Plugin Structure
6. Plugin Manifest
7. Plugin Lifecycle
8. Runtime Context
9. Event Contract
10. Error Handling
11. Logging
12. Versioning
13. Best Practices
14. Business Rules
15. Architecture Decision Record

---

# 1. Purpose

Plugin Development Kit (PDK) menyediakan standar untuk membangun plugin yang dapat dijalankan oleh Browser Runtime Platform.

Setiap plugin harus mengikuti struktur, kontrak, dan lifecycle yang telah ditentukan agar kompatibel dengan Runtime SDK.

---

# 2. Scope

PDK digunakan untuk.

- Scraping Engine
- Data Collector
- Automation Plugin
- Browser Extension
- Future Engine Integration

---

# 3. Objectives

PDK bertujuan untuk.

- Menyamakan struktur plugin
- Mempermudah pengembangan engine baru
- Mengurangi duplikasi kode
- Memastikan kompatibilitas dengan Runtime
- Mendukung pengembangan plugin secara independen

---

# 4. Plugin Architecture

```text
Plugin
    │
    ▼
Runtime SDK
    │
    ▼
Browser Runtime
    │
    ▼
Browser Instance
```

Plugin tidak berkomunikasi langsung dengan Database maupun API.

Seluruh komunikasi dilakukan melalui Runtime SDK.

---

# 5. Plugin Structure

Struktur standar plugin.

```text
plugin-name/
├── manifest.json
├── index.ts
├── config.ts
├── constants.ts
├── services/
├── utils/
├── types/
├── assets/
└── README.md
```

Direktori dapat dikembangkan sesuai kebutuhan tanpa mengubah struktur utama.

---

# 6. Plugin Manifest

Setiap plugin wajib memiliki `manifest.json`.

Contoh informasi.

```json
{
  "id": "twitter-engine",
  "name": "Twitter Engine",
  "version": "1.0.0",
  "author": "SIOS Team",
  "runtime": ">=1.0.0"
}
```

Manifest digunakan saat proses registrasi plugin.

---

# 7. Plugin Lifecycle

Urutan eksekusi plugin.

```text
Load

↓

Initialize

↓

Validate

↓

Execute

↓

Collect Result

↓

Cleanup

↓

Unload
```

Plugin harus mengembalikan status pada setiap tahap.

---

# 8. Runtime Context

Runtime menyediakan Context kepada plugin.

Context meliputi.

- Workspace
- Investigation
- Runtime ID
- Browser ID
- Configuration
- Logger
- Event Publisher

Plugin hanya boleh menggunakan informasi dari Runtime Context.

---

# 9. Event Contract

Plugin dapat mengirim Event.

Contoh.

- Plugin Started
- Plugin Finished
- Progress Updated
- Error Occurred
- Result Generated

Format Event mengikuti dokumen Event Contract.

---

# 10. Error Handling

Plugin wajib menangani kesalahan tanpa menyebabkan Runtime berhenti.

Kategori Error.

- Validation Error
- Network Error
- Browser Error
- Timeout
- Internal Error

Semua Error harus dicatat melalui Logger.

---

# 11. Logging

Plugin menggunakan Logger dari Runtime SDK.

Level Log.

- DEBUG
- INFO
- WARN
- ERROR

Plugin tidak diperbolehkan menggunakan `console.log()` pada Production.

---

# 12. Versioning

Plugin menggunakan Semantic Versioning.

Format.

```text
MAJOR.MINOR.PATCH
```

Perubahan Breaking Change harus menaikkan versi Major.

---

# 13. Best Practices

- Gunakan Runtime SDK untuk seluruh operasi.
- Hindari Hardcoded Configuration.
- Validasi seluruh Input.
- Bersihkan Resource setelah selesai.
- Hindari Dependency yang tidak diperlukan.
- Dokumentasikan setiap perubahan.

---

# 14. Business Rules

PDK-001

Setiap plugin wajib memiliki Manifest.

---

PDK-002

Plugin hanya berjalan melalui Runtime SDK.

---

PDK-003

Plugin tidak boleh mengakses Database secara langsung.

---

PDK-004

Plugin wajib mengirim Status Execution.

---

PDK-005

Plugin harus kompatibel dengan Runtime Version yang ditentukan.

---

PDK-006

Plugin wajib mengikuti struktur direktori standar.

---

# 15. Architecture Decision Record

ADR-001

Manifest digunakan sebagai metadata utama plugin.

---

ADR-002

Runtime SDK menjadi satu-satunya jalur komunikasi plugin.

---

ADR-003

Plugin dibuat independen agar mudah dipelihara dan diperbarui.

---

ADR-004

Semantic Versioning digunakan untuk menjaga kompatibilitas.

---

# End of Document