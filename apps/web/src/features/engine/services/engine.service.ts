import type {
  CrawlRequest,
  EngineActor,
  EngineHealth,
  EngineIntegration,
  EngineJob,
  EngineJobResult,
  EngineRuntimeState,
  EngineSessionStatus,
  EngineSessionClearRequest,
  EngineSessionUpdateRequest,
  SourcePlatform,
} from "@sios/engine-contracts";
import { api } from "../../../services/api";

export type InvestigationCrawlRequest = CrawlRequest & {
  investigationId: string;
  priority?: number;
};

export interface EngineRegistryJob extends EngineJob {
  registryJobId: string;
  target: string;
  investigationId: string;
}

export interface EngineCredentialSummary {
  id: string;
  clientId: string;
  name: string;
  scope: string[];
  active: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  engine: { platform: SourcePlatform; name: string } | null;
}

export const engineService = {
  list: (): Promise<EngineIntegration[]> => api.get("/engines"),

  listActors: (platform: SourcePlatform): Promise<EngineActor[]> =>
    api.get(`/engines/${platform}/actors`),

  listJobs: (): Promise<EngineRegistryJob[]> => api.get("/engines/jobs?limit=100"),

  getHealth: (platform: SourcePlatform): Promise<EngineHealth> =>
    api.get(`/engines/${platform}/health`),

  crawl: (platform: SourcePlatform, request: InvestigationCrawlRequest): Promise<EngineJob> =>
    api.post(`/engines/${platform}/crawl`, request),

  getStatus: (platform: SourcePlatform, jobId: string): Promise<EngineJob> =>
    api.get(`/engines/${platform}/status/${encodeURIComponent(jobId)}`),

  getResult: (platform: SourcePlatform, jobId: string): Promise<EngineJobResult> =>
    api.get(`/engines/${platform}/result/${encodeURIComponent(jobId)}`),

  getSessionStatus: (platform: SourcePlatform): Promise<EngineSessionStatus> =>
    api.get(`/engines/${platform}/session`),

  updateSession: (
    platform: SourcePlatform,
    request: EngineSessionUpdateRequest,
  ): Promise<EngineSessionStatus> =>
    api.post(`/engines/${platform}/session`, request, { timeout: 120000 }),

  clearSession: (
    platform: SourcePlatform,
    request: EngineSessionClearRequest = {},
  ): Promise<EngineSessionStatus> =>
    api.post(`/engines/${platform}/session/clear`, request, { timeout: 120000 }),

  cancel: (platform: SourcePlatform, jobId: string): Promise<EngineJob> =>
    api.post(`/engines/${platform}/cancel/${encodeURIComponent(jobId)}`),

  enable: (platform: SourcePlatform) => api.post(`/engines/${platform}/enable`),

  disable: (platform: SourcePlatform) => api.post(`/engines/${platform}/disable`),

  startRuntime: (platform: SourcePlatform): Promise<EngineRuntimeState> =>
    api.post(`/engines/${platform}/runtime/start`),

  stopRuntime: (platform: SourcePlatform): Promise<EngineRuntimeState> =>
    api.post(`/engines/${platform}/runtime/stop`),

  listCredentials: (): Promise<EngineCredentialSummary[]> =>
    api.get("/engines/integrations/credentials"),

  createCredential: (input: {
    name: string;
    platform: SourcePlatform;
    actorIds: string[];
    scope: string[];
  }): Promise<{
    id: string;
    clientId: string;
    name: string;
    scope: string[];
    secret: string;
  }> => api.post("/engines/integrations/credentials", input),

  revokeCredential: (id: string) =>
    api.post(`/engines/integrations/credentials/${encodeURIComponent(id)}/revoke`),
};
