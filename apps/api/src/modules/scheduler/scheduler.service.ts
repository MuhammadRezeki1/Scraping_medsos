import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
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
import { randomUUID } from "node:crypto";
import { AuditService } from "../audit/audit.service";
import { engineResultRecords, normalizeEngineResult } from "../engine/engine-result-normalizer";
import {
  normalizePlatformSearchQuery,
  normalizeRelevanceMode,
} from "../engine/engine-search-query";
import { EngineService, jakartaCalendarDate } from "../engine/engine.service";
import { OFFICIAL_MEDIA_SOURCES } from "../dataset/media-sources";
import { DatasetService } from "../dataset/dataset.service";
import { ReportService } from "../report/report.service";
import { ThumbnailCacheService } from "../media/thumbnail-cache.service";
import type { CreateSchedulerDto, UpdateSchedulerDto } from "./dto/scheduler.dto";
import { QueueInfrastructureService } from "./queue-infrastructure.service";
import { SchedulerRepository } from "./scheduler.repository";
import { SchedulerReadCacheService } from "./scheduler-read-cache.service";
import {
  findSchedulerTimingConflict,
  formatScheduleMinute,
  MIN_SCHEDULER_SPACING_MINUTES,
  type SchedulerTimingCandidate,
} from "./scheduler-time-spacing";
import {
  schedulerExpandedQueries,
  schedulerQueryTerms,
  schedulerRequiredTermGroups,
  type SchedulerQueryMode,
} from "./scheduler-query";

const priorityValue: Record<QueuePriority, number> = {
  LOWEST: 1,
  LOW: 2,
  NORMAL: 3,
  HIGH: 4,
  HIGHEST: 5,
};

// Report AI performs per-platform analysis followed by cross-platform
// synthesis. Live runs are typically much closer to ten minutes than the old
// two-minute placeholder, especially when a provider request needs one retry.
const SCHEDULER_REPORT_ETA_MS = 10 * 60_000;
const SCHEDULER_SOCIAL_SESSION_CONCURRENCY = 3;

type ReportSourceStance = "PRO" | "KONTRA" | "NETRAL" | "BELUM DINILAI";

interface ReportSourceStanceIndex {
  byId: Map<string, ReportSourceStance>;
  byFingerprint: Map<string, ReportSourceStance>;
}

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
  queryMode?: "single" | "all_terms" | "separate";
  relevanceMode?: "strict" | "broad";
  officialSources?: string[];
  query?: string;
  queries?: string[];
  lookbackDays: number;
  dateRangeMode?: "rolling" | "custom";
  dateFrom?: string;
  dateTo?: string;
  context?: string;
  requiredTermGroups?: string[][];
  excludedTerms?: string[];
  platformQueries?: Partial<Record<SourcePlatform, string[]>>;
  recommendationSourceUrl?: string;
  includeTopComments?: boolean;
  topCommentsLimit?: number;
  commentLimits?: Partial<Record<"instagram" | "tiktok" | "twitter", number>>;
  commentSelectionStrategy?:
    "representative" | "top_engagement" | "latest_activity" | "deep_investigation";
  scheduleTimes?: Array<{ hour: number; minute: number }> | undefined;
  recurrenceMode?: "daily" | "weekly" | "monthly";
  scheduleWeekdays?: number[];
  scheduleMonthlyDay?: number;
  scheduleMonthlyDays?: number[];
  displayFilters?: Partial<Record<SourcePlatform, SchedulerDisplayFilter>>;
  tasks: EngineActorSchedule[];
  timezone: string;
  targetPerPlatform: number;
}

interface SchedulerDisplayFilter {
  minLikes?: number;
  minComments?: number;
  minViews?: number;
  minShares?: number;
}

type SchedulerEngineConfiguration = EngineActorSchedule | EngineActorGroupSchedule;
type MissionType = "immediate" | "dataset_empty" | "scheduled" | "manual_refresh";
const ACTIVE_SCHEDULER_PLATFORMS = new Set<SourcePlatform>([
  "twitter",
  "instagram",
  "tiktok",
  "news",
]);
const ALL_OFFICIAL_MEDIA_IDS = OFFICIAL_MEDIA_SOURCES.map((source) => source.id);
const ALL_OFFICIAL_MEDIA_DOMAINS = OFFICIAL_MEDIA_SOURCES.map((source) => source.newsDomain);

@Injectable()
export class SchedulerService {
  private readonly logger = new Logger(SchedulerService.name);
  private readonly reanalysisJobs = new Map<
    string,
    {
      id: string;
      workspaceId: string;
      schedulerId: string;
      executionId: string;
      status: "PROCESSING" | "COMPLETED" | "FAILED";
      startedAt: string;
      finishedAt: string | null;
      reportId: string | null;
      errorMessage: string | null;
    }
  >();

  constructor(
    private readonly repository: SchedulerRepository,
    private readonly queueInfrastructure: QueueInfrastructureService,
    private readonly audit: AuditService,
    private readonly engines: EngineService,
    @Optional() private readonly reports?: ReportService,
    @Optional() private readonly thumbnails?: ThumbnailCacheService,
    @Optional() private readonly datasets?: DatasetService,
    @Optional() private readonly readCache?: SchedulerReadCacheService,
  ) {}

  async list(workspaceId: string) {
    const schedulers = await this.repository.list(workspaceId);
    const executionIds = schedulers
      .map(({ executions }) => executions[0]?.id)
      .filter((id): id is string => Boolean(id));
    const coverLoader = (
      this.repository as SchedulerRepository & {
        dailyReportsForExecutions?: SchedulerRepository["dailyReportsForExecutions"];
      }
    ).dailyReportsForExecutions;
    const coverReports =
      typeof coverLoader === "function"
        ? await coverLoader.call(this.repository, workspaceId, executionIds)
        : [];
    const coverSourcesByExecution = new Map<
      string,
      Array<{
        platform: string;
        url: string;
        imageUrl: string;
        commentsCount: number;
      }>
    >();
    for (const report of coverReports) {
      const content = this.jsonRecord(report.content);
      const scraping = this.jsonRecord(content?.scraping);
      const executionId = String(scraping?.schedulerExecutionId ?? "").trim();
      if (!executionId || coverSourcesByExecution.has(executionId)) continue;
      const sources = Array.isArray(content?.sources) ? content.sources : [];
      coverSourcesByExecution.set(
        executionId,
        sources.flatMap((value) => {
          const source = this.jsonRecord(value);
          if (!source) return [];
          const platform = String(source.platform ?? "")
            .trim()
            .toLocaleLowerCase("id-ID");
          if (!["instagram", "tiktok", "twitter"].includes(platform)) return [];
          return [
            {
              platform,
              url: String(source.url ?? "").trim(),
              imageUrl:
                String(source.imageUrl ?? "").trim() ||
                this.thumbnailFromStoredMetadata(source.metadata) ||
                "",
              commentsCount: Math.max(0, Number(source.commentsCount ?? 0) || 0),
            },
          ];
        }),
      );
    }
    return schedulers.map(({ executions, queueItems, ...scheduler }) => {
      const latestExecution = executions[0];
      const payload = this.jsonRecord(queueItems[0]?.payload);
      let configuration = scheduler.configuration;
      try {
        const parsedConfiguration = this.engineConfiguration(scheduler.configuration);
        configuration = this.resolveExecutionDateConfiguration(
          parsedConfiguration,
          scheduler.createdAt,
        ) as unknown as Prisma.JsonValue;
      } catch {
        // Keep legacy or malformed rows visible in the list; detail validation
        // will still report their exact configuration error when opened.
      }
      return {
        ...scheduler,
        configuration,
        dataFilter: this.safeSchedulerDataFilter(configuration),
        coverSources: latestExecution
          ? (coverSourcesByExecution.get(latestExecution.id) ?? [])
          : [],
        activeMission: latestExecution
          ? {
              // The list view only needs progress metadata. Parsing every
              // persisted engine result here made the scheduler page wait on
              // large JSON payloads; the full normalization remains available
              // on the detail/results endpoints.
              ...this.missionProgress(latestExecution, { normalizeOutputs: false }),
              type: typeof payload?.missionType === "string" ? payload.missionType : "scheduled",
              priority:
                typeof payload?.missionPriority === "string" ? payload.missionPriority : "HIGH",
            }
          : null,
      };
    });
  }

  async detail(workspaceId: string, id: string, options: { includeDeleted?: boolean } = {}) {
    const archivedLoader = (
      this.repository as SchedulerRepository & {
        findByIdIncludingDeleted?: SchedulerRepository["findByIdIncludingDeleted"];
      }
    ).findByIdIncludingDeleted;
    const scheduler =
      options.includeDeleted && typeof archivedLoader === "function"
        ? await archivedLoader.call(this.repository, workspaceId, id)
        : await this.repository.findById(workspaceId, id);
    if (!scheduler) {
      throw new NotFoundException(
        "Pantauan harian tidak ditemukan. Tautan ini mungkin berasal dari scheduler yang sudah dihapus atau diganti.",
      );
    }
    const readableScheduler = {
      ...scheduler,
      name: scheduler.deletedAt
        ? this.archivedSchedulerDisplayName(scheduler.name, id)
        : scheduler.name,
    };
    const latestExecution = readableScheduler.executions?.[0];
    const latestQueuePayload = this.jsonRecord(readableScheduler.queueItems?.[0]?.payload);
    const activeMission = latestExecution
      ? {
          ...this.missionProgress(
            {
              ...latestExecution,
              engineJobs: [],
            },
            { normalizeOutputs: false },
          ),
          type:
            typeof latestQueuePayload?.missionType === "string"
              ? latestQueuePayload.missionType
              : "scheduled",
          priority:
            typeof latestQueuePayload?.missionPriority === "string"
              ? latestQueuePayload.missionPriority
              : "HIGH",
        }
      : null;
    const rawConfiguration = this.jsonRecord(readableScheduler.configuration);
    const previewLoader = (
      this.repository as SchedulerRepository & {
        datasetPreviewForSchedule?: SchedulerRepository["datasetPreviewForSchedule"];
      }
    ).datasetPreviewForSchedule;
    if (rawConfiguration?.type !== "engine_actor_group" || typeof previewLoader !== "function") {
      return {
        ...readableScheduler,
        activeMission,
        dataFilter: this.safeSchedulerDataFilter(readableScheduler.configuration),
        datasetPreview: null,
      };
    }

    const parsedConfiguration = this.engineConfiguration(readableScheduler.configuration);
    const configuration =
      parsedConfiguration.type === "engine_actor_group"
        ? this.resolveExecutionDateConfiguration(parsedConfiguration, readableScheduler.createdAt)
        : parsedConfiguration;
    const dataFilter = this.schedulerDataFilter(configuration);

    if (configuration.type !== "engine_actor_group") {
      return {
        ...readableScheduler,
        activeMission,
        configuration: configuration as unknown as Prisma.JsonValue,
        dataFilter,
        datasetPreview: null,
      };
    }
    const queries = configuration.queries?.length
      ? configuration.queries
      : [configuration.query ?? readableScheduler.name];
    const platforms = [...new Set(configuration.tasks.map((task) => task.platform))];
    const dateRange =
      configuration.dateFrom && configuration.dateTo
        ? { from: configuration.dateFrom, to: configuration.dateTo }
        : this.datasetPreviewDateRange();
    const checkedAt = new Date().toISOString();
    try {
      const preview = await previewLoader.call(this.repository, workspaceId, {
        queries,
        platforms,
        dateFrom: dateRange.from,
        dateTo: dateRange.to,
        limitPerPlatform: Math.max(1, configuration.targetPerPlatform),
        ...(configuration.queryMode ? { queryMode: configuration.queryMode } : {}),
        ...(configuration.relevanceMode ? { relevanceMode: configuration.relevanceMode } : {}),
        ...(configuration.displayFilters ? { displayFilters: configuration.displayFilters } : {}),
      });
      return {
        ...readableScheduler,
        activeMission,
        configuration: configuration as unknown as Prisma.JsonValue,
        dataFilter,
        datasetPreview: {
          source: "dataset_center" as const,
          status: preview.total > 0 ? ("READY" as const) : ("NO_MATCH" as const),
          queries,
          dateFrom: dateRange.from,
          dateTo: dateRange.to,
          targetPerPlatform: configuration.targetPerPlatform,
          total: preview.total,
          counts: preview.counts,
          queryCounts: preview.queryCounts,
          items: preview.items,
          checkedAt,
        },
      };
    } catch (error) {
      return {
        ...readableScheduler,
        activeMission,
        configuration: configuration as unknown as Prisma.JsonValue,
        dataFilter,
        datasetPreview: {
          source: "dataset_center" as const,
          status: "SOURCE_ERROR" as const,
          queries,
          dateFrom: dateRange.from,
          dateTo: dateRange.to,
          targetPerPlatform: configuration.targetPerPlatform,
          total: 0,
          counts: {},
          queryCounts: {},
          items: [],
          checkedAt,
          error: error instanceof Error ? error.message : "Dataset Center tidak dapat dibaca",
        },
      };
    }
  }

  private async schedulerIdentity(workspaceId: string, id: string) {
    const identityLoader = (
      this.repository as SchedulerRepository & {
        findIdentity?: SchedulerRepository["findIdentity"];
      }
    ).findIdentity;
    const fullLoader = (this.repository as Partial<SchedulerRepository>).findById;
    const scheduler =
      typeof identityLoader === "function"
        ? await identityLoader.call(this.repository, workspaceId, id)
        : typeof fullLoader === "function"
          ? await fullLoader.call(this.repository, workspaceId, id)
          : await this.detail(workspaceId, id);
    if (!scheduler) {
      throw new NotFoundException(
        "Pantauan harian tidak ditemukan. Tautan ini mungkin berasal dari scheduler yang sudah dihapus atau diganti.",
      );
    }
    return scheduler;
  }

  private async schedulerReadIdentity(workspaceId: string, id: string) {
    const identityLoader = (
      this.repository as SchedulerRepository & {
        findIdentityIncludingDeleted?: SchedulerRepository["findIdentityIncludingDeleted"];
      }
    ).findIdentityIncludingDeleted;
    const scheduler =
      typeof identityLoader === "function"
        ? await identityLoader.call(this.repository, workspaceId, id)
        : await this.schedulerIdentity(workspaceId, id);
    if (!scheduler) {
      throw new NotFoundException(
        "Pantauan harian tidak ditemukan. Data scheduler tidak tersedia pada workspace ini.",
      );
    }
    return scheduler;
  }

  private archivedSchedulerDisplayName(name: string, id: string) {
    const suffix = ` [dihapus:${id}]`;
    return name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
  }

  async create(workspaceId: string, userId: string, input: CreateSchedulerDto) {
    const investigation = input.investigationId
      ? await this.repository.findInvestigation(workspaceId, input.investigationId)
      : await this.repository.findOrCreateDailyMonitoringInvestigation(workspaceId, userId);
    if (!investigation) throw new NotFoundException("Investigation not found");
    const name = input.name.trim();
    if (!name) {
      throw new BadRequestException("Nama laporan harian wajib diisi");
    }
    if (await this.repository.findByName(workspaceId, name)) {
      throw new ConflictException(
        `Nama laporan harian "${name}" sudah digunakan. Gunakan nama yang berbeda.`,
      );
    }
    const configuration = this.engineConfiguration(input.configuration);
    const cronExpression = this.scheduleCronExpression(
      input.triggerType,
      input.cronExpression,
      configuration,
    );
    const nextRunAt = this.nextRun({
      ...input,
      ...(cronExpression ? { cronExpression } : {}),
      timezone: configuration.timezone,
      scheduleTimes: this.scheduleTimesFromConfiguration(configuration),
    });
    let scheduler;
    try {
      const guardedCreate = (
        this.repository as SchedulerRepository & {
          createWithTimingGuard?: SchedulerRepository["createWithTimingGuard"];
        }
      ).createWithTimingGuard;
      const createData = {
        workspaceId,
        investigationId: investigation.id,
        name,
        triggerType: input.triggerType,
        priority: input.priority ?? QueuePriority.NORMAL,
        status:
          input.triggerType === SchedulerTriggerType.MANUAL
            ? SchedulerStatus.CREATED
            : SchedulerStatus.SCHEDULED,
        ...(cronExpression ? { cronExpression } : {}),
        ...(input.intervalSeconds ? { intervalSeconds: input.intervalSeconds } : {}),
        ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
        ...(input.retryDelaySeconds !== undefined
          ? { retryDelaySeconds: input.retryDelaySeconds }
          : {}),
        ...(nextRunAt ? { nextRunAt } : {}),
        configuration: configuration as unknown as Prisma.InputJsonValue,
      };
      scheduler = guardedCreate
        ? await guardedCreate.call(this.repository, createData, (candidates) =>
            this.assertScheduleSpacing(
              {
                name,
                triggerType: input.triggerType,
                cronExpression: cronExpression ?? null,
                configuration,
              },
              candidates,
            ),
          )
        : await this.repository.create(createData);
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          `Nama jadwal "${name}" baru saja digunakan jadwal lain. Muat ulang daftar jadwal, lalu gunakan nama berbeda jika jadwal tersebut masih aktif.`,
        );
      }
      throw error;
    }
    await this.record(workspaceId, userId, "scheduler.create", scheduler.id);
    await this.datasets
      ?.prioritizeScheduleDemand(workspaceId, userId, scheduler.configuration)
      .catch((error: unknown) => {
        this.logger.warn(
          `Priority Dataset bootstrap belum dapat didispatch: ${
            error instanceof Error ? error.message : "unknown error"
          }`,
        );
      });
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
    const cronExpression = this.scheduleCronExpression(
      input.triggerType ?? existing.triggerType,
      input.cronExpression ?? existing.cronExpression ?? undefined,
      configuration,
    );
    const intervalSeconds = input.intervalSeconds ?? existing.intervalSeconds ?? undefined;
    const nextRunAt = this.nextRun({
      triggerType: input.triggerType ?? existing.triggerType,
      ...(cronExpression ? { cronExpression } : {}),
      ...(intervalSeconds ? { intervalSeconds } : {}),
      timezone: configuration.timezone,
      scheduleTimes: this.scheduleTimesFromConfiguration(configuration),
    });
    const updateData = {
      ...(input.investigationId
        ? { investigation: { connect: { id: input.investigationId } } }
        : {}),
      ...(name ? { name } : {}),
      ...(input.triggerType ? { triggerType: input.triggerType } : {}),
      ...(cronExpression ? { cronExpression } : {}),
      ...(input.intervalSeconds ? { intervalSeconds: input.intervalSeconds } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
      ...(input.retryDelaySeconds !== undefined
        ? { retryDelaySeconds: input.retryDelaySeconds }
        : {}),
      configuration: configuration as unknown as Prisma.InputJsonValue,
      // Keep the persisted clock state aligned with the edited trigger. In
      // particular, switching to MANUAL must not leave an old recurring date.
      nextRunAt: existing.status === SchedulerStatus.PAUSED ? null : nextRunAt,
    };
    const guardedUpdate = (
      this.repository as SchedulerRepository & {
        updateWithTimingGuard?: SchedulerRepository["updateWithTimingGuard"];
      }
    ).updateWithTimingGuard;
    const scheduler = guardedUpdate
      ? await guardedUpdate.call(this.repository, workspaceId, id, updateData, (candidates) =>
          this.assertScheduleSpacing(
            {
              name: name ?? existing.name,
              triggerType: input.triggerType ?? existing.triggerType,
              cronExpression: cronExpression ?? null,
              configuration,
            },
            candidates,
          ),
        )
      : await this.repository.update(workspaceId, id, updateData);
    await this.record(workspaceId, userId, "scheduler.update", id);
    await this.datasets
      ?.prioritizeScheduleDemand(workspaceId, userId, scheduler.configuration)
      .catch((error: unknown) => {
        this.logger.warn(
          `Priority Dataset refresh belum dapat didispatch: ${
            error instanceof Error ? error.message : "unknown error"
          }`,
        );
      });
    return scheduler;
  }

  pause(workspaceId: string, userId: string, id: string) {
    return this.transition(workspaceId, userId, id, SchedulerStatus.PAUSED, "paused");
  }

  resume(workspaceId: string, userId: string, id: string) {
    return this.transition(workspaceId, userId, id, SchedulerStatus.SCHEDULED, "resumed");
  }

  async run(
    workspaceId: string,
    userId: string,
    id: string,
    manualRun = false,
    missionType: MissionType = manualRun ? "immediate" : "scheduled",
  ) {
    const scheduler = await this.detail(workspaceId, id);
    if (scheduler.status === SchedulerStatus.CANCELLED) {
      throw new BadRequestException(`Scheduler cannot run while ${scheduler.status.toLowerCase()}`);
    }
    const configuration = this.resolveExecutionDateConfiguration(
      this.engineConfiguration(scheduler.configuration),
      scheduler.createdAt,
    );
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
      // Every execution preloads the date-bounded Dataset Center corpus and
      // then performs one fresh engine pass before comments and AI analysis.
      // Respect the scheduler priority selected by the user, while reserving
      // engine priority 5 for interactive operator runs. Previously every schedule was forced
      // to HIGH, so RabbitMQ could not order two due schedules by configuration.
      const missionPriority = this.scheduleQueuePriority(scheduler.priority);
      const correlationId = `mission-${randomUUID()}`;
      const payload = {
        schedulerId: id,
        schedulerName: scheduler.name,
        schedulerCreatedAt:
          scheduler.createdAt instanceof Date
            ? scheduler.createdAt.toISOString()
            : new Date().toISOString(),
        hasPriorExecutions: (scheduler.executions?.length ?? 0) > 0,
        workspaceId,
        investigationId: scheduler.investigationId,
        userId,
        configuration,
        recurring,
        manualRun,
        missionType,
        missionPriority: this.missionPriorityLabel(missionPriority),
        queuePriority: priorityValue[missionPriority],
        maxRetries: scheduler.maxRetries,
        retryDelaySeconds: scheduler.retryDelaySeconds,
        queuedAt: new Date().toISOString(),
        correlationId,
      };
      const queued = await this.repository.enqueue(
        workspaceId,
        id,
        scheduler.investigationId,
        missionPriority,
        payload as unknown as Prisma.InputJsonValue,
        correlationId,
        nextRunAt,
      );
      try {
        await this.queueInfrastructure.publish(
          { ...payload, executionId: queued.execution.id, queueId: queued.queue.id },
          priorityValue[missionPriority],
        );
        await this.repository.markDispatched(workspaceId, id, SchedulerStatus.QUEUED, nextRunAt);
      } catch (error) {
        await this.repository.markDispatchFailed(
          workspaceId,
          id,
          queued.execution.id,
          queued.queue.id,
          error instanceof Error ? error.message : "Queue dispatch failed",
          recurring ? SchedulerStatus.SCHEDULED : SchedulerStatus.FAILED,
          nextRunAt,
        );
        throw error;
      }
      await this.record(workspaceId, userId, "scheduler.run", id);
      return queued;
    });
  }

  refresh(workspaceId: string, userId: string, id: string) {
    return this.run(workspaceId, userId, id, true, "manual_refresh");
  }

  private scheduleQueuePriority(priority: QueuePriority): QueuePriority {
    return priority === QueuePriority.HIGHEST ? QueuePriority.HIGH : priority;
  }

  private missionPriorityLabel(priority: QueuePriority): "CRITICAL" | "HIGH" | "NORMAL" | "LOW" {
    if (priority === QueuePriority.HIGH || priority === QueuePriority.HIGHEST) return "HIGH";
    if (priority === QueuePriority.NORMAL) return "NORMAL";
    return "LOW";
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
    await this.schedulerReadIdentity(workspaceId, id);
    return this.repository.history(workspaceId, id);
  }

  async queue(workspaceId: string, id: string) {
    await this.schedulerReadIdentity(workspaceId, id);
    return this.repository.queue(workspaceId, id);
  }

  async metrics(workspaceId: string, id: string) {
    await this.schedulerReadIdentity(workspaceId, id);
    return this.repository.metrics(workspaceId, id);
  }

  async executions(workspaceId: string, id: string) {
    await this.schedulerReadIdentity(workspaceId, id);
    const executions = await this.repository.executions(workspaceId, id);
    return executions.map((execution) =>
      this.serializeExecution(execution, { normalizeOutputs: false }),
    );
  }

  async executionStatus(workspaceId: string, schedulerId: string, executionId: string) {
    const load = async () => {
      await this.schedulerReadIdentity(workspaceId, schedulerId);
      const execution = await this.repository.executionDetail(
        workspaceId,
        schedulerId,
        executionId,
        false,
      );
      if (!execution) throw new NotFoundException("Scheduler execution not found");

      const latestUpdate = execution.engineJobs.reduce(
        (latest, job) => Math.max(latest, job.updatedAt.getTime()),
        execution.updatedAt.getTime(),
      );
      return {
        id: execution.id,
        status: execution.status.toLowerCase(),
        startedAt: execution.startedAt?.toISOString() ?? null,
        finishedAt: execution.finishedAt?.toISOString() ?? null,
        durationMs: execution.durationMs,
        validationStatus: execution.validationStatus ?? "PENDING",
        mission: this.missionProgress(execution, { normalizeOutputs: false }),
        dataVersion: `${execution.status}:${latestUpdate}`,
      };
    };

    return this.readCache
      ? this.readCache.remember(`status:${workspaceId}:${schedulerId}:${executionId}`, 2, load)
      : load();
  }

  async executionDetail(workspaceId: string, schedulerId: string, executionId: string) {
    await this.schedulerReadIdentity(workspaceId, schedulerId);
    const historyLoader = (
      this.repository as SchedulerRepository & {
        dailyReportsForExecution?: SchedulerRepository["dailyReportsForExecution"];
      }
    ).dailyReportsForExecution;
    const persistedReports =
      typeof historyLoader === "function"
        ? await historyLoader.call(this.repository, workspaceId, executionId)
        : [];
    // A persisted report already contains the normalized evidence required by
    // the terminal analysis screen. Avoid loading and serializing multi-megabyte
    // raw provider payloads in that case. Small active/legacy executions still
    // receive job output for fallback rendering; large missions use persisted
    // progress and Dataset Center sources so the status endpoint stays responsive.
    const executionMetadata = await this.repository.executionDetail(
      workspaceId,
      schedulerId,
      executionId,
      false,
    );
    if (!executionMetadata) throw new NotFoundException("Scheduler execution not found");
    const includeJobOutput =
      persistedReports.length === 0 && executionMetadata.engineJobs.length <= 40;
    const execution = includeJobOutput
      ? ((await this.repository.executionDetail(workspaceId, schedulerId, executionId, true)) ??
        executionMetadata)
      : executionMetadata;
    const legacyDailyReport =
      typeof historyLoader === "function"
        ? null
        : await this.repository.dailyReportForExecution(workspaceId, executionId);
    const dailyReports =
      typeof historyLoader === "function"
        ? persistedReports
        : legacyDailyReport
          ? [legacyDailyReport]
          : [];
    const reportHistory = await Promise.all(
      dailyReports.map((report) =>
        this.hydrateDailyReportSources(
          workspaceId,
          this.serializeDailyReport(report),
          false,
          false,
        ),
      ),
    );
    const liveSources =
      reportHistory.length > 0
        ? []
        : await this.executionLiveSources(
            workspaceId,
            execution.engineJobs,
            execution.progressState,
          );
    return {
      ...this.serializeExecution(execution, { normalizeOutputs: includeJobOutput }),
      dailyReport: reportHistory[0] ?? null,
      analysisHistory: reportHistory,
      selectionWindow: this.executionSelectionWindow(execution.engineJobs, execution.progressState),
      liveSources,
      jobs: execution.engineJobs.map((job) => {
        const normalizedOutput = includeJobOutput
          ? normalizeEngineResult(job.output, job.input)
          : null;
        const output = this.jsonRecord(normalizedOutput);
        return {
          id: job.id,
          platform: job.engine.platform,
          engineName: job.engine.name,
          actor: this.jobActor(job.input),
          jobId: job.externalJobId ?? job.id,
          status: job.status.toLowerCase(),
          records: includeJobOutput ? engineResultRecords(normalizedOutput) : 0,
          target: job.target,
          errorMessage: job.errorMessage,
          result: includeJobOutput ? (output?.result ?? normalizedOutput) : null,
          retrievedAt:
            typeof output?.retrievedAt === "string"
              ? output.retrievedAt
              : (job.finishedAt?.toISOString() ?? job.updatedAt.toISOString()),
        };
      }),
    };
  }

  private executionSelectionWindow(
    jobs: Array<{ input: Prisma.JsonValue }>,
    progressState?: Prisma.JsonValue | null,
  ): {
    dateFrom: string;
    dateTo: string;
    lookbackDays: number;
    dateRangeMode: "rolling" | "custom";
  } | null {
    const persistedWindow = this.jsonRecord(this.jsonRecord(progressState)?.selectionWindow);
    const persistedFrom = String(persistedWindow?.dateFrom ?? "");
    const persistedTo = String(persistedWindow?.dateTo ?? "");
    const persistedDays = Number(persistedWindow?.lookbackDays);
    if (/^\d{4}-\d{2}-\d{2}$/.test(persistedFrom) && /^\d{4}-\d{2}-\d{2}$/.test(persistedTo)) {
      return {
        dateFrom: persistedFrom,
        dateTo: persistedTo,
        lookbackDays: Number.isInteger(persistedDays) && persistedDays > 0 ? persistedDays : 7,
        dateRangeMode: persistedWindow?.dateRangeMode === "custom" ? "custom" : "rolling",
      };
    }
    let dateFrom = "";
    let dateTo = "";
    let lookbackDays: number | undefined;
    for (const job of jobs) {
      const params = this.jsonRecord(this.jsonRecord(job.input)?.params);
      const candidateFrom = String(params?.date_from ?? params?.dateFrom ?? "");
      const candidateTo = String(params?.date_to ?? params?.dateTo ?? "");
      const candidateDays = Number(params?.lookback_days ?? params?.lookbackDays ?? params?.days);
      if (!dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(candidateFrom)) dateFrom = candidateFrom;
      if (!dateTo && /^\d{4}-\d{2}-\d{2}$/.test(candidateTo)) dateTo = candidateTo;
      if (!lookbackDays && Number.isInteger(candidateDays) && candidateDays > 0) {
        lookbackDays = candidateDays;
      }
      if (dateFrom && dateTo && lookbackDays) break;
    }
    if (!dateFrom || !dateTo) return null;
    return { dateFrom, dateTo, lookbackDays: lookbackDays ?? 7, dateRangeMode: "rolling" };
  }

  private async executionLiveSources(
    workspaceId: string,
    jobs: Array<{
      target: string;
      input: Prisma.JsonValue;
      engine: { platform: string };
    }>,
    progressState?: Prisma.JsonValue | null,
  ): Promise<unknown[]> {
    const progress = this.jsonRecord(progressState);
    const persistedReferences = Array.isArray(progress?.selectedSources)
      ? progress.selectedSources
          .map((source) => this.jsonRecord(source))
          .filter((source): source is Record<string, unknown> => Boolean(source))
      : [];
    const commentReferences = jobs.flatMap((job) => {
      const input = this.jsonRecord(job.input);
      const actor = String(input?.actor ?? "");
      const taskKey = String(input?.schedulerTaskKey ?? "");
      if (!/comments|replies/i.test(actor) && !taskKey.startsWith("scheduler-comment:")) {
        return [];
      }
      const params = this.jsonRecord(input?.params);
      const selection = this.jsonRecord(input?.commentSelection);
      const datasetPostId = String(params?.dataset_post_id ?? "").trim();
      const url = String(
        params?.post_url ??
          params?.reel_url ??
          params?.tweet_url ??
          params?.url ??
          job.target ??
          "",
      ).trim();
      if (!datasetPostId && !url) return [];
      return [
        {
          ...(datasetPostId ? { datasetPostId } : {}),
          platform: job.engine.platform,
          query: String(selection?.keyword ?? ""),
          matchedQueries: selection?.keyword ? [String(selection.keyword)] : [],
          author: "",
          caption: "",
          url,
          imageUrl: "",
          postedAt: "",
          likesCount: 0,
          viewsCount: 0,
          commentsCount: 0,
          sharesCount: 0,
          topComments: [],
        },
      ];
    });
    const references = persistedReferences.length > 0 ? persistedReferences : commentReferences;
    if (references.length === 0) return [];
    const unique = references.filter((source, index, values) => {
      const identity =
        String(source.datasetPostId ?? "") || this.canonicalSourceUrl(String(source.url ?? ""));
      return (
        identity.length > 0 &&
        values.findIndex(
          (candidate) =>
            (String(candidate.datasetPostId ?? "") ||
              this.canonicalSourceUrl(String(candidate.url ?? ""))) === identity,
        ) === index
      );
    });
    const hydrated = await this.hydrateDailyReportSources(workspaceId, { sources: unique }, true);
    return hydrated.sources;
  }

  async removeExecution(
    workspaceId: string,
    userId: string,
    schedulerId: string,
    executionId: string,
  ) {
    await this.schedulerIdentity(workspaceId, schedulerId);
    const execution = await this.repository.executionDetail(
      workspaceId,
      schedulerId,
      executionId,
      false,
    );
    if (!execution) throw new NotFoundException("Riwayat eksekusi tidak ditemukan");
    if (execution.status !== JobStatus.CANCELLED) {
      throw new BadRequestException(
        "Hanya riwayat eksekusi berstatus canceled yang dapat dihapus.",
      );
    }

    const result = await this.repository.deleteExecution(workspaceId, schedulerId, executionId);
    if (result.count !== 1) throw new NotFoundException("Riwayat eksekusi tidak ditemukan");
    await this.record(workspaceId, userId, "scheduler.execution.delete", executionId);
    return { deleted: true, id: executionId };
  }

  async reanalyzeExecution(
    workspaceId: string,
    userId: string,
    schedulerId: string,
    executionId: string,
  ) {
    const scheduler = await this.detail(workspaceId, schedulerId);
    const execution = await this.repository.executionDetail(
      workspaceId,
      schedulerId,
      executionId,
      false,
    );
    if (!execution) throw new NotFoundException("Scheduler execution not found");
    if (["CREATED", "QUEUED", "RUNNING", "RETRYING"].includes(String(execution.status))) {
      throw new ConflictException(
        "Eksekusi masih berjalan. Analisis ulang hanya tersedia setelah collector selesai agar sumber tidak berubah di tengah proses.",
      );
    }
    if (!this.reports) throw new ConflictException("Layanan Report AI belum tersedia");
    const existingReports = await this.repository.dailyReportsForExecution(
      workspaceId,
      executionId,
    );
    const latest = existingReports[0];
    if (!latest) throw new NotFoundException("Laporan analisis untuk eksekusi ini belum tersedia");
    const previousContent = this.jsonRecord(latest.content);
    const serialized = await this.hydrateDailyReportSources(
      workspaceId,
      this.serializeDailyReport(latest),
      false,
      true,
    );
    const scheduleCorpus = this.scheduleCommentCorpus(previousContent, serialized.sources);
    const sources: Array<Record<string, unknown>> = serialized.sources
      .map((source) => this.jsonRecord(source))
      .filter((source): source is Record<string, unknown> => Boolean(source))
      .map((source) => {
        const comments = this.scheduleCommentsForSource(source, scheduleCorpus);
        const displayLimit = this.scheduleSourceCommentLimit(source);
        return {
          ...source,
          topComments: comments.slice(0, displayLimit),
          analysisComments: comments,
        };
      });
    if (sources.length === 0) {
      throw new ConflictException("Sumber laporan belum tersedia untuk analisis ulang");
    }
    const startedAt = Date.now();
    const generated = await this.reports.analyzeDatabaseSources(
      serialized.context || `Analisa ulang pantauan harian ${scheduler.name}.`,
      serialized.title,
      sources,
      { requireLiveAi: true },
    );
    const displaySources = sources.map((source) => {
      const displaySource = { ...source };
      delete displaySource.analysisComments;
      return displaySource;
    });
    const persistedScheduleCorpus = sources.flatMap((source) => {
      const comments = Array.isArray(source.analysisComments) ? source.analysisComments : [];
      if (comments.length === 0) return [];
      return [
        {
          datasetPostId: source.datasetPostId ?? null,
          platform: String(source.platform ?? "unknown"),
          url: String(source.url ?? ""),
          capturedCount: comments.length,
          comments,
        },
      ];
    });
    const previousScraping = this.jsonRecord(previousContent?.scraping);
    await this.reports.create(workspaceId, userId, {
      investigationId: scheduler.investigationId,
      title: serialized.title,
      content: {
        ...previousContent,
        summary: generated.analysis.summary,
        aiAnalysis: generated.analysis,
        commentStanceAnalysis: generated.commentStance,
        intelligenceAnalysis: generated.intelligence,
        whatsappSummary: generated.whatsapp.text,
        aiStatus: {
          degraded:
            generated.analysis.degraded ||
            generated.intelligence.degraded ||
            generated.whatsapp.degraded,
          models: [
            ...new Set(
              [
                generated.analysis.model,
                generated.intelligence.model,
                generated.whatsapp.model,
              ].filter(Boolean),
            ),
          ],
          providerWarnings: [
            ...new Set(
              [
                generated.analysis.providerWarning,
                generated.intelligence.providerWarning,
                generated.whatsapp.providerWarning,
              ].filter((value): value is string => Boolean(value)),
            ),
          ],
        },
        scraping: {
          ...previousScraping,
          reanalyzedAt: new Date().toISOString(),
          previousReportId: latest.id,
        },
        processingMetrics: {
          reportStartedAt: new Date(startedAt).toISOString(),
          reportFinishedAt: new Date().toISOString(),
          analysisDurationMs: Date.now() - startedAt,
          totalDurationMs: Date.now() - startedAt,
        },
        scheduleCommentCorpus: persistedScheduleCorpus,
        sources: displaySources,
      },
    });
    await this.record(workspaceId, userId, "scheduler.analysis.rerun", executionId);
    return this.executionDetail(workspaceId, schedulerId, executionId);
  }

  async startReanalysis(
    workspaceId: string,
    userId: string,
    schedulerId: string,
    executionId: string,
  ) {
    await this.schedulerIdentity(workspaceId, schedulerId);
    const active = [...this.reanalysisJobs.values()].find(
      (job) =>
        job.workspaceId === workspaceId &&
        job.schedulerId === schedulerId &&
        job.executionId === executionId &&
        job.status === "PROCESSING",
    );
    if (active) return this.serializeReanalysisJob(active);

    const job = {
      id: randomUUID(),
      workspaceId,
      schedulerId,
      executionId,
      status: "PROCESSING" as const,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      reportId: null,
      errorMessage: null,
    };
    this.reanalysisJobs.set(job.id, job);
    void this.reanalyzeExecution(workspaceId, userId, schedulerId, executionId)
      .then((detail) => {
        const current = this.reanalysisJobs.get(job.id);
        if (!current) return;
        current.status = "COMPLETED";
        current.finishedAt = new Date().toISOString();
        current.reportId = detail.dailyReport?.id ?? null;
      })
      .catch((error: unknown) => {
        const current = this.reanalysisJobs.get(job.id);
        if (!current) return;
        const message = error instanceof Error ? error.message : "Analisis ulang AI gagal";
        current.status = "FAILED";
        current.finishedAt = new Date().toISOString();
        current.errorMessage = message;
        this.logger.error(
          `Scheduler reanalysis ${job.id} failed for execution ${executionId}: ${message}`,
        );
      });
    return this.serializeReanalysisJob(job);
  }

  async reanalysisStatus(
    workspaceId: string,
    schedulerId: string,
    executionId: string,
    jobId: string,
  ) {
    await this.schedulerIdentity(workspaceId, schedulerId);
    const job = this.reanalysisJobs.get(jobId);
    if (
      !job ||
      job.workspaceId !== workspaceId ||
      job.schedulerId !== schedulerId ||
      job.executionId !== executionId
    ) {
      // Browser storage survives an API deploy while this lightweight job map
      // intentionally does not. Return a terminal ticket so the FE can release
      // its loading state immediately without treating normal restart recovery
      // as an unhandled HTTP 404.
      const recoveredAt = new Date().toISOString();
      return {
        id: jobId,
        status: "FAILED" as const,
        startedAt: recoveredAt,
        finishedAt: recoveredAt,
        reportId: null,
        errorMessage:
          "Analisis ulang sebelumnya terputus karena layanan API dimulai ulang. Pilih combo aktif yang sehat lalu klik Analisis Ulang kembali.",
      };
    }
    // Keep polling responses small and fast. A completed report can contain hundreds
    // of hydrated sources; embedding it here makes the status request vulnerable to
    // reverse-proxy timeouts. The web client fetches executionDetail separately with
    // its dedicated long timeout after observing COMPLETED.
    return this.serializeReanalysisJob(job);
  }

  private serializeReanalysisJob(job: {
    id: string;
    status: "PROCESSING" | "COMPLETED" | "FAILED";
    startedAt: string;
    finishedAt: string | null;
    reportId: string | null;
    errorMessage: string | null;
  }) {
    return {
      id: job.id,
      status: job.status,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      reportId: job.reportId,
      errorMessage: job.errorMessage,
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
    const commentStance =
      this.jsonRecord(content?.commentStanceAnalysis) ?? this.jsonRecord(analysis?.commentStance);
    const intelligence = this.jsonRecord(content?.intelligenceAnalysis);
    const scraping = this.jsonRecord(content?.scraping);
    const aiStatus = this.jsonRecord(content?.aiStatus);
    const processingMetrics = this.jsonRecord(content?.processingMetrics);
    const issues = this.publicAnalysisArray(analysis?.issues);
    const findings = this.publicAnalysisArray(analysis?.findings);
    const recommendations = this.publicAnalysisArray(analysis?.recommendations);
    const narrativeIssues = this.publicAnalysisArray(intelligence?.actorsAndNarratives).filter(
      (item) => /\b(?:isu|narasi)\b/i.test(item),
    );
    const keyJudgments = this.publicAnalysisArray(intelligence?.keyJudgments);
    const intelligenceGaps = this.publicAnalysisArray(intelligence?.intelligenceGaps);
    const priorityActions = this.publicAnalysisArray(intelligence?.priorityActions);
    const sourceStanceIndex = this.reportSourceStanceIndex(commentStance);
    const sources = Array.isArray(content?.sources)
      ? content.sources.flatMap((value) => {
          const source = this.jsonRecord(value);
          if (!source) return [];
          const stance = this.reportSourceStance(source, sourceStanceIndex);
          const displayLimit = this.scheduleSourceCommentLimit(source, scraping);
          return [
            {
              ...source,
              stance: stance.value,
              stanceBasis: stance.basis,
              topComments: Array.isArray(source.topComments)
                ? source.topComments.slice(0, displayLimit)
                : [],
              topCommentsLimit: displayLimit,
            },
          ];
        })
      : [];
    const commentCorpus = this.scheduleCommentCorpusStats(content, sources);
    const classifiedCommentCount = ["pro", "kontra", "netral"].reduce(
      (total, group) =>
        total + (Array.isArray(commentStance?.[group]) ? commentStance[group].length : 0),
      0,
    );
    const baseStanceOverview = this.readableAnalysisText(commentStance?.overview);
    const stanceOverview =
      commentCorpus.uniqueCount > classifiedCommentCount
        ? `${baseStanceOverview} Dari ${commentCorpus.uniqueCount} komentar unik yang tersimpan, ${classifiedCommentCount} komentar diklasifikasikan. ${commentCorpus.uniqueCount - classifiedCommentCount} komentar lainnya tidak dianggap netral.`.trim()
        : baseStanceOverview;
    return {
      id: report.id,
      title: report.title,
      status: report.status.toLowerCase(),
      updatedAt: report.updatedAt.toISOString(),
      mode: scraping?.mode === "hashtag" ? "hashtag" : "keyword",
      context: typeof scraping?.context === "string" ? scraping.context : "",
      queries: this.stringArray(scraping?.queries),
      summary: this.publicAnalysisText(analysis?.summary),
      sourceOverview: this.publicAnalysisArray(analysis?.sourceOverview),
      controversialCommentInsights: this.publicAnalysisArray(
        analysis?.controversialCommentInsights,
      ),
      issues: (issues.length > 0
        ? issues
        : narrativeIssues.length > 0
          ? narrativeIssues
          : keyJudgments
      ).slice(0, 5),
      findings: (findings.length > 0 ? findings : keyJudgments).slice(0, 5),
      recommendations: (recommendations.length > 0
        ? recommendations
        : intelligenceGaps.length > 0
          ? intelligenceGaps
          : priorityActions
      ).slice(0, 5),
      sentiment: typeof analysis?.sentiment === "string" ? analysis.sentiment : "Tidak ditentukan",
      proContra: {
        overview: stanceOverview,
        proAnalysis: this.readableAnalysisText(commentStance?.proAnalysis),
        kontraAnalysis: this.readableAnalysisText(commentStance?.kontraAnalysis),
        neutralAnalysis: this.readableAnalysisText(commentStance?.neutralAnalysis),
        keyDifferences: this.stringArray(commentStance?.keyDifferences),
        proCount: Array.isArray(commentStance?.pro) ? commentStance.pro.length : 0,
        kontraCount: Array.isArray(commentStance?.kontra) ? commentStance.kontra.length : 0,
        neutralCount: Array.isArray(commentStance?.netral) ? commentStance.netral.length : 0,
      },
      sourceCount: typeof analysis?.sourceCount === "number" ? analysis.sourceCount : 0,
      failedJobs: typeof analysis?.failedJobs === "number" ? analysis.failedJobs : 0,
      executiveSummary: this.publicAnalysisText(intelligence?.executiveSummary),
      situationOverview: this.publicAnalysisText(intelligence?.situationOverview),
      impactAssessment: this.publicAnalysisText(intelligence?.impactAssessment),
      outlook: this.publicAnalysisText(intelligence?.outlook),
      keyJudgments,
      threatAssessment: this.publicAnalysisText(intelligence?.threatAssessment),
      indicators: this.stringArray(intelligence?.indicators),
      intelligenceGaps,
      priorityActions,
      confidence:
        typeof intelligence?.confidence === "string" ? intelligence.confidence : "tidak ditentukan",
      whatsappSummary:
        typeof content?.whatsappSummary === "string"
          ? this.publicWhatsappSummary(content.whatsappSummary)
          : "",
      aiModel: this.stringArray(aiStatus?.models).join(", ") || null,
      aiDegraded:
        typeof aiStatus?.degraded === "boolean"
          ? aiStatus.degraded
          : analysis?.degraded === true || intelligence?.degraded === true,
      aiProviderWarning: this.aiProviderStatusMessage(
        this.stringArray(aiStatus?.providerWarnings).join(" ") ||
          (typeof analysis?.providerWarning === "string" ? analysis.providerWarning : null) ||
          (typeof intelligence?.providerWarning === "string" ? intelligence.providerWarning : null),
      ),
      processingMetrics: {
        queuedAt:
          typeof processingMetrics?.queuedAt === "string" ? processingMetrics.queuedAt : null,
        reportStartedAt:
          typeof processingMetrics?.reportStartedAt === "string"
            ? processingMetrics.reportStartedAt
            : null,
        reportFinishedAt:
          typeof processingMetrics?.reportFinishedAt === "string"
            ? processingMetrics.reportFinishedAt
            : null,
        analysisDurationMs:
          typeof processingMetrics?.analysisDurationMs === "number"
            ? processingMetrics.analysisDurationMs
            : null,
        totalDurationMs:
          typeof processingMetrics?.totalDurationMs === "number"
            ? processingMetrics.totalDurationMs
            : null,
      },
      commentCorpus,
      sources,
    };
  }

  private reportSourceStanceIndex(commentStance: Record<string, unknown> | null) {
    const index: ReportSourceStanceIndex = {
      byId: new Map<string, ReportSourceStance>(),
      byFingerprint: new Map<string, ReportSourceStance>(),
    };
    if (!commentStance) return index;

    for (const [key, value] of [
      ["pro", "PRO"],
      ["kontra", "KONTRA"],
      ["netral", "NETRAL"],
    ] as const) {
      const entries = commentStance[key];
      if (!Array.isArray(entries)) continue;
      for (const entryValue of entries) {
        const entry = this.jsonRecord(entryValue);
        if (!entry) continue;
        const id = String(entry.commentId ?? entry.id ?? "").trim();
        if (id) index.byId.set(id, value);
        const fingerprint = this.reportCommentFingerprint(entry.author, entry.text);
        if (fingerprint) index.byFingerprint.set(fingerprint, value);
      }
    }
    return index;
  }

  private reportSourceStance(
    source: Record<string, unknown>,
    index: ReportSourceStanceIndex,
  ): {
    value: ReportSourceStance;
    basis: "source_metadata" | "classified_comments" | "unavailable";
  } {
    const metadata = this.jsonRecord(source.metadata);
    const explicit = this.normalizedReportStance(
      source.stance ??
        source.sentiment ??
        source.sikap ??
        metadata?.stance ??
        metadata?.sentiment ??
        metadata?.sikap,
    );
    if (explicit) return { value: explicit, basis: "source_metadata" };

    const counts: Record<Exclude<ReportSourceStance, "BELUM DINILAI">, number> = {
      PRO: 0,
      KONTRA: 0,
      NETRAL: 0,
    };
    const comments = Array.isArray(source.topComments) ? source.topComments : [];
    for (const value of comments) {
      const comment = this.jsonRecord(value);
      if (!comment) continue;
      const id = String(comment.commentId ?? comment.id ?? "").trim();
      const fingerprint = this.reportCommentFingerprint(comment.author, comment.text);
      const stance = (id ? index.byId.get(id) : undefined) ?? index.byFingerprint.get(fingerprint);
      if (stance && stance !== "BELUM DINILAI") counts[stance] += 1;
    }

    const ranked = (Object.entries(counts) as Array<[keyof typeof counts, number]>).sort(
      (left, right) => right[1] - left[1],
    );
    if (!ranked[0] || ranked[0][1] === 0) {
      return { value: "BELUM DINILAI", basis: "unavailable" };
    }
    if (ranked[1] && ranked[0][1] === ranked[1][1]) {
      return { value: "NETRAL", basis: "classified_comments" };
    }
    return { value: ranked[0][0], basis: "classified_comments" };
  }

  private normalizedReportStance(
    value: unknown,
  ): Exclude<ReportSourceStance, "BELUM DINILAI"> | null {
    if (typeof value !== "string") return null;
    const normalized = value
      .trim()
      .toLocaleLowerCase("id-ID")
      .replace(/[\s_-]+/g, " ");
    if (["pro", "positive", "positif", "support", "mendukung"].includes(normalized)) {
      return "PRO";
    }
    if (["kontra", "contra", "negative", "negatif", "oppose", "menolak"].includes(normalized)) {
      return "KONTRA";
    }
    if (["netral", "neutral"].includes(normalized)) return "NETRAL";
    return null;
  }

  private reportCommentFingerprint(author: unknown, text: unknown): string {
    if (typeof text !== "string" || !text.trim()) return "";
    const normalizedAuthor =
      typeof author === "string" ? author.trim().toLocaleLowerCase("id-ID") : "";
    const normalizedText = text.trim().toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
    return `${normalizedAuthor}|${normalizedText}`;
  }

  private rankedScheduleComments(values: unknown[]): Array<Record<string, unknown>> {
    const unique = new Map<string, Record<string, unknown>>();
    for (const value of values) {
      const comment = this.jsonRecord(value);
      if (!comment) continue;
      const text = String(comment.text ?? comment.comment ?? comment.content ?? "").trim();
      if (!text) continue;
      const author = String(
        comment.author ??
          comment.authorUsername ??
          comment.author_username ??
          comment.username ??
          "pengguna",
      ).trim();
      const id = String(comment.id ?? comment.commentId ?? comment.comment_id ?? "").trim();
      const fingerprint = id ? `id:${id}` : this.reportCommentFingerprint(author, text);
      const normalized = {
        ...comment,
        ...(id ? { id } : {}),
        author: author || "pengguna",
        text,
        likes: Number(comment.likes ?? comment.likeCount ?? comment.like_count ?? 0) || 0,
        replies: Number(comment.replies ?? comment.replyCount ?? comment.reply_count ?? 0) || 0,
      };
      const current = unique.get(fingerprint);
      if (!current || Number(normalized.likes) > Number(current.likes ?? 0)) {
        unique.set(fingerprint, normalized);
      }
    }
    return [...unique.values()].sort((left, right) => {
      const likes = Number(right.likes ?? 0) - Number(left.likes ?? 0);
      if (likes !== 0) return likes;
      return Number(right.replies ?? 0) - Number(left.replies ?? 0);
    });
  }

  private scheduleCommentCorpus(
    content: Record<string, unknown> | null,
    legacySources: unknown[],
  ): Map<string, Array<Record<string, unknown>>> {
    const result = new Map<string, Array<Record<string, unknown>>>();
    const entries = Array.isArray(content?.scheduleCommentCorpus)
      ? content.scheduleCommentCorpus
      : [];
    const register = (source: Record<string, unknown>, values: unknown[]) => {
      const comments = this.rankedScheduleComments(values);
      const id = String(source.datasetPostId ?? "").trim();
      const platform = String(source.platform ?? "").toLocaleLowerCase("id-ID");
      const url = String(source.url ?? "");
      if (id) result.set(`id:${id}`, comments);
      if (url) result.set(`url:${platform}|${this.canonicalSourceUrl(url)}`, comments);
    };
    for (const value of entries) {
      const entry = this.jsonRecord(value);
      if (!entry || !Array.isArray(entry.comments)) continue;
      register(entry, entry.comments);
    }
    if (result.size === 0) {
      for (const value of legacySources) {
        const source = this.jsonRecord(value);
        if (!source || !Array.isArray(source.topComments)) continue;
        register(source, source.topComments);
      }
    }
    return result;
  }

  private scheduleCommentsForSource(
    source: Record<string, unknown>,
    corpus: Map<string, Array<Record<string, unknown>>>,
  ): Array<Record<string, unknown>> {
    const id = String(source.datasetPostId ?? "").trim();
    if (id && corpus.has(`id:${id}`)) return corpus.get(`id:${id}`) ?? [];
    const platform = String(source.platform ?? "").toLocaleLowerCase("id-ID");
    const url = String(source.url ?? "");
    if (url) return corpus.get(`url:${platform}|${this.canonicalSourceUrl(url)}`) ?? [];
    return [];
  }

  private scheduleCommentCorpusStats(
    content: Record<string, unknown> | null,
    sources: Array<Record<string, unknown>>,
  ) {
    const corpus = this.scheduleCommentCorpus(content, sources);
    const uniqueLists = new Set(corpus.values());
    const fingerprints = new Set<string>();
    const platformCounts: Record<string, number> = {};
    let capturedCount = 0;
    for (const comments of uniqueLists) {
      capturedCount += comments.length;
      for (const comment of comments) {
        const fingerprint =
          String(comment.id ?? "").trim() ||
          this.reportCommentFingerprint(comment.author, comment.text);
        if (fingerprint) fingerprints.add(fingerprint);
      }
    }
    for (const source of sources) {
      const comments = this.scheduleCommentsForSource(source, corpus);
      if (comments.length === 0) continue;
      const platform = String(source.platform ?? "unknown").toLocaleLowerCase("id-ID");
      platformCounts[platform] = (platformCounts[platform] ?? 0) + comments.length;
    }
    return {
      scope: "schedule" as const,
      capturedCount,
      uniqueCount: fingerprints.size,
      displayedLimitPerPost: Math.max(
        1,
        ...sources.map((source) => this.scheduleSourceCommentLimit(source)),
      ),
      platformCounts,
    };
  }

  private scheduleSourceCommentLimit(
    source: Record<string, unknown>,
    scraping: Record<string, unknown> | null = null,
  ): number {
    const platform = String(source.platform ?? "").toLocaleLowerCase("id-ID");
    const configuredLimits = this.jsonRecord(scraping?.commentLimits);
    const perSource = Number(source.topCommentsLimit);
    const perPlatform = Number(configuredLimits?.[platform]);
    const fallback = Number(scraping?.topCommentsLimit);
    const requested = Number.isFinite(perSource)
      ? perSource
      : Number.isFinite(perPlatform)
        ? perPlatform
        : Number.isFinite(fallback)
          ? fallback
          : 10;
    return Math.min(100, Math.max(1, Math.trunc(requested)));
  }

  private async hydrateDailyReportSources<T extends { sources: unknown[] }>(
    workspaceId: string,
    report: T,
    _includeUnlikedComments = false,
    resolveThumbnails = true,
  ): Promise<T> {
    // Kept in the private signature for legacy/live callers. Both paths now
    // expose valid zero-like comments, so this flag no longer changes data.
    void _includeUnlikedComments;
    const sources = report.sources
      .map((source) => this.jsonRecord(source))
      .filter((source): source is Record<string, unknown> => Boolean(source));
    if (sources.length === 0) return report;
    const ids = sources.map((source) => String(source.datasetPostId ?? "")).filter(Boolean);
    const urls = sources.map((source) => String(source.url ?? "")).filter(Boolean);
    const externalIds = urls.flatMap((url) => {
      const match = url.match(/\/(?:status|video|p|reel|reels)\/([^/?#]+)/i)?.[1];
      return match ? [match] : [];
    });
    const posts = await this.repository.dailySourceDatasetPosts(workspaceId, {
      ids: [...new Set(ids)],
      urls: [...new Set(urls)],
      externalIds: [...new Set(externalIds)],
    });
    const byId = new Map(posts.map((post) => [post.id, post]));
    const byCanonicalUrl = new Map(
      posts
        .filter((post) => post.sourceUrl)
        .map((post) => [`${post.platform}|${this.canonicalSourceUrl(post.sourceUrl!)}`, post]),
    );
    const hydrated = await Promise.all(
      sources.map(async (source) => {
        const platform = String(source.platform ?? "").toLocaleLowerCase("id-ID");
        const url = String(source.url ?? "");
        const post =
          byId.get(String(source.datasetPostId ?? "")) ??
          byCanonicalUrl.get(`${platform}|${this.canonicalSourceUrl(url)}`);
        if (!post) return source;
        const sourceImageUrl = String(source.imageUrl ?? "").trim() || null;
        const metadataImageUrl = this.thumbnailFromStoredMetadata(post.metadata) ?? sourceImageUrl;
        let imageUrl = post.thumbnailUrl ?? sourceImageUrl ?? "";
        if (
          resolveThumbnails &&
          this.thumbnails &&
          ["instagram", "tiktok", "twitter"].includes(platform)
        ) {
          const resolved = await this.thumbnails.resolveForPost(
            platform,
            post.thumbnailUrl,
            post.sourceUrl ?? url,
            metadataImageUrl,
          );
          imageUrl = resolved ?? "";
          if (resolved !== post.thumbnailUrl) {
            await this.repository
              .updateDailySourceThumbnail(workspaceId, post.id, post.thumbnailUrl, resolved)
              .catch((error: unknown) => {
                this.logger.warn(
                  `Thumbnail schedule ${post.id} berhasil dipulihkan tetapi gagal disimpan: ${
                    error instanceof Error ? error.message : "unknown error"
                  }`,
                );
              });
          }
        }
        const reportMatchedQueries = Array.isArray(source.matchedQueries)
          ? source.matchedQueries
              .map(String)
              .map((value) => value.trim())
              .filter(Boolean)
          : [];
        const reportQuery =
          typeof source.query === "string"
            ? source.query
                .split(",")
                .map((value) => value.trim())
                .filter(Boolean)
            : [];
        const attributedQueries =
          reportMatchedQueries.length > 0
            ? reportMatchedQueries
            : reportQuery.length > 0
              ? reportQuery
              : post.keyword?.keyword
                ? [post.keyword.keyword]
                : [];
        const matchedQueries = [...attributedQueries].filter((value, index, values) => {
          const normalized = value.trim().toLocaleLowerCase("id-ID");
          return (
            normalized &&
            values.findIndex(
              (candidate) => candidate.trim().toLocaleLowerCase("id-ID") === normalized,
            ) === index
          );
        });
        // Zero-like comments are still real comments. Dataset Center already
        // orders by likes descending; keep them to fill the requested Top 10
        // rather than showing a false empty state for Twitter/TikTok posts.
        const displayLimit = this.scheduleSourceCommentLimit(source);
        const storedComments = post.comments.slice(0, displayLimit);
        return {
          ...source,
          datasetPostId: post.id,
          platform: post.platform,
          author: post.authorDisplayName ?? post.authorUsername ?? String(source.author ?? ""),
          caption: post.text || String(source.caption ?? ""),
          url: post.sourceUrl ?? url,
          imageUrl,
          postedAt: post.postedAt?.toISOString() ?? String(source.postedAt ?? ""),
          // The report snapshot may contain fresher provider metrics than the
          // asynchronously persisted Dataset Center row. Hydration enriches
          // identity, caption, thumbnails, and comments, but must never make
          // engagement go backwards after the hard display filter selected it.
          likesCount: Math.max(
            this.maximumProviderMetric(source.metadata, [
              "likesCount",
              "likeCount",
              "likes_count",
              "like_count",
            ]),
            Number(source.likesCount ?? 0),
            Number(post.likeCount),
          ),
          commentsCount: Math.max(
            this.maximumProviderMetric(source.metadata, [
              "commentsCount",
              "commentCount",
              "comments_count",
              "comment_count",
              "replyCount",
              "reply_count",
            ]),
            Number(source.commentsCount ?? 0),
            Number(post.commentCount),
          ),
          viewsCount: Math.max(
            this.maximumProviderMetric(source.metadata, [
              "viewsCount",
              "viewCount",
              "views_count",
              "view_count",
            ]),
            Number(source.viewsCount ?? 0),
            Number(post.viewCount),
          ),
          sharesCount: Math.max(
            this.maximumProviderMetric(source.metadata, [
              "sharesCount",
              "shareCount",
              "shares_count",
              "share_count",
              "retweetCount",
              "retweet_count",
            ]),
            Number(source.sharesCount ?? 0),
            Number(post.shareCount),
          ),
          metricAvailability: [
            ...(Array.isArray(source.metricAvailability)
              ? source.metricAvailability.map(String)
              : []),
            "likes",
            "comments",
            "views",
            "shares",
          ].filter((value, index, values) => values.indexOf(value) === index),
          query: matchedQueries.join(", ") || String(source.query ?? ""),
          matchedQueries,
          masterTopic: post.masterTopic?.name ?? null,
          topComments: (() => {
            const snapshotComments = Array.isArray(source.topComments)
              ? source.topComments
                  .map((comment) => this.jsonRecord(comment))
                  .filter((comment): comment is Record<string, unknown> => Boolean(comment))
              : [];
            const persistedComments = storedComments.map((comment) => ({
              author: comment.authorDisplayName ?? comment.authorUsername ?? "pengguna",
              text: comment.text,
              likes: Number(comment.likeCount),
            }));
            return this.rankedScheduleComments([...snapshotComments, ...persistedComments]).slice(
              0,
              displayLimit,
            );
          })(),
        };
      }),
    );
    return { ...report, sources: hydrated };
  }

  private maximumProviderMetric(value: unknown, acceptedKeys: string[], depth = 0): number {
    if (depth > 8 || !value || typeof value !== "object" || Array.isArray(value)) return 0;
    const accepted = new Set(acceptedKeys.map((key) => key.toLocaleLowerCase()));
    let maximum = 0;
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (accepted.has(key.toLocaleLowerCase())) {
        const metric = Number(nested);
        if (Number.isFinite(metric)) maximum = Math.max(maximum, metric);
      }
      if (nested && typeof nested === "object" && !Array.isArray(nested)) {
        maximum = Math.max(maximum, this.maximumProviderMetric(nested, acceptedKeys, depth + 1));
      }
    }
    return maximum;
  }

  private thumbnailFromStoredMetadata(value: unknown, depth = 0): string | null {
    if (depth > 6) return null;
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = this.thumbnailFromStoredMetadata(item, depth + 1);
        if (found) return found;
      }
      return null;
    }
    const record = this.jsonRecord(value);
    if (!record) return null;
    const directKeys = [
      "thumbnail_url",
      "thumbnailUrl",
      "thumbnail_src",
      "display_url",
      "displayUrl",
      "image_url",
      "imageUrl",
      "preview_image_url",
      "previewImageUrl",
      "media_url_https",
      "mediaUrl",
      "cover_url",
      "coverUrl",
      ...(depth > 0 ? ["url", "src", "uri"] : []),
    ];
    for (const key of directKeys) {
      const candidate = record[key];
      if (typeof candidate === "string" && /^https:\/\//i.test(candidate.trim())) {
        return candidate.trim();
      }
      if (candidate && typeof candidate === "object") {
        const found = this.thumbnailFromStoredMetadata(candidate, depth + 1);
        if (found) return found;
      }
    }
    for (const key of [
      "raw",
      "media",
      "card",
      "extended_entities",
      "attachments",
      "image_versions2",
      "candidates",
      "carousel_media",
      "display_resources",
      "photos",
      "images",
      "videos",
      "video",
      "photo",
      "cover",
    ]) {
      const nested = record[key];
      if (nested === null || nested === undefined) continue;
      const found = this.thumbnailFromStoredMetadata(nested, key === "raw" ? 0 : depth + 1);
      if (found) return found;
    }
    return null;
  }

  private readableAnalysisText(value: unknown): string {
    if (Array.isArray(value)) {
      return value
        .map((item) => this.readableAnalysisText(item))
        .filter(Boolean)
        .join("\n\n");
    }
    if (typeof value !== "string") return "";
    const trimmed = value.trim();
    if (!trimmed) return "";
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) {
          const text = parsed
            .map((item) => this.readableAnalysisText(item))
            .filter(Boolean)
            .join("\n\n");
          if (text) return text;
        }
      } catch {
        return trimmed;
      }
    }
    return trimmed;
  }

  private publicAnalysisText(value: unknown): string {
    return this.readableAnalysisText(value)
      .split(/\n{2,}/)
      .map((item) => item.trim())
      .filter((item) => item && !this.isInternalAnalysisStatement(item))
      .join("\n\n");
  }

  private publicAnalysisArray(value: unknown): string[] {
    return this.stringArray(value)
      .map((item) => item.trim())
      .filter((item) => item && !this.isInternalAnalysisStatement(item));
  }

  private isInternalAnalysisStatement(value: string): boolean {
    return /intermediate analysis|batch degraded|jangan menganggap|jangan mengarang bukti|TOTAL_TARGET_NOT_MET|partial success|batchId\s*=|status\s*=\s*(?:success|degraded)|DRAFT_|SOURCE_TEXT|ANALISIS PLATFORM|Executing the JSON|\{\s*"(?:summary|sourceOverview|sentiment)"|\b(?:scraper|scraping|crawler|endpoint|database|job id|pipeline)\b/i.test(
      value,
    );
  }

  private publicWhatsappSummary(value: string): string {
    return value
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter(
        (line) =>
          !/^\s*Data Diproses\b/i.test(line) &&
          !/^\s*[^A-Za-z0-9]*\d[\d.,]*\s+(?:Postingan Media Sosial|Artikel Berita)\s*$/i.test(
            line,
          ) &&
          !this.isInternalAnalysisStatement(line),
      )
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  private aiProviderStatusMessage(value: string | null): string | null {
    if (!value?.trim()) return null;
    if (/524|cloudflare|timed?\s*out|timeout|melewati batas waktu|aborted/i.test(value)) {
      return "Layanan AI 9Router merespons terlalu lama. Laporan tetap dibuat dari data valid menggunakan analisis lokal terstruktur.";
    }
    if (/401|403|unauthori[sz]ed|forbidden|api.?key|otorisasi/i.test(value)) {
      return "Token 9Router ditolak atau tidak berhak memakai combo yang dipilih. Periksa halaman AI Routing.";
    }
    if (/402|quota|credit|balance|kuota|token.{0,30}habis/i.test(value)) {
      return "Kuota combo 9Router tidak tersedia. Pilih combo lain pada halaman AI Routing.";
    }
    if (/429|rate.?limit|too many requests/i.test(value)) {
      return "9Router sedang membatasi permintaan. Laporan tetap tersedia dan koneksi akan dicoba kembali otomatis.";
    }
    return "Layanan AI belum memberikan respons lengkap. Laporan tetap dibuat dari data valid menggunakan analisis lokal terstruktur.";
  }

  private canonicalSourceUrl(value: string): string {
    if (!value) return "";
    try {
      const url = new URL(value);
      let host = url.hostname.toLocaleLowerCase("id-ID").replace(/^www\./, "");
      if (host === "twitter.com" || host === "mobile.twitter.com") host = "x.com";
      let path = url.pathname.replace(/\/+$/, "").toLocaleLowerCase("id-ID");
      path = path.match(/\/(?:p|reel|reels|video|status)\/[^/]+/i)?.[0] ?? path;
      path = path.replace(/^\/reels\//, "/reel/");
      return `${host}${path}`;
    } catch {
      return value
        .replace(/[?#].*$/, "")
        .replace(/\/+$/, "")
        .toLocaleLowerCase("id-ID");
    }
  }

  private async transition(
    workspaceId: string,
    userId: string,
    id: string,
    status: SchedulerStatus,
    event: string,
  ) {
    const existing = await this.detail(workspaceId, id);
    let nextRunAt: Date | null | undefined;
    if (status === SchedulerStatus.PAUSED) {
      nextRunAt = null;
    } else if (status === SchedulerStatus.SCHEDULED) {
      const recurring =
        existing.triggerType === SchedulerTriggerType.CRON ||
        existing.triggerType === SchedulerTriggerType.INTERVAL;
      if (recurring) {
        const configuration = this.engineConfiguration(existing.configuration);
        nextRunAt = this.nextRun({
          triggerType: existing.triggerType,
          ...(existing.cronExpression ? { cronExpression: existing.cronExpression } : {}),
          ...(existing.intervalSeconds ? { intervalSeconds: existing.intervalSeconds } : {}),
          timezone: configuration.timezone,
          scheduleTimes: this.scheduleTimesFromConfiguration(configuration),
        });
      } else {
        nextRunAt = null;
      }
    }
    const scheduler = await this.repository.transition(
      workspaceId,
      id,
      status,
      `Scheduler ${event}`,
      nextRunAt,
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
    currentDate?: Date;
  }): Date | null {
    if (input.triggerType === SchedulerTriggerType.CRON) {
      if (!input.cronExpression) {
        throw new BadRequestException("Cron expression is required");
      }
      try {
        const cronParts = input.cronExpression.trim().split(/\s+/);
        const cronSuffix = cronParts.length === 5 ? cronParts.slice(2).join(" ") : "* * *";
        const expressions =
          input.scheduleTimes && input.scheduleTimes.length > 0
            ? input.scheduleTimes.map((slot) => `${slot.minute} ${slot.hour} ${cronSuffix}`)
            : [input.cronExpression];
        return expressions
          .map((expression) =>
            CronExpressionParser.parse(expression, {
              currentDate: input.currentDate ?? new Date(),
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
      return new Date((input.currentDate ?? new Date()).getTime() + input.intervalSeconds * 1000);
    }
    return null;
  }

  private serializeExecution(
    execution: {
      id: string;
      status: JobStatus;
      attempt: number;
      startedAt: Date | null;
      finishedAt: Date | null;
      durationMs: number | null;
      errorMessage: string | null;
      correlationId?: string | null;
      validationStatus?: string;
      plannedTargets?: Prisma.JsonValue | null;
      progressState?: Prisma.JsonValue | null;
      createdAt: Date;
      engineJobs: Array<{
        id: string;
        externalJobId: string | null;
        status: JobStatus;
        target: string;
        input: Prisma.JsonValue;
        output: Prisma.JsonValue | null;
        errorMessage: string | null;
        startedAt: Date | null;
        finishedAt: Date | null;
        createdAt: Date;
        updatedAt: Date;
        engine: { platform: string; name: string };
      }>;
    },
    options: { normalizeOutputs?: boolean } = {},
  ) {
    const normalizeOutputs = options.normalizeOutputs !== false;
    const mission = this.missionProgress(execution, { normalizeOutputs });
    return {
      id: execution.id,
      status: execution.status.toLowerCase(),
      attempt: execution.attempt,
      startedAt: execution.startedAt?.toISOString() ?? null,
      finishedAt: execution.finishedAt?.toISOString() ?? null,
      durationMs: execution.durationMs,
      errorMessage: execution.errorMessage,
      correlationId: execution.correlationId ?? `mission-${execution.id}`,
      validationStatus: execution.validationStatus ?? "PENDING",
      plannedTargets: execution.plannedTargets ?? null,
      progressState: execution.progressState ?? null,
      createdAt: execution.createdAt.toISOString(),
      mission,
      jobs: execution.engineJobs.map((job) => {
        const normalizedOutput = normalizeOutputs
          ? normalizeEngineResult(job.output, job.input)
          : null;
        return {
          id: job.id,
          platform: job.engine.platform,
          engineName: job.engine.name,
          actor: this.jobActor(job.input),
          jobId: job.externalJobId ?? job.id,
          status: job.status.toLowerCase(),
          records: normalizeOutputs ? engineResultRecords(normalizedOutput) : 0,
          target: job.target,
          errorMessage: job.errorMessage,
          resultAvailable:
            normalizeOutputs && job.status === JobStatus.COMPLETED && job.output !== null,
        };
      }),
    };
  }

  private missionProgress(
    execution: {
      id: string;
      status: JobStatus;
      startedAt: Date | null;
      finishedAt: Date | null;
      createdAt: Date;
      plannedTargets?: Prisma.JsonValue | null;
      engineJobs: Array<{
        status: JobStatus;
        input: Prisma.JsonValue;
        output: Prisma.JsonValue | null;
        startedAt: Date | null;
        finishedAt: Date | null;
        createdAt: Date;
        updatedAt: Date;
        engine: { platform: string; name: string };
      }>;
      progressState?: Prisma.JsonValue | null;
    },
    options: { normalizeOutputs?: boolean } = {},
  ) {
    const normalizeOutputs = options.normalizeOutputs !== false;
    const persistedProgress = this.jsonRecord(execution.progressState);
    const persistedDatasets = this.jsonRecord(persistedProgress?.datasets);
    const persistedSelectionFunnel = this.jsonRecord(persistedProgress?.selectionFunnel);
    const persistedCommentPlan = this.jsonRecord(persistedProgress?.commentPlan);
    const persistedCommentLimits = this.jsonRecord(persistedCommentPlan?.limits);
    const persistedCommentCoverage = this.jsonRecord(persistedProgress?.commentCoverage);
    const persistedExpectedComments = this.jsonRecord(persistedCommentCoverage?.expectedByPlatform);
    const plannedTargets = this.jsonRecord(execution.plannedTargets);
    // New missions persist { desired, actual } while legacy running missions
    // may still carry the old flat desired-target record.
    const desiredTargets = this.jsonRecord(plannedTargets?.desired) ?? plannedTargets;
    const actualTargets = this.jsonRecord(plannedTargets?.actual);
    const executionTerminal =
      execution.status === JobStatus.COMPLETED ||
      execution.status === JobStatus.PARTIAL_SUCCESS ||
      execution.status === JobStatus.FAILED ||
      execution.status === JobStatus.CANCELLED;
    const isCommentJob = (job: (typeof execution.engineJobs)[number]) => {
      const input = this.jsonRecord(job.input);
      const actor = typeof input?.actor === "string" ? input.actor : "";
      const taskKey = typeof input?.schedulerTaskKey === "string" ? input.schedulerTaskKey : "";
      return /comments|replies/i.test(actor) || taskKey.startsWith("scheduler-comment:");
    };
    const isMetricHydrationJob = (job: (typeof execution.engineJobs)[number]) => {
      const input = this.jsonRecord(job.input);
      const params = this.jsonRecord(input?.params);
      return params?.scheduler_metric_hydration === true;
    };
    const allCommentJobs = execution.engineJobs.filter(isCommentJob);
    // A runtime retry creates a new EngineJob for the same schedulerTaskKey.
    // Progress is per selected post URL, so only the newest attempt for each
    // logical target may contribute to completed/total counters.
    const latestCommentAttempts = new Map<string, (typeof execution.engineJobs)[number]>();
    for (const [index, job] of allCommentJobs.entries()) {
      const input = this.jsonRecord(job.input);
      const params = this.jsonRecord(input?.params);
      const taskKey = String(input?.schedulerTaskKey ?? "");
      const target = String(
        params?.post_url ??
          params?.reel_url ??
          params?.tweet_url ??
          params?.tweet_id ??
          params?.url ??
          "",
      );
      const normalizedTarget = target
        .trim()
        .replace(/[?#].*$/, "")
        .replace(/\/+$/, "")
        .toLocaleLowerCase();
      const key = taskKey || `${job.engine.platform}:${normalizedTarget || `job:${index}`}`;
      latestCommentAttempts.set(key, job);
    }
    const commentJobs = [...latestCommentAttempts.values()];
    const searchJobs = execution.engineJobs.filter(
      (job) => !isCommentJob(job) && !isMetricHydrationJob(job),
    );
    const order = ["instagram", "tiktok", "twitter", "news"];
    const plannedPlatforms = order.filter((platform) => platform in (desiredTargets ?? {}));
    const observedPlatforms = order.filter((platform) =>
      searchJobs.some((job) => job.engine.platform === platform),
    );
    const persistedPlatforms = order.filter((platform) => platform in (persistedDatasets ?? {}));
    const configuredPlatforms =
      plannedPlatforms.length > 0
        ? plannedPlatforms
        : observedPlatforms.length > 0
          ? observedPlatforms
          : persistedPlatforms;
    const collectionByPlatform = configuredPlatforms.map((platform) => {
      const jobs = searchJobs.filter((job) => job.engine.platform === platform);
      const recordsByQuery = new Map<string, number>();
      for (const job of jobs) {
        const input = this.jsonRecord(job.input);
        const params = this.jsonRecord(input?.params);
        const query = [
          params?.schedule_query,
          params?.keyword,
          params?.hashtag,
          params?.query,
          params?.target,
        ]
          .find((value) => typeof value === "string" && value.trim())
          ?.toString()
          .trim()
          .replace(/^#+/, "")
          .toLocaleLowerCase("id-ID");
        const key = query || `job:${job.engine.name}`;
        const records = normalizeOutputs
          ? engineResultRecords(normalizeEngineResult(job.output, job.input))
          : 0;
        recordsByQuery.set(key, Math.max(recordsByQuery.get(key) ?? 0, records));
      }
      // Recovery jobs for the same keyword expand candidates and must not be
      // summed. Distinct keyword jobs are additive coverage slots.
      const engineRecords = [...recordsByQuery.values()].reduce((sum, records) => sum + records, 0);
      const datasetRecords = Number(persistedDatasets?.[platform]);
      const validatedRecords = Number(actualTargets?.[platform]);
      // Public mission counts describe the final date/relevance/engagement-
      // qualified selection. Raw provider totals are retained separately in
      // progressState.scrapedDatasets for diagnostics and must not overwrite
      // the counts shown by the detail cards or used by comment progress.
      const observedRecords = Number.isFinite(validatedRecords)
        ? Math.max(0, Math.trunc(validatedRecords))
        : Number.isFinite(datasetRecords)
          ? Math.max(0, Math.trunc(datasetRecords))
          : Math.max(0, engineRecords);
      const plannedTarget = Number(desiredTargets?.[platform]);
      const target =
        Number.isFinite(plannedTarget) && plannedTarget > 0 ? Math.trunc(plannedTarget) : 1;
      // Retry and adaptive-recovery jobs are candidate expansion. Their raw
      // counts must not be added together in the mission badge, otherwise a
      // request for 10 appears as 20 even though the final report is capped.
      const records = Math.min(observedRecords, target);
      const running = jobs.find((job) => job.status === JobStatus.RUNNING);
      const retrying = jobs.find((job) => job.status === JobStatus.RETRYING);
      const latest = jobs.at(-1);
      const completed =
        latest?.status === JobStatus.COMPLETED || latest?.status === JobStatus.PARTIAL_SUCCESS;
      const failed = latest?.status === JobStatus.FAILED || latest?.status === JobStatus.CANCELLED;
      const fulfilledFromDataset = jobs.length === 0 && records >= target;
      const searchStatus: "queued" | "waiting" | "running" | "completed" | "retry" | "failed" =
        running
          ? "running"
          : retrying
            ? "retry"
            : failed
              ? "failed"
              : completed || fulfilledFromDataset
                ? "completed"
                : jobs.length > 0
                  ? "waiting"
                  : "queued";
      return {
        platform,
        status: searchStatus,
        searchStatus,
        records,
        target,
        remaining: Math.max(0, target - records),
        startedAt: jobs.find((job) => job.startedAt)?.startedAt?.toISOString() ?? null,
        finishedAt:
          running || retrying
            ? null
            : ([...jobs]
                .reverse()
                .find((job) => job.finishedAt)
                ?.finishedAt?.toISOString() ?? null),
      };
    });
    const activeJob = searchJobs.find(
      (job) => job.status === JobStatus.RUNNING || job.status === JobStatus.RETRYING,
    );
    const activeCommentJob = commentJobs.find(
      (job) => job.status === JobStatus.RUNNING || job.status === JobStatus.RETRYING,
    );
    const pendingCommentJobs = commentJobs.filter(
      (job) =>
        job.status === JobStatus.CREATED ||
        job.status === JobStatus.QUEUED ||
        job.status === JobStatus.RUNNING ||
        job.status === JobStatus.RETRYING,
    );
    const terminalCommentJobs = commentJobs.length - pendingCommentJobs.length;
    const processedPlatforms = collectionByPlatform.filter(
      (item) => item.status === "completed" || item.status === "failed",
    ).length;
    const isCommentStage =
      execution.status === JobStatus.RUNNING &&
      commentJobs.length > 0 &&
      pendingCommentJobs.length > 0;
    const isReportStage =
      execution.status === JobStatus.RUNNING &&
      !isCommentStage &&
      collectionByPlatform.length > 0 &&
      collectionByPlatform.every(
        (item) => item.searchStatus === "completed" || item.searchStatus === "failed",
      ) &&
      persistedProgress?.currentPlatform === "report";
    const activePlatform = activeJob?.engine.platform;
    const activeSummary = collectionByPlatform.find((item) => item.platform === activePlatform);
    const target = activeSummary?.target ?? 1;
    const recordsFraction = activeSummary
      ? Math.min(0.9, Math.max(0, activeSummary.records / target))
      : 0;
    const activeSince = activeJob?.startedAt ?? activeJob?.createdAt;
    const activeEstimatedMs = activeSummary
      ? this.searchDurationEstimate(activeSummary.platform, activeSummary.target, searchJobs)
      : 240_000;
    const elapsedFraction = activeSince
      ? Math.min(0.85, Math.max(0, (Date.now() - activeSince.getTime()) / activeEstimatedMs) * 0.85)
      : 0;
    const activeFraction = activeJob ? Math.max(0.05, recordsFraction, elapsedFraction) : 0;
    const platformWeight = 90 / Math.max(1, configuredPlatforms.length);
    const calculatedProgress =
      execution.status === JobStatus.COMPLETED || execution.status === JobStatus.PARTIAL_SUCCESS
        ? 100
        : execution.status === JobStatus.QUEUED
          ? 0
          : isCommentStage
            ? Math.min(
                96,
                91 + Math.round((terminalCommentJobs / Math.max(1, commentJobs.length)) * 5),
              )
            : isReportStage
              ? 97
              : Math.min(90, Math.round((processedPlatforms + activeFraction) * platformWeight));
    const persistedPercent = Number(persistedProgress?.progress);
    const progress = Number.isFinite(persistedPercent)
      ? Math.max(calculatedProgress, Math.min(100, Math.max(0, Math.round(persistedPercent))))
      : calculatedProgress;
    const searchRemainingByPlatform = new Map<string, number>();
    let sequentialSearchRemainingMs = 0;
    for (const item of collectionByPlatform) {
      if (
        !isCommentStage &&
        !isReportStage &&
        item.searchStatus !== "completed" &&
        item.searchStatus !== "failed"
      ) {
        const estimate = this.searchDurationEstimate(item.platform, item.target, searchJobs);
        const activeForPlatform = searchJobs.find(
          (job) =>
            job.engine.platform === item.platform &&
            (job.status === JobStatus.RUNNING || job.status === JobStatus.RETRYING),
        );
        const activeStartedAt = activeForPlatform?.startedAt ?? activeForPlatform?.createdAt;
        const elapsed = activeStartedAt ? Math.max(0, Date.now() - activeStartedAt.getTime()) : 0;
        sequentialSearchRemainingMs += Math.max(15_000, estimate - elapsed);
      }
      searchRemainingByPlatform.set(item.platform, sequentialSearchRemainingMs);
    }

    const commentPlanEnabled = persistedCommentPlan?.enabled === true || commentJobs.length > 0;
    const platformProgress = collectionByPlatform.map((item) => {
      const platformCommentJobs = commentJobs.filter(
        (job) => job.engine.platform === item.platform,
      );
      const terminalComments = platformCommentJobs.filter(
        (job) =>
          job.status === JobStatus.COMPLETED ||
          job.status === JobStatus.PARTIAL_SUCCESS ||
          job.status === JobStatus.FAILED ||
          job.status === JobStatus.CANCELLED,
      );
      const successfulComments = terminalComments.filter(
        (job) => job.status === JobStatus.COMPLETED || job.status === JobStatus.PARTIAL_SUCCESS,
      );
      const failedComments = terminalComments.filter(
        (job) => job.status === JobStatus.FAILED || job.status === JobStatus.CANCELLED,
      );
      const pendingComments = platformCommentJobs.filter(
        (job) =>
          job.status === JobStatus.CREATED ||
          job.status === JobStatus.QUEUED ||
          job.status === JobStatus.RUNNING ||
          job.status === JobStatus.RETRYING,
      );
      const persistedExpected = Number(persistedExpectedComments?.[item.platform]);
      const finalSelected = Number(actualTargets?.[item.platform]);
      const plannedCommentPosts =
        commentPlanEnabled && item.platform !== "news"
          ? Number.isFinite(persistedExpected)
            ? Math.max(0, Math.trunc(persistedExpected))
            : executionTerminal && Number.isFinite(finalSelected)
              ? Math.max(0, Math.trunc(finalSelected))
              : Math.max(platformCommentJobs.length, item.records > 0 ? item.records : item.target)
          : 0;
      const completedDurations = terminalComments.flatMap((job) =>
        job.startedAt && job.finishedAt
          ? [Math.max(0, job.finishedAt.getTime() - job.startedAt.getTime())]
          : [],
      );
      const configuredCommentLimit = Number(persistedCommentLimits?.[item.platform] ?? 100);
      const durationPerCommentJob = this.commentDurationEstimate(
        item.platform,
        completedDurations,
        configuredCommentLimit,
      );
      const activePlatformComment = pendingComments.find(
        (job) => job.status === JobStatus.RUNNING || job.status === JobStatus.RETRYING,
      );
      const activeCommentStartedAt =
        activePlatformComment?.startedAt ?? activePlatformComment?.createdAt;
      const activeCommentRemainingMs = activePlatformComment
        ? Math.max(
            5_000,
            durationPerCommentJob -
              (activeCommentStartedAt
                ? Math.max(0, Date.now() - activeCommentStartedAt.getTime())
                : 0),
          )
        : 0;
      const commentsNotCreated = Math.max(0, plannedCommentPosts - platformCommentJobs.length);
      const queuedCommentCount = Math.max(
        0,
        pendingComments.length - (activePlatformComment ? 1 : 0),
      );
      const remainingCommentMs =
        activeCommentRemainingMs +
        (queuedCommentCount + commentsNotCreated) * durationPerCommentJob;
      const collectionEtaMs = searchRemainingByPlatform.get(item.platform) ?? 0;
      const etaMs =
        execution.status === JobStatus.COMPLETED ||
        execution.status === JobStatus.PARTIAL_SUCCESS ||
        execution.status === JobStatus.FAILED ||
        execution.status === JobStatus.CANCELLED
          ? 0
          : isCommentStage
            ? remainingCommentMs
            : collectionEtaMs + remainingCommentMs;
      const commentsComplete =
        plannedCommentPosts === 0 ||
        (successfulComments.length >= plannedCommentPosts &&
          failedComments.length === 0 &&
          pendingComments.length === 0);
      const commentWorkIsTerminal = platformCommentJobs.length > 0 && pendingComments.length === 0;
      const commentCoveragePartial =
        plannedCommentPosts > 0 &&
        commentWorkIsTerminal &&
        !commentsComplete &&
        (executionTerminal ||
          isReportStage ||
          (activeCommentJob !== undefined && activeCommentJob.engine.platform !== item.platform));
      const collectionComplete =
        isCommentStage ||
        isReportStage ||
        platformCommentJobs.length > 0 ||
        item.searchStatus === "completed" ||
        item.searchStatus === "failed";
      const status = executionTerminal
        ? item.searchStatus === "failed" && item.records === 0
          ? "failed"
          : commentCoveragePartial || item.records < item.target
            ? "partial"
            : "completed"
        : item.searchStatus === "failed" && platformCommentJobs.length === 0
          ? "failed"
          : pendingComments.some(
                (job) => job.status === JobStatus.RUNNING || job.status === JobStatus.RETRYING,
              )
            ? "running"
            : pendingComments.length > 0 || (collectionComplete && !commentsComplete)
              ? commentCoveragePartial
                ? "partial"
                : "waiting"
              : item.searchStatus;
      const stage = executionTerminal
        ? "completed"
        : !collectionComplete
          ? "collection"
          : !commentsComplete && !commentCoveragePartial
            ? "comments"
            : "completed";
      const completedCommentCount = Math.min(plannedCommentPosts, successfulComments.length);
      const completedSearchDurations = searchJobs.flatMap((job) => {
        if (
          job.engine.platform !== item.platform ||
          (job.status !== JobStatus.COMPLETED && job.status !== JobStatus.PARTIAL_SUCCESS) ||
          !job.startedAt ||
          !job.finishedAt
        ) {
          return [];
        }
        return [Math.max(1, job.finishedAt.getTime() - job.startedAt.getTime())];
      });
      const postThroughputPerMinute =
        completedSearchDurations.length > 0 && item.records > 0
          ? Number(
              (
                item.records /
                (completedSearchDurations.reduce((sum, value) => sum + value, 0) / 60_000)
              ).toFixed(2),
            )
          : null;
      const etaSeconds = Math.max(0, Math.ceil(etaMs / 1000));
      return {
        ...item,
        status,
        stage,
        etaSeconds,
        estimatedCompletionAt:
          etaSeconds > 0 ? new Date(Date.now() + etaSeconds * 1000).toISOString() : null,
        postThroughputPerMinute,
        comments: {
          completed: completedCommentCount,
          total: plannedCommentPosts,
          limitPerPost: Number.isFinite(configuredCommentLimit)
            ? Math.max(0, Math.trunc(configuredCommentLimit))
            : 0,
        },
      };
    });
    const remainingPlatformMs = sequentialSearchRemainingMs;
    const remainingCommentMs = isCommentStage
      ? Math.max(0, ...platformProgress.map((item) => item.etaSeconds * 1000))
      : Math.max(
          0,
          ...platformProgress.map((item) => {
            const collectionEta = searchRemainingByPlatform.get(item.platform) ?? 0;
            return Math.max(0, item.etaSeconds * 1000 - collectionEta);
          }),
        );
    // Platform comment workers run independently. ETA follows the longest
    // remaining platform queue instead of incorrectly summing every social job.
    const reportUpdatedAt =
      isReportStage && typeof persistedProgress?.updatedAt === "string"
        ? Date.parse(persistedProgress.updatedAt)
        : Number.NaN;
    const reportElapsedMs = Number.isFinite(reportUpdatedAt)
      ? Math.max(0, Date.now() - reportUpdatedAt)
      : 0;
    const expectsReport =
      execution.status === JobStatus.CREATED ||
      execution.status === JobStatus.QUEUED ||
      execution.status === JobStatus.RUNNING ||
      execution.status === JobStatus.RETRYING;
    const remainingReportMs = expectsReport
      ? isReportStage
        ? Math.max(30_000, SCHEDULER_REPORT_ETA_MS - reportElapsedMs)
        : SCHEDULER_REPORT_ETA_MS
      : 0;
    const etaSeconds = executionTerminal
      ? 0
      : Math.max(
          15,
          Math.round((remainingPlatformMs + remainingCommentMs + remainingReportMs) / 1000),
        );
    const persistedTask =
      typeof persistedProgress?.currentTask === "string"
        ? persistedProgress.currentTask.trim()
        : "";
    const persistedPlatform =
      typeof persistedProgress?.currentPlatform === "string"
        ? persistedProgress.currentPlatform
        : null;
    const persistedWorker =
      typeof persistedProgress?.worker === "string" ? persistedProgress.worker : null;
    const terminalLabel = /\b(?:misi|mission)\s+(?:selesai|completed)\b/i;
    const activePersistedTask =
      !executionTerminal && terminalLabel.test(persistedTask) ? "" : persistedTask;
    const activePersistedPlatform =
      !executionTerminal && /^(?:completed|selesai)$/i.test(persistedPlatform ?? "")
        ? null
        : persistedPlatform;
    const activePersistedWorker =
      !executionTerminal && /^(?:completed|selesai)$/i.test(persistedWorker ?? "")
        ? null
        : persistedWorker;
    const timeline = [
      { event: "Mission dibuat", timestamp: execution.createdAt.toISOString() },
      ...platformProgress.flatMap((item) => [
        ...(item.startedAt
          ? [{ event: `${this.platformLabel(item.platform)} Running`, timestamp: item.startedAt }]
          : []),
        ...(item.finishedAt
          ? [
              {
                event: `${this.platformLabel(item.platform)} ${
                  item.status === "failed"
                    ? "Failed"
                    : item.status === "partial"
                      ? "Partial"
                      : "Completed"
                }`,
                timestamp: item.finishedAt,
              },
            ]
          : []),
      ]),
      ...configuredPlatforms.flatMap((platform) => {
        const jobs = commentJobs.filter((job) => job.engine.platform === platform);
        if (jobs.length === 0) return [];
        const attempts = allCommentJobs.filter((job) => job.engine.platform === platform);
        const progress = platformProgress.find((item) => item.platform === platform);
        const firstStarted = attempts.find((job) => job.startedAt)?.startedAt;
        const allTerminal = jobs.every(
          (job) =>
            job.status === JobStatus.COMPLETED ||
            job.status === JobStatus.PARTIAL_SUCCESS ||
            job.status === JobStatus.FAILED ||
            job.status === JobStatus.CANCELLED,
        );
        const lastFinished = [...jobs].reverse().find((job) => job.finishedAt)?.finishedAt;
        const completedComments = progress?.comments.completed ?? 0;
        const totalComments = progress?.comments.total ?? jobs.length;
        const partial =
          jobs.some(
            (job) => job.status === JobStatus.FAILED || job.status === JobStatus.CANCELLED,
          ) || completedComments < totalComments;
        return [
          ...(firstStarted
            ? [
                {
                  event: `${this.platformLabel(platform)} Comments Running`,
                  timestamp: firstStarted.toISOString(),
                },
              ]
            : []),
          ...(allTerminal && lastFinished
            ? [
                {
                  event: `${this.platformLabel(platform)} Comments ${
                    partial ? "Partial" : "Completed"
                  } (${completedComments}/${totalComments})`,
                  timestamp: lastFinished.toISOString(),
                },
              ]
            : []),
        ];
      }),
      ...(execution.status === JobStatus.RUNNING && activePersistedTask
        ? [
            {
              event: activePersistedTask,
              timestamp:
                typeof persistedProgress?.updatedAt === "string"
                  ? persistedProgress.updatedAt
                  : execution.createdAt.toISOString(),
            },
          ]
        : []),
      ...(isReportStage
        ? [
            {
              event: "Analisis AI dan laporan eksekutif",
              timestamp:
                typeof persistedProgress?.updatedAt === "string"
                  ? persistedProgress.updatedAt
                  : execution.createdAt.toISOString(),
            },
          ]
        : []),
      ...(execution.finishedAt
        ? [
            {
              event:
                execution.status === JobStatus.PARTIAL_SUCCESS
                  ? "Mission Partial Success"
                  : execution.status === JobStatus.FAILED
                    ? "Mission Failed"
                    : "Mission Completed",
              timestamp: execution.finishedAt.toISOString(),
            },
          ]
        : []),
    ].map((item) => ({
      ...item,
      timestampWib: this.wibTimestamp(item.timestamp),
    }));
    const selectionFunnel = Object.fromEntries(
      Object.entries(persistedSelectionFunnel ?? {}).map(([platform, value]) => {
        const funnel = this.jsonRecord(value);
        if (!funnel) return [platform, value];
        const failedAcquisitionLane = searchJobs.some(
          (job) =>
            job.engine.platform === platform &&
            (job.status === JobStatus.FAILED || job.status === JobStatus.CANCELLED),
        );
        return [
          platform,
          failedAcquisitionLane &&
          funnel.exhausted === false &&
          funnel.shortfallReason === "qualified_supply_exhausted"
            ? { ...funnel, shortfallReason: "source_lane_failed" }
            : funnel,
        ];
      }),
    );
    return {
      id: execution.id,
      status:
        execution.status === JobStatus.QUEUED
          ? "queued"
          : execution.status === JobStatus.RETRYING
            ? "retry"
            : execution.status.toLowerCase(),
      progress,
      currentPlatform: isReportStage
        ? "report"
        : isCommentStage && activePersistedPlatform
          ? activePersistedPlatform
          : (activeCommentJob?.engine.platform ??
            activeJob?.engine.platform ??
            activePersistedPlatform),
      currentTask: isReportStage
        ? "Analisis AI dan Laporan Eksekutif"
        : isCommentStage && activePersistedTask
          ? activePersistedTask
          : activeJob
            ? `${this.platformLabel(activeJob.engine.platform)} ${this.jobActor(activeJob.input)}`
            : activePersistedTask
              ? activePersistedTask
              : execution.status === JobStatus.QUEUED
                ? "Menunggu worker"
                : executionTerminal
                  ? "Mission selesai"
                  : progress >= 100
                    ? "Finalisasi mission"
                    : "Menyiapkan mission",
      worker:
        (isCommentStage && activePersistedWorker
          ? activePersistedWorker
          : activeCommentJob?.engine.name) ??
        activeJob?.engine.name ??
        (isReportStage ? "AI Report Worker" : activePersistedWorker),
      updatedAt:
        activeCommentJob?.updatedAt.toISOString() ??
        activeJob?.updatedAt.toISOString() ??
        (typeof persistedProgress?.updatedAt === "string"
          ? persistedProgress.updatedAt
          : execution.createdAt.toISOString()),
      etaSeconds,
      datasets: Object.fromEntries(platformProgress.map((item) => [item.platform, item.records])),
      selectionFunnel,
      platforms: platformProgress,
      timeline,
    };
  }

  private searchDurationEstimate(
    platform: string,
    target: number,
    jobs: Array<{
      status: JobStatus;
      startedAt: Date | null;
      finishedAt: Date | null;
      engine: { platform: string };
    }>,
  ): number {
    const durations = jobs.flatMap((job) =>
      job.engine.platform === platform &&
      (job.status === JobStatus.COMPLETED || job.status === JobStatus.PARTIAL_SUCCESS) &&
      job.startedAt &&
      job.finishedAt
        ? [Math.max(1, job.finishedAt.getTime() - job.startedAt.getTime())]
        : [],
    );
    if (durations.length > 0) {
      const ordered = [...durations].sort((left, right) => left - right);
      const middle = Math.floor(ordered.length / 2);
      return ordered.length % 2 === 0
        ? (ordered[middle - 1]! + ordered[middle]!) / 2
        : ordered[middle]!;
    }
    const fallback =
      platform === "instagram"
        ? 300_000
        : platform === "tiktok"
          ? 240_000
          : platform === "twitter"
            ? 45_000
            : 30_000;
    return Math.max(15_000, fallback * Math.max(0.5, Math.min(5, target / 10)));
  }

  private commentDurationEstimate(
    platform: string,
    durations: number[],
    limitPerPost = 100,
  ): number {
    const fallback = platform === "tiktok" ? 120_000 : platform === "instagram" ? 75_000 : 60_000;
    const limitScale = Math.max(0.5, Math.min(2, Math.max(1, limitPerPost) / 100));
    if (durations.length === 0) return fallback * limitScale;
    const ordered = [...durations].sort((left, right) => left - right);
    const middle = Math.floor(ordered.length / 2);
    const median =
      ordered.length % 2 === 0 ? (ordered[middle - 1]! + ordered[middle]!) / 2 : ordered[middle]!;
    return Math.min(180_000, Math.max(15_000, median));
  }

  private platformLabel(platform: string) {
    return platform === "twitter"
      ? "X / Twitter"
      : platform.charAt(0).toUpperCase() + platform.slice(1);
  }

  private wibTimestamp(value: string) {
    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium",
      timeStyle: "medium",
      timeZone: "Asia/Jakarta",
    }).format(new Date(value));
  }

  private jobActor(input: Prisma.JsonValue): string {
    const record = this.jsonRecord(input);
    return typeof record?.actor === "string" ? record.actor : "unknown";
  }

  private safeSchedulerDataFilter(input: unknown) {
    try {
      return this.schedulerDataFilter(this.engineConfiguration(input));
    } catch {
      return null;
    }
  }

  private schedulerDataFilter(configuration: SchedulerEngineConfiguration) {
    const tasks =
      configuration.type === "engine_actor_group" ? configuration.tasks : [configuration];
    const groupMode =
      configuration.type === "engine_actor_group"
        ? configuration.relevanceMode === "broad"
          ? "general"
          : "official"
        : null;
    const platforms = Object.fromEntries(
      tasks.map((task) => {
        const taskMode =
          groupMode ??
          (task.params.relevance_mode === "broad" || task.params.media_only === false
            ? "general"
            : "official");
        return [
          task.platform,
          {
            mode: taskMode,
            label: taskMode === "official" ? "Media Resmi" : "Umum",
          },
        ];
      }),
    );
    const mode =
      groupMode ??
      (Object.values(platforms).some((item) => item.mode === "general") ? "general" : "official");

    return {
      mode,
      label: mode === "official" ? "Media Resmi" : "Umum",
      platforms,
    } as const;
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

  private datasetPreviewDateRange() {
    const nowWib = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const to = nowWib.toISOString().slice(0, 10);
    nowWib.setUTCDate(nowWib.getUTCDate() - 6);
    return { from: nowWib.toISOString().slice(0, 10), to };
  }

  private resolveExecutionDateConfiguration(
    configuration: SchedulerEngineConfiguration,
    createdAt?: Date | string,
  ): SchedulerEngineConfiguration {
    if (configuration.type !== "engine_actor_group") return configuration;
    const dateRangeMode =
      configuration.dateRangeMode ?? this.legacyDateRangeMode(configuration, createdAt);
    const customDuration =
      dateRangeMode === "custom" && configuration.dateFrom && configuration.dateTo
        ? this.inclusiveDateRangeDays(configuration.dateFrom, configuration.dateTo)
        : null;
    const lookbackDays =
      customDuration ??
      (Number.isInteger(configuration.lookbackDays) && configuration.lookbackDays > 0
        ? configuration.lookbackDays
        : 7);
    const nowWib = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const dateTo = nowWib.toISOString().slice(0, 10);
    nowWib.setUTCDate(nowWib.getUTCDate() - (lookbackDays - 1));
    const dateFrom = nowWib.toISOString().slice(0, 10);
    const twitterUntil = new Date(`${dateTo}T00:00:00.000Z`);
    twitterUntil.setUTCDate(twitterUntil.getUTCDate() + 1);
    return {
      ...configuration,
      dateRangeMode,
      lookbackDays,
      dateFrom,
      dateTo,
      tasks: configuration.tasks.map((task) => ({
        ...task,
        params: {
          ...task.params,
          date_from: dateFrom,
          date_to: dateTo,
          lookback_days: lookbackDays,
          days: lookbackDays,
          ...(task.platform === "twitter"
            ? { since: dateFrom, until: twitterUntil.toISOString().slice(0, 10) }
            : {}),
        },
      })),
    };
  }

  private legacyDateRangeMode(
    configuration: EngineActorGroupSchedule,
    createdAt?: Date | string,
  ): "rolling" | "custom" {
    if (!configuration.dateFrom || !configuration.dateTo) return "rolling";
    if (!createdAt) return "rolling";
    const created = new Date(createdAt);
    if (!Number.isFinite(created.getTime())) return "rolling";
    const from = this.parseDateOnly(configuration.dateFrom, "Tanggal mulai");
    const to = this.parseDateOnly(configuration.dateTo, "Tanggal selesai");
    const inclusiveDays = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
    const looksLikePreset =
      configuration.dateTo === jakartaCalendarDate(created) &&
      inclusiveDays === configuration.lookbackDays;
    return looksLikePreset ? "rolling" : "custom";
  }

  private inclusiveDateRangeDays(dateFrom: string, dateTo: string): number {
    const from = this.parseDateOnly(dateFrom, "Tanggal mulai");
    const to = this.parseDateOnly(dateTo, "Tanggal selesai");
    return Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1);
  }

  private isUniqueConstraintError(error: unknown): error is { code: "P2002" } {
    return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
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
      const excludedTerms = this.excludedTerms(value.excludedTerms);
      const platformQueries = this.platformQueries(value.platformQueries);
      const relevanceMode = normalizeRelevanceMode(value.relevanceMode);
      const configuredQueries = this.schedulerQueries(value.queries, value.query, value.tasks);
      const queryMode = this.schedulerQueryMode(value.queryMode, configuredQueries);
      if (value.queryMode !== undefined)
        this.validateSchedulerQueries(queryMode, configuredQueries);
      const requestedTarget = Number(value.targetPerPlatform);
      const explicitTargetPerKeyword =
        Number.isFinite(requestedTarget) && requestedTarget > 0
          ? Math.min(50, Math.max(1, Math.trunc(requestedTarget)))
          : null;
      const officialSources = Array.isArray(value.officialSources)
        ? [
            ...new Set(
              value.officialSources
                .filter((source): source is string => typeof source === "string")
                .map((source) => source.trim().toLowerCase())
                .filter((source) => /^[a-z0-9_-]{2,32}$/.test(source)),
            ),
          ].slice(0, 32)
        : [];
      const knownOfficialSources = new Set(ALL_OFFICIAL_MEDIA_IDS);
      if (
        value.officialSources !== undefined &&
        (!Array.isArray(value.officialSources) ||
          officialSources.length !== value.officialSources.length ||
          officialSources.some((source) => !knownOfficialSources.has(source)))
      ) {
        throw new BadRequestException("Daftar sumber media resmi tidak valid");
      }
      const displayFilters = this.displayFilters(value.displayFilters);
      const tasks = value.tasks.map((task) => {
        if (!task || typeof task !== "object" || Array.isArray(task)) {
          throw new BadRequestException("Scheduler group actor task is invalid");
        }
        const rawTask = task as Record<string, unknown>;
        const rawTaskParams = this.jsonRecord(rawTask.params);
        const normalized = this.singleEngineConfiguration(rawTask, timezone);
        const minimumTarget = 1;
        const maximumTarget = 50;
        const params = { ...normalized.params };
        const persistedTaskQuery = String(
          rawTaskParams?.schedule_query ??
            rawTaskParams?.keyword ??
            rawTaskParams?.hashtag ??
            rawTaskParams?.query ??
            rawTaskParams?.search ??
            rawTaskParams?.target ??
            params.schedule_query ??
            params.keyword ??
            params.hashtag ??
            params.query ??
            params.search ??
            params.target ??
            "",
        )
          .replace(/^#+/, "")
          .trim();
        const taskQuery =
          normalized.platform === "tiktok"
            ? (configuredQueries.find(
                (query) =>
                  query.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") ===
                  persistedTaskQuery.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""),
              ) ?? persistedTaskQuery)
            : persistedTaskQuery;
        const requiredTermGroups = schedulerRequiredTermGroups(taskQuery, queryMode);
        const expandedQueries = schedulerExpandedQueries(taskQuery, queryMode);
        params.query_mode = queryMode;
        if (requiredTermGroups.length > 0) {
          params.required_term_groups = requiredTermGroups;
          params.dataset_require_all_terms = true;
        }
        const taskUsesAnd = /\sAND\s/i.test(taskQuery);
        if ((queryMode === "all_terms" || taskUsesAnd) && taskQuery) {
          params.schedule_query = taskQuery;
          params.dataset_keyword = taskQuery;
          if (expandedQueries.length > 0 && normalized.platform !== "instagram") {
            params.expanded_terms = expandedQueries;
          }
          const engineQuery = taskQuery.replace(/\s+AND\s+/gi, " ").trim();
          if (normalized.platform === "instagram" || normalized.platform === "tiktok") {
            for (const key of ["keyword", "hashtag", "query", "search", "target"] as const) {
              if (params[key] !== undefined) params[key] = engineQuery;
            }
          }
        }
        const officialOnly = relevanceMode === "strict";
        if (
          normalized.platform === "instagram" ||
          normalized.platform === "tiktok" ||
          normalized.platform === "twitter"
        ) {
          if (normalized.platform === "instagram") {
            // Discovery uses at most two authenticated accounts. The engine
            // automatically falls back to one when only one session is ready.
            params.session_concurrency = 2;
            params.use_all_sessions = false;
          } else {
            params.session_concurrency =
              normalized.platform === "tiktok" ? 1 : SCHEDULER_SOCIAL_SESSION_CONCURRENCY;
            // TikTok still runs one browser at a time. All sessions are supplied
            // only as ordered failover candidates when the active cookie fails.
            params.use_all_sessions = true;
            if (normalized.platform === "tiktok") {
              // TikTok Schedule collection always uses keyword search. The
              // backend expands it into bounded Top/Latest lanes, including a
              // compact hashtag query without switching to the hashtag actor.
              params.tiktok_tiered_keyword_variants = true;
              params.tiktok_tiered_keyword_variant_round = 0;
              if (taskQuery) {
                params.keyword = taskQuery.replace(/\s+AND\s+/gi, " ").trim();
              }
              delete params.expanded_terms;
              delete params.hashtag;
              delete params.query;
              delete params.search;
              delete params.target;
            }
          }
        }
        params.relevance_mode = relevanceMode;
        params.media_only = officialOnly;
        if (!officialOnly) {
          delete params.exclude_official_media;
          for (const key of [
            "official_media_source_ids",
            "official_media_accounts",
            "official_media_domains",
            "official_media_source_id",
            "official_media_account",
            "official_media_domain",
            "official_accounts",
            "official_domains",
          ]) {
            delete params[key];
          }
        } else {
          delete params.exclude_official_media;
          params.official_media_source_ids = [...ALL_OFFICIAL_MEDIA_IDS];
          params.official_media_domains = [...ALL_OFFICIAL_MEDIA_DOMAINS];
          if (normalized.platform === "news") {
            delete params.official_media_accounts;
            delete params.official_media_account;
          } else {
            params.official_media_accounts = OFFICIAL_MEDIA_SOURCES.map((source) =>
              normalized.platform === "instagram"
                ? source.instagram
                : normalized.platform === "tiktok"
                  ? source.tiktok
                  : source.twitter,
            );
          }
        }
        const instagramKeywordSearch =
          normalized.platform === "instagram" &&
          value.searchType !== "hashtag" &&
          (value.searchType === "keyword" || queryMode === "all_terms" || taskUsesAnd);
        if (instagramKeywordSearch) {
          const keyword = (taskQuery || String(params.schedule_query ?? ""))
            .replace(/^#+/, "")
            .replace(/\s+AND\s+/gi, " ")
            .trim();
          if (!keyword) {
            throw new BadRequestException("Keyword Instagram tidak valid");
          }
          params.schedule_query = taskQuery || keyword;
          params.dataset_keyword = taskQuery || keyword;
          params.keyword = keyword;
          delete params.expanded_terms;
          delete params.hashtag;
          delete params.query;
          delete params.search;
          delete params.target;
          delete params.sort;
          delete params.include_top;
        }
        const instagramHashtag =
          normalized.platform === "instagram" &&
          !instagramKeywordSearch &&
          (value.searchType === "hashtag" ||
            (relevanceMode === "broad" && queryMode !== "all_terms" && !taskUsesAnd));
        if (instagramHashtag) {
          const rawQuery = String(
            params.keyword ??
              params.hashtag ??
              params.query ??
              params.search ??
              params.target ??
              params.schedule_query ??
              "",
          ).trim();
          const hashtag = normalizePlatformSearchQuery("instagram", rawQuery, "hashtag");
          if (!hashtag) {
            throw new BadRequestException("Keyword Instagram tidak dapat dibentuk menjadi hashtag");
          }
          params.schedule_query = taskQuery || rawQuery.replace(/^#+/, "").trim();
          params.hashtag = hashtag;
          params.include_top = true;
          params.include_recent = true;
          params.sort = "top";
          delete params.keyword;
          delete params.query;
          delete params.search;
          delete params.target;
        }
        for (const key of ["max_posts", "max_articles", "limit"] as const) {
          const requested = Number(params[key]);
          if (Number.isFinite(requested) && requested > 0) {
            params[key] =
              explicitTargetPerKeyword ??
              Math.min(maximumTarget, Math.max(minimumTarget, Math.trunc(requested)));
          }
        }
        return {
          ...normalized,
          ...(normalized.platform === "tiktok"
            ? { actor: "keyword_search" }
            : instagramKeywordSearch
              ? { actor: "keyword_search" }
              : instagramHashtag
                ? { actor: "hashtag_search" }
                : {}),
          params: {
            ...params,
            ...(excludedTerms.length > 0 ? { excluded_terms: excludedTerms } : {}),
          },
        };
      });
      const dateRange = this.optionalDateRange(value.dateFrom, value.dateTo);
      if (
        value.dateRangeMode !== undefined &&
        value.dateRangeMode !== "rolling" &&
        value.dateRangeMode !== "custom"
      ) {
        throw new BadRequestException("Mode rentang tanggal scheduler tidak valid");
      }
      if (value.dateRangeMode === "custom" && !dateRange) {
        throw new BadRequestException("Rentang tanggal custom wajib diisi");
      }
      // The date range is a Dataset Center/report filter. Engine actors collect
      // a reusable broad pool and must not be narrowed to the current report window.
      const normalizedTasks = tasks;
      const recommendationSourceUrl = this.optionalPublicUrl(value.recommendationSourceUrl);
      return {
        type: "engine_actor_group",
        ...(value.searchType === "keyword" || value.searchType === "hashtag"
          ? { searchType: value.searchType }
          : {}),
        ...(value.queryMode !== undefined ? { queryMode } : {}),
        relevanceMode,
        ...(relevanceMode === "strict" ? { officialSources: [...ALL_OFFICIAL_MEDIA_IDS] } : {}),
        ...(typeof value.query === "string" && value.query.trim()
          ? { query: value.query.trim() }
          : {}),
        queries: configuredQueries,
        ...(typeof value.context === "string" && value.context.trim()
          ? { context: value.context.trim() }
          : {}),
        ...(excludedTerms.length > 0 ? { excludedTerms } : {}),
        ...(Object.keys(platformQueries).length > 0 ? { platformQueries } : {}),
        ...(recommendationSourceUrl ? { recommendationSourceUrl } : {}),
        lookbackDays:
          value.dateRangeMode === "custom" && dateRange
            ? this.inclusiveDateRangeDays(dateRange.from, dateRange.to)
            : value.lookbackDays === 7 || value.lookbackDays === 14
              ? value.lookbackDays
              : 30,
        ...(value.dateRangeMode === "rolling" || value.dateRangeMode === "custom"
          ? { dateRangeMode: value.dateRangeMode }
          : {}),
        ...(dateRange ? { dateFrom: dateRange.from, dateTo: dateRange.to } : {}),
        includeTopComments: value.includeTopComments === true,
        topCommentsLimit: Math.min(
          100,
          Math.max(1, Math.trunc(Number(value.topCommentsLimit) || 10)),
        ),
        commentLimits: this.commentLimits(value.commentLimits),
        commentSelectionStrategy:
          value.commentSelectionStrategy === "top_engagement" ||
          value.commentSelectionStrategy === "latest_activity" ||
          value.commentSelectionStrategy === "deep_investigation"
            ? value.commentSelectionStrategy
            : "top_engagement",
        scheduleTimes: this.scheduleTimes(value.scheduleTimes),
        recurrenceMode:
          value.recurrenceMode === "weekly" || value.recurrenceMode === "monthly"
            ? value.recurrenceMode
            : "daily",
        scheduleWeekdays: this.scheduleWeekdays(value.scheduleWeekdays),
        scheduleMonthlyDay: this.scheduleMonthlyDay(value.scheduleMonthlyDay),
        scheduleMonthlyDays: this.scheduleMonthlyDays(
          value.scheduleMonthlyDays,
          value.scheduleMonthlyDay,
        ),
        ...(displayFilters ? { displayFilters } : {}),
        tasks: normalizedTasks,
        targetPerPlatform:
          explicitTargetPerKeyword ??
          Math.min(
            50,
            Math.max(
              1,
              normalizedTasks.reduce((largest, task) => {
                const params = task.params as Record<string, unknown>;
                const target = Number(params.max_posts ?? params.max_articles ?? params.limit ?? 1);
                return Number.isFinite(target) ? Math.max(largest, Math.trunc(target)) : largest;
              }, 1),
            ),
          ),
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
    const inclusiveDays = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
    if (inclusiveDays > 30) {
      throw new BadRequestException("Rentang tanggal scheduler maksimal 30 hari");
    }
    if (rawTo > jakartaCalendarDate()) {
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
    if (value === undefined) return {};
    if (!record) throw new BadRequestException("Jumlah komentar per platform tidak valid");
    const result = Object.fromEntries(
      (["instagram", "tiktok", "twitter"] as const).flatMap((platform) => {
        const limit = Number(record[platform]);
        return Number.isInteger(limit) && limit >= 1 && limit <= 100 ? [[platform, limit]] : [];
      }),
    );
    const suppliedPlatforms = Object.keys(record);
    if (
      suppliedPlatforms.some(
        (platform) =>
          !["instagram", "tiktok", "twitter"].includes(platform) || !(platform in result),
      )
    ) {
      throw new BadRequestException("Jumlah komentar per platform harus bilangan 1-100");
    }
    return result;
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

  private schedulerQueries(rawQueries: unknown, rawQuery: unknown, rawTasks: unknown): string[] {
    const supplied = Array.isArray(rawQueries)
      ? rawQueries
      : typeof rawQuery === "string"
        ? [rawQuery]
        : Array.isArray(rawTasks)
          ? rawTasks.flatMap((task) => {
              const record = this.jsonRecord(task);
              const params = this.jsonRecord(record?.params);
              const query =
                params?.schedule_query ??
                params?.keyword ??
                params?.hashtag ??
                params?.query ??
                params?.search ??
                params?.target;
              return typeof query === "string" ? [query] : [];
            })
          : [];
    return [
      ...new Map(
        supplied
          .filter((query): query is string => typeof query === "string")
          .flatMap((query) => query.split(","))
          .map((query) => query.trim().replace(/^#+/, ""))
          .filter(Boolean)
          .map((query) => [query.toLocaleLowerCase("id-ID"), query]),
      ).values(),
    ].slice(0, 10);
  }

  private schedulerQueryMode(value: unknown, queries: string[]): SchedulerQueryMode {
    if (value === "single" || value === "all_terms" || value === "separate") return value;
    if (value !== undefined) throw new BadRequestException("Mode keyword scheduler tidak valid");
    if (queries.length > 1) return "separate";
    return schedulerQueryTerms(queries[0] ?? "").length > 1 ? "all_terms" : "single";
  }

  private validateSchedulerQueries(mode: SchedulerQueryMode, queries: string[]): void {
    if (queries.length === 0) throw new BadRequestException("Keyword scheduler wajib diisi");
    if (queries.some((query) => query.length < 2 || query.length > 300)) {
      throw new BadRequestException("Panjang setiap keyword scheduler harus 2-300 karakter");
    }
    if (
      mode === "single" &&
      (queries.length !== 1 ||
        !/^\S+$/.test(queries[0]!) ||
        schedulerQueryTerms(queries[0]!).length !== 1)
    ) {
      throw new BadRequestException("Mode Single hanya menerima satu keyword tanpa spasi");
    }
    if (
      mode === "all_terms" &&
      (queries.length !== 1 || schedulerQueryTerms(queries[0]!).length < 2)
    ) {
      throw new BadRequestException("Mode AND membutuhkan minimal dua keyword tanpa koma");
    }
    if (mode === "separate" && queries.length < 2) {
      throw new BadRequestException(
        "Mode Terpisah membutuhkan minimal dua query yang dipisahkan koma",
      );
    }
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
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > 3) {
      throw new BadRequestException("Jadwal harian harus berisi 1-3 waktu yang valid");
    }
    if (value.length === 0) return undefined;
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
    if (slots.length !== value.length || unique.length !== slots.length) {
      throw new BadRequestException("Waktu jadwal harian tidak valid atau duplikat");
    }
    const ordered = unique.sort(
      (left, right) => left.hour - right.hour || left.minute - right.minute,
    );
    // Legacy schedules could contain three daily slots. Compact them to the
    // first and last slot so existing records also obey the twice-daily policy.
    return ordered.length > 2 ? [ordered[0]!, ordered.at(-1)!] : ordered;
  }

  private scheduleWeekdays(value: unknown): number[] {
    if (!Array.isArray(value)) return [];
    return [
      ...new Set(value.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)),
    ].sort((left, right) => left - right);
  }

  private scheduleMonthlyDay(value: unknown): number {
    const day = Math.trunc(Number(value));
    return Number.isFinite(day) ? Math.min(28, Math.max(1, day)) : 1;
  }

  private scheduleMonthlyDays(value: unknown, fallback: unknown): number[] {
    const source = Array.isArray(value) ? value : [fallback];
    const days = [
      ...new Set(
        source.map(Number).filter((day) => Number.isInteger(day) && day >= 1 && day <= 31),
      ),
    ].sort((left, right) => left - right);
    if (days.length > 10)
      throw new BadRequestException("Maksimal 10 tanggal bulanan dapat dipilih");
    return days.length > 0 ? days : [1];
  }

  private displayFilters(
    value: unknown,
  ): Partial<Record<SourcePlatform, SchedulerDisplayFilter>> | undefined {
    if (value === undefined) return undefined;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new BadRequestException("Filter tampilan sumber data tidak valid");
    }
    const result: Partial<Record<SourcePlatform, SchedulerDisplayFilter>> = {};
    for (const platform of ["instagram", "tiktok", "twitter", "news"] as const) {
      const raw = (value as Record<string, unknown>)[platform];
      if (raw === undefined) continue;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw new BadRequestException("Filter tampilan sumber data tidak valid");
      }
      const filter: SchedulerDisplayFilter = {};
      for (const key of ["minLikes", "minComments", "minViews", "minShares"] as const) {
        if ((raw as Record<string, unknown>)[key] === undefined) continue;
        const number = Math.trunc(Number((raw as Record<string, unknown>)[key]));
        if (!Number.isFinite(number) || number < 0 || number > 1_000_000_000) {
          throw new BadRequestException("Nilai filter engagement harus 0 sampai 1.000.000.000");
        }
        // Zero has the same public meaning as an empty optional field. Do not
        // persist it as an apparent active threshold in subsequent API reads.
        if (number === 0) continue;
        filter[key] = number;
      }
      if (Object.keys(filter).length > 0) result[platform] = filter;
    }
    return Object.keys(result).length > 0 ? result : undefined;
  }

  private scheduleTimesFromConfiguration(
    configuration: SchedulerEngineConfiguration,
  ): Array<{ hour: number; minute: number }> | undefined {
    return configuration.type === "engine_actor_group" ? configuration.scheduleTimes : undefined;
  }

  private scheduleCronExpression(
    triggerType: SchedulerTriggerType,
    cronExpression: string | undefined,
    configuration: SchedulerEngineConfiguration,
  ): string | undefined {
    if (triggerType !== SchedulerTriggerType.CRON || configuration.type !== "engine_actor_group") {
      return cronExpression;
    }
    if ((configuration.scheduleTimes?.length ?? 0) > 2) {
      throw new BadRequestException("Jadwal otomatis dibatasi maksimal 2 kali sehari");
    }
    const first = configuration.scheduleTimes?.[0];
    if (!first) return cronExpression;
    if (configuration.recurrenceMode === "weekly") {
      const weekdays = configuration.scheduleWeekdays ?? [];
      if (weekdays.length === 0) {
        throw new BadRequestException("Pilih minimal satu hari untuk jadwal mingguan");
      }
      return `${first.minute} ${first.hour} * * ${weekdays.join(",")}`;
    }
    if (configuration.recurrenceMode === "monthly") {
      const days = configuration.scheduleMonthlyDays ?? [configuration.scheduleMonthlyDay ?? 1];
      return `${first.minute} ${first.hour} ${days.join(",")} * *`;
    }
    return `${first.minute} ${first.hour} * * *`;
  }

  private assertScheduleSpacing(
    candidate: SchedulerTimingCandidate,
    existing: readonly SchedulerTimingCandidate[],
  ) {
    if (String(candidate.triggerType).toUpperCase() !== SchedulerTriggerType.CRON) return;
    const conflict = findSchedulerTimingConflict(candidate, existing);
    if (!conflict) return;
    if (!conflict.existing.id) {
      throw new BadRequestException(
        `Jarak antar waktu dalam satu jadwal harus minimal ${MIN_SCHEDULER_SPACING_MINUTES} menit.`,
      );
    }
    throw new ConflictException(
      `Jadwal "${candidate.name}" pada ${formatScheduleMinute(conflict.candidateMinutes)} WIB berdekatan dengan jadwal "${conflict.existing.name}" pada ${formatScheduleMinute(conflict.existingMinutes)} WIB. Jarak antar jadwal harus minimal ${MIN_SCHEDULER_SPACING_MINUTES} menit. Edit salah satu jadwal terlebih dahulu.`,
    );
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
