import {
  normalizedRateLimitPlatform,
  platformLimitConfiguration,
  PlatformRateLimiterService,
} from "./platform-rate-limiter.service";

describe("PlatformRateLimiterService", () => {
  const originalEnvironment = { ...process.env };

  beforeEach(() => {
    process.env.ENGINE_INSTAGRAM_CONCURRENCY = "1";
    process.env.ENGINE_INSTAGRAM_MIN_INTERVAL_MS = "0";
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
    expect(platformLimitConfiguration("instagram").concurrency).toBe(2);
    expect(platformLimitConfiguration("twitter").concurrency).toBe(4);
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
});
