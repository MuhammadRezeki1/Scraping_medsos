import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";

type SupportedPlatform = "instagram" | "tiktok" | "twitter" | "news" | "legacy";

interface LimitConfiguration {
  concurrency: number;
  minimumIntervalMs: number;
}

interface WaitingOperation<T = unknown> {
  operation: () => Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

interface PlatformState {
  active: number;
  lastStartedAt: number;
  queue: WaitingOperation[];
  timer: NodeJS.Timeout | undefined;
}

const DEFAULT_LIMITS: Record<SupportedPlatform, LimitConfiguration> = {
  instagram: { concurrency: 1, minimumIntervalMs: 5_000 },
  tiktok: { concurrency: 1, minimumIntervalMs: 3_000 },
  twitter: { concurrency: 2, minimumIntervalMs: 1_000 },
  news: { concurrency: 1, minimumIntervalMs: 1_000 },
  legacy: { concurrency: 1, minimumIntervalMs: 2_000 },
};

const MAX_CONCURRENCY: Record<SupportedPlatform, number> = {
  instagram: 2,
  tiktok: 2,
  twitter: 4,
  news: 2,
  legacy: 1,
};

export function normalizedRateLimitPlatform(platform: string): SupportedPlatform {
  const normalized = platform.trim().toLowerCase();
  return normalized === "instagram" ||
    normalized === "tiktok" ||
    normalized === "twitter" ||
    normalized === "news"
    ? normalized
    : "legacy";
}

export function platformLimitConfiguration(platform: string): LimitConfiguration {
  const normalized = normalizedRateLimitPlatform(platform);
  const prefix = `ENGINE_${normalized.toUpperCase()}`;
  const concurrencyValue = Number(process.env[`${prefix}_CONCURRENCY`]);
  const intervalValue = Number(process.env[`${prefix}_MIN_INTERVAL_MS`]);
  const defaults = DEFAULT_LIMITS[normalized];
  return {
    concurrency:
      Number.isInteger(concurrencyValue) && concurrencyValue > 0
        ? Math.min(concurrencyValue, MAX_CONCURRENCY[normalized])
        : defaults.concurrency,
    minimumIntervalMs: Number.isFinite(intervalValue)
      ? Math.max(0, Math.min(Math.trunc(intervalValue), 60_000))
      : defaults.minimumIntervalMs,
  };
}

@Injectable()
export class PlatformRateLimiterService implements OnModuleDestroy {
  private readonly logger = new Logger(PlatformRateLimiterService.name);
  private readonly states = new Map<SupportedPlatform, PlatformState>();
  private shuttingDown = false;

  run<T>(platform: string, operation: () => Promise<T>): Promise<T> {
    if (this.shuttingDown)
      return Promise.reject(new Error("Platform rate limiter is shutting down"));
    const normalized = normalizedRateLimitPlatform(platform);
    const state = this.state(normalized);
    return new Promise<T>((resolve, reject) => {
      state.queue.push({ operation, resolve, reject } as WaitingOperation);
      this.pump(normalized);
    });
  }

  onModuleDestroy(): void {
    this.shuttingDown = true;
    for (const state of this.states.values()) {
      if (state.timer) clearTimeout(state.timer);
      const error = new Error("Platform rate limiter stopped before queued operation started");
      for (const waiting of state.queue.splice(0)) waiting.reject(error);
    }
  }

  private state(platform: SupportedPlatform): PlatformState {
    const existing = this.states.get(platform);
    if (existing) return existing;
    const created: PlatformState = { active: 0, lastStartedAt: 0, queue: [], timer: undefined };
    this.states.set(platform, created);
    return created;
  }

  private pump(platform: SupportedPlatform): void {
    if (this.shuttingDown) return;
    const state = this.state(platform);
    const configuration = platformLimitConfiguration(platform);
    if (state.active >= configuration.concurrency || state.queue.length === 0) return;

    const waitMs = Math.max(0, state.lastStartedAt + configuration.minimumIntervalMs - Date.now());
    if (waitMs > 0) {
      if (!state.timer) {
        state.timer = setTimeout(() => {
          state.timer = undefined;
          this.pump(platform);
        }, waitMs);
        state.timer.unref();
      }
      return;
    }

    const waiting = state.queue.shift();
    if (!waiting) return;
    state.active += 1;
    state.lastStartedAt = Date.now();
    this.logger.debug(
      `${platform} token diberikan (${state.active}/${configuration.concurrency} aktif, ${state.queue.length} menunggu)`,
    );
    void waiting
      .operation()
      .then(waiting.resolve, waiting.reject)
      .finally(() => {
        state.active = Math.max(0, state.active - 1);
        this.pump(platform);
      });

    // A platform with concurrency > 1 may start another operation once its own
    // minimum start interval has elapsed, without blocking another platform.
    this.pump(platform);
  }
}
