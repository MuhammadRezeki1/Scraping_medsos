# Cloudflare Tunnel untuk SIOS

Konfigurasi ini mempublikasikan hanya SIOS Web melalui:

```text
https://asmorostudio.my.id -> http://127.0.0.1:3000
```

Core API, Engine Orchestrator, database, message broker, cache, dan scraping
engines tetap hanya dapat diakses dari mesin lokal. Permintaan browser ke
`/api/v1/*` diteruskan oleh Next.js ke Core API menggunakan rewrite internal.

## Prasyarat

- Zone `asmorostudio.my.id` aktif di akun Cloudflare.
- SIOS Web merespons di `http://127.0.0.1:3000`.
- Core API merespons di `http://127.0.0.1:3310`.
- Engine Orchestrator aktif di `http://127.0.0.1:3320`.
- `cloudflared` sudah terpasang dan akun Cloudflare sudah diautentikasi.

## Membuat tunnel lokal

Jalankan dari root repository:

```powershell
.\.tools\cloudflared.exe tunnel login
.\.tools\cloudflared.exe tunnel create sios-asmorostudio
.\.tools\cloudflared.exe tunnel route dns sios-asmorostudio asmorostudio.my.id
```

Salin `config.example.yml` ke `.runtime/cloudflared/config.yml`, lalu ganti
`<WINDOWS_USER>` dan `<TUNNEL_UUID>` dengan nilai yang dibuat oleh
`cloudflared`.

Jalankan tunnel:

```powershell
.\.tools\cloudflared.exe tunnel --config .\.runtime\cloudflared\config.yml run sios-asmorostudio
```

## Menjalankan otomatis

Setelah tunnel manual terverifikasi, pasang sebagai Windows Service dari
PowerShell Administrator. Untuk local-managed tunnel, service berjalan sebagai
`LocalSystem`, sehingga file runtime ditempatkan di:

```text
C:\Cloudflared\bin\cloudflared.exe
C:\Windows\System32\config\systemprofile\.cloudflared\config.yml
C:\Windows\System32\config\systemprofile\.cloudflared\<TUNNEL_UUID>.json
```

Nilai `ImagePath` service harus berbentuk:

```text
"C:\Cloudflared\bin\cloudflared.exe" --config=C:\Windows\System32\config\systemprofile\.cloudflared\config.yml tunnel run
```

Periksa hasil instalasi:

```powershell
Get-Service cloudflared
sc.exe qc cloudflared
```

Status yang diharapkan adalah `Running` dengan startup `Automatic`.

Jika service lama macet di `StopPending`, ambil PID menggunakan
`sc.exe queryex cloudflared`, hentikan hanya PID service tersebut dari terminal
Administrator, lalu mulai kembali service. Jangan menghentikan connector manual
sebelum connector service sudah terlihat pada `cloudflared tunnel info`.

## Pemeriksaan

```powershell
.\.tools\cloudflared.exe tunnel list
curl.exe -I https://asmorostudio.my.id
```

Hasil yang diharapkan:

- domain mengembalikan respons HTTPS;
- login SIOS dapat dibuka;
- `/api/v1/health` dapat diakses melalui domain;
- port `3310`, `3320`, database, Redis, RabbitMQ, dan engine tidak dipublikasikan;
- hostname lain yang tidak dikonfigurasi menerima HTTP 404.

## Keamanan

- Jangan commit `cert.pem`, file `<TUNNEL_UUID>.json`, token tunnel, atau `.env`.
- Jangan membuat ingress publik langsung ke API, database, Redis, RabbitMQ,
  atau scraping engine.
- Rotasi semua API key atau secret yang pernah dibagikan melalui chat atau
  kanal tidak aman sebelum sistem digunakan untuk produksi.
- Jika aplikasi hanya untuk tim internal, tambahkan Cloudflare Access di depan
  hostname ini. Jika aplikasi memang ditujukan untuk pengguna umum, pertahankan
  autentikasi SIOS dan rate limit pada API.
