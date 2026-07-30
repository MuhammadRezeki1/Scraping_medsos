# 04 — ENV Instagram Engine

File:

```text
instagram-fastapi-template/.env
```

Contoh local:

```env
APP_NAME="Instagram Engine"
APP_ENV="local"
API_V1_PREFIX="/api/v1"

DATABASE_URL="postgresql+asyncpg://postgres:postgres@localhost:5432/instagram"
REDIS_URL="redis://localhost:6379/1"

INSTAGRAM_PUBLIC_ADMIN_KEY="admin_instagram_local_123456789"
INSTAGRAM_PUBLIC_CLIENT_NAME="result-instagram"
INSTAGRAM_PUBLIC_WEBHOOK_SECRET="instagram_webhook_secret_local"

INSTAGRAM_PUBLIC_JOB_DISPATCH_MODE="inline"
INSTAGRAM_WEBHOOK_DISPATCH_MODE="inline"

INSTAGRAM_GLOBAL_MAX_CONCURRENT_JOBS=1
INSTAGRAM_GLOBAL_MIN_JOB_GAP_SECONDS=30
INSTAGRAM_GLOBAL_MAX_JOBS_PER_HOUR=60

INSTAGRAM_DEFAULT_JOB_TIMEOUT_SECONDS=300
INSTAGRAM_MAX_WEBHOOK_ATTEMPTS=5

APP_ENCRYPTION_KEY="change_me_for_production"
```

Jika memakai docker compose Instagram DB baru:

```env
DATABASE_URL="postgresql+asyncpg://postgres:postgres@localhost:5433/instagram"
REDIS_URL="redis://localhost:6380/0"
```

---

## ENV result-instagram

File:

```text
result-instagram/backend/.env
```

```env
PORT=3011

INSTAGRAM_ENGINE_BASE_URL="http://127.0.0.1:8100"
INSTAGRAM_ENGINE_API_KEY="instagram_live_xxx"

INSTAGRAM_WEBHOOK_SECRET="ig_whsec_xxx"
INSTAGRAM_WEBHOOK_ENDPOINT_ID="ig_wep_xxx"
INSTAGRAM_WEBHOOK_CALLBACK_URL="http://127.0.0.1:3011/api/webhooks/instagram"

DATABASE_PATH="./data/result-instagram.sqlite"
FRONTEND_ORIGIN="http://127.0.0.1:5184"
```

Frontend:

```env
VITE_RESULT_INSTAGRAM_RECEIVER_URL="http://127.0.0.1:3011"
```
