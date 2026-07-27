import type { EngineIntegration, SourcePlatform } from "@sios/engine-contracts";
import type { EngineDefinition } from "../../domain/engine/engine-definition";

export const ENGINE_REGISTRY = Symbol("ENGINE_REGISTRY");

export interface EngineRegistry {
  get(platform: string): EngineDefinition;
  requireEnabled(platform: string): EngineDefinition;
  list(): EngineIntegration[];
  isConfigured(definition: EngineDefinition): boolean;
}

export function hasRequiredConfiguration(definition: EngineDefinition): boolean {
  return Boolean(definition.enabled && definition.baseUrl && definition.apiKey);
}

export function isPlatformEnabled(definition: EngineDefinition, platform: SourcePlatform): boolean {
  return definition.platform === platform && definition.enabled;
}
