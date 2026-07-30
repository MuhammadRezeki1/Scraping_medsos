import { Injectable, Logger } from "@nestjs/common";
import { JobStatus, SchedulerStatus } from "@prisma/client";
import type { SourcePlatform } from "@sios/engine-contracts";
import { engineResultRecords, normalizeEngineResult } from "../engine/engine-result-normalizer";
import { EngineService } from "../engine/engine.service";
import type { ScrapingJobReferenceDto } from "../report/dto/report.dto";
import { ReportService } from "../report/report.service";
import { SchedulerRepository } from "./scheduler.repository";

interface SchedulerManagedJob {
  jobId: string;
  registryJobId: string;
  platform: string;
  actor: string;
  query: string;
  status: string;
  records: number;
  errorMessage?: string | null;
}

interface ExistingEngineJob {
  externalJobId: string | null;
  status: JobStatus;
  input: unknown;
  output: unknown;
  errorMessage: string | null;
  engine: { platform: string };
}

interface SchedulerExecutionOutcome {
  jobs: SchedulerManagedJob[];
  commentReferences: ScrapingJobReferenceDto[];
}

export interface SchedulerQueueMessage {
  schedulerId: string;
  schedulerName?: string;
  workspaceId: string;
  investigationId: string;
  userId: string;
  executionId: string;
  queueId: string;
  recurring: boolean;
  maxRetries: number;
  retryDelaySeconds: number;
  configuration: {
    type: "engine_actor" | "engine_actor_group";
    platform?: SourcePlatform;
    actor?: string;
    mode?: "sync" | "async";
    params?: Record<string, unknown>;
    priority?: number;
    searchType?: "keyword" | "hashtag";
    relevanceMode?: "strict" | "broad";
    query?: string;
    queries?: string[];
    context?: string;
    includeTopComments?: boolean;
    commentLimits?: Partial<Record<"instagram" | "tiktok" | "twitter", number>>;
    tasks?: {
      type: "engine_actor";
      platform: SourcePlatform;
      actor: string;
      mode: "sync" | "async";
      params: Record<string, unknown>;
      priority?: number;
    }[];
  };
  queuedAt: string;
}

@Injectable()
export class SchedulerJobProcessor {
  private readonly logger = new Logger(SchedulerJobProcessor.name);

  constructor(
    private readonly repository: SchedulerRepository,
    private readonly engines: EngineService,
    private readonly reports: ReportService,
  ) {}

  async process(message: SchedulerQueueMessage): Promise<void> {
    const execution = await this.repository.findExecution(message.workspaceId, message.executionId);
    if (
      !execution ||
      (execution.status !== JobStatus.QUEUED && execution.status !== JobStatus.RUNNING)
    ) {
      return;
    }

    const startedAt = execution.startedAt ?? new Date();
    if (execution.status === JobStatus.QUEUED) {
      await this.repository.markRunning(
        message.workspaceId,
        message.schedulerId,
        message.executionId,
        message.queueId,
      );
    }

    try {
      const outcome = await this.executeEngineJobs(message, execution.engineJobs);
      const jobs = outcome.jobs;
      const latestExecution = await this.repository.findExecution(
        message.workspaceId,
        message.executionId,
      );
      if (!latestExecution || latestExecution.status === JobStatus.CANCELLED) {
        return;
      }
      const failed = jobs.filter((job) => job.status !== "completed");
      const completed = jobs.filter((job) => job.status === "completed");
      if (completed.length === 0) {
        throw new Error(
          failed
            .map((job) => `${job.platform}:${job.status} ${job.errorMessage ?? "without result"}`)
            .join("; "),
        );
      }
      await this.createDailyAnalysisReport(message, jobs, outcome.commentReferences);
      if (await this.isExecutionCancelled(message)) return;
      await this.repository.markCompleted(
        message.workspaceId,
        message.schedulerId,
        message.executionId,
        message.queueId,
        Date.now() - startedAt.getTime(),
        message.recurring ? SchedulerStatus.SCHEDULED : SchedulerStatus.COMPLETED,
        [
          `Engine jobs, comment enrichment, and analysis completed: ${completed
            .map((job) => `${job.platform}:${job.records}`)
            .join(", ")}`,
          ...(failed.length > 0
            ? [
                `failed: ${failed
                  .map((job) => `${job.platform}:${job.errorMessage ?? job.status}`)
                  .join(", ")}`,
              ]
            : []),
        ].join("; "),
      );
    } catch (error) {
      const latestExecution = await this.repository.findExecution(
        message.workspaceId,
        message.executionId,
      );
      if (!latestExecution || latestExecution.status === JobStatus.CANCELLED) {
        return;
      }
      await this.repository.markExecutionFailed(
        message.workspaceId,
        message.schedulerId,
        message.executionId,
        message.queueId,
        error instanceof Error ? error.message : "Scheduled engine dispatch failed",
        Date.now() - startedAt.getTime(),
        message.recurring,
      );
    }
  }

  private async executeEngineJobs(
    message: SchedulerQueueMessage,
    existingJobs: ExistingEngineJob[],
  ): Promise<SchedulerExecutionOutcome> {
    const configuredTasks =
      message.configuration.type === "engine_actor_group"
        ? (message.configuration.tasks ?? [])
        : [
            {
              type: "engine_actor" as const,
              platform: message.configuration.platform as SourcePlatform,
              actor: message.configuration.actor as string,
              mode: message.configuration.mode ?? "async",
              params: message.configuration.params ?? {},
              ...(message.configuration.priority !== undefined
                ? { priority: message.configuration.priority }
                : {}),
            },
          ];

    const tasks = this.withNewsCoverage(message, configuredTasks);

    if (tasks.length === 0) {
      throw new Error("Scheduler group does not contain any actor tasks");
    }

    const jobs: SchedulerManagedJob[] = [];
    const commentReferences: ScrapingJobReferenceDto[] = [];
    const platformOrder = [...new Set(tasks.map((task) => task.platform))];
    for (const platform of platformOrder) {
      const platformJobs: SchedulerManagedJob[] = [];
      for (const task of tasks.filter((candidate) => candidate.platform === platform)) {
        if (await this.isExecutionCancelled(message)) {
          return { jobs, commentReferences };
        }
        const job = await this.executeTask(message, task, existingJobs);
        jobs.push(job);
        platformJobs.push(job);
      }

      const searchReferences = platformJobs
        .filter(
          (job) =>
            job.status === "completed" && job.records > 0 && this.isReportPlatform(job.platform),
        )
        .map((job) => ({
          platform: job.platform as "instagram" | "tiktok" | "twitter" | "news",
          registryJobId: job.registryJobId,
          query: job.query,
          kind: "search" as const,
        }));
      if (searchReferences.length > 0) {
        commentReferences.push(...(await this.enrichScheduledComments(message, searchReferences)));
      }
    }

    return { jobs, commentReferences };
  }

  private withNewsCoverage(
    message: SchedulerQueueMessage,
    tasks: Array<{
      type: "engine_actor";
      platform: SourcePlatform;
      actor: string;
      mode: "sync" | "async";
      params: Record<string, unknown>;
      priority?: number;
    }>,
  ) {
    if (
      message.configuration.type !== "engine_actor_group" ||
      tasks.some((task) => task.platform === "news")
    ) {
      return tasks;
    }

    const queries = (message.configuration.queries ?? [message.configuration.query])
      .filter((query): query is string => typeof query === "string" && query.trim().length > 0)
      .map((query) => query.trim().replace(/^#+/, ""));
    if (queries.length === 0) return tasks;

    const sampleParams = tasks[0]?.params ?? {};
    const maxArticles = Number(sampleParams.max_posts ?? sampleParams.limit ?? 20);
    const dateParams = Object.fromEntries(
      ["date_from", "date_to", "lookback_days"].flatMap((key) =>
        sampleParams[key] === undefined ? [] : [[key, sampleParams[key]]],
      ),
    );
    return [
      ...tasks,
      ...queries.map((keyword) => ({
        type: "engine_actor" as const,
        platform: "news" as const,
        actor: "keyword_search",
        mode: "async" as const,
        params: {
          keyword,
          max_articles: Number.isFinite(maxArticles)
            ? Math.min(Math.max(Math.trunc(maxArticles), 5), 40)
            : 20,
          ...dateParams,
        },
        priority: 3,
      })),
    ];
  }

  private async executeTask(
    message: SchedulerQueueMessage,
    task: {
      platform: SourcePlatform;
      actor: string;
      mode: "sync" | "async";
      params: Record<string, unknown>;
      priority?: number;
    },
    existingJobs: ExistingEngineJob[],
  ): Promise<SchedulerManagedJob> {
    const matchingJobs = existingJobs.filter((job) => this.matchesTask(job, task));
    let latest =
      matchingJobs.length > 0
        ? await this.resumeExistingJob(message, task.platform, matchingJobs.at(-1)!)
        : null;
    const maxRetries = Number.isInteger(message.maxRetries) ? Math.max(0, message.maxRetries) : 3;
    const retryDelaySeconds = Number.isFinite(message.retryDelaySeconds)
      ? Math.max(1, message.retryDelaySeconds)
      : 30;
    if (latest?.status === "completed" && latest.records > 0) return latest;
    if (latest?.status === "completed") {
      return {
        ...latest,
        status: "failed",
        errorMessage: "Engine search completed without result records",
      };
    }
    if (latest && !this.isRetryable(latest.errorMessage)) return latest;

    for (let attempt = matchingJobs.length; attempt <= maxRetries; attempt += 1) {
      if (attempt > 0) {
        await this.delay(retryDelaySeconds * 1000);
      }
      const job = await this.engines.crawl(
        message.workspaceId,
        message.userId,
        task.platform,
        {
          investigationId: message.investigationId,
          actor: task.actor,
          mode: task.mode,
          params: task.params,
          ...(task.priority ? { priority: task.priority } : {}),
        },
        { schedulerExecutionId: message.executionId },
      );
      latest = await this.waitForTerminal(
        message.workspaceId,
        message.userId,
        task.platform,
        job.jobId,
      );
      latest = {
        ...latest,
        actor: task.actor,
        query: this.queryFromParams(task.params),
      };
      latest = this.capManagedJobRecords(latest, task.params);
      if (latest.status === "completed" && latest.records > 0) return latest;
      if (latest.status === "completed") {
        return {
          ...latest,
          status: "failed",
          errorMessage: "Engine search completed without result records",
        };
      }
      if (!this.isRetryable(latest.errorMessage) || attempt === maxRetries) {
        return latest;
      }
    }
    if (!latest) throw new Error(`${task.platform}:${task.actor} did not start`);
    return latest;
  }

  private async resumeExistingJob(
    message: SchedulerQueueMessage,
    platform: SourcePlatform,
    job: ExistingEngineJob,
  ): Promise<SchedulerManagedJob> {
    const jobId = job.externalJobId;
    if (jobId && (job.status === JobStatus.QUEUED || job.status === JobStatus.RUNNING)) {
      const latest = await this.waitForTerminal(
        message.workspaceId,
        message.userId,
        platform,
        jobId,
      );
      return {
        ...latest,
        actor: this.inputActor(job.input),
        query: this.queryFromInput(job.input),
      };
    }
    return {
      jobId: jobId ?? "unknown",
      registryJobId: jobId ?? "unknown",
      platform,
      actor: this.inputActor(job.input),
      query: this.queryFromInput(job.input),
      status: job.status.toLowerCase(),
      records: engineResultRecords(normalizeEngineResult(job.output, job.input)),
      errorMessage: job.errorMessage,
    };
  }

  private capManagedJobRecords(
    job: SchedulerManagedJob,
    params: Record<string, unknown>,
  ): SchedulerManagedJob {
    const limit = this.requestedResultLimit(params);
    if (limit === null || job.records <= limit) return job;
    return { ...job, records: limit };
  }

  private requestedResultLimit(params: Record<string, unknown>): number | null {
    for (const key of ["max_posts", "max_articles", "limit", "max_results", "count"]) {
      const value = Number(params[key]);
      if (Number.isInteger(value) && value > 0) return value;
    }
    return null;
  }

  private matchesTask(
    job: ExistingEngineJob,
    task: {
      platform: SourcePlatform;
      actor: string;
      params: Record<string, unknown>;
    },
  ): boolean {
    const input =
      typeof job.input === "object" && job.input !== null && !Array.isArray(job.input)
        ? (job.input as Record<string, unknown>)
        : null;
    return (
      job.engine.platform === task.platform &&
      input?.actor === task.actor &&
      this.stableJson(input.params) === this.stableJson(task.params)
    );
  }

  private stableJson(value: unknown): string {
    if (Array.isArray(value)) {
      return `[${value.map((item) => this.stableJson(item)).join(",")}]`;
    }
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      return `{${Object.keys(record)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${this.stableJson(record[key])}`)
        .join(",")}}`;
    }
    return JSON.stringify(value) ?? "undefined";
  }

  private async waitForTerminal(
    workspaceId: string,
    userId: string,
    platform: SourcePlatform,
    registryJobId: string,
  ): Promise<SchedulerManagedJob> {
    const warningIntervalMs = Math.max(
      60_000,
      Number(process.env.SCHEDULER_ENGINE_TIMEOUT_MS ?? 1_800_000),
    );
    let nextWarningAt = Date.now() + warningIntervalMs;
    let state = await this.engines.status(workspaceId, platform, registryJobId);
    while (
      state.status !== "completed" &&
      state.status !== "failed" &&
      state.status !== "cancelled"
    ) {
      if (Date.now() >= nextWarningAt) {
        this.logger.warn(
          `${platform} job ${registryJobId} belum terminal setelah ${warningIntervalMs}ms; scheduler tetap menunggu agar urutan platform tidak dilanggar`,
        );
        nextWarningAt = Date.now() + warningIntervalMs;
      }
      await this.delay(2_000);
      state = await this.engines.status(workspaceId, platform, registryJobId);
    }
    return {
      ...state,
      registryJobId: state.registryJobId ?? registryJobId,
      actor: state.actor ?? "unknown",
      query: this.queryFromParams({ target: state.target }),
    };
  }

  private async createDailyAnalysisReport(
    message: SchedulerQueueMessage,
    jobs: SchedulerManagedJob[],
    commentReferences: ScrapingJobReferenceDto[],
  ): Promise<void> {
    if (await this.isExecutionCancelled(message)) return;
    const completedJobs = jobs.filter(
      (job) => job.status === "completed" && job.records > 0 && this.isReportPlatform(job.platform),
    );
    if (completedJobs.length === 0) return;

    const searchReferences: ScrapingJobReferenceDto[] = jobs
      .filter((job) => this.isReportPlatform(job.platform))
      .map((job) => ({
        platform: job.platform as "instagram" | "tiktok" | "twitter" | "news",
        registryJobId: job.registryJobId,
        query: job.query,
        kind: "search" as const,
      }));
    const searchType = this.searchType(message);
    const queries = this.queries(message, completedJobs);
    const context =
      typeof message.configuration.context === "string" && message.configuration.context.trim()
        ? message.configuration.context.trim()
        : `Analisa harian dari scheduler laporan harian untuk ${queries.join(", ")}.`;

    if (await this.isExecutionCancelled(message)) return;
    const references = [...searchReferences, ...commentReferences];
    const batch = await this.reports.scrapingResults(message.workspaceId, {
      jobs: references,
    });
    const analysis = await this.reports.summarizeScraping(message.workspaceId, message.userId, {
      context,
      jobs: references,
    });
    const intelligence = await this.reports.generateIntelligence(
      message.workspaceId,
      message.userId,
      {
        context,
        jobs: references,
      },
    );

    const title = `Laporan Harian - ${message.schedulerName ?? "Scheduler"} - ${new Intl.DateTimeFormat(
      "id-ID",
      {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Jakarta",
      },
    ).format(new Date())}`;

    await this.reports.create(message.workspaceId, message.userId, {
      investigationId: message.investigationId,
      title,
      content: {
        summary: analysis.summary,
        scraping: {
          source: "scheduler",
          schedulerId: message.schedulerId,
          schedulerExecutionId: message.executionId,
          mode: searchType,
          queries,
          context,
          jobs: references,
          generatedBy: "scheduler",
        },
        aiAnalysis: analysis,
        intelligenceAnalysis: intelligence,
        sources: this.extractSources(batch.items),
      },
    });
  }

  private async enrichScheduledComments(
    message: SchedulerQueueMessage,
    searchReferences: ScrapingJobReferenceDto[],
  ): Promise<ScrapingJobReferenceDto[]> {
    if (await this.isExecutionCancelled(message)) return [];
    if (
      message.configuration.type !== "engine_actor_group" ||
      message.configuration.includeTopComments !== true
    ) {
      return [];
    }
    const commentLimits = this.scheduledCommentLimits(message);
    const enrichment = await this.reports.enrichComments(
      message.workspaceId,
      message.userId,
      {
        investigationId: message.investigationId,
        jobs: searchReferences,
        commentLimits,
      },
      { schedulerExecutionId: message.executionId },
    );
    const requestedPosts = Number(enrichment.requestedPosts ?? enrichment.jobs.length);
    const queuedJobs = Number(enrichment.queuedJobs ?? enrichment.jobs.length);
    const queueErrors = Array.isArray(enrichment.errors) ? enrichment.errors : [];
    const expectedSocialCoverage = searchReferences.some(
      (reference) =>
        reference.platform === "instagram" ||
        reference.platform === "tiktok" ||
        reference.platform === "twitter",
    );
    if (expectedSocialCoverage && requestedPosts === 0) {
      throw new Error(
        `Tidak ada URL posting valid untuk enrichment komentar ${searchReferences
          .map((reference) => reference.platform)
          .join(", ")}`,
      );
    }
    if (queueErrors.length > 0 || queuedJobs < requestedPosts) {
      const details = queueErrors
        .map((error) => {
          const record = this.jsonRecord(error);
          return String(record?.message ?? "comment actor gagal dibuat");
        })
        .join("; ");
      throw new Error(
        `Enrichment komentar tidak lengkap (${queuedJobs}/${requestedPosts} job dibuat)${
          details ? `: ${details}` : ""
        }`,
      );
    }
    const references: ScrapingJobReferenceDto[] = [];
    for (const job of enrichment.jobs) {
      const platform = job.platform;
      const registryJobId = job.registryJobId;
      const query = job.query;
      if (
        (platform !== "instagram" && platform !== "tiktok" && platform !== "twitter") ||
        typeof registryJobId !== "string" ||
        typeof query !== "string"
      ) {
        continue;
      }
      references.push({
        platform,
        registryJobId,
        query,
        kind: "comments",
        ...(typeof job.parentPostUrl === "string" ? { parentPostUrl: job.parentPostUrl } : {}),
      });
    }
    if (await this.isExecutionCancelled(message)) {
      await this.cancelCommentReferences(message, references);
      return [];
    }
    if (references.length === 0) return [];

    const timeoutMs = this.commentEnrichmentTimeout(references);
    let nextWarningAt = Date.now() + timeoutMs;
    let pendingReferences = references;
    for (;;) {
      if (await this.isExecutionCancelled(message)) {
        await this.cancelCommentReferences(message, references);
        return [];
      }
      const batch = await this.reports.scrapingResults(message.workspaceId, {
        jobs: references,
      });
      if (batch.pending === 0) {
        const failedComments = batch.items.filter((item) =>
          ["failed", "cancelled"].includes(String(item.status)),
        );
        if (failedComments.length > 0) {
          throw new Error(
            `Enrichment komentar gagal untuk ${failedComments
              .map(
                (item) => `${item.platform}:${String(item.parentPostUrl ?? item.query ?? "post")}`,
              )
              .join(", ")}`,
          );
        }
        return references;
      }
      pendingReferences = batch.items
        .filter((item) => !["completed", "failed", "cancelled"].includes(String(item.status)))
        .map((item) => ({
          platform: item.platform,
          registryJobId: item.registryJobId,
          query: item.query,
          kind: "comments" as const,
          ...(typeof item.parentPostUrl === "string" ? { parentPostUrl: item.parentPostUrl } : {}),
        }));
      if (Date.now() >= nextWarningAt) {
        this.logger.warn(
          `Masih menunggu ${pendingReferences.length} job komentar untuk execution ${message.executionId}; platform berikutnya belum akan dijalankan`,
        );
        nextWarningAt = Date.now() + timeoutMs;
      }
      await this.delay(2_000);
    }
  }

  private scheduledCommentLimits(
    message: SchedulerQueueMessage,
  ): Partial<Record<"instagram" | "tiktok" | "twitter", number>> {
    const configured = message.configuration.commentLimits ?? {};
    const enabledPlatforms = new Set<"instagram" | "tiktok" | "twitter">();
    for (const task of message.configuration.tasks ?? []) {
      if (
        task.platform !== "instagram" &&
        task.platform !== "tiktok" &&
        task.platform !== "twitter"
      ) {
        continue;
      }
      enabledPlatforms.add(task.platform);
    }

    // The scheduled pipeline has one stable contract per social platform:
    // rank all discovered posts first, keep the best ten, then collect the ten
    // most-liked comments for every selected post. Query count must never
    // multiply this limit because duplicate queries often discover the same post.
    return Object.fromEntries(
      (["instagram", "tiktok", "twitter"] as const).flatMap((platform) => {
        const configuredComments = Number(configured[platform] ?? 0);
        if (!enabledPlatforms.has(platform) && configuredComments < 10) return [];
        return [[platform, 100]];
      }),
    );
  }

  private commentEnrichmentTimeout(references: ScrapingJobReferenceDto[]): number {
    const configured = Number(process.env.SCHEDULER_COMMENT_ENRICHMENT_TIMEOUT_MS);
    if (Number.isFinite(configured) && configured > 0) {
      return Math.min(Math.max(configured, 30_000), 3_600_000);
    }
    const jobsByPlatform = new Map<string, number>();
    for (const reference of references) {
      jobsByPlatform.set(reference.platform, (jobsByPlatform.get(reference.platform) ?? 0) + 1);
    }
    const estimatedQueueTime = Math.max(
      0,
      ...[...jobsByPlatform.entries()].map(([platform, jobs]) => {
        const perJobMs =
          platform === "tiktok" ? 150_000 : platform === "instagram" ? 120_000 : 90_000;
        return jobs * perJobMs;
      }),
    );
    // Engine jobs are serialized per platform to protect scraper sessions. Add
    // a queue cushion for search jobs already ahead of comment enrichment.
    return Math.min(Math.max(900_000, estimatedQueueTime + 300_000), 3_600_000);
  }

  private async cancelCommentReferences(
    message: SchedulerQueueMessage,
    references: ScrapingJobReferenceDto[],
  ) {
    await Promise.allSettled(
      references.map((reference) =>
        this.engines.cancel(
          message.workspaceId,
          message.userId,
          reference.platform,
          reference.registryJobId,
          undefined,
          { force: true },
        ),
      ),
    );
    await this.repository.cancelExecutionEngineJobs(message.workspaceId, message.executionId);
  }

  private async isExecutionCancelled(message: SchedulerQueueMessage): Promise<boolean> {
    const execution = await this.repository.findExecution(message.workspaceId, message.executionId);
    return !execution || execution.status === JobStatus.CANCELLED;
  }

  private isReportPlatform(
    platform: string,
  ): platform is "instagram" | "tiktok" | "twitter" | "news" {
    return (
      platform === "instagram" ||
      platform === "tiktok" ||
      platform === "twitter" ||
      platform === "news"
    );
  }

  private searchType(message: SchedulerQueueMessage): "keyword" | "hashtag" {
    if (
      message.configuration.type === "engine_actor_group" &&
      (message.configuration.searchType === "keyword" ||
        message.configuration.searchType === "hashtag")
    ) {
      return message.configuration.searchType;
    }
    const actor =
      message.configuration.type === "engine_actor"
        ? message.configuration.actor
        : message.configuration.tasks?.[0]?.actor;
    return actor?.includes("hashtag") ? "hashtag" : "keyword";
  }

  private queries(message: SchedulerQueueMessage, jobs: SchedulerManagedJob[]): string[] {
    if (
      message.configuration.type === "engine_actor_group" &&
      Array.isArray(message.configuration.queries)
    ) {
      return message.configuration.queries
        .filter((query): query is string => typeof query === "string")
        .map((query) => query.trim().replace(/^#+/, ""))
        .filter(Boolean);
    }
    return [...new Set(jobs.map((job) => job.query.trim().replace(/^#+/, "")).filter(Boolean))];
  }

  private extractSources(items: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
    const commentSources = new Map<
      string,
      {
        platform: string;
        query: string;
        author: string;
        caption: string;
        url: string;
        imageUrl: string;
        likesCount: number;
        viewsCount: number;
        commentsCount: number;
        sharesCount: number;
        topComments: Array<Record<string, unknown>>;
      }
    >();
    for (const item of items) {
      if (item.kind !== "comments") continue;
      const result = this.jsonRecord(this.jsonRecord(item.result)?.result);
      const platform =
        typeof item.platform === "string" ? item.platform.toLocaleLowerCase() : "unknown";
      const parentPostUrl =
        typeof result?.parentPostUrl === "string"
          ? result.parentPostUrl
          : typeof item.parentPostUrl === "string"
            ? item.parentPostUrl
            : "";
      if (parentPostUrl && Array.isArray(result?.topComments)) {
        const key = `${platform}|${this.normalizedSourceUrl(parentPostUrl)}`;
        const current = commentSources.get(key);
        commentSources.set(key, {
          platform,
          query: typeof item.query === "string" ? item.query : (current?.query ?? ""),
          author:
            typeof result.parentPostAuthor === "string"
              ? result.parentPostAuthor
              : (current?.author ?? ""),
          caption:
            typeof result.parentPostCaption === "string"
              ? result.parentPostCaption
              : (current?.caption ?? ""),
          url: parentPostUrl,
          imageUrl:
            typeof result.parentPostImageUrl === "string"
              ? result.parentPostImageUrl
              : (current?.imageUrl ?? ""),
          likesCount: current?.likesCount ?? 0,
          viewsCount: current?.viewsCount ?? 0,
          commentsCount: current?.commentsCount ?? 0,
          sharesCount: current?.sharesCount ?? 0,
          topComments: [...(current?.topComments ?? []), ...result.topComments]
            .map((comment) => this.jsonRecord(comment))
            .filter((comment): comment is Record<string, unknown> => Boolean(comment))
            .sort(
              (left, right) =>
                Number(right.likes ?? right.likeCount ?? 0) -
                Number(left.likes ?? left.likeCount ?? 0),
            )
            .slice(0, 10),
        });
      }
    }

    const extractedSources = items.flatMap((item) => {
      if (item.kind === "comments") return [];
      const platform =
        typeof item.platform === "string" ? item.platform.toLocaleLowerCase() : "unknown";
      const query = typeof item.query === "string" ? item.query : "";
      const result = this.jsonRecord(this.jsonRecord(item.result)?.result);
      const records = this.flattenRecords(result ?? item.result);
      return records.slice(0, 80).flatMap((record) => {
        const url = this.stringField(record, [
          "url",
          "postUrl",
          "post_url",
          "video_url",
          "tweet_url",
          "permalink",
          "webVideoUrl",
          "source_url",
          "link",
        ]);
        if (!url) return [];
        return [
          {
            platform,
            query,
            author: this.stringField(record, [
              "author",
              "username",
              "user",
              "account",
              "name",
              "source",
            ]),
            caption: this.stringField(record, [
              "caption",
              "text",
              "content",
              "description",
              "title",
            ]),
            url,
            imageUrl: this.mediaImageField(record),
            likesCount: this.numberField(record, [
              "likes",
              "likeCount",
              "like_count",
              "likes_count",
              "favorite_count",
              "digg_count",
            ]),
            viewsCount: this.numberField(record, [
              "views",
              "viewCount",
              "view_count",
              "play_count",
              "playCount",
            ]),
            commentsCount: this.numberField(record, [
              "comments",
              "commentCount",
              "comment_count",
              "comments_count",
              "reply_count",
            ]),
            sharesCount: this.numberField(record, [
              "shares",
              "shareCount",
              "share_count",
              "retweet_count",
            ]),
            topComments:
              commentSources.get(`${platform}|${this.normalizedSourceUrl(url)}`)?.topComments ?? [],
          },
        ];
      });
    });
    const sources = new Map(
      extractedSources.map((source) => [
        `${source.platform}|${this.normalizedSourceUrl(String(source.url))}`,
        source,
      ]),
    );
    for (const [key, commentSource] of commentSources) {
      const existing = sources.get(key);
      if (existing) {
        sources.set(key, {
          ...existing,
          author: String(existing.author || commentSource.author),
          caption: String(existing.caption || commentSource.caption),
          imageUrl: String(existing.imageUrl || commentSource.imageUrl),
          topComments: commentSource.topComments,
        });
        continue;
      }
      sources.set(key, commentSource);
    }
    const grouped = new Map<string, Array<(typeof extractedSources)[number]>>();
    for (const source of sources.values()) {
      const platform = String(source.platform).toLocaleLowerCase();
      const values = grouped.get(platform) ?? [];
      values.push(source);
      grouped.set(platform, values);
    }
    return [...grouped.values()].flatMap((platformSources) =>
      platformSources
        .sort((left, right) => {
          const leftHasCommentJob = commentSources.has(
            `${left.platform}|${this.normalizedSourceUrl(String(left.url))}`,
          );
          const rightHasCommentJob = commentSources.has(
            `${right.platform}|${this.normalizedSourceUrl(String(right.url))}`,
          );
          if (leftHasCommentJob !== rightHasCommentJob) {
            return Number(rightHasCommentJob) - Number(leftHasCommentJob);
          }
          const leftEngagement =
            left.likesCount + left.viewsCount + left.commentsCount + left.sharesCount;
          const rightEngagement =
            right.likesCount + right.viewsCount + right.commentsCount + right.sharesCount;
          return rightEngagement - leftEngagement;
        })
        .slice(0, 10),
    );
  }

  private flattenRecords(value: unknown): Array<Record<string, unknown>> {
    if (Array.isArray(value)) {
      return value.flatMap((item) => this.flattenRecords(item));
    }
    const record = this.jsonRecord(value);
    if (!record) return [];
    for (const key of ["posts", "items", "results", "data", "videos", "tweets", "articles"]) {
      const candidate = record[key];
      if (Array.isArray(candidate)) return this.flattenRecords(candidate);
    }
    return [record];
  }

  private stringField(record: Record<string, unknown>, keys: string[]): string {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) return value.trim();
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const nested = value as Record<string, unknown>;
        for (const nestedKey of ["username", "name", "url"]) {
          const nestedValue = nested[nestedKey];
          if (typeof nestedValue === "string" && nestedValue.trim()) {
            return nestedValue.trim();
          }
        }
      }
    }
    return "";
  }

  private numberField(record: Record<string, unknown>, keys: string[]): number {
    const stats = this.jsonRecord(record.stats);
    for (const key of keys) {
      const numeric = Number(record[key] ?? stats?.[key]);
      if (Number.isFinite(numeric) && numeric >= 0) return numeric;
    }
    return 0;
  }

  private mediaImageField(record: Record<string, unknown>, depth = 0): string {
    if (depth > 5) return "";
    if (depth > 0) {
      for (const key of ["url", "src"]) {
        const value = record[key];
        if (
          typeof value === "string" &&
          (value.startsWith("http://") || value.startsWith("https://"))
        ) {
          return value;
        }
      }
    }
    for (const key of [
      "thumbnail_url",
      "thumbnailUrl",
      "thumbnail",
      "video_thumbnail",
      "displayImage",
      "display_url",
      "image_url",
      "imageUrl",
      "cover",
      "cover_url",
      "origin_cover",
      "dynamic_cover",
      "media_url",
      "media_url_https",
      "preview_image_url",
      "previewImageUrl",
      "photo_url",
      "fullUrl",
    ]) {
      const value = record[key];
      if (
        typeof value === "string" &&
        (value.startsWith("http://") || value.startsWith("https://"))
      ) {
        return value;
      }
    }
    for (const key of [
      "media",
      "mediaDetails",
      "extendedEntities",
      "entities",
      "image",
      "images",
      "photos",
      "video",
      "videos",
      "animated",
      "image_versions2",
      "candidates",
      "thumbnail",
      "cover",
    ]) {
      const value = record[key];
      if (Array.isArray(value)) {
        for (const item of value) {
          if (
            typeof item === "string" &&
            (item.startsWith("http://") || item.startsWith("https://"))
          ) {
            return item;
          }
          const nested = this.jsonRecord(item);
          if (nested) {
            const found = this.mediaImageField(nested, depth + 1);
            if (found) return found;
          }
        }
      } else {
        const nested = this.jsonRecord(value);
        if (nested) {
          const found = this.mediaImageField(nested, depth + 1);
          if (found) return found;
        }
      }
    }
    return "";
  }

  private normalizedSourceUrl(value: string): string {
    try {
      const url = new URL(value);
      url.hash = "";
      url.search = "";
      return url.toString().replace(/\/+$/, "").toLocaleLowerCase();
    } catch {
      return value
        .trim()
        .replace(/[?#].*$/, "")
        .replace(/\/+$/, "")
        .toLocaleLowerCase();
    }
  }

  private inputActor(input: unknown): string {
    const record = this.jsonRecord(input);
    return typeof record?.actor === "string" ? record.actor : "unknown";
  }

  private queryFromInput(input: unknown): string {
    return this.queryFromParams(this.jsonRecord(this.jsonRecord(input)?.params) ?? {});
  }

  private queryFromParams(params: Record<string, unknown>): string {
    for (const key of ["keyword", "hashtag", "target", "url", "username"]) {
      const value = params[key];
      if (typeof value === "string" && value.trim()) return value.trim().replace(/^#+/, "");
    }
    return "scheduled-query";
  }

  private jsonRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  private isRetryable(message?: string | null): boolean {
    if (!message) return false;
    return /concurrent|timeout|temporar|network|unavailable|rate.?limit|stalled/i.test(message);
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
}
