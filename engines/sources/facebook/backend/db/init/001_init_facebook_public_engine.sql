-- ============================================================
-- FB Scraper Public Engine Init Schema
-- Database target  : facebook
-- Schema target    : public
-- Purpose          : multi-client public API, worker queue, job/result storage,
--                    rate limit metadata, webhook outbox, audit logs,
--                    actor registry, cache, circuit breaker, session accounts.
-- Safe to rerun    : YES, uses IF NOT EXISTS where possible.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 0. EXTENSIONS
-- ------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ------------------------------------------------------------
-- 1. ENUM TYPES
-- ------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'facebook_client_status') THEN
    CREATE TYPE facebook_client_status AS ENUM ('pending', 'active', 'suspended', 'disabled', 'deleted');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'facebook_api_key_status') THEN
    CREATE TYPE facebook_api_key_status AS ENUM ('active', 'revoked', 'expired');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'facebook_job_status') THEN
    CREATE TYPE facebook_job_status AS ENUM ('queued', 'running', 'completed', 'failed', 'cancelled', 'expired');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'facebook_job_mode') THEN
    CREATE TYPE facebook_job_mode AS ENUM ('sync', 'async');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'facebook_webhook_status') THEN
    CREATE TYPE facebook_webhook_status AS ENUM ('unverified', 'verified', 'disabled');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'facebook_delivery_status') THEN
    CREATE TYPE facebook_delivery_status AS ENUM ('pending', 'delivering', 'delivered', 'retrying', 'failed', 'cancelled');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'facebook_actor_status') THEN
    CREATE TYPE facebook_actor_status AS ENUM ('enabled', 'disabled', 'maintenance');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'facebook_breaker_status') THEN
    CREATE TYPE facebook_breaker_status AS ENUM ('closed', 'open', 'half_open');
  END IF;
END $$;

-- ------------------------------------------------------------
-- 2. COMMON updated_at TRIGGER FUNCTION
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_facebook_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ------------------------------------------------------------
-- 3. CLIENTS AND API KEYS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.facebook_api_clients (
  id BIGSERIAL PRIMARY KEY,
  client_uid TEXT UNIQUE NOT NULL DEFAULT ('fb_cli_' || replace(gen_random_uuid()::text, '-', '')),
  name TEXT NOT NULL,
  status facebook_client_status NOT NULL DEFAULT 'pending',
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  allowed_actors JSONB NOT NULL DEFAULT '[]'::jsonb,
  rate_limit_per_minute INTEGER NOT NULL DEFAULT 30 CHECK (rate_limit_per_minute >= 0),
  max_jobs_per_hour INTEGER NOT NULL DEFAULT 10 CHECK (max_jobs_per_hour >= 0),
  max_concurrent_jobs INTEGER NOT NULL DEFAULT 1 CHECK (max_concurrent_jobs >= 0),
  priority_weight INTEGER NOT NULL DEFAULT 1 CHECK (priority_weight >= 1),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  disabled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_facebook_api_clients_status ON public.facebook_api_clients(status);
CREATE INDEX IF NOT EXISTS idx_facebook_api_clients_created_at ON public.facebook_api_clients(created_at DESC);

DROP TRIGGER IF EXISTS trg_facebook_api_clients_updated_at ON public.facebook_api_clients;
CREATE TRIGGER trg_facebook_api_clients_updated_at
BEFORE UPDATE ON public.facebook_api_clients
FOR EACH ROW EXECUTE FUNCTION public.set_facebook_updated_at();

CREATE TABLE IF NOT EXISTS public.facebook_api_keys (
  id BIGSERIAL PRIMARY KEY,
  key_uid TEXT UNIQUE NOT NULL DEFAULT ('fb_key_' || replace(gen_random_uuid()::text, '-', '')),
  client_id BIGINT NOT NULL REFERENCES public.facebook_api_clients(id) ON DELETE CASCADE,
  api_key_prefix TEXT NOT NULL,
  api_key_hash TEXT NOT NULL UNIQUE,
  status facebook_api_key_status NOT NULL DEFAULT 'active',
  scopes_override JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_facebook_api_keys_client_id ON public.facebook_api_keys(client_id);
CREATE INDEX IF NOT EXISTS idx_facebook_api_keys_status ON public.facebook_api_keys(status);
CREATE INDEX IF NOT EXISTS idx_facebook_api_keys_prefix ON public.facebook_api_keys(api_key_prefix);

-- ------------------------------------------------------------
-- 4. ACTOR REGISTRY AND LIMIT CONFIG
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.facebook_actor_configs (
  id BIGSERIAL PRIMARY KEY,
  actor TEXT UNIQUE NOT NULL,
  status facebook_actor_status NOT NULL DEFAULT 'enabled',
  description TEXT,
  queue_name TEXT NOT NULL DEFAULT 'fb_public',
  default_mode facebook_job_mode NOT NULL DEFAULT 'async',
  default_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  param_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
  limits JSONB NOT NULL DEFAULT '{}'::jsonb,
  cache_ttl_seconds INTEGER NOT NULL DEFAULT 0 CHECK (cache_ttl_seconds >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ
);

DROP TRIGGER IF EXISTS trg_facebook_actor_configs_updated_at ON public.facebook_actor_configs;
CREATE TRIGGER trg_facebook_actor_configs_updated_at
BEFORE UPDATE ON public.facebook_actor_configs
FOR EACH ROW EXECUTE FUNCTION public.set_facebook_updated_at();

INSERT INTO public.facebook_actor_configs
(actor, status, description, queue_name, default_mode, default_fields, param_schema, limits, cache_ttl_seconds)
VALUES
(
  'post_detail',
  'enabled',
  'Scrape satu postingan Facebook berdasarkan URL/post id.',
  'fb_public',
  'async',
  '["post_id","url","caption","author.name","stats.like_count","stats.comment_count","stats.share_count","scraped_at"]'::jsonb,
  '{"required":["url"],"properties":{"url":{"type":"string"},"max_comments":{"type":"integer","default":50}}}'::jsonb,
  '{"min_gap_seconds":30,"max_concurrent":1,"timeout_seconds":300}'::jsonb,
  300
),
(
  'post_comments',
  'enabled',
  'Scrape komentar dari satu postingan Facebook.',
  'fb_public',
  'async',
  '["post_id","url","comments","stats.comment_count","scraped_at"]'::jsonb,
  '{"required":["url"],"properties":{"url":{"type":"string"},"max_comments":{"type":"integer","default":200}}}'::jsonb,
  '{"min_gap_seconds":90,"max_concurrent":1,"timeout_seconds":600}'::jsonb,
  600
),
(
  'post_reactors',
  'enabled',
  'Scrape reaction/like dari postingan jika engine mendukung.',
  'fb_public',
  'async',
  '["post_id","url","reactions","scraped_at"]'::jsonb,
  '{"required":["url"],"properties":{"url":{"type":"string"},"max_reactors":{"type":"integer","default":100}}}'::jsonb,
  '{"min_gap_seconds":120,"max_concurrent":1,"timeout_seconds":600}'::jsonb,
  900
),
(
  'profile_detail',
  'enabled',
  'Scrape detail profile/page Facebook.',
  'fb_public',
  'async',
  '["profile_id","username","name","url","bio","followers_count","following_count","posts_count","verified","scraped_at"]'::jsonb,
  '{"required":["profile_url"],"properties":{"profile_url":{"type":"string"}}}'::jsonb,
  '{"min_gap_seconds":60,"max_concurrent":1,"timeout_seconds":300}'::jsonb,
  1800
),
(
  'keyword_search',
  'enabled',
  'Search Facebook berdasarkan keyword ringan.',
  'fb_public',
  'async',
  '["post_id","url","caption","author.name","stats.like_count","stats.comment_count","stats.share_count","stats.view_count","matched_via","scraped_at"]'::jsonb,
  '{"required":["keyword"],"properties":{"keyword":{"type":"string"},"max_posts":{"type":"integer","default":50},"sort_by":{"type":"string","default":"engagement"}}}'::jsonb,
  '{"min_gap_seconds":180,"max_concurrent":1,"timeout_seconds":900}'::jsonb,
  900
),
(
  'hashtag_search',
  'enabled',
  'Search Facebook berdasarkan hashtag.',
  'fb_public',
  'async',
  '["post_id","url","caption","author.name","hashtags","stats.like_count","stats.comment_count","stats.share_count","scraped_at"]'::jsonb,
  '{"required":["hashtag"],"properties":{"hashtag":{"type":"string"},"max_posts":{"type":"integer","default":50}}}'::jsonb,
  '{"min_gap_seconds":180,"max_concurrent":1,"timeout_seconds":900}'::jsonb,
  900
),
(
  'trending_search',
  'enabled',
  'Ambil postingan/reels/video trending dari feed/search.',
  'fb_public',
  'async',
  '["post_id","url","caption","author.name","content_type","stats.like_count","stats.comment_count","stats.share_count","stats.view_count","scraped_at"]'::jsonb,
  '{"required":[],"properties":{"max_posts":{"type":"integer","default":50},"content_mix_mode":{"type":"string","default":"posts_first_80_20"}}}'::jsonb,
  '{"min_gap_seconds":240,"max_concurrent":1,"timeout_seconds":900}'::jsonb,
  900
),
(
  'deep_keyword_search',
  'enabled',
  'Deep search keyword: collect posts lalu enrich komentar/detail.',
  'fb_heavy',
  'async',
  '["post_id","url","caption","author.name","stats.like_count","stats.comment_count","stats.share_count","stats.view_count","comments","scraped_at"]'::jsonb,
  '{"required":["keyword"],"properties":{"keyword":{"type":"string"},"max_total":{"type":"integer","default":300},"max_comments_per_post":{"type":"integer","default":20},"content_mix_mode":{"type":"string","default":"posts_first_80_20"}}}'::jsonb,
  '{"min_gap_seconds":300,"max_concurrent":1,"timeout_seconds":1800}'::jsonb,
  1800
),
(
  'deep_hashtag_search',
  'enabled',
  'Deep search hashtag: collect posts lalu enrich komentar/detail.',
  'fb_heavy',
  'async',
  '["post_id","url","caption","author.name","hashtags","stats.like_count","stats.comment_count","stats.share_count","comments","scraped_at"]'::jsonb,
  '{"required":["hashtag"],"properties":{"hashtag":{"type":"string"},"max_total":{"type":"integer","default":300},"max_comments_per_post":{"type":"integer","default":20}}}'::jsonb,
  '{"min_gap_seconds":300,"max_concurrent":1,"timeout_seconds":1800}'::jsonb,
  1800
),
(
  'batch_posts',
  'enabled',
  'Scrape banyak post URL dalam satu job.',
  'fb_heavy',
  'async',
  '["items","summary","scraped_at"]'::jsonb,
  '{"required":["urls"],"properties":{"urls":{"type":"array"},"max_comments":{"type":"integer","default":50}}}'::jsonb,
  '{"min_gap_seconds":120,"max_concurrent":1,"timeout_seconds":1800}'::jsonb,
  600
),
(
  'batch_profiles',
  'enabled',
  'Scrape banyak profile/page dalam satu job.',
  'fb_heavy',
  'async',
  '["items","summary","scraped_at"]'::jsonb,
  '{"required":["profile_urls"],"properties":{"profile_urls":{"type":"array"}}}'::jsonb,
  '{"min_gap_seconds":120,"max_concurrent":1,"timeout_seconds":1800}'::jsonb,
  1800
)
ON CONFLICT (actor) DO UPDATE SET
  status = EXCLUDED.status,
  description = EXCLUDED.description,
  queue_name = EXCLUDED.queue_name,
  default_mode = EXCLUDED.default_mode,
  default_fields = EXCLUDED.default_fields,
  param_schema = EXCLUDED.param_schema,
  limits = EXCLUDED.limits,
  cache_ttl_seconds = EXCLUDED.cache_ttl_seconds,
  updated_at = NOW();

-- ------------------------------------------------------------
-- 5. SESSION ACCOUNTS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.facebook_session_accounts (
  id BIGSERIAL PRIMARY KEY,
  session_uid TEXT UNIQUE NOT NULL DEFAULT ('fb_sess_' || replace(gen_random_uuid()::text, '-', '')),
  label TEXT,
  username TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  cookie_storage_path TEXT,
  browser_profile_path TEXT,
  cookie_json JSONB,
  assigned_actor TEXT,
  last_login_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  last_error TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_facebook_session_accounts_status ON public.facebook_session_accounts(status);
CREATE INDEX IF NOT EXISTS idx_facebook_session_accounts_username ON public.facebook_session_accounts(username);

DROP TRIGGER IF EXISTS trg_facebook_session_accounts_updated_at ON public.facebook_session_accounts;
CREATE TRIGGER trg_facebook_session_accounts_updated_at
BEFORE UPDATE ON public.facebook_session_accounts
FOR EACH ROW EXECUTE FUNCTION public.set_facebook_updated_at();

-- ------------------------------------------------------------
-- 6. WEBHOOK ENDPOINTS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.facebook_webhook_endpoints (
  id BIGSERIAL PRIMARY KEY,
  endpoint_uid TEXT UNIQUE NOT NULL DEFAULT ('fb_wep_' || replace(gen_random_uuid()::text, '-', '')),
  client_id BIGINT NOT NULL REFERENCES public.facebook_api_clients(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  secret_encrypted TEXT,
  status facebook_webhook_status NOT NULL DEFAULT 'unverified',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  verify_challenge TEXT,
  verified_at TIMESTAMPTZ,
  last_success_at TIMESTAMPTZ,
  last_failure_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ,
  UNIQUE(client_id, url)
);

CREATE INDEX IF NOT EXISTS idx_facebook_webhook_endpoints_client_id ON public.facebook_webhook_endpoints(client_id);
CREATE INDEX IF NOT EXISTS idx_facebook_webhook_endpoints_status ON public.facebook_webhook_endpoints(status);

DROP TRIGGER IF EXISTS trg_facebook_webhook_endpoints_updated_at ON public.facebook_webhook_endpoints;
CREATE TRIGGER trg_facebook_webhook_endpoints_updated_at
BEFORE UPDATE ON public.facebook_webhook_endpoints
FOR EACH ROW EXECUTE FUNCTION public.set_facebook_updated_at();

-- ------------------------------------------------------------
-- 7. JOBS AND RESULTS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.facebook_scrape_jobs (
  id BIGSERIAL PRIMARY KEY,
  job_uid TEXT UNIQUE NOT NULL DEFAULT ('fb_job_' || to_char(NOW(), 'YYYYMMDDHH24MISS') || '_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  client_id BIGINT NOT NULL REFERENCES public.facebook_api_clients(id) ON DELETE RESTRICT,
  webhook_endpoint_id BIGINT REFERENCES public.facebook_webhook_endpoints(id) ON DELETE SET NULL,
  session_account_id BIGINT REFERENCES public.facebook_session_accounts(id) ON DELETE SET NULL,
  actor TEXT NOT NULL REFERENCES public.facebook_actor_configs(actor),
  mode facebook_job_mode NOT NULL DEFAULT 'async',
  status facebook_job_status NOT NULL DEFAULT 'queued',
  queue_name TEXT NOT NULL DEFAULT 'fb_public',
  priority INTEGER NOT NULL DEFAULT 0,
  params JSONB NOT NULL DEFAULT '{}'::jsonb,
  requested_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  progress_current INTEGER NOT NULL DEFAULT 0,
  progress_total INTEGER NOT NULL DEFAULT 0,
  progress_percentage INTEGER NOT NULL DEFAULT 0,
  progress_message TEXT,
  idempotency_key TEXT,
  dedupe_key TEXT,
  locked_by TEXT,
  locked_at TIMESTAMPTZ,
  scheduled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  error_code TEXT,
  error_message TEXT,
  error_detail JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ,
  UNIQUE(client_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_facebook_jobs_client_id ON public.facebook_scrape_jobs(client_id);
CREATE INDEX IF NOT EXISTS idx_facebook_jobs_actor ON public.facebook_scrape_jobs(actor);
CREATE INDEX IF NOT EXISTS idx_facebook_jobs_status ON public.facebook_scrape_jobs(status);
CREATE INDEX IF NOT EXISTS idx_facebook_jobs_queue_status ON public.facebook_scrape_jobs(queue_name, status, priority DESC, scheduled_at ASC);
CREATE INDEX IF NOT EXISTS idx_facebook_jobs_created_at ON public.facebook_scrape_jobs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_facebook_jobs_dedupe_key ON public.facebook_scrape_jobs(dedupe_key);

DROP TRIGGER IF EXISTS trg_facebook_scrape_jobs_updated_at ON public.facebook_scrape_jobs;
CREATE TRIGGER trg_facebook_scrape_jobs_updated_at
BEFORE UPDATE ON public.facebook_scrape_jobs
FOR EACH ROW EXECUTE FUNCTION public.set_facebook_updated_at();

CREATE TABLE IF NOT EXISTS public.facebook_scrape_results (
  id BIGSERIAL PRIMARY KEY,
  result_uid TEXT UNIQUE NOT NULL DEFAULT ('fb_res_' || replace(gen_random_uuid()::text, '-', '')),
  job_id BIGINT NOT NULL REFERENCES public.facebook_scrape_jobs(id) ON DELETE CASCADE,
  job_uid TEXT NOT NULL,
  client_id BIGINT NOT NULL REFERENCES public.facebook_api_clients(id) ON DELETE RESTRICT,
  actor TEXT NOT NULL REFERENCES public.facebook_actor_configs(actor),
  raw_result JSONB,
  mapped_result JSONB,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  item_count INTEGER NOT NULL DEFAULT 0,
  storage_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(job_id)
);

CREATE INDEX IF NOT EXISTS idx_facebook_results_client_id ON public.facebook_scrape_results(client_id);
CREATE INDEX IF NOT EXISTS idx_facebook_results_job_uid ON public.facebook_scrape_results(job_uid);
CREATE INDEX IF NOT EXISTS idx_facebook_results_actor ON public.facebook_scrape_results(actor);
CREATE INDEX IF NOT EXISTS idx_facebook_results_created_at ON public.facebook_scrape_results(created_at DESC);

CREATE TABLE IF NOT EXISTS public.facebook_job_events (
  id BIGSERIAL PRIMARY KEY,
  event_uid TEXT UNIQUE NOT NULL DEFAULT ('fb_evt_' || replace(gen_random_uuid()::text, '-', '')),
  job_id BIGINT NOT NULL REFERENCES public.facebook_scrape_jobs(id) ON DELETE CASCADE,
  job_uid TEXT NOT NULL,
  client_id BIGINT NOT NULL REFERENCES public.facebook_api_clients(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  message TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_facebook_job_events_job_id ON public.facebook_job_events(job_id);
CREATE INDEX IF NOT EXISTS idx_facebook_job_events_job_uid ON public.facebook_job_events(job_uid);
CREATE INDEX IF NOT EXISTS idx_facebook_job_events_client_id ON public.facebook_job_events(client_id);
CREATE INDEX IF NOT EXISTS idx_facebook_job_events_created_at ON public.facebook_job_events(created_at DESC);

-- ------------------------------------------------------------
-- 8. WEBHOOK OUTBOX / DELIVERY
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.facebook_webhook_deliveries (
  id BIGSERIAL PRIMARY KEY,
  delivery_uid TEXT UNIQUE NOT NULL DEFAULT ('fb_whd_' || replace(gen_random_uuid()::text, '-', '')),
  client_id BIGINT NOT NULL REFERENCES public.facebook_api_clients(id) ON DELETE RESTRICT,
  job_id BIGINT REFERENCES public.facebook_scrape_jobs(id) ON DELETE CASCADE,
  job_uid TEXT,
  webhook_endpoint_id BIGINT REFERENCES public.facebook_webhook_endpoints(id) ON DELETE SET NULL,
  event TEXT NOT NULL,
  callback_url TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  signature TEXT,
  status facebook_delivery_status NOT NULL DEFAULT 'pending',
  response_status INTEGER,
  response_body TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_retry_at TIMESTAMPTZ,
  last_attempt_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_facebook_deliveries_client_id ON public.facebook_webhook_deliveries(client_id);
CREATE INDEX IF NOT EXISTS idx_facebook_deliveries_status_retry ON public.facebook_webhook_deliveries(status, next_retry_at);
CREATE INDEX IF NOT EXISTS idx_facebook_deliveries_job_uid ON public.facebook_webhook_deliveries(job_uid);
CREATE INDEX IF NOT EXISTS idx_facebook_deliveries_created_at ON public.facebook_webhook_deliveries(created_at DESC);

DROP TRIGGER IF EXISTS trg_facebook_webhook_deliveries_updated_at ON public.facebook_webhook_deliveries;
CREATE TRIGGER trg_facebook_webhook_deliveries_updated_at
BEFORE UPDATE ON public.facebook_webhook_deliveries
FOR EACH ROW EXECUTE FUNCTION public.set_facebook_updated_at();

-- ------------------------------------------------------------
-- 9. RATE LIMIT / USAGE COUNTERS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.facebook_usage_counters (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES public.facebook_api_clients(id) ON DELETE CASCADE,
  counter_key TEXT NOT NULL,
  actor TEXT,
  window_start TIMESTAMPTZ NOT NULL,
  window_seconds INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ,
  UNIQUE(client_id, counter_key, actor, window_start, window_seconds)
);

CREATE INDEX IF NOT EXISTS idx_facebook_usage_client_window ON public.facebook_usage_counters(client_id, window_start DESC);
CREATE INDEX IF NOT EXISTS idx_facebook_usage_counter_key ON public.facebook_usage_counters(counter_key);

DROP TRIGGER IF EXISTS trg_facebook_usage_counters_updated_at ON public.facebook_usage_counters;
CREATE TRIGGER trg_facebook_usage_counters_updated_at
BEFORE UPDATE ON public.facebook_usage_counters
FOR EACH ROW EXECUTE FUNCTION public.set_facebook_updated_at();

-- ------------------------------------------------------------
-- 10. CACHE, DEDUPE, CIRCUIT BREAKER
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.facebook_scrape_cache (
  id BIGSERIAL PRIMARY KEY,
  cache_key TEXT UNIQUE NOT NULL,
  actor TEXT NOT NULL REFERENCES public.facebook_actor_configs(actor),
  params_hash TEXT NOT NULL,
  client_scope TEXT NOT NULL DEFAULT 'global',
  result JSONB NOT NULL,
  item_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_facebook_cache_actor ON public.facebook_scrape_cache(actor);
CREATE INDEX IF NOT EXISTS idx_facebook_cache_expires_at ON public.facebook_scrape_cache(expires_at);

CREATE TABLE IF NOT EXISTS public.facebook_circuit_breakers (
  id BIGSERIAL PRIMARY KEY,
  breaker_key TEXT UNIQUE NOT NULL,
  actor TEXT REFERENCES public.facebook_actor_configs(actor),
  status facebook_breaker_status NOT NULL DEFAULT 'closed',
  failure_count INTEGER NOT NULL DEFAULT 0,
  success_count INTEGER NOT NULL DEFAULT 0,
  last_error_code TEXT,
  last_error_message TEXT,
  opened_at TIMESTAMPTZ,
  half_open_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  next_check_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_facebook_breakers_status ON public.facebook_circuit_breakers(status);
CREATE INDEX IF NOT EXISTS idx_facebook_breakers_actor ON public.facebook_circuit_breakers(actor);

DROP TRIGGER IF EXISTS trg_facebook_circuit_breakers_updated_at ON public.facebook_circuit_breakers;
CREATE TRIGGER trg_facebook_circuit_breakers_updated_at
BEFORE UPDATE ON public.facebook_circuit_breakers
FOR EACH ROW EXECUTE FUNCTION public.set_facebook_updated_at();

-- ------------------------------------------------------------
-- 11. API LOGS / AUDIT / WORKER HEARTBEAT
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.facebook_public_api_logs (
  id BIGSERIAL PRIMARY KEY,
  request_uid TEXT UNIQUE NOT NULL DEFAULT ('fb_req_' || replace(gen_random_uuid()::text, '-', '')),
  client_id BIGINT REFERENCES public.facebook_api_clients(id) ON DELETE SET NULL,
  api_key_id BIGINT REFERENCES public.facebook_api_keys(id) ON DELETE SET NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  actor TEXT,
  job_uid TEXT,
  status_code INTEGER,
  success BOOLEAN,
  ip_address TEXT,
  user_agent TEXT,
  request_body JSONB,
  response_body JSONB,
  error_code TEXT,
  error_message TEXT,
  duration_ms INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_facebook_api_logs_client_id ON public.facebook_public_api_logs(client_id);
CREATE INDEX IF NOT EXISTS idx_facebook_api_logs_created_at ON public.facebook_public_api_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_facebook_api_logs_actor ON public.facebook_public_api_logs(actor);
CREATE INDEX IF NOT EXISTS idx_facebook_api_logs_job_uid ON public.facebook_public_api_logs(job_uid);

CREATE TABLE IF NOT EXISTS public.facebook_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  audit_uid TEXT UNIQUE NOT NULL DEFAULT ('fb_aud_' || replace(gen_random_uuid()::text, '-', '')),
  actor_user TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_uid TEXT,
  client_id BIGINT REFERENCES public.facebook_api_clients(id) ON DELETE SET NULL,
  before_data JSONB,
  after_data JSONB,
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_facebook_audit_logs_created_at ON public.facebook_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_facebook_audit_logs_entity ON public.facebook_audit_logs(entity_type, entity_uid);
CREATE INDEX IF NOT EXISTS idx_facebook_audit_logs_client_id ON public.facebook_audit_logs(client_id);

CREATE TABLE IF NOT EXISTS public.facebook_worker_heartbeats (
  id BIGSERIAL PRIMARY KEY,
  worker_uid TEXT UNIQUE NOT NULL,
  worker_name TEXT NOT NULL,
  queue_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'online',
  hostname TEXT,
  pid INTEGER,
  current_job_uid TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_facebook_worker_heartbeats_queue ON public.facebook_worker_heartbeats(queue_name);
CREATE INDEX IF NOT EXISTS idx_facebook_worker_heartbeats_status ON public.facebook_worker_heartbeats(status);
CREATE INDEX IF NOT EXISTS idx_facebook_worker_heartbeats_last ON public.facebook_worker_heartbeats(last_heartbeat_at DESC);

DROP TRIGGER IF EXISTS trg_facebook_worker_heartbeats_updated_at ON public.facebook_worker_heartbeats;
CREATE TRIGGER trg_facebook_worker_heartbeats_updated_at
BEFORE UPDATE ON public.facebook_worker_heartbeats
FOR EACH ROW EXECUTE FUNCTION public.set_facebook_updated_at();

-- ------------------------------------------------------------
-- 12. HELPER VIEWS
-- ------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_facebook_jobs_latest AS
SELECT
  j.id,
  j.job_uid,
  c.client_uid,
  c.name AS client_name,
  j.actor,
  j.mode,
  j.status,
  j.queue_name,
  j.progress_percentage,
  j.progress_message,
  j.error_code,
  j.error_message,
  j.created_at,
  j.started_at,
  j.finished_at,
  r.item_count,
  r.result_uid
FROM public.facebook_scrape_jobs j
JOIN public.facebook_api_clients c ON c.id = j.client_id
LEFT JOIN public.facebook_scrape_results r ON r.job_id = j.id
ORDER BY j.created_at DESC;

CREATE OR REPLACE VIEW public.v_facebook_client_usage_today AS
SELECT
  c.client_uid,
  c.name,
  c.status,
  COUNT(j.id) FILTER (WHERE j.created_at >= date_trunc('day', NOW())) AS jobs_today,
  COUNT(j.id) FILTER (WHERE j.status = 'running') AS running_jobs,
  COUNT(j.id) FILTER (WHERE j.status = 'queued') AS queued_jobs,
  COUNT(j.id) FILTER (WHERE j.status = 'completed' AND j.created_at >= date_trunc('day', NOW())) AS completed_today,
  COUNT(j.id) FILTER (WHERE j.status = 'failed' AND j.created_at >= date_trunc('day', NOW())) AS failed_today,
  c.rate_limit_per_minute,
  c.max_jobs_per_hour,
  c.max_concurrent_jobs
FROM public.facebook_api_clients c
LEFT JOIN public.facebook_scrape_jobs j ON j.client_id = c.id
GROUP BY c.id;

CREATE OR REPLACE VIEW public.v_facebook_webhook_delivery_latest AS
SELECT
  d.delivery_uid,
  c.client_uid,
  c.name AS client_name,
  d.job_uid,
  d.event,
  d.status,
  d.response_status,
  d.attempt_count,
  d.max_attempts,
  d.next_retry_at,
  d.error_message,
  d.created_at,
  d.delivered_at
FROM public.facebook_webhook_deliveries d
JOIN public.facebook_api_clients c ON c.id = d.client_id
ORDER BY d.created_at DESC;

-- ------------------------------------------------------------
-- 13. OPTIONAL DEV CLIENT SEED
-- This does NOT contain a usable API key. Generate real API key in app code,
-- hash it, then insert into facebook_api_keys.
-- ------------------------------------------------------------
INSERT INTO public.facebook_api_clients
(client_uid, name, status, scopes, allowed_actors, rate_limit_per_minute, max_jobs_per_hour, max_concurrent_jobs, priority_weight, metadata, created_by)
VALUES
(
  'fb_cli_postman_dev',
  'Postman Facebook Dev Client',
  'active',
  '["actors:run","jobs:read","results:read","webhooks:receive"]'::jsonb,
  '["post_detail","post_comments","profile_detail","keyword_search","hashtag_search","trending_search","deep_keyword_search","deep_hashtag_search","batch_posts","batch_profiles"]'::jsonb,
  30,
  10,
  1,
  1,
  '{"source":"seed","environment":"development"}'::jsonb,
  'init_sql'
)
ON CONFLICT (client_uid) DO UPDATE SET
  name = EXCLUDED.name,
  status = EXCLUDED.status,
  scopes = EXCLUDED.scopes,
  allowed_actors = EXCLUDED.allowed_actors,
  rate_limit_per_minute = EXCLUDED.rate_limit_per_minute,
  max_jobs_per_hour = EXCLUDED.max_jobs_per_hour,
  max_concurrent_jobs = EXCLUDED.max_concurrent_jobs,
  updated_at = NOW();

COMMIT;
