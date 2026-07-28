export type EngineFailureCode =
  "session_required" | "rate_limited" | "capacity_limited" | "timeout" | "engine_error";

export interface EngineFailureClassification {
  code: EngineFailureCode;
  retryable: boolean;
  requiresSessionUpdate: boolean;
}

export function classifyEngineFailure(message?: string | null): EngineFailureClassification | null {
  if (!message?.trim()) return null;

  if (
    /not logged in|not login|belum login|login required|redirect (?:ke )?login|session (?:is )?(?:inactive|expired|invalid)|sesi (?:perlu )?(?:di-)?refresh|unauthori[sz]ed|invalid cookie|cookie.*expired|cookie mungkin expired|no active accounts?|account.*inactive|refresh.*session/i.test(
      message,
    )
  ) {
    return {
      code: "session_required",
      retryable: false,
      requiresSessionUpdate: true,
    };
  }

  if (/rate.?limit|too many requests|\b429\b|temporarily blocked/i.test(message)) {
    return {
      code: "rate_limited",
      retryable: true,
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

  return {
    code: "engine_error",
    retryable: /temporar|network|unavailable|connection/i.test(message),
    requiresSessionUpdate: false,
  };
}
