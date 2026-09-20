import { Injectable } from "@nestjs/common";
import { ENGINE_SESSION_SLOT_LIMIT } from "@sios/engine-contracts";
import type {
  CrawlRequest,
  EngineHealth,
  EngineJob,
  EngineJobResult,
  EngineJobStatus,
  EngineSessionStatus,
  EngineSessionClearRequest,
  EngineSessionEntry,
  EngineSessionUpdateRequest,
} from "@sios/engine-contracts";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { EngineClient } from "../../application/ports/engine-client.port";
import type { EngineDefinition } from "../../domain/engine/engine-definition";
import { EngineRequestError, EngineUnavailableError } from "../../domain/engine/engine.errors";

type JsonRecord = Record<string, unknown>;

function requestTimeoutMs(): number {
  const configured = Number(process.env.ENGINE_REQUEST_TIMEOUT_MS ?? 120_000);
  return Number.isFinite(configured) && configured >= 1_000 ? configured : 120_000;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unwrap(payload: unknown): JsonRecord {
  if (!isRecord(payload)) return {};
  return isRecord(payload.data) ? payload.data : payload;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function timestampText(value: unknown): string | undefined {
  const candidate = text(value);
  if (!candidate) return undefined;

  // PostgreSQL `timestamp` values returned by the Python engines can lose the
  // original UTC offset during serialization. A timezone-less ISO timestamp
  // must therefore be treated as UTC instead of the API host's local timezone.
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(candidate)
    ? `${candidate}Z`
    : candidate;
}

function responseMessage(payload: unknown): string | undefined {
  const root = isRecord(payload) ? payload : {};
  const data = unwrap(payload);
  const rootError = isRecord(root.error) ? root.error : {};
  const dataError = isRecord(data.error) ? data.error : {};

  return (
    text(root.message) ??
    text(root.detail) ??
    text(data.message) ??
    text(data.detail) ??
    text(rootError.message) ??
    text(rootError.detail) ??
    text(dataError.message) ??
    text(dataError.detail)
  );
}

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Count records in the different result envelopes returned by the engines.
 *
 * Some actor responses wrap the actual collection several levels deep (for
 * example Instagram returns `[ { item: { posts: [...] } } ]`). Counting only
 * the outer array makes the API report `1` even though dozens of records are
 * present. We deliberately select one canonical collection per envelope so
 * aliases such as News `items`/`articles` are not double-counted.
 */
const recordCollectionKeys = ["posts", "items", "tweets", "videos", "articles", "results"] as const;
const recordEnvelopeKeys = ["result", "item", "data"] as const;
const recordIdentityKeys = [
  "id",
  "post_id",
  "tweet_id",
  "video_id",
  "article_id",
  "shortcode",
  "url",
  "permalink",
  "text",
  "caption",
  "title",
] as const;

function looksLikeRecord(value: unknown): boolean {
  return (
    isRecord(value) &&
    recordIdentityKeys.some((key) => value[key] !== undefined && value[key] !== null)
  );
}

function countResultRecords(value: unknown, depth = 0): number {
  if (depth > 8 || value === null || value === undefined) return 0;

  if (Array.isArray(value)) {
    if (value.length === 0) return 0;
    // A collection of actual records is already the canonical count. Do not
    // recurse into each record because records can contain media/entity arrays.
    if (value.some(looksLikeRecord)) return value.length;
    for (const entry of value) {
      const nested = countResultRecords(entry, depth + 1);
      if (nested > 0) return nested;
    }
    return value.length;
  }

  if (!isRecord(value)) return 0;

  for (const key of recordCollectionKeys) {
    const collection = value[key];
    if (Array.isArray(collection)) return collection.length;
  }
  for (const key of recordEnvelopeKeys) {
    const nested = countResultRecords(value[key], depth + 1);
    if (nested > 0) return nested;
  }
  return 0;
}

function status(value: unknown): EngineJobStatus {
  const candidate = text(value)?.toLowerCase();
  const aliases: Record<string, EngineJobStatus> = {
    pending: "queued",
    success: "completed",
  };
  const supported: EngineJobStatus[] = [
    "queued",
    "running",
    "completed",
    "failed",
    "cancelled",
    "expired",
  ];

  if (candidate && aliases[candidate]) return aliases[candidate];
  return supported.includes(candidate as EngineJobStatus)
    ? (candidate as EngineJobStatus)
    : "unknown";
}

function toJob(definition: EngineDefinition, payload: unknown): EngineJob {
  const data = unwrap(payload);
  const progress = isRecord(data.progress) ? data.progress : {};
  const timestamps = isRecord(data.timestamps) ? data.timestamps : {};
  const error = isRecord(data.error) ? data.error : {};
  const jobId = text(data.job_uid) ?? text(data.job_id) ?? text(data.jobId);

  if (!jobId) {
    throw new EngineRequestError(definition.platform, "upstream response did not contain a job ID");
  }

  const job: EngineJob = {
    platform: definition.platform,
    jobId,
    status: status(data.status),
    records: number(data.total_items ?? data.records ?? data.total ?? progress.current),
  };

  const optional = {
    actor: text(data.actor ?? data.actor_id),
    createdAt: timestampText(data.created_at ?? data.createdAt ?? timestamps.created_at),
    startedAt: timestampText(data.started_at ?? data.startedAt ?? timestamps.started_at),
    finishedAt: timestampText(data.finished_at ?? data.finishedAt ?? timestamps.finished_at),
    errorCode: text(data.error_code ?? data.errorCode ?? error.code),
    errorMessage: text(data.error_message ?? data.errorMessage ?? error.message),
    executionStage: text(data.execution_stage ?? data.executionStage),
    sessionId: text(data.session_id ?? data.sessionId),
  };

  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) {
      Object.assign(job, { [key]: value });
    }
  }

  return job;
}

function toResult(definition: EngineDefinition, jobId: string, payload: unknown): EngineJobResult {
  const data = unwrap(payload);
  const embeddedResult = data.result;
  const result =
    embeddedResult !== undefined ? embeddedResult : data.items !== undefined ? data.items : data;
  const items = Array.isArray(result)
    ? result
    : isRecord(result) && Array.isArray(result.items)
      ? result.items
      : [];
  const resolvedJobId = text(data.job_uid) ?? text(data.job_id) ?? text(data.jobId) ?? jobId;
  const resolvedStatus = status(data.status);
  const inferredRecords = countResultRecords(result);
  const response: EngineJobResult = {
    platform: definition.platform,
    jobId: resolvedJobId,
    status: resolvedStatus === "unknown" ? "completed" : resolvedStatus,
    records: inferredRecords || number(data.total_items ?? data.records) || items.length,
    result,
    retrievedAt: new Date().toISOString(),
  };
  const actor = text(data.actor ?? data.actor_id);
  if (actor) response.actor = actor;
  return response;
}

function sessionKind(definition: EngineDefinition): EngineSessionStatus["kind"] {
  if (
    definition.platform === "instagram" ||
    definition.platform === "facebook" ||
    definition.platform === "linkedin" ||
    definition.platform === "twitter" ||
    definition.platform === "tiktok"
  ) {
    return "cookies";
  }
  if (definition.platform === "youtube" || definition.platform === "news") return "not-required";
  return "unsupported";
}

function toSessionStatus(definition: EngineDefinition, payload: unknown): EngineSessionStatus {
  const data = unwrap(payload);
  const nested = isRecord(data.data) ? data.data : data;
  const sessions: EngineSessionEntry[] | undefined = Array.isArray(nested.sessions)
    ? nested.sessions.filter(isRecord).map((session): EngineSessionEntry => {
        const entryStatus =
          session.status === "invalid" || session.status === "cooldown" ? session.status : "ready";
        const rawVerification = text(
          session.verification_status ?? session.verificationStatus,
        )?.toLowerCase();
        const verificationStatus =
          rawVerification === "verified" ||
          rawVerification === "failed" ||
          rawVerification === "unchecked"
            ? rawVerification
            : entryStatus === "invalid" || entryStatus === "cooldown"
              ? "failed"
              : undefined;
        const rawSearchStatus = text(session.search_status ?? session.searchStatus)?.toLowerCase();
        const searchStatus =
          rawSearchStatus === "invalid" ||
          rawSearchStatus === "cooldown" ||
          rawSearchStatus === "ready"
            ? rawSearchStatus
            : undefined;
        return {
          id: text(session.id) ?? "unknown",
          username: text(session.username) ?? text(session.label) ?? "Session",
          status: entryStatus,
          active: session.active === true,
          ...(typeof session.default === "boolean" ? { default: session.default } : {}),
          updatedAt: text(session.updated_at ?? session.updatedAt) ?? null,
          lastUsedAt: text(session.last_used_at ?? session.lastUsedAt) ?? null,
          cooldownUntil: text(session.cooldown_until ?? session.cooldownUntil) ?? null,
          failureCount: number(session.failure_count ?? session.failureCount),
          ...(verificationStatus ? { verificationStatus } : {}),
          verifiedAt: text(session.verified_at ?? session.verifiedAt) ?? null,
          verificationMessage:
            text(session.verification_message ?? session.verificationMessage) ?? null,
          ...(searchStatus ? { searchStatus } : {}),
          searchCooldownUntil:
            text(session.search_cooldown_until ?? session.searchCooldownUntil) ?? null,
          searchFailureCount: number(session.search_failure_count ?? session.searchFailureCount),
          searchVerificationMessage:
            text(session.search_verification_message ?? session.searchVerificationMessage) ?? null,
        };
      })
    : undefined;
  const ready =
    nested.session_active === true ||
    nested.ready === true ||
    nested.valid === true ||
    nested.session_file_valid === true ||
    sessions?.some((session) => session.status === "ready") === true;
  const configured =
    ready ||
    nested.sessionConfigured === true ||
    nested.configured === true ||
    nested.exists === true ||
    (sessions?.length ?? 0) > 0;
  const explicitStatus = text(nested.status)?.toLowerCase();
  const hasVerification = sessions?.some((session) => session.verificationStatus !== undefined);
  const totalSessionCount = Math.max(
    number(nested.total_session_count ?? nested.totalSessionCount),
    sessions?.length ?? 0,
  );
  const healthySessionCount = hasVerification
    ? (sessions?.filter(
        (session) => session.verificationStatus === "verified" && session.status === "ready",
      ).length ?? 0)
    : Math.max(
        number(nested.healthy_session_count ?? nested.healthySessionCount),
        sessions?.filter((session) => session.status === "ready").length ?? 0,
      );
  const verifiedState = hasVerification
    ? healthySessionCount === totalSessionCount && totalSessionCount > 0
      ? "ready"
      : healthySessionCount > 0
        ? "degraded"
        : sessions?.some((session) => session.verificationStatus === "failed")
          ? "invalid"
          : "configured"
    : null;
  const allSessionsInvalid =
    (sessions?.length ?? 0) > 0 && sessions?.every((session) => session.status === "invalid");
  const message =
    text(data.message) ??
    text(nested.message) ??
    text(nested.error) ??
    (ready ? "Engine session is ready" : "Engine session is not configured");
  return {
    platform: definition.platform,
    supported: true,
    required: definition.platform !== "youtube" && definition.platform !== "news",
    kind: sessionKind(definition),
    configured,
    status:
      explicitStatus === "not-required"
        ? "not-required"
        : explicitStatus === "degraded"
          ? "degraded"
          : explicitStatus === "invalid" || allSessionsInvalid
            ? "invalid"
            : (verifiedState ??
              (explicitStatus === "ready" || ready
                ? "ready"
                : text(nested.error)
                  ? "invalid"
                  : configured
                    ? "configured"
                    : "missing")),
    message,
    updatedAt: text(nested.updated_at ?? nested.saved_at ?? nested.updatedAt) ?? null,
    activeSessionId:
      text(nested.active_session_id ?? nested.activeSessionId) ??
      sessions?.find((session) => session.active)?.id ??
      null,
    ...(sessions ? { sessions } : {}),
    healthySessionCount,
    searchHealthySessionCount: number(
      nested.search_healthy_session_count ?? nested.searchHealthySessionCount,
    ),
    totalSessionCount,
    slotLimit: number(nested.slot_limit ?? nested.slotLimit) || ENGINE_SESSION_SLOT_LIMIT,
    details: isRecord(payload) ? payload : { data: payload },
  };
}

function localSessionDirectory(): string {
  return process.env.ENGINE_SESSION_STORE_DIR ?? join(process.cwd(), "data", "sessions");
}

function localSessionPath(definition: EngineDefinition): string {
  return join(localSessionDirectory(), `${definition.platform}.cookies.json`);
}

function cookieNames(payload: unknown): string[] {
  const data = unwrap(payload);
  const cookies = Array.isArray(payload)
    ? payload
    : Array.isArray(data.cookies)
      ? data.cookies
      : [];
  return cookies
    .map((cookie) => (isRecord(cookie) && typeof cookie.name === "string" ? cookie.name : ""))
    .filter(Boolean)
    .sort();
}

function hasRequiredCookie(names: string[], required: string[]): boolean {
  return required.every((name) => names.includes(name));
}

const SESSION_COOKIE_REQUIREMENTS: Partial<
  Record<EngineDefinition["platform"], { names: string[]; domains: string[] }>
> = {
  instagram: {
    names: ["sessionid", "ds_user_id", "csrftoken"],
    domains: ["instagram.com"],
  },
  tiktok: {
    names: ["sessionid", "sessionid_ss", "ttwid"],
    domains: ["tiktok.com"],
  },
  twitter: {
    names: ["auth_token", "ct0"],
    domains: ["x.com", "twitter.com"],
  },
};

function cookieRecords(payload: unknown): JsonRecord[] {
  const data = unwrap(payload);
  const cookies = Array.isArray(payload)
    ? payload
    : Array.isArray(data.cookies)
      ? data.cookies
      : [];
  return cookies.filter(isRecord);
}

function cookieExpired(cookie: JsonRecord, nowSeconds = Date.now() / 1_000): boolean {
  const rawExpiry = cookie.expirationDate ?? cookie.expires;
  if (rawExpiry === undefined || rawExpiry === null || rawExpiry === "") return false;
  const expiry = Number(rawExpiry);
  if (!Number.isFinite(expiry) || expiry <= 0) return false;
  const normalizedExpiry = expiry > 10_000_000_000 ? expiry / 1_000 : expiry;
  return normalizedExpiry <= nowSeconds;
}

function validateSessionCookiePayload(definition: EngineDefinition, payload: unknown): void {
  const requirement = SESSION_COOKIE_REQUIREMENTS[definition.platform];
  if (!requirement) return;

  const cookies = cookieRecords(payload);
  if (cookies.length === 0) {
    throw new EngineRequestError(
      definition.platform,
      "Cookie JSON harus berupa array Cookie-Editor atau object dengan field cookies.",
      400,
    );
  }

  const validCookies = cookies.filter((cookie) => {
    const name = text(cookie.name)?.trim();
    const value = typeof cookie.value === "string" ? cookie.value.trim() : cookie.value;
    if (!name || value === undefined || value === null || value === "") return false;
    const domain = text(cookie.domain)?.toLowerCase().replace(/^\./, "");
    return (
      !domain ||
      requirement.domains.some((allowed) => domain === allowed || domain.endsWith(`.${allowed}`))
    );
  });
  const byName = new Map(
    validCookies.map((cookie) => [text(cookie.name)?.trim() ?? "", cookie] as const),
  );
  const missing = requirement.names.filter((name) => !byName.has(name));
  if (missing.length > 0) {
    throw new EngineRequestError(
      definition.platform,
      `Cookie ${definition.displayName} belum lengkap. Wajib ada: ${requirement.names.join(", ")}. Tidak ditemukan: ${missing.join(", ")}.`,
      400,
    );
  }

  const expired = requirement.names.filter((name) => {
    const cookie = byName.get(name);
    return cookie ? cookieExpired(cookie) : false;
  });
  if (expired.length > 0) {
    throw new EngineRequestError(
      definition.platform,
      `Cookie ${definition.displayName} sudah kedaluwarsa: ${expired.join(", ")}. Login ulang lalu export cookie baru.`,
      400,
    );
  }
}

@Injectable()
export class HttpEngineClient implements EngineClient {
  async crawl(definition: EngineDefinition, request: CrawlRequest): Promise<EngineJob> {
    const path =
      definition.apiStyle === "actor-v1"
        ? `/api/v1/public/${definition.platform}/actors/run`
        : "/crawl";
    const body =
      definition.apiStyle === "actor-v1"
        ? {
            actor: request.actor,
            mode: request.mode ?? "async",
            params: request.params ?? {},
            fields: request.fields ?? [],
            requested_fields: request.fields ?? [],
            ...(request.callbackUrl ? { callback_url: request.callbackUrl } : {}),
          }
        : request;

    return toJob(definition, await this.request(definition, path, "POST", body));
  }

  async getStatus(definition: EngineDefinition, jobId: string): Promise<EngineJob> {
    const path =
      definition.apiStyle === "actor-v1"
        ? `/api/v1/public/${definition.platform}/jobs/${encodeURIComponent(jobId)}`
        : `/status/${encodeURIComponent(jobId)}`;
    return toJob(definition, await this.request(definition, path, "GET"));
  }

  async getResult(definition: EngineDefinition, jobId: string): Promise<EngineJobResult> {
    const path =
      definition.apiStyle === "actor-v1"
        ? `/api/v1/public/${definition.platform}/jobs/${encodeURIComponent(jobId)}/result`
        : `/status/${encodeURIComponent(jobId)}`;
    return toResult(definition, jobId, await this.request(definition, path, "GET"));
  }

  async getHealth(definition: EngineDefinition): Promise<EngineHealth> {
    try {
      const payload = await this.request(
        definition,
        definition.healthPath,
        "GET",
        undefined,
        false,
        true,
      );
      const data = unwrap(payload);
      const explicitStatus = text(data.status);
      const scraperReady =
        data.ready !== false &&
        data.session_valid !== false &&
        (!isRecord(data.scraper) || data.scraper.ready !== false);
      return {
        platform: definition.platform,
        status:
          explicitStatus === "unavailable"
            ? "unavailable"
            : !scraperReady || explicitStatus === "degraded"
              ? "degraded"
              : "healthy",
        configured: Boolean(definition.baseUrl && definition.apiKey),
        checkedAt: new Date().toISOString(),
        ...(isRecord(payload) ? { details: payload } : {}),
      };
    } catch (error) {
      return {
        platform: definition.platform,
        status: "unavailable",
        configured: Boolean(definition.baseUrl && definition.apiKey),
        checkedAt: new Date().toISOString(),
        details: {
          error: error instanceof Error ? error.message : "Unknown health error",
        },
      };
    }
  }

  async getSessionStatus(definition: EngineDefinition): Promise<EngineSessionStatus> {
    if (definition.platform === "youtube" || definition.platform === "news") {
      return {
        platform: definition.platform,
        supported: true,
        required: false,
        kind: "not-required",
        configured: true,
        status: "not-required",
        message: `${definition.displayName} does not require a login session.`,
      };
    }
    if (!definition.sessionPath) {
      return {
        platform: definition.platform,
        supported: false,
        required: true,
        kind: "unsupported",
        configured: false,
        status: "unsupported",
        message: "This engine does not expose a session manager endpoint yet.",
      };
    }
    return toSessionStatus(
      definition,
      await this.sessionRequest(definition, definition.sessionPath, "GET"),
    );
  }

  async updateSession(
    definition: EngineDefinition,
    request: EngineSessionUpdateRequest,
  ): Promise<EngineSessionStatus> {
    if (definition.platform === "youtube" || definition.platform === "news") {
      return this.getSessionStatus(definition);
    }
    if (!definition.sessionPath) {
      return {
        platform: definition.platform,
        supported: false,
        required: true,
        kind: "unsupported",
        configured: false,
        status: "unsupported",
        message: "This engine does not expose a session manager endpoint yet.",
      };
    }
    validateSessionCookiePayload(definition, request.payload);
    const path = definition.sessionUpdatePath ?? definition.sessionPath;
    return toSessionStatus(
      definition,
      await this.sessionRequest(definition, path, "POST", request.payload),
    );
  }

  async clearSession(
    definition: EngineDefinition,
    request?: EngineSessionClearRequest,
  ): Promise<EngineSessionStatus> {
    if (definition.platform === "youtube" || definition.platform === "news") {
      return this.getSessionStatus(definition);
    }
    if (!definition.sessionPath) {
      return {
        platform: definition.platform,
        supported: false,
        required: true,
        kind: "unsupported",
        configured: false,
        status: "unsupported",
        message: "This engine does not expose a session manager endpoint yet.",
      };
    }
    const basePath = definition.sessionClearPath ?? definition.sessionPath;
    const path = request?.sessionId
      ? `${basePath}?session_id=${encodeURIComponent(request.sessionId)}`
      : basePath;
    return toSessionStatus(definition, await this.sessionRequest(definition, path, "DELETE"));
  }

  async cancel(definition: EngineDefinition, jobId: string): Promise<EngineJob> {
    const path =
      definition.apiStyle === "actor-v1"
        ? `/api/v1/public/${definition.platform}/jobs/${encodeURIComponent(jobId)}/cancel`
        : `/cancel/${encodeURIComponent(jobId)}`;
    return toJob(definition, await this.request(definition, path, "POST"));
  }

  private async request(
    definition: EngineDefinition,
    path: string,
    method: "GET" | "POST",
    body?: unknown,
    requireAuthentication = true,
    allowErrorResponse = false,
  ): Promise<unknown> {
    if (!definition.baseUrl) {
      throw new EngineUnavailableError(definition.platform, "base URL is missing");
    }

    if (requireAuthentication && !definition.apiKey) {
      throw new EngineUnavailableError(definition.platform, "API key is missing");
    }

    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (definition.apiKey) {
      if (definition.auth === "bearer") {
        headers.Authorization = `Bearer ${definition.apiKey}`;
      } else {
        headers[definition.apiKeyHeader ?? "X-API-Key"] = definition.apiKey;
      }
    }

    let response: Response;
    try {
      response = await fetch(`${definition.baseUrl}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(requestTimeoutMs()),
      });
    } catch (error) {
      throw new EngineRequestError(
        definition.platform,
        error instanceof Error ? error.message : "network error",
      );
    }

    const responseText = await response.text();
    let payload: unknown = {};
    if (responseText) {
      try {
        payload = JSON.parse(responseText);
      } catch {
        payload = { message: responseText.slice(0, 500) };
      }
    }

    if (!response.ok && !allowErrorResponse) {
      throw new EngineRequestError(
        definition.platform,
        responseMessage(payload) ?? `upstream returned HTTP ${response.status}`,
        response.status,
      );
    }

    return payload;
  }

  private async sessionRequest(
    definition: EngineDefinition,
    path: string,
    method: "GET" | "POST" | "DELETE",
    body?: unknown,
  ): Promise<unknown> {
    const key = definition.adminKey ?? definition.apiKey;
    if (!definition.baseUrl) {
      throw new EngineUnavailableError(definition.platform, "base URL is missing");
    }
    if (!key) {
      throw new EngineUnavailableError(definition.platform, "admin key is missing");
    }

    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (definition.adminKeyHeader) {
      headers[definition.adminKeyHeader] = key;
      if (definition.platform === "instagram" && definition.apiKey && definition.apiKeyHeader) {
        headers[definition.apiKeyHeader] = definition.apiKey;
      }
    } else if (definition.auth === "bearer") {
      headers.Authorization = `Bearer ${key}`;
    } else {
      headers[definition.apiKeyHeader ?? "X-API-Key"] = key;
    }

    let response: Response;
    try {
      response = await fetch(`${definition.baseUrl}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(requestTimeoutMs()),
      });
    } catch (error) {
      throw new EngineRequestError(
        definition.platform,
        error instanceof Error ? error.message : "network error",
      );
    }

    const responseText = await response.text();
    let payload: unknown = {};
    if (responseText) {
      try {
        payload = JSON.parse(responseText);
      } catch {
        payload = { message: responseText.slice(0, 500) };
      }
    }

    if (!response.ok) {
      throw new EngineRequestError(
        definition.platform,
        responseMessage(payload) ?? `upstream returned HTTP ${response.status}`,
        response.status,
      );
    }

    return payload;
  }

  private async getLocalCookieSessionStatus(
    definition: EngineDefinition,
  ): Promise<EngineSessionStatus> {
    const path = localSessionPath(definition);
    try {
      const [metadata, raw] = await Promise.all([stat(path), readFile(path, "utf8")]);
      const payload = JSON.parse(raw) as unknown;
      const names = cookieNames(payload);
      const ready = hasRequiredCookie(names, ["sessionid"]);
      return {
        platform: definition.platform,
        supported: true,
        required: true,
        kind: "cookies",
        configured: names.length > 0,
        status: ready ? "ready" : "invalid",
        message: ready
          ? "TikTok cookie session is stored. It will be used when a TikTok actor API is configured."
          : "TikTok cookie session is stored but missing sessionid.",
        updatedAt: new Date(metadata.mtimeMs).toISOString(),
        details: {
          sessionFile: path,
          cookieCount: names.length,
          cookieNames: names,
          integrationStatus: definition.integrationStatus,
        },
      };
    } catch {
      return {
        platform: definition.platform,
        supported: true,
        required: true,
        kind: "cookies",
        configured: false,
        status: "missing",
        message: "TikTok cookie session is not configured.",
        details: {
          sessionFile: path,
          integrationStatus: definition.integrationStatus,
        },
      };
    }
  }

  private async updateLocalCookieSession(
    definition: EngineDefinition,
    payload: unknown,
  ): Promise<EngineSessionStatus> {
    const names = cookieNames(payload);
    if (names.length === 0) {
      throw new EngineRequestError(
        definition.platform,
        "Session payload must be Cookie-Editor JSON array or { cookies: [...] }",
        400,
      );
    }
    const path = localSessionPath(definition);
    await mkdir(localSessionDirectory(), { recursive: true });
    await writeFile(path, JSON.stringify(payload, null, 2), "utf8");
    return this.getLocalCookieSessionStatus(definition);
  }

  private async clearLocalCookieSession(
    definition: EngineDefinition,
  ): Promise<EngineSessionStatus> {
    await rm(localSessionPath(definition), { force: true });
    return this.getLocalCookieSessionStatus(definition);
  }
}
