# 02 — Database Table Design Instagram Engine

Database:

```text
instagram
```

---

## 1. instagram_api_clients

Menyimpan client/sistem yang memakai Instagram Engine.

Contoh client:

```text
result-instagram
client-ig-a
client-ig-b
```

Field penting:

```text
client_uid
name
api_key_hash
status
scopes
rate_limit_per_minute
max_jobs_per_hour
max_concurrent_jobs
priority_weight
last_used_at
```

---

## 2. instagram_webhook_endpoints

Menyimpan callback URL client.

Contoh:

```text
http://127.0.0.1:3011/api/webhooks/instagram
```

Field penting:

```text
endpoint_uid
client_id
url
secret_encrypted
status
is_default
verify_challenge
verified_at
```

Status:

```text
unverified
verified
disabled
failed
```

---

## 3. instagram_actor_catalog

Menyimpan daftar actor Instagram.

Actor awal:

```text
profile_summary
profile_posts
post_stats
post_comments
post_likes
reels_stats
hashtag_search
keyword_search
```

Field penting:

```text
actor_id
canonical_actor_id
name
description
category
required_params
optional_params
default_fields
min_gap_seconds
max_concurrent
cache_ttl_seconds
```

---

## 4. instagram_scrape_jobs

Menyimpan semua request run actor.

Field penting:

```text
job_uid
client_id
webhook_endpoint_id
actor
canonical_actor
mode
status
params
requested_fields
callback_url
cache_key
cache_hit
source_job_uid
celery_task_id
queue_name
progress_total
progress_current
error_code
error_message
started_at
finished_at
```

Status:

```text
queued
running
completed
failed
cancelled
expired
```

---

## 5. instagram_scrape_results

Menyimpan hasil item per job.

Field penting:

```text
result_uid
job_id
client_id
actor
item_type
external_id
url
author_username
raw_item
mapped_item
scraped_at
```

Kenapa `raw_item` dan `mapped_item` dipisah?

```text
raw_item
→ data asli dari scraper.

mapped_item
→ data yang sudah dirapikan untuk API/dashboard.
```

---

## 6. instagram_webhook_deliveries

Outbox untuk webhook.

Field penting:

```text
delivery_uid
client_id
job_id
webhook_endpoint_id
event
callback_url
payload
status
http_status
response_body
attempt_count
max_attempts
next_retry_at
error_code
error_message
delivered_at
```

Status:

```text
pending
processing
delivered
retrying
failed
```

---

## 7. instagram_public_api_logs

Log request public API client.

Dipakai untuk:

```text
audit
rate limit
debug
monitoring
```

Field penting:

```text
request_uid
client_id
job_id
method
path
status_code
ip_address
user_agent
request_body
response_body
error_code
error_message
```

---

## 8. instagram_session_accounts

Metadata session/cookie Instagram.

Field penting:

```text
session_uid
label
username
status
cookie_storage_path
cookie_encrypted
last_used_at
cooldown_until
failure_count
success_count
```

Status:

```text
active
cooldown
disabled
expired
banned
challenge_required
```

---

## 9. instagram_limiter_state

Menyimpan status limiter global/client/actor/session.

Field penting:

```text
scope
scope_key
status
running_count
error_count
last_run_at
paused_until
metadata
```

Scope:

```text
global
client
actor
session
```

Status:

```text
active
cooldown
paused
blocked
```

---

## 10. instagram_admin_audit_logs

Mencatat aktivitas admin.

Action contoh:

```text
create_client
verify_endpoint
issue_credentials
rotate_api_key
rotate_webhook_secret
update_limits
retry_delivery
disable_client
```
