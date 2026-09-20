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
    "Twitter has no active accounts",
    "Instagram meminta verifikasi keamanan pada akun/session",
    "Instagram challenge_required",
    "SOURCE_ERROR: Session Instagram ditolak",
    "Sesi ditolak oleh provider",
    "SESSION_REQUIRED: cookie invalid",
  ])("recognizes social session failure: %s", (message) => {
    expect(classifyEngineFailure(message)?.code).toBe("session_required");
  });

  it("recognizes TikTok CAPTCHA verification as a session failure", () => {
    expect(classifyEngineFailure("TikTok CAPTCHA/verification memblokir session.")).toEqual(
      expect.objectContaining({
        code: "session_required",
        retryable: false,
        requiresSessionUpdate: true,
      }),
    );
  });

  it("recognizes TikTok upstream HTTP 422 as a session failure", () => {
    expect(
      classifyEngineFailure("tiktok engine request failed: upstream returned HTTP 422"),
    ).toEqual(
      expect.objectContaining({
        code: "session_required",
        retryable: false,
        requiresSessionUpdate: true,
      }),
    );
  });

  it.each([
    "Semua strategy gagal. Hashtag mungkin tidak ada, diblokir, atau sesi perlu di-refresh.",
    "cookie mungkin expired",
  ])("does not raise a session alert from an ambiguous scraper suggestion: %s", (message) => {
    expect(classifyEngineFailure(message)).toEqual(
      expect.objectContaining({
        code: "engine_error",
        requiresSessionUpdate: false,
      }),
    );
  });

  it("requests a session review without redispatching rate-limited work", () => {
    expect(classifyEngineFailure("429 Too Many Requests")).toEqual(
      expect.objectContaining({
        code: "rate_limited",
        retryable: false,
        requiresSessionUpdate: true,
      }),
    );
  });

  it("treats an explicit provider cooldown as non-retryable rate limiting", () => {
    expect(
      classifyEngineFailure("PROVIDER_COOLDOWN: Twitter reply queue is locked until 15:42:00"),
    ).toEqual({
      code: "rate_limited",
      retryable: false,
      requiresSessionUpdate: true,
    });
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

  it("retries a transient empty Instagram comment endpoint", () => {
    expect(
      classifyEngineFailure(
        "Endpoint komentar Instagram tidak mengembalikan data dan jumlah komentar posting tidak terverifikasi nol; hasil parsial tidak diterima",
      ),
    ).toEqual({
      code: "engine_error",
      retryable: true,
      requiresSessionUpdate: false,
    });
  });

  it("does not immediately retry an Instagram empty result with access diagnostics", () => {
    expect(
      classifyEngineFailure(
        "Endpoint komentar Instagram tidak mengembalikan data; hasil parsial tidak diterima " +
          "[diagnostic=graphql:http_401,cdp:non_json,rest:http_401; declared_comments=69]",
      ),
    ).toEqual({ code: "engine_error", retryable: false, requiresSessionUpdate: false });
  });

  it("retries a false-empty TikTok comment result without invalidating the session", () => {
    expect(
      classifyEngineFailure(
        "Pengambilan komentar TikTok kosong meski posting memiliki 250 komentar (EMPTY_DEADLINE_REACHED); hasil harus dicoba ulang",
      ),
    ).toEqual({ code: "engine_error", retryable: true, requiresSessionUpdate: false });
  });
});
