import { Inject, Injectable } from "@nestjs/common";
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
import { getEngineActor, getEngineActors, isSourcePlatform } from "@sios/engine-contracts";
import { ENGINE_CLIENT, type EngineClient } from "../ports/engine-client.port";
import { ENGINE_REGISTRY, type EngineRegistry } from "../ports/engine-registry.port";
import { EngineCapabilityError } from "../../domain/engine/engine.errors";

@Injectable()
export class EngineOrchestratorService {
  constructor(
    @Inject(ENGINE_REGISTRY) private readonly registry: EngineRegistry,
    @Inject(ENGINE_CLIENT) private readonly client: EngineClient,
  ) {}

  list(): EngineIntegration[] {
    return this.registry.list();
  }

  listActors(platform: string): EngineActor[] {
    const definition = this.registry.get(platform);
    return getEngineActors(definition.platform);
  }

  async crawl(platform: string, request: CrawlRequest): Promise<EngineJob> {
    const definition = this.registry.requireEnabled(platform);
    if (!isSourcePlatform(platform) || !getEngineActor(platform, request.actor)) {
      throw new EngineCapabilityError(definition.platform, `actor ${request.actor}`);
    }
    return this.client.crawl(definition, request);
  }

  async getStatus(platform: string, jobId: string): Promise<EngineJob> {
    const definition = this.registry.requireEnabled(platform);
    return this.client.getStatus(definition, jobId);
  }

  async getResult(platform: string, jobId: string): Promise<EngineJobResult> {
    const definition = this.registry.requireEnabled(platform);
    return this.client.getResult(definition, jobId);
  }

  async getHealth(platform: string): Promise<EngineHealth> {
    const definition = this.registry.get(platform);

    if (!definition.enabled || !definition.baseUrl) {
      return {
        platform: definition.platform,
        status: "unavailable",
        configured: false,
        checkedAt: new Date().toISOString(),
        details: { integrationStatus: definition.integrationStatus },
      };
    }

    return this.client.getHealth(definition);
  }

  async getSessionStatus(platform: string): Promise<EngineSessionStatus> {
    const definition = this.registry.get(platform);
    if (!definition.enabled || !definition.baseUrl) {
      return this.withSessionActors(definition.platform, {
        platform: definition.platform,
        supported: false,
        required: false,
        kind: "unsupported",
        configured: false,
        status: "unsupported",
        message: `${definition.displayName} belum diaktifkan pada server.`,
        details: { integrationStatus: definition.integrationStatus },
      });
    }
    return this.withSessionActors(
      definition.platform,
      await this.client.getSessionStatus(definition),
    );
  }

  async updateSession(
    platform: string,
    request: EngineSessionUpdateRequest,
  ): Promise<EngineSessionStatus> {
    const definition = this.registry.requireEnabled(platform);
    return this.withSessionActors(
      definition.platform,
      await this.client.updateSession(definition, request),
    );
  }

  async clearSession(
    platform: string,
    request?: EngineSessionClearRequest,
  ): Promise<EngineSessionStatus> {
    const definition = this.registry.requireEnabled(platform);
    return this.withSessionActors(
      definition.platform,
      await this.client.clearSession(definition, request),
    );
  }

  async cancel(platform: string, jobId: string): Promise<EngineJob> {
    const definition = this.registry.requireEnabled(platform);

    if (!definition.capabilities.cancel) {
      throw new EngineCapabilityError(definition.platform, "job cancellation");
    }

    return this.client.cancel(definition, jobId);
  }

  private withSessionActors(
    platform: EngineSessionStatus["platform"],
    session: EngineSessionStatus,
  ): EngineSessionStatus {
    const actorIds = getEngineActors(platform).map((actor) => actor.actorId);
    return {
      ...session,
      details: {
        ...(session.details ?? {}),
        actorIds,
        actorCount: actorIds.length,
        sessionScope: "platform",
      },
    };
  }
}
