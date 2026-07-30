import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  ServiceUnavailableException,
} from "@nestjs/common";
import { connect, type ChannelModel, type ConfirmChannel, type ConsumeMessage } from "amqplib";
import { EngineJobProcessor, type EngineQueueMessage } from "./engine-job.processor";

@Injectable()
export class EngineQueueService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(EngineQueueService.name);
  private readonly queue = process.env.RABBITMQ_ENGINE_QUEUE ?? "sios.engine.jobs";
  private connection: ChannelModel | undefined;
  private channel: ConfirmChannel | undefined;
  private connecting: Promise<ConfirmChannel> | undefined;
  private consumerStarted = false;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private shuttingDown = false;

  constructor(private readonly processor: EngineJobProcessor) {}

  onApplicationBootstrap(): void {
    void this.startConsumer();
  }

  async publish(message: EngineQueueMessage, priority = 3): Promise<void> {
    const channel = await this.ensureChannel();
    const accepted = channel.sendToQueue(this.queue, Buffer.from(JSON.stringify(message)), {
      persistent: true,
      contentType: "application/json",
      priority: Math.min(Math.max(priority, 1), 5),
    });
    if (!accepted) {
      throw new ServiceUnavailableException("Engine queue is saturated");
    }
    await channel.waitForConfirms();
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    await this.channel?.close().catch(() => undefined);
    await this.connection?.close().catch(() => undefined);
  }

  private async startConsumer(): Promise<void> {
    try {
      const channel = await this.ensureChannel();
      if (this.consumerStarted) return;
      this.consumerStarted = true;
      await channel.consume(this.queue, (message) => void this.consume(channel, message), {
        noAck: false,
      });
      this.logger.log(
        `Engine queue consumer ready (${this.queue}, concurrency ${this.prefetchCount()})`,
      );
    } catch (error) {
      this.logger.warn(
        `Engine queue consumer unavailable: ${error instanceof Error ? error.message : "unknown error"}`,
      );
      this.scheduleReconnect();
    }
  }

  private async consume(channel: ConfirmChannel, message: ConsumeMessage | null): Promise<void> {
    if (!message) return;
    try {
      const payload = JSON.parse(message.content.toString("utf8")) as EngineQueueMessage;
      await this.processor.process(payload);
      this.safeAck(channel, message);
    } catch (error) {
      this.logger.error(
        `Engine queue message failed: ${error instanceof Error ? error.message : "unknown error"}`,
      );
      this.safeNack(channel, message);
    }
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

  private safeNack(channel: ConfirmChannel, message: ConsumeMessage): void {
    try {
      channel.nack(message, false, false);
    } catch (error) {
      this.logger.warn(
        `Engine queue rejection skipped after channel closure: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }
  }

  private async ensureChannel(): Promise<ConfirmChannel> {
    if (this.channel) return this.channel;
    if (this.connecting) return this.connecting;

    this.connecting = this.connectChannel();
    try {
      return await this.connecting;
    } catch {
      throw new ServiceUnavailableException("RabbitMQ engine queue is unavailable");
    } finally {
      this.connecting = undefined;
    }
  }

  private async connectChannel(): Promise<ConfirmChannel> {
    this.connection = await connect(process.env.RABBITMQ_URL ?? "amqp://sios:sios@127.0.0.1:5673");
    this.connection.on("close", () => this.handleDisconnect());
    this.connection.on("error", () => undefined);
    this.channel = await this.connection.createConfirmChannel();
    await this.channel.assertQueue(this.queue, {
      durable: true,
      maxPriority: 5,
    });
    await this.channel.prefetch(this.prefetchCount());
    return this.channel;
  }

  private handleDisconnect(): void {
    this.channel = undefined;
    this.connection = undefined;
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
    const configured = Number(process.env.ENGINE_QUEUE_CONCURRENCY ?? 1);
    return Number.isInteger(configured) && configured > 0 ? Math.min(configured, 32) : 1;
  }
}
