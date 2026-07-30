import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  JobStatus,
  QueuePriority,
  ReportStatus,
  SchedulerStatus,
  SchedulerTriggerType,
  type Prisma,
} from "@prisma/client";
import { getEngineActor, isSourcePlatform, type SourcePlatform } from "@sios/engine-contracts";
import { CronExpressionParser } from "cron-parser";
import { AuditService } from "../audit/audit.service";
import { engineResultRecords, normalizeEngineResult } from "../engine/engine-result-normalizer";
import {
  normalizePlatformSearchQuery,
  normalizeRelevanceMode,
} from "../engine/engine-search-query";
import { EngineService } from "../engine/engine.service";
import type { CreateSchedulerDto, UpdateSchedulerDto } from "./dto/scheduler.dto";
import { QueueInfrastructureService } from "./queue-infrastructure.service";
import { SchedulerRepository } from "./scheduler.repository";

const priorityValue: Record<QueuePriority, number> = {
  LOWEST: 1,
  LOW: 2,
  NORMAL: 3,
  HIGH: 4,
  HIGHEST: 5,
};

interface EngineActorSchedule {
  type: "engine_actor";
  platform: SourcePlatform;
  actor: string;
  mode: "sync" | "async";
  params: Record<string, unknown>;
  priority?: number;
  timezone: string;
}

interface EngineActorGroupSchedule {
  type: "engine_actor_group";
  searchType?: "keyword" | "hashtag";
  relevanceMode?: "strict" | "broad";
  query?: string;
  queries?: string[];
  lookbackDays: 7 | 14 | 30;
  dateFrom?: string;
  dateTo?: string;
  context?: string;
  requiredTermGroups?: string[][];
  excludedTerms?: string[];
  platformQueries?: Partial<Record<SourcePlatform, string[]>>;
  recommendationSourceUrl?: string;
  includeTopComments?: boolean;
  commentLimits?: Partial<Record<"instagram" | "tiktok" | "twitter", number>>;
  scheduleTimes?: Array<{ hour: number; minute: number }> | undefined;
  tasks: EngineActorSchedule[];
  timezone: string;
}

type SchedulerEngineConfiguration = EngineActorSchedule | EngineActorGroupSchedule;
const ACTIVE_SCHEDULER_PLATFORMS = new Set<SourcePlatform>([
  "twitter",
  "instagram",
  "tiktok",
  "news",
]);

@Injectable()
export class SchedulerService {
  constructor(
    private readonly repository: SchedulerRepository,
    private readonly queueInfrastructure: QueueInfrastructureService,
    private readonly audit: AuditService,
    private readonly engines: EngineService,
  ) {}

  list(workspaceId: string) {
    return this.repository.list(workspaceId);
  }

  async detail(workspaceId: string, id: string) {
    const scheduler = await this.repository.findById(workspaceId, id);
    if (!scheduler) throw new NotFoundException("Scheduler not found");
    return scheduler;
  }

  async create(workspaceId: string, userId: string, input: CreateSchedulerDto) {
    if (!(await this.repository.findInvestigation(workspaceId, input.investigationId))) {
      throw new NotFoundException("Investigation not found");
    }
    const name = input.name.trim();
    if (await this.repository.findByName(workspaceId, name)) {
      throw new ConflictException(
        `Nama laporan harian "${name}" sudah digunakan. Gunakan nama yang berbeda.`,
      );
    }
    const configuration = this.engineConfiguration(input.configuration);
    const nextRunAt = this.nextRun({
      ...input,
      timezone: configuration.timezone,
      scheduleTimes: this.scheduleTimesFromConfiguration(configuration),
    });
    const scheduler = await this.repository.create({
      workspaceId,
      investigationId: input.investigationId,
      name,
      triggerType: input.triggerType,
      priority: input.priority ?? QueuePriority.NORMAL,
      status:
        input.triggerType === SchedulerTriggerType.MANUAL
          ? SchedulerStatus.CREATED
          : SchedulerStatus.SCHEDULED,
      ...(input.cronExpression ? { cronExpression: input.cronExpression } : {}),
      ...(input.intervalSeconds ? { intervalSeconds: input.intervalSeconds } : {}),
      ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
      ...(input.retryDelaySeconds !== undefined
        ? { retryDelaySeconds: input.retryDelaySeconds }
        : {}),
      ...(nextRunAt ? { nextRunAt } : {}),
      configuration: configuration as unknown as Prisma.InputJsonValue,
    });
    await this.record(workspaceId, userId, "scheduler.create", scheduler.id);
    return scheduler;
  }

  async update(workspaceId: string, userId: string, id: string, input: UpdateSchedulerDto) {
    const existing = await this.detail(workspaceId, id);
    if (
      input.investigationId &&
      !(await this.repository.findInvestigation(workspaceId, input.investigationId))
    ) {
      throw new NotFoundException("Investigation not found");
    }
    const name = input.name?.trim();
    if (name && name.toLocaleLowerCase() !== existing.name.toLocaleLowerCase()) {
      const schedulerWithName = await this.repository.findByName(workspaceId, name);
      if (schedulerWithName && schedulerWithName.id !== id) {
        throw new ConflictException(
          `Nama laporan harian "${name}" sudah digunakan. Gunakan nama yang berbeda.`,
        );
      }
    }
    const configuration = this.engineConfiguration(input.configuration ?? existing.configuration);
    const cronExpression = input.cronExpression ?? existing.cronExpression ?? undefined;
    const intervalSeconds = input.intervalSeconds ?? existing.intervalSeconds ?? undefined;
    const nextRunAt = this.nextRun({
      triggerType: input.triggerType ?? existing.triggerType,
      ...(cronExpression ? { cronExpression } : {}),
      ...(intervalSeconds ? { intervalSeconds } : {}),
      timezone: configuration.timezone,
      scheduleTimes: this.scheduleTimesFromConfiguration(configuration),
    });
    const scheduler = await this.repository.update(workspaceId, id, {
      ...(input.investigationId
        ? { investigation: { connect: { id: input.investigationId } } }
        : {}),
      ...(name ? { name } : {}),
      ...(input.triggerType ? { triggerType: input.triggerType } : {}),
      ...(input.cronExpression ? { cronExpression: input.cronExpression } : {}),
      ...(input.intervalSeconds ? { intervalSeconds: input.intervalSeconds } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
      ...(input.retryDelaySeconds !== undefined
        ? { retryDelaySeconds: input.retryDelaySeconds }
        : {}),
      configuration: configuration as unknown as Prisma.InputJsonValue,
      ...(nextRunAt ? { nextRunAt } : {}),
    });
    await this.record(workspaceId, userId, "scheduler.update", id);
    return scheduler;
  }

  pause(workspaceId: string, userId: string, id: string) {
    return this.transition(workspaceId, userId, id, SchedulerStatus.PAUSED, "paused");
  }

  resume(workspaceId: string, userId: string, id: string) {
    return this.transition(workspaceId, userId, id, SchedulerStatus.SCHEDULED, "resumed");
  }

  async run(workspaceId: string, userId: string, id: string) {
    const scheduler = await this.detail(workspaceId, id);
    if (scheduler.status === SchedulerStatus.CANCELLED) {
      throw new BadRequestException(`Scheduler cannot run while ${scheduler.status.toLowerCase()}`);
    }
    const configuration = this.engineConfiguration(scheduler.configuration);
    const recurring =
      scheduler.triggerType === SchedulerTriggerType.CRON ||
      scheduler.triggerType === SchedulerTriggerType.INTERVAL;
    const nextRunAt = recurring
      ? this.nextRun({
          triggerType: scheduler.triggerType,
          ...(scheduler.cronExpression ? { cronExpression: scheduler.cronExpression } : {}),
          ...(scheduler.intervalSeconds ? { intervalSeconds: scheduler.intervalSeconds } : {}),
          timezone: configuration.timezone,
          scheduleTimes: this.scheduleTimesFromConfiguration(configuration),
        })
      : null;
    return this.queueInfrastructure.withLock(`sios:scheduler:${workspaceId}:${id}`, async () => {
      const activeExecution = await this.repository.findActiveExecution(workspaceId, id);
      if (activeExecution) {
        return { execution: activeExecution, queue: null, alreadyRunning: true };
      }
      const payload = {
        schedulerId: id,
        schedulerName: scheduler.name,
        workspaceId,
        investigationId: scheduler.investigationId,
        userId,
        configuration,
        recurring,
        maxRetries: scheduler.maxRetries,
        retryDelaySeconds: scheduler.retryDelaySeconds,
        queuedAt: new Date().toISOString(),
      };
      const queued = await this.repository.enqueue(
        workspaceId,
        id,
        scheduler.investigationId,
        scheduler.priority,
        payload as unknown as Prisma.InputJsonValue,
      );
      try {
        await this.queueInfrastructure.publish(
          { ...payload, executionId: queued.execution.id, queueId: queued.queue.id },
          priorityValue[scheduler.priority],
        );
        await this.repository.markDispatched(
          workspaceId,
          id,
          recurring ? SchedulerStatus.SCHEDULED : SchedulerStatus.QUEUED,
          nextRunAt,
        );
      } catch (error) {
        await this.repository.markDispatchFailed(
          workspaceId,
          id,
          queued.execution.id,
          queued.queue.id,
          error instanceof Error ? error.message : "Queue dispatch failed",
        );
        throw error;
      }
      await this.record(workspaceId, userId, "scheduler.run", id);
      return queued;
    });
  }

  async stop(workspaceId: string, userId: string, id: string) {
    const scheduler = await this.detail(workspaceId, id);
    const recurring =
      scheduler.triggerType === SchedulerTriggerType.CRON ||
      scheduler.triggerType === SchedulerTriggerType.INTERVAL;
    let nextRunAt: Date | null = null;
    if (recurring) {
      const configuration = this.engineConfiguration(scheduler.configuration);
      nextRunAt = this.nextRun({
        triggerType: scheduler.triggerType,
        ...(scheduler.cronExpression ? { cronExpression: scheduler.cronExpression } : {}),
        ...(scheduler.intervalSeconds ? { intervalSeconds: scheduler.intervalSeconds } : {}),
        timezone: configuration.timezone,
        scheduleTimes: this.scheduleTimesFromConfiguration(configuration),
      });
    }
    const execution = await this.repository.findActiveExecution(workspaceId, id);
    if (!execution) {
      const staleStateRecovered = await this.repository.resetStaleActiveStatus(
        workspaceId,
        id,
        nextRunAt,
      );
      if (staleStateRecovered) {
        await this.record(workspaceId, userId, "scheduler.stop", id);
      }
      return { stopped: staleStateRecovered, cancelledJobs: 0, staleStateRecovered };
    }

    const startedAt = execution.startedAt ?? execution.createdAt;
    await this.repository.cancelActiveExecution(
      workspaceId,
      id,
      execution.id,
      Date.now() - startedAt.getTime(),
      SchedulerStatus.SCHEDULED,
      nextRunAt,
    );

    const activeJobs = execution.engineJobs.filter(
      (job) => job.status === JobStatus.QUEUED || job.status === JobStatus.RUNNING,
    );
    void Promise.allSettled(
      activeJobs.map((job) =>
        this.engines.cancel(workspaceId, userId, job.engine.platform, job.id, undefined, {
          force: true,
        }),
      ),
    );
    await this.record(workspaceId, userId, "scheduler.stop", id);
    return { stopped: true, executionId: execution.id, cancelledJobs: activeJobs.length };
  }

  async remove(workspaceId: string, userId: string, id: string) {
    const existing = await this.detail(workspaceId, id);
    if (await this.repository.findActiveExecution(workspaceId, id)) {
      await this.stop(workspaceId, userId, id);
    }
    if (existing.name.startsWith("[IPOLEKSOSBUDHANKAM]")) {
      const scheduler = await this.repository.clearIpoleksSchedule(workspaceId, id);
      await this.record(workspaceId, userId, "scheduler.pause", id);
      return scheduler;
    }
    const scheduler = await this.repository.softDelete(workspaceId, id);
    await this.record(workspaceId, userId, "scheduler.delete", id);
    return scheduler;
  }

  async history(workspaceId: string, id: string) {
    await this.detail(workspaceId, id);
    return this.repository.history(workspaceId, id);
  }

  async queue(workspaceId: string, id: string) {
    await this.detail(workspaceId, id);
    return this.repository.queue(workspaceId, id);
  }

  async metrics(workspaceId: string, id: string) {
    await this.detail(workspaceId, id);
    return this.repository.metrics(workspaceId, id);
  }

  async executions(workspaceId: string, id: string) {
    await this.detail(workspaceId, id);
    const executions = await this.repository.executions(workspaceId, id);
    return executions.map((execution) => this.serializeExecution(execution));
  }

  async executionDetail(workspaceId: string, schedulerId: string, executionId: string) {
    await this.detail(workspaceId, schedulerId);
    const execution = await this.repository.executionDetail(workspaceId, schedulerId, executionId);
    if (!execution) throw new NotFoundException("Scheduler execution not found");
    const dailyReport = await this.repository.dailyReportForExecution(workspaceId, executionId);
    return {
      ...this.serializeExecution(execution),
      dailyReport: dailyReport ? this.serializeDailyReport(dailyReport) : null,
      jobs: execution.engineJobs.map((job) => {
        const normalizedOutput = normalizeEngineResult(job.output, job.input);
        const output = this.jsonRecord(normalizedOutput);
        return {
          id: job.id,
          platform: job.engine.platform,
          engineName: job.engine.name,
          actor: this.jobActor(job.input),
          jobId: job.externalJobId ?? job.id,
          status: job.status.toLowerCase(),
          records: engineResultRecords(normalizedOutput),
          target: job.target,
          errorMessage: job.errorMessage,
          result: output?.result ?? normalizedOutput,
          retrievedAt:
            typeof output?.retrievedAt === "string"
              ? output.retrievedAt
              : (job.finishedAt?.toISOString() ?? job.updatedAt.toISOString()),
        };
      }),
    };
  }

  private serializeDailyReport(report: {
    id: string;
    title: string;
    status: ReportStatus;
    content: Prisma.JsonValue;
    updatedAt: Date;
  }) {
    const content = this.jsonRecord(report.content);
    const analysis = this.jsonRecord(content?.aiAnalysis);
    const intelligence = this.jsonRecord(content?.intelligenceAnalysis);
    const scraping = this.jsonRecord(content?.scraping);
    return {
      id: report.id,
      title: report.title,
      status: report.status.toLowerCase(),
      updatedAt: report.updatedAt.toISOString(),
      mode: scraping?.mode === "hashtag" ? "hashtag" : "keyword",
      context: typeof scraping?.context === "string" ? scraping.context : "",
      queries: this.stringArray(scraping?.queries),
      summary: typeof analysis?.summary === "string" ? analysis.summary : "",
      sourceOverview: this.stringArray(analysis?.sourceOverview),
      controversialCommentInsights: this.stringArray(analysis?.controversialCommentInsights),
      issues: this.stringArray(analysis?.issues),
      findings: this.stringArray(analysis?.findings),
      recommendations: this.stringArray(analysis?.recommendations),
      sentiment: typeof analysis?.sentiment === "string" ? analysis.sentiment : "Tidak ditentukan",
      sourceCount: typeof analysis?.sourceCount === "number" ? analysis.sourceCount : 0,
      failedJobs: typeof analysis?.failedJobs === "number" ? analysis.failedJobs : 0,
      executiveSummary:
        typeof intelligence?.executiveSummary === "string" ? intelligence.executiveSummary : "",
      situationOverview:
        typeof intelligence?.situationOverview === "string" ? intelligence.situationOverview : "",
      impactAssessment:
        typeof intelligence?.impactAssessment === "string" ? intelligence.impactAssessment : "",
      outlook: typeof intelligence?.outlook === "string" ? intelligence.outlook : "",
      keyJudgments: this.stringArray(intelligence?.keyJudgments),
      threatAssessment:
        typeof intelligence?.threatAssessment === "string" ? intelligence.threatAssessment : "",
      indicators: this.stringArray(intelligence?.indicators),
      intelligenceGaps: this.stringArray(intelligence?.intelligenceGaps),
      priorityActions: this.stringArray(intelligence?.priorityActions),
      confidence:
        typeof intelligence?.confidence === "string" ? intelligence.confidence : "tidak ditentukan",
      sources: Array.isArray(content?.sources) ? content.sources : [],
    };
  }

  private async transition(
    workspaceId: string,
    userId: string,
    id: string,
    status: SchedulerStatus,
    event: string,
  ) {
    await this.detail(workspaceId, id);
    const scheduler = await this.repository.transition(
      workspaceId,
      id,
      status,
      `Scheduler ${event}`,
    );
    await this.record(workspaceId, userId, `scheduler.${event}`, id);
    return scheduler;
  }

  private nextRun(input: {
    triggerType: SchedulerTriggerType;
    cronExpression?: string;
    intervalSeconds?: number;
    timezone?: string;
    scheduleTimes?: Array<{ hour: number; minute: number }> | undefined;
  }): Date | null {
    if (input.triggerType === SchedulerTriggerType.CRON) {
      if (!input.cronExpression) {
        throw new BadRequestException("Cron expression is required");
      }
      try {
        const expressions =
          input.scheduleTimes && input.scheduleTimes.length > 0
            ? input.scheduleTimes.map((slot) => `${slot.minute} ${slot.hour} * * *`)
            : [input.cronExpression];
        return expressions
          .map((expression) =>
            CronExpressionParser.parse(expression, {
              currentDate: new Date(),
              tz: input.timezone ?? "Asia/Jakarta",
            })
              .next()
              .toDate(),
          )
          .sort((left, right) => left.getTime() - right.getTime())[0]!;
      } catch {
        throw new BadRequestException("Cron expression is invalid");
      }
    }
    if (input.triggerType === SchedulerTriggerType.INTERVAL) {
      if (!input.intervalSeconds || input.intervalSeconds < 30) {
        throw new BadRequestException("Interval must be at least 30 seconds");
      }
      return new Date(Date.now() + input.intervalSeconds * 1000);
    }
    return null;
  }

  private serializeExecution(execution: {
    id: string;
    status: JobStatus;
    attempt: number;
    startedAt: Date | null;
    finishedAt: Date | null;
    durationMs: number | null;
    errorMessage: string | null;
    createdAt: Date;
    engineJobs: Array<{
      id: string;
      externalJobId: string | null;
      status: JobStatus;
      target: string;
      input: Prisma.JsonValue;
      output: Prisma.JsonValue | null;
      errorMessage: string | null;
      engine: { platform: string; name: string };
    }>;
  }) {
    return {
      id: execution.id,
      status: execution.status.toLowerCase(),
      attempt: execution.attempt,
      startedAt: execution.startedAt?.toISOString() ?? null,
      finishedAt: execution.finishedAt?.toISOString() ?? null,
      durationMs: execution.durationMs,
      errorMessage: execution.errorMessage,
      createdAt: execution.createdAt.toISOString(),
      jobs: execution.engineJobs.map((job) => {
        const normalizedOutput = normalizeEngineResult(job.output, job.input);
        return {
          id: job.id,
          platform: job.engine.platform,
          engineName: job.engine.name,
          actor: this.jobActor(job.input),
          jobId: job.externalJobId ?? job.id,
          status: job.status.toLowerCase(),
          records: engineResultRecords(normalizedOutput),
          target: job.target,
          errorMessage: job.errorMessage,
          resultAvailable: job.status === JobStatus.COMPLETED && job.output !== null,
        };
      }),
    };
  }

  private jobActor(input: Prisma.JsonValue): string {
    const record = this.jsonRecord(input);
    return typeof record?.actor === "string" ? record.actor : "unknown";
  }

  private jsonRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  private stringArray(value: unknown): string[] {
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  }

  private engineConfiguration(input: unknown): SchedulerEngineConfiguration {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new BadRequestException("Scheduler requires an engine actor configuration");
    }
    const value = input as Record<string, unknown>;
    if (value.type === "engine_actor_group") {
      const timezone =
        typeof value.timezone === "string" && value.timezone.trim()
          ? value.timezone.trim()
          : "Asia/Jakarta";
      if (!Array.isArray(value.tasks) || value.tasks.length === 0) {
        throw new BadRequestException("Scheduler group requires at least one actor task");
      }
      if (value.tasks.length > 40) {
        throw new BadRequestException("Scheduler group supports a maximum of 40 actor tasks");
      }
      const requiredTermGroups = this.requiredTermGroups(value.requiredTermGroups);
      const excludedTerms = this.excludedTerms(value.excludedTerms);
      const platformQueries = this.platformQueries(value.platformQueries);
      const relevanceMode = normalizeRelevanceMode(value.relevanceMode);
      const tasks = value.tasks.map((task) => {
        if (!task || typeof task !== "object" || Array.isArray(task)) {
          throw new BadRequestException("Scheduler group actor task is invalid");
        }
        const normalized = this.singleEngineConfiguration(
          task as Record<string, unknown>,
          timezone,
        );
        return {
          ...normalized,
          params: {
            ...normalized.params,
            relevance_mode: relevanceMode,
            ...(requiredTermGroups.length > 0 ? { required_term_groups: requiredTermGroups } : {}),
            ...(excludedTerms.length > 0 ? { excluded_terms: excludedTerms } : {}),
          },
        };
      });
      const dateRange = this.optionalDateRange(value.dateFrom, value.dateTo);
      const recommendationSourceUrl = this.optionalPublicUrl(value.recommendationSourceUrl);
      return {
        type: "engine_actor_group",
        ...(value.searchType === "keyword" || value.searchType === "hashtag"
          ? { searchType: value.searchType }
          : {}),
        relevanceMode,
        ...(typeof value.query === "string" && value.query.trim()
          ? { query: value.query.trim() }
          : {}),
        ...(Array.isArray(value.queries)
          ? {
              queries: [
                ...new Set(
                  value.queries
                    .filter(
                      (query): query is string =>
                        typeof query === "string" && query.trim().length >= 2,
                    )
                    .map((query) => query.trim()),
                ),
              ].slice(0, 10),
            }
          : {}),
        ...(typeof value.context === "string" && value.context.trim()
          ? { context: value.context.trim() }
          : {}),
        ...(requiredTermGroups.length > 0 ? { requiredTermGroups } : {}),
        ...(excludedTerms.length > 0 ? { excludedTerms } : {}),
        ...(Object.keys(platformQueries).length > 0 ? { platformQueries } : {}),
        ...(recommendationSourceUrl ? { recommendationSourceUrl } : {}),
        lookbackDays:
          value.lookbackDays === 14 || value.lookbackDays === 30 ? value.lookbackDays : 7,
        ...(dateRange ? { dateFrom: dateRange.from, dateTo: dateRange.to } : {}),
        includeTopComments: value.includeTopComments === true,
        commentLimits: this.commentLimits(value.commentLimits),
        scheduleTimes: this.scheduleTimes(value.scheduleTimes),
        tasks,
        timezone,
      };
    }
    if (value.type !== "engine_actor") {
      throw new BadRequestException("Scheduler configuration type must be engine_actor");
    }
    return this.singleEngineConfiguration(value, undefined);
  }

  private singleEngineConfiguration(
    value: Record<string, unknown>,
    fallbackTimezone: string | undefined,
  ): EngineActorSchedule {
    if (typeof value.platform !== "string" || !isSourcePlatform(value.platform)) {
      throw new BadRequestException("Scheduler engine platform is invalid");
    }
    if (!ACTIVE_SCHEDULER_PLATFORMS.has(value.platform)) {
      throw new BadRequestException(`${value.platform} engine is disabled for scheduled reports`);
    }
    if (typeof value.actor !== "string") {
      throw new BadRequestException("Scheduler actor is required");
    }
    const actor = getEngineActor(value.platform, value.actor);
    if (!actor) {
      throw new BadRequestException(`Actor ${value.actor} is not registered for ${value.platform}`);
    }
    if (!value.params || typeof value.params !== "object" || Array.isArray(value.params)) {
      throw new BadRequestException("Scheduler actor params must be an object");
    }
    const params = this.normalizedSearchParams(
      value.platform,
      value.actor,
      value.params as Record<string, unknown>,
    );
    this.optionalDateRange(params.date_from, params.date_to);
    const missing = actor.parameters
      .filter((parameter) => parameter.required)
      .filter((parameter) => {
        const candidate = params[parameter.name];
        return (
          candidate === undefined ||
          candidate === null ||
          (typeof candidate === "string" && candidate.trim().length === 0) ||
          (Array.isArray(candidate) && candidate.length === 0)
        );
      });
    if (missing.length > 0) {
      throw new BadRequestException(
        `Missing actor parameters: ${missing.map((parameter) => parameter.name).join(", ")}`,
      );
    }
    const mode = value.mode === "sync" ? "sync" : "async";
    const timezone =
      typeof value.timezone === "string" && value.timezone.trim()
        ? value.timezone.trim()
        : (fallbackTimezone ?? "Asia/Jakarta");
    return {
      type: "engine_actor",
      platform: value.platform,
      actor: value.actor,
      mode,
      params,
      ...(typeof value.priority === "number"
        ? { priority: Math.min(Math.max(Math.trunc(value.priority), 1), 5) }
        : {}),
      timezone,
    };
  }

  private optionalDateRange(rawFrom: unknown, rawTo: unknown): { from: string; to: string } | null {
    if (rawFrom === undefined && rawTo === undefined) return null;
    if (typeof rawFrom !== "string" || typeof rawTo !== "string") {
      throw new BadRequestException("Tanggal mulai dan tanggal selesai wajib diisi bersamaan");
    }
    const from = this.parseDateOnly(rawFrom, "Tanggal mulai");
    const to = this.parseDateOnly(rawTo, "Tanggal selesai");
    if (from.getTime() > to.getTime()) {
      throw new BadRequestException("Tanggal mulai tidak boleh melewati tanggal selesai");
    }
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    if (to.getTime() > today.getTime()) {
      throw new BadRequestException("Tanggal selesai tidak boleh melewati hari ini");
    }
    return { from: rawFrom, to: rawTo };
  }

  private normalizedSearchParams(
    platform: SourcePlatform,
    actor: string,
    rawParams: Record<string, unknown>,
  ): Record<string, unknown> {
    const params = { ...rawParams };
    const searchType = actor.includes("hashtag") ? "hashtag" : "keyword";
    const key =
      searchType === "hashtag"
        ? "hashtag"
        : ["keyword", "query", "search", "target"].find(
            (candidate) => typeof params[candidate] === "string",
          );
    if (!key || typeof params[key] !== "string") return params;
    const normalized = normalizePlatformSearchQuery(platform, params[key], searchType);
    if (normalized) params[key] = normalized;
    params.relevance_mode = normalizeRelevanceMode(params.relevance_mode ?? params.search_scope);
    return params;
  }

  private parseDateOnly(value: string, label: string): Date {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException(`${label} harus berformat YYYY-MM-DD`);
    }
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      throw new BadRequestException(`${label} tidak valid`);
    }
    return parsed;
  }

  private commentLimits(
    value: unknown,
  ): Partial<Record<"instagram" | "tiktok" | "twitter", number>> {
    const record = this.jsonRecord(value);
    if (!record) return {};
    return Object.fromEntries(
      (["instagram", "tiktok", "twitter"] as const).flatMap((platform) => {
        const limit = Number(record[platform]);
        return Number.isInteger(limit) && limit >= 10 && limit <= 4_000 ? [[platform, limit]] : [];
      }),
    );
  }

  private requiredTermGroups(value: unknown): string[][] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 4) {
      throw new BadRequestException("Kelompok istilah wajib tidak valid");
    }
    return value.map((group) => {
      if (!Array.isArray(group) || group.length < 1 || group.length > 8) {
        throw new BadRequestException("Setiap kelompok istilah wajib berisi 1-8 istilah");
      }
      const normalized = [
        ...new Set(
          group.map((term) => {
            if (typeof term !== "string") {
              throw new BadRequestException("Istilah wajib harus berupa teks");
            }
            const cleaned = term.trim();
            if (cleaned.length < 2 || cleaned.length > 60) {
              throw new BadRequestException("Panjang istilah wajib harus 2-60 karakter");
            }
            return cleaned;
          }),
        ),
      ];
      return normalized;
    });
  }

  private excludedTerms(value: unknown): string[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 30) {
      throw new BadRequestException("Istilah pengecualian tidak valid");
    }
    return [
      ...new Set(
        value.map((term) => {
          if (typeof term !== "string") {
            throw new BadRequestException("Istilah pengecualian harus berupa teks");
          }
          const cleaned = term.trim();
          if (cleaned.length < 2 || cleaned.length > 60) {
            throw new BadRequestException("Panjang istilah pengecualian harus 2-60 karakter");
          }
          return cleaned;
        }),
      ),
    ];
  }

  private platformQueries(value: unknown): Partial<Record<SourcePlatform, string[]>> {
    if (value === undefined) return {};
    const record = this.jsonRecord(value);
    if (!record) throw new BadRequestException("Query platform tidak valid");
    const allowed = new Set<SourcePlatform>(["instagram", "tiktok", "twitter", "news"]);
    const result: Partial<Record<SourcePlatform, string[]>> = {};
    for (const [platform, rawQueries] of Object.entries(record)) {
      if (!isSourcePlatform(platform) || !allowed.has(platform) || !Array.isArray(rawQueries)) {
        throw new BadRequestException("Query platform tidak valid");
      }
      const queries = [
        ...new Set(
          rawQueries
            .filter((query): query is string => typeof query === "string")
            .map((query) => query.trim())
            .filter(Boolean),
        ),
      ];
      if (
        queries.length < 1 ||
        queries.length > 8 ||
        queries.some((query) => query.length < 2 || query.length > 300)
      ) {
        throw new BadRequestException("Setiap platform harus memiliki 1-8 query yang valid");
      }
      result[platform] = queries;
    }
    return result;
  }

  private optionalPublicUrl(value: unknown): string | undefined {
    if (value === undefined || value === null || value === "") return undefined;
    if (typeof value !== "string" || value.length > 2_048) {
      throw new BadRequestException("URL sumber rekomendasi tidak valid");
    }
    try {
      const parsed = new URL(value);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("invalid protocol");
      return parsed.toString();
    } catch {
      throw new BadRequestException("URL sumber rekomendasi tidak valid");
    }
  }

  private scheduleTimes(value: unknown): Array<{ hour: number; minute: number }> | undefined {
    if (!Array.isArray(value)) return undefined;
    const slots = value.flatMap((item) => {
      const slot = this.jsonRecord(item);
      const hour = Number(slot?.hour);
      const minute = Number(slot?.minute);
      return Number.isInteger(hour) &&
        hour >= 0 &&
        hour <= 23 &&
        Number.isInteger(minute) &&
        minute >= 0 &&
        minute <= 59
        ? [{ hour, minute }]
        : [];
    });
    const unique = slots.filter(
      (slot, index) =>
        slots.findIndex(
          (candidate) => candidate.hour === slot.hour && candidate.minute === slot.minute,
        ) === index,
    );
    return unique.length > 0
      ? unique
          .sort((left, right) => left.hour - right.hour || left.minute - right.minute)
          .slice(0, 24)
      : undefined;
  }

  private scheduleTimesFromConfiguration(
    configuration: SchedulerEngineConfiguration,
  ): Array<{ hour: number; minute: number }> | undefined {
    return configuration.type === "engine_actor_group" ? configuration.scheduleTimes : undefined;
  }

  private record(workspaceId: string, userId: string, action: string, resourceId: string) {
    return this.audit.record({
      workspaceId,
      userId,
      action,
      resource: "scheduler",
      resourceId,
    });
  }
}
