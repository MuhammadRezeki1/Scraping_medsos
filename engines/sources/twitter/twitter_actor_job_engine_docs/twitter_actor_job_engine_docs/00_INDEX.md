# 00 — Index Dokumentasi Twitter/X Actor Job Engine

## Urutan Membaca

1. **01_ARCHITECTURE_BLUEPRINT.md**  
   Berisi konsep besar sistem actor job engine seperti Apify.

2. **02_FEATURES.md**  
   Berisi daftar fitur yang harus dibuat: actor registry, job queue, webhook, limiter, mapper, API key, audit log.

3. **03_DATABASE_SCHEMA_AND_DOCKER_INIT.md**  
   Berisi panduan database PostgreSQL, Docker command, table yang dibuat, dan cara verifikasi schema.

4. **04_API_ENDPOINTS.md**  
   Berisi rancangan endpoint public, admin, dan internal.

5. **05_IMPLEMENTATION_ROADMAP.md**  
   Berisi urutan implementasi paling aman dari tahap awal sampai profesional.

6. **sql/init_twitter_actor_schema.sql**  
   File SQL yang langsung bisa dijalankan ke database `twitter`.

7. **scripts/run_init_twitter_schema.cmd**  
   Script CMD untuk menjalankan schema ke Docker PostgreSQL container `aimos-postgres`.

## Target Project

```text
tweeter-actor/
```

## Target Database

```text
Database: twitter
Schema  : public
Tables  : twitter_*
```

## Target Docker Container

```text
aimos-postgres
```
