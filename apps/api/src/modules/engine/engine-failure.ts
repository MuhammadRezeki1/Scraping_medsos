export type EngineFailureCode =
  "session_required" | "rate_limited" | "capacity_limited" | "timeout" | "engine_error";

export interface EngineFailureClassification {
  code: EngineFailureCode;
  retryable: boolean;
  requiresSessionUpdate: boolean;
}

export function classifyEngineFailure(message?: string | null): EngineFailureClassification | null {
  if (!message?.trim()) return null;

  const explicitSessionFailure =
    /not logged in|not login|belum login|login required|redirect (?:ke )?login|(?:session|sesi)(?:\s+(?:instagram|tiktok|twitter|x))?\s+(?:is\s+)?(?:inactive|expired|invalid|ditolak)|session[_\s-]?required|unauthori[sz]ed|invalid cookie|cookie.*expired|no active accounts?|account.*inactive|checkpoint|challenge|verifikasi keamanan|security verification|captcha|captcha\/verification|memblokir session/i.test(
      message,
    );
  const tiktokSessionRejected =
    /tiktok.*(?:upstream returned )?http\s*422|tiktok.*\b422\b.*(?:session|cookie|captcha|verification)/i.test(
      message,
    );
  const ambiguousSessionSuggestion =
    /(?:mungkin|kemungkinan).*(?:session|sesi|cookie)|(?:session|sesi|cookie).*(?:mungkin|kemungkinan)/i.test(
      message,
    );
  if (
    (explicitSessionFailure || tiktokSessionRejected) &&
    (!ambiguousSessionSuggestion ||
      /checkpoint|challenge|verifikasi keamanan|security verification|unauthori[sz]ed/i.test(
        message,
      ))
  ) {
    return {
      code: "session_required",
      retryable: false,
      requiresSessionUpdate: true,
    };
  }

  if (
    /rate.?limit|too many requests|\b429\b|temporarily blocked|provider[_\s-]?cooldown/i.test(
      message,
    )
  ) {
    return {
      code: "rate_limited",
      // Provider cooldown is authoritative. Redispatching the same request in
      // the worker retry loop only extends the block and can burn a session.
      retryable: false,
      requiresSessionUpdate: true,
    };
  }

  if (/max concurrent|concurrent.*exceeded|queue.*saturat|capacity/i.test(message)) {
    return {
      code: "capacity_limited",
      retryable: true,
      requiresSessionUpdate: false,
    };
  }

  if (/timeout|timed out/i.test(message)) {
    return {
      code: "timeout",
      retryable: true,
      requiresSessionUpdate: false,
    };
  }

  // Instagram comment endpoints may reject a particular request even when
  // the browser session remains usable. Preserve that distinction and avoid
  // immediate worker retries; the Instagram engine quarantines a lane only
  // after repeated access failures (or an explicit provider cooldown).
  if (/\[diagnostic=[^\]]*(?:http_401|http_403|non_json)/i.test(message)) {
    return {
      code: "engine_error",
      retryable: false,
      requiresSessionUpdate: false,
    };
  }

  if (
    /endpoint komentar.*tidak mengembalikan data|comment endpoint.*(?:empty|no data)|hasil parsial tidak diterima|pengambilan komentar tiktok kosong|empty_deadline_reached/i.test(
      message,
    )
  ) {
    return {
      code: "engine_error",
      retryable: true,
      requiresSessionUpdate: false,
    };
  }

  return {
    code: "engine_error",
    retryable: /temporar|network|unavailable|connection/i.test(message),
    requiresSessionUpdate: false,
  };
}
