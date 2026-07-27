import type {
  EngineCapabilities,
  EngineIntegrationStatus,
  SourcePlatform,
} from "@sios/engine-contracts";

export type EngineApiStyle = "actor-v1" | "canonical-v1";
export type EngineAuth = "bearer" | "x-api-key" | "custom-header";

export interface EngineDefinition {
  platform: SourcePlatform;
  displayName: string;
  enabled: boolean;
  baseUrl: string | null;
  apiKey: string | null;
  adminKey?: string | null;
  apiStyle: EngineApiStyle;
  auth: EngineAuth;
  apiKeyHeader?: string;
  adminKeyHeader?: string;
  healthPath: string;
  sessionPath?: string;
  sessionUpdatePath?: string;
  sessionClearPath?: string;
  integrationStatus: EngineIntegrationStatus;
  capabilities: EngineCapabilities;
}
