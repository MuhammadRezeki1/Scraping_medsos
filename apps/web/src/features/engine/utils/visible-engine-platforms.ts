import type { EngineIntegration, SourcePlatform } from "@sios/engine-contracts";

const VISIBLE_ENGINE_PLATFORMS = new Set<SourcePlatform>([
  "twitter",
  "instagram",
  "tiktok",
  "news",
]);

export function visibleEngineIntegrations(engines: EngineIntegration[]): EngineIntegration[] {
  return engines.filter((engine) => VISIBLE_ENGINE_PLATFORMS.has(engine.platform));
}
