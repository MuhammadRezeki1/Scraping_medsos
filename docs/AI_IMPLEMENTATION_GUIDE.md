# AI Implementation Guide

## Rules
- Jangan mengarang.
- Audit package sebelum install.
- Gunakan dokumentasi resmi.
- Discovery -> Audit -> Implementasi -> Validasi.
- Satu langkah satu perubahan.

## Async Report Generation

Analisis laporan tidak dijalankan di dalam request HTTP panjang. Core API hanya
membuat job persisten dan menerbitkan ID job ke RabbitMQ.

```text
Frontend
  -> POST create AI job
  <- PROCESSING + jobId
  -> polling GET status

RabbitMQ worker
  -> load input dari ReportAiJob
  -> kumpulkan hasil scraping
  -> proses AI
  -> simpan result
  -> COMPLETED atau FAILED
```

Endpoint:

- `POST /api/v1/reports/scraping/ai-jobs`
- `POST /api/v1/reports/scraping/intelligence-jobs`
- `GET /api/v1/reports/scraping/ai-jobs/:jobId`

Status job:

- `PROCESSING`: job sudah tersimpan dan sedang menunggu atau diproses worker.
- `COMPLETED`: hasil tersedia pada field `result`.
- `FAILED`: proses terminal gagal dan alasan tersedia pada `errorMessage`.

Frontend menyimpan `jobId` pada session storage dan melakukan polling setiap
1,5 detik. Refresh atau perpindahan halaman tidak membatalkan job. RabbitMQ
memakai durable queue `sios.report.ai.jobs`, persistent message, publisher
confirm, dan acknowledgement setelah processor menyimpan terminal state.
