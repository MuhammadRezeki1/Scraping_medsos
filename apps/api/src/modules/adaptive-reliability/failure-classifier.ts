import { ScrapingFailureCode } from "@prisma/client";

export interface ClassifiedFailure {
  code: ScrapingFailureCode;
  retryable: boolean;
  platformOffline: boolean;
}

export function classifyScrapingFailure(value: unknown): ClassifiedFailure {
  const message = value instanceof Error ? value.message : String(value ?? "");
  const normalized = message.toLocaleLowerCase();
  if (/session_wait_timeout|scrape_execution_timeout|time_budget_exceeded/.test(normalized)) {
    return { code: ScrapingFailureCode.TIMEOUT, retryable: true, platformOffline: false };
  }
  if (/failure_code=session_checkpoint/.test(normalized)) {
    return { code: ScrapingFailureCode.CHECKPOINT, retryable: false, platformOffline: false };
  }
  if (/failure_code=(?:access_denied|auth_suspected)/.test(normalized)) {
    return { code: ScrapingFailureCode.LOGIN_REQUIRED, retryable: false, platformOffline: false };
  }
  if (/failure_code=rate_limited/.test(normalized)) {
    return { code: ScrapingFailureCode.RATE_LIMIT, retryable: false, platformOffline: false };
  }
  if (/failure_code=malformed_response/.test(normalized)) {
    return { code: ScrapingFailureCode.API_CHANGED, retryable: false, platformOffline: false };
  }
  if (/failure_code=unverified_empty/.test(normalized)) {
    return { code: ScrapingFailureCode.EMPTY_RESULT, retryable: true, platformOffline: false };
  }
  // TikTok reports an expired/blocked cookie as either a CAPTCHA message or
  // an upstream 422. These are session problems, not transient transport
  // failures; retrying the same request only repeats the block and delays the
  // operator notification.
  if (
    /tiktok.*(?:captcha|verification|verifikasi)/.test(normalized) ||
    /tiktok.*(?:session|cookie).*(?:422|block|blokir|invalid|expired|required|reject|ditolak|memblokir)/.test(
      normalized,
    ) ||
    /tiktok.*(?:upstream returned )?http\s*422/.test(normalized)
  ) {
    return { code: ScrapingFailureCode.LOGIN_REQUIRED, retryable: false, platformOffline: false };
  }
  if (/429|rate.?limit|too many requests|provider_cooldown|provider cooldown/.test(normalized)) {
    return { code: ScrapingFailureCode.RATE_LIMIT, retryable: true, platformOffline: false };
  }
  if (/login required|login wall|authentication|unauthorized|\b401\b|\b403\b/.test(normalized)) {
    return { code: ScrapingFailureCode.LOGIN_REQUIRED, retryable: false, platformOffline: false };
  }
  if (/checkpoint|challenge/.test(normalized)) {
    return { code: ScrapingFailureCode.CHECKPOINT, retryable: true, platformOffline: false };
  }
  if (/private account|account private/.test(normalized)) {
    return { code: ScrapingFailureCode.ACCOUNT_PRIVATE, retryable: false, platformOffline: false };
  }
  if (/(?:feed profil|profile feed|feed user).*(?:\b404\b|not found)/.test(normalized)) {
    return { code: ScrapingFailureCode.ENDPOINT_REMOVED, retryable: false, platformOffline: false };
  }
  if (/(?:feed profil|profile feed|feed user).*\b400\b/.test(normalized)) {
    return { code: ScrapingFailureCode.API_CHANGED, retryable: false, platformOffline: false };
  }
  if (/account not found|user not found|\b404\b.*profile/.test(normalized)) {
    return {
      code: ScrapingFailureCode.ACCOUNT_NOT_FOUND,
      retryable: false,
      platformOffline: false,
    };
  }
  if (/selector.*not found|selector_not_found/.test(normalized)) {
    return {
      code: ScrapingFailureCode.SELECTOR_NOT_FOUND,
      retryable: true,
      platformOffline: false,
    };
  }
  if (/dom.*changed|dom_changed/.test(normalized)) {
    return { code: ScrapingFailureCode.DOM_CHANGED, retryable: true, platformOffline: false };
  }
  if (/endpoint removed|gone|\b410\b/.test(normalized)) {
    return { code: ScrapingFailureCode.ENDPOINT_REMOVED, retryable: false, platformOffline: false };
  }
  if (/api changed|schema changed|unexpected response/.test(normalized)) {
    return { code: ScrapingFailureCode.API_CHANGED, retryable: true, platformOffline: false };
  }
  if (/timeout|timed out|abort/.test(normalized)) {
    return { code: ScrapingFailureCode.TIMEOUT, retryable: true, platformOffline: true };
  }
  if (/network|econn|dns|socket|unavailable|offline/.test(normalized)) {
    return { code: ScrapingFailureCode.NETWORK_ERROR, retryable: true, platformOffline: true };
  }
  if (/empty|no result|0 record|target belum terpenuhi/.test(normalized)) {
    return { code: ScrapingFailureCode.EMPTY_RESULT, retryable: true, platformOffline: false };
  }
  if (/\b404\b|not found/.test(normalized)) {
    return { code: ScrapingFailureCode.ENDPOINT_REMOVED, retryable: true, platformOffline: false };
  }
  return { code: ScrapingFailureCode.UNKNOWN, retryable: true, platformOffline: false };
}
