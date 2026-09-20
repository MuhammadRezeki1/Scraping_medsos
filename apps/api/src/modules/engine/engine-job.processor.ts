import { Injectable, Logger } from "@nestjs/common";
import { JobStatus, type Prisma } from "@prisma/client";
import type { CrawlRequest, EngineJobStatus } from "@sios/engine-contracts";
import { AlertService } from "../alert/alert.service";
import { AuditService } from "../audit/audit.service";
import { classifyEngineFailure } from "./engine-failure";
import { classifyScrapingFailure } from "../adaptive-reliability/failure-classifier";
import { EngineOrchestratorClient } from "./engine-orchestrator.client";
import { EngineDatasetIngestionService } from "./engine-dataset-ingestion.service";
import { normalizeEngineResult } from "./engine-result-normalizer";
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

  constructor(
    private readonly repository: EngineRepository,
    private readonly orchestrator: EngineOrchestratorClient,
    private readonly audit: AuditService,
    private readonly alerts: AlertService,
    private readonly runtime?: EngineRuntimeService,
    private readonly dataset?: EngineDatasetIngestionService,
  ) {}

  async process(message: EngineQueueMessage): Promise<void> {
    const current = await this.repository.getJob(message.registryJobId);
    if (!current) return;
    if (this.isTerminal(current.status)) {
      if (current.status === JobStatus.COMPLETED && current.output) {
        await this.dataset?.ingestCompleted({
          workspaceId: message.workspaceId,
          platform: message.platform,
          jobInput: current.input,
          output: current.output as Prisma.InputJsonValue,
          ...(this.twitterDiscoveryStopReason(current.errorMessage)
            ? { discoveryStopReason: this.twitterDiscoveryStopReason(current.errorMessage) }
            : {}),
        });
        const actionRequired = this.actionRequiredDiagnostic(current.output, current.errorMessage);
        if (actionRequired) await this.notifyActionRequired(message, actionRequired);
      }
      return;
    }
    if (current.schedulerExecution && this.isTerminal(current.schedulerExecution.status)) {
      await this.cancelOrphanedSchedulerJob(current.id, message.platform, current.externalJobId);
      return;
    }
    if (this.runtime) {
      await this.runtime.withEngine(message.platform, "queued-job", () => this.processJob(message));
    } else {
      await this.processJob(message);
    }
  }

  private async processJob(message: EngineQueueMessage): Promise<void> {
    const current = await this.repository.getJob(message.registryJobId);
    if (!current) return;
    // Scheduler/status polling may win the race and persist COMPLETED while this
    // queue message is waiting for the global engine cooldown. Ingestion is an
    // idempotent upsert, so a terminal job must still be copied to Dataset Center.
    if (this.isTerminal(current.status)) {
      if (current.status === JobStatus.COMPLETED && current.output) {
        await this.dataset?.ingestCompleted({
          workspaceId: message.workspaceId,
          platform: message.platform,
          jobInput: current.input,
          output: current.output as Prisma.InputJsonValue,
          ...(this.twitterDiscoveryStopReason(current.errorMessage)
            ? { discoveryStopReason: this.twitterDiscoveryStopReason(current.errorMessage) }
            : {}),
        });
        const actionRequired = this.actionRequiredDiagnostic(current.output, current.errorMessage);
        if (actionRequired) await this.notifyActionRequired(message, actionRequired);
      }
      return;
    }
    if (current.schedulerExecution && this.isTerminal(current.schedulerExecution.status)) {
      await this.cancelOrphanedSchedulerJob(current.id, message.platform, current.externalJobId);
      return;
    }

    if (
      !(await this.updateActiveJob(current.id, {
        status: JobStatus.RUNNING,
        startedAt: current.startedAt ?? new Date(),
      }))
    )
      return;

    try {
      // RabbitMQ can redeliver an unacked message after an API restart. Resume
      // the persisted upstream job instead of creating another scraper job.
      let result = current.externalJobId
        ? await this.statusWithRetry(message.platform, current.externalJobId)
        : await this.dispatchWithRetry(message);
      let status = this.toJobStatus(result.status);
      if (
        !(await this.updateActiveJob(current.id, {
          externalJobId: result.jobId,
          status: this.registryJobStatus(result.status),
          output: result as unknown as Prisma.InputJsonValue,
          ...(result.errorMessage ? { errorMessage: result.errorMessage } : {}),
          ...(status === JobStatus.COMPLETED ||
          status === JobStatus.FAILED ||
          status === JobStatus.CANCELLED
            ? { finishedAt: new Date() }
            : {}),
        }))
      ) {
        await this.cancelIfRegistryCancelled(message.platform, current.id, result.jobId);
        return;
      }
      if (
        status === JobStatus.QUEUED ||
        status === JobStatus.RUNNING ||
        status === JobStatus.RETRYING
      ) {
        const terminal = await this.waitForTerminal(message, current.id, result);
        if (!terminal) return;
        result = terminal;
        status = this.toJobStatus(result.status);
      }

      if ((await this.repository.getJob(current.id))?.status === JobStatus.CANCELLED) return;

      let output: Prisma.InputJsonValue = result as unknown as Prisma.InputJsonValue;
      if (status === JobStatus.COMPLETED) {
        const payload = await this.fetchResultWithRetry(message.platform, result.jobId);
        output = normalizeEngineResult(payload, current.input) as Prisma.InputJsonValue;
      }

      const terminalActionRequired = this.actionRequiredDiagnostic(result, output);
      const discoveryDiagnostic =
        message.platform === "twitter" &&
        /\b(?:SOURCE_EXHAUSTED|QUERY_PLAN_EXHAUSTED|SAFETY_CAP|SEARCH_TIMEOUT|PROVIDER_COOLDOWN|TIME_BUDGET_EXCEEDED|RATE_LIMITED|SESSION_REQUIRED)\b/i.test(
          result.errorCode ?? "",
        )
          ? `Twitter discovery ${result.errorCode}`
          : null;

      await this.repository.updateJob(current.id, {
        externalJobId: result.jobId,
        status,
        output,
        errorMessage: result.errorMessage ?? discoveryDiagnostic,
        ...(status === JobStatus.FAILED && result.errorMessage
          ? { failureCode: classifyScrapingFailure(result.errorMessage).code }
          : {}),
        finishedAt: new Date(),
      });
      if (status === JobStatus.COMPLETED) {
        await this.dataset?.ingestCompleted({
          workspaceId: message.workspaceId,
          platform: message.platform,
          jobInput: current.input,
          output,
          ...(this.twitterDiscoveryStopReason(result.errorCode ?? result.errorMessage)
            ? {
                discoveryStopReason: this.twitterDiscoveryStopReason(
                  result.errorCode ?? result.errorMessage,
                ),
              }
            : {}),
        });
        if (terminalActionRequired) {
          await this.notifyActionRequired(message, terminalActionRequired);
        }
      }
      if (status === JobStatus.FAILED) {
        await this.dataset?.markFailed(message.workspaceId, current.input, result.errorMessage);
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
      const failure = classifyScrapingFailure(messageText);
      await this.updateActiveJob(current.id, {
        status: JobStatus.FAILED,
        errorMessage: messageText,
        failureCode: failure.code,
        finishedAt: new Date(),
      });
      await this.dataset?.markFailed(message.workspaceId, current.input, error);
      await this.notifyActionRequired(message, messageText);
    }
  }

  private twitterDiscoveryStopReason(value?: string | null): string | null {
    const match = value?.match(
      /\b(SUCCESS|SOURCE_EXHAUSTED|QUERY_PLAN_EXHAUSTED|SAFETY_CAP|SEARCH_TIMEOUT|PROVIDER_COOLDOWN|TIME_BUDGET_EXCEEDED|RATE_LIMITED|SESSION_REQUIRED)\b/i,
    );
    switch (match?.[1]?.toUpperCase()) {
      case "SUCCESS":
        return "COMPLETED";
      case "SOURCE_EXHAUSTED":
      case "QUERY_PLAN_EXHAUSTED":
        return "SOURCE_EXHAUSTED";
      case "SAFETY_CAP":
        return "SAFETY_CAP";
      case "SEARCH_TIMEOUT":
      case "TIME_BUDGET_EXCEEDED":
        return "TIME_BUDGET";
      case "PROVIDER_COOLDOWN":
      case "RATE_LIMITED":
        return "RATE_LIMIT";
      case "SESSION_REQUIRED":
        return "SESSION_REQUIRED";
      default:
        return null;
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
    const commentAttemptTimeoutMs = this.commentAttemptTimeout(message);
    const instagramComment =
      message.platform.toLowerCase() === "instagram" &&
      /comment|repl(?:y|ies)/i.test(message.request.actor);
    const instagramSessionWaitTimeoutMs = this.instagramCommentStageTimeout(
      "SESSION_WAIT",
      900_000,
    );
    const instagramScrapeTimeoutMs = this.instagramCommentStageTimeout("SCRAPE", 300_000);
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
    let terminalRetryAttempts = 0;
    const maximumTerminalRetries = this.maximumTerminalRetries(message);
    let result = initial;
    const persisted = await this.repository.getJob(registryJobId);
    let attemptStartedAt =
      this.timestamp(persisted?.startedAt) ??
      this.timestamp(result.startedAt) ??
      this.timestamp(result.createdAt) ??
      Date.now();
    let sessionWaitStartedAt = Date.now();
    let scrapeStartedAt = initial.executionStage === "scraping" ? Date.now() : null;
    let timedOutJobId: string | null = null;
    let pollImmediately = true;
    while (
      result.status !== "completed" &&
      result.status !== "failed" &&
      result.status !== "cancelled" &&
      result.status !== "expired" &&
      result.status !== "unknown"
    ) {
      if ((await this.repository.getJob(registryJobId))?.status === JobStatus.CANCELLED) {
        await this.orchestrator.cancel(message.platform, result.jobId).catch(() => undefined);
        return {
          ...result,
          status: "cancelled" as const,
          finishedAt: new Date().toISOString(),
        };
      }
      if (instagramComment && result.executionStage === "scraping" && scrapeStartedAt === null) {
        scrapeStartedAt = Date.now();
      }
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
        if (
          !(await this.updateActiveJob(registryJobId, {
            status: JobStatus.RETRYING,
            output: result as unknown as Prisma.InputJsonValue,
            errorMessage: `${message.platform} upstream queue stalled; replacement attempt scheduled`,
            failureCode: classifyScrapingFailure("upstream queue stalled timeout").code,
            retryCount: { increment: 1 },
          }))
        ) {
          return null;
        }
        await this.orchestrator.cancel(message.platform, result.jobId).catch(() => undefined);
        result = await this.dispatchWithRetry(message);
        queuedSince = this.timestamp(result.createdAt) ?? Date.now();
        attemptStartedAt = Date.now();
        sessionWaitStartedAt = Date.now();
        scrapeStartedAt = result.executionStage === "scraping" ? Date.now() : null;
        pollImmediately = true;
        if (
          !(await this.updateActiveJob(registryJobId, {
            externalJobId: result.jobId,
            status: this.registryJobStatus(result.status),
            output: result as unknown as Prisma.InputJsonValue,
            errorMessage: result.errorMessage ?? null,
          }))
        ) {
          await this.cancelIfRegistryCancelled(message.platform, registryJobId, result.jobId);
          return null;
        }
        continue;
      }
      const instagramWaitingTimedOut =
        instagramComment &&
        scrapeStartedAt === null &&
        Date.now() - sessionWaitStartedAt >= instagramSessionWaitTimeoutMs;
      const instagramScrapingTimedOut =
        instagramComment &&
        scrapeStartedAt !== null &&
        Date.now() - scrapeStartedAt >= instagramScrapeTimeoutMs;
      const genericCommentTimedOut =
        !instagramComment &&
        commentAttemptTimeoutMs !== null &&
        Date.now() - attemptStartedAt >= commentAttemptTimeoutMs;
      if (instagramWaitingTimedOut || instagramScrapingTimedOut || genericCommentTimedOut) {
        const attemptJobId = result.jobId;
        const timeoutMs = instagramWaitingTimedOut
          ? instagramSessionWaitTimeoutMs
          : instagramScrapingTimedOut
            ? instagramScrapeTimeoutMs
            : commentAttemptTimeoutMs!;
        const errorCode = instagramWaitingTimedOut
          ? "SESSION_WAIT_TIMEOUT"
          : instagramScrapingTimedOut
            ? "SCRAPE_EXECUTION_TIMEOUT"
            : "TIME_BUDGET_EXCEEDED";
        const errorMessage = `${errorCode}: ${message.platform} comment job timed out after ${Math.round(timeoutMs / 1_000)} seconds`;
        this.logger.warn(
          `${message.platform} comment job ${attemptJobId} melewati batas ${timeoutMs}ms pada tahap ${result.executionStage ?? "running"}`,
        );
        timedOutJobId = attemptJobId;
        result = {
          ...result,
          status: "failed" as const,
          errorCode,
          errorMessage,
          finishedAt: new Date().toISOString(),
        };
      } else if (Date.now() >= nextWarningAt) {
        this.logger.warn(
          `${message.platform} job ${result.jobId} masih berjalan setelah ${warningIntervalMs}ms; polling dilanjutkan tanpa membatalkan scraper`,
        );
        nextWarningAt = Date.now() + warningIntervalMs;
      } else {
        if (!pollImmediately) {
          await this.delay(this.pollInterval(message.platform));
        }
        pollImmediately = false;
        result = await this.statusWithRetry(message.platform, result.jobId);
      }
      const terminalFailure =
        result.status === "failed" ? classifyEngineFailure(result.errorMessage) : null;
      if (
        terminalFailure?.retryable &&
        terminalRetryAttempts < maximumTerminalRetries &&
        (await this.repository.getJob(registryJobId))?.status !== JobStatus.CANCELLED
      ) {
        terminalRetryAttempts += 1;
        const failedAttemptId = result.jobId;
        if (
          !(await this.updateActiveJob(registryJobId, {
            status: JobStatus.RETRYING,
            output: result as unknown as Prisma.InputJsonValue,
            errorMessage: result.errorMessage ?? "Engine attempt failed; retry scheduled",
            failureCode: classifyScrapingFailure(result.errorMessage).code,
            retryCount: { increment: 1 },
          }))
        ) {
          if (timedOutJobId) {
            await this.orchestrator
              .cancel(message.platform, timedOutJobId)
              .catch(() => undefined);
          }
          return null;
        }
        if (timedOutJobId) {
          await this.orchestrator.cancel(message.platform, timedOutJobId).catch(() => undefined);
          timedOutJobId = null;
        }
        this.logger.warn(
          `${message.platform} comment job ${failedAttemptId} gagal sementara; dispatch ulang (${terminalRetryAttempts}/${maximumTerminalRetries})`,
        );
        await this.delay(this.retryDelay(terminalRetryAttempts));
        result = await this.dispatchWithRetry(message);
        this.logger.log(
          `${message.platform} comment retry berpindah dari ${failedAttemptId} ke ${result.jobId}`,
        );
        queuedSince = this.timestamp(result.createdAt) ?? Date.now();
        attemptStartedAt = Date.now();
        sessionWaitStartedAt = Date.now();
        scrapeStartedAt = result.executionStage === "scraping" ? Date.now() : null;
        pollImmediately = true;
        if (
          !(await this.updateActiveJob(registryJobId, {
            externalJobId: result.jobId,
            status: this.registryJobStatus(result.status),
            output: result as unknown as Prisma.InputJsonValue,
            errorMessage: result.errorMessage ?? null,
            ...(result.startedAt ? { startedAt: new Date(result.startedAt) } : {}),
          }))
        ) {
          await this.cancelIfRegistryCancelled(message.platform, registryJobId, result.jobId);
          return null;
        }
        continue;
      }
      if (timedOutJobId) {
        if (
          !(await this.updateActiveJob(registryJobId, {
            status: JobStatus.FAILED,
            output: result as unknown as Prisma.InputJsonValue,
            errorMessage: result.errorMessage ?? "Comment job timed out",
            failureCode: classifyScrapingFailure(result.errorMessage).code,
            finishedAt: new Date(),
          }))
        ) {
          return null;
        }
        await this.orchestrator.cancel(message.platform, timedOutJobId).catch(() => undefined);
        return result;
      }
      if (
        !(await this.updateActiveJob(registryJobId, {
          status: this.registryJobStatus(result.status),
          output: result as unknown as Prisma.InputJsonValue,
          errorMessage: result.errorMessage ?? null,
          ...(result.startedAt ? { startedAt: new Date(result.startedAt) } : {}),
        }))
      ) {
        await this.cancelIfRegistryCancelled(message.platform, registryJobId, result.jobId);
        return null;
      }
      if (result.status !== "queued" || result.startedAt) {
        queuedSince = Date.now();
      }
    }
    return result;
  }

  private commentAttemptTimeout(message: EngineQueueMessage): number | null {
    if (!/comment|repl(?:y|ies)/i.test(message.request.actor)) return null;
    const platformKey = message.platform.toUpperCase().replace(/[^A-Z0-9]/g, "_");
    const isTwitter = platformKey === "TWITTER";
    const configured = Number(
      process.env[`ENGINE_${platformKey}_COMMENT_JOB_TIMEOUT_MS`] ??
        process.env.ENGINE_COMMENT_JOB_TIMEOUT_MS ??
        (isTwitter ? 180_000 : 300_000),
    );
    const fallback = isTwitter ? 180_000 : 300_000;
    return Number.isFinite(configured) && configured > 0
      ? Math.max(30_000, Math.min(Math.trunc(configured), 900_000))
      : fallback;
  }

  private instagramCommentStageTimeout(
    stage: "SESSION_WAIT" | "SCRAPE",
    fallback: number,
  ): number {
    const configured = Number(
      process.env[`ENGINE_INSTAGRAM_COMMENT_${stage}_TIMEOUT_MS`] ?? fallback,
    );
    return Number.isFinite(configured) && configured > 0
      ? Math.max(30_000, Math.min(Math.trunc(configured), 1_800_000))
      : fallback;
  }

  private maximumTerminalRetries(message: EngineQueueMessage): number {
    if (!/comment|repl(?:y|ies)/i.test(message.request.actor)) return 0;
    // A cooldown/session failure is already non-retryable. For other failures,
    // one fresh Instagram session is useful, but redispatching Twitter/TikTok
    // reply jobs just keeps the serial queue busy and delays every later post.
    const defaultRetries = message.platform === "instagram" ? 1 : 0;
    const platformKey = message.platform.toUpperCase().replace(/[^A-Z0-9]/g, "_");
    const configured = Number(
      process.env[`ENGINE_${platformKey}_COMMENT_TERMINAL_RETRIES`] ??
        process.env.ENGINE_COMMENT_TERMINAL_RETRIES ??
        defaultRetries,
    );
    return Number.isFinite(configured)
      ? Math.max(0, Math.min(Math.trunc(configured), 1))
      : defaultRetries;
  }

  private async updateActiveJob(
    id: string,
    data: Prisma.EngineJobUpdateManyMutationInput,
  ): Promise<boolean> {
    // Fallback menjaga unit test lama yang menggunakan repository mock minimal;
    // implementasi production selalu memakai UPDATE ... WHERE status non-terminal.
    const conditional = (
      this.repository as EngineRepository & {
        updateActiveJob?: EngineRepository["updateActiveJob"];
      }
    ).updateActiveJob;
    if (conditional) {
      const result = await conditional.call(this.repository, id, data);
      return result.count > 0;
    }
    const current = await this.repository.getJob(id);
    if (!current || this.isTerminal(current.status)) return false;
    await this.repository.updateJob(id, data as Prisma.EngineJobUpdateInput);
    return true;
  }

  private async cancelIfRegistryCancelled(
    platform: string,
    registryJobId: string,
    externalJobId: string,
  ): Promise<void> {
    const current = await this.repository.getJob(registryJobId);
    if (current?.status === JobStatus.CANCELLED) {
      await this.orchestrator.cancel(platform, externalJobId).catch(() => undefined);
    }
  }

  private timestamp(value?: string | Date | null): number | null {
    if (!value) return null;
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : null;
  }

  private async cancelOrphanedSchedulerJob(
    jobId: string,
    platform: string,
    externalJobId?: string | null,
  ): Promise<void> {
    await this.repository.updateJob(jobId, {
      status: JobStatus.CANCELLED,
      errorMessage: "Eksekusi scheduler induk sudah berakhir",
      finishedAt: new Date(),
    });
    if (externalJobId) {
      await this.orchestrator.cancel(platform, externalJobId).catch((error: unknown) => {
        this.logger.warn(
          `Gagal membatalkan orphan upstream ${platform}/${externalJobId}: ${
            error instanceof Error ? error.message : "unknown error"
          }`,
        );
      });
    }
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

  private async statusWithRetry(platform: string, jobId: string) {
    const configured = Number(process.env.ENGINE_STATUS_ATTEMPTS ?? 4);
    const maxAttempts = Number.isFinite(configured)
      ? Math.max(1, Math.min(Math.trunc(configured), 8))
      : 4;
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await this.orchestrator.status(platform, jobId);
      } catch (error) {
        lastError = error;
        const classification = classifyEngineFailure(error instanceof Error ? error.message : null);
        if (!classification?.retryable || attempt === maxAttempts) throw error;
        this.logger.warn(
          `${platform} status ${jobId} gagal sementara; polling ulang (${attempt}/${maxAttempts - 1})`,
        );
        await this.delay(
          process.env.NODE_ENV === "test"
            ? 0
            : Math.min(this.pollInterval(platform) * attempt, 10_000),
        );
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

  private actionRequiredDiagnostic(...values: unknown[]): string | null {
    const actionable = /\b(?:SESSION_REQUIRED|RATE_LIMITED|PROVIDER_COOLDOWN)\b/i;
    const visit = (value: unknown, depth = 0): string | null => {
      if (depth > 8 || value === null || value === undefined) return null;
      if (typeof value === "string") return actionable.test(value) ? value : null;
      if (Array.isArray(value)) {
        for (const item of value) {
          const match = visit(item, depth + 1);
          if (match) return match;
        }
        return null;
      }
      if (typeof value !== "object") return null;
      const record = value as Record<string, unknown>;
      for (const key of [
        "errorCode",
        "error_code",
        "errorMessage",
        "error_message",
        "stopReason",
        "stop_reason",
      ]) {
        const candidate = record[key];
        if (typeof candidate === "string" && actionable.test(candidate)) return candidate;
      }
      if (typeof record.diagnostics === "string" && actionable.test(record.diagnostics)) {
        return record.diagnostics;
      }
      for (const key of ["diagnostics", "result", "item", "data"]) {
        const match = visit(record[key], depth + 1);
        if (match) return match;
      }
      return null;
    };
    for (const value of values) {
      const match = visit(value);
      if (match) return match;
    }
    return null;
  }

  private pollInterval(platform: string): number {
    const normalized = platform.toUpperCase().replace(/[^A-Z0-9]/g, "_");
    const defaults: Record<string, number> = {
      INSTAGRAM: 2_500,
      TIKTOK: 2_000,
      TWITTER: 1_000,
      NEWS: 1_000,
    };
    const configured = Number(process.env[`ENGINE_${normalized}_POLL_INTERVAL_MS`]);
    const fallback = defaults[normalized] ?? 2_000;
    return Number.isFinite(configured)
      ? Math.max(500, Math.min(Math.trunc(configured), 30_000))
      : fallback;
  }

  private retryDelay(attempt: number): number {
    if (process.env.NODE_ENV === "test") return 0;
    const seconds = [30, 120, 300, 900, 1800, 3600];
    return seconds[Math.min(Math.max(0, attempt - 1), seconds.length - 1)]! * 1_000;
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  private toJobStatus(status: EngineJobStatus): JobStatus {
    const normalized = status.toUpperCase();
    // Prisma tidak memiliki EXPIRED/UNKNOWN. Keduanya terminal dari sudut
    // pandang worker; memetakannya ke RUNNING membuat polling zombie selamanya.
    if (status === "expired" || status === "unknown") return JobStatus.FAILED;
    return Object.values(JobStatus).includes(normalized as JobStatus)
      ? (normalized as JobStatus)
      : JobStatus.RUNNING;
  }

  private registryJobStatus(status: EngineJobStatus): JobStatus {
    const mapped = this.toJobStatus(status);
    return this.isTerminal(mapped) ? mapped : JobStatus.RUNNING;
  }

  private isTerminal(status: JobStatus): boolean {
    return (
      status === JobStatus.COMPLETED ||
      status === JobStatus.PARTIAL_SUCCESS ||
      status === JobStatus.FAILED ||
      status === JobStatus.CANCELLED
    );
  }
}
