import type { SourcePlatform } from "./platform";

export type CrawlMode = "sync" | "async";

export type EngineJobStatus =
  "queued" | "running" | "completed" | "failed" | "cancelled" | "expired" | "unknown";

export interface CrawlRequest {
  actor: string;
  mode?: CrawlMode;
  params?: Record<string, unknown>;
  fields?: string[];
  callbackUrl?: string;
}

export interface EngineJob {
  platform: SourcePlatform;
  jobId: string;
  status: EngineJobStatus;
  records: number;
  actor?: string;
  createdAt?: string;
  startedAt?: string;
  finishedAt?: string;
  errorCode?: string;
  errorMessage?: string;
  executionStage?: "waiting_session" | "scraping";
  sessionId?: string;
}

export interface EngineJobResult {
  platform: SourcePlatform;
  jobId: string;
  status: EngineJobStatus;
  records: number;
  actor?: string;
  result: unknown;
  retrievedAt: string;
}

export interface EngineHealth {
  platform: SourcePlatform;
  status: "healthy" | "degraded" | "unavailable";
  configured: boolean;
  checkedAt: string;
  details?: Record<string, unknown>;
}

export interface EngineCapabilities {
  crawl: boolean;
  status: boolean;
  health: boolean;
  cancel: boolean;
}

export type EngineIntegrationStatus = "api-ready" | "documented-only" | "library-only";

export type EngineRuntimeStatus =
  "running" | "stopped" | "starting" | "stopping" | "unavailable" | "error";

export interface EngineRuntimeState {
  platform: SourcePlatform;
  status: EngineRuntimeStatus;
  idleTimeoutSeconds: number;
  message?: string;
}

export interface EngineIntegration {
  platform: SourcePlatform;
  displayName: string;
  enabled: boolean;
  configured: boolean;
  integrationStatus: EngineIntegrationStatus;
  capabilities: EngineCapabilities;
  actorCount?: number;
  jobs?: number;
  runtimeStatus?: EngineRuntimeStatus;
  idleTimeoutSeconds?: number;
}
