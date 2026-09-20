import type { SourcePlatform } from "@sios/engine-contracts";
import {
  ASRE_RETRY_SECONDS,
  normalizedSimilarity,
  planAdaptiveTasks,
  redistributeAdaptiveTarget,
  validateMissionDataset,
} from "./adaptive-planner";
import { classifyScrapingFailure } from "./failure-classifier";

const tasks = (["instagram", "tiktok", "twitter", "news"] as SourcePlatform[]).map((platform) => ({
  platform,
  actor: "keyword_search",
}));

describe("Adaptive Scraping & Reliability integration contracts", () => {
  it("classifies Platform Offline", () => {
    const result = classifyScrapingFailure(new Error("ECONNREFUSED platform offline"));
    expect(result.code).toBe("NETWORK_ERROR");
    expect(result.platformOffline).toBe(true);
  });

  it("classifies Feed 404 without treating the mission as an unknown error", () => {
    expect(classifyScrapingFailure("Feed profile HTTP 404")).toEqual({
      code: "ENDPOINT_REMOVED",
      retryable: false,
      platformOffline: false,
    });
    expect(classifyScrapingFailure("Feed user HTTP 400")).toEqual({
      code: "API_CHANGED",
      retryable: false,
      platformOffline: false,
    });
  });

  it("classifies DOM Changed", () => {
    expect(classifyScrapingFailure("DOM changed on profile grid").code).toBe("DOM_CHANGED");
  });

  it("uses the required exponential Retry schedule", () => {
    expect(ASRE_RETRY_SECONDS).toEqual([30, 120, 300, 900, 1800, 3600]);
  });

  it("Planner preserves the keyword platform contract", () => {
    const plan = planAdaptiveTasks(tasks, 5, [
      { platform: "instagram", availability: 20 },
      { platform: "news", availability: 100 },
    ]);
    expect(plan.map((item) => item.platform)).toEqual(["instagram", "tiktok", "twitter", "news"]);
    expect(plan.every((item) => item.target === 5)).toBe(true);
  });

  it("Duplicate detects fuzzy cross-platform captions", () => {
    expect(
      normalizedSimilarity(
        "Menteri Bahlil bertemu Presiden Prabowo di Istana Negara",
        "Menteri Bahlil bertemu Presiden Prabowo, di Istana Negara!",
      ),
    ).toBeGreaterThanOrEqual(0.92);
  });

  it("Health Monitor signals login and rate-limit failures", () => {
    expect(classifyScrapingFailure("HTTP 401 login required").code).toBe("LOGIN_REQUIRED");
    expect(classifyScrapingFailure("HTTP 429 too many requests").code).toBe("RATE_LIMIT");
  });

  it("keeps Instagram comment diagnostics consistent across session and timeout failures", () => {
    expect(
      classifyScrapingFailure(
        "comment rejected [session_id=ig-2; failure_code=access_denied]",
      ).code,
    ).toBe("LOGIN_REQUIRED");
    expect(
      classifyScrapingFailure(
        "comment malformed [session_id=ig-3; failure_code=malformed_response]",
      ).code,
    ).toBe("API_CHANGED");
    expect(classifyScrapingFailure("SCRAPE_EXECUTION_TIMEOUT: instagram comment job")).toEqual({
      code: "TIMEOUT",
      retryable: true,
      platformOffline: false,
    });
  });

  it("classifies an explicit provider cooldown as a retryable rate limit", () => {
    expect(classifyScrapingFailure("Twitter discovery PROVIDER_COOLDOWN")).toEqual({
      code: "RATE_LIMIT",
      retryable: true,
      platformOffline: false,
    });
  });

  it("stops retrying TikTok CAPTCHA and upstream 422 session failures", () => {
    expect(classifyScrapingFailure("TikTok CAPTCHA/verification memblokir session.")).toEqual({
      code: "LOGIN_REQUIRED",
      retryable: false,
      platformOffline: false,
    });
    expect(
      classifyScrapingFailure("tiktok engine request failed: upstream returned HTTP 422"),
    ).toEqual({
      code: "LOGIN_REQUIRED",
      retryable: false,
      platformOffline: false,
    });
  });

  it("does not invalidate a TikTok session for an ordinary transport outage", () => {
    expect(classifyScrapingFailure("TikTok session worker temporarily unavailable")).toEqual({
      code: "NETWORK_ERROR",
      retryable: true,
      platformOffline: true,
    });
  });

  it("Adaptive Target retries only the platform that is below its own target", () => {
    const additions = redistributeAdaptiveTarget(
      { instagram: 2, tiktok: 5, twitter: 5, news: 5 },
      5,
      [
        { platform: "news", availability: 100 },
        { platform: "twitter", availability: 90 },
      ],
    );
    expect(Object.values(additions).reduce((sum, value) => sum + value, 0)).toBe(3);
    expect(additions).toEqual({ instagram: 3 });
  });

  it("Validation audits an empty platform without treating a qualified shortfall as failure", () => {
    const validation = validateMissionDataset({ instagram: 0, tiktok: 8, twitter: 7, news: 5 }, 5);
    expect(validation.status).toBe("VALID");
    expect(validation.missingPlatforms).toContain("instagram");
    expect(validation.reasons).toContain("PLATFORM_MINIMUM_NOT_MET:instagram");
  });

  it("Validation accepts redistributed coverage when every platform has data", () => {
    const validation = validateMissionDataset({ instagram: 3, tiktok: 6, twitter: 9, news: 6 }, 5);
    expect(validation.status).toBe("VALID");
    expect(validation.missingPlatforms).toEqual([]);
    expect(validation.total).toBeGreaterThanOrEqual(validation.requiredTotal);
  });

  it("Validation accepts a single post shortfall after filtering when every platform is covered", () => {
    const validation = validateMissionDataset(
      { instagram: 10, tiktok: 9, twitter: 10, news: 10 },
      10,
    );
    expect(validation.status).toBe("VALID");
    expect(validation.missingPlatforms).toEqual([]);
    expect(validation.reasons).toContain("TOTAL_TARGET_NOT_MET:39/40");
  });

  it("Validation accepts a quality-filtered target shortfall when every platform is covered", () => {
    const validation = validateMissionDataset(
      { instagram: 10, tiktok: 5, twitter: 10, news: 10 },
      10,
    );
    expect(validation.status).toBe("VALID");
    expect(validation.reasons).toContain("TOTAL_TARGET_NOT_MET:35/40");
  });

  it("Validation rejects a completely empty mission", () => {
    expect(validateMissionDataset({}, 5).status).toBe("INVALID");
  });

  it("Worker Queue exposes Critical to Low planning metadata", () => {
    const plan = planAdaptiveTasks(tasks, 5);
    expect(plan[0]?.retryStrategy).toEqual([30, 120, 300, 900, 1800, 3600]);
    expect(plan.every((item) => item.minimum === 1)).toBe(true);
  });
});
