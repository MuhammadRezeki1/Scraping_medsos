import { BadGatewayException, HttpException, Injectable } from "@nestjs/common";
import type {
  CrawlRequest,
  EngineActor,
  EngineHealth,
  EngineIntegration,
  EngineJob,
  EngineJobResult,
  EngineSessionStatus,
  EngineSessionUpdateRequest,
} from "@sios/engine-contracts";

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

@Injectable()
export class EngineOrchestratorClient {
  private readonly baseUrl =
    process.env.ENGINE_ORCHESTRATOR_URL?.replace(/\/$/, "") ?? "http://127.0.0.1:3200";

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
    return this.request(`/api/v1/engines/${encodeURIComponent(platform)}/crawl`, {
      method: "POST",
      body: request,
    });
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
    return this.request(`/api/v1/engines/${encodeURIComponent(platform)}/session`, {
      method: "POST",
      body: request,
    });
  }

  clearSession(platform: string): Promise<EngineSessionStatus> {
    return this.request(`/api/v1/engines/${encodeURIComponent(platform)}/session/clear`, {
      method: "POST",
    });
  }

  cancel(platform: string, jobId: string): Promise<EngineJob> {
    return this.request(
      `/api/v1/engines/${encodeURIComponent(platform)}/cancel/${encodeURIComponent(jobId)}`,
      { method: "POST" },
    );
  }

  private async request<T>(
    path: string,
    options?: { method?: string; body?: unknown },
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method: options?.method ?? "GET",
        headers: { "content-type": "application/json" },
        ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
        signal: AbortSignal.timeout(15_000),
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
