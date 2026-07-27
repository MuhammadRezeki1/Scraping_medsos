# Engine Development Kit (EDK)

**Document ID** : SIOS-ARCH-015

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
4. Engine Architecture
5. Engine Structure
6. Engine Lifecycle
7. Engine Capabilities
8. Browser Interaction
9. Data Collection
10. Result Format
11. Error Handling
12. Configuration
13. Testing
14. Best Practices
15. Business Rules
16. Architecture Decision Record

---

# 1. Purpose

Engine Development Kit (EDK) mendefinisikan standar pengembangan Scraping Engine yang dapat dijalankan pada Browser Runtime Platform SIOS.

Dokumen ini memastikan seluruh Engine memiliki struktur, perilaku, dan hasil yang konsisten sehingga mudah dipelihara dan dikembangkan.

---

# 2. Scope

EDK berlaku untuk seluruh Engine, seperti.

- Twitter Engine
- Instagram Engine
- Facebook Engine
- TikTok Engine
- LinkedIn Engine
- YouTube Engine
- Future Social Media Engine

---

# 3. Objectives

Tujuan EDK.

- Menyediakan standar pengembangan Engine.
- Mempermudah integrasi Engine baru.
- Menjamin kompatibilitas dengan Runtime Platform.
- Menyeragamkan format hasil scraping.
- Memudahkan proses maintenance.

---

# 4. Engine Architecture

```text
Investigation
      │
      ▼
 Runtime API
      │
      ▼
 Runtime SDK
      │
      ▼
 Scraping Engine
      │
      ▼
 Browser Runtime
      │
      ▼
 Social Media Platform
```

Engine hanya berinteraksi dengan Browser melalui Runtime SDK.

---

# 5. Engine Structure

Struktur minimum Engine.

```text
engine-name/
├── manifest.json
├── index.ts
├── config.ts
├── collector.ts
├── parser.ts
├── validator.ts
├── types/
├── utils/
└── README.md
```

Setiap Engine harus memiliki dokumentasi penggunaan.

---

# 6. Engine Lifecycle

Alur eksekusi Engine.

```text
Initialize

↓

Load Configuration

↓

Open Browser

↓

Authenticate

↓

Execute Task

↓

Collect Data

↓

Parse Result

↓

Return Result

↓

Cleanup
```

Setiap tahap harus mengembalikan status keberhasilan atau kegagalan.

---

# 7. Engine Capabilities

Engine dapat menyediakan satu atau lebih kemampuan berikut.

- Keyword Search
- Profile Scraping
- Post Scraping
- Comment Scraping
- Hashtag Scraping
- Media Download
- Metadata Collection

Capability harus dideklarasikan pada Manifest.

---

# 8. Browser Interaction

Engine menggunakan Browser Runtime untuk.

- Membuka halaman
- Navigasi
- Login
- Klik
- Scroll
- Input Text
- Screenshot
- Download File

Engine tidak boleh membuat Browser Instance sendiri.

---

# 9. Data Collection

Data yang dikumpulkan harus divalidasi sebelum dikirim ke Runtime.

Contoh data.

- Post ID
- Author
- Username
- Content
- URL
- Published Date
- Like Count
- Comment Count
- Share Count
- Media URL

Field tambahan dapat ditambahkan sesuai karakteristik platform.

---

# 10. Result Format

Seluruh hasil scraping menggunakan format yang konsisten.

Contoh.

```json
{
  "platform": "twitter",
  "type": "post",
  "collectedAt": "2025-01-01T10:00:00Z",
  "data": {}
}
```

Result akan diproses lebih lanjut oleh Data Normalizer.

---

# 11. Error Handling

Engine harus menangani kondisi berikut.

- Login Failed
- Network Error
- Timeout
- Rate Limited
- Page Changed
- Invalid Configuration
- Browser Closed

Engine tidak boleh menyebabkan Browser Runtime berhenti ketika terjadi Error.

---

# 12. Configuration

Konfigurasi Engine meliputi.

- Timeout
- Retry
- Delay
- Headless Mode
- Proxy
- Locale
- Language

Konfigurasi diberikan oleh Runtime saat Engine dijalankan.

---

# 13. Testing

Setiap Engine minimal memiliki.

- Unit Test
- Integration Test
- Runtime Compatibility Test

Engine baru harus diuji sebelum didaftarkan ke Engine Registry.

---

# 14. Best Practices

- Gunakan Runtime SDK untuk seluruh operasi Browser.
- Hindari Hardcoded Selector jika memungkinkan.
- Gunakan Retry untuk operasi yang rentan gagal.
- Validasi seluruh hasil scraping.
- Bersihkan Resource sebelum Engine selesai.
- Dokumentasikan perubahan Selector dan Workflow.

---

# 15. Business Rules

EDK-001

Engine wajib memiliki Manifest.

---

EDK-002

Engine hanya dijalankan oleh Browser Runtime.

---

EDK-003

Engine tidak boleh mengakses Database secara langsung.

---

EDK-004

Engine wajib mengembalikan Result sesuai format standar.

---

EDK-005

Engine harus mendukung mekanisme Retry dan Timeout.

---

EDK-006

Engine wajib kompatibel dengan Runtime SDK.

---

EDK-007

Engine harus melepaskan seluruh Resource setelah selesai.

---

# 16. Architecture Decision Record

ADR-001

Runtime SDK menjadi lapisan komunikasi antara Engine dan Browser.

---

ADR-002

Format Result distandarkan agar mudah diproses oleh Data Pipeline.

---

ADR-003

Setiap Engine dikembangkan secara independen agar mudah diperbarui.

---

ADR-004

Manifest menjadi sumber informasi utama mengenai kemampuan Engine.

---

# End of Document