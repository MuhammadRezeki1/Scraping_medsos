import { BadGatewayException, HttpException, Injectable } from "@nestjs/common";
import type {
  CrawlRequest,
  EngineActor,
  EngineHealth,
  EngineIntegration,
  EngineJob,
  EngineJobResult,
  EngineSessionStatus,
  EngineSessionClearRequest,
  EngineSessionUpdateRequest,
} from "@sios/engine-contracts";
import { EngineRuntimeService } from "./engine-runtime.service";

function errorMessage(payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    return "Engine Orchestrator request failed";
  }

  const record = payload as Record<string, unknown>;
  if (typeof record.message === "string" && record.message.length > 0) {
    return record.message;
  }

  if (record.error && typeof record.error === "object") {
    const nested = record.error as Record<string, unknown>;
    if (typeof nested.message === "string" && nested.message.length > 0) {
      return nested.message;
    }
  }

  return "Engine Orchestrator request failed";
}

function requestTimeoutMs(): number {
  const configured = Number(process.env.ENGINE_REQUEST_TIMEOUT_MS ?? 120_000);
  return Number.isFinite(configured) && configured >= 1_000 ? configured : 120_000;
}

@Injectable()
export class EngineOrchestratorClient {
  private readonly baseUrl =
    process.env.ENGINE_ORCHESTRATOR_URL?.replace(/\/$/, "") ?? "http://127.0.0.1:3200";
  private readonly internalKey = process.env.ENGINE_ORCHESTRATOR_INTERNAL_KEY?.trim() ?? "";

  constructor(private readonly runtime: EngineRuntimeService) {}

  list(): Promise<EngineIntegration[]> {
    return this.request("/api/v1/engines");
  }

  listActors(platform: string): Promise<EngineActor[]> {
    return this.request(`/api/v1/engines/${encodeURIComponent(platform)}/actors`);
  }

  health(platform: string): Promise<EngineHealth> {
    return this.request(`/api/v1/engines/${encodeURIComponent(platform)}/health`);
  }

  crawl(platform: string, request: CrawlRequest): Promise<EngineJob> {
    return this.engineRequest(
      platform,
      `/api/v1/engines/${encodeURIComponent(platform)}/crawl`,
      {
        method: "POST",
        body: request,
      },
      "crawl",
    );
  }

  status(platform: string, jobId: string): Promise<EngineJob> {
    return this.request(
      `/api/v1/engines/${encodeURIComponent(platform)}/status/${encodeURIComponent(jobId)}`,
    );
  }

  result(platform: string, jobId: string): Promise<EngineJobResult> {
    return this.request(
      `/api/v1/engines/${encodeURIComponent(platform)}/result/${encodeURIComponent(jobId)}`,
    );
  }

  sessionStatus(platform: string): Promise<EngineSessionStatus> {
    return this.request(`/api/v1/engines/${encodeURIComponent(platform)}/session`);
  }

  updateSession(
    platform: string,
    request: EngineSessionUpdateRequest,
  ): Promise<EngineSessionStatus> {
    return this.engineRequest(
      platform,
      `/api/v1/engines/${encodeURIComponent(platform)}/session`,
      {
        method: "POST",
        body: request,
      },
      "session-update",
    );
  }

  clearSession(
    platform: string,
    request?: EngineSessionClearRequest,
  ): Promise<EngineSessionStatus> {
    return this.engineRequest(
      platform,
      `/api/v1/engines/${encodeURIComponent(platform)}/session/clear`,
      { method: "POST", body: request ?? {} },
      "session-clear",
    );
  }

  cancel(platform: string, jobId: string): Promise<EngineJob> {
    return this.engineRequest(
      platform,
      `/api/v1/engines/${encodeURIComponent(platform)}/cancel/${encodeURIComponent(jobId)}`,
      { method: "POST" },
      "job-cancel",
    );
  }

  private engineRequest<T>(
    platform: string,
    path: string,
    options: { method?: string; body?: unknown } | undefined,
    reason: string,
  ): Promise<T> {
    return this.runtime.withEngine(platform, reason, () => this.request<T>(path, options));
  }

  private async request<T>(
    path: string,
    options?: { method?: string; body?: unknown },
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method: options?.method ?? "GET",
        headers: {
          "content-type": "application/json",
          ...(this.internalKey ? { "X-SIOS-Internal-Key": this.internalKey } : {}),
        },
        ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
        signal: AbortSignal.timeout(requestTimeoutMs()),
      });
    } catch {
      throw new BadGatewayException("Engine Orchestrator is unavailable");
    }

    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new HttpException(errorMessage(payload), response.status);
    }
    return payload as T;
  }
}
