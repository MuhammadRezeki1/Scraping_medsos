import { Injectable, Logger } from "@nestjs/common";
import { JobStatus, type Prisma } from "@prisma/client";
import type { CrawlRequest, EngineJobStatus } from "@sios/engine-contracts";
import { AlertService } from "../alert/alert.service";
import { AuditService } from "../audit/audit.service";
import { classifyEngineFailure } from "./engine-failure";
import { EngineOrchestratorClient } from "./engine-orchestrator.client";
import { engineResultRecords, normalizeEngineResult } from "./engine-result-normalizer";
import { EngineRepository } from "./engine.repository";
import { EngineRuntimeService } from "./engine-runtime.service";

export interface EngineQueueMessage {
  registryJobId: string;
  workspaceId: string;
  userId: string;
  platform: string;
  request: CrawlRequest;
}

@Injectable()
export class EngineJobProcessor {
  private readonly logger = new Logger(EngineJobProcessor.name);
  private readonly platformTails = new Map<string, Promise<void>>();

  constructor(
    private readonly repository: EngineRepository,
    private readonly orchestrator: EngineOrchestratorClient,
    private readonly audit: AuditService,
    private readonly alerts: AlertService,
    private readonly runtime?: EngineRuntimeService,
  ) {}

  async process(message: EngineQueueMessage): Promise<void> {
    const previous = this.platformTails.get(message.platform) ?? Promise.resolve();
    let release: () => void = () => {};
    const ownTurn = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.catch(() => undefined).then(() => ownTurn);
    this.platformTails.set(message.platform, tail);

    await previous.catch(() => undefined);
    try {
      const current = await this.repository.getJob(message.registryJobId);
      if (
        !current ||
        this.isTerminal(current.status) ||
        (current.schedulerExecution && this.isTerminal(current.schedulerExecution.status))
      ) {
        return;
      }
      await this.cooldown(message.platform);
      if (this.runtime) {
        await this.runtime.withEngine(message.platform, "queued-job", () =>
          this.processJob(message),
        );
      } else {
        await this.processJob(message);
      }
    } finally {
      release();
      if (this.platformTails.get(message.platform) === tail) {
        this.platformTails.delete(message.platform);
      }
    }
  }

  private async processJob(message: EngineQueueMessage): Promise<void> {
    const current = await this.repository.getJob(message.registryJobId);
    if (
      !current ||
      this.isTerminal(current.status) ||
      (current.schedulerExecution && this.isTerminal(current.schedulerExecution.status))
    ) {
      return;
    }

    await this.repository.updateJob(current.id, {
      status: JobStatus.RUNNING,
      startedAt: current.startedAt ?? new Date(),
    });

    try {
      // RabbitMQ can redeliver an unacked message after an API restart. Resume
      // the persisted upstream job instead of creating another scraper job.
      let result = current.externalJobId
        ? await this.orchestrator.status(message.platform, current.externalJobId)
        : await this.dispatchWithRetry(message);
      let status = this.toJobStatus(result.status);
      await this.repository.updateJob(current.id, {
        externalJobId: result.jobId,
        status,
        output: result as unknown as Prisma.InputJsonValue,
        ...(result.errorMessage ? { errorMessage: result.errorMessage } : {}),
        ...(status === JobStatus.COMPLETED ||
        status === JobStatus.FAILED ||
        status === JobStatus.CANCELLED
          ? { finishedAt: new Date() }
          : {}),
      });
      if (
        status === JobStatus.QUEUED ||
        status === JobStatus.RUNNING ||
        status === JobStatus.RETRYING
      ) {
        result = await this.waitForTerminal(message, current.id, result);
        status = this.toJobStatus(result.status);
      }

      if ((await this.repository.getJob(current.id))?.status === JobStatus.CANCELLED) return;

      let output: Prisma.InputJsonValue = result as unknown as Prisma.InputJsonValue;
      if (status === JobStatus.COMPLETED) {
        const payload = await this.fetchResultWithRetry(message.platform, result.jobId);
        output = normalizeEngineResult(payload, current.input) as Prisma.InputJsonValue;
        if (
          this.requiresSearchResults(message.request.actor) &&
          engineResultRecords(output) === 0
        ) {
          status = JobStatus.FAILED;
          result = {
            ...result,
            status: "failed",
            errorMessage: "Engine search completed without result records",
          };
        }
      }

      await this.repository.updateJob(current.id, {
        externalJobId: result.jobId,
        status,
        output,
        errorMessage: result.errorMessage ?? null,
        finishedAt: new Date(),
      });
      if (status === JobStatus.FAILED) {
        await this.notifyActionRequired(message, result.errorMessage);
      }
      await this.audit.record({
        workspaceId: message.workspaceId,
        userId: message.userId,
        action: "engine.execute",
        resource: "engine",
        resourceId: current.id,
        metadata: {
          platform: message.platform,
          actorId: message.request.actor,
          externalJobId: result.jobId,
        },
      });
    } catch (error) {
      if ((await this.repository.getJob(current.id))?.status === JobStatus.CANCELLED) return;
      const messageText = error instanceof Error ? error.message : "Engine dispatch failed";
      await this.repository.markJobFailed(current.id, messageText);
      await this.notifyActionRequired(message, messageText);
    }
  }

  private async dispatchWithRetry(message: EngineQueueMessage) {
    const maxAttempts = Math.max(1, Math.min(Number(process.env.ENGINE_DISPATCH_ATTEMPTS ?? 3), 5));
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await this.orchestrator.crawl(message.platform, message.request);
      } catch (error) {
        lastError = error;
        const classification = classifyEngineFailure(error instanceof Error ? error.message : null);
        if (!classification?.retryable || attempt === maxAttempts) throw error;
        await this.delay(this.retryDelay(attempt));
      }
    }
    throw lastError;
  }

  private async waitForTerminal(
    message: EngineQueueMessage,
    registryJobId: string,
    initial: Awaited<ReturnType<EngineOrchestratorClient["status"]>>,
  ) {
    const warningIntervalMs = Math.max(
      60_000,
      Number(process.env.ENGINE_JOB_TIMEOUT_MS ?? 1_800_000),
    );
    const platformQueuedStall =
      process.env[`ENGINE_${message.platform.toUpperCase()}_QUEUED_STALL_MS`];
    const queuedStallMs = Math.max(
      120_000,
      Number(platformQueuedStall ?? process.env.ENGINE_QUEUED_STALL_MS ?? 600_000),
    );
    let nextWarningAt = Date.now() + warningIntervalMs;
    let queuedSince = this.timestamp(initial.createdAt) ?? Date.now();
    let recoveryAttempts = 0;
    let pollImmediately = true;
    let result = initial;
    while (
      result.status !== "completed" &&
      result.status !== "failed" &&
      result.status !== "cancelled"
    ) {
      const upstreamNeverStarted = result.status === "queued" && !result.startedAt;
      if (upstreamNeverStarted && Date.now() - queuedSince >= queuedStallMs) {
        if (recoveryAttempts >= 2) {
          throw new Error(
            `${message.platform} upstream queue stalled before start after ${recoveryAttempts} recovery attempts`,
          );
        }
        recoveryAttempts += 1;
        this.logger.warn(
          `${message.platform} job ${result.jobId} tidak pernah mulai; dispatch ulang (${recoveryAttempts}/2)`,
        );
        await this.orchestrator.cancel(message.platform, result.jobId).catch(() => undefined);
        result = await this.dispatchWithRetry(message);
        queuedSince = this.timestamp(result.createdAt) ?? Date.now();
        pollImmediately = true;
        await this.repository.updateJob(registryJobId, {
          externalJobId: result.jobId,
          status: this.toJobStatus(result.status),
          output: result as unknown as Prisma.InputJsonValue,
          errorMessage: result.errorMessage ?? null,
        });
        continue;
      }
      if (Date.now() >= nextWarningAt) {
        this.logger.warn(
          `${message.platform} job ${result.jobId} masih berjalan setelah ${warningIntervalMs}ms; polling dilanjutkan tanpa membatalkan scraper`,
        );
        nextWarningAt = Date.now() + warningIntervalMs;
      }
      if (!pollImmediately) {
        await this.delay(2_000);
      }
      pollImmediately = false;
      result = await this.orchestrator.status(message.platform, result.jobId);
      if (result.status !== "queued" || result.startedAt) {
        queuedSince = Date.now();
      }
    }
    return result;
  }

  private timestamp(value?: string): number | null {
    if (!value) return null;
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : null;
  }

  private async fetchResultWithRetry(platform: string, jobId: string) {
    let lastError: unknown;
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      try {
        return await this.orchestrator.result(platform, jobId);
      } catch (error) {
        lastError = error;
        if (attempt < 6) await this.delay(Math.min(1_000 * 2 ** (attempt - 1), 15_000));
      }
    }
    throw lastError;
  }

  private async notifyActionRequired(
    message: EngineQueueMessage,
    errorMessage?: string | null,
  ): Promise<void> {
    const classification = classifyEngineFailure(errorMessage);
    if (!classification?.requiresSessionUpdate) return;
    const detail =
      classification.code === "rate_limited"
        ? `${message.platform} terkena rate limit. Eksekusi berikutnya ditahan oleh antrean. Periksa atau perbarui session sebelum mencoba lagi.`
        : `${message.platform} menolak session login. Perbarui cookie/session agar actor dapat berjalan kembali.`;
    await this.alerts
      .notifyEngineAction({
        workspaceId: message.workspaceId,
        platform: message.platform,
        message: detail,
        rateLimited: classification.code === "rate_limited",
      })
      .catch(() => undefined);
  }

  private async cooldown(platform: string): Promise<void> {
    const configured = Number(process.env.ENGINE_PLATFORM_COOLDOWN_MS ?? 4_000);
    const milliseconds = Number.isFinite(configured)
      ? Math.max(0, Math.min(configured, 60_000))
      : 4_000;
    if (milliseconds > 0 && this.platformTails.has(platform)) {
      await this.delay(milliseconds);
    }
  }

  private retryDelay(attempt: number): number {
    const base = Math.max(1_000, Number(process.env.ENGINE_RETRY_DELAY_MS ?? 5_000));
    return Math.min(base * attempt, 30_000);
  }

  private requiresSearchResults(actor: string): boolean {
    return /search|trending/i.test(actor);
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  private toJobStatus(status: EngineJobStatus): JobStatus {
    const normalized = status.toUpperCase();
    return Object.values(JobStatus).includes(normalized as JobStatus)
      ? (normalized as JobStatus)
      : JobStatus.RUNNING;
  }

  private isTerminal(status: JobStatus): boolean {
    return (
      status === JobStatus.COMPLETED ||
      status === JobStatus.FAILED ||
      status === JobStatus.CANCELLED
    );
  }
}
