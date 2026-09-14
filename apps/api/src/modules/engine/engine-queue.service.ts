import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  ServiceUnavailableException,
} from "@nestjs/common";
import { connect, type ChannelModel, type ConfirmChannel, type ConsumeMessage } from "amqplib";
import { EngineJobProcessor, type EngineQueueMessage } from "./engine-job.processor";
import { EngineExecutionGateService } from "./engine-execution-gate.service";
import { EngineRepository } from "./engine.repository";
import {
  normalizedRateLimitPlatform,
  platformQueueConcurrency,
  PlatformRateLimiterService,
} from "./platform-rate-limiter.service";

type QueuePlatform = "instagram" | "tiktok" | "twitter" | "news" | "legacy";

@Injectable()
export class EngineQueueService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(EngineQueueService.name);
  private readonly baseQueue = process.env.RABBITMQ_ENGINE_QUEUE ?? "sios.engine.jobs";
  private connection: ChannelModel | undefined;
  private publishChannel: ConfirmChannel | undefined;
  private readonly consumerChannels = new Map<QueuePlatform, ConfirmChannel>();
  private connecting: Promise<void> | undefined;
  private consumerStarted = false;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private shuttingDown = false;
  private readonly processingJobIds = new Set<string>();

  constructor(
    private readonly processor: EngineJobProcessor,
    private readonly repository: EngineRepository,
    private readonly rateLimiter: PlatformRateLimiterService,
    private readonly executionGate: EngineExecutionGateService,
  ) {}

  onApplicationBootstrap(): void {
    void this.startConsumers();
  }

  async publish(message: EngineQueueMessage, priority = 3): Promise<void> {
    const channel = await this.ensurePublishChannel();
    const queue = this.queueFor(message.platform);
    const accepted = channel.sendToQueue(queue, Buffer.from(JSON.stringify(message)), {
      persistent: true,
      contentType: "application/json",
      priority: Math.min(Math.max(priority, 1), 5),
    });
    if (!accepted) throw new ServiceUnavailableException(`${queue} is saturated`);
    await channel.waitForConfirms();
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    for (const channel of this.consumerChannels.values()) {
      await channel.close().catch(() => undefined);
    }
    this.consumerChannels.clear();
    await this.publishChannel?.close().catch(() => undefined);
    await this.connection?.close().catch(() => undefined);
  }

  private async startConsumers(): Promise<void> {
    try {
      await this.ensureConnection();
      if (this.consumerStarted) return;
      this.consumerStarted = true;
      for (const platform of this.queuePlatforms()) {
        await this.startPlatformConsumer(platform);
      }
      await this.recoverQueuedJobs();
    } catch (error) {
      this.consumerStarted = false;
      await this.closeConsumerChannels();
      this.logger.warn(
        `Engine queue consumers unavailable: ${error instanceof Error ? error.message : "unknown error"}`,
      );
      this.scheduleReconnect();
    }
  }

  private async startPlatformConsumer(platform: QueuePlatform): Promise<void> {
    if (!this.connection) throw new Error("RabbitMQ connection is unavailable");
    const channel = await this.connection.createConfirmChannel();
    this.consumerChannels.set(platform, channel);
    try {
      const queue = this.queueName(platform);
      const concurrency = platformQueueConcurrency(platform);
      await channel.assertQueue(queue, { durable: true, maxPriority: 5 });
      await channel.prefetch(concurrency);
      await channel.consume(queue, (message) => void this.consume(platform, channel, message), {
        noAck: false,
      });
      this.logger.log(`Engine consumer ready (${queue}, concurrency ${concurrency})`);
    } catch (error) {
      this.consumerChannels.delete(platform);
      await channel.close().catch(() => undefined);
      throw error;
    }
  }

  private async recoverQueuedJobs(): Promise<void> {
    const jobs = await this.repository.queuedJobsForRecovery();
    let recovered = 0;
    for (const job of jobs) {
      const input = this.record(job.input);
      const actor = typeof input.actor === "string" ? input.actor : null;
      const mode = input.mode === "sync" || input.mode === "async" ? input.mode : null;
      const params = this.record(input.params);
      if (!actor || !mode) {
        this.logger.warn(`Queued engine job ${job.id} cannot be recovered: invalid input`);
        continue;
      }
      await this.publish(
        {
          registryJobId: job.id,
          workspaceId: job.workspaceId,
          userId: job.investigation.createdBy,
          platform: job.engine.platform,
          request: { actor, mode, params },
        },
        this.priority(input.priority),
      );
      recovered += 1;
    }
    if (recovered > 0) this.logger.log(`Recovered ${recovered} persisted queued engine job(s)`);
  }

  private async consume(
    queuePlatform: QueuePlatform,
    channel: ConfirmChannel,
    message: ConsumeMessage | null,
  ): Promise<void> {
    if (!message) return;
    let payload: EngineQueueMessage | undefined;
    let claimedJobId: string | undefined;
    try {
      payload = JSON.parse(message.content.toString("utf8")) as EngineQueueMessage;
      if (this.processingJobIds.has(payload.registryJobId)) {
        this.logger.warn(
          `Pesan duplikat engine job ${payload.registryJobId} diabaikan; job yang sama masih diproses`,
        );
        this.safeAck(channel, message);
        return;
      }
      this.processingJobIds.add(payload.registryJobId);
      claimedJobId = payload.registryJobId;
      const actualPlatform = normalizedRateLimitPlatform(payload.platform);
      if (queuePlatform !== "legacy" && actualPlatform !== queuePlatform) {
        throw new Error(
          `Engine message platform ${payload.platform} masuk ke antrean ${queuePlatform}`,
        );
      }
      await this.executionGate.run(
        payload.platform,
        this.priority(message.properties.priority),
        () =>
          this.rateLimiter.run(
            payload!.platform,
            () => this.processor.process(payload!),
            payload!.request.actor,
          ),
      );
      this.safeAck(channel, message);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "unknown error";
      this.logger.error(`Engine queue message failed: ${detail}`);
      if (payload) {
        const persisted = await this.repository.getJob(payload.registryJobId).catch(() => null);
        const neverStarted =
          persisted?.status === "QUEUED" && !persisted.externalJobId && !persisted.startedAt;
        if (neverStarted && !message.fields.redelivered) {
          this.logger.warn(
            `Engine job ${payload.registryJobId} gagal sebelum mulai; pesan dikembalikan satu kali ke antrean`,
          );
          this.safeNack(channel, message, true);
          return;
        }
        if (neverStarted) {
          await this.repository
            .markJobFailed(
              payload.registryJobId,
              `Engine gagal dimulai setelah retry antrean: ${detail}`,
            )
            .catch(() => undefined);
        }
      }
      this.safeNack(channel, message, false);
    } finally {
      if (claimedJobId) this.processingJobIds.delete(claimedJobId);
    }
  }

  private async closeConsumerChannels(): Promise<void> {
    const channels = [...this.consumerChannels.values()];
    this.consumerChannels.clear();
    await Promise.all(channels.map((channel) => channel.close().catch(() => undefined)));
  }

  private safeAck(channel: ConfirmChannel, message: ConsumeMessage): void {
    try {
      channel.ack(message);
    } catch (error) {
      this.logger.warn(
        `Engine queue acknowledgement skipped after channel closure: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }
  }

  private safeNack(channel: ConfirmChannel, message: ConsumeMessage, requeue: boolean): void {
    try {
      channel.nack(message, false, requeue);
    } catch (error) {
      this.logger.warn(
        `Engine queue rejection skipped after channel closure: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }
  }

  private async ensurePublishChannel(): Promise<ConfirmChannel> {
    await this.ensureConnection();
    if (!this.publishChannel) throw new ServiceUnavailableException("RabbitMQ is unavailable");
    return this.publishChannel;
  }

  private async ensureConnection(): Promise<void> {
    if (this.connection && this.publishChannel) return;
    if (this.connecting) return this.connecting;
    this.connecting = this.connectConnection();
    try {
      await this.connecting;
    } catch {
      throw new ServiceUnavailableException("RabbitMQ engine queues are unavailable");
    } finally {
      this.connecting = undefined;
    }
  }

  private async connectConnection(): Promise<void> {
    const connection = await connect(process.env.RABBITMQ_URL ?? "amqp://sios:sios@127.0.0.1:5673");
    connection.on("close", () => this.handleDisconnect());
    connection.on("error", () => undefined);
    const publishChannel = await connection.createConfirmChannel();
    for (const platform of this.queuePlatforms()) {
      await publishChannel.assertQueue(this.queueName(platform), { durable: true, maxPriority: 5 });
    }
    this.connection = connection;
    this.publishChannel = publishChannel;
  }

  private handleDisconnect(): void {
    this.publishChannel = undefined;
    this.connection = undefined;
    this.consumerChannels.clear();
    this.consumerStarted = false;
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.shuttingDown || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.startConsumers();
    }, 5_000);
    this.reconnectTimer.unref();
  }

  private queueFor(platform: string): string {
    return this.queueName(normalizedRateLimitPlatform(platform));
  }

  private queueName(platform: QueuePlatform): string {
    return platform === "legacy" ? this.baseQueue : `${this.baseQueue}.${platform}`;
  }

  private queuePlatforms(): QueuePlatform[] {
    // Keep consuming the old queue during migration so messages published by an
    // older API process are drained safely rather than abandoned.
    return ["instagram", "tiktok", "twitter", "news", "legacy"];
  }

  private record(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private priority(value: unknown): number {
    const number = typeof value === "number" ? value : Number(value);
    return Number.isFinite(number) ? Math.min(Math.max(Math.trunc(number), 1), 5) : 3;
  }
}
