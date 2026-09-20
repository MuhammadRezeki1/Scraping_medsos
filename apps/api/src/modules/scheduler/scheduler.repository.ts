import { Injectable } from "@nestjs/common";
import {
  InvestigationStatus,
  JobStatus,
  QueuePriority,
  SchedulerStatus,
  SchedulerTriggerType,
  type Prisma,
} from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import {
  buildDynamicEntityProfile,
  normalizeEntityText,
  scoreDynamicEntityCandidate,
} from "../engine/dynamic-entity-matcher";
import {
  passesSchedulerDisplayFilter,
  schedulerDisplayFilterWhere,
} from "./scheduler-display-filter";
import { matchesSchedulerQuery, schedulerQueryDiscoveryTerms } from "./scheduler-query";
import type { SchedulerTimingCandidate } from "./scheduler-time-spacing";

@Injectable()
export class SchedulerRepository {
  constructor(private readonly prisma: PrismaService) {}

  queuePolicy(workspaceId: string) {
    return this.prisma.systemSetting.findUnique({
      where: {
        workspaceId_key: {
          workspaceId,
          key: "system-workload.queue-policy",
        },
      },
      select: { value: true },
    });
  }

  list(workspaceId: string) {
    return this.prisma.scheduler
      .findMany({
        where: { workspaceId, deletedAt: null },
        include: {
          investigation: { select: { id: true, title: true } },
          executions: {
            orderBy: { createdAt: "desc" },
            take: 1,
            include: {
              engineJobs: {
                select: {
                  status: true,
                  input: true,
                  startedAt: true,
                  finishedAt: true,
                  createdAt: true,
                  updatedAt: true,
                  engine: { select: { platform: true, name: true } },
                },
                orderBy: { createdAt: "asc" },
              },
            },
          },
          queueItems: { orderBy: { createdAt: "desc" }, take: 1 },
          _count: { select: { executions: true, queueItems: true } },
        },
        orderBy: { updatedAt: "desc" },
      })
      .then((schedulers) =>
        schedulers.map((scheduler) => ({
          ...scheduler,
          executions: scheduler.executions.map((execution) => ({
            ...execution,
            engineJobs: execution.engineJobs.map((job) => ({ ...job, output: null })),
          })),
        })),
      );
  }

  findById(workspaceId: string, id: string) {
    return this.prisma.scheduler.findFirst({
      where: { id, workspaceId, deletedAt: null },
      include: {
        investigation: true,
        histories: { orderBy: { createdAt: "desc" }, take: 100 },
        executions: { orderBy: { createdAt: "desc" }, take: 100 },
        queueItems: { orderBy: { createdAt: "desc" }, take: 100 },
      },
    });
  }

  findByIdIncludingDeleted(workspaceId: string, id: string) {
    return this.prisma.scheduler.findFirst({
      where: { id, workspaceId },
      include: {
        investigation: true,
        histories: { orderBy: { createdAt: "desc" }, take: 100 },
        executions: { orderBy: { createdAt: "desc" }, take: 100 },
        queueItems: { orderBy: { createdAt: "desc" }, take: 100 },
      },
    });
  }

  findIdentity(workspaceId: string, id: string) {
    return this.prisma.scheduler.findFirst({
      where: { id, workspaceId, deletedAt: null },
      select: {
        id: true,
        workspaceId: true,
        investigationId: true,
        name: true,
        status: true,
      },
    });
  }

  findIdentityIncludingDeleted(workspaceId: string, id: string) {
    return this.prisma.scheduler.findFirst({
      where: { id, workspaceId },
      select: {
        id: true,
        workspaceId: true,
        investigationId: true,
        name: true,
        status: true,
        deletedAt: true,
      },
    });
  }

  findByName(workspaceId: string, name: string) {
    return this.prisma.scheduler.findFirst({
      where: {
        workspaceId,
        name: { equals: name, mode: "insensitive" },
        deletedAt: null,
      },
      select: { id: true },
    });
  }

  listTimingCandidates(workspaceId: string, excludeId?: string) {
    return this.prisma.scheduler.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        triggerType: SchedulerTriggerType.CRON,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: {
        id: true,
        name: true,
        triggerType: true,
        cronExpression: true,
        configuration: true,
      },
    });
  }

  findInvestigation(workspaceId: string, id: string) {
    return this.prisma.investigation.findFirst({
      where: { id, workspaceId, deletedAt: null },
      select: { id: true },
    });
  }

  async findOrCreateDailyMonitoringInvestigation(workspaceId: string, userId: string) {
    const title = "[SYSTEM:PANTAU-ISSUE-HARIAN] Korpus Otomatis";
    const existing = await this.prisma.investigation.findFirst({
      where: { workspaceId, title, deletedAt: null },
      select: { id: true },
    });
    if (existing) return existing;

    return this.prisma.investigation.create({
      data: {
        workspaceId,
        title,
        description:
          "Konteks internal Pantau Issue Harian. Dibuat otomatis dan tidak memerlukan pilihan investigasi dari pengguna.",
        platform: "multi-platform",
        target: "pantau-issue-harian",
        status: InvestigationStatus.READY,
        createdBy: userId,
      },
      select: { id: true },
    });
  }

  async findDue(now: Date) {
    const candidates = await this.prisma.scheduler.findMany({
      where: {
        status: { in: [SchedulerStatus.SCHEDULED, SchedulerStatus.FAILED] },
        triggerType: { in: [SchedulerTriggerType.CRON, SchedulerTriggerType.INTERVAL] },
        deletedAt: null,
        OR: [{ nextRunAt: { lte: now } }, { nextRunAt: null }],
      },
      include: {
        investigation: { select: { createdBy: true } },
      },
      orderBy: { nextRunAt: "asc" },
      take: 50,
    });
    const weight: Record<QueuePriority, number> = {
      LOWEST: 1,
      LOW: 2,
      NORMAL: 3,
      HIGH: 4,
      HIGHEST: 5,
    };
    return candidates
      .sort((left, right) => {
        const priority = weight[right.priority] - weight[left.priority];
        if (priority !== 0) return priority;
        return (left.nextRunAt?.getTime() ?? 0) - (right.nextRunAt?.getTime() ?? 0);
      })
      .slice(0, 3);
  }

  findExecution(workspaceId: string, id: string) {
    return this.prisma.schedulerExecution.findFirst({
      where: { id, workspaceId },
      include: {
        engineJobs: {
          include: {
            engine: { select: { platform: true } },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });
  }

  findExecutionStatus(workspaceId: string, id: string) {
    return this.prisma.schedulerExecution.findFirst({
      where: { id, workspaceId },
      select: { id: true, status: true },
    });
  }

  async hasPriorExecution(workspaceId: string, schedulerId: string): Promise<boolean> {
    return (
      (await this.prisma.schedulerExecution.count({
        where: { workspaceId, schedulerId },
      })) > 0
    );
  }

  async hasDatasetForMission(
    workspaceId: string,
    queries: string[],
    dateFrom?: string,
    dateTo?: string,
  ) {
    const terms = queries.map((query) => query.trim()).filter(Boolean);
    if (terms.length === 0) return false;
    const from = dateFrom ? new Date(`${dateFrom}T00:00:00.000Z`) : undefined;
    const to = dateTo ? new Date(`${dateTo}T23:59:59.999Z`) : undefined;
    return (
      (await this.prisma.datasetPost.count({
        where: {
          workspaceId,
          official: true,
          archivedAt: null,
          ...(from || to
            ? { postedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
            : {}),
          OR: terms.map((term) => ({ text: { contains: term, mode: "insensitive" } })),
        },
      })) > 0
    );
  }

  async datasetPreviewForSchedule(
    workspaceId: string,
    options: {
      queries: string[];
      platforms: string[];
      dateFrom?: string;
      dateTo?: string;
      limitPerPlatform: number;
      queryMode?: "single" | "all_terms" | "separate";
      relevanceMode?: "strict" | "broad";
      displayFilters?: Partial<
        Record<
          string,
          { minLikes?: number; minComments?: number; minViews?: number; minShares?: number }
        >
      >;
    },
  ) {
    const queries = options.queries.map((query) => query.trim()).filter(Boolean);
    const normalizedQueries = queries.map((query) => this.normalizeSearchText(query));
    const platforms = [...new Set(options.platforms.map((platform) => platform.toLowerCase()))];
    if (queries.length === 0 || platforms.length === 0) {
      return { total: 0, counts: {}, queryCounts: {}, items: [] };
    }

    const profiles = new Map(
      queries.map((query) => [query, buildDynamicEntityProfile(query)] as const),
    );
    const discoveryTerms = [
      ...new Set(
        queries.flatMap((query) => {
          if (options.queryMode === "single" || options.queryMode === "all_terms") {
            return schedulerQueryDiscoveryTerms(query, options.queryMode);
          }
          const profile = profiles.get(query);
          return profile
            ? [profile.primaryPhrase, ...profile.aliases, ...profile.tokens]
            : [normalizeEntityText(query)];
        }),
      ),
    ].filter(Boolean);

    const from = options.dateFrom ? new Date(`${options.dateFrom}T00:00:00.000+07:00`) : undefined;
    const to = options.dateTo ? new Date(`${options.dateTo}T23:59:59.999+07:00`) : undefined;
    // Fetch a bounded candidate window per platform. A single engagement-
    // ordered window let social posts occupy all 500 rows before News (whose
    // engagement metrics are commonly zero), making a queued schedule show
    // News=0 even when matching articles already existed in Dataset Center.
    const candidates = (
      await Promise.all(
        platforms.map((platform) =>
          this.prisma.datasetPost.findMany({
            where: {
              workspaceId,
              ...(options.relevanceMode === "strict" ? { official: true } : {}),
              archivedAt: null,
              platform,
              sourceUrl: { not: null },
              ...(from || to
                ? { postedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
                : {}),
              // Preview filtering happens against the persisted corpus. It
              // must never narrow the upstream engine request. Keep both OR
              // groups inside AND so the discovery OR cannot replace the
              // engagement OR (likes OR comments, etc.).
              AND: [
                schedulerDisplayFilterWhere(options.displayFilters?.[platform]),
                {
                  OR: discoveryTerms.flatMap((term) => [
                    { text: { contains: term, mode: "insensitive" as const } },
                    { keyword: { keyword: { contains: term, mode: "insensitive" as const } } },
                  ]),
                },
              ],
            },
            include: {
              keyword: { select: { keyword: true } },
              masterTopic: { select: { name: true } },
            },
            orderBy: [
              { likeCount: "desc" },
              { commentCount: "desc" },
              { viewCount: "desc" },
              { postedAt: "desc" },
            ],
            take: 500,
          }),
        ),
      )
    ).flat();

    const matches = candidates.flatMap((post) => {
      if (post.platform === "twitter" && /^RT\s+@/i.test(post.text)) return [];
      const metadata = normalizeEntityText(post.keyword?.keyword ?? "");
      const searchable = post.text;
      const matchedQueries = queries.filter((query, index) => {
        if (options.queryMode === "single" || options.queryMode === "all_terms") {
          return matchesSchedulerQuery(searchable, query, options.queryMode);
        }
        const profile = profiles.get(query);
        if (!profile) {
          const normalizedQuery = normalizedQueries[index] ?? "";
          return (
            normalizedQuery.length > 0 &&
            ` ${this.normalizeSearchText(searchable)} `.includes(` ${normalizedQuery} `)
          );
        }
        const curatedMetadataMatch = profile.tokens.some(
          (token) => token.length >= 3 && ` ${metadata} `.includes(` ${token} `),
        );
        return scoreDynamicEntityCandidate(searchable, profile, 0, curatedMetadataMatch ? 85 : 0)
          .accepted;
      });
      const filter = options.displayFilters?.[post.platform];
      const visible = passesSchedulerDisplayFilter(filter, {
        likes: Number(post.likeCount),
        comments: Number(post.commentCount),
        views: Number(post.viewCount),
        shares: Number(post.shareCount),
      });
      return matchedQueries.length > 0 && visible ? [{ post, matchedQueries }] : [];
    });
    const counts = matches.reduce<Record<string, number>>((result, match) => {
      result[match.post.platform] = (result[match.post.platform] ?? 0) + 1;
      return result;
    }, {});
    const queryCounts = matches.reduce<Record<string, Record<string, number>>>((result, match) => {
      for (const query of match.matchedQueries) {
        result[query] ??= {};
        result[query]![match.post.platform] = (result[query]![match.post.platform] ?? 0) + 1;
      }
      return result;
    }, {});
    const orderedMatches = [...matches].sort((left, right) => {
      if (left.post.platform !== "instagram" || right.post.platform !== "instagram") return 0;
      const leftEngagement =
        Number(left.post.likeCount) + Number(left.post.commentCount) + Number(left.post.shareCount);
      const rightEngagement =
        Number(right.post.likeCount) +
        Number(right.post.commentCount) +
        Number(right.post.shareCount);
      if (rightEngagement !== leftEngagement) return rightEngagement - leftEngagement;
      const viewsDifference = Number(right.post.viewCount) - Number(left.post.viewCount);
      if (viewsDifference !== 0) return viewsDifference;
      return (right.post.postedAt?.getTime() ?? 0) - (left.post.postedAt?.getTime() ?? 0);
    });
    const selectedById = new Map<string, (typeof matches)[number]>();
    for (const query of queries) {
      for (const platform of platforms) {
        let addedForQuery = 0;
        for (const match of orderedMatches) {
          if (
            match.post.platform !== platform ||
            !match.matchedQueries.some(
              (candidate) => normalizeEntityText(candidate) === normalizeEntityText(query),
            )
          ) {
            continue;
          }
          const current = selectedById.get(match.post.id);
          if (current) {
            selectedById.set(match.post.id, {
              ...current,
              matchedQueries: [...new Set([...current.matchedQueries, query])],
            });
            continue;
          }
          if (addedForQuery >= options.limitPerPlatform) break;
          selectedById.set(match.post.id, match);
          addedForQuery += 1;
        }
      }
    }
    const selectedMatches = [...selectedById.values()];
    const items = selectedMatches.map(({ post, matchedQueries }) => ({
      datasetPostId: post.id,
      platform: post.platform,
      query: matchedQueries.join(", "),
      matchedQueries,
      author: post.authorDisplayName ?? post.authorUsername ?? "",
      authorUsername: post.authorUsername ?? "",
      caption: post.text,
      url: post.sourceUrl ?? "",
      imageUrl: post.thumbnailUrl ?? "",
      postedAt: post.postedAt?.toISOString() ?? "",
      likesCount: Number(post.likeCount),
      viewsCount: Number(post.viewCount),
      commentsCount: Number(post.commentCount),
      sharesCount: Number(post.shareCount),
      topComments: [],
    }));

    return { total: matches.length, counts, queryCounts, items };
  }

  async hasActiveExecution(workspaceId: string, schedulerId: string) {
    return (
      (await this.prisma.schedulerExecution.count({
        where: {
          workspaceId,
          schedulerId,
          status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] },
        },
      })) > 0
    );
  }

  private normalizeSearchText(value: string) {
    return value
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase("id-ID")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  }

  findActiveExecution(workspaceId: string, schedulerId: string) {
    return this.prisma.schedulerExecution.findFirst({
      where: {
        workspaceId,
        schedulerId,
        status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] },
      },
      include: {
        engineJobs: {
          include: { engine: { select: { platform: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  cancelActiveExecution(
    workspaceId: string,
    schedulerId: string,
    executionId: string,
    durationMs: number,
    schedulerStatus: SchedulerStatus,
    nextRunAt: Date | null,
  ) {
    const now = new Date();
    return this.prisma.$transaction([
      this.prisma.schedulerExecution.update({
        where: { id: executionId },
        data: {
          status: JobStatus.CANCELLED,
          errorMessage: "Dihentikan oleh operator",
          finishedAt: now,
          durationMs,
        },
      }),
      this.prisma.engineJob.updateMany({
        where: {
          workspaceId,
          schedulerExecutionId: executionId,
          status: {
            in: [JobStatus.CREATED, JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.RETRYING],
          },
        },
        data: {
          status: JobStatus.CANCELLED,
          errorMessage: "Dihentikan oleh operator",
          finishedAt: now,
        },
      }),
      this.prisma.schedulerQueue.updateMany({
        where: {
          workspaceId,
          schedulerId,
          status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] },
        },
        data: { status: JobStatus.CANCELLED },
      }),
      this.prisma.scheduler.update({
        where: { id: schedulerId, workspaceId },
        data: { status: schedulerStatus, nextRunAt },
      }),
      this.prisma.schedulerHistory.create({
        data: {
          workspaceId,
          schedulerId,
          event: "Scheduler execution stopped by operator",
          status: schedulerStatus,
          detail: executionId,
        },
      }),
    ]);
  }

  resetStaleActiveStatus(workspaceId: string, schedulerId: string, nextRunAt: Date | null) {
    return this.prisma.$transaction(async (transaction) => {
      const activeExecutions = await transaction.schedulerExecution.count({
        where: {
          workspaceId,
          schedulerId,
          status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] },
        },
      });
      if (activeExecutions > 0) return false;

      const updated = await transaction.scheduler.updateMany({
        where: {
          id: schedulerId,
          workspaceId,
          status: { in: [SchedulerStatus.QUEUED, SchedulerStatus.RUNNING] },
        },
        data: { status: SchedulerStatus.SCHEDULED, nextRunAt },
      });
      if (updated.count === 0) return false;

      await transaction.schedulerHistory.create({
        data: {
          workspaceId,
          schedulerId,
          event: "Stale scheduler status cleared by operator",
          status: SchedulerStatus.SCHEDULED,
          detail: "No queued or running execution remained",
        },
      });
      return true;
    });
  }

  cancelExecutionEngineJobs(workspaceId: string, executionId: string) {
    return this.prisma.engineJob.updateMany({
      where: {
        workspaceId,
        schedulerExecutionId: executionId,
        status: {
          in: [JobStatus.CREATED, JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.RETRYING],
        },
      },
      data: {
        status: JobStatus.CANCELLED,
        errorMessage: "Dihentikan oleh operator",
        finishedAt: new Date(),
      },
    });
  }

  create(data: Prisma.SchedulerUncheckedCreateInput) {
    return this.prisma.$transaction(async (transaction) => {
      return this.createInTransaction(transaction, data);
    });
  }

  async createWithTimingGuard(
    data: Prisma.SchedulerUncheckedCreateInput,
    validate: (candidates: SchedulerTimingCandidate[]) => void,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`scheduler-spacing:${data.workspaceId}`}))`;
      const candidates = await transaction.scheduler.findMany({
        where: {
          workspaceId: data.workspaceId,
          deletedAt: null,
          triggerType: SchedulerTriggerType.CRON,
        },
        select: {
          id: true,
          name: true,
          triggerType: true,
          cronExpression: true,
          configuration: true,
        },
      });
      validate(candidates);
      return this.createInTransaction(transaction, data);
    });
  }

  private async createInTransaction(
    transaction: Prisma.TransactionClient,
    data: Prisma.SchedulerUncheckedCreateInput,
  ) {
    const deletedRows = await transaction.scheduler.findMany({
      where: {
        workspaceId: data.workspaceId,
        name: { equals: data.name, mode: "insensitive" },
        deletedAt: { not: null },
      },
      select: { id: true, name: true },
    });

    for (const deleted of deletedRows) {
      await transaction.scheduler.update({
        where: { id: deleted.id, workspaceId: data.workspaceId },
        data: { name: this.deletedSchedulerName(deleted.name, deleted.id) },
      });
    }

    return transaction.scheduler.create({
      data: {
        ...data,
        histories: {
          create: {
            workspaceId: data.workspaceId,
            event: "Scheduler created",
            status: SchedulerStatus.CREATED,
          },
        },
      },
    });
  }

  update(workspaceId: string, id: string, data: Prisma.SchedulerUpdateInput) {
    return this.prisma.scheduler.update({ where: { id, workspaceId }, data });
  }

  async updateWithTimingGuard(
    workspaceId: string,
    id: string,
    data: Prisma.SchedulerUpdateInput,
    validate: (candidates: SchedulerTimingCandidate[]) => void,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`scheduler-spacing:${workspaceId}`}))`;
      const candidates = await transaction.scheduler.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          triggerType: SchedulerTriggerType.CRON,
          id: { not: id },
        },
        select: {
          id: true,
          name: true,
          triggerType: true,
          cronExpression: true,
          configuration: true,
        },
      });
      validate(candidates);
      return transaction.scheduler.update({ where: { id, workspaceId }, data });
    });
  }

  transition(
    workspaceId: string,
    id: string,
    status: SchedulerStatus,
    event: string,
    nextRunAt?: Date | null,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const scheduler = await transaction.scheduler.update({
        where: { id, workspaceId },
        data: { status, ...(nextRunAt !== undefined ? { nextRunAt } : {}) },
      });
      await transaction.schedulerHistory.create({
        data: { workspaceId, schedulerId: id, event, status },
      });
      return scheduler;
    });
  }

  softDelete(workspaceId: string, id: string) {
    return this.prisma.$transaction(async (transaction) => {
      const scheduler = await transaction.scheduler.findUniqueOrThrow({
        where: { id, workspaceId },
        select: { name: true },
      });
      return transaction.scheduler.update({
        where: { id, workspaceId },
        data: {
          name: this.deletedSchedulerName(scheduler.name, id),
          status: SchedulerStatus.CANCELLED,
          deletedAt: new Date(),
        },
      });
    });
  }

  private deletedSchedulerName(name: string, id: string) {
    return `${name} [dihapus:${id}]`;
  }

  clearIpoleksSchedule(workspaceId: string, id: string) {
    return this.prisma.scheduler.update({
      where: { id, workspaceId },
      data: {
        status: SchedulerStatus.PAUSED,
        nextRunAt: null,
        deletedAt: null,
      },
    });
  }

  enqueue(
    workspaceId: string,
    schedulerId: string,
    investigationId: string,
    priority: QueuePriority,
    payload: Prisma.InputJsonValue,
    correlationId?: string,
    nextRunAt?: Date | null,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const execution = await transaction.schedulerExecution.create({
        data: {
          workspaceId,
          schedulerId,
          investigationId,
          status: JobStatus.QUEUED,
          ...(correlationId ? { correlationId } : {}),
        },
      });
      const queue = await transaction.schedulerQueue.create({
        data: {
          workspaceId,
          schedulerId,
          priority,
          payload,
          status: JobStatus.QUEUED,
        },
      });
      await transaction.scheduler.update({
        where: { id: schedulerId, workspaceId },
        data: {
          status: SchedulerStatus.QUEUED,
          lastRunAt: new Date(),
          ...(nextRunAt !== undefined ? { nextRunAt } : {}),
        },
      });
      await transaction.schedulerHistory.create({
        data: {
          workspaceId,
          schedulerId,
          event: "Scheduler queued",
          status: SchedulerStatus.QUEUED,
          detail: execution.id,
        },
      });
      return { execution, queue };
    });
  }

  recoverableQueueItems() {
    return this.prisma.schedulerQueue.findMany({
      where: { status: { in: [JobStatus.CREATED, JobStatus.QUEUED, JobStatus.RETRYING] } },
      include: {
        scheduler: {
          select: {
            executions: {
              where: { status: { in: [JobStatus.CREATED, JobStatus.QUEUED, JobStatus.RETRYING] } },
              orderBy: { createdAt: "desc" },
              take: 1,
              select: { id: true, correlationId: true },
            },
          },
        },
      },
      orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
      take: 100,
    });
  }

  markDispatchFailed(
    workspaceId: string,
    schedulerId: string,
    executionId: string,
    queueId: string,
    message: string,
    schedulerStatus: SchedulerStatus = SchedulerStatus.FAILED,
    nextRunAt?: Date | null,
  ) {
    return this.prisma.$transaction([
      this.prisma.schedulerExecution.update({
        where: { id: executionId },
        data: {
          status: JobStatus.FAILED,
          errorMessage: message,
          finishedAt: new Date(),
        },
      }),
      this.prisma.schedulerQueue.update({
        where: { id: queueId },
        data: { status: JobStatus.FAILED },
      }),
      this.prisma.scheduler.update({
        where: { id: schedulerId, workspaceId },
        data: {
          status: schedulerStatus,
          ...(nextRunAt !== undefined ? { nextRunAt } : {}),
        },
      }),
    ]);
  }

  deferAfterClockFailure(workspaceId: string, schedulerId: string, retryAt: Date, detail: string) {
    return this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.scheduler.updateMany({
        where: {
          id: schedulerId,
          workspaceId,
          deletedAt: null,
          triggerType: { in: [SchedulerTriggerType.CRON, SchedulerTriggerType.INTERVAL] },
          status: { in: [SchedulerStatus.SCHEDULED, SchedulerStatus.FAILED] },
        },
        data: { status: SchedulerStatus.SCHEDULED, nextRunAt: retryAt },
      });
      if (updated.count === 0) return false;
      await transaction.schedulerHistory.create({
        data: {
          workspaceId,
          schedulerId,
          event: "Scheduler clock retry deferred",
          status: SchedulerStatus.SCHEDULED,
          detail,
        },
      });
      return true;
    });
  }

  markDispatched(
    workspaceId: string,
    schedulerId: string,
    status: SchedulerStatus,
    nextRunAt: Date | null,
  ) {
    return this.prisma.scheduler.update({
      where: { id: schedulerId, workspaceId },
      data: { status, nextRunAt, lastRunAt: new Date() },
    });
  }

  markRunning(workspaceId: string, schedulerId: string, executionId: string, queueId: string) {
    const now = new Date();
    return this.prisma.$transaction([
      this.prisma.schedulerExecution.update({
        where: { id: executionId },
        data: { status: JobStatus.RUNNING, startedAt: now },
      }),
      this.prisma.schedulerQueue.update({
        where: { id: queueId },
        data: { status: JobStatus.RUNNING, lockedAt: now },
      }),
      this.prisma.scheduler.update({
        where: { id: schedulerId, workspaceId },
        data: { status: SchedulerStatus.RUNNING },
      }),
    ]);
  }

  async updateMissionProgress(
    workspaceId: string,
    executionId: string,
    progressState: Prisma.InputJsonValue,
    plannedTargets?: Prisma.InputJsonValue,
  ) {
    const current = await this.prisma.schedulerExecution.findFirst({
      where: {
        id: executionId,
        workspaceId,
        status: { in: [JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.RETRYING] },
      },
      select: { progressState: true },
    });
    if (!current) return { count: 0 };
    const previous =
      current.progressState &&
      typeof current.progressState === "object" &&
      !Array.isArray(current.progressState)
        ? current.progressState
        : {};
    const incoming =
      progressState && typeof progressState === "object" && !Array.isArray(progressState)
        ? progressState
        : {};
    return this.prisma.schedulerExecution.updateMany({
      where: {
        id: executionId,
        workspaceId,
        status: { in: [JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.RETRYING] },
      },
      data: {
        // Progress updates are partial snapshots. Preserve Dataset Center counts and
        // timeline metadata when the worker advances to comments/report/completed.
        progressState: { ...previous, ...incoming } as Prisma.InputJsonObject,
        ...(plannedTargets ? { plannedTargets } : {}),
      },
    });
  }

  markCompleted(
    workspaceId: string,
    schedulerId: string,
    executionId: string,
    queueId: string,
    durationMs: number,
    schedulerStatus: SchedulerStatus,
    detail: string,
  ) {
    const now = new Date();
    return this.prisma.$transaction([
      this.prisma.schedulerExecution.update({
        where: { id: executionId },
        data: {
          status: JobStatus.COMPLETED,
          finishedAt: now,
          durationMs,
        },
      }),
      this.prisma.schedulerQueue.update({
        where: { id: queueId },
        data: { status: JobStatus.COMPLETED },
      }),
      this.prisma.scheduler.update({
        where: { id: schedulerId, workspaceId },
        data: { status: schedulerStatus },
      }),
      this.prisma.schedulerHistory.create({
        data: {
          workspaceId,
          schedulerId,
          event: "Scheduled engine job dispatched",
          status: schedulerStatus,
          detail,
        },
      }),
    ]);
  }

  markPartialSuccess(
    workspaceId: string,
    schedulerId: string,
    executionId: string,
    queueId: string,
    durationMs: number,
    recurring: boolean,
    detail: string,
  ) {
    const now = new Date();
    const schedulerStatus = recurring ? SchedulerStatus.SCHEDULED : SchedulerStatus.COMPLETED;
    return this.prisma.$transaction([
      this.prisma.schedulerExecution.update({
        where: { id: executionId },
        data: {
          status: JobStatus.PARTIAL_SUCCESS,
          validationStatus: "PARTIAL",
          errorMessage: detail,
          finishedAt: now,
          durationMs,
        },
      }),
      this.prisma.schedulerQueue.update({
        where: { id: queueId },
        data: { status: JobStatus.PARTIAL_SUCCESS },
      }),
      this.prisma.scheduler.update({
        where: { id: schedulerId, workspaceId },
        data: { status: schedulerStatus },
      }),
      this.prisma.schedulerHistory.create({
        data: {
          workspaceId,
          schedulerId,
          event: "Mission partial success",
          status: schedulerStatus,
          detail,
        },
      }),
    ]);
  }

  markExecutionFailed(
    workspaceId: string,
    schedulerId: string,
    executionId: string,
    queueId: string,
    message: string,
    durationMs: number,
    recurring: boolean,
  ) {
    const now = new Date();
    const schedulerStatus = recurring ? SchedulerStatus.SCHEDULED : SchedulerStatus.FAILED;
    return this.prisma.$transaction([
      this.prisma.schedulerExecution.update({
        where: { id: executionId },
        data: {
          status: JobStatus.FAILED,
          errorMessage: message,
          finishedAt: now,
          durationMs,
        },
      }),
      this.prisma.schedulerQueue.update({
        where: { id: queueId },
        data: { status: JobStatus.FAILED },
      }),
      this.prisma.scheduler.update({
        where: { id: schedulerId, workspaceId },
        data: { status: schedulerStatus },
      }),
      this.prisma.schedulerHistory.create({
        data: {
          workspaceId,
          schedulerId,
          event: "Scheduled engine dispatch failed",
          status: schedulerStatus,
          detail: message,
        },
      }),
    ]);
  }

  history(workspaceId: string, schedulerId: string) {
    return this.prisma.schedulerHistory.findMany({
      where: { workspaceId, schedulerId },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }

  executions(workspaceId: string, schedulerId: string) {
    return this.prisma.schedulerExecution
      .findMany({
        where: { workspaceId, schedulerId },
        select: {
          id: true,
          status: true,
          attempt: true,
          startedAt: true,
          finishedAt: true,
          durationMs: true,
          errorMessage: true,
          correlationId: true,
          validationStatus: true,
          plannedTargets: true,
          progressState: true,
          createdAt: true,
          engineJobs: {
            select: {
              id: true,
              externalJobId: true,
              status: true,
              target: true,
              input: true,
              errorMessage: true,
              startedAt: true,
              finishedAt: true,
              createdAt: true,
              updatedAt: true,
              engine: { select: { platform: true, name: true } },
            },
            orderBy: { createdAt: "asc" },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 20,
      })
      .then((executions) =>
        executions.map((execution) => ({
          ...execution,
          engineJobs: execution.engineJobs.map((job) => ({ ...job, output: null })),
        })),
      );
  }

  async executionDetail(
    workspaceId: string,
    schedulerId: string,
    executionId: string,
    includeJobOutput = true,
  ) {
    if (!includeJobOutput) {
      const execution = await this.prisma.schedulerExecution.findFirst({
        where: { id: executionId, workspaceId, schedulerId },
        include: {
          engineJobs: {
            select: {
              id: true,
              externalJobId: true,
              status: true,
              target: true,
              input: true,
              errorMessage: true,
              startedAt: true,
              finishedAt: true,
              createdAt: true,
              updatedAt: true,
              engine: { select: { platform: true, name: true } },
            },
            orderBy: { createdAt: "asc" },
          },
        },
      });
      if (!execution) return null;
      return {
        ...execution,
        engineJobs: execution.engineJobs.map((job) => ({ ...job, output: null })),
      };
    }
    return this.prisma.schedulerExecution.findFirst({
      where: { id: executionId, workspaceId, schedulerId },
      include: {
        engineJobs: {
          include: {
            engine: { select: { platform: true, name: true } },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });
  }

  deleteExecution(workspaceId: string, schedulerId: string, executionId: string) {
    return this.prisma.schedulerExecution.deleteMany({
      where: { id: executionId, workspaceId, schedulerId, status: JobStatus.CANCELLED },
    });
  }

  async dailyReportForExecution(workspaceId: string, executionId: string) {
    const reports = await this.dailyReportsForExecution(workspaceId, executionId);
    return reports[0] ?? null;
  }

  async dailyReportsForExecution(workspaceId: string, executionId: string) {
    return this.prisma.report.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        AND: [
          { content: { path: ["scraping", "source"], equals: "scheduler" } },
          {
            content: {
              path: ["scraping", "schedulerExecutionId"],
              equals: executionId,
            },
          },
        ],
      },
      select: {
        id: true,
        title: true,
        status: true,
        content: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
      take: 20,
    });
  }

  dailyReportsForExecutions(workspaceId: string, executionIds: string[]) {
    if (executionIds.length === 0) return Promise.resolve([]);
    return this.prisma.report.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        AND: [
          { content: { path: ["scraping", "source"], equals: "scheduler" } },
          {
            OR: executionIds.map((executionId) => ({
              content: {
                path: ["scraping", "schedulerExecutionId"],
                equals: executionId,
              },
            })),
          },
        ],
      },
      select: {
        content: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
    });
  }

  dailySourceDatasetPosts(
    workspaceId: string,
    input: { ids: string[]; urls: string[]; externalIds: string[] },
  ) {
    const conditions: Prisma.DatasetPostWhereInput[] = [];
    if (input.ids.length > 0) conditions.push({ id: { in: input.ids } });
    if (input.urls.length > 0) conditions.push({ sourceUrl: { in: input.urls } });
    if (input.externalIds.length > 0) conditions.push({ externalId: { in: input.externalIds } });
    if (conditions.length === 0) return Promise.resolve([]);
    return this.prisma.datasetPost.findMany({
      where: { workspaceId, archivedAt: null, OR: conditions },
      include: {
        keyword: { select: { keyword: true } },
        masterTopic: { select: { name: true } },
        comments: {
          orderBy: [
            { likeCount: "desc" },
            { replyCount: "desc" },
            { postedAt: "desc" },
            { externalId: "asc" },
          ],
          take: 200,
        },
      },
      orderBy: { updatedAt: "desc" },
    });
  }

  updateDailySourceThumbnail(
    workspaceId: string,
    postId: string,
    previousUrl: string | null,
    thumbnailUrl: string | null,
  ) {
    return this.prisma.datasetPost.updateMany({
      where: { id: postId, workspaceId, thumbnailUrl: previousUrl },
      data: { thumbnailUrl },
    });
  }

  queue(workspaceId: string, schedulerId: string) {
    return this.prisma.schedulerQueue.findMany({
      where: { workspaceId, schedulerId },
      orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
      take: 100,
    });
  }

  async metrics(workspaceId: string, schedulerId: string) {
    const [queued, running, completed, failed, executions] = await this.prisma.$transaction([
      this.prisma.schedulerQueue.count({
        where: { workspaceId, schedulerId, status: JobStatus.QUEUED },
      }),
      this.prisma.schedulerExecution.count({
        where: { workspaceId, schedulerId, status: JobStatus.RUNNING },
      }),
      this.prisma.schedulerExecution.count({
        where: { workspaceId, schedulerId, status: JobStatus.COMPLETED },
      }),
      this.prisma.schedulerExecution.count({
        where: { workspaceId, schedulerId, status: JobStatus.FAILED },
      }),
      this.prisma.schedulerExecution.findMany({
        where: { workspaceId, schedulerId, durationMs: { not: null } },
        select: { durationMs: true, attempt: true },
      }),
    ]);
    const averageDuration =
      executions.length > 0
        ? executions.reduce((sum, item) => sum + (item.durationMs ?? 0), 0) / executions.length
        : 0;
    return {
      queued,
      running,
      completed,
      failed,
      averageDuration,
      retryCount: executions.reduce((sum, item) => sum + Math.max(0, item.attempt - 1), 0),
      successRate: completed + failed > 0 ? completed / (completed + failed) : 0,
    };
  }
}
