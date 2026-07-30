# Twitter Actor Engine Postman Guide

Base URL lokal:

```text
http://127.0.0.1:8001
```

API key dev:

```text
set manually in Postman environment
```

Import file berikut ke Postman:

```text
docs/postman/Twitter Actor Engine.postman_environment.json
docs/postman/Twitter Actor Engine.postman_collection.json
```

## Environment Variables

| Variable | Default | Fungsi |
|---|---|---|
| `base_url` | `http://127.0.0.1:8001` | URL FastAPI lokal |
| `api_key` | `replace_with_your_api_key` | Header `X-API-Key` untuk public API |
| `username` | `xdevelopers` | Username contoh |
| `tweet_id` | `1234567890123456789` | Tweet ID contoh |
| `job_id` | kosong | Diisi otomatis dari response `actors/run` |
| `callback_url` | `https://example.com/webhook/twitter` | URL callback webhook contoh |

## Health

### `GET /`

Cek metadata root API.

### `GET /health`

Cek server hidup.

## Public Actor API

Semua endpoint public butuh header:

```http
X-API-Key: {{api_key}}
```

### `GET /api/v1/public/twitter/actors`

Mengambil katalog actor yang tersedia.

### `GET /api/v1/public/twitter/actors/{actor_id}`

Mengambil detail satu actor, termasuk input schema, allowed fields, supported modes, dan limit.

### `POST /api/v1/public/twitter/actors/run`

Menjalankan actor. Body umum:

```json
{
  "actor": "twitter_profile",
  "mode": "sync",
  "params": {
    "username": "{{username}}"
  },
  "fields": ["username", "display_name", "followers_count"],
  "callback_url": null
}
```

Mode:

| Mode | Perilaku |
|---|---|
| `sync` | Request menunggu scraping selesai dan langsung mengembalikan `items` |
| `async` | Response cepat dengan `job_id`; proses berjalan lewat background task |

Status job:

```text
queued -> running -> completed
queued -> running -> failed
queued -> cancelled
```

## Actor Jobs

### `twitter_search_tweets`

Fungsi: search tweet berdasarkan keyword.

Recommended mode: `async`

Params:

```json
{
  "keyword": "prabowo",
  "lang": "id",
  "limit": 10,
  "product": "Latest"
}
```

Fields umum:

```json
["tweet_id", "url", "content", "author.username", "stats.like_count", "created_at", "scraped_at"]
```

### `twitter_profile`

Fungsi: ambil profile user.

Recommended mode: `sync`

Params:

```json
{
  "username": "{{username}}"
}
```

Fields umum:

```json
["username", "display_name", "description", "followers_count", "following_count", "verified", "scraped_at"]
```

### `twitter_tweet_detail`

Fungsi: ambil detail satu tweet.

Recommended mode: `sync`

Params:

```json
{
  "tweet_id": "{{tweet_id}}"
}
```

Fields umum:

```json
["tweet_id", "url", "content", "author.username", "stats.like_count", "created_at", "scraped_at"]
```

### `twitter_tweet_replies`

Fungsi: ambil replies/komentar tweet.

Recommended mode: `async`

Params:

```json
{
  "tweet_id": "{{tweet_id}}",
  "limit": 20
}
```

Fields umum:

```json
["reply_tweet_id", "content", "author.username", "stats.like_count", "created_at", "scraped_at"]
```

### `twitter_user_tweets`

Fungsi: ambil tweet dari timeline user.

Recommended mode: `async`

Params:

```json
{
  "username": "{{username}}",
  "limit": 20
}
```

### `twitter_user_media`

Fungsi: ambil tweet media dari user.

Recommended mode: `async`

Params:

```json
{
  "username": "{{username}}",
  "limit": 20
}
```

### `twitter_followers`

Fungsi: ambil daftar followers user.

Supported mode: `async`

Params:

```json
{
  "username": "{{username}}",
  "limit": 20
}
```

### `twitter_following`

Fungsi: ambil daftar akun yang di-follow user.

Supported mode: `async`

Params:

```json
{
  "username": "{{username}}",
  "limit": 20
}
```

### `twitter_retweeters`

Fungsi: ambil akun yang me-retweet tweet.

Supported mode: `async`

Params:

```json
{
  "tweet_id": "{{tweet_id}}",
  "limit": 20
}
```

### `twitter_trends`

Fungsi: ambil trend X/Twitter.

Recommended mode: `sync`

Params:

```json
{
  "category": "news",
  "limit": 20
}
```

Category valid:

```text
trending, news, sport, entertainment
```

## Public Job API

### `GET /api/v1/public/twitter/jobs`

List job milik client API key.

Query:

```text
limit=50
```

### `GET /api/v1/public/twitter/jobs/{job_id}`

Ambil status job.

### `GET /api/v1/public/twitter/jobs/{job_id}/result`

Ambil mapped result job.

### `POST /api/v1/public/twitter/jobs/{job_id}/retry`

Retry job yang statusnya `failed`, `cancelled`, atau `expired`.

### `POST /api/v1/public/twitter/jobs/{job_id}/cancel`

Cancel job yang belum terminal.

## Internal Scraper API

Endpoint ini untuk debugging internal, tidak memakai API key.

### `POST /api/v1/twitter/search`

Body:

```json
{
  "keyword": "prabowo",
  "lang": "id",
  "limit": 10,
  "product": "Latest"
}
```

### `POST /api/v1/twitter/profile`

Body:

```json
{
  "username": "{{username}}"
}
```

### `POST /api/v1/twitter/tweet/detail`

Body:

```json
{
  "tweet_id": "{{tweet_id}}"
}
```

### `POST /api/v1/twitter/tweet/replies`

Body:

```json
{
  "tweet_id": "{{tweet_id}}",
  "limit": 20
}
```

### `GET /api/v1/twitter/user/{username}/tweets?limit=20`

Ambil tweet user tanpa job engine.

### `GET /api/v1/twitter/user/{username}/media?limit=20`

Ambil media tweet user tanpa job engine.

## Error Code Penting

| Code | Arti |
|---|---|
| `INVALID_API_KEY` | Header API key kosong/salah |
| `INSUFFICIENT_SCOPE` | API key tidak punya scope |
| `ACTOR_NOT_FOUND` | Actor tidak terdaftar |
| `INVALID_ACTOR_MODE` | Mode tidak didukung actor |
| `INVALID_ACTOR_PARAMS` | Params tidak valid |
| `INVALID_FIELDS` | Field tidak ada di allowed fields actor |
| `JOB_NOT_FOUND` | Job tidak ada atau bukan milik client |
| `JOB_ALREADY_RUNNING` | Retry tidak boleh untuk job aktif/completed |
| `JOB_CANCELLED` | Job sudah terminal |
| `SCRAPER_FAILED` | Error dari twscrape/X |
