import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import Redis from "ioredis";
import { randomUUID } from "node:crypto";
import { normalizedRateLimitPlatform } from "./platform-rate-limiter.service";

type GatePlatform = "instagram" | "tiktok" | "twitter" | "news" | "legacy";

interface PendingExecution {
  platform: GatePlatform;
  priority: number;
  sequence: number;
  operation: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}

const PLATFORM_ORDER: readonly GatePlatform[] = [
  "instagram",
  "tiktok",
  "twitter",
  "news",
  "legacy",
];

/**
 * One global execution slot for platform engines.
 *
 * RabbitMQ queues remain separated per platform so durable delivery and each
 * platform's own rate limiter keep working.  This gate is the final arbiter:
 * highest job priority runs first, then the stable platform order, then FIFO.
 * It prevents two scraper engines from doing work at the same time even when
 * their messages originate from different scheduled or interactive runs.
 */
@Injectable()
export class EngineExecutionGateService implements OnModuleDestroy {
  private readonly logger = new Logger(EngineExecutionGateService.name);
  private readonly enabled = process.env.ENGINE_GLOBAL_SERIAL_EXECUTION?.toLowerCase() !== "false";
  private readonly distributedEnabled =
    process.env.NODE_ENV !== "test" &&
    process.env.ENGINE_DISTRIBUTED_EXECUTION_LOCK?.toLowerCase() !== "false";
  private readonly lockKey = process.env.ENGINE_EXECUTION_LOCK_KEY ?? "sios:engine:execution";
  private readonly lockTtlMs = this.configuredLockTtl();
  private readonly redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6380", {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  private readonly pending: PendingExecution[] = [];
  private running = false;
  private sequence = 0;
  private shuttingDown = false;

  constructor() {
    this.redis.on("error", () => undefined);
  }

  onModuleDestroy(): void {
    this.shuttingDown = true;
    this.redis.disconnect();
  }

  run<T>(platform: string, priority: number, operation: () => Promise<T>): Promise<T> {
    if (!this.enabled) return operation();

    return new Promise<T>((resolve, reject) => {
      this.pending.push({
        platform: normalizedRateLimitPlatform(platform),
        priority: this.normalizePriority(priority),
        sequence: this.sequence++,
        operation,
        resolve: (value) => resolve(value as T),
        reject,
      });
      this.pending.sort((left, right) => this.compare(left, right));
      void this.drain();
    });
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    const next = this.pending.shift();
    if (!next) return;

    this.running = true;
    this.logger.log(
      `Engine turn started (${next.platform}, priority ${next.priority}, waiting ${this.pending.length})`,
    );
    try {
      next.resolve(await this.withDistributedLease(next.operation));
    } catch (error) {
      next.reject(error);
    } finally {
      this.running = false;
      void this.drain();
    }
  }

  private compare(left: PendingExecution, right: PendingExecution): number {
    if (left.priority !== right.priority) return right.priority - left.priority;
    const platformDifference =
      PLATFORM_ORDER.indexOf(left.platform) - PLATFORM_ORDER.indexOf(right.platform);
    return platformDifference || left.sequence - right.sequence;
  }

  private normalizePriority(value: number): number {
    return Number.isFinite(value) ? Math.min(Math.max(Math.trunc(value), 1), 5) : 3;
  }

  private async withDistributedLease<T>(operation: () => Promise<T>): Promise<T> {
    if (!this.distributedEnabled) return operation();

    const token = randomUUID();
    await this.acquireLease(token);
    let leaseLost = false;
    const renewal = setInterval(
      () => {
        void this.renewLease(token).then((renewed) => {
          if (!renewed) leaseLost = true;
        });
      },
      Math.max(2_000, Math.floor(this.lockTtlMs / 3)),
    );
    renewal.unref();

    try {
      const result = await operation();
      if (leaseLost) {
        this.logger.warn("Distributed engine lease was lost while the job was running");
      }
      return result;
    } finally {
      clearInterval(renewal);
      await this.releaseLease(token);
    }
  }

  private async acquireLease(token: string): Promise<void> {
    let loggedUnavailable = false;
    while (!this.shuttingDown) {
      try {
        await this.ensureRedis();
        const acquired = await this.redis.set(this.lockKey, token, "PX", this.lockTtlMs, "NX");
        if (acquired === "OK") return;
        loggedUnavailable = false;
      } catch (error) {
        if (!loggedUnavailable) {
          this.logger.warn(
            `Distributed engine gate menunggu Redis: ${
              error instanceof Error ? error.message : "unknown error"
            }`,
          );
          loggedUnavailable = true;
        }
      }
      await this.delay(750);
    }
    throw new Error("Engine execution gate stopped before acquiring its distributed lease");
  }

  private async renewLease(token: string): Promise<boolean> {
    try {
      const renewed = await this.redis.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end",
        1,
        this.lockKey,
        token,
        String(this.lockTtlMs),
      );
      return Number(renewed) === 1;
    } catch (error) {
      this.logger.warn(
        `Distributed engine lease renewal gagal: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
      return false;
    }
  }

  private async releaseLease(token: string): Promise<void> {
    try {
      await this.redis.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        1,
        this.lockKey,
        token,
      );
    } catch (error) {
      this.logger.warn(
        `Distributed engine lease release gagal: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }
  }

  private async ensureRedis(): Promise<void> {
    if (this.redis.status === "wait") await this.redis.connect();
    await this.redis.ping();
  }

  private configuredLockTtl(): number {
    const configured = Number(process.env.ENGINE_EXECUTION_LOCK_TTL_MS ?? 60_000);
    return Number.isFinite(configured) ? Math.max(15_000, Math.trunc(configured)) : 60_000;
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
}
