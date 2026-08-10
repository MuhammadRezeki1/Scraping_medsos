# Operasi dan Perawatan O.M.E.G.A

## Pemeriksaan harian

1. Buka System Monitor sebagai System Administrator.
2. Pastikan snapshot telemetri lebih baru dari dua interval kolektor.
3. Periksa CPU per core, RAM, storage, network, queue depth, worker heartbeat, job gagal, dan scheduler terlewat.
4. Periksa AI Routing; provider yang gagal tidak boleh menghentikan pembentukan laporan karena fallback lokal tetap tersedia.
5. Tinjau job `Retrying`, `Timeout`, atau kegagalan berulang sebelum menaikkan concurrency.

Nilai default telemetri adalah koleksi tiap 30 detik. `SYSTEM_METRICS_PROBE_TIMEOUT_MS` membatasi probe hardware background, bukan waktu respons dashboard. Dashboard selalu membaca snapshot terakhir agar UI tidak menunggu deteksi GPU/storage.

## Pemeriksaan mingguan

- Tinjau tren 7 hari dan kapasitas storage.
- Ekspor backup PostgreSQL dan uji bahwa file dapat dibaca.
- Periksa ukuran volume Docker, log, dan artefak laporan.
- Jalankan `pnpm config:check`, typecheck, test, dan build pada staging.
- Periksa credential/session platform yang mendekati kedaluwarsa.
- Ekspor dataset seed hanya bila snapshot distribusi memang perlu diperbarui.

## Backup dan restore PostgreSQL

```bash
docker compose --env-file .env -f infrastructure/docker-compose.yml exec -T postgres \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > "backup-$(date +%F-%H%M).dump"
```

Restore harus dilakukan ke database kosong/staging terlebih dahulu untuk verifikasi. Hentikan worker penulis saat restore produksi agar tidak ada write bersamaan.

## Kebijakan log dan disk

- Log runtime, `.turbo`, `.next`, `dist`, `__pycache__`, dan `tmp` adalah generated artifact; jangan commit.
- Terapkan rotasi Docker log dan simpan log operasional sesuai kebutuhan audit.
- Jangan menghapus `apps/api/prisma/migrations`, dataset seed, source engine, laporan final yang masih dibutuhkan, atau volume database.
- Alert storage harus ditindak sebelum 90%; penambahan scraping dapat meningkatkan database dan media cache dengan cepat.

## Queue dan worker

- Pause queue hanya melalui System Monitor agar RBAC, konfirmasi, dan audit log tercatat.
- Job aktif dibiarkan selesai ketika queue dijeda.
- Naikkan concurrency satu tingkat per perubahan dan amati CPU, RAM, error rate, serta latency database.
- Worker dianggap tidak sehat bila heartbeat lebih lama dari 90 detik. Pastikan service benar-benar mati sebelum menambah instance pengganti agar tidak terjadi pemrosesan ganda.

## Scheduler

- Pastikan `nextRunAt` bergerak setelah eksekusi.
- Keyword lama menggunakan snapshot terbaru dan hanya mencari platform yang datanya belum memenuhi kebutuhan; keyword baru masuk priority queue untuk pengumpulan awal.
- Jadwal berikutnya menggunakan dataset terbaru yang tersedia lalu mengambil komentar pada posting yang lolos filter jadwal.
- Jangan menghapus scheduler yang sedang `Running`; lakukan cancel/pause dari UI dan tunggu status terminal.

## Prosedur update

1. Backup database.
2. Catat commit aktif dan hasil health check.
3. Pull dengan `--ff-only`.
4. Install dependency dengan lockfile, jalankan migration deploy, test/build, lalu restart service.
5. Verifikasi health API, halaman login, System Monitor, queue consumer, dan satu job non-destruktif.

## Penanganan insiden

- Dashboard telemetri gagal: periksa `/api/v1/health`, autentikasi/RBAC, log API, lalu koneksi database.
- Telemetri stale: periksa log `SystemWorkloadService`, beban proses, dan timeout probe.
- Queue menumpuk: jangan langsung scale; periksa worker heartbeat, error berulang, rate limit platform, dan kapasitas hardware.
- AI provider gagal: periksa AI Routing, endpoint, model, quota, dan timeout; laporan tetap dapat dibentuk melalui fallback lokal.
- Scraper lambat: bedakan waktu pencarian posting, antrean/rate limit, dan pengambilan komentar. Jangan menilai dari persentase gabungan saja.
