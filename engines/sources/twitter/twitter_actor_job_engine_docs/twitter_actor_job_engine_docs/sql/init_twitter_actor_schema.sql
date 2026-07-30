-- ============================================================
-- Twitter/X Actor Job Engine Schema
-- Target database: twitter
-- Container example: aimos-postgres
-- Safe to run multiple times because tables use IF NOT EXISTS
-- ============================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================
-- 1. CLIENTS / API CONSUMERS
-- ============================================================

CREATE TABLE IF NOT EXISTS twitter_clients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_uid VARCHAR(100) UNIQUE NOT NULL,
    name VARCHAR(150) NOT NULL,
    api_key_hash TEXT,
    scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
    rate_limit_per_minute INTEGER NOT NULL DEFAULT 30,
    max_jobs_per_hour INTEGER NOT NULL DEFAULT 100,
    max_concurrent_jobs INTEGER NOT NULL DEFAULT 2,
    priority_weight INTEGER NOT NULL DEFAULT 1,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_twitter_clients_client_uid
    ON twitter_clients(client_uid);

CREATE INDEX IF NOT EXISTS idx_twitter_clients_is_active
    ON twitter_clients(is_active);

-- ============================================================
-- 2. ACTOR CATALOG
-- ============================================================

CREATE TABLE IF NOT EXISTS twitter_actors (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id VARCHAR(100) UNIQUE NOT NULL,
    name VARCHAR(150) NOT NULL,
    description TEXT,
    category VARCHAR(100) NOT NULL DEFAULT 'twitter',
    input_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
    output_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
    allowed_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
    supported_modes JSONB NOT NULL DEFAULT '["sync", "async"]'::jsonb,
    recommended_mode VARCHAR(20) NOT NULL DEFAULT 'async',
    default_limit INTEGER,
    max_limit INTEGER,
    min_gap_seconds INTEGER NOT NULL DEFAULT 0,
    max_concurrent INTEGER NOT NULL DEFAULT 1,
    cache_ttl_seconds INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_twitter_actors_actor_id
    ON twitter_actors(actor_id);

CREATE INDEX IF NOT EXISTS idx_twitter_actors_is_active
    ON twitter_actors(is_active);

-- ============================================================
-- 3. JOBS
-- ============================================================

CREATE TABLE IF NOT EXISTS twitter_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_uid VARCHAR(120) UNIQUE NOT NULL,
    client_id UUID REFERENCES twitter_clients(id) ON DELETE SET NULL,
    actor_id VARCHAR(100) NOT NULL,
    mode VARCHAR(20) NOT NULL DEFAULT 'async',
    status VARCHAR(30) NOT NULL DEFAULT 'queued',
    params JSONB NOT NULL DEFAULT '{}'::jsonb,
    requested_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
    callback_url TEXT,

    progress_current INTEGER NOT NULL DEFAULT 0,
    progress_total INTEGER,
    progress_percentage INTEGER,
    progress_message TEXT,

    total_items INTEGER NOT NULL DEFAULT 0,
    error_code VARCHAR(100),
    error_message TEXT,
    error_detail JSONB NOT NULL DEFAULT '{}'::jsonb,

    queued_at TIMESTAMP NOT NULL DEFAULT NOW(),
    started_at TIMESTAMP,
    finished_at TIMESTAMP,
    expired_at TIMESTAMP,

    retry_count INTEGER NOT NULL DEFAULT 0,
    max_retries INTEGER NOT NULL DEFAULT 3,
    parent_job_id UUID REFERENCES twitter_jobs(id) ON DELETE SET NULL,

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_twitter_jobs_mode
        CHECK (mode IN ('sync', 'async')),

    CONSTRAINT chk_twitter_jobs_status
        CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'expired'))
);

CREATE INDEX IF NOT EXISTS idx_twitter_jobs_job_uid
    ON twitter_jobs(job_uid);

CREATE INDEX IF NOT EXISTS idx_twitter_jobs_client_id
    ON twitter_jobs(client_id);

CREATE INDEX IF NOT EXISTS idx_twitter_jobs_actor_id
    ON twitter_jobs(actor_id);

CREATE INDEX IF NOT EXISTS idx_twitter_jobs_status
    ON twitter_jobs(status);

CREATE INDEX IF NOT EXISTS idx_twitter_jobs_created_at
    ON twitter_jobs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_twitter_jobs_client_status
    ON twitter_jobs(client_id, status);

-- ============================================================
-- 4. RAW RESULTS
-- ============================================================

CREATE TABLE IF NOT EXISTS twitter_job_raw_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID NOT NULL REFERENCES twitter_jobs(id) ON DELETE CASCADE,
    item_type VARCHAR(60) NOT NULL,
    item_uid TEXT,
    raw JSONB NOT NULL,
    scraped_at TIMESTAMP NOT NULL DEFAULT NOW(),
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_twitter_raw_results_job_id
    ON twitter_job_raw_results(job_id);

CREATE INDEX IF NOT EXISTS idx_twitter_raw_results_item_type
    ON twitter_job_raw_results(item_type);

CREATE INDEX IF NOT EXISTS idx_twitter_raw_results_item_uid
    ON twitter_job_raw_results(item_uid);

CREATE INDEX IF NOT EXISTS idx_twitter_raw_results_raw_gin
    ON twitter_job_raw_results USING GIN(raw);

-- ============================================================
-- 5. MAPPED RESULTS
-- ============================================================

CREATE TABLE IF NOT EXISTS twitter_job_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID NOT NULL REFERENCES twitter_jobs(id) ON DELETE CASCADE,
    item_type VARCHAR(60) NOT NULL,
    item_uid TEXT,
    data JSONB NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_twitter_results_job_id
    ON twitter_job_results(job_id);

CREATE INDEX IF NOT EXISTS idx_twitter_results_item_type
    ON twitter_job_results(item_type);

CREATE INDEX IF NOT EXISTS idx_twitter_results_item_uid
    ON twitter_job_results(item_uid);

CREATE INDEX IF NOT EXISTS idx_twitter_results_data_gin
    ON twitter_job_results USING GIN(data);

-- ============================================================
-- 6. WEBHOOK ENDPOINTS
-- ============================================================

CREATE TABLE IF NOT EXISTS twitter_webhook_endpoints (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    endpoint_uid VARCHAR(120) UNIQUE NOT NULL,
    client_id UUID REFERENCES twitter_clients(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    url TEXT NOT NULL,
    secret_encrypted TEXT,
    events JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    last_verified_at TIMESTAMP,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_twitter_webhook_endpoints_client_id
    ON twitter_webhook_endpoints(client_id);

CREATE INDEX IF NOT EXISTS idx_twitter_webhook_endpoints_is_active
    ON twitter_webhook_endpoints(is_active);

-- ============================================================
-- 7. WEBHOOK DELIVERIES / OUTBOX
-- ============================================================

CREATE TABLE IF NOT EXISTS twitter_webhook_deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    delivery_uid VARCHAR(120) UNIQUE NOT NULL,
    client_id UUID REFERENCES twitter_clients(id) ON DELETE SET NULL,
    job_id UUID REFERENCES twitter_jobs(id) ON DELETE CASCADE,
    webhook_endpoint_id UUID REFERENCES twitter_webhook_endpoints(id) ON DELETE SET NULL,
    event VARCHAR(120) NOT NULL,
    callback_url TEXT NOT NULL,
    payload JSONB NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'pending',
    http_status INTEGER,
    response_body TEXT,
    error_message TEXT,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    next_retry_at TIMESTAMP,
    delivered_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_twitter_webhook_delivery_status
        CHECK (status IN ('pending', 'processing', 'delivered', 'retrying', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_twitter_webhook_deliveries_delivery_uid
    ON twitter_webhook_deliveries(delivery_uid);

CREATE INDEX IF NOT EXISTS idx_twitter_webhook_deliveries_job_id
    ON twitter_webhook_deliveries(job_id);

CREATE INDEX IF NOT EXISTS idx_twitter_webhook_deliveries_status
    ON twitter_webhook_deliveries(status);

CREATE INDEX IF NOT EXISTS idx_twitter_webhook_deliveries_next_retry
    ON twitter_webhook_deliveries(next_retry_at);

-- ============================================================
-- 8. SCRAPER ACCOUNT METADATA
-- Important:
-- twscrape tetap menyimpan session utama di SQLite:
-- data/twitter_accounts.db
-- Tabel ini hanya untuk tracking metadata akun, bukan menyimpan cookie raw.
-- ============================================================

CREATE TABLE IF NOT EXISTS twitter_scraper_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_uid VARCHAR(120) UNIQUE NOT NULL,
    username VARCHAR(150),
    source VARCHAR(50) NOT NULL DEFAULT 'twscrape',
    db_path TEXT NOT NULL DEFAULT 'data/twitter_accounts.db',
    proxy_url TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_used_at TIMESTAMP,
    last_error TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_twitter_scraper_accounts_uid
    ON twitter_scraper_accounts(account_uid);

CREATE INDEX IF NOT EXISTS idx_twitter_scraper_accounts_active
    ON twitter_scraper_accounts(is_active);

-- ============================================================
-- 9. AUDIT LOGS
-- ============================================================

CREATE TABLE IF NOT EXISTS twitter_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID,
    actor_id VARCHAR(100),
    job_id UUID,
    action VARCHAR(120) NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address VARCHAR(100),
    user_agent TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_twitter_audit_logs_client_id
    ON twitter_audit_logs(client_id);

CREATE INDEX IF NOT EXISTS idx_twitter_audit_logs_actor_id
    ON twitter_audit_logs(actor_id);

CREATE INDEX IF NOT EXISTS idx_twitter_audit_logs_job_id
    ON twitter_audit_logs(job_id);

CREATE INDEX IF NOT EXISTS idx_twitter_audit_logs_created_at
    ON twitter_audit_logs(created_at DESC);

-- ============================================================
-- 10. SEED DEFAULT ACTORS
-- ============================================================

INSERT INTO twitter_actors (
    actor_id,
    name,
    description,
    category,
    input_schema,
    output_schema,
    allowed_fields,
    supported_modes,
    recommended_mode,
    default_limit,
    max_limit,
    min_gap_seconds,
    max_concurrent,
    cache_ttl_seconds,
    is_active
)
VALUES
(
    'twitter_search_tweets',
    'Twitter Search Tweets',
    'Scrape tweets by keyword/search query using twscrape search.',
    'twitter',
    '{
        "keyword": {"type": "string", "required": true},
        "lang": {"type": "string", "required": false, "default": "id"},
        "limit": {"type": "integer", "required": false, "default": 20, "min": 1, "max": 500},
        "product": {"type": "enum", "required": false, "default": "Latest", "values": ["Latest", "Top", "Media"]}
    }'::jsonb,
    '{"type": "tweet_list"}'::jsonb,
    '[
        "tweet_id",
        "conversation_id",
        "url",
        "content",
        "lang",
        "author.user_id",
        "author.username",
        "author.display_name",
        "author.verified",
        "stats.like_count",
        "stats.reply_count",
        "stats.retweet_count",
        "stats.quote_count",
        "stats.view_count",
        "media",
        "hashtags",
        "mentions",
        "created_at",
        "scraped_at",
        "raw"
    ]'::jsonb,
    '["sync", "async"]'::jsonb,
    'async',
    20,
    500,
    10,
    1,
    300,
    TRUE
),
(
    'twitter_profile',
    'Twitter Profile',
    'Scrape X/Twitter profile by username.',
    'twitter',
    '{
        "username": {"type": "string", "required": true}
    }'::jsonb,
    '{"type": "profile"}'::jsonb,
    '[
        "user_id",
        "username",
        "display_name",
        "description",
        "location",
        "url",
        "profile_image_url",
        "banner_url",
        "verified",
        "followers_count",
        "following_count",
        "statuses_count",
        "created_at",
        "scraped_at",
        "raw"
    ]'::jsonb,
    '["sync", "async"]'::jsonb,
    'sync',
    1,
    1,
    3,
    3,
    600,
    TRUE
),
(
    'twitter_tweet_detail',
    'Twitter Tweet Detail',
    'Scrape one tweet detail by tweet_id.',
    'twitter',
    '{
        "tweet_id": {"type": "string", "required": true}
    }'::jsonb,
    '{"type": "tweet_detail"}'::jsonb,
    '[
        "tweet_id",
        "conversation_id",
        "url",
        "content",
        "lang",
        "author.username",
        "stats.like_count",
        "stats.reply_count",
        "stats.retweet_count",
        "stats.view_count",
        "created_at",
        "scraped_at",
        "raw"
    ]'::jsonb,
    '["sync", "async"]'::jsonb,
    'sync',
    1,
    1,
    3,
    2,
    600,
    TRUE
),
(
    'twitter_tweet_replies',
    'Twitter Tweet Replies',
    'Scrape replies/comments from a tweet.',
    'twitter',
    '{
        "tweet_id": {"type": "string", "required": true},
        "limit": {"type": "integer", "required": false, "default": 20, "min": 1, "max": 500}
    }'::jsonb,
    '{"type": "reply_list"}'::jsonb,
    '[
        "parent_tweet_id",
        "reply_tweet_id",
        "content",
        "author.user_id",
        "author.username",
        "author.display_name",
        "stats.like_count",
        "stats.reply_count",
        "stats.retweet_count",
        "created_at",
        "scraped_at",
        "raw"
    ]'::jsonb,
    '["sync", "async"]'::jsonb,
    'async',
    20,
    500,
    15,
    1,
    300,
    TRUE
),
(
    'twitter_user_tweets',
    'Twitter User Tweets',
    'Scrape tweets from a specific username timeline.',
    'twitter',
    '{
        "username": {"type": "string", "required": true},
        "limit": {"type": "integer", "required": false, "default": 20, "min": 1, "max": 500}
    }'::jsonb,
    '{"type": "tweet_list"}'::jsonb,
    '[
        "tweet_id",
        "conversation_id",
        "url",
        "content",
        "lang",
        "author.username",
        "stats.like_count",
        "stats.reply_count",
        "stats.retweet_count",
        "stats.view_count",
        "created_at",
        "scraped_at",
        "raw"
    ]'::jsonb,
    '["sync", "async"]'::jsonb,
    'async',
    20,
    500,
    10,
    1,
    300,
    TRUE
),
(
    'twitter_user_media',
    'Twitter User Media',
    'Scrape media tweets from a specific username.',
    'twitter',
    '{
        "username": {"type": "string", "required": true},
        "limit": {"type": "integer", "required": false, "default": 20, "min": 1, "max": 500}
    }'::jsonb,
    '{"type": "tweet_list"}'::jsonb,
    '["tweet_id", "url", "content", "media", "author.username", "stats.like_count", "stats.view_count", "created_at", "scraped_at", "raw"]'::jsonb,
    '["sync", "async"]'::jsonb,
    'async',
    20,
    500,
    10,
    1,
    300,
    TRUE
),
(
    'twitter_followers',
    'Twitter Followers',
    'Scrape followers from a user profile.',
    'twitter',
    '{
        "username": {"type": "string", "required": true},
        "limit": {"type": "integer", "required": false, "default": 20, "min": 1, "max": 500}
    }'::jsonb,
    '{"type": "profile_list"}'::jsonb,
    '["user_id", "username", "display_name", "description", "verified", "followers_count", "following_count", "scraped_at", "raw"]'::jsonb,
    '["async"]'::jsonb,
    'async',
    20,
    500,
    30,
    1,
    600,
    TRUE
),
(
    'twitter_following',
    'Twitter Following',
    'Scrape following accounts from a user profile.',
    'twitter',
    '{
        "username": {"type": "string", "required": true},
        "limit": {"type": "integer", "required": false, "default": 20, "min": 1, "max": 500}
    }'::jsonb,
    '{"type": "profile_list"}'::jsonb,
    '["user_id", "username", "display_name", "description", "verified", "followers_count", "following_count", "scraped_at", "raw"]'::jsonb,
    '["async"]'::jsonb,
    'async',
    20,
    500,
    30,
    1,
    600,
    TRUE
),
(
    'twitter_retweeters',
    'Twitter Retweeters',
    'Scrape accounts that retweeted a tweet.',
    'twitter',
    '{
        "tweet_id": {"type": "string", "required": true},
        "limit": {"type": "integer", "required": false, "default": 20, "min": 1, "max": 500}
    }'::jsonb,
    '{"type": "profile_list"}'::jsonb,
    '["user_id", "username", "display_name", "verified", "followers_count", "scraped_at", "raw"]'::jsonb,
    '["async"]'::jsonb,
    'async',
    20,
    500,
    30,
    1,
    600,
    TRUE
),
(
    'twitter_trends',
    'Twitter Trends',
    'Scrape X/Twitter trends category.',
    'twitter',
    '{
        "category": {"type": "enum", "required": false, "default": "news", "values": ["news", "sport", "entertainment"]}
    }'::jsonb,
    '{"type": "trend_list"}'::jsonb,
    '["name", "url", "tweet_count", "category", "scraped_at", "raw"]'::jsonb,
    '["sync", "async"]'::jsonb,
    'sync',
    20,
    100,
    10,
    2,
    300,
    TRUE
)
ON CONFLICT (actor_id) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    category = EXCLUDED.category,
    input_schema = EXCLUDED.input_schema,
    output_schema = EXCLUDED.output_schema,
    allowed_fields = EXCLUDED.allowed_fields,
    supported_modes = EXCLUDED.supported_modes,
    recommended_mode = EXCLUDED.recommended_mode,
    default_limit = EXCLUDED.default_limit,
    max_limit = EXCLUDED.max_limit,
    min_gap_seconds = EXCLUDED.min_gap_seconds,
    max_concurrent = EXCLUDED.max_concurrent,
    cache_ttl_seconds = EXCLUDED.cache_ttl_seconds,
    is_active = EXCLUDED.is_active,
    updated_at = NOW();

-- ============================================================
-- 11. SEED DEFAULT DEV CLIENT
-- API key hash masih placeholder.
-- Nanti ganti dari backend saat fitur issue API key sudah dibuat.
-- ============================================================

INSERT INTO twitter_clients (
    client_uid,
    name,
    api_key_hash,
    scopes,
    rate_limit_per_minute,
    max_jobs_per_hour,
    max_concurrent_jobs,
    priority_weight,
    metadata
)
VALUES (
    'dev-twitter-client',
    'Development Twitter Client',
    NULL,
    '["ACTORS:RUN", "JOBS:READ", "WEBHOOKS:RECEIVE"]'::jsonb,
    30,
    100,
    2,
    1,
    '{"source": "seed"}'::jsonb
)
ON CONFLICT (client_uid) DO UPDATE SET
    name = EXCLUDED.name,
    scopes = EXCLUDED.scopes,
    rate_limit_per_minute = EXCLUDED.rate_limit_per_minute,
    max_jobs_per_hour = EXCLUDED.max_jobs_per_hour,
    max_concurrent_jobs = EXCLUDED.max_concurrent_jobs,
    priority_weight = EXCLUDED.priority_weight,
    updated_at = NOW();

COMMIT;
