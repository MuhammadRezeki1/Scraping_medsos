# TikTok Source Engine

Folder ini hanya berisi backend/engine TikTok. Antarmuka pengguna OMEGA berada di `apps/web`; tidak ada frontend terpisah di source engine.

## Struktur aktif

```text
tiktok/
├── backend/                 # FastAPI bridge dan scraper Python
├── .env.example             # konfigurasi backend standalone
├── docker-compose.yml       # backend-only untuk penggunaan standalone
└── README.md
```

Runtime SIOS tidak menggunakan compose standalone di folder ini. Integrasi aktif didefinisikan di `infrastructure/docker-compose.social.local.yml`:

```text
apps/web → apps/api → engine-orchestrator → tiktok-adapter → tiktok-backend
```

Dengan demikian, kode frontend lama tidak ikut build, tidak ikut container runtime, dan tidak menjadi bagian logic engine TikTok.

## Validasi tanpa scraping

```powershell
docker compose -f infrastructure/docker-compose.social.local.yml config
docker compose -f engines/sources/tiktok/docker-compose.yml config
python -m py_compile engines/sources/tiktok/backend/main.py
```

Perintah di atas hanya memvalidasi konfigurasi dan sintaks; tidak menjalankan actor scraping.
