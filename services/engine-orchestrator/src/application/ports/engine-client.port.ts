import type {
  CrawlRequest,
  EngineHealth,
  EngineJob,
  EngineJobResult,
  EngineSessionStatus,
  EngineSessionUpdateRequest,
} from "@sios/engine-contracts";
import type { EngineDefinition } from "../../domain/engine/engine-definition";

export const ENGINE_CLIENT = Symbol("ENGINE_CLIENT");

export interface EngineClient {
  crawl(definition: EngineDefinition, request: CrawlRequest): Promise<EngineJob>;
  getStatus(definition: EngineDefinition, jobId: string): Promise<EngineJob>;
  getResult(definition: EngineDefinition, jobId: string): Promise<EngineJobResult>;
  getHealth(definition: EngineDefinition): Promise<EngineHealth>;
  getSessionStatus(definition: EngineDefinition): Promise<EngineSessionStatus>;
  updateSession(
    definition: EngineDefinition,
    request: EngineSessionUpdateRequest,
  ): Promise<EngineSessionStatus>;
  clearSession(definition: EngineDefinition): Promise<EngineSessionStatus>;
  cancel(definition: EngineDefinition, jobId: string): Promise<EngineJob>;
}
