import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from "@nestjs/common";
import {
  JobStatus,
  MissionValidationStatus,
  Prisma,
  RetrievalLayer,
  ScrapingFailureCode,
} from "@prisma/client";
import { hostname } from "node:os";
import { PrismaService } from "../../database/prisma.service";
import {
  ASRE_RETRY_SECONDS,
  redistributeAdaptiveTarget,
  validateMissionDataset,
  type PlannerHealth,
} from "./adaptive-planner";
import { classifyScrapingFailure } from "./failure-classifier";

const PLATFORM_ENDPOINTS = [
  ["instagram", "http://127.0.0.1:8100/api/v1/health"],
  ["tiktok", "http://127.0.0.1:8601/health"],
  ["twitter", "http://127.0.0.1:8001/health"],
  ["facebook", "http://127.0.0.1:8200/health"],
  ["youtube", "http://127.0.0.1:8300/health"],
  ["news", "http://127.0.0.1:8700/health"],
  ["rss", "http://127.0.0.1:8700/health"],
] as const;

export interface TraceInput {
  workspaceId: string;
  correlationId: string;
  executionId?: string;
  engineJobId?: string;
  keyword?: string;
  platform?: string;
  layer?: RetrievalLayer;
  worker?: string;
  retryCount?: number;
  event: string;
  status: string;
  failureCode?: ScrapingFailureCode;
  confidenceScore?: number;
  detail?: Record<string, unknown>;
}

@Injectable()
export class AdaptiveReliabilityService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AdaptiveReliabilityService.name);
  private readonly workerId = `asre-${hostname()}-${process.pid}`;
  private timer?: NodeJS.Timeout;
  private checking = false;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === "test" || process.env.ASRE_HEALTH_MONITOR_ENABLED === "false") {
      return;
    }
    const intervalMs = Math.max(30_000, Number(process.env.ASRE_HEALTH_INTERVAL_MS ?? 300_000));
    this.timer = setInterval(() => void this.checkAllPlatforms(), intervalMs);
    this.timer.unref();
    setTimeout(() => void this.checkAllPlatforms(), 5_000).unref();
    this.logger.log(`Platform health monitor ready (every ${Math.round(intervalMs / 1000)}s)`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  correlationId(executionId: string): string {
    return `mission-${executionId}`;
  }

  retryDelayMs(attempt: number): number {
    const index = Math.min(Math.max(0, attempt - 1), ASRE_RETRY_SECONDS.length - 1);
    return ASRE_RETRY_SECONDS[index]! * 1000;
  }

  classify(error: unknown) {
    return classifyScrapingFailure(error);
  }

  confidence(layer: RetrievalLayer): number {
    const scores: Record<RetrievalLayer, number> = {
      CACHE: 70,
      OFFICIAL_ENDPOINT: 100,
      EMBEDDED_JSON: 95,
      DOM: 90,
      PLATFORM_SEARCH: 80,
      GENERAL_SEARCH: 75,
      LAST_CACHED_DATASET: 65,
    };
    return scores[layer];
  }

  async trace(input: TraceInput): Promise<void> {
    await this.prisma.scrapingTrace.create({
      data: {
        workspaceId: input.workspaceId,
        correlationId: input.correlationId,
        ...(input.executionId ? { executionId: input.executionId } : {}),
        ...(input.engineJobId ? { engineJobId: input.engineJobId } : {}),
        ...(input.keyword ? { keyword: input.keyword } : {}),
        ...(input.platform ? { platform: input.platform } : {}),
        ...(input.layer ? { layer: input.layer } : {}),
        worker: input.worker ?? this.workerId,
        retryCount: input.retryCount ?? 0,
        event: input.event,
        status: input.status,
        ...(input.failureCode ? { failureCode: input.failureCode } : {}),
        ...(input.confidenceScore !== undefined
          ? { confidenceScore: input.confidenceScore }
          : {}),
        ...(input.detail ? { detail: this.json(input.detail) } : {}),
      },
    });
  }

  async worker(
    workspaceId: string,
    status: "idle" | "busy" | "retry" | "offline",
    input: { platform?: string; currentTask?: string; success?: boolean } = {},
  ): Promise<void> {
    const existing = await this.prisma.workerHeartbeat.findUnique({
      where: { workerId: this.workerId },
      select: { completedJobs: true, failedJobs: true, busySince: true },
    });
    await this.prisma.workerHeartbeat.upsert({
      where: { workerId: this.workerId },
      create: {
        workspaceId,
        workerId: this.workerId,
        status,
        ...(input.platform ? { platform: input.platform } : {}),
        ...(input.currentTask ? { currentTask: input.currentTask } : {}),
        busySince: status === "busy" ? new Date() : null,
        busyPercent: status === "busy" ? 100 : 0,
        completedJobs: input.success === true ? 1 : 0,
        failedJobs: input.success === false ? 1 : 0,
      },
      update: {
        workspaceId,
        status,
        platform: input.platform ?? null,
        currentTask: input.currentTask ?? null,
        busySince: status === "busy" ? (existing?.busySince ?? new Date()) : null,
        busyPercent: status === "busy" ? 100 : 0,
        completedJobs: (existing?.completedJobs ?? 0) + (input.success === true ? 1 : 0),
        failedJobs: (existing?.failedJobs ?? 0) + (input.success === false ? 1 : 0),
        lastSeenAt: new Date(),
      },
    });
  }

  async currentHealth(workspaceId?: string): Promise<PlannerHealth[]> {
    const rows = await this.prisma.platformHealth.findMany({
      ...(workspaceId ? { where: { OR: [{ workspaceId }, { workspaceId: null }] } } : {}),
      orderBy: { checkedAt: "desc" },
      take: 200,
    });
    const latest = new Map<string, PlannerHealth>();
    for (const row of rows) {
      if (latest.has(row.platform)) continue;
      latest.set(row.platform, {
        platform: row.platform,
        availability: row.availability,
        rateLimited: row.rateLimited,
        loginRequired: row.loginRequired,
      });
    }
    return [...latest.values()];
  }

  async validateAndRecord(
    workspaceId: string,
    executionId: string,
    counts: Record<string, number>,
    targetPerPlatform: number,
    startedAt: Date,
    queuedAt: Date,
    retryCount: number,
  ) {
    const health = await this.currentHealth(workspaceId);
    const validation = validateMissionDataset(counts, targetPerPlatform);
    const validationStatus =
      validation.status === "VALID"
        ? MissionValidationStatus.VALID
        : validation.status === "PARTIAL"
          ? MissionValidationStatus.PARTIAL
          : MissionValidationStatus.INVALID;
    const now = Date.now();
    const platformTargets = {
      desired: Object.fromEntries(
        ["instagram", "tiktok", "twitter", "news"].map((platform) => [
          platform,
          targetPerPlatform,
        ]),
      ),
      actual: counts,
      redistribution: redistributeAdaptiveTarget(counts, targetPerPlatform, health),
      reasons: validation.reasons,
    };
    await this.prisma.$transaction([
      this.prisma.schedulerExecution.update({
        where: { id: executionId },
        data: {
          validationStatus,
          plannedTargets: this.json(platformTargets),
          progressState: this.json({ counts, validation, updatedAt: new Date().toISOString() }),
        },
      }),
      this.prisma.adaptiveMissionMetric.upsert({
        where: { executionId },
        create: {
          workspaceId,
          executionId,
          durationMs: Math.max(0, now - startedAt.getTime()),
          queueTimeMs: Math.max(0, startedAt.getTime() - queuedAt.getTime()),
          retryCount,
          datasetGrowth: validation.total,
          successRate: validation.requiredTotal
            ? Math.min(100, (validation.total / validation.requiredTotal) * 100)
            : 0,
          failureRate: validation.requiredTotal
            ? Math.max(0, 100 - (validation.total / validation.requiredTotal) * 100)
            : 100,
          validationStatus,
          platformTargets: this.json(platformTargets),
        },
        update: {
          durationMs: Math.max(0, now - startedAt.getTime()),
          queueTimeMs: Math.max(0, startedAt.getTime() - queuedAt.getTime()),
          retryCount,
          datasetGrowth: validation.total,
          successRate: validation.requiredTotal
            ? Math.min(100, (validation.total / validation.requiredTotal) * 100)
            : 0,
          failureRate: validation.requiredTotal
            ? Math.max(0, 100 - (validation.total / validation.requiredTotal) * 100)
            : 100,
          validationStatus,
          platformTargets: this.json(platformTargets),
        },
      }),
    ]);
    return { ...validation, platformTargets };
  }

  async dashboard(workspaceId: string) {
    const [healthRows, workers, traces, metrics, queue, failures, jobs] = await Promise.all([
      this.prisma.platformHealth.findMany({
        where: { OR: [{ workspaceId }, { workspaceId: null }] },
        orderBy: { checkedAt: "desc" },
        take: 200,
      }),
      this.prisma.workerHeartbeat.findMany({
        where: { OR: [{ workspaceId }, { workspaceId: null }] },
        orderBy: { lastSeenAt: "desc" },
        take: 50,
      }),
      this.prisma.scrapingTrace.findMany({
        where: { workspaceId },
        orderBy: { createdAt: "desc" },
        take: 120,
      }),
      this.prisma.adaptiveMissionMetric.findMany({
        where: { workspaceId },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      this.prisma.schedulerQueue.findMany({
        where: { workspaceId },
        include: { scheduler: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      this.prisma.engineJob.groupBy({
        by: ["failureCode"],
        where: { workspaceId, failureCode: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.engineJob.findMany({
        where: { workspaceId },
        select: { status: true, startedAt: true, finishedAt: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 200,
      }),
    ]);
    const latestHealth = new Map<string, (typeof healthRows)[number]>();
    for (const row of healthRows) if (!latestHealth.has(row.platform)) latestHealth.set(row.platform, row);
    const terminalStatuses = new Set<JobStatus>([
      JobStatus.COMPLETED,
      JobStatus.FAILED,
      JobStatus.CANCELLED,
    ]);
    const terminal = jobs.filter((job) => terminalStatuses.has(job.status));
    const completed = terminal.filter((job) => job.status === JobStatus.COMPLETED).length;
    const durations = terminal.flatMap((job) =>
      job.startedAt && job.finishedAt
        ? [Math.max(0, job.finishedAt.getTime() - job.startedAt.getTime())]
        : [],
    );
    return {
      generatedAt: new Date().toISOString(),
      timezone: "Asia/Jakarta",
      health: [...latestHealth.values()],
      workers,
      traces,
      missions: metrics,
      queue,
      failures: failures.map((item) => ({
        code: item.failureCode ?? ScrapingFailureCode.UNKNOWN,
        count: item._count._all,
      })),
      metrics: {
        workerBusyPercent:
          workers.length > 0
            ? workers.reduce((sum, worker) => sum + worker.busyPercent, 0) / workers.length
            : 0,
        successRate: terminal.length > 0 ? (completed / terminal.length) * 100 : 0,
        failureRate: terminal.length > 0 ? ((terminal.length - completed) / terminal.length) * 100 : 0,
        averageScrapingTimeMs:
          durations.length > 0
            ? Math.round(durations.reduce((sum, duration) => sum + duration, 0) / durations.length)
            : 0,
        retryCount: metrics.reduce((sum, metric) => sum + metric.retryCount, 0),
        datasetGrowth: metrics.reduce((sum, metric) => sum + metric.datasetGrowth, 0),
      },
    };
  }

  async checkAllPlatforms(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      await Promise.allSettled(
        PLATFORM_ENDPOINTS.map(([platform, endpoint]) => this.checkPlatform(platform, endpoint)),
      );
    } finally {
      this.checking = false;
    }
  }

  private async checkPlatform(platform: string, endpoint: string): Promise<void> {
    const startedAt = Date.now();
    let httpStatus: number | null = null;
    let body = "";
    let error: unknown;
    try {
      const response = await fetch(endpoint, {
        signal: AbortSignal.timeout(8_000),
        headers: { accept: "application/json,text/html" },
      });
      httpStatus = response.status;
      body = (await response.text()).slice(0, 2_000);
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${body}`);
    } catch (caught) {
      error = caught;
    }
    const checkedAt = new Date();
    const success = !error && httpStatus !== null && httpStatus >= 200 && httpStatus < 400;
    const classification = success ? null : classifyScrapingFailure(error);
    const recent = await this.prisma.platformHealth.findMany({
      where: { platform },
      orderBy: { checkedAt: "desc" },
      take: 19,
      select: { httpStatus: true, failureCode: true },
    });
    const successfulChecks = recent.filter(
      (item) => item.httpStatus !== null && item.httpStatus >= 200 && item.httpStatus < 400,
    ).length + (success ? 1 : 0);
    const availability = (successfulChecks / (recent.length + 1)) * 100;
    await this.prisma.platformHealth.create({
      data: {
        platform,
        endpoint,
        latencyMs: Date.now() - startedAt,
        httpStatus,
        loginRequired: classification?.code === ScrapingFailureCode.LOGIN_REQUIRED,
        rateLimited: classification?.code === ScrapingFailureCode.RATE_LIMIT,
        selectorStatus: success ? "UNKNOWN" : classification?.code ?? "UNKNOWN",
        ...(success ? { lastSuccess: checkedAt } : { lastFailure: checkedAt }),
        availability,
        ...(classification ? { failureCode: classification.code } : {}),
        detail: this.json({
          responsePreview: body.slice(0, 500),
          error: error instanceof Error ? error.message : error ? String(error) : null,
        }),
      },
    });
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
