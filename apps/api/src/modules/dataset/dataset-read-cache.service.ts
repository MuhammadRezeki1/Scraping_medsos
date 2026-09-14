import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import Redis from "ioredis";

/**
 * Best-effort cache for Dataset Center read models. It uses a dedicated Redis
 * connection and namespace, so cache availability cannot block collectors,
 * engine gates, sessions, or AI queues.
 */
@Injectable()
export class DatasetReadCacheService implements OnModuleDestroy {
  private readonly logger = new Logger(DatasetReadCacheService.name);
  private readonly redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6380", {
    lazyConnect: true,
    connectTimeout: 750,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: () => null,
  });
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private unavailableLogged = false;

  constructor() {
    this.redis.on("error", () => undefined);
  }

  async remember<T>(
    workspaceId: string,
    key: string,
    ttlSeconds: number,
    loader: () => Promise<T>,
  ): Promise<T> {
    const generation = await this.generation(workspaceId);
    const cacheKey = `${workspaceId}:g${generation}:${key}`;
    const cached = await this.read<T>(cacheKey);
    if (cached !== undefined) return cached;

    const existing = this.inFlight.get(cacheKey) as Promise<T> | undefined;
    if (existing) return existing;

    const request = loader()
      .then(async (value) => {
        await this.write(cacheKey, value, ttlSeconds);
        return value;
      })
      .finally(() => this.inFlight.delete(cacheKey));
    this.inFlight.set(cacheKey, request);
    return request;
  }

  async invalidateWorkspace(workspaceId: string): Promise<void> {
    try {
      if (!(await this.ready())) return;
      await this.redis.incr(this.namespaced(`${workspaceId}:generation`));
    } catch (error) {
      this.logUnavailable(error);
    }
  }

  onModuleDestroy(): void {
    this.redis.disconnect();
  }

  private async generation(workspaceId: string): Promise<string> {
    try {
      if (!(await this.ready())) return "0";
      return (await this.redis.get(this.namespaced(`${workspaceId}:generation`))) ?? "0";
    } catch (error) {
      this.logUnavailable(error);
      return "0";
    }
  }

  private async read<T>(key: string): Promise<T | undefined> {
    try {
      if (!(await this.ready())) return undefined;
      const value = await this.redis.get(this.namespaced(key));
      return value === null ? undefined : (JSON.parse(value) as T);
    } catch (error) {
      this.logUnavailable(error);
      return undefined;
    }
  }

  private async write(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    try {
      if (!(await this.ready())) return;
      await this.redis.set(
        this.namespaced(key),
        JSON.stringify(value),
        "EX",
        Math.max(1, Math.trunc(ttlSeconds)),
      );
    } catch (error) {
      this.logUnavailable(error);
    }
  }

  private async ready(): Promise<boolean> {
    if (this.redis.status === "ready") return true;
    if (this.redis.status === "wait") {
      await this.redis.connect();
      return true;
    }
    return false;
  }

  private namespaced(key: string): string {
    return `sios:dataset:view:v1:${key}`;
  }

  private logUnavailable(error: unknown): void {
    if (this.unavailableLogged) return;
    this.unavailableLogged = true;
    this.logger.warn(
      `Dataset read cache unavailable; PostgreSQL fallback remains active: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}
