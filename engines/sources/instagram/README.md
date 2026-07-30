# Instagram Engine

FastAPI backend mandiri untuk Instagram Engine dengan schema `instagram_*`, repository async, endpoint admin/public, PostgreSQL, dan Redis.

## Run Local

```powershell
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
docker compose up -d instagram-postgres instagram-redis
uvicorn app.main:app --host 127.0.0.1 --port 8100 --reload
```

Docs API:

```text
http://127.0.0.1:8100/docs
```

## Docker

```powershell
docker compose up -d --build
```

## Apply SQL ke Database Existing

```powershell
Get-Content .\sql\001_init_instagram_schema.sql | docker exec -i <NAMA_CONTAINER_POSTGRES> psql -U postgres -d instagram
```

Validasi tabel:

```sql
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name LIKE 'instagram_%'
ORDER BY table_name;
```

## Endpoint

Admin memakai header:

```text
X-Instagram-Admin-Key: admin_instagram_local_123456789
```

Public memakai header:

```text
X-Instagram-API-Key: <api_key_dari_endpoint_credentials>
```

Flow cepat:

```text
POST /api/v1/admin/instagram/clients
POST /api/v1/admin/instagram/clients/{client_uid}/credentials
GET  /api/v1/public/instagram/actors
POST /api/v1/public/instagram/actors/run
GET  /api/v1/public/instagram/jobs/{job_uid}
GET  /api/v1/public/instagram/jobs/{job_uid}/result
```

Cookie session Instagram bisa di-inject langsung dari hasil export Cookie Editor:

```text
POST /api/v1/admin/instagram/session/cookies
GET  /api/v1/admin/instagram/session
DELETE /api/v1/admin/instagram/session
```

Header:

```text
X-Instagram-Admin-Key: admin_instagram_local_123456789
Content-Type: application/json
```

Body `POST /session/cookies` boleh langsung array mentah:

```json
[
  {
    "domain": ".instagram.com",
    "name": "sessionid",
    "path": "/",
    "value": "..."
  }
]
```

Semua response memakai envelope:

```json
{
  "success": true,
  "message": "OK",
  "data": {},
  "error": null,
  "meta": {}
}
```
