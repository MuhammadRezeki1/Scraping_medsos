import {
  normalizedRateLimitPlatform,
  platformLimitConfiguration,
  platformQueueConcurrency,
  PlatformRateLimiterService,
} from "./platform-rate-limiter.service";

describe("PlatformRateLimiterService", () => {
  const originalEnvironment = { ...process.env };

  beforeEach(() => {
    process.env.ENGINE_INSTAGRAM_CONCURRENCY = "1";
    delete process.env.ENGINE_INSTAGRAM_COMMENT_CONCURRENCY;
    process.env.ENGINE_INSTAGRAM_MIN_INTERVAL_MS = "0";
    delete process.env.ENGINE_TIKTOK_CONCURRENCY;
    delete process.env.ENGINE_TIKTOK_COMMENT_CONCURRENCY;
    process.env.ENGINE_TIKTOK_MIN_INTERVAL_MS = "0";
    process.env.ENGINE_TWITTER_CONCURRENCY = "2";
    process.env.ENGINE_TWITTER_MIN_INTERVAL_MS = "0";
  });

  afterAll(() => {
    process.env = originalEnvironment;
  });

  it("normalizes known platforms and routes unknown platforms to legacy", () => {
    expect(normalizedRateLimitPlatform("Instagram")).toBe("instagram");
    expect(normalizedRateLimitPlatform("twitter")).toBe("twitter");
    expect(normalizedRateLimitPlatform("facebook")).toBe("legacy");
  });

  it("clamps concurrency to a safe per-platform maximum", () => {
    process.env.ENGINE_INSTAGRAM_CONCURRENCY = "99";
    process.env.ENGINE_TWITTER_CONCURRENCY = "99";
    expect(platformLimitConfiguration("instagram").concurrency).toBe(1);
    expect(platformLimitConfiguration("twitter").concurrency).toBe(4);
  });

  it("keeps TikTok posts serial while allowing up to five comment jobs", () => {
    expect(platformLimitConfiguration("tiktok", "keyword_search").concurrency).toBe(1);
    expect(platformLimitConfiguration("tiktok", "video_comments").concurrency).toBe(5);
    expect(platformQueueConcurrency("tiktok")).toBe(5);
    process.env.ENGINE_TIKTOK_CONCURRENCY = "99";
    expect(platformLimitConfiguration("tiktok").concurrency).toBe(1);
    process.env.ENGINE_TIKTOK_COMMENT_CONCURRENCY = "99";
    expect(platformLimitConfiguration("tiktok", "video_comments").concurrency).toBe(5);
  });

  it("keeps Instagram posts serial while allowing up to five comment jobs", () => {
    expect(platformLimitConfiguration("instagram", "keyword_search").concurrency).toBe(1);
    expect(platformLimitConfiguration("instagram", "post_comments_only").concurrency).toBe(5);
    expect(platformQueueConcurrency("instagram")).toBe(5);
    process.env.ENGINE_INSTAGRAM_CONCURRENCY = "99";
    process.env.ENGINE_INSTAGRAM_COMMENT_CONCURRENCY = "99";
    expect(platformLimitConfiguration("instagram", "keyword_search").concurrency).toBe(1);
    expect(platformLimitConfiguration("instagram", "post_comments_only").concurrency).toBe(5);
  });

  it("uses separate TikTok limits for post and comment actors", async () => {
    const limiter = new PlatformRateLimiterService();
    let postsActive = 0;
    let postsMaximum = 0;
    let commentsActive = 0;
    let commentsMaximum = 0;
    const operation = (actor: "keyword_search" | "video_comments") =>
      limiter.run(
        "tiktok",
        async () => {
          if (actor === "video_comments") {
            commentsActive += 1;
            commentsMaximum = Math.max(commentsMaximum, commentsActive);
          } else {
            postsActive += 1;
            postsMaximum = Math.max(postsMaximum, postsActive);
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
          if (actor === "video_comments") commentsActive -= 1;
          else postsActive -= 1;
        },
        actor,
      );

    await Promise.all([
      operation("keyword_search"),
      operation("keyword_search"),
      operation("video_comments"),
      operation("video_comments"),
    ]);

    expect(postsMaximum).toBe(1);
    expect(commentsMaximum).toBe(2);
    limiter.onModuleDestroy();
  });

  it("serializes Instagram while allowing Twitter concurrency", async () => {
    const limiter = new PlatformRateLimiterService();
    let instagramActive = 0;
    let instagramMaximum = 0;
    let twitterActive = 0;
    let twitterMaximum = 0;
    const operation = (platform: "instagram" | "twitter") =>
      limiter.run(platform, async () => {
        if (platform === "instagram") {
          instagramActive += 1;
          instagramMaximum = Math.max(instagramMaximum, instagramActive);
        } else {
          twitterActive += 1;
          twitterMaximum = Math.max(twitterMaximum, twitterActive);
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
        if (platform === "instagram") instagramActive -= 1;
        else twitterActive -= 1;
      });

    await Promise.all([
      operation("instagram"),
      operation("instagram"),
      operation("twitter"),
      operation("twitter"),
    ]);

    expect(instagramMaximum).toBe(1);
    expect(twitterMaximum).toBe(2);
    limiter.onModuleDestroy();
  });

  it("uses separate Instagram limits for post and comment actors", async () => {
    const limiter = new PlatformRateLimiterService();
    let postsActive = 0;
    let postsMaximum = 0;
    let commentsActive = 0;
    let commentsMaximum = 0;
    const operation = (actor: "keyword_search" | "post_comments_only") =>
      limiter.run(
        "instagram",
        async () => {
          if (actor === "post_comments_only") {
            commentsActive += 1;
            commentsMaximum = Math.max(commentsMaximum, commentsActive);
          } else {
            postsActive += 1;
            postsMaximum = Math.max(postsMaximum, postsActive);
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
          if (actor === "post_comments_only") commentsActive -= 1;
          else postsActive -= 1;
        },
        actor,
      );

    await Promise.all([
      operation("keyword_search"),
      operation("keyword_search"),
      operation("post_comments_only"),
      operation("post_comments_only"),
      operation("post_comments_only"),
      operation("post_comments_only"),
      operation("post_comments_only"),
    ]);

    expect(postsMaximum).toBe(1);
    expect(commentsMaximum).toBe(5);
    limiter.onModuleDestroy();
  });
});
