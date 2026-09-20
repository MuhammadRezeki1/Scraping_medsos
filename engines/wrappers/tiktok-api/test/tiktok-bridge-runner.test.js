import assert from "node:assert/strict";
import test from "node:test";
import { TikTokBridgeRunner } from "../src/infrastructure/tiktok-bridge-runner.js";

const cases = {
  discover_search: { query: "politik" },
  keyword_search: { keyword: "politik" },
  hashtag_search: { hashtag: "politik" },
  deep_keyword_search: { keyword: "politik" },
  deep_hashtag_search: { hashtag: "politik" },
  profile_summary: { username: "kompascom" },
  video_detail: { post_url: "https://www.tiktok.com/@user/video/1" },
  video_comments: { post_url: "https://www.tiktok.com/@user/video/1" },
  video_comments_replies_likers: {
    post_url: "https://www.tiktok.com/@user/video/1",
  },
  video_checkpoint: { post_url: "https://www.tiktok.com/@user/video/1" },
  batch_videos: { urls: ["https://www.tiktok.com/@user/video/1"] },
};

test("all registered TikTok actors map to the existing backend", async () => {
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (url, options = {}) => {
    requested.push({ url: String(url), options });
    if (String(url).endsWith("/posts")) {
      return Response.json({ success: true, data: { posts: [{ video_id: "1" }] } });
    }
    if (String(url).includes("/api/search/deep/jobs/")) {
      return Response.json({ success: true, data: { status: "completed" } });
    }
    if (String(url).includes("/api/jobs/")) {
      return Response.json({
        success: true,
        data: { status: "done", result: { video_id: "1" } },
      });
    }
    if (String(url).includes("/api/scrape/") || String(url).includes("/api/search/deep/")) {
      return Response.json({
        success: true,
        data: { job_id: "upstream-job", status: "queued" },
      });
    }
    return Response.json({
      success: true,
      data: {
        posts: [{ video_id: "1", sentiment: "POSITIVE" }],
        sentiment_summary: { positive: 1 },
      },
    });
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    assert.deepEqual(runner.actorIds().sort(), Object.keys(cases).sort());
    for (const [actor, params] of Object.entries(cases)) {
      const result = await runner.run(`job-${actor}`, actor, params);
      assert.ok(result, `${actor} should return a result`);
      assert.equal(JSON.stringify(result).toLowerCase().includes("sentiment"), false);
    }
    for (const actor of Object.keys(cases)) {
      assert.ok(
        requested.some((request) =>
          request.url.includes(
            actor === "discover_search"
              ? "/api/search/discover"
              : actor === "keyword_search"
                ? "/api/search/keyword"
                : actor === "hashtag_search"
                  ? "/api/search/hashtag"
                  : actor === "deep_keyword_search"
                    ? "/api/search/deep/keyword"
                    : actor === "deep_hashtag_search"
                      ? "/api/search/deep/hashtag"
                      : actor === "profile_summary"
                        ? "/api/scrape/profile"
                        : actor === "video_comments_replies_likers"
                          ? "/api/scrape/video/unified"
                          : actor === "video_checkpoint"
                            ? "/api/scrape/video/checkpoint"
                            : actor === "batch_videos"
                              ? "/api/scrape/videos/batch"
                              : actor === "video_comments"
                                ? "/api/scrape/video/checkpoint"
                                : "/api/scrape/video",
          ),
        ),
        `${actor} should call its backend endpoint`,
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("unknown actors and missing required parameters are rejected", async () => {
  const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
  await assert.rejects(
    () => runner.run("unknown", "not_registered", {}),
    /Unsupported TikTok actor/,
  );
  await assert.rejects(() => runner.run("missing", "keyword_search", {}), /keyword is required/);
});

test("keyword search forwards the existing general-search and official-source controls", async () => {
  const originalFetch = globalThis.fetch;
  let submittedBody;
  globalThis.fetch = async (_url, options = {}) => {
    submittedBody = JSON.parse(options.body);
    return Response.json({ success: true, data: { posts: [] } });
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    await runner.run("general-search", "keyword_search", {
      keyword: "Mahfud MD",
      max_posts: 5,
      media_only: false,
      official_media_accounts: [" kompascom ", "", "tempo.co"],
    });
    assert.deepEqual(submittedBody, {
      keyword: "Mahfud MD",
      max_posts: 20,
      media_only: false,
      official_media_accounts: ["kompascom", "tempo.co"],
      require_all_terms: false,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("keyword search forwards the complete session-pool controls", async () => {
  const originalFetch = globalThis.fetch;
  let submittedBody;
  globalThis.fetch = async (_url, options = {}) => {
    submittedBody = JSON.parse(options.body);
    return Response.json({ success: true, data: { posts: [] } });
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    await runner.run("all-sessions", "keyword_search", {
      keyword: "Gempa NTT",
      session_concurrency: 9,
      use_all_sessions: true,
    });
    assert.equal(submittedBody.session_concurrency, 3);
    assert.equal(submittedBody.use_all_sessions, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("keyword search forwards bounded scheduler dedupe context", async () => {
  const originalFetch = globalThis.fetch;
  let submittedBody;
  globalThis.fetch = async (_url, options = {}) => {
    submittedBody = JSON.parse(options.body);
    return Response.json({ success: true, data: { posts: [] } });
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    await runner.run("dedupe-context", "keyword_search", {
      keyword: "Bencana Alam",
      unique_candidate_target: 300,
      new_candidate_target: 50,
      exclude_post_ids: ["old-1", "old-2"],
      continuation: { round: 2 },
      tiktok_tiered_keyword_variants: true,
      tiktok_tiered_keyword_variant_round: 2,
    });
    assert.equal(submittedBody.unique_candidate_target, 300);
    assert.equal(submittedBody.new_candidate_target, 50);
    assert.deepEqual(submittedBody.exclude_post_ids, ["old-1", "old-2"]);
    assert.deepEqual(submittedBody.continuation, { round: 2 });
    assert.equal(submittedBody.tiered_keyword_variants, true);
    assert.equal(submittedBody.tiered_keyword_variant_round, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("hashtag search does not enable scheduler keyword variants", async () => {
  const originalFetch = globalThis.fetch;
  let submittedUrl;
  let submittedBody;
  globalThis.fetch = async (url, options = {}) => {
    submittedUrl = String(url);
    submittedBody = JSON.parse(options.body);
    return Response.json({ success: true, data: { posts: [] } });
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    await runner.run("legacy-hashtag", "hashtag_search", {
      hashtag: "gempamegathrustindonesia",
      keyword: "Gempa Mega Thrust Indonesia",
      tiktok_tiered_keyword_variants: true,
    });
    assert.match(submittedUrl, /\/api\/search\/hashtag$/);
    assert.equal(submittedBody.keyword, "Gempa Mega Thrust Indonesia");
    assert.equal(submittedBody.tiered_keyword_variants, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("search candidate pools scale with the requested result limit up to 500", async () => {
  const originalFetch = globalThis.fetch;
  const submittedBodies = [];
  globalThis.fetch = async (_url, options = {}) => {
    submittedBodies.push(JSON.parse(options.body));
    return Response.json({ success: true, data: { posts: [] } });
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    await runner.run("keyword-50", "keyword_search", {
      keyword: "politik",
      max_posts: 50,
    });
    await runner.run("hashtag-125", "hashtag_search", {
      hashtag: "politik",
      max_posts: 125,
    });
    await runner.run("keyword-500", "keyword_search", {
      keyword: "ekonomi",
      max_posts: 500,
    });

    assert.equal(submittedBodies[0].max_posts, 200);
    assert.equal(submittedBodies[1].max_posts, 500);
    assert.equal(submittedBodies[2].max_posts, 500);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("all-concept searches honor the explicit Dataset Center collection pool", async () => {
  const originalFetch = globalThis.fetch;
  let submittedBody;
  globalThis.fetch = async (_url, options = {}) => {
    submittedBody = JSON.parse(options.body);
    return Response.json({ success: true, data: { posts: [] } });
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    await runner.run("strict-keyword", "keyword_search", {
      keyword: "demonstrasi jakarta",
      max_posts: 30,
      discovery_candidate_limit: 120,
      dataset_require_all_terms: true,
    });
    assert.equal(submittedBody.max_posts, 120);
    assert.equal(submittedBody.require_all_terms, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("session preflight rejects configured sessions when none are ready", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({
      success: true,
      data: {
        valid: false,
        exists: true,
        active_session_id: null,
        sessions: [{ id: "tt-expired", status: "invalid" }],
      },
    });

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    await assert.rejects(() => runner.assertReadySession(), /invalid or expired/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("session preflight accepts one ready session while another session is invalid", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({
      success: true,
      data: {
        valid: false,
        exists: true,
        active_session_id: null,
        sessions: [
          { id: "tt-invalid", status: "invalid", verification_status: "failed" },
          { id: "tt-ready", status: "ready", verification_status: "verified" },
        ],
      },
    });

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    const result = await runner.assertReadySession();
    assert.equal(result.sessions[1].id, "tt-ready");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("scheduled video comments use the full requested pool without adaptive sampling", async () => {
  const originalFetch = globalThis.fetch;
  let submittedBody;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes("/api/jobs/")) {
      return Response.json({
        success: true,
        data: { status: "done", result: { video_id: "1", comments: [] } },
      });
    }
    submittedBody = JSON.parse(options.body);
    return Response.json({ success: true, data: { job_id: "comment-job", status: "queued" } });
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    await runner.run("full-comments", "video_comments", {
      post_url: "https://www.tiktok.com/@user/video/1",
      max_comments: 100,
      adaptive_maximum: 100,
      adaptive: false,
      expected_comment_count: 275,
    });
    assert.equal(submittedBody.max_total, 100);
    assert.equal(submittedBody.adaptive, false);
    assert.equal(submittedBody.expected_comment_count, 275);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("cancelling a normal TikTok job also cancels its backend browser job", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), method: options.method ?? "GET" });
    if (String(url).endsWith("/cancel")) {
      return Response.json({ success: true, data: { status: "cancelled" } });
    }
    if (String(url).includes("/api/jobs/")) {
      return Response.json({ success: true, data: { status: "running" } });
    }
    return Response.json({ success: true, data: { job_id: "backend-comment", status: "queued" } });
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 50);
    const execution = runner.run("cancel-comments", "video_comments", {
      post_url: "https://www.tiktok.com/@user/video/1",
      max_comments: 100,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await runner.cancel("cancel-comments");
    await assert.rejects(execution, /cancel/i);
    assert.ok(
      requests.some(
        (request) =>
          request.url.endsWith("/api/jobs/backend-comment/cancel") && request.method === "POST",
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("background session errors are surfaced as failed jobs", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("/api/jobs/")) {
      return Response.json({
        success: true,
        data: {
          status: "done",
          result: {
            success: false,
            error: "Redirect ke login - session expired",
          },
        },
      });
    }
    return Response.json({
      success: true,
      data: { job_id: "upstream-job", status: "queued" },
    });
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    await assert.rejects(
      () =>
        runner.run("session-error", "video_comments", {
          post_url: "https://www.tiktok.com/@user/video/1",
        }),
      /session expired/i,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("session failure rotates once and retries with the backup slot", async () => {
  const originalFetch = globalThis.fetch;
  let submissions = 0;
  let rotated = false;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith("/api/cookies/rotate")) {
      rotated = true;
      return Response.json({ success: true, data: { rotated: true } });
    }
    if (target.includes("/api/jobs/")) {
      return Response.json({
        success: true,
        data: rotated
          ? { status: "done", result: { posts: [{ video_id: "backup-ok" }] } }
          : {
              status: "done",
              result: { success: false, error: "Redirect ke login - session expired" },
            },
      });
    }
    submissions += 1;
    return Response.json({ success: true, data: { job_id: `upstream-${submissions}` } });
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    const result = await runner.run("session-roll", "keyword_search", { keyword: "Haji Isam" });
    assert.equal(rotated, true);
    assert.equal(submissions, 2);
    assert.equal(result.posts[0].video_id, "backup-ok");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("search CAPTCHA does not rotate or invalidate a backup session", async () => {
  const originalFetch = globalThis.fetch;
  let submissions = 0;
  let rotations = 0;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith("/api/cookies/rotate")) {
      rotations += 1;
      return Response.json({ success: true, data: { rotated: true } });
    }
    if (target.includes("/api/jobs/")) {
      return Response.json({
        success: true,
        data: {
          status: "done",
          result: {
            success: false,
            error: "TikTok CAPTCHA/verification memblokir pencarian",
          },
        },
      });
    }
    submissions += 1;
    return Response.json({ success: true, data: { job_id: "challenge-job" } });
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    await assert.rejects(
      () => runner.run("challenge", "keyword_search", { keyword: "Gempa Megathrust" }),
      /CAPTCHA\/verification/i,
    );
    assert.equal(submissions, 1);
    assert.equal(rotations, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("non-idempotent backend requests are never retried after transport failure", async () => {
  const originalFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts += 1;
    throw new Error("transport disconnected");
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    await assert.rejects(
      () => runner.run("no-duplicate", "keyword_search", { keyword: "politik" }),
      /transport disconnected/,
    );
    assert.equal(attempts, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
