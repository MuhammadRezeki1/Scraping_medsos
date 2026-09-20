import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";

type SupportedPlatform = "instagram" | "tiktok" | "twitter" | "news" | "legacy";
type RateLimitScope = SupportedPlatform | "instagram-comments" | "tiktok-comments";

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
  // Post discovery/search stays serial. Comment enrichment has its own scope
  // below and may use distinct verified browser sessions (platform-specific cap).
  tiktok: { concurrency: 1, minimumIntervalMs: 3_000 },
  twitter: { concurrency: 2, minimumIntervalMs: 1_000 },
  news: { concurrency: 1, minimumIntervalMs: 1_000 },
  legacy: { concurrency: 1, minimumIntervalMs: 2_000 },
};

const MAX_CONCURRENCY: Record<SupportedPlatform, number> = {
  // Discovery/search must keep using exactly one authenticated session.
  instagram: 1,
  // Never allow post discovery/search to consume parallel comment lanes.
  tiktok: 1,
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

export function isCommentActor(actor: string | undefined): boolean {
  return typeof actor === "string" && /comments|replies/i.test(actor);
}

function configuredLimit(
  defaults: LimitConfiguration,
  maximumConcurrency: number,
  concurrencyEnvironment: string,
  intervalEnvironment: string,
  fallbackIntervalEnvironment?: string,
): LimitConfiguration {
  const concurrencyValue = Number(process.env[concurrencyEnvironment]);
  const intervalValue = Number(
    process.env[intervalEnvironment] ??
      (fallbackIntervalEnvironment ? process.env[fallbackIntervalEnvironment] : undefined),
  );
  return {
    concurrency:
      Number.isInteger(concurrencyValue) && concurrencyValue > 0
        ? Math.min(concurrencyValue, maximumConcurrency)
        : defaults.concurrency,
    minimumIntervalMs: Number.isFinite(intervalValue)
      ? Math.max(0, Math.min(Math.trunc(intervalValue), 60_000))
      : defaults.minimumIntervalMs,
  };
}

export function platformLimitConfiguration(platform: string, actor?: string): LimitConfiguration {
  const normalized = normalizedRateLimitPlatform(platform);
  if (normalized === "instagram" && isCommentActor(actor)) {
    return configuredLimit(
      { concurrency: 2, minimumIntervalMs: DEFAULT_LIMITS.instagram.minimumIntervalMs },
      2,
      "ENGINE_INSTAGRAM_COMMENT_CONCURRENCY",
      "ENGINE_INSTAGRAM_COMMENT_MIN_INTERVAL_MS",
      "ENGINE_INSTAGRAM_MIN_INTERVAL_MS",
    );
  }
  if (normalized === "tiktok" && isCommentActor(actor)) {
    return configuredLimit(
      { concurrency: 3, minimumIntervalMs: DEFAULT_LIMITS.tiktok.minimumIntervalMs },
      3,
      "ENGINE_TIKTOK_COMMENT_CONCURRENCY",
      "ENGINE_TIKTOK_COMMENT_MIN_INTERVAL_MS",
      "ENGINE_TIKTOK_MIN_INTERVAL_MS",
    );
  }
  const prefix = `ENGINE_${normalized.toUpperCase()}`;
  return configuredLimit(
    DEFAULT_LIMITS[normalized],
    MAX_CONCURRENCY[normalized],
    `${prefix}_CONCURRENCY`,
    `${prefix}_MIN_INTERVAL_MS`,
  );
}

export function platformQueueConcurrency(platform: string): number {
  const normalized = normalizedRateLimitPlatform(platform);
  if (normalized !== "instagram" && normalized !== "tiktok") {
    return platformLimitConfiguration(normalized).concurrency;
  }
  return Math.max(
    platformLimitConfiguration(normalized).concurrency,
    platformLimitConfiguration(
      normalized,
      normalized === "instagram" ? "post_comments_only" : "video_comments",
    ).concurrency,
  );
}

@Injectable()
export class PlatformRateLimiterService implements OnModuleDestroy {
  private readonly logger = new Logger(PlatformRateLimiterService.name);
  private readonly states = new Map<RateLimitScope, PlatformState>();
  private shuttingDown = false;

  run<T>(platform: string, operation: () => Promise<T>, actor?: string): Promise<T> {
    if (this.shuttingDown)
      return Promise.reject(new Error("Platform rate limiter is shutting down"));
    const normalized = normalizedRateLimitPlatform(platform);
    const scope: RateLimitScope = isCommentActor(actor)
      ? normalized === "instagram"
        ? "instagram-comments"
        : normalized === "tiktok"
          ? "tiktok-comments"
          : normalized
      : normalized;
    const state = this.state(scope);
    return new Promise<T>((resolve, reject) => {
      state.queue.push({ operation, resolve, reject } as WaitingOperation);
      this.pump(scope);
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

  private state(scope: RateLimitScope): PlatformState {
    const existing = this.states.get(scope);
    if (existing) return existing;
    const created: PlatformState = { active: 0, lastStartedAt: 0, queue: [], timer: undefined };
    this.states.set(scope, created);
    return created;
  }

  private pump(scope: RateLimitScope): void {
    if (this.shuttingDown) return;
    const state = this.state(scope);
    const configuration =
      scope === "instagram-comments"
        ? platformLimitConfiguration("instagram", "post_comments_only")
        : scope === "tiktok-comments"
          ? platformLimitConfiguration("tiktok", "video_comments")
          : platformLimitConfiguration(scope);
    if (state.active >= configuration.concurrency || state.queue.length === 0) return;

    const waitMs = Math.max(0, state.lastStartedAt + configuration.minimumIntervalMs - Date.now());
    if (waitMs > 0) {
      if (!state.timer) {
        state.timer = setTimeout(() => {
          state.timer = undefined;
          this.pump(scope);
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
      `${scope} token diberikan (${state.active}/${configuration.concurrency} aktif, ${state.queue.length} menunggu)`,
    );
    void waiting
      .operation()
      .then(waiting.resolve, waiting.reject)
      .finally(() => {
        state.active = Math.max(0, state.active - 1);
        this.pump(scope);
      });

    // A platform with concurrency > 1 may start another operation once its own
    // minimum start interval has elapsed, without blocking another platform.
    this.pump(scope);
  }
}
