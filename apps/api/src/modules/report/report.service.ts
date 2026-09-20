import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { JobStatus, ReportExportFormat, ReportStatus, type Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import type { AuthenticatedUser } from "../../common/types/request-context";
import { AuditService } from "../audit/audit.service";
import { engineResultRecords, normalizeEngineResult } from "../engine/engine-result-normalizer";
import { classifyEngineFailure } from "../engine/engine-failure";
import {
  normalizePlatformSearchQuery,
  normalizeRelevanceMode,
} from "../engine/engine-search-query";
import { EngineService } from "../engine/engine.service";
import type {
  CreateReportDto,
  EnrichReportCommentsDto,
  ReportScrapingResultsDto,
  StartReportScrapingDto,
  SummarizeReportScrapingDto,
  UpdateReportDto,
} from "./dto/report.dto";
import {
  ReportAiService,
  type CommentStanceAnalysis,
  type ReportAiAnalysis,
  type ReportIntelligenceAnalysis,
  type WhatsappBrief,
} from "./report-ai.service";
import { ReportRepository } from "./report.repository";
import {
  COMMENT_CANDIDATE_LIMIT,
  FINAL_TOP_COMMENT_LIMIT,
  selectComments,
} from "./comment-selection";
import {
  ReportAnalysisPlannerService,
  type ReportAnalysisPlan,
} from "./report-analysis-planner.service";

type SocialCommentPlatform = "instagram" | "tiktok" | "twitter";
const MAX_COMMENT_POSTS_PER_PLATFORM = 200;

interface CommentEnrichmentContext {
  schedulerExecutionId?: string;
  priority?: number;
  maxRetries?: number;
  retryDelaySeconds?: number;
  retryCount?: number;
  finalRecovery?: boolean;
  maxPostsPerPlatform?: Partial<Record<SocialCommentPlatform, number>>;
  commentBudgetsPerPost?: Partial<Record<SocialCommentPlatform, number>>;
  commentSelectionStrategy?:
    "representative" | "top_engagement" | "latest_activity" | "deep_investigation";
}

interface ReportAnalysisProgress {
  stage: string;
  status: "running" | "retry" | "completed" | "degraded";
  platform?: string;
  batchId?: string;
  completed?: number;
  total?: number;
}

interface AnalyzeDatabaseOptions {
  requireLiveAi?: boolean;
  skipLiveAi?: boolean;
  analysisJobId?: string;
  signal?: AbortSignal;
  onProgress?: (progress: ReportAnalysisProgress) => void | Promise<void>;
}

@Injectable()
export class ReportService {
  private readonly logger = new Logger(ReportService.name);

  constructor(
    private readonly repository: ReportRepository,
    private readonly audit: AuditService,
    private readonly engines: EngineService,
    private readonly ai: ReportAiService,
    private readonly planner: ReportAnalysisPlannerService = new ReportAnalysisPlannerService(),
  ) {}

  async overview(workspaceId: string, user: AuthenticatedUser) {
    const approvedOnly =
      (user.permissions.includes("report.view.approved") ||
        user.permissions.includes("report.read.approved")) &&
      !user.permissions.includes("report.view") &&
      !user.permissions.includes("report.read");
    const data = await this.repository.overview(workspaceId, approvedOnly);
    return {
      total: data.total,
      drafts: data.drafts,
      approved: data.approved,
      reports: data.reports.map((report) => ({
        id: report.id,
        investigationId: report.investigationId,
        investigation: report.investigation?.title ?? null,
        title: report.title,
        status: report.status.toLowerCase(),
        author: report.author.name,
        version: report.currentVersion,
        updatedAt: report.updatedAt.toISOString(),
      })),
    };
  }

  async startScraping(workspaceId: string, userId: string, input: StartReportScrapingDto) {
    const queries = this.normalizedQueries(input.queries);
    const requiredTermGroups = this.normalizedRequiredTermGroups(input.requiredTermGroups);
    const excludedTerms = this.normalizedExcludedTerms(input.excludedTerms);
    const platformQueries = this.normalizedPlatformQueries(input.platformQueries);
    const lookbackDays = this.lookbackDays(input.lookbackDays);
    const dateWindow = this.resolveDateWindow(input.dateFrom, input.dateTo, lookbackDays);
    const relevanceMode = normalizeRelevanceMode(input.relevanceMode);
    if (input.mode === "hashtag" && input.platforms.includes("news")) {
      throw new BadRequestException("News Engine only supports keyword search");
    }
    const requests = input.platforms.flatMap((platform) => {
      const selectedQueries = platformQueries[platform] ?? queries;
      return selectedQueries.map((query) => {
        const limit = input.limits[platform];
        if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 5 || limit > 40) {
          throw new BadRequestException(`Post limit for ${platform} must be between 5 and 40`);
        }
        return {
          platform,
          query,
          request: {
            investigationId: input.investigationId,
            actor: this.scrapingActor(platform, input.mode),
            mode: "async" as const,
            params: this.scrapingParameters(
              platform,
              input.mode,
              query,
              limit,
              dateWindow,
              requiredTermGroups,
              excludedTerms,
              relevanceMode,
            ),
            priority: 3,
          },
        };
      });
    });

    const jobs: Array<Record<string, unknown>> = [];
    const errors: Array<{
      platform: StartReportScrapingDto["platforms"][number];
      query: string;
      message: string;
    }> = [];
    for (const item of requests) {
      try {
        const job = await this.engines.crawl(workspaceId, userId, item.platform, item.request);
        jobs.push({ ...job, platform: item.platform, query: item.query });
      } catch (error) {
        errors.push({
          platform: item.platform,
          query: item.query,
          message: error instanceof Error ? error.message : "Unable to queue scraping job",
        });
      }
    }

    return {
      investigationId: input.investigationId,
      mode: input.mode,
      relevanceMode,
      queries,
      context: input.context?.trim() ?? "",
      lookbackDays,
      dateFrom: dateWindow.from,
      dateTo: dateWindow.to,
      requiredTermGroups,
      excludedTerms,
      platformQueries,
      recommendationSourceUrl: input.recommendationSourceUrl?.trim() ?? null,
      includeTopComments: input.includeTopComments === true,
      commentLimits: input.commentLimits ?? {},
      requestedPlatforms: input.platforms.length,
      requestedJobs: requests.length,
      queuedJobs: jobs.length,
      jobs,
      errors,
      createdAt: new Date().toISOString(),
    };
  }

  async scrapingResults(workspaceId: string, input: ReportScrapingResultsDto) {
    const references = this.uniqueJobReferences(input.jobs);
    let jobs = await this.repository.findScrapingJobs(
      workspaceId,
      references.map((job) => job.registryJobId),
    );
    const persistedById = new Map(jobs.map((job) => [job.id, job]));
    const terminalStatuses = new Set<JobStatus>([
      JobStatus.COMPLETED,
      JobStatus.PARTIAL_SUCCESS,
      JobStatus.FAILED,
      JobStatus.CANCELLED,
    ]);
    // Polling a terminal job calls EngineService.status(), which performs the
    // idempotent Dataset Center ingestion fallback. Repeating that for every
    // completed comment job every two seconds re-ranked and upserted the same
    // large payload indefinitely. Read persisted terminal jobs directly and
    // only contact the engine for jobs that can still change state.
    const activeReferences = references.filter((reference) => {
      const persisted = persistedById.get(reference.registryJobId);
      return !persisted || !terminalStatuses.has(persisted.status);
    });
    const statusConcurrency = this.statusPollConcurrency();
    for (let index = 0; index < activeReferences.length; index += statusConcurrency) {
      await Promise.allSettled(
        activeReferences
          .slice(index, index + statusConcurrency)
          .map((job) => this.engines.status(workspaceId, job.platform, job.registryJobId)),
      );
    }
    if (activeReferences.length > 0) {
      jobs = await this.repository.findScrapingJobs(
        workspaceId,
        references.map((job) => job.registryJobId),
      );
    }
    const byId = new Map(jobs.map((job) => [job.id, job]));
    const items = references.map((reference) => {
      const job = byId.get(reference.registryJobId);
      if (!job) {
        return {
          ...reference,
          jobId: reference.registryJobId,
          status: "failed",
          startedAt: null,
          finishedAt: null,
          records: 0,
          errorMessage: "Scraping job tidak ditemukan",
          result: null,
        };
      }
      try {
        const normalizedOutput =
          reference.kind === "comments" ? job.output : normalizeEngineResult(job.output, job.input);
        const output = this.jsonRecord(normalizedOutput);
        const successfulTerminal =
          job.status === JobStatus.COMPLETED || job.status === JobStatus.PARTIAL_SUCCESS;
        const failure = classifyEngineFailure(job.errorMessage);
        const rawResult = output?.result ?? normalizedOutput;
        const topComments = reference.kind === "comments" ? this.topComments(rawResult) : [];
        const parentPost =
          reference.kind === "comments"
            ? this.commentPostMetadata(rawResult, reference.parentPostUrl)
            : null;
        const normalizedResult =
          reference.kind === "comments"
            ? {
                parentPostUrl: reference.parentPostUrl ?? null,
                parentPostAuthor: parentPost?.author ?? "",
                parentPostCaption: parentPost?.caption ?? "",
                parentPostImageUrl: parentPost?.imageUrl ?? "",
                topComments,
              }
            : rawResult;
        return {
          ...reference,
          jobId: job.externalJobId ?? job.id,
          actor: this.jobActor(job.input),
          status: job.status.toLowerCase(),
          startedAt: job.startedAt?.toISOString() ?? null,
          finishedAt: job.finishedAt?.toISOString() ?? null,
          records:
            reference.kind === "comments"
              ? successfulTerminal
                ? topComments.length
                : engineResultRecords(normalizedOutput)
              : engineResultRecords(normalizedOutput),
          errorMessage: job.errorMessage,
          failureCode: failure?.code ?? null,
          requiresSessionUpdate: failure?.requiresSessionUpdate ?? false,
          result:
            successfulTerminal && output
              ? {
                  platform: job.engine.platform,
                  jobId: job.externalJobId ?? job.id,
                  actor: this.jobActor(job.input),
                  status: "completed",
                  records:
                    reference.kind === "comments"
                      ? successfulTerminal
                        ? topComments.length
                        : engineResultRecords(normalizedOutput)
                      : engineResultRecords(normalizedOutput),
                  result: normalizedResult,
                  retrievedAt:
                    typeof output.retrievedAt === "string"
                      ? output.retrievedAt
                      : (job.finishedAt?.toISOString() ?? new Date().toISOString()),
                }
              : null,
        };
      } catch (error) {
        return {
          ...reference,
          jobId: job.externalJobId ?? job.id,
          actor: this.jobActor(job.input),
          status: "failed",
          startedAt: job.startedAt?.toISOString() ?? null,
          finishedAt: job.finishedAt?.toISOString() ?? null,
          records: 0,
          errorMessage: `Output job tidak dapat dinormalisasi: ${this.errorMessage(error)}`,
          failureCode: "engine_error",
          requiresSessionUpdate: false,
          result: null,
        };
      }
    });
    return {
      total: items.length,
      completed: items.filter((item) => ["completed", "partial_success"].includes(item.status))
        .length,
      failed: items.filter((item) => ["failed", "cancelled"].includes(item.status)).length,
      pending: items.filter(
        (item) => !["completed", "partial_success", "failed", "cancelled"].includes(item.status),
      ).length,
      items,
    };
  }

  async summarizeScraping(workspaceId: string, userId: string, input: SummarizeReportScrapingDto) {
    const batch = await this.scrapingResults(workspaceId, input);
    if (batch.pending > 0) {
      throw new ConflictException(
        `${batch.pending} job scraping masih berjalan. Summary AI hanya dibuat setelah semua job selesai.`,
      );
    }
    const completed = batch.items.filter((item) => item.status === "completed" && item.result);
    if (completed.length === 0) {
      throw new ConflictException("Tidak ada hasil scraping yang dapat dianalisis");
    }
    const posts = this.balancedAnalysisPosts(batch.items, input.context.trim());
    if (posts.length === 0) {
      throw new ConflictException("Hasil scraping tidak memiliki caption yang dapat dianalisis");
    }
    const sourceCount = this.analysisSourceCount(posts);
    const analysis = await this.ai.summarize({
      context: input.context.trim(),
      sourceCount,
      sourceText: posts.join("\n\n").slice(0, 90_000),
    });
    await this.record(
      workspaceId,
      userId,
      "report.ai.summarize",
      completed
        .map((item) => item.registryJobId)
        .join(",")
        .slice(0, 500),
    );
    return {
      ...analysis,
      sourceCount,
      completedJobs: completed.length,
      failedJobs: batch.failed,
      pendingJobs: batch.pending,
      partial: batch.failed > 0 || batch.pending > 0,
      warnings: [
        ...(batch.failed > 0
          ? [`${batch.failed} job gagal dan tidak disertakan dalam analisis`]
          : []),
        ...(batch.pending > 0
          ? [`${batch.pending} job masih diproses; analisis memakai hasil yang sudah tersedia`]
          : []),
      ],
    };
  }

  async enrichComments(
    workspaceId: string,
    userId: string,
    input: EnrichReportCommentsDto,
    context?: CommentEnrichmentContext,
  ) {
    const batch = await this.scrapingResults(workspaceId, input);
    const supported = new Set(["instagram", "tiktok", "twitter"]);
    const targets = batch.items
      .filter(
        (item) =>
          item.status === "completed" &&
          item.result &&
          item.kind !== "comments" &&
          supported.has(item.platform),
      )
      .flatMap((item) =>
        this.postTargets(item.result?.result)
          .filter((target) => this.isSocialPostUrl(item.platform, target.url))
          .map((target) => ({
            ...target,
            platform: item.platform as "instagram" | "tiktok" | "twitter",
            query: item.query,
          })),
      );

    const selectedByPlatform = [...new Set(targets.map((target) => target.platform))].map(
      (platform) => {
        const requestedComments = input.commentLimits[platform] ?? 0;
        if (
          !Number.isInteger(requestedComments) ||
          requestedComments < 1 ||
          requestedComments > COMMENT_CANDIDATE_LIMIT
        ) {
          return [];
        }

        // Search jobs enforce their own post limit. commentLimits controls the
        // exact per-post acquisition and retention ceiling for this platform.
        const scheduledPostLimit = Number(context?.maxPostsPerPlatform?.[platform]);
        const maxPosts =
          Number.isInteger(scheduledPostLimit) && scheduledPostLimit > 0
            ? Math.min(MAX_COMMENT_POSTS_PER_PLATFORM, scheduledPostLimit)
            : MAX_COMMENT_POSTS_PER_PLATFORM;
        const commentBudget = requestedComments;
        return targets
          .filter((target) => target.platform === platform)
          .sort(
            (left, right) =>
              right.commentCount - left.commentCount || right.engagement - left.engagement,
          )
          .filter(
            (target, index, values) =>
              values.findIndex((candidate) => candidate.url === target.url) === index,
          )
          .slice(0, maxPosts)
          .map((target) => ({
            ...target,
            maxComments: commentBudget,
            expectedComments: Math.max(0, Math.trunc(target.commentCount)),
          }));
      },
    );
    // Keep comment jobs grouped by platform. Interleaving TikTok, X, and
    // Instagram caused the runtime controller to cold-start a different
    // browser engine for nearly every post. Grouping preserves the same
    // selected posts and endpoints while avoiding unnecessary engine churn.
    const selected = selectedByPlatform.flat();

    return this.queueCommentTargets(workspaceId, userId, input.investigationId, selected, context);
  }

  async enrichDatasetComments(
    workspaceId: string,
    userId: string,
    input: {
      investigationId: string;
      sources: Array<Record<string, unknown>>;
      maxPostsPerPlatform?: number;
      commentBudgetsPerPost?: Partial<Record<SocialCommentPlatform, number>>;
    },
    context?: CommentEnrichmentContext,
  ) {
    // Keep one bounded job per stored social post. The previous cap of 40 was
    // lower than valid schedule datasets and silently skipped comment coverage.
    const maximum = Math.min(
      MAX_COMMENT_POSTS_PER_PLATFORM,
      Math.max(1, Math.trunc(input.maxPostsPerPlatform ?? MAX_COMMENT_POSTS_PER_PLATFORM)),
    );
    const seen = new Set<string>();
    const targets = input.sources
      .flatMap((source) => {
        const platform = String(source.platform ?? "").toLocaleLowerCase();
        const url = String(
          source.url ??
            source.sourceUrl ??
            source.source_url ??
            source.postUrl ??
            source.post_url ??
            source.video_url ??
            source.permalink ??
            source.link ??
            "",
        ).trim();
        if (
          (platform !== "instagram" && platform !== "tiktok" && platform !== "twitter") ||
          !this.isSocialPostUrl(platform, url)
        ) {
          return [];
        }
        const socialPlatform = platform as "instagram" | "tiktok" | "twitter";
        const key = `${platform}|${url}`;
        if (seen.has(key)) return [];
        seen.add(key);
        const datasetPostId = String(source.datasetPostId ?? source.id ?? "").trim();
        const expectedComments = this.datasetSourceCommentCount(source);
        return [
          {
            platform: socialPlatform,
            url,
            query: String(source.query ?? "scheduled dataset"),
            ...(datasetPostId ? { datasetPostId } : {}),
            engagement:
              Number(source.likesCount ?? 0) +
              expectedComments +
              Number(source.viewsCount ?? 0) +
              Number(source.sharesCount ?? 0),
            maxComments: Math.min(
              COMMENT_CANDIDATE_LIMIT,
              Math.max(
                1,
                Math.trunc(
                  Number(
                    input.commentBudgetsPerPost?.[socialPlatform] ??
                      context?.commentBudgetsPerPost?.[socialPlatform] ??
                      FINAL_TOP_COMMENT_LIMIT,
                  ),
                ),
              ),
            ),
            expectedComments,
          },
        ];
      })
      .sort(
        (left, right) =>
          right.expectedComments - left.expectedComments || right.engagement - left.engagement,
      )
      .filter(
        (target, index, values) =>
          values.filter((candidate) => candidate.platform === target.platform).indexOf(target) <
          maximum,
      );

    return this.queueCommentTargets(workspaceId, userId, input.investigationId, targets, context);
  }

  private datasetSourceCommentCount(source: Record<string, unknown>): number {
    const aliases = [
      "commentsCount",
      "commentCount",
      "comments_count",
      "comment_count",
      "replyCount",
      "reply_count",
      "repliesCount",
      "replies_count",
      "comments",
    ];
    const containers = [source, this.jsonRecord(source.stats), this.jsonRecord(source.metadata)];
    for (const container of containers) {
      if (!container) continue;
      for (const key of aliases) {
        const value = container[key];
        if (typeof value !== "number" && typeof value !== "string") continue;
        const numeric = Number(value);
        if (Number.isFinite(numeric) && numeric >= 0) return Math.trunc(numeric);
      }
    }
    return 0;
  }

  private async queueCommentTargets(
    workspaceId: string,
    userId: string,
    investigationId: string,
    selected: Array<{
      platform: "instagram" | "tiktok" | "twitter";
      url: string;
      query: string;
      maxComments: number;
      expectedComments?: number;
      datasetPostId?: string;
    }>,
    context?: CommentEnrichmentContext,
  ) {
    const jobs: Array<Record<string, unknown>> = [];
    const errors: Array<Record<string, unknown>> = [];
    const queuedByPlatform = new Map<string, number>();
    for (const [targetIndex, target] of selected.entries()) {
      const maxRetries = Math.max(0, Math.trunc(Number(context?.maxRetries ?? 0)));
      const initialRetryCount = Math.max(0, Math.trunc(Number(context?.retryCount ?? 0)));
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        try {
          const actor = this.commentActor(target.platform, target.url);
          const job = await this.engines.crawl(
            workspaceId,
            userId,
            target.platform,
            {
              investigationId,
              actor,
              mode: "async",
              params: {
                ...this.commentParameters(
                  target.platform,
                  target.url,
                  target.maxComments,
                  target.expectedComments,
                  context?.finalRecovery === true,
                ),
                ...(target.datasetPostId ? { dataset_post_id: target.datasetPostId } : {}),
              },
              priority: context?.priority ?? 5,
            },
            {
              ...context,
              ...(context?.retryCount !== undefined || maxRetries > 0
                ? { retryCount: initialRetryCount + attempt }
                : {}),
              commentSelection: {
                strategy: context?.commentSelectionStrategy ?? "representative",
                keyword: target.query,
                maxCandidates: Math.min(
                  COMMENT_CANDIDATE_LIMIT,
                  Math.max(1, Math.trunc(target.maxComments)),
                ),
              },
              ...(context?.schedulerExecutionId
                ? {
                    schedulerTaskKey: [
                      "scheduler-comment",
                      context.schedulerExecutionId,
                      target.platform,
                      target.url,
                    ].join(":"),
                  }
                : {}),
            },
          );
          jobs.push({
            ...job,
            platform: target.platform,
            query: target.query,
            kind: "comments",
            parentPostUrl: target.url,
          });
          const queuedCount = (queuedByPlatform.get(target.platform) ?? 0) + 1;
          queuedByPlatform.set(target.platform, queuedCount);
          if (targetIndex < selected.length - 1) {
            await this.commentQueueDelay(target.platform, queuedCount);
          }
          break;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const failure = classifyEngineFailure(message);
          if (attempt < maxRetries && failure?.retryable !== false) {
            const retryDelayMs = Math.max(
              250,
              Math.trunc(Number(context?.retryDelaySeconds ?? 1) * 1_000 * (attempt + 1)),
            );
            await this.delay(retryDelayMs);
            continue;
          }
          errors.push({
            platform: target.platform,
            query: target.query,
            parentPostUrl: target.url,
            message: message || "Unable to queue comment actor",
          });
        }
      }
    }

    await this.record(
      workspaceId,
      userId,
      "report.comments.enrich",
      jobs
        .map((job) => String(job.registryJobId ?? ""))
        .join(",")
        .slice(0, 500),
    );
    return {
      requestedPosts: selected.length,
      queuedJobs: jobs.length,
      requestedByPlatform: Object.fromEntries(
        (["instagram", "tiktok", "twitter"] as const).map((platform) => [
          platform,
          selected.filter((target) => target.platform === platform).length,
        ]),
      ),
      queuedByPlatform: Object.fromEntries(queuedByPlatform),
      jobs,
      errors,
      createdAt: new Date().toISOString(),
    };
  }

  async generateIntelligence(
    workspaceId: string,
    userId: string,
    input: SummarizeReportScrapingDto,
  ) {
    const batch = await this.scrapingResults(workspaceId, input);
    if (batch.pending > 0) {
      throw new ConflictException(
        `${batch.pending} job scraping masih berjalan. Laporan eksekutif hanya dibuat setelah semua job selesai.`,
      );
    }
    const completed = batch.items.filter((item) => item.status === "completed" && item.result);
    if (completed.length === 0) {
      throw new ConflictException("Tidak ada hasil scraping yang dapat menjadi sumber intelijen");
    }
    const posts = this.balancedAnalysisPosts(batch.items, input.context.trim());
    if (posts.length === 0) {
      throw new ConflictException("Hasil scraping tidak memiliki konten yang dapat dianalisis");
    }
    const sourceCount = this.analysisSourceCount(posts);
    const intelligence = await this.ai.generateIntelligence({
      context: input.context.trim(),
      sourceCount,
      sourceText: posts.join("\n\n").slice(0, 100_000),
    });
    await this.record(
      workspaceId,
      userId,
      "report.ai.intelligence",
      completed
        .map((item) => item.registryJobId)
        .join(",")
        .slice(0, 500),
    );
    return {
      ...intelligence,
      sourceCount,
      completedJobs: completed.length,
      failedJobs: batch.failed,
      pendingJobs: batch.pending,
      partial: batch.failed > 0 || batch.pending > 0,
    };
  }

  async analyzeDatabaseSources(
    context: string,
    title: string,
    sources: Array<Record<string, unknown>>,
    options: AnalyzeDatabaseOptions = {},
  ) {
    const boundedSources = this.analysisSourcesWithinCommentBudget(sources);
    const timeoutMs = this.analysisTimeoutMs(boundedSources);
    const deadlineController = new AbortController();
    const signal = options.signal
      ? AbortSignal.any([options.signal, deadlineController.signal])
      : deadlineController.signal;
    const timer = setTimeout(() => deadlineController.abort(), timeoutMs);
    try {
      return await this.runDatabaseSourceAnalysis(context, title, boundedSources, {
        ...options,
        signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  analysisTimeoutMs(sources: Array<Record<string, unknown>>): number {
    const countsByPlatform = sources.reduce<Record<string, number>>((counts, source) => {
      const platform = String(source.platform ?? "unknown")
        .trim()
        .toLowerCase();
      counts[platform] = (counts[platform] ?? 0) + 1;
      return counts;
    }, {});
    const postsPerPlatform = Math.max(0, ...Object.values(countsByPlatform));
    const baseTimeout = this.integerEnvironment(
      "SCHEDULER_AI_ANALYSIS_TIMEOUT_MS",
      1_020_000,
      1_020_000,
      3_600_000,
    );
    const stepTimeout = this.integerEnvironment(
      "AI_ANALYSIS_TIMEOUT_STEP_MS",
      120_000,
      30_000,
      600_000,
    );
    const maximumTimeout = this.integerEnvironment(
      "AI_ANALYSIS_MAX_TIMEOUT_MS",
      2_100_000,
      baseTimeout,
      3_600_000,
    );
    const additionalSteps = Math.ceil(Math.max(0, postsPerPlatform - 20) / 10);
    const commentCount = sources.reduce(
      (total, source) =>
        total +
        (Array.isArray(source.analysisComments)
          ? source.analysisComments.length
          : Array.isArray(source.topComments)
            ? source.topComments.length
            : 0),
      0,
    );
    const stanceBatches = Math.ceil(commentCount / this.commentStanceBatchSize());
    const commentStepTimeout = this.integerEnvironment(
      "AI_COMMENT_STANCE_TIMEOUT_STEP_MS",
      30_000,
      5_000,
      120_000,
    );
    return Math.min(
      maximumTimeout,
      baseTimeout + additionalSteps * stepTimeout + stanceBatches * commentStepTimeout,
    );
  }

  private async runDatabaseSourceAnalysis(
    context: string,
    title: string,
    sources: Array<Record<string, unknown>>,
    options: AnalyzeDatabaseOptions,
  ) {
    if (sources.length === 0) {
      throw new ConflictException("Database belum memiliki sumber untuk dianalisis");
    }
    const pipelineStartedAt = Date.now();
    const analysisJobId = options.analysisJobId ?? randomUUID();
    const plan = this.planner.plan(sources);
    this.logger.log(
      JSON.stringify({
        event: "AI_ANALYSIS_PLAN",
        analysisJobId,
        strategy: plan.strategy,
        records: plan.recordCount,
        textSize: plan.textSize,
        platforms: plan.platformCount,
        stages: plan.stageCount,
        chunks: plan.chunks.length,
        chunkSize: plan.chunkSize,
        requestTimeoutMs: this.aiRequestTimeoutMs(),
        stageTimeoutMs: this.aiStageTimeoutMs(),
        overallDeadlineMs: this.analysisTimeoutMs(sources),
        maxRetries: this.aiMaxAttempts(),
      }),
    );
    if (plan.strategy !== "small" && !options.skipLiveAi) {
      return this.analyzeChunkedDatabaseSources(
        context,
        title,
        sources,
        plan,
        analysisJobId,
        options,
        pipelineStartedAt,
      );
    }
    const coverageText = this.reportSourceCoverage(sources);
    const stanceComments = this.scheduledStanceComments(sources);
    this.logger.log(
      `Report AI pipeline started: ${sources.length} sources, ${stanceComments.length} comments, mode=${options.skipLiveAi ? "local" : "live"}`,
    );
    const commentCoverageGuidance =
      stanceComments.length <= 1
        ? `Cakupan komentar sangat terbatas (${stanceComments.length} komentar tersedia). Laporan tetap harus lengkap dan rapi, tetapi setiap pembacaan respons publik wajib disebut indikatif, tidak representatif, dan tidak boleh digeneralisasi.`
        : `Gunakan ${stanceComments.length} komentar yang tersedia secara proporsional dan jangan menganggap komentar yang tidak tersedia sebagai sentimen tertentu.`;
    const commentStance =
      stanceComments.length > 0
        ? await this.timedReportAiStage(
            "comment_stance",
            async (signal) =>
              options.skipLiveAi
                ? this.ai.analyzeCommentStanceLocally({ context, comments: stanceComments })
                : this.ai.analyzeCommentStance({ context, comments: stanceComments, signal }),
            options.signal,
          )
        : null;
    if (options.requireLiveAi && commentStance) {
      this.assertLiveAiResult("analisis pro dan kontra", commentStance);
    }
    const stanceText = this.commentStanceSourceText(commentStance, stanceComments.length);
    const sourceText = [
      coverageText,
      stanceText,
      sources
        .map((source, index) => {
          const rankedComments = Array.isArray(source.topComments)
            ? source.topComments
                .map((comment) => this.jsonRecord(comment))
                .filter((comment): comment is Record<string, unknown> => comment !== null)
            : [];
          const selectedComments = this.compactReportComments(rankedComments);
          return [
            `SOURCE ${index + 1} [${String(source.platform ?? "unknown").toUpperCase()}]`,
            `Query: ${String(source.query ?? "")}`,
            `Matched queries: ${Array.isArray(source.matchedQueries) ? source.matchedQueries.map(String).join(", ") : ""}`,
            `Author: ${String(source.author ?? "")}`,
            `Timestamp: ${String(source.postedAt ?? source.timestamp ?? source.publishedAt ?? source.createdAt ?? "")}`,
            `URL: ${String(source.url ?? "")}`,
            `Engagement: views=${Number(source.viewsCount ?? source.viewCount ?? 0) || 0} | likes=${Number(source.likesCount ?? source.likeCount ?? 0) || 0} | comments=${Number(source.commentsCount ?? source.commentCount ?? 0) || 0} | shares=${Number(source.sharesCount ?? source.shareCount ?? 0) || 0}`,
            `Title: ${String(source.title ?? "")}`,
            `Summary: ${String(source.summary ?? "")}`,
            `Content: ${String(source.caption ?? "")
              .replace(/\s+/g, " ")
              .trim()}`,
            `Metadata: ${this.truncateAtWord(JSON.stringify(source.metadata ?? {}), 900)}`,
            `COMMENT_SELECTION_STRATEGY: ${String(rankedComments[0]?.selectionStrategy ?? "representative")}`,
            `SELECTED_COMMENTS (${selectedComments.length})`,
            ...selectedComments.map(
              (comment) =>
                `SOCIAL_COMMENT @${comment.author} [${comment.categories.join(", ")}; likes=${comment.likes}; replies=${comment.replies}; timestamp=${comment.postedAt}]: ${comment.text}`,
            ),
          ]
            .filter(Boolean)
            .join("\n");
        })
        .join("\n\n"),
    ]
      .filter(Boolean)
      .join("\n\n");
    const compactSourceText = this.truncateAtWord(sourceText, 6_000);
    // A single configured combo may serialize or throttle large generations.
    // Keep these two source-heavy requests sequential so they do not compete
    // for the same provider connection and cause one half of the report to
    // time out while the other succeeds.
    const analysisInput = {
      context: `${context}\n${commentCoverageGuidance}\nGunakan HASIL_PRO_KONTRA sebagai dasar pembacaan opini publik sebelum menyusun isu, temuan, dan rekomendasi.`,
      sourceCount: sources.length,
      sourceText: compactSourceText,
      maxTokens: 1_800,
    };
    const analysis = await this.timedReportAiStage(
      "summary",
      async (signal) =>
        options.skipLiveAi
          ? this.ai.summarizeLocally(analysisInput)
          : this.ai.summarize({ ...analysisInput, signal }),
      options.signal,
    );
    if (options.requireLiveAi) this.assertLiveAiResult("rangkuman dan isu utama", analysis);
    const intelligenceSourceText = this.compactIntelligenceSourceText(
      coverageText,
      analysis,
      stanceText,
    );
    const intelligenceInput = {
      context: `${context}\n${commentCoverageGuidance}`,
      sourceCount: sources.length,
      sourceText: intelligenceSourceText,
      maxTokens: 3_200,
    };
    const intelligence = await this.timedReportAiStage(
      "intelligence",
      async (signal) =>
        options.skipLiveAi
          ? this.ai.generateIntelligenceLocally(intelligenceInput)
          : this.ai.generateIntelligence({ ...intelligenceInput, signal }),
      options.signal,
    );
    if (options.requireLiveAi) this.assertLiveAiResult("laporan eksekutif", intelligence);
    const whatsappInput = {
      title,
      report: {
        ...analysis,
        ...intelligence,
        ...(commentStance ? { commentStance } : {}),
        sourceCount: sources.length,
      },
    };
    const whatsapp = await this.timedReportAiStage(
      "whatsapp",
      async (signal) =>
        options.skipLiveAi
          ? this.ai.summarizeWhatsappLocally(whatsappInput)
          : this.ai.summarizeWhatsapp({ ...whatsappInput, signal }),
      options.signal,
    );
    if (options.requireLiveAi) this.assertLiveAiResult("brief Copy WA", whatsapp);
    this.logger.log(`Report AI pipeline completed in ${Date.now() - pipelineStartedAt}ms`);
    return {
      analysis: {
        ...analysis,
        sourceCount: sources.length,
        failedJobs: 0,
        pendingJobs: 0,
      },
      intelligence: { ...intelligence, sourceCount: sources.length, failedJobs: 0, pendingJobs: 0 },
      whatsapp,
      commentStance,
    };
  }

  private async analyzeChunkedDatabaseSources(
    context: string,
    title: string,
    sources: Array<Record<string, unknown>>,
    plan: ReportAnalysisPlan,
    analysisJobId: string,
    options: AnalyzeDatabaseOptions,
    pipelineStartedAt: number,
  ) {
    await this.reportAnalysisProgress(options, {
      stage: "preparing_analysis",
      status: "completed",
      completed: 0,
      total: plan.chunks.length + 3,
    });
    const stanceComments = this.scheduledStanceComments(sources);
    let commentStance: CommentStanceAnalysis | null = null;
    if (stanceComments.length > 0) {
      await this.reportAnalysisProgress(options, {
        stage: "comment_stance",
        status: "running",
        completed: 0,
        total: plan.chunks.length + 3,
      });
      const classifiedStance = await this.timedReportAiStage(
        "comment_stance",
        async (signal) =>
          options.skipLiveAi
            ? this.ai.analyzeCommentStanceLocally({ context, comments: stanceComments })
            : this.ai.analyzeCommentStance({ context, comments: stanceComments, signal }),
        options.signal,
        this.commentStanceStageTimeoutMs(stanceComments.length),
      );
      commentStance = classifiedStance;
      if (options.requireLiveAi) {
        this.assertLiveAiResult("analisis pro dan kontra", classifiedStance);
      }
      this.throwIfOverallCancelled(options.signal);
      await this.reportAnalysisProgress(options, {
        stage: "comment_stance",
        status: commentStance.degraded ? "degraded" : "completed",
        completed: 1,
        total: plan.chunks.length + 3,
      });
    }

    const stanceText = this.commentStanceSourceText(commentStance, stanceComments.length);
    let completedChunks = 0;
    const chunkResults = await this.mapWithConcurrency(
      plan.chunks,
      this.analysisConcurrency(),
      async (chunk) => {
        await this.reportAnalysisProgress(options, {
          stage: "platform_analysis",
          platform: chunk.platform,
          batchId: chunk.id,
          status: "running",
          completed: 1 + completedChunks,
          total: plan.chunks.length + 3,
        });
        const startedAt = Date.now();
        const sourceText = this.analysisSourceText(chunk.sources, stanceText);
        const aiInput = {
          context: `${context}\nAnalisis hanya platform ${chunk.platform}. Pertahankan seluruh referensi bukti dan jangan membuat klaim dari platform lain.`,
          // recordCount includes top comments. Public report counts must
          // represent posting/article cards, not posts plus comment rows.
          sourceCount: chunk.sources.length,
          // Keep every platform represented by using smaller planner chunks,
          // then cap each request below the Cloudflare 524 danger zone. A
          // larger 28k prompt repeatedly exceeded 9Router's edge deadline even
          // though the same model completed compact requests successfully.
          sourceText: this.truncateAtWord(sourceText, 12_000),
          maxTokens: 900,
          repairIncomplete: false,
          acceptIncompleteIntermediate: true,
        };
        let analysis: ReportAiAnalysis;
        try {
          analysis = await this.timedReportAiStage(
            `platform_${chunk.platform}_${chunk.id}`,
            (signal) => this.ai.summarize({ ...aiInput, signal }),
            options.signal,
          );
        } catch (error) {
          this.rethrowIfOverallCancelled(options.signal, error);
          analysis = this.ai.summarizeLocally(aiInput);
        }
        if (options.requireLiveAi) {
          this.assertLiveAiResult(`analisis platform ${chunk.platform}`, analysis);
        }
        this.throwIfOverallCancelled(options.signal);
        completedChunks += 1;
        this.logger.log(
          JSON.stringify({
            event: "AI_ANALYSIS_STAGE",
            analysisJobId,
            stage: "platform_analysis",
            batchId: chunk.id,
            platform: chunk.platform,
            records: chunk.recordCount,
            textSize: chunk.textSize,
            durationMs: Date.now() - startedAt,
            status: analysis.degraded ? "DEGRADED" : "SUCCESS",
          }),
        );
        await this.reportAnalysisProgress(options, {
          stage: "platform_analysis",
          platform: chunk.platform,
          batchId: chunk.id,
          status: analysis.degraded ? "degraded" : "completed",
          completed: 1 + completedChunks,
          total: plan.chunks.length + 3,
        });
        return { chunk, analysis };
      },
    );

    const degradedWarnings = chunkResults
      .map(({ analysis }) => analysis.providerWarning)
      .filter((warning): warning is string => Boolean(warning));
    const intermediateText = chunkResults
      .map(({ chunk, analysis }, index) => {
        const compact = this.compactIntermediateAnalysis(analysis);
        return [
          `ANALISIS PLATFORM ${index + 1}: ${chunk.platform}`,
          `Ringkasan: ${compact.summary}`,
          ...compact.sourceOverview.map((value) => `Cakupan: ${value}`),
          ...compact.issues.map((value) => `Isu: ${value}`),
          ...compact.findings.map((value) => `Temuan: ${value}`),
          `Sentimen: ${compact.sentiment}`,
          ...compact.recommendations.map((value) => `Rekomendasi: ${value}`),
        ]
          .filter((value) => !/:\s*$/.test(value))
          .join("\n");
      })
      .join("\n\n");
    await this.reportAnalysisProgress(options, {
      stage: "cross_platform_synthesis",
      status: "running",
      completed: 1 + plan.chunks.length,
      total: plan.chunks.length + 3,
    });
    const synthesisInput = {
      context: `${context}\nSintesis lintas platform hanya dari intermediate analysis yang tersedia. Jangan menganggap batch degraded sebagai hasil AI yang sukses dan jangan mengarang bukti yang tidak tercantum.`,
      sourceCount: sources.length,
      sourceText: [this.reportSourceCoverage(sources), intermediateText]
        .filter(Boolean)
        .join("\n\n"),
      // Cross-platform JSON needs enough room for all required cards. The
      // input is already compact, so a larger output budget does not restore
      // the old oversized request that caused gateway timeouts.
      maxTokens: 1_800,
      // Every intermediate block above is a successful live-AI result. If the
      // combo returns truncated JSON twice, finish the envelope
      // deterministically from those AI blocks instead of degrading the whole
      // report or discarding the previous report.
      acceptAiAssistedCompletion: true,
    };
    let synthesized: ReportAiAnalysis;
    try {
      synthesized = await this.timedReportAiStage(
        "cross_platform_synthesis",
        (signal) => this.ai.summarize({ ...synthesisInput, signal }),
        options.signal,
      );
    } catch (error) {
      this.rethrowIfOverallCancelled(options.signal, error);
      synthesized = this.ai.summarizeLocally(synthesisInput);
    }
    if (options.requireLiveAi) this.assertLiveAiResult("sintesis lintas platform", synthesized);
    this.throwIfOverallCancelled(options.signal);
    const analysis: ReportAiAnalysis = {
      ...synthesized,
      degraded: synthesized.degraded || degradedWarnings.length > 0,
      providerWarning:
        synthesized.providerWarning ??
        (degradedWarnings.length > 0 ? [...new Set(degradedWarnings)].join(" | ") : null),
    };
    await this.reportAnalysisProgress(options, {
      stage: "cross_platform_synthesis",
      status: analysis.degraded ? "degraded" : "completed",
      completed: 2 + plan.chunks.length,
      total: plan.chunks.length + 3,
    });

    await this.reportAnalysisProgress(options, {
      stage: "executive_analysis",
      status: "running",
      completed: 2 + plan.chunks.length,
      total: plan.chunks.length + 3,
    });
    const intelligenceSourceText = this.compactIntelligenceSourceText(
      this.reportSourceCoverage(sources),
      analysis,
      stanceText,
    );
    const intelligenceInput = {
      context,
      sourceCount: sources.length,
      sourceText: intelligenceSourceText,
      maxTokens: 4_000,
    };
    let generatedIntelligence: ReportIntelligenceAnalysis;
    try {
      generatedIntelligence = await this.timedReportAiStage(
        "executive_analysis",
        (signal) => this.ai.generateIntelligence({ ...intelligenceInput, signal }),
        options.signal,
      );
    } catch (error) {
      this.rethrowIfOverallCancelled(options.signal, error);
      generatedIntelligence = this.ai.generateIntelligenceLocally(intelligenceInput);
    }
    if (options.requireLiveAi) {
      this.assertLiveAiResult("laporan eksekutif", generatedIntelligence);
    }
    this.throwIfOverallCancelled(options.signal);
    const intelligence = {
      ...generatedIntelligence,
      degraded: generatedIntelligence.degraded || analysis.degraded,
      providerWarning: generatedIntelligence.providerWarning ?? analysis.providerWarning,
    };
    const whatsappInput = {
      title,
      report: {
        ...analysis,
        ...intelligence,
        ...(commentStance ? { commentStance } : {}),
        sourceCount: sources.length,
      },
    };
    let whatsapp: WhatsappBrief;
    try {
      whatsapp = await this.timedReportAiStage(
        "report_generation",
        (signal) => this.ai.summarizeWhatsapp({ ...whatsappInput, signal }),
        options.signal,
      );
    } catch (error) {
      this.rethrowIfOverallCancelled(options.signal, error);
      whatsapp = this.ai.summarizeWhatsappLocally(whatsappInput);
    }
    this.throwIfOverallCancelled(options.signal);
    if (options.requireLiveAi) {
      this.assertLiveAiResult("rangkuman dan isu utama", analysis);
      this.assertLiveAiResult("laporan eksekutif", intelligence);
      this.assertLiveAiResult("brief Copy WA", whatsapp);
    }
    await this.reportAnalysisProgress(options, {
      stage: "report_generation",
      status: whatsapp.degraded || intelligence.degraded ? "degraded" : "completed",
      completed: plan.chunks.length + 3,
      total: plan.chunks.length + 3,
    });
    this.logger.log(
      JSON.stringify({
        event: "AI_ANALYSIS_COMPLETED",
        analysisJobId,
        strategy: plan.strategy,
        durationMs: Date.now() - pipelineStartedAt,
        status:
          analysis.degraded || intelligence.degraded || whatsapp.degraded ? "DEGRADED" : "SUCCESS",
      }),
    );
    return {
      analysis: {
        ...analysis,
        sourceCount: sources.length,
        failedJobs: 0,
        pendingJobs: 0,
      },
      intelligence: { ...intelligence, sourceCount: sources.length, failedJobs: 0, pendingJobs: 0 },
      whatsapp,
      commentStance,
    };
  }

  private analysisSourceText(sources: Array<Record<string, unknown>>, stanceText: string): string {
    return [
      this.reportSourceCoverage(sources),
      stanceText,
      sources
        .map((source, index) => {
          const rankedComments = Array.isArray(source.topComments)
            ? source.topComments
                .map((comment) => this.jsonRecord(comment))
                .filter((comment): comment is Record<string, unknown> => comment !== null)
            : [];
          const selectedComments = this.compactReportComments(rankedComments, 200);
          return [
            `SOURCE ${index + 1} [${String(source.platform ?? "unknown").toUpperCase()}]`,
            `Source ID: ${String(source.datasetPostId ?? source.externalId ?? source.id ?? "")}`,
            `Query: ${String(source.query ?? "")}`,
            `Matched queries: ${Array.isArray(source.matchedQueries) ? source.matchedQueries.map(String).join(", ") : ""}`,
            `Author: ${String(source.author ?? "")}`,
            `Timestamp: ${String(source.postedAt ?? source.timestamp ?? source.publishedAt ?? source.createdAt ?? "")}`,
            `URL: ${String(source.url ?? "")}`,
            `Engagement: views=${Number(source.viewsCount ?? source.viewCount ?? 0) || 0} | likes=${Number(source.likesCount ?? source.likeCount ?? 0) || 0} | comments=${Number(source.commentsCount ?? source.commentCount ?? 0) || 0} | shares=${Number(source.sharesCount ?? source.shareCount ?? 0) || 0}`,
            `Title: ${String(source.title ?? "")}`,
            `Summary: ${String(source.summary ?? "")}`,
            `Content: ${String(source.caption ?? "")
              .replace(/\s+/g, " ")
              .trim()}`,
            `Metadata: ${this.truncateAtWord(JSON.stringify(source.metadata ?? {}), 900)}`,
            `SELECTED_COMMENTS (${selectedComments.length})`,
            ...selectedComments.map(
              (comment) =>
                `SOCIAL_COMMENT @${comment.author} [${comment.categories.join(", ")}; likes=${comment.likes}; replies=${comment.replies}; timestamp=${comment.postedAt}]: ${comment.text}`,
            ),
          ]
            .filter(Boolean)
            .join("\n");
        })
        .join("\n\n"),
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  private analysisSourcesWithinCommentBudget(
    sources: Array<Record<string, unknown>>,
  ): Array<Record<string, unknown>> {
    const maximum = this.integerEnvironment("AI_ANALYSIS_MAX_COMMENTS", 2_000, 0, 10_000);
    const queues = sources.map((source) =>
      Array.isArray(source.analysisComments)
        ? [...source.analysisComments]
        : Array.isArray(source.topComments)
          ? [...source.topComments]
          : [],
    );
    const selected = sources.map(() => [] as unknown[]);
    const seen = new Set<string>();
    let selectedCount = 0;
    while (selectedCount < maximum) {
      let added = false;
      for (let index = 0; index < queues.length && selectedCount < maximum; index += 1) {
        const comment = queues[index]!.shift();
        if (comment === undefined) continue;
        const record = this.jsonRecord(comment);
        const text = String(record?.text ?? "")
          .replace(/\s+/g, " ")
          .trim();
        if (!text) continue;
        const author = String(record?.author ?? record?.authorUsername ?? "")
          .replace(/\s+/g, " ")
          .trim()
          .toLocaleLowerCase("id-ID");
        const fingerprint = `${author}|${text.toLocaleLowerCase("id-ID")}`;
        if (seen.has(fingerprint)) continue;
        seen.add(fingerprint);
        selected[index]!.push(comment);
        selectedCount += 1;
        added = true;
      }
      if (!added && !queues.some((queue) => queue.length > 0)) break;
    }
    return sources.map((source, index) => {
      const rest = { ...source };
      const availableCommentCount = Array.isArray(source.analysisComments)
        ? source.analysisComments.length
        : Array.isArray(source.topComments)
          ? source.topComments.length
          : 0;
      delete rest.analysisComments;
      return {
        ...rest,
        analysisCommentCount: Math.max(
          Number(source.analysisCommentCount ?? 0) || 0,
          availableCommentCount,
        ),
        topComments: selected[index],
      };
    });
  }

  private compactIntermediateAnalysis(analysis: ReportAiAnalysis) {
    const safe = (value: string) =>
      !/batchId\s*=|status\s*=\s*(?:success|degraded)|DRAFT_|SOURCE_TEXT|INTERMEDIATE|ANALISIS PLATFORM|\{\s*"(?:summary|sourceOverview)"|\bconfidence\b|tingkat\s+keyakinan|\b\d+(?:[.,]\d+)?\s*(?:%|persen\b|persentase\b)/i.test(
        value,
      );
    const compactList = (values: string[], limit = 1) =>
      values
        .filter(safe)
        .slice(0, limit)
        .map((value) => this.truncateAtWord(value, 120));
    return {
      // Twenty large-report chunks must all survive into synthesis. Compact
      // each one uniformly instead of truncating the combined text, which
      // would bias the result toward the first platform and can trigger a 524.
      summary: safe(analysis.summary) ? this.truncateAtWord(analysis.summary, 240) : "",
      sourceOverview: compactList(analysis.sourceOverview),
      issues: compactList(analysis.issues),
      findings: compactList(analysis.findings),
      sentiment: safe(analysis.sentiment) ? this.truncateAtWord(analysis.sentiment, 160) : "",
      recommendations: compactList(analysis.recommendations),
    };
  }

  private throwIfOverallCancelled(signal?: AbortSignal): void {
    if (signal?.aborted) {
      throw new ServiceUnavailableException("Report AI analysis dibatalkan oleh overall deadline");
    }
  }

  private rethrowIfOverallCancelled(signal: AbortSignal | undefined, error: unknown): void {
    if (signal?.aborted) throw error;
  }

  private async mapWithConcurrency<T, R>(
    values: T[],
    concurrency: number,
    mapper: (value: T) => Promise<R>,
  ): Promise<R[]> {
    const results = new Array<R>(values.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, values.length) }, async () => {
      while (cursor < values.length) {
        const index = cursor;
        cursor += 1;
        results[index] = await mapper(values[index]!);
      }
    });
    await Promise.all(workers);
    return results;
  }

  private async reportAnalysisProgress(
    options: AnalyzeDatabaseOptions,
    progress: ReportAnalysisProgress,
  ): Promise<void> {
    await options.onProgress?.(progress);
  }

  private analysisConcurrency(): number {
    const configured = Number(process.env.AI_ANALYSIS_CHUNK_CONCURRENCY ?? 1);
    return Number.isFinite(configured) ? Math.min(4, Math.max(1, Math.trunc(configured))) : 1;
  }

  private aiRequestTimeoutMs(): number {
    return this.integerEnvironment("AI_REQUEST_TIMEOUT_MS", 120_000, 10_000, 480_000);
  }

  private aiStageTimeoutMs(): number {
    return this.integerEnvironment("AI_ANALYSIS_STAGE_TIMEOUT_MS", 360_000, 30_000, 900_000);
  }

  private aiMaxAttempts(): number {
    return this.integerEnvironment("AI_REQUEST_MAX_ATTEMPTS", 3, 1, 5);
  }

  private integerEnvironment(name: string, fallback: number, minimum: number, maximum: number) {
    const configured = Number(process.env[name] ?? fallback);
    return Number.isFinite(configured)
      ? Math.min(maximum, Math.max(minimum, Math.trunc(configured)))
      : fallback;
  }

  private async timedReportAiStage<T>(
    stage: string,
    work: (signal: AbortSignal) => Promise<T>,
    parentSignal?: AbortSignal,
    timeoutOverrideMs?: number,
  ): Promise<T> {
    const startedAt = Date.now();
    const stageController = new AbortController();
    const signal = parentSignal
      ? AbortSignal.any([parentSignal, stageController.signal])
      : stageController.signal;
    const timeoutMs = timeoutOverrideMs ?? this.aiStageTimeoutMs();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        stageController.abort();
        reject(new ServiceUnavailableException(`Report AI stage ${stage} timeout ${timeoutMs}ms`));
      }, timeoutMs);
    });
    try {
      if (signal.aborted)
        throw new ServiceUnavailableException(`Report AI stage ${stage} dibatalkan`);
      const result = await Promise.race([work(signal), timeout]);
      this.logger.log(`Report AI stage ${stage} completed in ${Date.now() - startedAt}ms`);
      return result;
    } catch (error) {
      this.logger.warn(`Report AI stage ${stage} failed after ${Date.now() - startedAt}ms`);
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private scheduledStanceComments(sources: Array<Record<string, unknown>>) {
    const ranked = sources
      .flatMap((source, sourceIndex) => {
        const comments = Array.isArray(source.topComments)
          ? source.topComments
              .map((value) => this.jsonRecord(value))
              .filter((comment): comment is Record<string, unknown> => comment !== null)
          : [];
        return comments
          .map((comment, commentIndex) => ({
            ...comment,
            id:
              String(comment.externalId ?? "").trim() ||
              `schedule-${sourceIndex + 1}-${commentIndex + 1}`,
            text: String(comment.text ?? "").trim(),
            authorUsername: String(comment.author ?? comment.authorUsername ?? "anonim"),
            likeCount: Number(comment.likes ?? comment.likeCount ?? 0),
            replies: Number(comment.replies ?? comment.replyCount ?? 0),
            platform:
              String(source.platform ?? "unknown")
                .trim()
                .toLowerCase() || "unknown",
          }))
          .filter((comment) => comment.text.length > 0);
      })
      .sort(
        (left, right) =>
          right.likeCount - left.likeCount ||
          Number(right.replies ?? 0) - Number(left.replies ?? 0) ||
          String(left.id).localeCompare(String(right.id)),
      );
    const unique = ranked.filter((comment, index, values) => {
      const fingerprint = `${String(comment.authorUsername).toLocaleLowerCase("id-ID")}|${comment.text.toLocaleLowerCase("id-ID")}`;
      return (
        values.findIndex(
          (candidate) =>
            `${String(candidate.authorUsername).toLocaleLowerCase("id-ID")}|${candidate.text.toLocaleLowerCase("id-ID")}` ===
            fingerprint,
        ) === index
      );
    });
    const limit = this.integerEnvironment("AI_COMMENT_STANCE_MAX_COMMENTS", 2_000, 10, 10_000);
    if (unique.length <= limit) return unique;
    const byPlatform = new Map<string, typeof ranked>();
    for (const comment of unique) {
      const platformComments = byPlatform.get(comment.platform) ?? [];
      platformComments.push(comment);
      byPlatform.set(comment.platform, platformComments);
    }
    const balanced: typeof ranked = [];
    while (balanced.length < limit) {
      let added = false;
      for (const platformComments of byPlatform.values()) {
        const comment = platformComments.shift();
        if (!comment) continue;
        balanced.push(comment);
        added = true;
        if (balanced.length >= limit) break;
      }
      if (!added) break;
    }
    return balanced;
  }

  private commentStanceSourceText(
    stance: CommentStanceAnalysis | null,
    availableForClassification: number,
  ): string {
    if (!stance) {
      return "HASIL_PRO_KONTRA\nTidak ada komentar yang tersedia untuk klasifikasi sikap.";
    }
    const sample = (items: CommentStanceAnalysis["pro"]) =>
      items.slice(0, 12).map((item) => ({
        author: item.author,
        text: item.text,
        reason: item.reason,
      }));
    const classifiedCount = stance.pro.length + stance.kontra.length + stance.netral.length;
    return [
      "HASIL_PRO_KONTRA",
      JSON.stringify({
        classificationScope: {
          availableForClassification,
          classifiedCount,
          unclassifiedCount: Math.max(0, availableForClassification - classifiedCount),
        },
        overview: stance.overview,
        proAnalysis: stance.proAnalysis,
        kontraAnalysis: stance.kontraAnalysis,
        neutralAnalysis: stance.neutralAnalysis,
        keyDifferences: stance.keyDifferences,
        counts: {
          pro: stance.pro.length,
          kontra: stance.kontra.length,
          netral: stance.netral.length,
        },
        evidenceSamples: {
          pro: sample(stance.pro),
          kontra: sample(stance.kontra),
          netral: sample(stance.netral),
        },
      }),
    ].join("\n");
  }

  private commentStanceBatchSize(): number {
    return this.integerEnvironment("AI_COMMENT_STANCE_BATCH_SIZE", 60, 10, 100);
  }

  private commentStanceStageTimeoutMs(commentCount: number): number {
    const batches = Math.max(1, Math.ceil(commentCount / this.commentStanceBatchSize()));
    const perBatch = this.integerEnvironment(
      "AI_COMMENT_STANCE_STAGE_PER_BATCH_MS",
      45_000,
      10_000,
      120_000,
    );
    return Math.min(1_800_000, Math.max(this.aiStageTimeoutMs(), batches * perBatch));
  }

  private reportSourceCoverage(sources: Array<Record<string, unknown>>): string {
    const coverage = new Map<
      string,
      {
        posts: number;
        articles: number;
        commentGroups: number;
        comments: number;
        capturedComments: number;
      }
    >();
    for (const source of sources) {
      const platform = String(source.platform ?? "unknown").trim() || "unknown";
      const comments = Array.isArray(source.topComments) ? source.topComments.length : 0;
      const current = coverage.get(platform) ?? {
        posts: 0,
        articles: 0,
        commentGroups: 0,
        comments: 0,
        capturedComments: 0,
      };
      if (platform.toLowerCase() === "news") {
        current.articles += 1;
      } else {
        current.posts += 1;
      }
      if (comments > 0) current.commentGroups += 1;
      current.comments += comments;
      current.capturedComments += Math.max(comments, Number(source.analysisCommentCount ?? 0) || 0);
      coverage.set(platform, current);
    }
    return [...coverage.entries()]
      .map(
        ([platform, value]) =>
          `[SOURCE_COVERAGE platform=${platform} | posts=${value.posts} | articles=${value.articles} | commentGroups=${value.commentGroups} | comments=${value.comments} | capturedComments=${value.capturedComments}]`,
      )
      .join("\n");
  }

  private compactIntelligenceSourceText(
    coverageText: string,
    analysis: Awaited<ReturnType<ReportAiService["summarize"]>>,
    stanceText = "",
  ): string {
    const compactItems = (values: string[], limit: number) =>
      values
        .map((value) => value.replace(/\s+/g, " ").trim().slice(0, 280))
        .filter(Boolean)
        .slice(0, limit);
    const previousSummary = JSON.stringify({
      summary: analysis.summary.replace(/\s+/g, " ").trim().slice(0, 1_200),
      sourceOverview: compactItems(analysis.sourceOverview, 4),
      controversialCommentInsights: compactItems(analysis.controversialCommentInsights, 3),
      issues: compactItems(analysis.issues, 4),
      findings: compactItems(analysis.findings, 4),
      sentiment: analysis.sentiment,
      recommendations: compactItems(analysis.recommendations, 3),
    });
    const lines = [
      coverageText,
      "RANGKUMAN_SEBELUMNYA",
      previousSummary,
      stanceText.slice(0, 1_800),
    ].filter(Boolean);
    return this.truncateAtWord(lines.join("\n\n"), 6_500);
  }

  private compactReportComments(
    comments: Array<Record<string, unknown>>,
    limit = FINAL_TOP_COMMENT_LIMIT,
  ): Array<{
    author: string;
    text: string;
    categories: string[];
    likes: number;
    replies: number;
    postedAt: string;
  }> {
    const seen = new Set<string>();
    const selected: Array<{
      author: string;
      text: string;
      categories: string[];
      likes: number;
      replies: number;
      postedAt: string;
    }> = [];
    for (const comment of comments) {
      const text = String(comment.text ?? "")
        .replace(/\s+/g, " ")
        .trim();
      if (!text) continue;
      const normalized = text.toLocaleLowerCase("id-ID");
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      const categories = Array.isArray(comment.selectionCategories)
        ? comment.selectionCategories.map(String).filter(Boolean)
        : ["representative"];
      selected.push({
        author: String(comment.author ?? "pengguna")
          .replace(/[|\]\r\n]/g, " ")
          .slice(0, 80),
        text: this.truncateAtWord(text.replace(/[|\]]/g, " "), 180),
        categories: categories.length > 0 ? categories.slice(0, 3) : ["representative"],
        likes: Number(comment.likes ?? comment.likeCount ?? 0) || 0,
        replies: Number(comment.replies ?? comment.replyCount ?? 0) || 0,
        postedAt: String(comment.postedAt ?? comment.timestamp ?? comment.createdAt ?? ""),
      });
      if (selected.length >= limit) break;
    }
    return selected;
  }

  private truncateAtWord(value: string, maximum: number): string {
    const normalized = value.trim();
    if (normalized.length <= maximum) return normalized;
    const prefix = normalized.slice(0, maximum + 1);
    const boundary = prefix.lastIndexOf(" ");
    return (boundary > 0 ? prefix.slice(0, boundary) : normalized.slice(0, maximum)).trim();
  }

  private assertLiveAiResult(
    stage: string,
    result: { degraded: boolean; providerWarning: string | null },
  ): void {
    if (!result.degraded) return;
    const detail = result.providerWarning?.trim() || "provider AI tidak memberikan respons valid";
    throw new ServiceUnavailableException(
      `Analisis ulang dihentikan pada ${stage}: ${detail} Laporan sebelumnya tetap dipertahankan. Periksa AI Routing lalu uji combo aktif.`,
    );
  }

  async detail(workspaceId: string, id: string, user: AuthenticatedUser) {
    const report = await this.requireExisting(workspaceId, id);
    if (
      (user.permissions.includes("report.view.approved") ||
        user.permissions.includes("report.read.approved")) &&
      !user.permissions.includes("report.view") &&
      !user.permissions.includes("report.read") &&
      report.status !== ReportStatus.APPROVED &&
      report.status !== ReportStatus.PUBLISHED
    ) {
      throw new NotFoundException("Report not found");
    }
    return report;
  }

  async create(workspaceId: string, userId: string, input: CreateReportDto) {
    const investigation = await this.repository.findInvestigation(
      workspaceId,
      input.investigationId,
    );
    if (!investigation) throw new NotFoundException("Investigation not found");
    const report = await this.repository.create({
      workspaceId,
      investigationId: input.investigationId,
      createdBy: userId,
      title: input.title,
      content: input.content as Prisma.InputJsonValue,
      status: ReportStatus.PUBLISHED,
      changeSummary: this.jsonRecord(input.content)?.aiAnalysis
        ? "Final report saved from AI scraping analysis"
        : "Final report created",
    });
    await this.record(workspaceId, userId, "report.create", report.id);
    return report;
  }

  async update(workspaceId: string, userId: string, id: string, input: UpdateReportDto) {
    const existing = await this.requireExisting(workspaceId, id);
    this.assertMutable(existing.status);
    const report = await this.repository.updateVersion(workspaceId, id, userId, {
      ...(input.title ? { title: input.title } : {}),
      ...(input.content ? { content: input.content as Prisma.InputJsonValue } : {}),
      ...(input.changeSummary ? { changeSummary: input.changeSummary } : {}),
    });
    await this.record(workspaceId, userId, "report.update", id);
    return report;
  }

  async generate(workspaceId: string, userId: string, id: string) {
    const existing = await this.requireExisting(workspaceId, id);
    this.assertMutable(existing.status);
    if (!existing.investigation) {
      throw new ConflictException("Report must reference an investigation");
    }
    const content = {
      executiveSummary: existing.content,
      investigation: {
        id: existing.investigation.id,
        title: existing.investigation.title,
        description: existing.investigation.description,
        platform: existing.investigation.platform,
        target: existing.investigation.target,
        status: existing.investigation.status,
      },
      timeline: existing.investigation.timeline,
      evidence: existing.investigation.evidence,
      generatedAt: new Date().toISOString(),
    };
    const report = await this.repository.updateVersion(workspaceId, id, userId, {
      content: content as unknown as Prisma.InputJsonValue,
      status: ReportStatus.PUBLISHED,
      changeSummary: "Final report generated from latest investigation data",
    });
    await this.record(workspaceId, userId, "report.generate", id);
    return report;
  }

  async archive(workspaceId: string, userId: string, id: string) {
    await this.requireExisting(workspaceId, id);
    const archived = await this.repository.setStatus(workspaceId, id, ReportStatus.ARCHIVED);
    await this.record(workspaceId, userId, "report.archive", id);
    return archived;
  }

  async remove(workspaceId: string, userId: string, id: string) {
    const report = await this.requireExisting(workspaceId, id);
    if (report.status === ReportStatus.PUBLISHED) {
      throw new ConflictException("Published reports are immutable");
    }
    const deleted = await this.repository.softDelete(workspaceId, id);
    await this.record(workspaceId, userId, "report.delete", id);
    return deleted;
  }

  async versions(workspaceId: string, id: string) {
    await this.requireExisting(workspaceId, id);
    return this.repository.versions(workspaceId, id);
  }

  async export(workspaceId: string, userId: string, id: string, format: ReportExportFormat) {
    const report = await this.requireExisting(workspaceId, id);
    await this.repository.recordExport(workspaceId, id, userId, format);
    await this.record(workspaceId, userId, "report.export", id);
    return {
      format: format.toLowerCase(),
      filename: `${report.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.${format.toLowerCase()}`,
      generatedAt: new Date().toISOString(),
      report: {
        id: report.id,
        title: report.title,
        status: report.status,
        version: report.currentVersion,
        content: report.content,
      },
    };
  }

  private scrapingActor(
    platform: StartReportScrapingDto["platforms"][number],
    mode: StartReportScrapingDto["mode"],
  ): string {
    if (platform === "twitter") return "twitter_search_tweets";
    if (platform === "news") return "keyword_search";
    return mode === "keyword" ? "keyword_search" : "hashtag_search";
  }

  private scrapingParameters(
    platform: StartReportScrapingDto["platforms"][number],
    mode: StartReportScrapingDto["mode"],
    query: string,
    limit: number,
    dateWindow: {
      from: string;
      to: string;
      untilExclusive: string;
      days: number;
    },
    _requiredTermGroups: string[][],
    excludedTerms: string[],
    relevanceMode: "strict" | "broad",
  ): Record<string, unknown> {
    const normalizedQuery = normalizePlatformSearchQuery(platform, query, mode);
    const relevanceParams = {
      relevance_mode: relevanceMode,
      ...(excludedTerms.length > 0 ? { excluded_terms: excludedTerms } : {}),
    };
    if (platform === "twitter") {
      return {
        keyword: normalizedQuery,
        lang: "id",
        limit,
        product: "Top",
        lookback_days: dateWindow.days,
        date_from: dateWindow.from,
        date_to: dateWindow.to,
        since: dateWindow.from,
        until: dateWindow.untilExclusive,
        ...relevanceParams,
      };
    }
    if (platform === "instagram") {
      return mode === "keyword"
        ? {
            keyword: normalizedQuery,
            max_posts: limit,
            days: dateWindow.days,
            sort: "recent",
            lookback_days: dateWindow.days,
            date_from: dateWindow.from,
            date_to: dateWindow.to,
            ...relevanceParams,
          }
        : {
            hashtag: normalizedQuery,
            max_posts: limit,
            days: dateWindow.days,
            sort: "recent",
            lookback_days: dateWindow.days,
            date_from: dateWindow.from,
            date_to: dateWindow.to,
            ...relevanceParams,
          };
    }
    if (platform === "news") {
      return {
        keyword: normalizedQuery,
        max_articles: limit,
        fetch_full_text: false,
        use_playwright: false,
        lookback_days: dateWindow.days,
        date_from: dateWindow.from,
        date_to: dateWindow.to,
        ...relevanceParams,
      };
    }
    return mode === "keyword"
      ? {
          keyword: normalizedQuery,
          max_posts: limit,
          days: dateWindow.days,
          lookback_days: dateWindow.days,
          date_from: dateWindow.from,
          date_to: dateWindow.to,
          ...relevanceParams,
        }
      : {
          hashtag: normalizedQuery,
          max_posts: limit,
          days: dateWindow.days,
          lookback_days: dateWindow.days,
          date_from: dateWindow.from,
          date_to: dateWindow.to,
          ...relevanceParams,
        };
  }

  private lookbackDays(value: number | undefined): 7 | 14 | 30 {
    return value === 7 || value === 14 ? value : 30;
  }

  private dateWindow(days: 7 | 14 | 30): {
    from: string;
    to: string;
    untilExclusive: string;
  } {
    const now = new Date();
    const from = new Date(now);
    from.setUTCDate(from.getUTCDate() - days);
    const untilExclusive = new Date(now);
    untilExclusive.setUTCDate(untilExclusive.getUTCDate() + 1);
    const date = (value: Date) => value.toISOString().slice(0, 10);
    return { from: date(from), to: date(now), untilExclusive: date(untilExclusive) };
  }

  private resolveDateWindow(
    dateFrom: string | undefined,
    dateTo: string | undefined,
    lookbackDays: 7 | 14 | 30,
  ): {
    from: string;
    to: string;
    untilExclusive: string;
    days: number;
  } {
    if (!dateFrom && !dateTo) {
      return { ...this.dateWindow(lookbackDays), days: lookbackDays };
    }
    if (!dateFrom || !dateTo) {
      throw new BadRequestException("Tanggal mulai dan tanggal selesai wajib diisi bersamaan");
    }
    const from = this.parseDateOnly(dateFrom, "Tanggal mulai");
    const to = this.parseDateOnly(dateTo, "Tanggal selesai");
    if (from.getTime() > to.getTime()) {
      throw new BadRequestException("Tanggal mulai tidak boleh melewati tanggal selesai");
    }
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    if (to.getTime() > today.getTime()) {
      throw new BadRequestException("Tanggal selesai tidak boleh melewati hari ini");
    }
    const untilExclusive = new Date(to);
    untilExclusive.setUTCDate(untilExclusive.getUTCDate() + 1);
    const days = Math.max(
      1,
      Math.round((untilExclusive.getTime() - from.getTime()) / (24 * 60 * 60 * 1_000)),
    );
    return {
      from: dateFrom,
      to: dateTo,
      untilExclusive: untilExclusive.toISOString().slice(0, 10),
      days,
    };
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

  private commentActor(platform: "instagram" | "tiktok" | "twitter", sourceUrl = ""): string {
    if (platform === "instagram") {
      return /\/(?:reel|reels)\//i.test(sourceUrl) ? "reels_comments" : "post_comments_only";
    }
    if (platform === "tiktok") return "video_comments";
    return "twitter_tweet_replies";
  }

  private commentParameters(
    platform: "instagram" | "tiktok" | "twitter",
    url: string,
    maxComments: number,
    expectedComments = 0,
    finalRecovery = false,
  ): Record<string, unknown> {
    // A custom amount is authoritative: each engine must attempt exactly that
    // bounded amount instead of stopping early on ranking confidence.
    const adaptive = false;
    if (platform === "instagram") {
      const budget = Math.min(COMMENT_CANDIDATE_LIMIT, Math.max(1, Math.trunc(maxComments)));
      return {
        ...(/\/(?:reel|reels)\//i.test(url) ? { reel_url: url } : { post_url: url }),
        max_comments: budget,
        adaptive,
        batch_size: 20,
        confidence_threshold: 0.92,
        // Instagram's public comment count includes comments that may already
        // be deleted, hidden, or unavailable to the authenticated session.
        // Keep every comment the engine can actually retrieve instead of
        // retrying a valid 7/9 (or similar) result as a total failure.
        allow_partial_results: true,
        ...(finalRecovery ? { exhaustive_fallback: true } : {}),
        ...(expectedComments > 0 ? { expected_comment_count: Math.trunc(expectedComments) } : {}),
      };
    }
    if (platform === "tiktok") {
      const budget = Math.min(COMMENT_CANDIDATE_LIMIT, Math.max(1, Math.trunc(maxComments)));
      return {
        post_url: url,
        max_comments: budget,
        adaptive_maximum: budget,
        adaptive,
        batch_size: 20,
        confidence_threshold: 0.92,
        // The TikTok page can expose a valid video id while the comment API is
        // challenged until its request deadline. Carry the search/detail
        // count so the bridge can distinguish a genuinely empty post from a
        // false empty result that must be retried.
        ...(expectedComments > 0 ? { expected_comment_count: Math.trunc(expectedComments) } : {}),
      };
    }
    const tweetId = url.match(/\/status\/(\d+)/)?.[1];
    if (!tweetId) throw new BadRequestException(`Invalid Twitter post URL: ${url}`);
    const budget = Math.min(COMMENT_CANDIDATE_LIMIT, Math.max(1, Math.trunc(maxComments)));
    return {
      tweet_id: tweetId,
      tweet_url: url,
      limit: budget,
      adaptive,
      batch_size: 20,
      confidence_threshold: 0.92,
    };
  }

  private normalizedQueries(values: string[]): string[] {
    const queries = values
      .flatMap((value) => value.split(/[,\n;]/))
      .map((value) => value.trim().replace(/^#+/, ""))
      .filter(Boolean);
    const unique = [
      ...new Map(queries.map((query) => [query.toLocaleLowerCase(), query])).values(),
    ];
    if (unique.length === 0) {
      throw new BadRequestException("At least one keyword or hashtag is required");
    }
    if (unique.length > 10) {
      throw new BadRequestException("A maximum of 10 keywords or hashtags is allowed");
    }
    if (unique.some((query) => query.length < 2 || query.length > 100)) {
      throw new BadRequestException(
        "Each keyword or hashtag must contain between 2 and 100 characters",
      );
    }
    return unique;
  }

  private normalizedRequiredTermGroups(values: string[][] | undefined): string[][] {
    if (!values) return [];
    if (!Array.isArray(values) || values.length > 4) {
      throw new BadRequestException("Kelompok relevansi maksimal 4");
    }
    const groups = values.map((group) => {
      if (!Array.isArray(group)) {
        throw new BadRequestException("Kelompok relevansi harus berupa daftar istilah");
      }
      const terms = [
        ...new Map(
          group
            .filter((term): term is string => typeof term === "string")
            .map((term) => term.trim().replace(/^#+/, ""))
            .filter(Boolean)
            .map((term) => [term.toLocaleLowerCase(), term]),
        ).values(),
      ];
      if (terms.length === 0 || terms.length > 8) {
        throw new BadRequestException("Setiap kelompok relevansi harus memiliki 1-8 istilah");
      }
      if (terms.some((term) => term.length < 2 || term.length > 60)) {
        throw new BadRequestException("Istilah relevansi harus memiliki 2-60 karakter");
      }
      return terms;
    });
    return groups;
  }

  private normalizedExcludedTerms(values: string[] | undefined): string[] {
    if (!values) return [];
    if (!Array.isArray(values) || values.length > 30) {
      throw new BadRequestException("Istilah pengecualian maksimal 30");
    }
    const terms = [
      ...new Map(
        values
          .filter((term): term is string => typeof term === "string")
          .map((term) => term.trim().replace(/^#+/, ""))
          .filter(Boolean)
          .map((term) => [term.toLocaleLowerCase(), term]),
      ).values(),
    ];
    if (terms.some((term) => term.length < 2 || term.length > 60)) {
      throw new BadRequestException("Istilah pengecualian harus memiliki 2-60 karakter");
    }
    return terms;
  }

  private normalizedPlatformQueries(
    value: Record<string, string[]> | undefined,
  ): Partial<Record<StartReportScrapingDto["platforms"][number], string[]>> {
    if (!value) return {};
    if (typeof value !== "object" || Array.isArray(value)) {
      throw new BadRequestException("Query platform tidak valid");
    }
    const allowed = new Set(["instagram", "tiktok", "twitter", "news"]);
    const normalized: Partial<Record<StartReportScrapingDto["platforms"][number], string[]>> = {};
    for (const [platform, rawQueries] of Object.entries(value)) {
      if (!allowed.has(platform) || !Array.isArray(rawQueries)) {
        throw new BadRequestException("Query platform tidak valid");
      }
      const queries = [
        ...new Map(
          rawQueries
            .filter((query): query is string => typeof query === "string")
            .map((query) => query.trim())
            .filter(Boolean)
            .map((query) => [query.toLocaleLowerCase(), query]),
        ).values(),
      ];
      if (queries.length < 1 || queries.length > 8) {
        throw new BadRequestException("Setiap platform harus memiliki 1-8 query");
      }
      if (queries.some((query) => query.length < 2 || query.length > 300)) {
        throw new BadRequestException("Query platform harus memiliki 2-300 karakter");
      }
      normalized[platform as StartReportScrapingDto["platforms"][number]] = queries;
    }
    return normalized;
  }

  private uniqueJobReferences(
    jobs: ReportScrapingResultsDto["jobs"],
  ): ReportScrapingResultsDto["jobs"] {
    return [
      ...new Map(
        jobs.map((job) => [
          job.registryJobId,
          { ...job, query: job.query.trim().replace(/^#+/, "") },
        ]),
      ).values(),
    ];
  }

  private jobActor(input: Prisma.JsonValue): string {
    const value = this.jsonRecord(input);
    return typeof value?.actor === "string" ? value.actor : "unknown";
  }

  private analysisPosts(
    platform: string,
    query: string,
    value: unknown,
    kind: "search" | "comments" = "search",
    context = "",
  ): string[] {
    const posts: string[] = [];
    const seen = new Set<unknown>();
    const seenContent = new Set<string>();
    const captions = [
      "caption",
      "description",
      "text",
      "full_text",
      "rawContent",
      "title",
      "content",
    ];
    const authors = [
      "username",
      "author",
      "owner_username",
      "screen_name",
      "channelTitle",
      "display_name",
    ];
    const metricFields = [
      "like_count",
      "likes",
      "likes_count",
      "comment_count",
      "comments_count",
      "view_count",
      "views",
      "play_count",
      "share_count",
      "retweet_count",
    ];

    const visit = (candidate: unknown, depth: number) => {
      if (depth > 9 || candidate === null || seen.has(candidate)) return;
      if (Array.isArray(candidate)) {
        seen.add(candidate);
        candidate.forEach((item) => visit(item, depth + 1));
        return;
      }
      const record = this.jsonRecord(candidate);
      if (!record) return;
      seen.add(candidate);
      const captionField = captions.find(
        (field) => typeof record[field] === "string" && (record[field] as string).trim().length > 0,
      );
      if (captionField) {
        const content = String(record[captionField]).trim();
        if (!this.isAnalysisContentRelevant(content, context)) {
          Object.values(record).forEach((nested) => {
            if (typeof nested === "object" && nested !== null) visit(nested, depth + 1);
          });
          return;
        }
        const sourceUrl = ["url", "post_url", "video_url", "tweet_url", "permalink", "source_url"]
          .map((field) => record[field])
          .find((field): field is string => typeof field === "string" && field.trim().length > 0);
        const normalizedCaption = String(record[captionField]).trim().toLocaleLowerCase();
        const contentKey = sourceUrl
          ? sourceUrl
              .trim()
              .replace(/[?#].*$/, "")
              .replace(/\/+$/, "")
              .toLocaleLowerCase()
          : `${platform}|${normalizedCaption}`;
        if (seenContent.has(contentKey)) {
          Object.values(record).forEach((nested) => {
            if (typeof nested === "object" && nested !== null) {
              visit(nested, depth + 1);
            }
          });
          return;
        }
        seenContent.add(contentKey);
        const authorField = authors.find(
          (field) =>
            typeof record[field] === "string" && (record[field] as string).trim().length > 0,
        );
        const metrics = metricFields
          .filter((field) => typeof record[field] === "number" || typeof record[field] === "string")
          .map((field) => `${field}=${String(record[field])}`)
          .join(", ");
        posts.push(
          [
            `[${
              kind === "comments"
                ? "SOCIAL_COMMENT"
                : platform === "news"
                  ? "NEWS_ARTICLE"
                  : "SOCIAL_POST"
            } | platform=${platform} | query=${query}]`,
            authorField ? `author=${String(record[authorField])}` : "",
            sourceUrl ? `sourceUrl=${sourceUrl}` : "",
            `${platform === "news" ? "article" : kind === "comments" ? "text" : "caption"}=${String(
              record[captionField],
            ).slice(0, 1200)}`,
            metrics,
          ]
            .filter(Boolean)
            .join(" | "),
        );
      }
      Object.values(record).forEach((nested) => {
        if (typeof nested === "object" && nested !== null) {
          visit(nested, depth + 1);
        }
      });
    };

    visit(value, 0);
    return [...new Set(posts)];
  }

  private postTargets(
    value: unknown,
  ): Array<{ url: string; engagement: number; commentCount: number }> {
    const targets: Array<{ url: string; engagement: number; commentCount: number }> = [];
    const seen = new Set<unknown>();
    const linkFields = ["url", "post_url", "video_url", "tweet_url", "permalink", "webVideoUrl"];
    const metricFields = [
      "like_count",
      "likes",
      "likes_count",
      "comment_count",
      "comments_count",
      "reply_count",
      "replyCount",
      "view_count",
      "views",
      "play_count",
      "retweet_count",
    ];
    const visit = (candidate: unknown, depth: number) => {
      if (depth > 9 || candidate === null || seen.has(candidate)) return;
      if (Array.isArray(candidate)) {
        seen.add(candidate);
        candidate.forEach((item) => visit(item, depth + 1));
        return;
      }
      const record = this.jsonRecord(candidate);
      if (!record) return;
      seen.add(candidate);
      const url = linkFields
        .map((field) => record[field])
        .find((field): field is string => typeof field === "string" && /^https?:\/\//i.test(field));
      if (url) {
        const stats = this.jsonRecord(record.stats);
        const metricValue = (field: string) => record[field] ?? stats?.[field];
        const engagement = metricFields.reduce((total, field) => {
          const numeric = Number(metricValue(field));
          return total + (Number.isFinite(numeric) ? numeric : 0);
        }, 0);
        const commentCount = ["comment_count", "comments_count", "reply_count", "replyCount"]
          .map((field) => Number(metricValue(field)))
          .find((numeric) => Number.isFinite(numeric));
        targets.push({ url, engagement, commentCount: commentCount ?? 0 });
      }
      Object.values(record).forEach((nested) => visit(nested, depth + 1));
    };
    visit(value, 0);
    return targets;
  }

  private commentPostMetadata(
    value: unknown,
    parentPostUrl?: string,
  ): { author: string; caption: string; imageUrl: string } | null {
    const targetUrl = this.normalizedSourceUrl(parentPostUrl ?? "");
    if (!targetUrl) return null;

    let match: Record<string, unknown> | null = null;
    const seen = new Set<unknown>();
    const linkFields = [
      "url",
      "postUrl",
      "post_url",
      "video_url",
      "tweet_url",
      "permalink",
      "webVideoUrl",
    ];
    const visit = (candidate: unknown, depth: number) => {
      if (match || depth > 10 || candidate === null || seen.has(candidate)) return;
      if (Array.isArray(candidate)) {
        seen.add(candidate);
        candidate.forEach((item) => visit(item, depth + 1));
        return;
      }
      const record = this.jsonRecord(candidate);
      if (!record) return;
      seen.add(candidate);
      const url = linkFields
        .map((field) => record[field])
        .find((field): field is string => typeof field === "string" && field.trim().length > 0);
      if (url && this.normalizedSourceUrl(url) === targetUrl) {
        match = record;
        return;
      }
      Object.values(record).forEach((nested) => {
        if (typeof nested === "object" && nested !== null) visit(nested, depth + 1);
      });
    };
    visit(value, 0);
    if (!match) return null;

    return {
      author: this.recordString(match, ["owner", "author", "user", "username", "account", "name"]),
      caption: this.recordString(match, ["caption", "description", "text", "content", "title"]),
      imageUrl: this.recordImage(match),
    };
  }

  private isSocialPostUrl(platform: string, value: string): boolean {
    try {
      const url = new URL(value);
      const hostname = url.hostname.toLocaleLowerCase();
      const pathname = url.pathname.toLocaleLowerCase();
      if (platform === "instagram") {
        return hostname.includes("instagram") && /^\/(?:p|reel|tv)\//.test(pathname);
      }
      if (platform === "tiktok") {
        return (
          hostname.includes("tiktok") &&
          (pathname.includes("/video/") || hostname.startsWith("vm."))
        );
      }
      if (platform === "twitter") {
        return (
          (hostname.includes("twitter") || hostname === "x.com" || hostname.endsWith(".x.com")) &&
          pathname.includes("/status/")
        );
      }
      return false;
    } catch {
      return false;
    }
  }

  private recordString(record: Record<string, unknown>, fields: string[]): string {
    for (const field of fields) {
      const value = record[field];
      if (typeof value === "string" && value.trim()) return value.trim();
      const nested = this.jsonRecord(value);
      if (!nested) continue;
      for (const nestedField of ["username", "screen_name", "display_name", "name"]) {
        const nestedValue = nested[nestedField];
        if (typeof nestedValue === "string" && nestedValue.trim()) return nestedValue.trim();
      }
    }
    return "";
  }

  private recordImage(record: Record<string, unknown>, depth = 0): string {
    if (depth > 6) return "";
    for (const field of [
      "thumbnail_url",
      "thumbnailUrl",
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
      "photo_url",
    ]) {
      const value = record[field];
      if (typeof value === "string" && /^https?:\/\//i.test(value)) return value;
    }
    for (const field of [
      "media",
      "image",
      "images",
      "photos",
      "video",
      "videos",
      "image_versions2",
      "candidates",
      "thumbnail",
    ]) {
      const value = record[field];
      if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === "string" && /^https?:\/\//i.test(item)) return item;
          const nested = this.jsonRecord(item);
          if (!nested) continue;
          const image = this.recordImage(nested, depth + 1);
          if (image) return image;
        }
        continue;
      }
      const nested = this.jsonRecord(value);
      if (!nested) continue;
      const image = this.recordImage(nested, depth + 1);
      if (image) return image;
    }
    if (depth > 0) {
      const url = record.url;
      if (typeof url === "string" && /^https?:\/\//i.test(url)) return url;
    }
    return "";
  }

  private normalizedSourceUrl(value: string): string {
    return value
      .trim()
      .replace(/[?#].*$/, "")
      .replace(/\/+$/, "")
      .toLocaleLowerCase();
  }

  private commentTimestamp(value: unknown): number {
    if (typeof value !== "string" || !value.trim()) return Number.NEGATIVE_INFINITY;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
  }

  private topComments(value: unknown): Array<Record<string, unknown>> {
    const comments: Array<Record<string, unknown>> = [];
    const seenObjects = new Set<unknown>();
    const seenComments = new Set<string>();
    const textFields = ["text", "comment", "content", "body", "full_text"];
    const likeFields = ["like_count", "likes", "likes_count", "digg_count", "favorite_count"];
    const replyFields = ["reply_count", "replies_count", "child_comment_count"];
    const authorFields = ["username", "author", "screen_name", "display_name", "nickname"];
    const commentCollectionFields = new Set([
      "comments",
      "replies",
      "top_liked_comments",
      "top_5_liked_comments",
      "top_comments",
    ]);

    const commentAuthor = (record: Record<string, unknown>): string => {
      for (const field of authorFields) {
        const value = record[field];
        if (typeof value === "string" && value.trim()) return value.trim();
        const nested = this.jsonRecord(value);
        if (!nested) continue;
        for (const nestedField of ["username", "screen_name", "display_name", "nickname", "name"]) {
          const nestedValue = nested[nestedField];
          if (typeof nestedValue === "string" && nestedValue.trim()) return nestedValue.trim();
        }
      }
      return "unknown";
    };

    const collectComment = (record: Record<string, unknown>) => {
      const comment = textFields
        .map((field) => record[field])
        .find((field): field is string => typeof field === "string" && field.trim().length > 0);
      if (!comment) return;
      const likes =
        likeFields
          .map((field) => Number(record[field] ?? this.jsonRecord(record.stats)?.[field]))
          .find((field) => Number.isFinite(field)) ?? 0;
      const replies =
        replyFields
          .map((field) => Number(record[field] ?? this.jsonRecord(record.stats)?.[field]))
          .find((field) => Number.isFinite(field)) ?? 0;
      const createdValue = record.created_at ?? record.create_time ?? record.timestamp;
      const author = commentAuthor(record);
      const commentId = String(
        record.id ??
          record.comment_id ??
          record.commentId ??
          record.cid ??
          record.reply_tweet_id ??
          record.externalId ??
          "",
      ).trim();
      const key = commentId
        ? `id:${commentId}`
        : `${author.toLocaleLowerCase()}|${comment.trim().toLocaleLowerCase()}|${String(createdValue ?? "")}`;
      if (seenComments.has(key)) return;
      seenComments.add(key);
      comments.push({
        author,
        text: comment.trim(),
        likes,
        replies,
        ...(commentId ? { id: commentId } : {}),
        verified: record.is_verified === true || record.verified === true,
        creator_reply: record.is_creator_reply === true || record.creator_reply === true,
        ...(createdValue !== undefined ? { created_at: createdValue } : {}),
      });
    };

    let foundCollection = false;
    const visit = (candidate: unknown, depth: number, insideCollection = false) => {
      if (depth > 10 || candidate === null || seenObjects.has(candidate)) return;
      if (Array.isArray(candidate)) {
        seenObjects.add(candidate);
        candidate.forEach((item) => visit(item, depth + 1, insideCollection));
        return;
      }
      const record = this.jsonRecord(candidate);
      if (!record) return;
      seenObjects.add(candidate);
      if (insideCollection) collectComment(record);
      Object.entries(record).forEach(([field, nested]) => {
        const isCommentCollection = commentCollectionFields.has(field);
        if (isCommentCollection) foundCollection = true;
        if (typeof nested === "object" && nested !== null) {
          visit(nested, depth + 1, insideCollection || isCommentCollection);
        }
      });
    };
    visit(value, 0);
    if (!foundCollection && comments.length === 0) {
      seenObjects.clear();
      visit(value, 0, true);
    }
    return selectComments(comments, {
      strategy: "top_engagement",
      maxCandidates: COMMENT_CANDIDATE_LIMIT,
      selectedLimit: 10,
    }).selected.map((comment) => ({
      author: comment.author,
      text: comment.text,
      likes: comment.likes,
    }));
  }

  private balancedAnalysisPosts(
    items: Array<{
      platform: string;
      query: string;
      result: unknown;
      kind?: "search" | "comments";
      parentPostUrl?: string;
    }>,
    context = "",
  ): string[] {
    const commentsByPost = new Map<
      string,
      { platform: string; sourceUrl: string; comments: Array<Record<string, unknown>> }
    >();
    const socialGroups: string[][] = [];
    const newsGroups: string[][] = [];
    const acceptedSocialPostUrls = new Set<string>();
    const knownSocialPostUrls = new Set<string>();
    const coverage = new Map<
      string,
      { posts: number; articles: number; commentGroups: number; comments: number }
    >();
    const platformCoverage = (platform: string) => {
      const current = coverage.get(platform) ?? {
        posts: 0,
        articles: 0,
        commentGroups: 0,
        comments: 0,
      };
      coverage.set(platform, current);
      return current;
    };

    // Keep the authoritative coverage manifest aligned with every requested platform,
    // including a platform that returned no usable records in this execution.
    for (const item of items) platformCoverage(item.platform);

    for (const item of items) {
      try {
        if (item.kind === "comments") {
          const sourceUrl = item.parentPostUrl ?? "";
          const key = `${item.platform}|${sourceUrl}`;
          const current = commentsByPost.get(key)?.comments ?? [];
          const comments = this.topComments(item.result).map((comment) => ({
            ...comment,
            sourceUrl,
          }));
          commentsByPost.set(key, {
            platform: item.platform,
            sourceUrl,
            comments: [...current, ...comments],
          });
          continue;
        }
        const entries = this.analysisPosts(
          item.platform,
          item.query,
          item.result,
          "search",
          context,
        );
        const platform = platformCoverage(item.platform);
        if (item.platform === "news") {
          platform.articles += entries.length;
          newsGroups.push(entries);
        } else {
          for (const target of this.postTargets(item.result)) {
            knownSocialPostUrls.add(this.normalizedSourceUrl(target.url));
          }
          platform.posts += entries.length;
          for (const entry of entries) {
            const sourceUrl = entry.match(/\bsourceUrl=([^|]+)/)?.[1]?.trim();
            if (sourceUrl) acceptedSocialPostUrls.add(this.normalizedSourceUrl(sourceUrl));
          }
          socialGroups.push(entries);
        }
      } catch {
        // A malformed completed job must not invalidate other usable sources.
      }
    }

    const commentGroups = [...commentsByPost.values()]
      .map(({ platform, sourceUrl, comments: values }) => {
        const normalizedSource = this.normalizedSourceUrl(sourceUrl);
        if (
          normalizedSource &&
          knownSocialPostUrls.has(normalizedSource) &&
          !acceptedSocialPostUrls.has(normalizedSource)
        ) {
          return null;
        }
        const unique = [
          ...new Map(
            values.map((comment) => [
              `${String(comment.author).toLocaleLowerCase()}|${String(comment.text).toLocaleLowerCase()}`,
              comment,
            ]),
          ).values(),
        ]
          .sort(
            (left, right) =>
              Number(right.likes ?? 0) - Number(left.likes ?? 0) ||
              Number(right.replies ?? 0) - Number(left.replies ?? 0) ||
              this.commentTimestamp(right.postedAt) - this.commentTimestamp(left.postedAt) ||
              String(left.externalId ?? "").localeCompare(String(right.externalId ?? "")),
          )
          .slice(0, FINAL_TOP_COMMENT_LIMIT);
        if (unique.length === 0) return null;
        const platformStats = platformCoverage(platform);
        platformStats.commentGroups += 1;
        platformStats.comments += unique.length;
        return {
          platform,
          lines: [
            `[SOCIAL_POST_COMMENT_GROUP | platform=${platform} | sourceUrl=${sourceUrl} | commentCount=${unique.length}]`,
            ...unique.map(
              (comment, index) =>
                `[SOCIAL_COMMENT | platform=${platform} | postRank=${index + 1} | likes=${Number(comment.likes ?? 0)} | sourceUrl=${String(comment.sourceUrl ?? "")}] author=${String(comment.author ?? "unknown")} | text=${String(comment.text ?? "").slice(0, 1200)}`,
            ),
          ],
        };
      })
      .filter(
        (
          group,
        ): group is {
          platform: string;
          lines: string[];
        } => Boolean(group),
      );

    const balancedCommentBlocks: string[] = [];
    const commentPlatforms = [...new Set(commentGroups.map((group) => group.platform))].sort();
    const groupsByPlatform = new Map(
      commentPlatforms.map((platform) => [
        platform,
        commentGroups.filter((group) => group.platform === platform),
      ]),
    );
    const longestCommentPlatform = Math.max(
      ...[...groupsByPlatform.values()].map((groups) => groups.length),
      0,
    );
    for (let index = 0; index < longestCommentPlatform; index += 1) {
      for (const platform of commentPlatforms) {
        const group = groupsByPlatform.get(platform)?.[index];
        if (group) balancedCommentBlocks.push(group.lines.join("\n"));
      }
    }

    const interleave = (groups: string[][], limit: number): string[] => {
      const balanced: string[] = [];
      const longest = Math.max(...groups.map((group) => group.length), 0);
      for (let index = 0; index < longest && balanced.length < limit; index += 1) {
        for (const group of groups) {
          const entry = group[index];
          if (entry) balanced.push(entry);
          if (balanced.length >= limit) break;
        }
      }
      return balanced;
    };

    const platformOrder = ["instagram", "tiktok", "twitter", "news"];
    const coverageManifest = [...coverage.entries()]
      .sort(
        ([left], [right]) =>
          (platformOrder.indexOf(left) < 0 ? platformOrder.length : platformOrder.indexOf(left)) -
          (platformOrder.indexOf(right) < 0 ? platformOrder.length : platformOrder.indexOf(right)),
      )
      .map(
        ([platform, counts]) =>
          `[SOURCE_COVERAGE | platform=${platform} | posts=${counts.posts} | articles=${counts.articles} | commentGroups=${counts.commentGroups} | comments=${counts.comments}]`,
      );

    return [
      "=== SOURCE COVERAGE MANIFEST (AUTHORITATIVE) ===",
      ...coverageManifest,
      "=== SOURCE MATERIAL BY PLATFORM (COMMENTS ARE MAX 10 PER POST) ===",
      ...interleave(
        [balancedCommentBlocks, interleave(socialGroups, 80), interleave(newsGroups, 40)],
        240,
      ),
    ].filter((entry, index, all) => all.indexOf(entry) === index);
  }

  private isAnalysisContentRelevant(content: string, context: string): boolean {
    const normalizedContent = content
      .normalize("NFKD")
      .toLocaleLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    const normalizedContext = context
      .normalize("NFKD")
      .toLocaleLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!normalizedContent || !normalizedContext) return true;

    const mbgFoodContext =
      /\bmbg\b/.test(normalizedContext) &&
      /\b(makan|makanan|bergizi|gizi|bgn|sekolah|siswa|sppg|dapur)\b/.test(normalizedContext);
    if (mbgFoodContext) {
      const foodSignals =
        /\b(makan(?:an)? bergizi gratis|program mbg|badan gizi nasional|bgn|sppg|dapur|menu|gizi|makanan|sekolah|siswa)\b/;
      const entertainmentSignals =
        /\b(boyband|girlband|idol|k[\s-]?pop|musik|lagu|album|konser|fandom|member|debut|comeback)\b/;
      if (entertainmentSignals.test(normalizedContent) && !foodSignals.test(normalizedContent)) {
        return false;
      }
    }

    return true;
  }

  private analysisSourceCount(entries: string[]): number {
    return entries.reduce(
      (total, entry) =>
        total + (entry.match(/^\[(?:SOCIAL_COMMENT|SOCIAL_POST|NEWS_ARTICLE)\b/gm)?.length ?? 0),
      0,
    );
  }

  private jsonRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  private errorMessage(error: unknown): string {
    if (error instanceof Error && error.message.trim()) return error.message.trim();
    if (typeof error === "string" && error.trim()) return error.trim();
    return "format output engine tidak dikenal";
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  private commentQueueDelay(platform: string, queuedCount: number): Promise<void> {
    const numberFromEnv = (name: string, fallback: number) => {
      const value = Number(process.env[name] ?? fallback);
      return Number.isFinite(value) ? Math.max(0, value) : fallback;
    };
    const batchSize = Math.max(1, Math.trunc(numberFromEnv("COMMENT_QUEUE_BATCH_SIZE", 4)));
    const baseGap =
      platform === "twitter"
        ? numberFromEnv("COMMENT_QUEUE_TWITTER_GAP_MS", 250)
        : numberFromEnv("COMMENT_QUEUE_SOCIAL_GAP_MS", 450);
    const cooldown =
      queuedCount % batchSize === 0
        ? numberFromEnv(
            platform === "twitter"
              ? "COMMENT_QUEUE_TWITTER_COOLDOWN_MS"
              : "COMMENT_QUEUE_SOCIAL_COOLDOWN_MS",
            platform === "twitter" ? 900 : 1_800,
          )
        : 0;
    return this.delay(baseGap + cooldown);
  }

  private statusPollConcurrency(): number {
    const configured = Number(process.env.REPORT_STATUS_POLL_CONCURRENCY ?? 6);
    return Number.isInteger(configured) && configured > 0 ? Math.min(configured, 32) : 12;
  }

  private assertMutable(status: ReportStatus) {
    if (status === ReportStatus.PUBLISHED || status === ReportStatus.ARCHIVED) {
      throw new ConflictException("Published or archived reports are immutable");
    }
  }

  private async requireExisting(workspaceId: string, id: string) {
    const report = await this.repository.findById(workspaceId, id);
    if (!report) throw new NotFoundException("Report not found");
    return report;
  }

  private record(workspaceId: string, userId: string, action: string, resourceId: string) {
    return this.audit.record({
      workspaceId,
      userId,
      action,
      resource: "report",
      resourceId,
    });
  }
}
