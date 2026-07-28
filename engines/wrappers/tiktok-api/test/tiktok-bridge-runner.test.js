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
      data: { posts: [{ video_id: "1" }] },
    });
  };

  try {
    const runner = new TikTokBridgeRunner("http://tiktok.test", 0);
    assert.deepEqual(runner.actorIds().sort(), Object.keys(cases).sort());
    for (const [actor, params] of Object.entries(cases)) {
      const result = await runner.run(`job-${actor}`, actor, params);
      assert.ok(result, `${actor} should return a result`);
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
