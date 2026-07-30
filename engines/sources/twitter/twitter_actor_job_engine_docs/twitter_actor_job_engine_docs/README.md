# Twitter/X Actor Job Engine Docs

Paket dokumen ini menggabungkan dua dokumen sebelumnya:

1. `TWITTER_ACTOR_JOB_ENGINE_BLUEPRINT.md`
2. `TWITTER_DOCKER_INIT_SCHEMA.md`

Dokumen sudah dipecah menjadi beberapa file agar lebih mudah dipakai saat implementasi project `tweeter-actor`.

## Isi Paket

```text
twitter_actor_job_engine_docs/
├── README.md
├── 00_INDEX.md
├── 01_ARCHITECTURE_BLUEPRINT.md
├── 02_FEATURES.md
├── 03_DATABASE_SCHEMA_AND_DOCKER_INIT.md
├── 04_API_ENDPOINTS.md
├── 05_IMPLEMENTATION_ROADMAP.md
├── sql/
│   └── init_twitter_actor_schema.sql
└── scripts/
    └── run_init_twitter_schema.cmd
```

## Target

Membuat project Twitter/X scraper berbasis `twscrape` menjadi sistem actor profesional seperti Apify:

```text
Public Actor API
Job Engine
Worker Queue
Result Mapper
Webhook Outbox
Rate Limiter
PostgreSQL Storage
Admin Monitoring
```

## Jalankan Init Schema

Pastikan container PostgreSQL Anda aktif:

```cmd
docker ps
```

Target yang digunakan:

```text
Container: aimos-postgres
Database : twitter
User     : postgres
```

Jalankan dari folder project:

```cmd
docker cp db\init_twitter_actor_schema.sql aimos-postgres:/tmp/init_twitter_actor_schema.sql
docker exec -it aimos-postgres psql -U postgres -d twitter -f /tmp/init_twitter_actor_schema.sql
```

Atau pakai file `.cmd`:

```cmd
scripts\run_init_twitter_schema.cmd
```
