import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import Redis from "ioredis";

/**
 * Best-effort cache for scheduler read models.
 *
 * This connection is deliberately isolated from queue locks and engine gates.
 * A cache outage must never block scheduler commands, engine work, AI routing,
 * or the PostgreSQL-backed response path.
 */
@Injectable()
export class SchedulerReadCacheService implements OnModuleDestroy {
  private readonly logger = new Logger(SchedulerReadCacheService.name);
  private readonly redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6380", {
    lazyConnect: true,
    connectTimeout: 750,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: () => null,
  });
  private unavailableLogged = false;

  constructor() {
    this.redis.on("error", () => undefined);
  }

  async remember<T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
    const cached = await this.read<T>(key);
    if (cached !== undefined) return cached;

    const value = await loader();
    await this.write(key, value, ttlSeconds);
    return value;
  }

  onModuleDestroy(): void {
    this.redis.disconnect();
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
    return `sios:scheduler:view:v1:${key}`;
  }

  private logUnavailable(error: unknown): void {
    if (this.unavailableLogged) return;
    this.unavailableLogged = true;
    this.logger.warn(
      `Scheduler read cache unavailable; PostgreSQL fallback remains active: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}
