import type { SourcePlatform } from "@sios/engine-contracts";

export class EngineNotFoundError extends Error {
  constructor(platform: string) {
    super(`Unknown engine platform: ${platform}`);
    this.name = "EngineNotFoundError";
  }
}

export class EngineUnavailableError extends Error {
  constructor(platform: SourcePlatform, reason: string) {
    super(`${platform} engine is unavailable: ${reason}`);
    this.name = "EngineUnavailableError";
  }
}

export class EngineCapabilityError extends Error {
  constructor(platform: SourcePlatform, capability: string) {
    super(`${platform} engine does not support ${capability}`);
    this.name = "EngineCapabilityError";
  }
}

export class EngineRequestError extends Error {
  constructor(
    platform: SourcePlatform,
    message: string,
    readonly upstreamStatus?: number,
  ) {
    super(`${platform} engine request failed: ${message}`);
    this.name = "EngineRequestError";
  }
}
