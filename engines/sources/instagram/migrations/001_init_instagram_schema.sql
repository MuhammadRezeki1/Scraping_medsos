-- ============================================================
-- Instagram Engine Database Schema
-- PostgreSQL init/migration script
-- Database target: instagram
-- ============================================================

BEGIN;

-- ============================================================
-- 0. EXTENSIONS
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================
-- 1. ENUM-LIKE CHECK VALUES
-- PostgreSQL native ENUM sengaja tidak dipakai agar migration
-- lebih mudah direvisi saat development.
-- ============================================================

-- ============================================================
-- 2. INSTAGRAM API CLIENTS
-- Satu row = satu sistem/client backend yang memakai Instagram Engine.
-- Contoh: result-instagram, client-test-ig-a, client-test-ig-b.
-- ============================================================

CREATE TABLE IF NOT EXISTS instagram_api_clients (
    id BIGSERIAL PRIMARY KEY,

    client_uid TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,

    api_key_hash TEXT,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'active', 'disabled', 'suspended')),

    scopes JSONB NOT NULL DEFAULT '["ACTORS:RUN","JOBS:READ","WEBHOOKS:RECEIVE"]'::jsonb,

    rate_limit_per_minute INTEGER NOT NULL DEFAULT 60,
    max_jobs_per_hour INTEGER NOT NULL DEFAULT 20,
    max_concurrent_jobs INTEGER NOT NULL DEFAULT 1,
    priority_weight INTEGER NOT NULL DEFAULT 1,

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    last_used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_instagram_api_clients_status
    ON instagram_api_clients(status);

CREATE INDEX IF NOT EXISTS idx_instagram_api_clients_name
    ON instagram_api_clients(name);

-- ============================================================
-- 3. INSTAGRAM WEBHOOK ENDPOINTS
-- Satu client bisa punya beberapa endpoint, tapi satu default endpoint.
-- Webhook secret disimpan encrypted/plain sesuai mode development.
-- Production: wajib encrypted.
-- ============================================================

CREATE TABLE IF NOT EXISTS instagram_webhook_endpoints (
    id BIGSERIAL PRIMARY KEY,

    endpoint_uid TEXT NOT NULL UNIQUE,
    client_id BIGINT NOT NULL REFERENCES instagram_api_clients(id) ON DELETE CASCADE,

    url TEXT NOT NULL,
    secret_encrypted TEXT,

    status TEXT NOT NULL DEFAULT 'unverified'
        CHECK (status IN ('unverified', 'verified', 'disabled', 'failed')),

    is_default BOOLEAN NOT NULL DEFAULT FALSE,

    verify_challenge TEXT,
    verified_at TIMESTAMPTZ,

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_instagram_client_endpoint_url UNIQUE (client_id, url)
);

CREATE INDEX IF NOT EXISTS idx_instagram_webhook_endpoints_client_id
    ON instagram_webhook_endpoints(client_id);

CREATE INDEX IF NOT EXISTS idx_instagram_webhook_endpoints_status
    ON instagram_webhook_endpoints(status);

CREATE INDEX IF NOT EXISTS idx_instagram_webhook_endpoints_is_default
    ON instagram_webhook_endpoints(is_default);

-- Hanya boleh satu default endpoint per client.
CREATE UNIQUE INDEX IF NOT EXISTS uq_instagram_default_endpoint_per_client
    ON instagram_webhook_endpoints(client_id)
    WHERE is_default = TRUE;

-- ============================================================
-- 4. INSTAGRAM ACTOR CATALOG
-- Menyimpan actor resmi yang bisa dipakai Engine dan dashboard.
-- ============================================================

CREATE TABLE IF NOT EXISTS instagram_actor_catalog (
    id BIGSERIAL PRIMARY KEY,

    actor_id TEXT NOT NULL UNIQUE,
    canonical_actor_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,

    category TEXT NOT NULL DEFAULT 'general',
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'disabled', 'deprecated')),

    required_params JSONB NOT NULL DEFAULT '[]'::jsonb,
    optional_params JSONB NOT NULL DEFAULT '[]'::jsonb,
    default_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
    output_schema JSONB NOT NULL DEFAULT '{}'::jsonb,

    min_gap_seconds INTEGER NOT NULL DEFAULT 30,
    max_concurrent INTEGER NOT NULL DEFAULT 1,
    cache_ttl_seconds INTEGER NOT NULL DEFAULT 300,

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_instagram_actor_catalog_status
    ON instagram_actor_catalog(status);

CREATE INDEX IF NOT EXISTS idx_instagram_actor_catalog_category
    ON instagram_actor_catalog(category);

-- ============================================================
-- 5. INSTAGRAM SCRAPE JOBS
-- Semua request actor disimpan sebagai job.
-- ============================================================

CREATE TABLE IF NOT EXISTS instagram_scrape_jobs (
    id BIGSERIAL PRIMARY KEY,

    job_uid TEXT NOT NULL UNIQUE,

    client_id BIGINT NOT NULL REFERENCES instagram_api_clients(id) ON DELETE RESTRICT,
    webhook_endpoint_id BIGINT REFERENCES instagram_webhook_endpoints(id) ON DELETE SET NULL,

    actor TEXT NOT NULL,
    canonical_actor TEXT NOT NULL,

    mode TEXT NOT NULL DEFAULT 'async'
        CHECK (mode IN ('sync', 'async')),

    status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'expired')),

    params JSONB NOT NULL DEFAULT '{}'::jsonb,
    requested_fields JSONB NOT NULL DEFAULT '[]'::jsonb,

    callback_url TEXT,

    cache_key TEXT,
    cache_hit BOOLEAN NOT NULL DEFAULT FALSE,
    source_job_uid TEXT,

    celery_task_id TEXT,
    queue_name TEXT NOT NULL DEFAULT 'instagram_public',

    progress_total INTEGER NOT NULL DEFAULT 1,
    progress_current INTEGER NOT NULL DEFAULT 0,
    progress_percentage NUMERIC(5,2) NOT NULL DEFAULT 0,

    error_code TEXT,
    error_message TEXT,
    error_details JSONB,

    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_instagram_scrape_jobs_client_id
    ON instagram_scrape_jobs(client_id);

CREATE INDEX IF NOT EXISTS idx_instagram_scrape_jobs_status
    ON instagram_scrape_jobs(status);

CREATE INDEX IF NOT EXISTS idx_instagram_scrape_jobs_actor
    ON instagram_scrape_jobs(actor);

CREATE INDEX IF NOT EXISTS idx_instagram_scrape_jobs_created_at
    ON instagram_scrape_jobs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_instagram_scrape_jobs_cache_key
    ON instagram_scrape_jobs(cache_key);

CREATE INDEX IF NOT EXISTS idx_instagram_scrape_jobs_client_status
    ON instagram_scrape_jobs(client_id, status);

-- ============================================================
-- 6. INSTAGRAM SCRAPE RESULTS
-- Satu job bisa punya banyak item hasil.
-- ============================================================

CREATE TABLE IF NOT EXISTS instagram_scrape_results (
    id BIGSERIAL PRIMARY KEY,

    result_uid TEXT NOT NULL UNIQUE,
    job_id BIGINT NOT NULL REFERENCES instagram_scrape_jobs(id) ON DELETE CASCADE,
    client_id BIGINT NOT NULL REFERENCES instagram_api_clients(id) ON DELETE RESTRICT,

    actor TEXT NOT NULL,
    item_type TEXT NOT NULL DEFAULT 'generic',

    external_id TEXT,
    url TEXT,
    author_username TEXT,

    raw_item JSONB NOT NULL DEFAULT '{}'::jsonb,
    mapped_item JSONB NOT NULL DEFAULT '{}'::jsonb,

    scraped_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_instagram_scrape_results_job_id
    ON instagram_scrape_results(job_id);

CREATE INDEX IF NOT EXISTS idx_instagram_scrape_results_client_id
    ON instagram_scrape_results(client_id);

CREATE INDEX IF NOT EXISTS idx_instagram_scrape_results_actor
    ON instagram_scrape_results(actor);

CREATE INDEX IF NOT EXISTS idx_instagram_scrape_results_external_id
    ON instagram_scrape_results(external_id);

CREATE INDEX IF NOT EXISTS idx_instagram_scrape_results_created_at
    ON instagram_scrape_results(created_at DESC);

-- ============================================================
-- 7. INSTAGRAM WEBHOOK DELIVERIES
-- Outbox table untuk delivery webhook.
-- ============================================================

CREATE TABLE IF NOT EXISTS instagram_webhook_deliveries (
    id BIGSERIAL PRIMARY KEY,

    delivery_uid TEXT NOT NULL UNIQUE,

    client_id BIGINT NOT NULL REFERENCES instagram_api_clients(id) ON DELETE RESTRICT,
    job_id BIGINT NOT NULL REFERENCES instagram_scrape_jobs(id) ON DELETE CASCADE,
    webhook_endpoint_id BIGINT REFERENCES instagram_webhook_endpoints(id) ON DELETE SET NULL,

    event TEXT NOT NULL,
    callback_url TEXT NOT NULL,

    payload JSONB NOT NULL DEFAULT '{}'::jsonb,

    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processing', 'delivered', 'retrying', 'failed')),

    http_status INTEGER,
    response_body TEXT,

    attempt_count INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    next_retry_at TIMESTAMPTZ,

    error_code TEXT,
    error_message TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    delivered_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_instagram_webhook_deliveries_client_id
    ON instagram_webhook_deliveries(client_id);

CREATE INDEX IF NOT EXISTS idx_instagram_webhook_deliveries_job_id
    ON instagram_webhook_deliveries(job_id);

CREATE INDEX IF NOT EXISTS idx_instagram_webhook_deliveries_status
    ON instagram_webhook_deliveries(status);

CREATE INDEX IF NOT EXISTS idx_instagram_webhook_deliveries_next_retry_at
    ON instagram_webhook_deliveries(next_retry_at);

CREATE INDEX IF NOT EXISTS idx_instagram_webhook_deliveries_created_at
    ON instagram_webhook_deliveries(created_at DESC);

-- ============================================================
-- 8. INSTAGRAM PUBLIC API LOGS
-- Untuk audit request client ke public API.
-- ============================================================

CREATE TABLE IF NOT EXISTS instagram_public_api_logs (
    id BIGSERIAL PRIMARY KEY,

    request_uid TEXT NOT NULL UNIQUE,

    client_id BIGINT REFERENCES instagram_api_clients(id) ON DELETE SET NULL,
    job_id BIGINT REFERENCES instagram_scrape_jobs(id) ON DELETE SET NULL,

    method TEXT NOT NULL,
    path TEXT NOT NULL,
    status_code INTEGER,

    ip_address TEXT,
    user_agent TEXT,

    request_body JSONB,
    response_body JSONB,

    error_code TEXT,
    error_message TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_instagram_public_api_logs_client_id
    ON instagram_public_api_logs(client_id);

CREATE INDEX IF NOT EXISTS idx_instagram_public_api_logs_path
    ON instagram_public_api_logs(path);

CREATE INDEX IF NOT EXISTS idx_instagram_public_api_logs_created_at
    ON instagram_public_api_logs(created_at DESC);

-- ============================================================
-- 9. INSTAGRAM SESSION ACCOUNTS
-- Untuk menyimpan metadata session/cookie Instagram.
-- Jangan simpan cookie plaintext di production.
-- ============================================================

CREATE TABLE IF NOT EXISTS instagram_session_accounts (
    id BIGSERIAL PRIMARY KEY,

    session_uid TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,

    username TEXT,
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'cooldown', 'disabled', 'expired', 'banned', 'challenge_required')),

    cookie_storage_path TEXT,
    cookie_encrypted TEXT,

    last_used_at TIMESTAMPTZ,
    cooldown_until TIMESTAMPTZ,

    failure_count INTEGER NOT NULL DEFAULT 0,
    success_count INTEGER NOT NULL DEFAULT 0,

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_instagram_session_accounts_status
    ON instagram_session_accounts(status);

CREATE INDEX IF NOT EXISTS idx_instagram_session_accounts_cooldown_until
    ON instagram_session_accounts(cooldown_until);

-- ============================================================
-- 10. INSTAGRAM LIMITER STATE
-- Menyimpan status limiter global/actor/client/circuit breaker.
-- ============================================================

CREATE TABLE IF NOT EXISTS instagram_limiter_state (
    id BIGSERIAL PRIMARY KEY,

    scope TEXT NOT NULL
        CHECK (scope IN ('global', 'client', 'actor', 'session')),

    scope_key TEXT NOT NULL,

    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'cooldown', 'paused', 'blocked')),

    running_count INTEGER NOT NULL DEFAULT 0,
    error_count INTEGER NOT NULL DEFAULT 0,

    last_run_at TIMESTAMPTZ,
    paused_until TIMESTAMPTZ,

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_instagram_limiter_scope_key UNIQUE (scope, scope_key)
);

CREATE INDEX IF NOT EXISTS idx_instagram_limiter_state_scope
    ON instagram_limiter_state(scope);

CREATE INDEX IF NOT EXISTS idx_instagram_limiter_state_status
    ON instagram_limiter_state(status);

-- ============================================================
-- 11. INSTAGRAM ADMIN AUDIT LOGS
-- Mencatat aksi admin/super admin.
-- ============================================================

CREATE TABLE IF NOT EXISTS instagram_admin_audit_logs (
    id BIGSERIAL PRIMARY KEY,

    audit_uid TEXT NOT NULL UNIQUE,

    admin_identifier TEXT,
    action TEXT NOT NULL,
    target_type TEXT,
    target_uid TEXT,

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_instagram_admin_audit_logs_action
    ON instagram_admin_audit_logs(action);

CREATE INDEX IF NOT EXISTS idx_instagram_admin_audit_logs_created_at
    ON instagram_admin_audit_logs(created_at DESC);

-- ============================================================
-- 12. UPDATED_AT TRIGGER
-- ============================================================

CREATE OR REPLACE FUNCTION instagram_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_instagram_api_clients_updated_at ON instagram_api_clients;
CREATE TRIGGER trg_instagram_api_clients_updated_at
BEFORE UPDATE ON instagram_api_clients
FOR EACH ROW EXECUTE FUNCTION instagram_set_updated_at();

DROP TRIGGER IF EXISTS trg_instagram_webhook_endpoints_updated_at ON instagram_webhook_endpoints;
CREATE TRIGGER trg_instagram_webhook_endpoints_updated_at
BEFORE UPDATE ON instagram_webhook_endpoints
FOR EACH ROW EXECUTE FUNCTION instagram_set_updated_at();

DROP TRIGGER IF EXISTS trg_instagram_actor_catalog_updated_at ON instagram_actor_catalog;
CREATE TRIGGER trg_instagram_actor_catalog_updated_at
BEFORE UPDATE ON instagram_actor_catalog
FOR EACH ROW EXECUTE FUNCTION instagram_set_updated_at();

DROP TRIGGER IF EXISTS trg_instagram_scrape_jobs_updated_at ON instagram_scrape_jobs;
CREATE TRIGGER trg_instagram_scrape_jobs_updated_at
BEFORE UPDATE ON instagram_scrape_jobs
FOR EACH ROW EXECUTE FUNCTION instagram_set_updated_at();

DROP TRIGGER IF EXISTS trg_instagram_webhook_deliveries_updated_at ON instagram_webhook_deliveries;
CREATE TRIGGER trg_instagram_webhook_deliveries_updated_at
BEFORE UPDATE ON instagram_webhook_deliveries
FOR EACH ROW EXECUTE FUNCTION instagram_set_updated_at();

DROP TRIGGER IF EXISTS trg_instagram_session_accounts_updated_at ON instagram_session_accounts;
CREATE TRIGGER trg_instagram_session_accounts_updated_at
BEFORE UPDATE ON instagram_session_accounts
FOR EACH ROW EXECUTE FUNCTION instagram_set_updated_at();

DROP TRIGGER IF EXISTS trg_instagram_limiter_state_updated_at ON instagram_limiter_state;
CREATE TRIGGER trg_instagram_limiter_state_updated_at
BEFORE UPDATE ON instagram_limiter_state
FOR EACH ROW EXECUTE FUNCTION instagram_set_updated_at();

-- ============================================================
-- 13. SEED ACTOR CATALOG
-- ============================================================

INSERT INTO instagram_actor_catalog (
    actor_id,
    canonical_actor_id,
    name,
    description,
    category,
    required_params,
    optional_params,
    default_fields,
    output_schema,
    min_gap_seconds,
    max_concurrent,
    cache_ttl_seconds
)
VALUES
(
    'profile_summary',
    'profile_summary',
    'Profile Summary',
    'Mengambil ringkasan profil Instagram: username, full name, bio, followers, following, post count, verified, private, profile picture.',
    'profile',
    '["username"]'::jsonb,
    '["include_profile_pic"]'::jsonb,
    '["username","full_name","bio","followers_count","following_count","posts_count","is_verified","is_private","profile_pic_url","scraped_at"]'::jsonb,
    '{}'::jsonb,
    15,
    1,
    1800
),
(
    'profile_posts',
    'profile_posts',
    'Profile Posts',
    'Mengambil daftar postingan terbaru dari profil Instagram.',
    'profile',
    '["username"]'::jsonb,
    '["max_posts","include_reels"]'::jsonb,
    '["post_id","shortcode","url","caption","media_type","like_count","comment_count","taken_at","thumbnail_url","scraped_at"]'::jsonb,
    '{}'::jsonb,
    60,
    1,
    900
),
(
    'post_stats',
    'post_stats',
    'Post Stats',
    'Mengambil statistik post/reels Instagram: likes, comments, plays/views jika tersedia, caption, owner, timestamp.',
    'post',
    '["post_url"]'::jsonb,
    '["include_caption"]'::jsonb,
    '["post_id","shortcode","url","caption","owner.username","like_count","comment_count","play_count","media_type","taken_at","scraped_at"]'::jsonb,
    '{}'::jsonb,
    20,
    1,
    300
),
(
    'post_comments',
    'post_comments',
    'Post Comments',
    'Mengambil komentar dari postingan/reels Instagram.',
    'post',
    '["post_url"]'::jsonb,
    '["max_comments","include_replies"]'::jsonb,
    '["comment_id","text","author.username","like_count","created_at","replies_count","scraped_at"]'::jsonb,
    '{}'::jsonb,
    90,
    1,
    600
),
(
    'post_likes',
    'post_likes',
    'Post Likes',
    'Mengambil daftar akun yang like postingan jika session dan permission memungkinkan.',
    'post',
    '["post_url"]'::jsonb,
    '["max_likes"]'::jsonb,
    '["user_id","username","full_name","is_verified","profile_pic_url","scraped_at"]'::jsonb,
    '{}'::jsonb,
    120,
    1,
    600
),
(
    'reels_stats',
    'reels_stats',
    'Reels Stats',
    'Mengambil statistik reels Instagram: plays/views, likes, comments, caption, owner.',
    'reels',
    '["reel_url"]'::jsonb,
    '["include_caption"]'::jsonb,
    '["reel_id","shortcode","url","caption","owner.username","play_count","like_count","comment_count","taken_at","scraped_at"]'::jsonb,
    '{}'::jsonb,
    30,
    1,
    300
),
(
    'hashtag_search',
    'hashtag_search',
    'Hashtag Search',
    'Mencari postingan berdasarkan hashtag Instagram.',
    'search',
    '["hashtag"]'::jsonb,
    '["max_posts","sort"]'::jsonb,
    '["post_id","shortcode","url","caption","owner.username","like_count","comment_count","media_type","taken_at","scraped_at"]'::jsonb,
    '{}'::jsonb,
    120,
    1,
    900
),
(
    'keyword_search',
    'keyword_search',
    'Keyword Search',
    'Mencari konten Instagram berdasarkan keyword melalui strategi scraping/search yang tersedia.',
    'search',
    '["keyword"]'::jsonb,
    '["max_posts","max_hashtags"]'::jsonb,
    '["post_id","shortcode","url","caption","owner.username","like_count","comment_count","media_type","hashtags","scraped_at"]'::jsonb,
    '{}'::jsonb,
    120,
    1,
    900
)
ON CONFLICT (actor_id) DO UPDATE SET
    canonical_actor_id = EXCLUDED.canonical_actor_id,
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    category = EXCLUDED.category,
    required_params = EXCLUDED.required_params,
    optional_params = EXCLUDED.optional_params,
    default_fields = EXCLUDED.default_fields,
    min_gap_seconds = EXCLUDED.min_gap_seconds,
    max_concurrent = EXCLUDED.max_concurrent,
    cache_ttl_seconds = EXCLUDED.cache_ttl_seconds,
    updated_at = NOW();

-- Alias lama/opsional agar dashboard bisa resolve nama actor berbeda.
INSERT INTO instagram_actor_catalog (
    actor_id,
    canonical_actor_id,
    name,
    description,
    category,
    required_params,
    optional_params,
    default_fields,
    min_gap_seconds,
    max_concurrent,
    cache_ttl_seconds,
    status
)
VALUES
(
    'profile_detail',
    'profile_summary',
    'Profile Detail Alias',
    'Alias untuk profile_summary.',
    'alias',
    '["username"]'::jsonb,
    '[]'::jsonb,
    '[]'::jsonb,
    15,
    1,
    1800,
    'active'
),
(
    'post_detail',
    'post_stats',
    'Post Detail Alias',
    'Alias untuk post_stats.',
    'alias',
    '["post_url"]'::jsonb,
    '[]'::jsonb,
    '[]'::jsonb,
    20,
    1,
    300,
    'active'
)
ON CONFLICT (actor_id) DO UPDATE SET
    canonical_actor_id = EXCLUDED.canonical_actor_id,
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    status = EXCLUDED.status,
    updated_at = NOW();

-- ============================================================
-- 14. DEFAULT LIMITER STATE
-- ============================================================

INSERT INTO instagram_limiter_state (scope, scope_key, status, metadata)
VALUES
('global', 'instagram', 'active', '{"max_concurrent_jobs":1,"min_gap_seconds":30,"max_jobs_per_hour":60}'::jsonb)
ON CONFLICT (scope, scope_key) DO NOTHING;

COMMIT;
