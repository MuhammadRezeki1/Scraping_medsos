import { Injectable } from "@nestjs/common";
import type { EngineIntegration, SourcePlatform } from "@sios/engine-contracts";
import { getEngineActors, isSourcePlatform } from "@sios/engine-contracts";
import type { EngineRegistry } from "../../application/ports/engine-registry.port";
import { hasRequiredConfiguration } from "../../application/ports/engine-registry.port";
import type { EngineDefinition } from "../../domain/engine/engine-definition";
import { EngineNotFoundError, EngineUnavailableError } from "../../domain/engine/engine.errors";

function enabled(name: string, fallback: boolean): boolean {
  const value = process.env[name];
  return value === undefined ? fallback : value.toLowerCase() === "true";
}

function value(name: string, fallback?: string): string | null {
  const configured = process.env[name]?.trim() || fallback;
  return configured?.replace(/\/$/, "") ?? null;
}

const ACTOR_CAPABILITIES = {
  crawl: true,
  status: true,
  health: true,
  cancel: true,
} as const;

const ACTIVE_ENGINE_PLATFORMS = new Set<SourcePlatform>(["twitter", "instagram", "tiktok", "news"]);

function definitions(): EngineDefinition[] {
  return [
    {
      platform: "twitter",
      displayName: "Twitter/X Engine",
      enabled: enabled("ENGINE_TWITTER_ENABLED", true),
      baseUrl: value("ENGINE_TWITTER_BASE_URL", "http://127.0.0.1:8001"),
      apiKey: value("ENGINE_TWITTER_API_KEY"),
      adminKey: value("ENGINE_TWITTER_ADMIN_KEY") ?? value("ENGINE_TWITTER_API_KEY"),
      apiStyle: "actor-v1",
      auth: "x-api-key",
      healthPath: "/health",
      sessionPath: "/session",
      integrationStatus: "api-ready",
      capabilities: ACTOR_CAPABILITIES,
    },
    {
      platform: "instagram",
      displayName: "Instagram Engine",
      enabled: enabled("ENGINE_INSTAGRAM_ENABLED", true),
      baseUrl: value("ENGINE_INSTAGRAM_BASE_URL", "http://127.0.0.1:8100"),
      apiKey: value("ENGINE_INSTAGRAM_API_KEY"),
      adminKey:
        value("ENGINE_INSTAGRAM_ADMIN_KEY") ??
        value("ENGINE_INSTAGRAM_API_KEY") ??
        "admin_instagram_local_123456789",
      apiStyle: "actor-v1",
      auth: "custom-header",
      apiKeyHeader: "X-Instagram-API-Key",
      adminKeyHeader: "X-Instagram-Admin-Key",
      healthPath: "/api/v1/health",
      sessionPath: "/api/v1/admin/instagram/session",
      sessionUpdatePath: "/api/v1/admin/instagram/session/cookies",
      integrationStatus: "api-ready",
      capabilities: ACTOR_CAPABILITIES,
    },
    {
      platform: "tiktok",
      displayName: "TikTok Engine",
      enabled: enabled("ENGINE_TIKTOK_ENABLED", true),
      baseUrl: value("ENGINE_TIKTOK_BASE_URL", "http://127.0.0.1:8601"),
      apiKey: value("ENGINE_TIKTOK_API_KEY"),
      adminKey: value("ENGINE_TIKTOK_ADMIN_KEY") ?? value("ENGINE_TIKTOK_API_KEY"),
      apiStyle: "canonical-v1",
      auth: "bearer",
      healthPath: "/health",
      sessionPath: "/session",
      integrationStatus: "api-ready",
      capabilities: ACTOR_CAPABILITIES,
    },
    {
      platform: "news",
      displayName: "News Engine",
      enabled: enabled("ENGINE_NEWS_ENABLED", true),
      baseUrl: value("ENGINE_NEWS_BASE_URL", "http://127.0.0.1:8700"),
      apiKey: value("ENGINE_NEWS_API_KEY"),
      adminKey: value("ENGINE_NEWS_ADMIN_KEY") ?? value("ENGINE_NEWS_API_KEY"),
      apiStyle: "canonical-v1",
      auth: "bearer",
      healthPath: "/health",
      integrationStatus: "api-ready",
      capabilities: ACTOR_CAPABILITIES,
    },
  ];
}

@Injectable()
export class EnvironmentEngineRegistry implements EngineRegistry {
  private readonly engines = new Map<SourcePlatform, EngineDefinition>(
    definitions()
      .filter((definition) => ACTIVE_ENGINE_PLATFORMS.has(definition.platform))
      .map((definition) => [definition.platform, definition]),
  );

  get(platform: string): EngineDefinition {
    if (!isSourcePlatform(platform)) {
      throw new EngineNotFoundError(platform);
    }

    const definition = this.engines.get(platform);
    if (!definition) {
      throw new EngineNotFoundError(platform);
    }

    return definition;
  }

  requireEnabled(platform: string): EngineDefinition {
    const definition = this.get(platform);

    if (!definition.enabled) {
      throw new EngineUnavailableError(
        definition.platform,
        `integration status is ${definition.integrationStatus}`,
      );
    }

    if (!definition.baseUrl) {
      throw new EngineUnavailableError(definition.platform, "base URL is missing");
    }

    return definition;
  }

  list(): EngineIntegration[] {
    return [...this.engines.values()].map((definition) => ({
      platform: definition.platform,
      displayName: definition.displayName,
      enabled: definition.enabled,
      configured: hasRequiredConfiguration(definition),
      integrationStatus: definition.integrationStatus,
      capabilities: definition.capabilities,
      actorCount: getEngineActors(definition.platform).length,
    }));
  }

  isConfigured(definition: EngineDefinition): boolean {
    return hasRequiredConfiguration(definition);
  }
}
