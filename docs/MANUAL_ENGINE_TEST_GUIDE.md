# Panduan Uji Manual Engine SIOS

Panduan ini tidak dijalankan otomatis. Jalankan langkah berikut hanya ketika Docker Desktop sudah
siap dan Anda ingin melakukan pengujian.

## Kondisi runtime yang diharapkan

- Core PostgreSQL, Redis, dan RabbitMQ tetap hidup selama aplikasi digunakan.
- Redis dibatasi `128mb` dan container Redis dibatasi `192m`.
- Engine sosial tidak di-prewarm saat API menyala.
- Klik **Engine ON** atau mulai scraping akan menyalakan engine yang dibutuhkan.
- Hanya satu platform engine berjalan pada satu waktu.
- Engine tidak dimatikan selama masih ada job `queued`, `running`, atau `retrying`.
- Setelah seluruh job platform terminal dan idle selama 120 detik, engine dimatikan otomatis.
- Scheduler menyelesaikan seluruh pencarian dan komentar satu platform sebelum pindah platform.

## 1. Pemeriksaan offline

```powershell
pnpm config:check
pnpm --filter api test
pnpm --filter @sios/engine-orchestrator test
```

Perintah ini tidak membutuhkan Docker dan tidak menjalankan scraping.
Pada mesin dengan RAM usable sekitar 12,8 GB, jalankan `test`, `typecheck`, dan `build` secara
bergantian, bukan paralel, agar worker TypeScript/Next.js tidak membuat lonjakan RAM.
Jika build web dilakukan saat `next start` masih hidup, jalankan `pnpm web:repair` setelah build.
Perintah tersebut hanya memperbaiki proses web port 3300 dan memverifikasi seluruh asset CSS/JS;
tidak menyalakan Docker atau engine.

## 2. Menyalakan komponen inti untuk uji

Jalankan pada terminal terpisah:

```powershell
docker compose --env-file .env -f infrastructure/docker-compose.local.yml up -d postgres redis rabbitmq
pnpm --filter @sios/engine-orchestrator dev
pnpm dev:api:manual
pnpm --filter web dev
```

Jangan menyalakan container engine secara manual. Biarkan tombol **Engine ON** atau permintaan
scraping menyalakannya melalui runtime manager.

## 3. Urutan uji satu per satu

1. Instagram `keyword_search`, mode **Eksplisit**, maksimal 10 posting.
2. Instagram query yang sama, mode **Umum**, maksimal 10 posting.
3. Instagram `hashtag_search` dengan kedua mode.
4. Tunggu seluruh komentar Instagram terminal.
5. TikTok `keyword_search` dan `hashtag_search` dengan pola yang sama.
6. Tunggu seluruh komentar TikTok terminal.
7. Twitter/X `twitter_search_tweets`.
8. News `keyword_search`.
9. Pastikan AI Analysis baru mulai setelah indikator pending bernilai nol.
10. Pastikan Executive Summary muncul setelah AI Analysis selesai.
11. Buka Top 10, lalu ekspor Excel untuk likes, komentar, dan views.

Gunakan satu query lebih dulu, misalnya `Mentan Amran`. Setelah alur lengkap berhasil, masukkan
seluruh daftar query pada form laporan terjadwal.

## 4. Tanda hasil benar

- Status `completed` tidak boleh tampil sebagai sukses bila jumlah record nol; hasil kosong menjadi
  kegagalan yang memiliki pesan penyebab.
- Mode **Eksplisit** mengikat istilah konteks secara ketat.
- Mode **Umum** memperluas pencarian, tetapi tetap menerapkan kelompok konteks, rentang tanggal,
  deduplikasi, dan ranking engagement.
- Platform berikutnya tidak mulai selama pencarian atau komentar platform sebelumnya masih aktif.
- Top 10 tersedia terpisah menurut likes, komentar, dan views untuk Instagram, TikTok, dan Twitter/X.
- Workbook ekspor memiliki sheet data lengkap serta sheet ranking per platform/metrik.
- Ringkasan AI membahas sumber yang benar-benar tersedia dan tidak berjalan saat job masih pending.

## 5. Pemeriksaan RAM saat uji

```powershell
docker stats --no-stream
```

Jika satu engine masih hidup lebih dari sekitar dua menit setelah semua job terminal, periksa status
job di halaman Engine. Jangan menghapus Redis: antrean engine, scheduler, dan AI menggunakan Redis.
Jika WSL tetap besar setelah semua container dihentikan, tutup Docker Desktop lalu jalankan
`wsl --shutdown`; batas WSL berikutnya akan mengikuti konfigurasi `.wslconfig`.
