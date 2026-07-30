# 00 — README Instagram Schema Docker Init

File utama:

```text
sql/001_init_instagram_schema.sql
```

File docker:

```text
docker/docker-compose.instagram-db.yml
```

Dokumen:

```text
01-STRUKTUR-PROJECT-INSTAGRAM-ENGINE.md
02-DATABASE-TABLE-DESIGN.md
03-DOCKER-INIT-POSTGRES.md
04-ENV-INSTAGRAM-ENGINE.md
05-PROMPT-CODEX-INSTAGRAM-SCHEMA.md
```

Urutan baca:

```text
1. 00-README-INSTAGRAM-SCHEMA-DOCKER.md
2. 01-STRUKTUR-PROJECT-INSTAGRAM-ENGINE.md
3. 02-DATABASE-TABLE-DESIGN.md
4. 03-DOCKER-INIT-POSTGRES.md
5. 04-ENV-INSTAGRAM-ENGINE.md
6. 05-PROMPT-CODEX-INSTAGRAM-SCHEMA.md
```

Urutan eksekusi cepat:

```powershell
Get-Content .\sql\001_init_instagram_schema.sql | docker exec -i <NAMA_CONTAINER_POSTGRES> psql -U postgres -d instagram
```
