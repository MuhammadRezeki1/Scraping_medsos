const ACTORS = {
  discover_search: {
    path: "/api/search/discover",
    body: (params) => ({ query: requiredText(params, "query") }),
  },
  keyword_search: {
    path: "/api/search/keyword",
    body: (params) => ({
      keyword: requiredText(params, "keyword"),
      // General searches use a larger discovery pool before the final Top-N.
      // Strict all-concept queries keep the exact requested limit.
      max_posts: discoveryPoolLimit(params),
      media_only: typeof params.media_only === "boolean" ? params.media_only : true,
      official_media_accounts: optionalList(params.official_media_accounts),
      ...(Array.isArray(params.expanded_terms)
        ? { expanded_terms: optionalList(params.expanded_terms) }
        : {}),
      require_all_terms:
        params.query_mode === "all_terms" || params.dataset_require_all_terms === true,
      ...(params.tiktok_tiered_keyword_variants === true ? { tiered_keyword_variants: true } : {}),
      ...(params.tiktok_tiered_keyword_variant_round === undefined
        ? {}
        : {
            tiered_keyword_variant_round: boundedNumber(
              params.tiktok_tiered_keyword_variant_round,
              0,
              0,
              5,
            ),
          }),
      ...(params.session_concurrency === undefined
        ? {}
        : { session_concurrency: boundedNumber(params.session_concurrency, 1, 1, 3) }),
      ...(params.use_all_sessions === true ? { use_all_sessions: true } : {}),
      ...(Array.isArray(params.exclude_post_ids)
        ? { exclude_post_ids: optionalList(params.exclude_post_ids).slice(0, 1000) }
        : {}),
      ...(params.unique_candidate_target === undefined
        ? {}
        : { unique_candidate_target: boundedNumber(params.unique_candidate_target, 300, 1, 500) }),
      ...(params.new_candidate_target === undefined
        ? {}
        : { new_candidate_target: boundedNumber(params.new_candidate_target, 300, 0, 500) }),
      ...(params.continuation && typeof params.continuation === "object"
        ? { continuation: params.continuation }
        : {}),
    }),
  },
  hashtag_search: {
    path: "/api/search/hashtag",
    body: (params) => ({
      hashtag: requiredText(params, "hashtag").replace(/^#/, ""),
      max_posts: discoveryPoolLimit(params),
      keyword: typeof params.keyword === "string" ? params.keyword.trim() : "",
      ...(Array.isArray(params.expanded_terms)
        ? { expanded_terms: optionalList(params.expanded_terms) }
        : {}),
      require_all_terms:
        params.query_mode === "all_terms" || params.dataset_require_all_terms === true,
      ...(params.session_concurrency === undefined
        ? {}
        : { session_concurrency: boundedNumber(params.session_concurrency, 1, 1, 3) }),
      ...(params.use_all_sessions === true ? { use_all_sessions: true } : {}),
      ...(Array.isArray(params.exclude_post_ids)
        ? { exclude_post_ids: optionalList(params.exclude_post_ids).slice(0, 1000) }
        : {}),
      ...(params.unique_candidate_target === undefined
        ? {}
        : { unique_candidate_target: boundedNumber(params.unique_candidate_target, 300, 1, 500) }),
      ...(params.new_candidate_target === undefined
        ? {}
        : { new_candidate_target: boundedNumber(params.new_candidate_target, 300, 0, 500) }),
      ...(params.continuation && typeof params.continuation === "object"
        ? { continuation: params.continuation }
        : {}),
    }),
  },
  deep_keyword_search: {
    path: "/api/search/deep/keyword",
    body: (params) => ({
      keyword: requiredText(params, "keyword"),
      max_hashtags: boundedNumber(params.max_hashtags, 8, 1, 10),
    }),
    deep: true,
  },
  deep_hashtag_search: {
    path: "/api/search/deep/hashtag",
    body: (params) => ({
      hashtag: requiredText(params, "hashtag").replace(/^#/, ""),
      max_related_hashtags: boundedNumber(params.max_related_hashtags, 10, 1, 30),
      include_top: params.include_top !== false,
    }),
    deep: true,
  },
  profile_summary: {
    path: "/api/scrape/profile",
    body: (params) => ({ username: requiredText(params, "username") }),
    background: true,
  },
  video_detail: {
    path: "/api/scrape/video",
    body: (params) => ({
      url: requiredText(params, "post_url"),
      max_comments: 1,
    }),
    background: true,
  },
  video_comments: {
    path: "/api/scrape/video/checkpoint",
    body: (params) => ({
      url: requiredText(params, "post_url"),
      batch_size: 20,
      max_total: boundedNumber(params.adaptive_maximum ?? params.max_comments, 10, 1, 100),
      sort_type: 0,
      cooldown_min: boundedNumber(params.cooldown_min, 4, 3, 30),
      cooldown_max: boundedNumber(params.cooldown_max, 8, 4, 45),
      analyze_sentiment: false,
      adaptive: params.adaptive === true,
      confidence_threshold: boundedDecimal(params.confidence_threshold, 0.92, 0.5, 1),
      ...(params.expected_comment_count === undefined
        ? {}
        : {
            expected_comment_count: boundedNumber(
              params.expected_comment_count,
              0,
              0,
              2_000_000_000,
            ),
          }),
    }),
    background: true,
  },
  video_comments_replies_likers: {
    path: "/api/scrape/video/unified",
    body: (params) => ({
      url: requiredText(params, "post_url"),
      max_comments: boundedNumber(params.max_comments, 100, 1, 500),
      include_replies: params.include_replies !== false,
      max_replies_per_comment: boundedNumber(params.max_replies_per_comment, 20, 0, 200),
      scrape_likers: params.scrape_likers !== false,
      max_likers: boundedNumber(params.max_likers, 500, 0, 2000),
    }),
    background: true,
  },
  video_checkpoint: {
    path: "/api/scrape/video/checkpoint",
    body: (params) => ({
      url: requiredText(params, "post_url"),
      batch_size: boundedNumber(params.batch_size, 300, 20, 1000),
      max_total: boundedNumber(params.max_total, 2000, 20, 20000),
      sort_type: boundedNumber(params.sort_type, 0, 0, 5),
      cooldown_min: boundedNumber(params.cooldown_min, 10, 0, 300),
      cooldown_max: boundedNumber(params.cooldown_max, 20, 0, 600),
      analyze_sentiment: false,
    }),
    background: true,
  },
  batch_videos: {
    path: "/api/scrape/videos/batch",
    body: (params) => ({
      urls: requiredList(params, "urls"),
      max_comments: boundedNumber(params.max_comments, 100, 1, 500),
    }),
    background: true,
  },
};

function requiredText(params, name) {
  const value = typeof params[name] === "string" ? params[name].trim() : "";
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function requiredList(params, name) {
  const values = Array.isArray(params[name])
    ? params[name]
        .map(String)
        .map((value) => value.trim())
        .filter(Boolean)
    : [];
  if (values.length === 0) throw new Error(`${name} must contain at least one item`);
  return values;
}

function optionalList(value) {
  return Array.isArray(value)
    ? value
        .map(String)
        .map((item) => item.trim())
        .filter(Boolean)
    : [];
}

function boundedNumber(value, fallback, minimum, maximum) {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), minimum), maximum);
}

function boundedDecimal(value, fallback, minimum, maximum) {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, minimum), maximum);
}

function discoveryPoolLimit(params) {
  const requested = boundedNumber(params.max_posts, 60, 1, 500);
  const fallback = Math.min(500, Math.max(20, requested * 4));
  return boundedNumber(params.discovery_candidate_limit, fallback, requested, 500);
}

function unwrap(payload) {
  if (!payload || typeof payload !== "object") return payload;
  return payload.data ?? payload;
}

export function isReadySession(session, now = Date.now()) {
  if (!session || session.verification_status !== "verified") return false;
  const status = String(session.status ?? "")
    .trim()
    .toLowerCase();
  if (status === "invalid") return false;
  if (status !== "cooldown") return true;
  const cooldownUntil = Date.parse(String(session.cooldown_until ?? ""));
  return Number.isFinite(cooldownUntil) && cooldownUntil <= now;
}

function errorMessage(payload, fallback) {
  if (!payload || typeof payload !== "object") return fallback;
  return payload.message || payload.detail || payload.error || fallback;
}

function records(result) {
  if (Array.isArray(result)) return result.length;
  if (!result || typeof result !== "object") return result == null ? 0 : 1;
  for (const key of ["total_fetched", "total", "comments_count", "total_comments"]) {
    if (typeof result[key] === "number") return result[key];
  }
  for (const key of ["posts", "items", "comments", "results", "urls"]) {
    if (Array.isArray(result[key])) return result[key].length;
  }
  return 1;
}

function withoutSentiment(value) {
  if (Array.isArray(value)) return value.map(withoutSentiment);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !key.toLowerCase().includes("sentiment"))
      .map(([key, nested]) => [key, withoutSentiment(nested)]),
  );
}

export class TikTokBridgeRunner {
  constructor(
    baseUrl = process.env.TIKTOK_BRIDGE_URL ?? "http://tiktok-backend:8001",
    pollIntervalMs = Number(process.env.TIKTOK_POLL_INTERVAL_MS ?? 2_000),
  ) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.pollIntervalMs =
      Number.isFinite(pollIntervalMs) && pollIntervalMs >= 0 ? pollIntervalMs : 2_000;
    this.controllers = new Map();
    this.upstreamJobs = new Map();
  }

  actorIds() {
    return Object.keys(ACTORS);
  }

  async run(jobId, actor, params) {
    try {
      return await this.#runOnce(jobId, actor, params);
    } catch (error) {
      if (!sessionFailure(error) || !(await this.rotateSession())) throw error;
      return this.#runOnce(jobId, actor, params);
    }
  }

  async #runOnce(jobId, actor, params) {
    const definition = ACTORS[actor];
    if (!definition) throw new Error(`Unsupported TikTok actor: ${actor}`);
    const controller = new AbortController();
    this.controllers.set(jobId, controller);

    try {
      const submitted = await this.#request(definition.path, {
        method: "POST",
        body: definition.body(params),
        signal: controller.signal,
      });
      if (submitted?.success === false) {
        throw new Error(errorMessage(submitted, "TikTok actor failed"));
      }

      const data = unwrap(submitted);
      const upstreamJobId = data?.job_id;
      if (typeof upstreamJobId === "string" && upstreamJobId) {
        this.upstreamJobs.set(jobId, {
          upstreamJobId,
          deep: definition.deep === true,
        });
        const result = definition.deep
          ? this.#pollDeep(upstreamJobId, controller.signal)
          : this.#pollJob(upstreamJobId, controller.signal);
        return withoutSentiment(await result);
      }
      return withoutSentiment(data);
    } finally {
      this.controllers.delete(jobId);
      this.upstreamJobs.delete(jobId);
    }
  }

  async cancel(jobId) {
    const upstream = this.upstreamJobs.get(jobId);
    this.controllers.get(jobId)?.abort();
    if (upstream?.deep) {
      await this.#request(
        `/api/search/deep/jobs/${encodeURIComponent(upstream.upstreamJobId)}/cancel`,
        { method: "POST" },
      ).catch(() => undefined);
    } else if (upstream?.upstreamJobId) {
      await this.#request(`/api/jobs/${encodeURIComponent(upstream.upstreamJobId)}/cancel`, {
        method: "POST",
      }).catch(() => undefined);
    }
  }

  async health() {
    return this.#request("/api/health");
  }

  async sessionStatus() {
    return this.#request("/api/cookies");
  }

  async assertReadySession() {
    const payload = await this.sessionStatus();
    const data = unwrap(payload);
    const sessions = Array.isArray(data?.sessions) ? data.sessions : [];
    if (sessions.some((session) => isReadySession(session))) return data;
    // Compatibility for an older backend that has no per-session status yet.
    if (sessions.length === 0 && data?.valid === true && data?.active_session_id) return data;
    throw new Error(
      data?.exists === true
        ? "All TikTok sessions are invalid or expired"
        : "TikTok session is required",
    );
  }

  async saveSession(payload) {
    const cookies = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.cookies)
        ? payload.cookies
        : [];
    return this.#request("/api/cookies", {
      method: "POST",
      body: {
        cookies_json: JSON.stringify(cookies),
      },
    });
  }

  async clearSession(sessionId) {
    const suffix = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : "";
    return this.#request(`/api/cookies${suffix}`, { method: "DELETE" });
  }

  async rotateSession() {
    const payload = await this.#request("/api/cookies/rotate", { method: "POST" });
    return unwrap(payload)?.rotated === true;
  }

  async #pollJob(upstreamJobId, signal) {
    for (;;) {
      await this.#delay(signal);
      const payload = await this.#request(`/api/jobs/${encodeURIComponent(upstreamJobId)}`, {
        signal,
      });
      const job = unwrap(payload);
      if (job.status === "done") {
        if (job.result?.success === false || job.result?.error) {
          throw new Error(errorMessage(job.result, "TikTok upstream job failed"));
        }
        return job.result;
      }
      if (job.status === "error") {
        throw new Error(job.error || "TikTok upstream job failed");
      }
      if (job.status === "cancelled") {
        throw new Error(job.error || "TikTok upstream job cancelled");
      }
    }
  }

  async #pollDeep(upstreamJobId, signal) {
    for (;;) {
      await this.#delay(signal);
      const payload = await this.#request(
        `/api/search/deep/jobs/${encodeURIComponent(upstreamJobId)}`,
        { signal },
      );
      const state = unwrap(payload);
      if (["done", "completed", "success"].includes(state.status)) {
        const posts = await this.#request(
          `/api/search/deep/jobs/${encodeURIComponent(upstreamJobId)}/posts`,
          { signal },
        );
        return { ...state, ...unwrap(posts) };
      }
      if (["error", "failed", "cancelled"].includes(state.status)) {
        throw new Error(state.error || `TikTok deep search ${state.status}`);
      }
    }
  }

  async #request(path, options = {}) {
    const method = options.method ?? "GET";
    // POST routes start scraper work and are not idempotent. Retrying a POST
    // after a transport timeout can create a second browser process while the
    // first request is still running in the Python backend.
    const attempts = method === "GET" ? 4 : 1;
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const response = await fetch(`${this.baseUrl}${path}`, {
          method,
          headers:
            options.body === undefined
              ? { accept: "application/json" }
              : { accept: "application/json", "content-type": "application/json" },
          ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
          signal: options.signal ?? AbortSignal.timeout(30_000),
        });
        const payload = await response.json().catch(() => ({}));
        if (response.ok) return payload;
        const failure = new Error(errorMessage(payload, `TikTok bridge HTTP ${response.status}`));
        failure.statusCode = response.status;
        if (response.status < 500 || attempt === attempts) throw failure;
        lastError = failure;
      } catch (error) {
        if (options.signal?.aborted) throw error;
        lastError = error;
        if (attempt === attempts) throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(1_000 * attempt, 3_000)));
    }
    throw lastError ?? new Error("TikTok bridge request failed");
  }

  #delay(signal) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, this.pollIntervalMs);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(new Error("TikTok job cancelled"));
        },
        { once: true },
      );
    });
  }
}

function sessionFailure(error) {
  const message = error instanceof Error ? error.message : String(error);
  // CAPTCHA/search verification is an operational challenge, not proof that
  // the cookie login expired. The backend puts that lane in cooldown; rotating
  // here would incorrectly invalidate the next healthy account as well.
  return /session (?:expired|invalid|unhealthy)|redirect (?:ke |to )?login|login required/i.test(
    message,
  );
}

export { records };
