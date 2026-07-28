import { classifyEngineFailure } from "./engine-failure";

describe("classifyEngineFailure", () => {
  it("requests a session update for expired login sessions", () => {
    expect(classifyEngineFailure("Session is expired. Login required")).toEqual(
      expect.objectContaining({
        code: "session_required",
        retryable: false,
        requiresSessionUpdate: true,
      }),
    );
  });

  it.each([
    "Belum login ke TikTok",
    "Redirect ke login - session expired",
    "Semua strategy gagal, sesi perlu di-refresh",
    "Twitter has no active accounts",
    "cookie mungkin expired",
  ])("recognizes social session failure: %s", (message) => {
    expect(classifyEngineFailure(message)?.code).toBe("session_required");
  });

  it("requests a session review and retry for rate limits", () => {
    expect(classifyEngineFailure("429 Too Many Requests")).toEqual(
      expect.objectContaining({
        code: "rate_limited",
        retryable: true,
        requiresSessionUpdate: true,
      }),
    );
  });

  it("retries capacity conflicts without incorrectly invalidating the session", () => {
    expect(classifyEngineFailure("Max concurrent queued/running jobs exceeded")).toEqual(
      expect.objectContaining({
        code: "capacity_limited",
        retryable: true,
        requiresSessionUpdate: false,
      }),
    );
  });
});
