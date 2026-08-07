# Setup Backend TikTok

Backend TikTok adalah satu-satunya aplikasi di folder source ini. UI tersedia melalui OMEGA `apps/web`.

## Lokal Python

```powershell
cd engines\sources\tiktok\backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
playwright install chromium
uvicorn main:app --host 127.0.0.1 --port 8001
```

## Runtime SIOS

Gunakan compose utama agar adapter dan volume session terhubung dengan benar:

```powershell
docker compose --env-file .env -f infrastructure\docker-compose.social.local.yml up -d --no-build tiktok-backend tiktok-adapter
```

Session disimpan pada volume `infrastructure_sios-tiktok-session`. Jangan membuat frontend atau session store lain di dalam source engine karena OMEGA sudah menyediakan UI dan session manager terpusat.
