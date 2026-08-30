import {
  ConflictException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  ServiceUnavailableException,
} from "@nestjs/common";
import { connect, type Channel, type ChannelModel, type ConsumeMessage } from "amqplib";
import Redis from "ioredis";
import { randomUUID } from "node:crypto";
import { SchedulerJobProcessor, type SchedulerQueueMessage } from "./scheduler-job.processor";
import { SchedulerRepository } from "./scheduler.repository";

@Injectable()
export class QueueInfrastructureService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(QueueInfrastructureService.name);
  private readonly redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6380", {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  private rabbitConnection: ChannelModel | undefined;
  private rabbitChannel: Channel | undefined;
  private consumerStarted = false;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private shuttingDown = false;
  private recoveredPersistedQueue = false;

  constructor(
    private readonly processor: SchedulerJobProcessor,
    private readonly repository: SchedulerRepository,
  ) {}

  onApplicationBootstrap(): void {
    void this.startConsumer();
  }

  async withLock<T>(key: string, operation: () => Promise<T>, ttlMs = 30_000): Promise<T> {
    await this.ensureRedis();
    const token = randomUUID();
    const acquired = await this.redis.set(key, token, "PX", ttlMs, "NX");
    if (acquired !== "OK") {
      throw new ConflictException("Scheduler operation is already in progress");
    }
    try {
      return await operation();
    } finally {
      await this.redis.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        1,
        key,
        token,
      );
    }
  }

  async publish(payload: unknown, priority: number): Promise<void> {
    const channel = await this.ensureRabbit();
    const queue = process.env.RABBITMQ_SCHEDULER_QUEUE ?? "sios.scheduler.jobs";
    await channel.assertQueue(queue, {
      durable: true,
      maxPriority: 5,
    });
    const accepted = channel.sendToQueue(queue, Buffer.from(JSON.stringify(payload)), {
      persistent: true,
      priority,
    });
    if (!accepted) {
      throw new ServiceUnavailableException("RabbitMQ scheduler queue is saturated");
    }
  }

  async status() {
    const channel = await this.ensureRabbit();
    const queue = process.env.RABBITMQ_SCHEDULER_QUEUE ?? "sios.scheduler.jobs";
    const state = await channel.checkQueue(queue);
    return {
      adapter: "rabbitmq",
      connected: true,
      queue,
      messageCount: state.messageCount,
      consumerCount: state.consumerCount,
      concurrency: this.prefetchCount(),
    };
  }

  async applyConcurrency(concurrency: number): Promise<void> {
    const requested = Math.min(32, Math.max(1, Math.trunc(concurrency)));
    if (this.rabbitChannel) await this.rabbitChannel.prefetch(1);
    this.logger.log(
      `Scheduler queue concurrency requested ${requested}; mission execution remains serialized at 1`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    await this.rabbitChannel?.close().catch(() => undefined);
    await this.rabbitConnection?.close().catch(() => undefined);
    this.redis.disconnect();
  }

  private async ensureRedis(): Promise<void> {
    try {
      if (this.redis.status === "wait") await this.redis.connect();
      await this.redis.ping();
    } catch {
      throw new ServiceUnavailableException("Redis distributed lock service is unavailable");
    }
  }

  private async ensureRabbit(): Promise<Channel> {
    if (this.rabbitChannel) return this.rabbitChannel;
    try {
      this.rabbitConnection = await connect(
        process.env.RABBITMQ_URL ?? "amqp://sios:sios@127.0.0.1:5673",
      );
      this.rabbitConnection.on("close", () => this.handleDisconnect());
      this.rabbitConnection.on("error", () => undefined);
      this.rabbitChannel = await this.rabbitConnection.createChannel();
      await this.rabbitChannel.prefetch(this.prefetchCount());
      return this.rabbitChannel;
    } catch {
      throw new ServiceUnavailableException("RabbitMQ is unavailable");
    }
  }

  private async startConsumer(): Promise<void> {
    try {
      const channel = await this.ensureRabbit();
      if (this.consumerStarted) return;
      const queue = process.env.RABBITMQ_SCHEDULER_QUEUE ?? "sios.scheduler.jobs";
      await channel.assertQueue(queue, { durable: true, maxPriority: 5 });
      await channel.consume(queue, (message) => void this.consume(channel, message), {
        noAck: false,
      });
      this.consumerStarted = true;
      this.logger.log(
        `Scheduler queue consumer ready (${queue}, concurrency ${this.prefetchCount()})`,
      );
      await this.recoverPersistedQueue();
    } catch (error) {
      this.logger.warn(
        `Scheduler queue consumer unavailable: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
      this.scheduleReconnect();
    }
  }

  private async recoverPersistedQueue(): Promise<void> {
    if (this.recoveredPersistedQueue) return;
    const items = await this.repository.recoverableQueueItems();
    this.recoveredPersistedQueue = true;
    let recovered = 0;
    for (const item of items) {
      const execution = item.scheduler.executions[0];
      if (!execution) continue;
      const payload =
        item.payload && typeof item.payload === "object" && !Array.isArray(item.payload)
          ? item.payload
          : {};
      await this.publish(
        {
          ...payload,
          queueId: item.id,
          executionId: execution.id,
          correlationId: execution.correlationId ?? `mission-${execution.id}`,
        },
        this.priorityValue(item.priority),
      );
      recovered += 1;
    }
    if (recovered > 0) {
      this.logger.log(`Recovered ${recovered} persisted scheduler mission(s) after restart`);
    }
  }

  private priorityValue(priority: string): number {
    if (priority === "HIGHEST") return 5;
    if (priority === "HIGH") return 4;
    if (priority === "LOW") return 2;
    if (priority === "LOWEST") return 1;
    return 3;
  }

  private async consume(channel: Channel, message: ConsumeMessage | null): Promise<void> {
    if (!message) return;
    try {
      const payload = JSON.parse(message.content.toString("utf8")) as SchedulerQueueMessage;
      await this.withExecutionLease(async () => {
        await this.waitForQueuePermission(payload.workspaceId);
        await this.processor.process(payload);
      });
      this.safeAck(channel, message);
    } catch (error) {
      this.logger.error(
        `Scheduler queue message failed: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
      this.safeNack(channel, message);
    }
  }

  private async withExecutionLease<T>(operation: () => Promise<T>): Promise<T> {
    const key = "sios:scheduler:mission-execution";
    const token = randomUUID();
    const ttlMs = 60_000;
    let acquired = false;
    while (!this.shuttingDown) {
      await this.ensureRedis();
      acquired = (await this.redis.set(key, token, "PX", ttlMs, "NX")) === "OK";
      if (acquired) break;
      await this.delay(750);
    }
    if (!acquired) {
      throw new ServiceUnavailableException(
        "Scheduler queue stopped before mission lease acquired",
      );
    }

    const renewal = setInterval(
      () => {
        void this.redis
          .eval(
            "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end",
            1,
            key,
            token,
            String(ttlMs),
          )
          .catch(() => undefined);
      },
      Math.floor(ttlMs / 3),
    );
    renewal.unref();

    try {
      return await operation();
    } finally {
      clearInterval(renewal);
      await this.redis
        .eval(
          "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
          1,
          key,
          token,
        )
        .catch(() => undefined);
    }
  }

  private async waitForQueuePermission(workspaceId: string): Promise<void> {
    for (;;) {
      if (this.shuttingDown)
        throw new ServiceUnavailableException("Scheduler queue is shutting down");
      const setting = await this.repository.queuePolicy(workspaceId);
      const policy = this.record(setting?.value);
      if (policy.paused === true) {
        await this.delay(2_000);
        continue;
      }
      const limit = this.safeInteger(policy.rateLimitPerMinute, 30, 1, 1_000);
      await this.ensureRedis();
      const minute = Math.floor(Date.now() / 60_000);
      const key = `system-workload:rate:${workspaceId}:${minute}`;
      const used = await this.redis.incr(key);
      if (used === 1) await this.redis.expire(key, 120);
      if (used <= limit) return;
      await this.delay(Math.max(1_000, 60_000 - (Date.now() % 60_000)));
    }
  }

  private record(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private safeInteger(value: unknown, fallback: number, minimum: number, maximum: number): number {
    const parsed = Number(value);
    return Number.isInteger(parsed) ? Math.min(maximum, Math.max(minimum, parsed)) : fallback;
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  private safeAck(channel: Channel, message: ConsumeMessage): void {
    try {
      channel.ack(message);
    } catch (error) {
      this.logger.warn(
        `Scheduler queue acknowledgement skipped after channel closure: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }
  }

  private safeNack(channel: Channel, message: ConsumeMessage): void {
    try {
      channel.nack(message, false, false);
    } catch (error) {
      this.logger.warn(
        `Scheduler queue rejection skipped after channel closure: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }
  }

  private handleDisconnect(): void {
    this.rabbitChannel = undefined;
    this.rabbitConnection = undefined;
    this.consumerStarted = false;
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.shuttingDown || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.startConsumer();
    }, 5_000);
    this.reconnectTimer.unref();
  }

  private prefetchCount(): number {
    return 1;
  }
}
