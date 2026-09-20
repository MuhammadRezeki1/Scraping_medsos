import { Injectable, Logger, Optional } from "@nestjs/common";
import { JobStatus, RetrievalLayer, SchedulerStatus, type Prisma } from "@prisma/client";
import type { SourcePlatform } from "@sios/engine-contracts";
import {
  engineResultMatchStatus,
  engineResultRecords,
  normalizeEngineResult,
  rankGeneralSearchCandidatesWithDiagnostics,
} from "../engine/engine-result-normalizer";
import { EngineService } from "../engine/engine.service";
import { classifyEngineFailure } from "../engine/engine-failure";
import {
  buildDynamicEntityProfile,
  normalizeEntityText,
  scoreDynamicEntityCandidate,
} from "../engine/dynamic-entity-matcher";
import { normalizePlatformSearchQuery } from "../engine/engine-search-query";
import { resolveEvidenceQuery } from "../engine/evidence-query-resolution";
import type { ScrapingJobReferenceDto } from "../report/dto/report.dto";
import {
  COMMENT_CANDIDATE_LIMIT,
  FINAL_TOP_COMMENT_LIMIT,
  MAX_TOP_COMMENT_LIMIT,
  selectComments,
  type CommentSelectionStrategy,
} from "../report/comment-selection";
import { ReportService } from "../report/report.service";
import { ReportAiService } from "../report/report-ai.service";
import { PrismaService } from "../../database/prisma.service";
import { AdaptiveReliabilityService } from "../adaptive-reliability/adaptive-reliability.service";
import { redistributeAdaptiveTarget } from "../adaptive-reliability/adaptive-planner";
import { SchedulerRepository } from "./scheduler.repository";
import {
  matchesSchedulerQuery,
  schedulerExpandedQueries,
  schedulerQueryTerms,
  type SchedulerQueryMode,
} from "./scheduler-query";
import { schedulerDisplayFilterWhere } from "./scheduler-display-filter";

const GENERAL_CANDIDATE_SAFE_LIMIT = 500;
const SCHEDULER_MIN_COMMENT_CANDIDATES = 50;
export const SCHEDULER_UNIQUE_CANDIDATE_TARGET = 300;
export const TIKTOK_SCHEDULER_CANDIDATE_LIMIT = 50;
const SCHEDULER_EXCLUDED_ID_LIMIT = 1_000;
// A new keyword-platform pair gets one primary acquisition plus two recovery
// passes. A pair with historical Dataset Center posts gets one primary plus
// one recovery even when its current date window is empty or insufficient.
const SCHEDULER_NEW_KEYWORD_RECOVERY_ROUNDS = 2;
const SCHEDULER_EXISTING_KEYWORD_RECOVERY_ROUNDS = 1;
const DEFAULT_INTER_KEYWORD_COOLDOWN_MIN_MS = 60_000;
const DEFAULT_INTER_KEYWORD_COOLDOWN_MAX_MS = 120_000;
const TWITTER_GENERAL_INITIAL_POOL = 300;
const TWITTER_GENERAL_EXPANSION_BATCH = 50;
const TWITTER_GENERAL_MAX_POOL = 350;
const TWITTER_GENERAL_ENGAGEMENT_COVERAGE_RATIO = 0.7;
const TWITTER_GENERAL_MATERIAL_IMPROVEMENT_SCORE = 5;
const MAX_INLINE_SCHEDULER_RETRY_MS = 120_000;
const SCHEDULER_ACQUISITION_WAVES: ReadonlyArray<ReadonlyArray<SourcePlatform>> = [
  ["instagram", "news"],
  ["tiktok", "twitter"],
];
const SCHEDULER_ENGINE_DATE_FILTER_KEYS = new Set([
  "date_from",
  "date_to",
  "dateFrom",
  "dateTo",
  "lookback_days",
  "lookbackDays",
  "days",
  "since",
  "until",
  "watermark_from",
  "watermarkFrom",
  "start_date",
  "end_date",
  "startDate",
  "endDate",
]);

export function schedulerInlineRetryDelayMs(
  reliabilityDelayMs: number,
  providerCooldownMs: number,
): number | null {
  const requested = Math.max(0, reliabilityDelayMs, providerCooldownMs);
  return requested > MAX_INLINE_SCHEDULER_RETRY_MS ? null : requested;
}

export function schedulerInterKeywordCooldownMs(
  randomValue = Math.random(),
  configuredMinimumMs = DEFAULT_INTER_KEYWORD_COOLDOWN_MIN_MS,
  configuredMaximumMs = DEFAULT_INTER_KEYWORD_COOLDOWN_MAX_MS,
): number {
  const parsedMinimum = Number(configuredMinimumMs);
  const parsedMaximum = Number(configuredMaximumMs);
  const minimum = Number.isFinite(parsedMinimum)
    ? Math.max(0, Math.trunc(parsedMinimum))
    : DEFAULT_INTER_KEYWORD_COOLDOWN_MIN_MS;
  const maximum = Number.isFinite(parsedMaximum)
    ? Math.max(0, Math.trunc(parsedMaximum))
    : DEFAULT_INTER_KEYWORD_COOLDOWN_MAX_MS;
  const lowerBound = Math.min(minimum, maximum);
  const upperBound = Math.max(minimum, maximum);
  const normalizedRandom = Number.isFinite(randomValue) ? Math.min(1, Math.max(0, randomValue)) : 0;

  return Math.min(
    upperBound,
    lowerBound + Math.floor(normalizedRandom * (upperBound - lowerBound + 1)),
  );
}

export function schedulerRequiresInterKeywordCooldown(
  queryMode: SchedulerQueryMode,
  hasNextQuery: boolean,
): boolean {
  return queryMode === "separate" && hasNextQuery;
}

export function commentFailureStopsPlatform(message: string | null | undefined): boolean {
  const failure = classifyEngineFailure(String(message ?? ""));
  if (failure?.code !== "rate_limited" && failure?.code !== "session_required") return false;
  return /(?:semua|seluruh)\s+(?:lane|session|sesi)|all\s+(?:lanes|sessions)|session\s+\w*\s*aktif\s+tidak\s+tersedia|session\s+\w*\s*terverifikasi\s+tidak\s+cukup|no\s+active\s+account|provider[_\s-]?cooldown\s+aktif|(?:reply|search)\s+queue\s+is\s+locked/i.test(
    String(message ?? ""),
  );
}

export function schedulerAdaptiveRecoveryRounds(keywordAlreadyQueued: boolean): number {
  return keywordAlreadyQueued
    ? SCHEDULER_EXISTING_KEYWORD_RECOVERY_ROUNDS
    : SCHEDULER_NEW_KEYWORD_RECOVERY_ROUNDS;
}

export function instagramGeneralCandidatePoolLimit(target: number): number {
  const requested = Math.max(1, Math.min(50, Math.trunc(Number(target) || 1)));
  if (requested <= 10) return requested * 10;
  return Math.min(300, 100 + Math.ceil((requested - 10) / 10) * 50);
}

/**
 * Scheduler collection is deliberately larger than the requested display
 * target.  The display target (1..50) is applied after Dataset Center date,
 * query and engagement selection; this pool is the raw harvest budget per
 * keyword and platform.  It is a total budget for the platform, not a budget
 * multiplied by the number of browser sessions used by the engine.
 */
export function schedulerCandidatePoolLimit(_target: number, platform?: SourcePlatform): number {
  if (platform === "tiktok") return TIKTOK_SCHEDULER_CANDIDATE_LIMIT;
  if (platform === "instagram" || platform === "twitter") {
    return SCHEDULER_UNIQUE_CANDIDATE_TARGET;
  }
  // News needs the same acquisition effort for a small display request as it
  // does for 50 results. Final output is still capped by targetPerPlatform.
  return 350;
}

function schedulerUniqueCandidateTarget(platform: SourcePlatform): number {
  return platform === "tiktok"
    ? TIKTOK_SCHEDULER_CANDIDATE_LIMIT
    : SCHEDULER_UNIQUE_CANDIDATE_TARGET;
}

export function twitterGeneralCandidatePoolLimit(round: number): number {
  const safeRound = Math.max(1, Math.trunc(Number(round) || 1));
  return Math.min(
    TWITTER_GENERAL_MAX_POOL,
    TWITTER_GENERAL_INITIAL_POOL + (safeRound - 1) * TWITTER_GENERAL_EXPANSION_BATCH,
  );
}

export function twitterGeneralQualityBufferTarget(target: number): number {
  const requested = Math.max(1, Math.min(50, Math.trunc(Number(target) || 1)));
  return Math.min(50, Math.max(requested, Math.ceil(requested * 1.5)));
}

export interface TwitterGeneralExpansionDecisionInput {
  requested: number;
  preferredCandidateCount: number;
  engagementABCount: number;
  currentCutoffScore: number | null;
  bestNewCandidateScore: number | null;
  currentPool: number;
}

export function twitterGeneralExpansionDecision(input: TwitterGeneralExpansionDecisionInput): {
  shouldStop: boolean;
  forceContinue: boolean;
  reason:
    | "maximum_pool_reached"
    | "diminishing_returns"
    | "material_improvement_found"
    | "insufficient_engagement_coverage"
    | "insufficient_quality_candidates";
  qualityBufferReached: boolean;
  engagementCoverageReached: boolean;
  materialImprovement: boolean;
} {
  const requested = Math.max(1, Math.min(50, Math.trunc(Number(input.requested) || 1)));
  const qualityBufferReached =
    input.preferredCandidateCount >= twitterGeneralQualityBufferTarget(requested);
  const engagementCoverageReached =
    input.engagementABCount >=
    Math.max(1, Math.ceil(requested * TWITTER_GENERAL_ENGAGEMENT_COVERAGE_RATIO));
  const materialImprovement =
    input.currentCutoffScore !== null &&
    input.bestNewCandidateScore !== null &&
    input.bestNewCandidateScore >=
      input.currentCutoffScore + TWITTER_GENERAL_MATERIAL_IMPROVEMENT_SCORE;
  if (input.currentPool >= TWITTER_GENERAL_MAX_POOL) {
    return {
      shouldStop: true,
      forceContinue: false,
      reason: "maximum_pool_reached",
      qualityBufferReached,
      engagementCoverageReached,
      materialImprovement,
    };
  }
  if (materialImprovement) {
    return {
      shouldStop: false,
      forceContinue: true,
      reason: "material_improvement_found",
      qualityBufferReached,
      engagementCoverageReached,
      materialImprovement,
    };
  }
  if (!qualityBufferReached) {
    return {
      shouldStop: false,
      forceContinue: true,
      reason: "insufficient_quality_candidates",
      qualityBufferReached,
      engagementCoverageReached,
      materialImprovement,
    };
  }
  if (!engagementCoverageReached) {
    return {
      shouldStop: false,
      forceContinue: true,
      reason: "insufficient_engagement_coverage",
      qualityBufferReached,
      engagementCoverageReached,
      materialImprovement,
    };
  }
  return {
    shouldStop: true,
    forceContinue: false,
    reason: "diminishing_returns",
    qualityBufferReached,
    engagementCoverageReached,
    materialImprovement,
  };
}

export function adaptiveGeneralCandidatePoolLimit(
  target: number,
  platform: SourcePlatform,
  params: Record<string, unknown> = {},
): number {
  const requested = Math.max(1, Math.min(50, Math.trunc(Number(target) || 1)));
  if (platform === "instagram") return instagramGeneralCandidatePoolLimit(requested);
  let baseline =
    requested <= 5
      ? Math.max(20, requested * 4)
      : requested <= 10
        ? Math.max(40, requested * 5)
        : requested <= 20
          ? Math.max(60, requested * 5)
          : Math.max(100, requested * 4);
  const query = String(
    params.schedule_query ??
      params.keyword ??
      params.hashtag ??
      params.query ??
      params.target ??
      "",
  )
    .trim()
    .replace(/^#+/, "");
  const queryTokens = normalizeEntityText(query).split(/\s+/).filter(Boolean).length;
  const dateRangeDays = Number(params.lookback_days ?? params.days);
  const availableMetrics = Array.isArray(params.available_metrics)
    ? params.available_metrics.map(String).filter(Boolean)
    : [];
  const complexityFactor = queryTokens >= 4 ? 1.2 : queryTokens >= 2 ? 1.1 : 1;
  const scarcityFactor = Number.isFinite(dateRangeDays) && dateRangeDays <= 3 ? 1.2 : 1;
  const platformFactor = platform === "twitter" && requested <= 5 ? 1.1 : 1;
  const metricAvailabilityFactor =
    availableMetrics.length > 0 && availableMetrics.length < 2 ? 1.1 : 1;
  baseline = Math.round(
    baseline * complexityFactor * scarcityFactor * platformFactor * metricAvailabilityFactor,
  );
  return Math.min(GENERAL_CANDIDATE_SAFE_LIMIT, Math.max(requested, baseline));
}

interface SchedulerManagedJob {
  jobId: string;
  registryJobId: string;
  platform: string;
  actor: string;
  query: string;
  status: string;
  records: number;
  errorMessage?: string | null;
  matchStatus?: string | null;
  purpose?: "acquisition" | "metric_hydration";
}

interface ScheduledMetricHydrationResult {
  sources: Array<Record<string, unknown>>;
  jobs: SchedulerManagedJob[];
  attempted: Partial<Record<SourcePlatform, number>>;
  succeeded: Partial<Record<SourcePlatform, number>>;
  failed: Partial<Record<SourcePlatform, number>>;
}

interface ExistingEngineJob {
  id: string;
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
  hydration: ScheduledMetricHydrationResult;
}

interface SchedulerDedupeDiagnostic {
  target: number;
  qualifiedTarget: number;
  cached: number;
  new: number;
  duplicateSkipped: number;
  unique: number;
  qualified: number;
  stopReason: string | null;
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
  manualRun?: boolean;
  missionType?: "immediate" | "dataset_empty" | "scheduled" | "manual_refresh";
  missionPriority?: "CRITICAL" | "HIGH" | "NORMAL" | "LOW";
  queuePriority?: number;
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
    queryMode?: "single" | "all_terms" | "separate";
    relevanceMode?: "strict" | "broad";
    query?: string;
    queries?: string[];
    lookbackDays?: number;
    dateRangeMode?: "rolling" | "custom";
    dateFrom?: string;
    dateTo?: string;
    context?: string;
    requiredTermGroups?: string[][];
    excludedTerms?: string[];
    includeTopComments?: boolean;
    topCommentsLimit?: number;
    targetPerPlatform?: number;
    commentLimits?: Partial<Record<"instagram" | "tiktok" | "twitter", number>>;
    commentSelectionStrategy?:
      "representative" | "top_engagement" | "latest_activity" | "deep_investigation";
    displayFilters?: Partial<
      Record<
        SourcePlatform,
        { minLikes?: number; minComments?: number; minViews?: number; minShares?: number }
      >
    >;
    recurrenceMode?: "daily" | "weekly" | "monthly";
    scheduleWeekdays?: number[];
    scheduleMonthlyDay?: number;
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
  correlationId?: string;
  schedulerCreatedAt?: string;
  hasPriorExecutions?: boolean;
  databaseRecoveryAttempt?: number;
}

type SchedulerActorTask = NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>[number];

@Injectable()
export class SchedulerJobProcessor {
  private readonly logger = new Logger(SchedulerJobProcessor.name);

  constructor(
    private readonly repository: SchedulerRepository,
    private readonly engines: EngineService,
    private readonly reports: ReportService,
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly reliability?: AdaptiveReliabilityService,
    @Optional() private readonly reportAi?: ReportAiService,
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
    const correlationId = message.correlationId ?? `mission-${message.executionId}`;
    if (execution.status === JobStatus.QUEUED) {
      await this.repository.markRunning(
        message.workspaceId,
        message.schedulerId,
        message.executionId,
        message.queueId,
      );
    }

    const configuredPlatforms = this.configuredPlatforms(message);
    const desiredTargets = Object.fromEntries(
      configuredPlatforms.map((platform) => [
        platform,
        Math.max(1, Math.trunc(Number(message.configuration.targetPerPlatform ?? 1))) *
          Math.max(1, this.queries(message, []).length),
      ]),
    );
    let missionSucceeded: boolean | undefined;
    try {
      const selectionWindow = this.scheduledSourceDateBounds(message);
      // Publish the platform plan before Dataset Center preflight. A bootstrap or
      // incremental refresh can take minutes, and the UI must not invent 0/1
      // placeholders while that work is already running.
      await this.updateMissionProgress(
        message.workspaceId,
        message.executionId,
        {
          progress: 0,
          currentPlatform: null,
          currentTask: "Sinkronisasi Dataset Center",
          worker: "Dataset Center",
          commentPlan: {
            enabled:
              message.configuration.type === "engine_actor_group" &&
              message.configuration.includeTopComments === true,
            limits:
              message.configuration.type === "engine_actor_group"
                ? this.scheduledCommentLimits(message)
                : {},
          },
          selectionWindow: {
            dateFrom: this.wibDate(selectionWindow.from),
            dateTo: this.wibDate(selectionWindow.to),
            lookbackDays: this.scheduledSourceLookbackDays(message.configuration),
            dateRangeMode: message.configuration.dateRangeMode ?? "rolling",
          },
          updatedAt: new Date().toISOString(),
        },
        { desired: desiredTargets },
      );

      await this.reliability
        ?.trace({
          workspaceId: message.workspaceId,
          correlationId,
          executionId: message.executionId,
          event: "MISSION_RUNNING",
          status: "running",
          detail: { missionType: message.missionType, priority: message.missionPriority },
        })
        .catch(() => undefined);
      await this.reliability
        ?.worker(message.workspaceId, "busy", {
          currentTask: `Mission ${message.schedulerName ?? message.schedulerId}`,
        })
        .catch(() => undefined);

      // A manual/scheduled mission owns the platform lanes while it runs.
      // Any lower-priority automatic collector is cancelled first, preventing
      // duplicate keyword crawls and session contention during the mission.
      await this.preemptAutomaticCollectorJobs(message);

      const preloadedSources = this.prisma
        ? await this.datasetSourcesForSchedule(message, this.queries(message, [])).catch(() => [])
        : [];
      const preloadedCandidates = this.prisma
        ? await this.datasetCandidatePoolForSchedule(message, this.queries(message, [])).catch(
            () => [],
          )
        : [];
      const preloadedCounts = this.keywordPlatformCoverage(message, preloadedSources);
      await this.updateMissionProgress(message.workspaceId, message.executionId, {
        progress: preloadedCandidates.length > 0 ? 5 : 1,
        currentPlatform: null,
        currentTask:
          preloadedCandidates.length > 0
            ? `Dataset Center: ${preloadedCandidates.length} kandidat unik ditemukan`
            : "Dataset Center belum mencukupi; menyiapkan engine",
        worker: "Dataset Center",
        datasets: preloadedCounts,
        updatedAt: new Date().toISOString(),
      });
      await this.reliability
        ?.trace({
          workspaceId: message.workspaceId,
          correlationId,
          executionId: message.executionId,
          layer: RetrievalLayer.CACHE,
          event: "DATASET_PREFLIGHT",
          status: preloadedCandidates.length > 0 ? "completed" : "empty",
          detail: {
            records: preloadedSources.length,
            cachedCandidates: preloadedCandidates.length,
            counts: preloadedCounts,
          },
        })
        .catch(() => undefined);

      const outcome = await this.executeEngineJobs(
        message,
        execution.engineJobs,
        preloadedCounts,
        preloadedSources,
        preloadedCandidates,
      );
      const jobs = [...outcome.jobs];
      const acquisitionJobs = outcome.jobs.filter((job) => job.purpose !== "metric_hydration");
      const latestExecution = await this.repository.findExecution(
        message.workspaceId,
        message.executionId,
      );
      if (!latestExecution || latestExecution.status === JobStatus.CANCELLED) {
        return;
      }
      const failed = acquisitionJobs.filter((job) => job.status !== "completed");
      const completed = acquisitionJobs.filter((job) => job.status === "completed");
      const jobCounts = acquisitionJobs.reduce<Record<string, number>>((totals, job) => {
        if (job.records > 0) {
          totals[job.platform] = (totals[job.platform] ?? 0) + job.records;
        }
        return totals;
      }, {});
      const storedSources = this.prisma
        ? await this.datasetSourcesForSchedule(message, this.queries(message, jobs))
        : [];
      // Validate the same reconciled, per-keyword bounded source set that is
      // sent to the report. Dataset ingestion is asynchronous, so validating
      // only the persisted snapshot can incorrectly report News (or a second
      // keyword) as missing even though its engine job already completed.
      const validationReferences = completed
        .filter((job) => this.isReportPlatform(job.platform))
        .map((job) => ({
          platform: job.platform as "instagram" | "tiktok" | "twitter" | "news",
          registryJobId: job.registryJobId,
          query: job.query,
          kind: "search" as const,
        }));
      let selectionCandidates = [...storedSources];
      let reconciledSources = storedSources;
      if (validationReferences.length > 0) {
        const validationBatch = await this.reports
          .scrapingResults(message.workspaceId, { jobs: validationReferences })
          .catch(() => null);
        if (validationBatch) {
          selectionCandidates = this.mergeReportSources(
            this.extractSources(validationBatch.items, message.configuration.relevanceMode),
            storedSources,
          );
          reconciledSources = this.limitSourcesForSchedule(
            message,
            this.queries(message, jobs),
            selectionCandidates,
          );
        }
      }
      selectionCandidates = this.mergeReportSources(outcome.hydration.sources, selectionCandidates);
      const finalHydration = await this.hydrateScheduledMetrics(
        message,
        this.queries(message, acquisitionJobs),
        selectionCandidates,
        execution.engineJobs,
      );
      const hydration: ScheduledMetricHydrationResult = {
        sources: finalHydration.sources,
        jobs: [...outcome.hydration.jobs, ...finalHydration.jobs],
        attempted: this.mergePlatformCounters(
          outcome.hydration.attempted,
          finalHydration.attempted,
        ),
        succeeded: this.mergePlatformCounters(
          outcome.hydration.succeeded,
          finalHydration.succeeded,
        ),
        failed: this.mergePlatformCounters(outcome.hydration.failed, finalHydration.failed),
      };
      if (finalHydration.jobs.length > 0) {
        jobs.push(...finalHydration.jobs);
        selectionCandidates = finalHydration.sources;
        reconciledSources = this.limitSourcesForSchedule(
          message,
          this.queries(message, acquisitionJobs),
          selectionCandidates,
        );
      }
      const counts =
        reconciledSources.length > 0
          ? this.keywordPlatformCoverage(message, reconciledSources)
          : jobCounts;
      const configuredTarget = this.missionValidationTargetPerPlatform(message);
      const validation = this.reliability
        ? await this.reliability.validateAndRecord(
            message.workspaceId,
            message.executionId,
            counts,
            configuredTarget,
            startedAt,
            new Date(message.queuedAt),
            Math.max(
              0,
              jobs.length - new Set(jobs.map((job) => `${job.platform}|${job.query}`)).size,
            ),
          )
        : {
            status: failed.length === 0 ? ("VALID" as const) : ("INVALID" as const),
            reasons: failed.map((job) => `${job.platform}:${job.errorMessage ?? job.status}`),
          };
      if (storedSources.length === 0 && jobs.every((job) => job.records <= 0)) {
        throw new Error(
          failed
            .map((job) => `${job.platform}:${job.status} ${job.errorMessage ?? "without result"}`)
            .join("; "),
        );
      }
      if (validation.status === "INVALID") {
        throw new Error(`Dataset validation gagal: ${validation.reasons.join("; ")}`);
      }
      // Dataset validation persists its own progress payload. Re-attach the
      // selected source snapshot immediately afterward so active execution
      // details remain complete throughout the report stage as well.
      await this.updateMissionProgress(message.workspaceId, message.executionId, {
        datasets: counts,
        selectedSources: this.selectedSourceSnapshot(reconciledSources),
        updatedAt: new Date().toISOString(),
      });
      const operationalFailedJobs =
        failed.length + this.scheduledCommentFailureCount(latestExecution.engineJobs);
      // Manual and recurring executions share one pipeline. The Dataset Center
      // preflight and the fresh engine pass are always reconciled before the
      // comment and AI report stages, so an operator run cannot stop halfway.
      const reportSources = await this.createDailyAnalysisReport(
        message,
        jobs,
        outcome.commentReferences,
        operationalFailedJobs,
        reconciledSources,
      );
      if (await this.isExecutionCancelled(message)) return;
      const finalSources = reportSources.length > 0 ? reportSources : reconciledSources;
      // The report snapshot is the final Schedule selection. It can be more
      // complete than the earlier validation read when Dataset Center
      // ingestion finishes during AI/report generation.
      const actualCounts =
        finalSources.length > 0
          ? this.selectedPlatformCoverage(configuredPlatforms, finalSources)
          : Object.fromEntries(
              configuredPlatforms.map((platform) => [
                platform,
                Math.max(0, Math.trunc(Number(counts[platform] ?? 0))),
              ]),
            );
      // Keep the scrape coverage separate from the final report selection.
      // The scheduler card must reflect what each engine returned (summed per
      // keyword, capped at the requested amount), while the report may select
      // fewer records after relevance, date, and deduplication rules.
      const scrapedCounts = this.scrapedKeywordCoverage(message, acquisitionJobs);
      const selectionFunnel = this.selectionFunnelForSchedule(
        message,
        this.queries(message, acquisitionJobs),
        selectionCandidates,
        finalSources,
        jobs,
        preloadedCandidates,
        hydration,
      );
      for (const [platform, diagnostic] of Object.entries(selectionFunnel)) {
        const counts = this.jsonRecord(diagnostic) ?? {};
        this.logger.log(
          JSON.stringify({
            event: "scheduler_selection_funnel",
            schedulerId: message.schedulerId,
            executionId: message.executionId,
            platform,
            ...counts,
          }),
        );
        await this.reliability
          ?.trace({
            workspaceId: message.workspaceId,
            correlationId,
            executionId: message.executionId,
            platform,
            event: "SCHEDULER_SELECTION_FUNNEL",
            status: Number(counts.final) >= Number(counts.desired) ? "completed" : "partial",
            detail: counts,
          })
          .catch(() => undefined);
      }
      const finalizedTargets = { desired: desiredTargets, actual: actualCounts };
      const uncoveredFailures = failed.filter((job) => Number(counts[job.platform] ?? 0) <= 0);
      const commentCoverage = this.scheduledCommentCoverage(
        latestExecution.engineJobs,
        latestExecution.progressState,
        actualCounts,
        message.configuration.includeTopComments === true,
      );
      const postingCoverageReasons = configuredPlatforms.flatMap((platform) => {
        const desired = Math.max(0, Math.trunc(Number(desiredTargets[platform] ?? 0)));
        const actual = Math.max(0, Math.trunc(Number(actualCounts[platform] ?? 0)));
        return actual < desired ? [`${platform}: posting final ${actual}/${desired}`] : [];
      });
      if (
        validation.status === "PARTIAL" ||
        uncoveredFailures.length > 0 ||
        postingCoverageReasons.length > 0 ||
        commentCoverage.incomplete > 0
      ) {
        const failureReasons = uncoveredFailures.map(
          (job) => `${job.platform}:${job.errorMessage ?? job.status}`,
        );
        const commentReasons =
          commentCoverage.incomplete > 0
            ? [
                `komentar hanya selesai untuk ${commentCoverage.completed}/${commentCoverage.expected} postingan setelah retry`,
              ]
            : [];
        const detail = `Partial Success: ${[
          ...validation.reasons,
          ...failureReasons,
          ...postingCoverageReasons,
          ...commentReasons,
        ].join("; ")}`;
        await this.updateMissionProgress(
          message.workspaceId,
          message.executionId,
          {
            progress: 100,
            currentPlatform: "completed",
            currentTask: "Misi selesai dengan cakupan parsial",
            worker: "Completed",
            datasets: actualCounts,
            scrapedDatasets: scrapedCounts,
            selectionFunnel,
            retryCount: 0,
            synchronizedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          finalizedTargets,
        );
        await this.repository.markPartialSuccess(
          message.workspaceId,
          message.schedulerId,
          message.executionId,
          message.queueId,
          Date.now() - startedAt.getTime(),
          message.recurring,
          detail,
        );
        await this.reliability
          ?.trace({
            workspaceId: message.workspaceId,
            correlationId,
            executionId: message.executionId,
            event: "MISSION_PARTIAL_SUCCESS",
            status: "partial_success",
            detail: {
              counts: actualCounts,
              validationCoverage: counts,
              reasons: [
                ...validation.reasons,
                ...failureReasons,
                ...postingCoverageReasons,
                ...commentReasons,
              ],
            },
          })
          .catch(() => undefined);
        return;
      }
      await this.updateMissionProgress(
        message.workspaceId,
        message.executionId,
        {
          progress: 100,
          currentPlatform: "completed",
          currentTask: "Misi selesai",
          worker: "Completed",
          datasets: actualCounts,
          scrapedDatasets: scrapedCounts,
          selectionFunnel,
          retryCount: 0,
          synchronizedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        finalizedTargets,
      );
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
          `Dataset Center: ${storedSources.length} posting`,
          ...(failed.length > 0
            ? [
                `failed: ${failed
                  .map((job) => `${job.platform}:${job.errorMessage ?? job.status}`)
                  .join(", ")}`,
              ]
            : []),
        ].join("; "),
      );
      await this.reliability
        ?.trace({
          workspaceId: message.workspaceId,
          correlationId,
          executionId: message.executionId,
          event: "MISSION_COMPLETED",
          status: "completed",
          detail: { counts: actualCounts, validationCoverage: counts },
        })
        .catch(() => undefined);
      missionSucceeded = true;
    } catch (error) {
      const databaseRecoveryAttempt = Math.max(0, message.databaseRecoveryAttempt ?? 0);
      if (this.isDatabasePoolTimeout(error) && databaseRecoveryAttempt < 2) {
        const delayMs = 1_000 * 2 ** databaseRecoveryAttempt;
        this.logger.warn(
          `Database pool sementara penuh untuk execution ${message.executionId}; melanjutkan misi dari job tersimpan dalam ${delayMs}ms (${databaseRecoveryAttempt + 1}/2)`,
        );
        await this.delay(delayMs);
        return this.process({
          ...message,
          databaseRecoveryAttempt: databaseRecoveryAttempt + 1,
        });
      }
      if (await this.isExecutionCancelled(message)) {
        return;
      }
      missionSucceeded = false;
      await this.repository.markExecutionFailed(
        message.workspaceId,
        message.schedulerId,
        message.executionId,
        message.queueId,
        error instanceof Error ? error.message : "Scheduled engine dispatch failed",
        Date.now() - startedAt.getTime(),
        message.recurring,
      );
      const classification = this.reliability?.classify(error);
      await this.reliability
        ?.trace({
          workspaceId: message.workspaceId,
          correlationId,
          executionId: message.executionId,
          event: "MISSION_FAILED",
          status: "failed",
          ...(classification ? { failureCode: classification.code } : {}),
          detail: { error: error instanceof Error ? error.message : String(error) },
        })
        .catch(() => undefined);
    } finally {
      await this.reliability
        ?.worker(message.workspaceId, "idle", {
          ...(missionSucceeded !== undefined ? { success: missionSucceeded } : {}),
        })
        .catch(() => undefined);
    }
  }

  private async executeEngineJobs(
    message: SchedulerQueueMessage,
    existingJobs: ExistingEngineJob[],
    preloadedCounts: Record<string, number> = {},
    preloadedSources: Array<Record<string, unknown>> = [],
    preloadedCandidates: Array<Record<string, unknown>> = [],
  ): Promise<SchedulerExecutionOutcome> {
    const configuredTasks: SchedulerActorTask[] =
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

    // Scheduler keywords are authoritative user input. A phrase separated by
    // spaces remains one logical query; only comma-separated entries created
    // by the scheduler form become separate result groups. Twitter retrieval
    // variants never alter that logical attribution.
    const tasks = await this.withDatasetKeywordContext(
      message,
      this.withGeneralCandidatePool(
        message,
        this.withDynamicDateWindow(
          message,
          this.withInstagramGeneralHashtags(
            message,
            this.withRelevanceMode(
              message,
              this.withNewsCoverage(
                message,
                await this.withAiTwitterQueryVariants(message, configuredTasks),
              ),
            ),
          ),
        ),
      ),
    );

    if (tasks.length === 0) {
      throw new Error("Scheduler group does not contain any actor tasks");
    }

    const jobs: SchedulerManagedJob[] = [];
    const commentReferences: ScrapingJobReferenceDto[] = [];
    const recoveryHydration: ScheduledMetricHydrationResult = {
      sources: [],
      jobs: [],
      attempted: {},
      succeeded: {},
      failed: {},
    };
    let stored = [...preloadedSources];
    let candidateStored = [...preloadedCandidates];
    const dedupeDiagnostics = new Map<string, SchedulerDedupeDiagnostic>();
    const pendingCommentSearchReferences: ScrapingJobReferenceDto[] = [];
    const refreshedQueries = new Set<string>();
    const queryOrder = [
      ...new Set(
        tasks.map((task) =>
          String(
            task.params.schedule_query ??
              task.params.keyword ??
              task.params.hashtag ??
              task.params.query ??
              task.params.target ??
              "",
          ).trim(),
        ),
      ),
    ];
    // One keyword completes two balanced acquisition waves before the worker
    // moves to the next keyword. Each platform remains serial inside its lane.
    for (const query of queryOrder) {
      // Cached candidates are still supplied as exclusions/dedupe context,
      // but never suppress the fixed primary acquisition requested per run.
      refreshedQueries.add(query);
      for (const wave of SCHEDULER_ACQUISITION_WAVES) {
        const waveResults = await Promise.all(
          wave.map(async (platform) => {
            const platformJobs: SchedulerManagedJob[] = [];
            const matchingTasks = tasks.filter(
              (candidate) =>
                candidate.platform === platform &&
                String(
                  candidate.params.schedule_query ??
                    candidate.params.keyword ??
                    candidate.params.hashtag ??
                    candidate.params.query ??
                    candidate.params.target ??
                    "",
                ).trim() === query,
            );
            for (const task of matchingTasks) {
              const cached = this.scheduledCandidateCoverage(
                message,
                candidateStored,
                platform,
                query,
              );
              const target = this.discoveryTarget(platform, message);
              const qualified = this.scheduledQualifiedCoverage(
                message,
                candidateStored,
                platform,
                query,
              );
              const desired = this.scheduledQueryTarget(message);
              const cacheDecision = {
                candidates: cached,
                candidateTarget: target,
                qualified,
                desired,
                cacheSatisfied: cached >= target && qualified >= desired,
                decision: "dispatch_engine_fixed_run",
              };
              this.logger.log(
                JSON.stringify({
                  event: "scheduler_acquisition_cache_decision",
                  schedulerId: message.schedulerId,
                  executionId: message.executionId,
                  platform,
                  query,
                  ...cacheDecision,
                }),
              );
              await this.reliability
                ?.trace?.({
                  workspaceId: message.workspaceId,
                  correlationId: message.correlationId ?? `mission-${message.executionId}`,
                  executionId: message.executionId,
                  platform,
                  keyword: query,
                  event: "SCHEDULER_ACQUISITION_CACHE_DECISION",
                  status: "running",
                  detail: cacheDecision,
                })
                .catch(() => undefined);
              if (await this.isExecutionCancelled(message)) {
                return platformJobs;
              }
              const contextualTask = this.withUniqueCandidateContext(
                message,
                task,
                query,
                candidateStored,
              );
              // TikTok already has its own bounded adaptive-recovery rounds below.
              // Disabling inline retries here prevents one five-minute transport
              // timeout from multiplying into three stale browser requests before
              // adaptive recovery even starts.
              const dispatchMessage =
                platform === "tiktok" ? { ...message, maxRetries: 0 } : message;
              const job = await this.executeTaskBestEffort(
                dispatchMessage,
                contextualTask,
                existingJobs,
              );
              platformJobs.push(job);
              await this.updateMissionProgress(message.workspaceId, message.executionId, {
                currentPlatform: platform,
                currentTask: `${platform === "twitter" ? "X / Twitter" : platform} untuk ${query}`,
                worker: `${platform}-engine`,
                datasets: preloadedCounts,
                dedupeDiagnostics: this.dedupeDiagnosticsJson(dedupeDiagnostics),
                updatedAt: new Date().toISOString(),
              });
            }
            return platformJobs;
          }),
        );
        const completedWaveJobs = waveResults.flat();
        jobs.push(...completedWaveJobs);
        // Publish scrape coverage once per completed wave. Updating this field
        // from each parallel platform caused a last-writer-wins race where the
        // TikTok branch could temporarily reset an already completed Twitter
        // count to zero (and vice versa).
        await this.updateMissionProgress(message.workspaceId, message.executionId, {
          scrapedDatasets: this.scrapedKeywordCoverage(message, jobs),
          updatedAt: new Date().toISOString(),
        });
        const searchReferences = completedWaveJobs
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
        pendingCommentSearchReferences.push(...searchReferences);
        if (await this.isExecutionCancelled(message)) {
          return { jobs, commentReferences, hydration: recoveryHydration };
        }
      }
      const hasNextQuery = queryOrder.indexOf(query) < queryOrder.length - 1;
      if (
        schedulerRequiresInterKeywordCooldown(this.queryMode(message), hasNextQuery) &&
        !(await this.isExecutionCancelled(message))
      ) {
        const cooldownMs = this.interKeywordCooldownMs();
        if (cooldownMs > 0) {
          await this.updateMissionProgress(message.workspaceId, message.executionId, {
            currentPlatform: null,
            currentTask: `Cooldown keyword ${Math.ceil(cooldownMs / 1_000)} detik sebelum keyword berikutnya`,
            worker: "scheduler-keyword-queue",
            updatedAt: new Date().toISOString(),
          });
          await this.delay(cooldownMs);
        }
      }
    }

    if (
      this.reliability &&
      message.configuration.type === "engine_actor_group" &&
      refreshedQueries.size > 0
    ) {
      const configuredTarget = Math.max(
        1,
        Math.trunc(Number(message.configuration.targetPerPlatform ?? 1)),
      );
      stored = await this.datasetSourcesForSchedule(message, queryOrder);
      candidateStored =
        (await this.datasetCandidatePoolForSchedule(message, queryOrder)) ?? candidateStored;
      for (const logicalQuery of queryOrder) {
        if (!refreshedQueries.has(logicalQuery)) continue;
        const recoveryRoundsByPlatform = Object.fromEntries(
          (["instagram", "tiktok", "twitter", "news"] as SourcePlatform[]).map((platform) => [
            platform,
            schedulerAdaptiveRecoveryRounds(
              tasks.some(
                (task) =>
                  task.platform === platform &&
                  normalizeEntityText(this.queryFromParams(task.params)) ===
                    normalizeEntityText(logicalQuery) &&
                  task.params.dataset_keyword_preexisting === true,
              ),
            ),
          ]),
        ) as Record<SourcePlatform, number>;
        const configuredRecoveryPlatforms = (
          ["instagram", "tiktok", "twitter", "news"] as SourcePlatform[]
        ).filter((platform) =>
          tasks.some(
            (task) =>
              task.platform === platform &&
              normalizeEntityText(this.queryFromParams(task.params)) ===
                normalizeEntityText(logicalQuery),
          ),
        );
        const maximumRecoveryRounds = Math.max(
          0,
          ...configuredRecoveryPlatforms.map((platform) => recoveryRoundsByPlatform[platform]),
        );
        this.logger.log(
          JSON.stringify({
            event: "scheduler_adaptive_recovery_budget",
            executionId: message.executionId,
            keyword: logicalQuery,
            keywordQueueState: configuredRecoveryPlatforms.every(
              (platform) =>
                recoveryRoundsByPlatform[platform] === SCHEDULER_EXISTING_KEYWORD_RECOVERY_ROUNDS,
            )
              ? "existing"
              : configuredRecoveryPlatforms.every(
                    (platform) =>
                      recoveryRoundsByPlatform[platform] === SCHEDULER_NEW_KEYWORD_RECOVERY_ROUNDS,
                  )
                ? "new"
                : "mixed",
            maximumRecoveryRounds,
            recoveryRoundsByPlatform: Object.fromEntries(
              configuredRecoveryPlatforms.map((platform) => [
                platform,
                recoveryRoundsByPlatform[platform],
              ]),
            ),
          }),
        );
        let forceTwitterExpansion = false;
        let twitterExpansionComplete = false;
        const noNewRounds: Partial<Record<SourcePlatform, number>> = {};
        for (let recoveryRound = 1; recoveryRound <= maximumRecoveryRounds; recoveryRound += 1) {
          let querySources = stored.filter((source) =>
            this.sourceAttributedToQuery(source, logicalQuery, this.queryMode(message)),
          );
          const roundHydration = await this.hydrateScheduledMetrics(
            message,
            [logicalQuery],
            querySources,
            existingJobs,
          );
          if (roundHydration.jobs.length > 0) {
            jobs.push(...roundHydration.jobs);
            recoveryHydration.jobs.push(...roundHydration.jobs);
            recoveryHydration.attempted = this.mergePlatformCounters(
              recoveryHydration.attempted,
              roundHydration.attempted,
            );
            recoveryHydration.succeeded = this.mergePlatformCounters(
              recoveryHydration.succeeded,
              roundHydration.succeeded,
            );
            recoveryHydration.failed = this.mergePlatformCounters(
              recoveryHydration.failed,
              roundHydration.failed,
            );
            querySources = roundHydration.sources;
            stored = this.mergeReportSources(roundHydration.sources, stored);
          }
          const counts = Object.fromEntries(
            (["instagram", "tiktok", "twitter", "news"] as SourcePlatform[]).map((platform) => [
              platform,
              platform === "news"
                ? this.scheduledQualifiedCoverage(message, querySources, platform, logicalQuery)
                : this.scheduledCandidateCoverage(message, candidateStored, platform, logicalQuery),
            ]),
          );
          const qualifiedCounts = Object.fromEntries(
            (["instagram", "tiktok", "twitter", "news"] as SourcePlatform[]).map((platform) => [
              platform,
              this.scheduledQualifiedCoverage(
                message,
                platform === "news" ? querySources : candidateStored,
                platform,
                logicalQuery,
              ),
            ]),
          );
          const configuredQueryPlatforms = (
            ["instagram", "tiktok", "twitter", "news"] as SourcePlatform[]
          ).filter(
            (platform) =>
              recoveryRound <= recoveryRoundsByPlatform[platform] &&
              tasks.some(
                (task) =>
                  task.platform === platform &&
                  normalizeEntityText(this.queryFromParams(task.params)) ===
                    normalizeEntityText(logicalQuery),
              ),
          );
          const reportAdditions = redistributeAdaptiveTarget(
            counts,
            configuredTarget,
            await this.reliability.currentHealth(message.workspaceId),
          );
          const additions: Partial<Record<SourcePlatform, number>> = {
            ...reportAdditions,
            ...Object.fromEntries(
              (["instagram", "tiktok", "twitter"] as SourcePlatform[]).map((platform) => [
                platform,
                Math.max(
                  0,
                  schedulerUniqueCandidateTarget(platform) - Number(counts[platform] ?? 0),
                ),
              ]),
            ),
          };
          for (const platform of configuredQueryPlatforms) {
            const shortfall = Math.max(
              0,
              this.scheduledQueryTarget(message) - Number(qualifiedCounts[platform] ?? 0),
            );
            // Target coverage controls the requested batch size, never whether
            // this platform receives its fixed recovery pass.
            additions[platform] = Math.max(additions[platform] ?? 0, shortfall, 1);
          }
          if (
            message.configuration.relevanceMode === "broad" &&
            tasks.some(
              (task) =>
                task.platform === "twitter" &&
                normalizeEntityText(this.queryFromParams(task.params)) ===
                  normalizeEntityText(logicalQuery),
            )
          ) {
            const twitterRanking = rankGeneralSearchCandidatesWithDiagnostics(
              querySources.filter(
                (source) => String(source.platform ?? "").toLocaleLowerCase() === "twitter",
              ),
              logicalQuery,
              configuredTarget,
            );
            const usefulBufferTarget = twitterGeneralQualityBufferTarget(configuredTarget);
            const engagementCoverageTarget = Math.max(
              1,
              Math.ceil(configuredTarget * TWITTER_GENERAL_ENGAGEMENT_COVERAGE_RATIO),
            );
            const engagementABCount =
              twitterRanking.diagnostics.engagementACount +
              twitterRanking.diagnostics.engagementBCount;
            if (
              !twitterExpansionComplete &&
              (forceTwitterExpansion ||
                (counts.twitter ?? 0) < usefulBufferTarget ||
                engagementABCount < engagementCoverageTarget)
            ) {
              additions.twitter = Math.max(
                additions.twitter ?? 0,
                1,
                usefulBufferTarget - (counts.twitter ?? 0),
              );
            }
          }
          if (await this.isExecutionCancelled(message)) {
            return { jobs, commentReferences, hydration: recoveryHydration };
          }
          const recoveryPlans: Array<{
            platform: SourcePlatform;
            message: SchedulerQueueMessage;
            task: SchedulerActorTask;
          }> = [];
          for (const platform of ["instagram", "tiktok", "twitter", "news"] as SourcePlatform[]) {
            if (recoveryRound > recoveryRoundsByPlatform[platform]) continue;
            // News searches do not have a provider cursor contract. Once a
            // diversified recovery query adds no unique article, repeating
            // another larger request only returns the same RSS/source set.
            if (platform === "news" && (noNewRounds.news ?? 0) > 0) continue;
            const addition = additions[platform] ?? 0;
            if (addition <= 0) continue;
            const sourceTask = tasks.find(
              (task) =>
                task.platform === platform &&
                normalizeEntityText(this.queryFromParams(task.params)) ===
                  normalizeEntityText(logicalQuery),
            );
            if (!sourceTask) continue;
            const currentLimit = this.requestedResultLimit(sourceTask.params) ?? configuredTarget;
            const recoveryLimit =
              message.configuration.relevanceMode === "broad" && platform === "twitter"
                ? twitterGeneralCandidatePoolLimit(recoveryRound + 1)
                : this.adaptiveRecoveryRequestLimit(
                    platform,
                    currentLimit,
                    addition,
                    recoveryRound,
                  );
            const platformSources = querySources.filter(
              (source) => String(source.platform ?? "").toLocaleLowerCase() === platform,
            );
            const recoveryLane = this.withRecoveryAcquisitionLane(
              message,
              sourceTask,
              logicalQuery,
              platformSources,
              recoveryRound,
            );
            const recoveryParams = recoveryLane.params;
            const recoveryTask = this.withUniqueCandidateContext(
              message,
              {
                ...sourceTask,
                actor: recoveryLane.actor,
                params: {
                  ...recoveryParams,
                  ...(recoveryParams.max_posts === undefined ? {} : { max_posts: recoveryLimit }),
                  ...(recoveryParams.max_articles === undefined
                    ? {}
                    : { max_articles: recoveryLimit }),
                  ...(recoveryParams.limit === undefined ? {} : { limit: recoveryLimit }),
                  asre_adaptive_recovery: true,
                  asre_compensation_target: addition,
                  asre_recovery_round: recoveryRound,
                  asre_candidate_pool_limit: recoveryLimit,
                  asre_candidate_pool_round: recoveryRound + 1,
                },
              },
              logicalQuery,
              candidateStored,
            );
            recoveryPlans.push({
              platform,
              // Social/news adaptive expansion stays best-effort. Twitter is
              // allowed to use the mission retry policy for provider cooldowns.
              message: platform === "twitter" ? message : { ...message, maxRetries: 0 },
              task: recoveryTask,
            });
          }
          let dispatched = false;
          for (const wave of SCHEDULER_ACQUISITION_WAVES) {
            const wavePlans = recoveryPlans.filter((plan) => wave.includes(plan.platform));
            if (wavePlans.length === 0) continue;
            const recoveries = await Promise.all(
              wavePlans.map((plan) =>
                this.executeTaskBestEffort(plan.message, plan.task, existingJobs),
              ),
            );
            dispatched = true;
            jobs.push(...recoveries);
            pendingCommentSearchReferences.push(
              ...recoveries
                .filter(
                  (recovery) =>
                    recovery.status === "completed" &&
                    recovery.records > 0 &&
                    this.isReportPlatform(recovery.platform),
                )
                .map((recovery) => ({
                  platform: recovery.platform as "instagram" | "tiktok" | "twitter" | "news",
                  registryJobId: recovery.registryJobId,
                  query: recovery.query,
                  kind: "search" as const,
                })),
            );
            if (await this.isExecutionCancelled(message)) {
              return { jobs, commentReferences, hydration: recoveryHydration };
            }
          }
          if (!dispatched) break;
          stored = this.mergeReportSources(
            (await this.datasetSourcesForSchedule(message, queryOrder)) ?? [],
            stored,
          );
          const previousCandidateCounts = { ...counts };
          candidateStored =
            (await this.datasetCandidatePoolForSchedule(message, queryOrder)) ?? candidateStored;
          const expandedQuerySources = stored.filter((source) =>
            this.sourceAttributedToQuery(source, logicalQuery, this.queryMode(message)),
          );
          const expandedCounts = Object.fromEntries(
            (["instagram", "tiktok", "twitter", "news"] as SourcePlatform[]).map((platform) => [
              platform,
              platform === "news"
                ? this.scheduledQualifiedCoverage(
                    message,
                    expandedQuerySources,
                    platform,
                    logicalQuery,
                  )
                : this.scheduledCandidateCoverage(message, candidateStored, platform, logicalQuery),
            ]),
          );
          const expandedQualifiedCounts = Object.fromEntries(
            (["instagram", "tiktok", "twitter", "news"] as SourcePlatform[]).map((platform) => [
              platform,
              this.scheduledQualifiedCoverage(
                message,
                platform === "news" ? expandedQuerySources : candidateStored,
                platform,
                logicalQuery,
              ),
            ]),
          );
          for (const platform of ["instagram", "tiktok", "twitter", "news"] as SourcePlatform[]) {
            if (recoveryRound > recoveryRoundsByPlatform[platform]) continue;
            if (!tasks.some((task) => task.platform === platform)) continue;
            const previous = Number(previousCandidateCounts[platform] ?? 0);
            const current = Number(expandedCounts[platform] ?? 0);
            const qualified = Number(expandedQualifiedCounts[platform] ?? 0);
            const qualifiedTarget = this.scheduledQueryTarget(message);
            const candidateTarget = schedulerUniqueCandidateTarget(platform);
            noNewRounds[platform] = current > previous ? 0 : (noNewRounds[platform] ?? 0) + 1;
            if (platform === "news") continue;
            const key = `${platform}|${normalizeEntityText(logicalQuery)}`;
            const cached = this.scheduledCandidateCoverage(
              message,
              preloadedCandidates,
              platform,
              logicalQuery,
            );
            dedupeDiagnostics.set(key, {
              target: candidateTarget,
              qualifiedTarget,
              cached,
              new: Math.max(0, current - cached),
              duplicateSkipped: Math.max(
                0,
                jobs
                  .filter(
                    (job) =>
                      job.platform === platform &&
                      normalizeEntityText(job.query) === normalizeEntityText(logicalQuery),
                  )
                  .reduce((total, job) => total + Math.max(0, job.records), 0) -
                  Math.max(0, current - cached),
              ),
              unique: current,
              qualified,
              stopReason:
                recoveryRound >= recoveryRoundsByPlatform[platform]
                  ? current >= candidateTarget && qualified >= qualifiedTarget
                    ? "fixed_recovery_budget_completed_target_reached"
                    : qualified < qualifiedTarget
                      ? "qualified_target_not_reached_after_recovery"
                      : "candidate_target_not_reached_after_recovery"
                  : null,
            });
          }
          await this.updateMissionProgress(message.workspaceId, message.executionId, {
            dedupeDiagnostics: this.dedupeDiagnosticsJson(dedupeDiagnostics),
            updatedAt: new Date().toISOString(),
          });
          let twitterExpansionDecision:
            ReturnType<typeof twitterGeneralExpansionDecision> | undefined;
          if (
            message.configuration.relevanceMode === "broad" &&
            tasks.some(
              (task) =>
                task.platform === "twitter" &&
                normalizeEntityText(this.queryFromParams(task.params)) ===
                  normalizeEntityText(logicalQuery),
            )
          ) {
            const currentTwitterSources = querySources.filter(
              (source) => String(source.platform ?? "").toLocaleLowerCase() === "twitter",
            );
            const expandedTwitterSources = expandedQuerySources.filter(
              (source) => String(source.platform ?? "").toLocaleLowerCase() === "twitter",
            );
            const previousIdentities = new Set(
              currentTwitterSources.map((source) =>
                this.normalizedSourceUrl(String(source.url ?? source.sourceUrl ?? "")),
              ),
            );
            const newTwitterSources = expandedTwitterSources.filter(
              (source) =>
                !previousIdentities.has(
                  this.normalizedSourceUrl(String(source.url ?? source.sourceUrl ?? "")),
                ),
            );
            const currentRanking = rankGeneralSearchCandidatesWithDiagnostics(
              currentTwitterSources,
              logicalQuery,
              configuredTarget,
            );
            const expandedRanking = rankGeneralSearchCandidatesWithDiagnostics(
              expandedTwitterSources,
              logicalQuery,
              configuredTarget,
            );
            const newRanking = rankGeneralSearchCandidatesWithDiagnostics(
              newTwitterSources,
              logicalQuery,
              configuredTarget,
            );
            twitterExpansionDecision = twitterGeneralExpansionDecision({
              requested: configuredTarget,
              preferredCandidateCount: expandedRanking.diagnostics.preferredCandidateCount,
              engagementABCount:
                expandedRanking.diagnostics.engagementACount +
                expandedRanking.diagnostics.engagementBCount,
              currentCutoffScore: currentRanking.diagnostics.currentCutoffScore,
              bestNewCandidateScore: newRanking.diagnostics.bestCandidateScore,
              currentPool: twitterGeneralCandidatePoolLimit(recoveryRound + 1),
            });
            forceTwitterExpansion = twitterExpansionDecision.forceContinue;
            twitterExpansionComplete = twitterExpansionDecision.shouldStop;
          }
          for (const platform of ["instagram", "tiktok", "twitter", "news"] as SourcePlatform[]) {
            if (recoveryRound > recoveryRoundsByPlatform[platform]) continue;
            if (!tasks.some((task) => task.platform === platform)) continue;
            this.logger.debug(
              JSON.stringify({
                event: "scheduler_general_candidate_expansion",
                executionId: message.executionId,
                platform,
                keyword: logicalQuery,
                requested: configuredTarget,
                candidate_pool: counts[platform] ?? 0,
                expanded_pool: expandedCounts[platform] ?? 0,
                qualified_pool: expandedQualifiedCounts[platform] ?? 0,
                final_selected: Math.min(configuredTarget, expandedQualifiedCounts[platform] ?? 0),
                expansion_rounds: recoveryRound + 1,
                ...(platform === "twitter" && message.configuration.relevanceMode === "broad"
                  ? {
                      expansion_stop_reason:
                        twitterExpansionDecision?.reason ??
                        (expandedQuerySources.length <= querySources.length
                          ? "no_new_unique_candidates"
                          : "continue_expansion"),
                      quality_buffer_reached:
                        twitterExpansionDecision?.qualityBufferReached ?? false,
                      engagement_coverage_reached:
                        twitterExpansionDecision?.engagementCoverageReached ?? false,
                      material_improvement: twitterExpansionDecision?.materialImprovement ?? false,
                    }
                  : {}),
              }),
            );
          }
        }
      }
    }

    // Final ingestion barrier: reload persisted engine output once every
    // search/recovery wave has completed. This closes the small window where
    // an engine has acknowledged completion but its last batch reaches the
    // dataset immediately after the preceding recovery snapshot.
    stored = this.mergeReportSources(
      (await this.datasetSourcesForSchedule(message, queryOrder)) ?? [],
      stored,
    );
    recoveryHydration.sources = stored;

    await this.updateMissionProgress(message.workspaceId, message.executionId, {
      dedupeDiagnostics: this.dedupeDiagnosticsJson(dedupeDiagnostics),
      updatedAt: new Date().toISOString(),
    });

    // Collection is completed for every configured platform first. Both
    // manual and recurring executions then continue to comments and AI.
    commentReferences.push(
      ...(await this.enrichScheduledComments(message, pendingCommentSearchReferences, stored)),
    );

    return { jobs, commentReferences, hydration: recoveryHydration };
  }

  private async withAiTwitterQueryVariants(
    message: SchedulerQueueMessage,
    tasks: SchedulerActorTask[],
  ): Promise<SchedulerActorTask[]> {
    const cache = new Map<
      string,
      { variants: string[]; model: string; degraded: boolean; warning: string | null }
    >();
    const output: SchedulerActorTask[] = [];
    for (const task of tasks) {
      const logicalQuery = this.queryFromParams(task.params);
      if (
        task.platform !== "twitter" ||
        (this.queryMode(message) !== "all_terms" && !/\sAND\s/i.test(logicalQuery)) ||
        schedulerQueryTerms(logicalQuery).length < 2
      ) {
        output.push(task);
        continue;
      }
      let expansion = cache.get(logicalQuery);
      if (!expansion) {
        const isRuuAssetSeizure =
          new Set(schedulerQueryTerms(logicalQuery)).size === 3 &&
          ["ruu", "perampasan", "aset"].every((term) =>
            schedulerQueryTerms(logicalQuery).includes(term),
          );
        const rootAware = isRuuAssetSeizure
          ? [
              "ruu perampas",
              "ruu perampasan",
              "ruu merampas",
              "ruu dirampas",
              "#ruuperampas",
              "#ruuperampasanaset",
            ]
          : [];
        const deterministic = schedulerExpandedQueries(logicalQuery, "all_terms");
        let aiVariants: string[] = [];
        let model = "validated-local-expansion";
        let degraded = true;
        let warning: string | null = null;
        if (this.reportAi) {
          try {
            const recommendation = await this.reportAi.recommendSearchTerms({
              url: `https://asmorostudio.my.id/schedulers/${message.schedulerId}`,
              title: logicalQuery.replace(/\s+AND\s+/gi, " "),
              description:
                "Buat variasi pencarian Twitter/X untuk topik ini tanpa menghapus konsep wajib.",
              content: `Query logis wajib: ${logicalQuery}. Semua hasil tetap divalidasi terhadap kelompok konsep wajib oleh sistem.`,
              timeoutMs: 12_000,
            });
            aiVariants = recommendation.platformQueries.twitter;
            model = recommendation.model;
            degraded = recommendation.degraded;
            warning = recommendation.providerWarning;
          } catch (error) {
            warning = error instanceof Error ? error.message : String(error);
          }
        }
        const variants = [...rootAware, ...deterministic, ...aiVariants]
          .map((variant) => this.sanitizeTwitterQueryVariant(variant))
          .filter(Boolean)
          .filter((variant) => matchesSchedulerQuery(variant, logicalQuery, "all_terms"))
          .filter(
            (variant, index, values) =>
              values.findIndex(
                (candidate) => normalizeEntityText(candidate) === normalizeEntityText(variant),
              ) === index,
          )
          .slice(0, 8);
        expansion = { variants, model, degraded, warning };
        cache.set(logicalQuery, expansion);
      }
      output.push({
        ...task,
        params: {
          ...task.params,
          query_variants: expansion.variants,
          query_variant_model: expansion.model,
          query_variant_degraded: expansion.degraded,
          ...(expansion.warning ? { query_variant_warning: expansion.warning } : {}),
        },
      });
    }
    return output;
  }

  private sanitizeTwitterQueryVariant(value: string): string {
    return String(value ?? "")
      .replace(/(?:^|\s)(?:lang|since|until|from):[^\s)]+/gi, " ")
      .replace(/(?:^|\s)-filter:(?:retweets|replies)(?=\s|$)/gi, " ")
      .replace(/[^\p{L}\p{N}\s#"()_-]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);
  }

  private withRelevanceMode(
    message: SchedulerQueueMessage,
    tasks: SchedulerActorTask[],
  ): SchedulerActorTask[] {
    return tasks.map((task) => {
      const officialNews =
        task.platform === "news" && message.configuration.relevanceMode === "strict";
      const params: Record<string, unknown> = {
        ...task.params,
        collection_relevance_mode: "broad",
        relevance_mode: "broad",
        media_only: officialNews,
      };
      if (task.platform === "twitter") params.search_scope = "broad";
      delete params.exclude_official_media;

      // Collection stays broad. Relevance mode belongs to Dataset Center
      // selection, after the reusable raw pool has been persisted.
      if (!officialNews) {
        delete params.official_media_source_ids;
        delete params.official_media_accounts;
        delete params.official_media_domains;
        delete params.official_media_source_id;
        delete params.official_media_account;
        delete params.official_media_domain;
        delete params.official_accounts;
        delete params.official_domains;
      }

      return { ...task, params };
    });
  }

  private withGeneralCandidatePool(
    message: SchedulerQueueMessage,
    tasks: SchedulerActorTask[],
  ): SchedulerActorTask[] {
    const configuredTarget = Math.max(
      1,
      Math.min(50, Math.trunc(Number(message.configuration.targetPerPlatform ?? 1)) || 1),
    );
    return tasks.map((task) => {
      const target = Math.max(
        1,
        Math.min(
          50,
          Math.trunc(
            Number(message.configuration.targetPerPlatform) ||
              this.requestedResultLimit(task.params) ||
              configuredTarget,
          ),
        ),
      );
      const candidatePoolLimit = schedulerCandidatePoolLimit(target, task.platform);
      const params: Record<string, unknown> = {
        ...task.params,
        schedule_output_limit: target,
        dataset_collection_limit: candidatePoolLimit,
        asre_requested_output: target,
        asre_initial_pool_size: candidatePoolLimit,
        asre_candidate_pool_limit: candidatePoolLimit,
        asre_candidate_pool_round: 1,
        // Every platform lane harvests a reusable source corpus. Date,
        // engagement, and final result limits are applied only when Schedule
        // selects from Dataset Center after ingestion.
        preserve_unfiltered: true,
      };
      if (task.platform === "news") params.max_articles = candidatePoolLimit;
      else if (task.platform === "twitter") {
        params.limit = candidatePoolLimit;
        // Engagement thresholds are display-only. Top retrieval merely builds
        // a stronger reusable candidate pool before date/relevance selection.
        params.product = "Top";
      } else params.max_posts = candidatePoolLimit;
      if (task.platform === "instagram") {
        params.recent_pages = Math.min(8, Math.max(5, Math.ceil(candidatePoolLimit / 50)));
      }
      if (task.platform === "tiktok") {
        params.discovery_candidate_limit = candidatePoolLimit;
        // Enforce keyword-only tiered retrieval at execution time so legacy
        // hashtag schedules and schedules saved before the option follow the
        // same bounded query behaviour.
        params.tiktok_tiered_keyword_variants = true;
        params.tiktok_tiered_keyword_variant_round = 0;
        const keyword = String(
          params.schedule_query ??
            params.dataset_keyword ??
            params.keyword ??
            params.hashtag ??
            params.query ??
            "",
        )
          .replace(/\s+AND\s+/gi, " ")
          .replace(/^#+/, "")
          .trim();
        if (keyword) {
          params.keyword = keyword;
        }
        for (const key of ["hashtag", "query", "search", "target"] as const) {
          delete params[key];
        }
        delete params.expanded_terms;
        return { ...task, actor: "keyword_search", params };
      }
      return { ...task, params };
    });
  }

  private async withDatasetKeywordContext(
    message: SchedulerQueueMessage,
    tasks: SchedulerActorTask[],
  ): Promise<SchedulerActorTask[]> {
    if (!this.prisma || message.configuration.type !== "engine_actor_group") return tasks;
    const keywordRepository = (
      this.prisma as unknown as {
        datasetKeyword?: { findMany?: PrismaService["datasetKeyword"]["findMany"] };
      }
    ).datasetKeyword;
    if (typeof keywordRepository?.findMany !== "function") return tasks;
    const queries = [
      ...new Set(
        tasks
          .map((task) => String(task.params.dataset_keyword ?? this.queryFromParams(task.params)))
          .map((query) => query.trim())
          .filter(Boolean),
      ),
    ];
    if (queries.length === 0) return tasks;
    const keywords = await keywordRepository.findMany({
      where: {
        workspaceId: message.workspaceId,
        deletedAt: null,
        OR: queries.map((keyword) => ({ keyword: { equals: keyword, mode: "insensitive" } })),
      },
      select: { id: true, keyword: true, masterTopicId: true, createdAt: true },
    });
    const byKeyword = new Map(
      keywords.map((keyword) => [normalizeEntityText(keyword.keyword), keyword]),
    );
    const datasetPostRepository = (
      this.prisma as unknown as {
        datasetPost?: {
          findMany?: (
            input: Parameters<PrismaService["datasetPost"]["findMany"]>[0],
          ) => Promise<Array<{ keywordId: string | null; platform: string }>>;
        };
      }
    ).datasetPost;
    const historicalDatasetPairs = new Set<string>();
    const reusableDatasetPairs = new Set<string>();
    if (typeof datasetPostRepository?.findMany === "function" && keywords.length > 0) {
      const dateBounds = this.scheduledSourceDateBounds(message);
      const configuredPlatforms = [...new Set(tasks.map((task) => task.platform))];
      try {
        const baseWhere = {
          workspaceId: message.workspaceId,
          keywordId: { in: keywords.map((keyword) => keyword.id) },
          platform: { in: configuredPlatforms },
          archivedAt: null,
          duplicateOfId: null,
        } satisfies Prisma.DatasetPostWhereInput;
        const [historicalPosts, reusablePosts] = await Promise.all([
          datasetPostRepository.findMany({
            where: baseWhere,
            select: { keywordId: true, platform: true },
            distinct: ["keywordId", "platform"],
          }),
          datasetPostRepository.findMany({
            where: {
              ...baseWhere,
              postedAt: { gte: dateBounds.from, lte: dateBounds.to },
            },
            select: { keywordId: true, platform: true },
            distinct: ["keywordId", "platform"],
          }),
        ]);
        for (const post of historicalPosts) {
          if (!post.keywordId) continue;
          historicalDatasetPairs.add(
            `${post.keywordId}|${String(post.platform).toLocaleLowerCase()}`,
          );
        }
        for (const post of reusablePosts) {
          if (!post.keywordId) continue;
          reusableDatasetPairs.add(
            `${post.keywordId}|${String(post.platform).toLocaleLowerCase()}`,
          );
        }
      } catch (error) {
        // This optimization must never block a schedule. On lookup failure the
        // safer fallback is the longer new-keyword recovery budget.
        this.logger.warn(
          `Dataset keyword coverage lookup failed; using new-keyword recovery budget: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    return tasks.map((task) => {
      const query = String(task.params.dataset_keyword ?? this.queryFromParams(task.params)).trim();
      const keyword = byKeyword.get(normalizeEntityText(query));
      if (!keyword) return task;
      const schedulerCreatedAt = Date.parse(message.schedulerCreatedAt ?? "");
      const keywordCreatedAt = new Date(keyword.createdAt).getTime();
      const existedBeforeScheduler =
        Number.isFinite(schedulerCreatedAt) &&
        Number.isFinite(keywordCreatedAt) &&
        keywordCreatedAt <= schedulerCreatedAt;
      const hasReusableDatasetPosts = reusableDatasetPairs.has(
        `${keyword.id}|${task.platform.toLocaleLowerCase()}`,
      );
      const hasHistoricalDatasetPosts = historicalDatasetPairs.has(
        `${keyword.id}|${task.platform.toLocaleLowerCase()}`,
      );
      return {
        ...task,
        params: {
          ...task.params,
          dataset_keyword_id: keyword.id,
          dataset_keyword_preexisting:
            (message.hasPriorExecutions === true || existedBeforeScheduler) &&
            hasHistoricalDatasetPosts,
          dataset_keyword_has_relevant_posts: hasReusableDatasetPosts,
          master_topic_id: keyword.masterTopicId,
          crawl_mode: "SCHEDULE_REFRESH",
          dataset_cycle_day: `schedule-${message.executionId}`,
          dataset_operation_key: `schedule:${message.executionId}:${task.platform}`,
        },
      };
    });
  }

  private withInstagramGeneralHashtags(
    message: SchedulerQueueMessage,
    tasks: SchedulerActorTask[],
  ): SchedulerActorTask[] {
    if (message.configuration.relevanceMode !== "broad") return tasks;

    if (
      message.configuration.queryMode === "all_terms" ||
      message.configuration.searchType === "keyword"
    ) {
      return tasks.map((task) => {
        if (task.platform !== "instagram") return task;
        const logicalQuery = String(
          task.params.schedule_query ??
            task.params.dataset_keyword ??
            task.params.keyword ??
            task.params.hashtag ??
            task.params.query ??
            "",
        )
          .replace(/^#+/, "")
          .trim();
        const keyword = logicalQuery.replace(/\s+AND\s+/gi, " ").trim();
        if (!keyword) return task;
        const params: Record<string, unknown> = {
          ...task.params,
          schedule_query: logicalQuery,
          dataset_keyword: logicalQuery,
          keyword,
        };
        delete params.expanded_terms;
        delete params.hashtag;
        delete params.query;
        delete params.search;
        delete params.target;
        delete params.sort;
        delete params.include_top;
        return { ...task, actor: "keyword_search", params };
      });
    }

    return tasks.flatMap((task) => {
      if (task.platform !== "instagram") return [task];
      const rawQuery = String(
        task.params.schedule_query ??
          task.params.keyword ??
          task.params.hashtag ??
          task.params.query ??
          "",
      ).trim();
      const queries = rawQuery
        .split(",")
        .map((query) => query.trim())
        .filter(Boolean);
      if (queries.length === 0) return [task];

      return queries.map((query) => {
        const hashtag = normalizePlatformSearchQuery("instagram", query, "hashtag");
        const params: Record<string, unknown> = {
          ...task.params,
          schedule_query: query.replace(/^#+/, "").trim(),
          hashtag,
          include_top: true,
          include_recent: true,
          sort: "top",
        };
        delete params.keyword;
        delete params.query;
        delete params.search;
        delete params.target;
        return { ...task, actor: "hashtag_search", params };
      });
    });
  }

  private withNewsCoverage(
    message: SchedulerQueueMessage,
    tasks: SchedulerActorTask[],
  ): SchedulerActorTask[] {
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

  private withDynamicDateWindow(
    message: SchedulerQueueMessage,
    tasks: SchedulerActorTask[],
  ): SchedulerActorTask[] {
    if (message.configuration.type !== "engine_actor_group") return tasks;
    return tasks.map((task) => {
      const params = {
        ...this.withoutEngineDateFilters(task.params),
        collection_window: "all_available",
      };
      // Engine actors populate the reusable Dataset Center corpus without a
      // schedule date boundary. The scheduler applies its rolling/custom date
      // window only when reading, ranking, displaying, and reporting that corpus.
      return { ...task, params };
    });
  }

  private withoutEngineDateFilters(value: Record<string, unknown>): Record<string, unknown> {
    const visit = (candidate: unknown): unknown => {
      if (Array.isArray(candidate)) return candidate.map(visit);
      if (!candidate || typeof candidate !== "object") return candidate;
      return Object.fromEntries(
        Object.entries(candidate as Record<string, unknown>).flatMap(([key, nested]) =>
          SCHEDULER_ENGINE_DATE_FILTER_KEYS.has(key) ? [] : [[key, visit(nested)]],
        ),
      );
    };
    return visit(value) as Record<string, unknown>;
  }

  private async executeTaskBestEffort(
    message: SchedulerQueueMessage,
    task: SchedulerActorTask,
    existingJobs: ExistingEngineJob[],
  ): Promise<SchedulerManagedJob> {
    try {
      return await this.executeTask(message, task, existingJobs);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      if (/scheduler execution cancelled/i.test(errorMessage)) throw error;
      const query = this.queryFromParams(task.params);
      this.logger.warn(
        JSON.stringify({
          event: "scheduler_acquisition_lane_failed",
          executionId: message.executionId,
          platform: task.platform,
          actor: task.actor,
          query,
          error: errorMessage,
        }),
      );
      return {
        jobId: "",
        registryJobId: "",
        platform: task.platform,
        actor: task.actor,
        query,
        status: "failed",
        records: 0,
        errorMessage,
        purpose: "acquisition",
      };
    }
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
    if (message.configuration.type === "engine_actor_group") {
      this.assertNoScheduleDateFilters(task.params);
    }
    this.assertNoDisplayThresholds(task.params);
    const matchingJobs = existingJobs.filter((job) => this.matchesTask(job, task));
    const configuredTarget = Number(message.configuration.targetPerPlatform ?? 1);
    const minimumTarget = Number.isFinite(configuredTarget)
      ? Math.max(1, Math.trunc(configuredTarget))
      : 1;
    let latest =
      matchingJobs.length > 0
        ? await this.resumeExistingJob(message, task.platform, matchingJobs.at(-1)!)
        : null;
    const maxRetries = Number.isInteger(message.maxRetries) ? Math.max(0, message.maxRetries) : 3;
    const retryDelaySeconds = Number.isFinite(message.retryDelaySeconds)
      ? Math.max(1, message.retryDelaySeconds)
      : 30;
    if (latest?.status === "completed" && latest.matchStatus === "NO_MATCH") return latest;
    // targetPerPlatform is an upper bound and coverage goal, not a minimum
    // success contract. A resumed job with fewer qualified records is still a
    // successful exhaustive result and must follow the same terminal rule as a
    // job completed in this process. Retrying it only repeats the same search
    // and can leave the mission in backoff even though usable data already exists.
    if (latest && this.isAcceptedTerminalResult(latest)) {
      return { ...latest, status: "completed" };
    }
    const latestClassification = this.reliability?.classify(latest?.errorMessage);
    if (
      latest &&
      !latest.errorMessage?.startsWith("Target belum terpenuhi") &&
      (latestClassification
        ? !latestClassification.retryable || latestClassification.platformOffline
        : !this.isRetryable(latest.errorMessage))
    ) {
      return this.lastCachedFallback(message, task, latest, minimumTarget);
    }

    for (let attempt = matchingJobs.length; attempt <= maxRetries; attempt += 1) {
      const correlationId = message.correlationId ?? `mission-${message.executionId}`;
      const query = this.queryFromParams(task.params);
      const configuredPlatforms = this.configuredPlatforms(message);
      const platformIndex = Math.max(0, configuredPlatforms.indexOf(task.platform));
      const progress = Math.min(
        90,
        Math.round((platformIndex / Math.max(1, configuredPlatforms.length)) * 90),
      );
      if (await this.isExecutionCancelled(message)) {
        throw new Error("Scheduler execution cancelled before engine dispatch");
      }
      if (attempt > 0) {
        if (!latest) throw new Error(`${task.platform}:${task.actor} retry has no prior result`);
        const requestedRetryWaitMs = Math.max(
          this.reliability?.retryDelayMs(attempt) ?? retryDelaySeconds * 1000,
          this.providerCooldownDelayMs(latest?.errorMessage),
        );
        const retryWaitMs = schedulerInlineRetryDelayMs(requestedRetryWaitMs, 0);
        if (retryWaitMs === null) {
          await this.updateMissionProgress(message.workspaceId, message.executionId, {
            progress,
            currentPlatform: task.platform,
            currentTask: `Cooldown ${task.platform} ${Math.ceil(requestedRetryWaitMs / 1000)} detik; lane dilewati agar antrean tetap berjalan`,
            worker: "Retry Controller",
            retryCount: attempt,
            retryAt: new Date(Date.now() + requestedRetryWaitMs).toISOString(),
            updatedAt: new Date().toISOString(),
          });
          return this.lastCachedFallback(message, task, latest, minimumTarget);
        }
        await this.updateMissionProgress(message.workspaceId, message.executionId, {
          progress,
          currentPlatform: task.platform,
          currentTask: `Menunggu retry ${attempt}/${maxRetries} ${task.platform} (${Math.ceil(retryWaitMs / 1000)} detik)`,
          worker: "Retry Controller",
          retryCount: attempt,
          retryAt: new Date(Date.now() + retryWaitMs).toISOString(),
          updatedAt: new Date().toISOString(),
        });
        await this.delay(retryWaitMs);
        if (await this.isExecutionCancelled(message)) {
          throw new Error("Scheduler execution cancelled during retry backoff");
        }
      }
      await this.updateMissionProgress(message.workspaceId, message.executionId, {
        progress,
        currentPlatform: task.platform,
        currentTask: `${task.actor}: ${query}`,
        worker: `${task.platform}-engine`,
        retryCount: attempt,
        retryAt: null,
        updatedAt: new Date().toISOString(),
      });
      await this.reliability
        ?.trace({
          workspaceId: message.workspaceId,
          correlationId,
          executionId: message.executionId,
          keyword: query,
          platform: task.platform,
          layer: RetrievalLayer.CACHE,
          retryCount: attempt,
          event: attempt > 0 ? "TASK_RETRY" : "TASK_PREPARING",
          status: attempt > 0 ? "retry" : "preparing",
        })
        .catch(() => undefined);
      await this.reliability
        ?.worker(message.workspaceId, attempt > 0 ? "retry" : "busy", {
          platform: task.platform,
          currentTask: `${task.actor}: ${query}`,
        })
        .catch(() => undefined);
      const job = await this.engines.crawl(
        message.workspaceId,
        message.userId,
        task.platform,
        {
          investigationId: message.investigationId,
          actor: task.actor,
          mode: task.mode,
          params: task.params,
          priority: Math.min(
            5,
            Math.max(1, Math.trunc(message.queuePriority ?? task.priority ?? 3)),
          ),
        },
        {
          schedulerExecutionId: message.executionId,
          correlationId,
          retryCount: attempt,
          schedulerTaskKey: this.schedulerTaskKey(task),
          currentLayer: RetrievalLayer.OFFICIAL_ENDPOINT,
          ...(this.reliability
            ? {
                confidenceScore: this.reliability.confidence(RetrievalLayer.OFFICIAL_ENDPOINT),
              }
            : {}),
        },
      );
      latest = await this.waitForTerminal(
        message,
        task.platform,
        job.jobId,
        `${task.actor}: ${query}`,
        attempt,
      );
      latest = {
        ...latest,
        actor: task.actor,
        query: this.queryFromParams(task.params),
      };
      latest = this.capManagedJobRecords(latest, task.params);
      const providerStopReason =
        latest.errorMessage
          ?.match(
            /\b(?:SOURCE_EXHAUSTED|QUERY_PLAN_EXHAUSTED|SAFETY_CAP|SEARCH_TIMEOUT|PROVIDER_COOLDOWN|TIME_BUDGET_EXCEEDED|RATE_LIMITED|SESSION_REQUIRED)\b/i,
          )?.[0]
          ?.toUpperCase() ?? null;
      this.logger.log(
        JSON.stringify({
          event: "scheduler_acquisition_job_terminal",
          schedulerId: message.schedulerId,
          executionId: message.executionId,
          engineJobId: latest.registryJobId,
          platform: task.platform,
          actor: task.actor,
          query,
          attempt,
          status: latest.status,
          records: latest.records,
          target: minimumTarget,
          providerStopReason,
          error: latest.errorMessage ?? null,
        }),
      );
      if (latest.status === "completed" && latest.matchStatus === "NO_MATCH") {
        return latest;
      }
      // targetPerPlatform is a collection cap/coverage goal, not proof that the
      // source failed. If an exhaustive engine run returns fewer real matches,
      // accept them immediately and let mission validation describe the partial
      // coverage. Retrying an identical successful search only blocks the queue.
      if (this.isAcceptedTerminalResult(latest)) {
        const completedPartial = { ...latest, status: "completed" };
        await this.reliability
          ?.trace({
            workspaceId: message.workspaceId,
            correlationId,
            executionId: message.executionId,
            engineJobId: latest.registryJobId,
            keyword: query,
            platform: task.platform,
            layer: RetrievalLayer.OFFICIAL_ENDPOINT,
            retryCount: attempt,
            event:
              completedPartial.records >= minimumTarget
                ? "TASK_COMPLETED"
                : completedPartial.records > 0
                  ? "TASK_PARTIAL_COMPLETED"
                  : "TASK_COMPLETED_EMPTY",
            status: "completed",
            confidenceScore: this.reliability.confidence(RetrievalLayer.OFFICIAL_ENDPOINT),
            detail: {
              records: completedPartial.records,
              target: minimumTarget,
              sourceStatus: latest.status,
              providerStopReason,
              error: latest.errorMessage ?? null,
            },
          })
          .catch(() => undefined);
        return completedPartial;
      }
      const classification = this.reliability?.classify(latest.errorMessage);
      await this.reliability
        ?.trace({
          workspaceId: message.workspaceId,
          correlationId,
          executionId: message.executionId,
          engineJobId: latest.registryJobId,
          keyword: query,
          platform: task.platform,
          retryCount: attempt,
          event: "TASK_FAILED",
          status: "failed",
          ...(classification ? { failureCode: classification.code } : {}),
          detail: { error: latest.errorMessage, records: latest.records, providerStopReason },
        })
        .catch(() => undefined);
      if (
        (classification
          ? !classification.retryable || classification.platformOffline
          : !this.isRetryable(latest.errorMessage)) ||
        attempt === maxRetries
      ) {
        return this.lastCachedFallback(message, task, latest, minimumTarget);
      }
    }
    if (!latest) throw new Error(`${task.platform}:${task.actor} did not start`);
    return this.lastCachedFallback(message, task, latest, minimumTarget);
  }

  private configuredPlatforms(message: SchedulerQueueMessage): SourcePlatform[] {
    const order: SourcePlatform[] = ["instagram", "tiktok", "twitter", "news"];
    if (message.configuration.type === "engine_actor") {
      return message.configuration.platform ? [message.configuration.platform] : [];
    }
    const selected = new Set((message.configuration.tasks ?? []).map((task) => task.platform));
    return order.filter((platform) => selected.has(platform));
  }

  private scrapedKeywordCoverage(
    message: SchedulerQueueMessage,
    jobs: SchedulerManagedJob[],
  ): Record<string, number> {
    const queries = this.queries(message, jobs);
    const target = this.scheduledQueryTarget(message);
    return Object.fromEntries(
      this.configuredPlatforms(message).map((platform) => {
        const total = queries.reduce((sum, query) => {
          const normalizedQuery = normalizeEntityText(query);
          const jobRecords = jobs
            .filter(
              (job) =>
                job.platform === platform &&
                normalizeEntityText(job.query.replace(/\s+-filter:retweets$/i, "")) ===
                  normalizedQuery,
            )
            .reduce((max, job) => Math.max(max, Math.max(0, Math.trunc(job.records))), 0);
          return sum + Math.min(target, jobRecords);
        }, 0);
        return [platform, total];
      }),
    );
  }

  private isAcceptedTerminalResult(job: SchedulerManagedJob): boolean {
    const transientEmptyResult =
      job.records <= 0 &&
      /\b(?:SEARCH_TIMEOUT|PROVIDER_COOLDOWN|TIME_BUDGET_EXCEEDED|RATE_LIMITED|SESSION_REQUIRED)\b/i.test(
        job.errorMessage ?? "",
      );
    return (
      (!transientEmptyResult && job.status === "completed") ||
      job.status === "partial_success" ||
      (job.status === "failed" && job.records > 0)
    );
  }

  private providerCooldownDelayMs(message?: string | null): number {
    const match = message?.match(
      /cooldown until\s+(?:(\d{4}-\d{2}-\d{2})[T ]?)?(\d{2}):(\d{2}):(\d{2})(?:Z|[+-]\d{2}:?\d{2})?/i,
    );
    if (!match) return 0;
    const now = new Date();
    const date = match[1] ?? now.toISOString().slice(0, 10);
    let target = Date.parse(`${date}T${match[2]}:${match[3]}:${match[4]}Z`);
    if (!Number.isFinite(target)) return 0;
    if (!match[1] && target <= now.getTime()) target += 86_400_000;
    return Math.max(0, target - now.getTime() + 5_000);
  }

  private async updateMissionProgress(
    workspaceId: string,
    executionId: string,
    progressState: Prisma.InputJsonObject,
    plannedTargets?: Prisma.InputJsonObject,
  ): Promise<void> {
    // Keep processor-compatible repository doubles used by older integrations while
    // persisting progress whenever the current repository supports it.
    const update = this.repository.updateMissionProgress;
    if (typeof update !== "function") return;
    await update.call(this.repository, workspaceId, executionId, progressState, plannedTargets);
  }

  private async preemptAutomaticCollectorJobs(message: SchedulerQueueMessage): Promise<void> {
    if (!this.prisma) return;
    const active = await this.prisma.engineJob.findMany({
      where: {
        workspaceId: message.workspaceId,
        schedulerExecutionId: null,
        status: {
          in: [JobStatus.CREATED, JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.RETRYING],
        },
      },
      select: {
        id: true,
        input: true,
        engine: { select: { platform: true } },
      },
    });
    const automatic = active.filter((job) => {
      const params = this.jsonRecord(this.jsonRecord(job.input)?.params);
      return typeof params?.dataset_keyword_id === "string";
    });
    if (automatic.length === 0) return;
    this.logger.log(
      `Mission ${message.executionId} mendahului ${automatic.length} job collector otomatis`,
    );
    await Promise.allSettled(
      automatic.map((job) =>
        this.engines.cancel(
          message.workspaceId,
          message.userId,
          job.engine.platform,
          job.id,
          undefined,
          { force: true },
        ),
      ),
    );
  }

  private async lastCachedFallback(
    message: SchedulerQueueMessage,
    task: {
      platform: SourcePlatform;
      actor: string;
      params: Record<string, unknown>;
    },
    failed: SchedulerManagedJob,
    target: number,
  ): Promise<SchedulerManagedJob> {
    if (!this.prisma || !this.reliability) return failed;
    const correlationId = message.correlationId ?? `mission-${message.executionId}`;
    const query = this.queryFromParams(task.params);
    await this.reliability
      .trace({
        workspaceId: message.workspaceId,
        correlationId,
        executionId: message.executionId,
        keyword: query,
        platform: task.platform,
        layer: RetrievalLayer.GENERAL_SEARCH,
        event: "LAYER_GENERAL_SEARCH_UNAVAILABLE",
        status: "waiting",
        detail: {
          reason: "General search connector is not configured; continue to last cached dataset",
        },
      })
      .catch(() => undefined);
    const from = this.validDate(message.configuration.dateFrom, new Date(0));
    const to = this.validDate(message.configuration.dateTo, new Date(), true);
    const records = await this.prisma.datasetPost.count({
      where: {
        workspaceId: message.workspaceId,
        platform: task.platform,
        official: true,
        archivedAt: null,
        postedAt: { gte: from, lte: to },
        text: { contains: query, mode: "insensitive" },
      },
    });
    await this.reliability
      .trace({
        workspaceId: message.workspaceId,
        correlationId,
        executionId: message.executionId,
        keyword: query,
        platform: task.platform,
        layer: RetrievalLayer.LAST_CACHED_DATASET,
        event: records > 0 ? "LAST_CACHE_RECOVERED" : "LAST_CACHE_EMPTY",
        status: records > 0 ? "completed" : "failed",
        confidenceScore: this.reliability.confidence(RetrievalLayer.LAST_CACHED_DATASET),
        detail: { records, target, previousError: failed.errorMessage },
      })
      .catch(() => undefined);
    if (records <= 0) return failed;
    return {
      ...failed,
      jobId: `cache-${message.executionId}-${task.platform}`,
      registryJobId: `cache-${message.executionId}-${task.platform}`,
      status: "completed",
      records: Math.min(records, target),
      errorMessage:
        records >= target
          ? null
          : `Last cached dataset dipakai (${records}/${target}); menunggu adaptive compensation`,
    };
  }

  private async resumeExistingJob(
    message: SchedulerQueueMessage,
    platform: SourcePlatform,
    job: ExistingEngineJob,
  ): Promise<SchedulerManagedJob> {
    const jobId = job.externalJobId ?? job.id;
    if (job.status === JobStatus.QUEUED || job.status === JobStatus.RUNNING) {
      const latest = await this.waitForTerminal(
        message,
        platform,
        jobId,
        `${this.inputActor(job.input)}: ${this.queryFromInput(job.input)}`,
      );
      return {
        ...latest,
        actor: this.inputActor(job.input),
        query: this.queryFromInput(job.input),
      };
    }
    return {
      jobId,
      registryJobId: job.id,
      platform,
      actor: this.inputActor(job.input),
      query: this.queryFromInput(job.input),
      status: job.status.toLowerCase(),
      records: engineResultRecords(normalizeEngineResult(job.output, job.input)),
      errorMessage: job.errorMessage,
      matchStatus: engineResultMatchStatus(job.output),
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

  private qualifiedTwitterCoverage(
    sources: Array<Record<string, unknown>>,
    query: string,
    target: number,
  ): number {
    const twitterSources = sources.filter(
      (source) => String(source.platform ?? "").toLocaleLowerCase() === "twitter",
    );
    if (twitterSources.length === 0) return 0;
    return rankGeneralSearchCandidatesWithDiagnostics(twitterSources, query, target).diagnostics
      .preferredCandidateCount;
  }

  private adaptiveRecoveryRequestLimit(
    platform: SourcePlatform,
    currentLimit: number,
    addition: number,
    round: number,
  ): number {
    if (platform === "tiktok") return TIKTOK_SCHEDULER_CANDIDATE_LIMIT;
    // Search providers return a raw candidate pool. The Core quality mapper
    // subsequently removes replies, quotes, duplicates, off-topic records and
    // non-official News publishers. Recovery therefore has to over-fetch raw
    // candidates while limitSourcesForSchedule still caps the final sample at
    // the exact target requested by the user.
    const candidateMultiplier = platform === "twitter" ? 10 : platform === "news" ? 3 : 2;
    const safeRound = Math.max(1, Math.trunc(round));
    const requested = currentLimit + addition * candidateMultiplier * safeRound;
    return Math.min(500, Math.max(currentLimit + addition, requested));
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
    if (job.engine.platform !== task.platform) return false;
    const legacyTikTokKeywordActor =
      task.platform === "tiktok" &&
      task.actor === "keyword_search" &&
      input?.actor === "hashtag_search";
    if (input?.actor !== task.actor && !legacyTikTokKeywordActor) return false;
    const expectedKey = this.schedulerTaskKey(task);
    if (typeof input.schedulerTaskKey === "string") {
      if (input.schedulerTaskKey === expectedKey) return true;
      // Schedules created before TikTok keyword-only retrieval used the
      // hashtag actor and therefore persisted a different task key. Within
      // the same execution, resume that job only when its logical query is
      // identical to the converted keyword task.
      if (!legacyTikTokKeywordActor) return false;
    }

    const jobParams = this.jsonRecord(input.params) ?? {};
    const expectedIdentity = this.taskQueryIdentity(task.params);
    const persistedIdentity = this.taskQueryIdentity(jobParams);
    return (
      persistedIdentity === expectedIdentity || persistedIdentity.startsWith(`${expectedIdentity} `)
    );
  }

  private schedulerTaskKey(task: {
    platform: SourcePlatform;
    actor: string;
    mode?: "sync" | "async";
    params: Record<string, unknown>;
  }): string {
    return this.stableJson({
      platform: task.platform,
      actor: task.actor,
      mode: task.mode ?? "async",
      params: task.params,
    });
  }

  private taskQueryIdentity(params: Record<string, unknown>): string {
    for (const key of [
      "schedule_query_variant",
      "schedule_query",
      "keyword",
      "hashtag",
      "target",
    ] as const) {
      const value = params[key];
      if (typeof value === "string" && value.trim()) {
        return value.trim().replace(/^#+/, "").toLocaleLowerCase();
      }
    }
    return "scheduled-query";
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

  private assertNoDisplayThresholds(params: Record<string, unknown>): void {
    const forbidden = new Set([
      "minlikes",
      "mincomments",
      "minviews",
      "minshares",
      "min_likes",
      "min_comments",
      "min_views",
      "min_shares",
    ]);
    const visit = (value: unknown, path: string): void => {
      if (!value || typeof value !== "object") return;
      if (Array.isArray(value)) {
        value.forEach((item, index) => visit(item, `${path}[${index}]`));
        return;
      }
      for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
        if (forbidden.has(key.toLocaleLowerCase())) {
          throw new Error(
            `Display engagement filter tidak boleh dikirim ke engine (${path}.${key})`,
          );
        }
        visit(nested, `${path}.${key}`);
      }
    };
    visit(params, "params");
  }

  private assertNoScheduleDateFilters(params: Record<string, unknown>): void {
    const visit = (value: unknown, path: string): void => {
      if (!value || typeof value !== "object") return;
      if (Array.isArray(value)) {
        value.forEach((item, index) => visit(item, `${path}[${index}]`));
        return;
      }
      for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
        if (SCHEDULER_ENGINE_DATE_FILTER_KEYS.has(key)) {
          throw new Error(`Filter tanggal Schedule tidak boleh dikirim ke engine (${path}.${key})`);
        }
        visit(nested, `${path}.${key}`);
      }
    };
    visit(params, "params");
  }

  private async waitForTerminal(
    message: SchedulerQueueMessage,
    platform: SourcePlatform,
    registryJobId: string,
    currentTask = "scheduled collection",
    retryCount = 0,
  ): Promise<SchedulerManagedJob> {
    const warningIntervalMs = Math.max(
      60_000,
      Number(process.env.SCHEDULER_ENGINE_TIMEOUT_MS ?? 1_800_000),
    );
    let nextWarningAt = Date.now() + warningIntervalMs;
    const configuredPlatforms = this.configuredPlatforms(message);
    const platformIndex = Math.max(0, configuredPlatforms.indexOf(platform));
    const platformSpan = 90 / Math.max(1, configuredPlatforms.length);
    const platformStart = Math.round(platformIndex * platformSpan);
    const platformEnd = Math.round((platformIndex + 1) * platformSpan);
    let pollCount = 0;
    let state = await this.engines.status(message.workspaceId, platform, registryJobId);
    while (
      state.status !== "completed" &&
      state.status !== "partial_success" &&
      state.status !== "failed" &&
      state.status !== "cancelled"
    ) {
      if (Date.now() >= nextWarningAt) {
        this.logger.warn(
          `${platform} job ${registryJobId} belum terminal setelah ${warningIntervalMs}ms; scheduler tetap menunggu agar urutan platform tidak dilanggar`,
        );
        nextWarningAt = Date.now() + warningIntervalMs;
      }
      pollCount += 1;
      // Long-running source scans (especially Instagram's official-media pass)
      // should keep advancing visibly without exhausting their whole platform
      // segment in the first few seconds. Timestamp still synchronizes every
      // poll; the integer percentage advances about every eight seconds.
      const withinPlatformProgress = Math.max(1, Math.floor(pollCount / 4));
      const liveProgress = Math.min(
        Math.max(platformStart, platformEnd - 1),
        platformStart + withinPlatformProgress,
      );
      await this.updateMissionProgress(message.workspaceId, message.executionId, {
        progress: liveProgress,
        currentPlatform: platform,
        currentTask,
        worker: `${platform}-engine`,
        retryCount,
        synchronizedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      await this.delay(2_000);
      state = await this.engines.status(message.workspaceId, platform, registryJobId);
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
    operationalFailedJobs = 0,
    selectedSourceSnapshot: Array<Record<string, unknown>> = [],
  ): Promise<Array<Record<string, unknown>>> {
    if (await this.isExecutionCancelled(message)) return [];
    const completedJobs = jobs.filter(
      (job) => job.records > 0 && this.isReportPlatform(job.platform),
    );
    const queries = this.queries(message, completedJobs);
    const storedSources = await this.datasetSourcesForSchedule(message, queries);
    if (completedJobs.length === 0 && storedSources.length === 0) return [];

    const searchReferences: ScrapingJobReferenceDto[] = jobs
      .filter((job) => this.isReportPlatform(job.platform))
      .map((job) => ({
        platform: job.platform as "instagram" | "tiktok" | "twitter" | "news",
        registryJobId: job.registryJobId,
        query: job.query,
        kind: "search" as const,
      }));
    const searchType = this.searchType(message);
    const context =
      typeof message.configuration.context === "string" && message.configuration.context.trim()
        ? message.configuration.context.trim()
        : `Analisa otomatis dari pantauan issue harian untuk ${queries.join(", ")}.`;
    const analysisContext = `Isu: ${queries.join(", ")}. ${context}`;

    if (await this.isExecutionCancelled(message)) return [];
    const references = [...searchReferences, ...commentReferences];
    const title = `Pantau Issue Harian - ${message.schedulerName ?? "Scheduler"} - ${new Intl.DateTimeFormat(
      "id-ID",
      {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Jakarta",
      },
    ).format(new Date())}`;
    const analysisStartedAt = Date.now();
    await this.updateMissionProgress(message.workspaceId, message.executionId, {
      progress: 97,
      currentPlatform: "report",
      currentTask: "Menyusun analisis dan laporan eksekutif",
      worker: "Report AI",
      retryCount: 0,
      synchronizedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const databaseAnalyzer = (
      this.reports as ReportService & {
        analyzeDatabaseSources?: ReportService["analyzeDatabaseSources"];
      }
    ).analyzeDatabaseSources;
    // A scheduled report must include records produced by this execution
    // immediately. Relying on Dataset Center alone created a race with async
    // ingestion: the engine jobs were completed, but the report could still
    // omit the second keyword (and commonly News) until a later refresh.
    // Scraper endpoints and request flow stay unchanged; this only reconciles
    // already completed job results with the persisted Dataset Center view.
    const batch = await this.reports.scrapingResults(message.workspaceId, {
      jobs: references,
    });
    const freshSources = this.extractSources(batch.items, message.configuration.relevanceMode);
    const scheduleCommentsBySource = new Map(
      freshSources
        .filter((source) => Array.isArray(source.analysisComments))
        .map((source) => [
          `${String(source.platform ?? "").toLocaleLowerCase()}|${this.normalizedSourceUrl(
            String(source.url ?? ""),
          )}`,
          Array.isArray(source.analysisComments) ? source.analysisComments : [],
        ]),
    );
    const reconciledCandidates = this.mergeReportSources(freshSources, storedSources);
    const scopedSources =
      selectedSourceSnapshot.length > 0
        ? this.reconcileFrozenReportSources(selectedSourceSnapshot, reconciledCandidates)
        : this.limitSourcesForSchedule(message, queries, reconciledCandidates);
    // Comment jobs were created for the frozen selection. A late Dataset
    // Center update may enrich those posts, but must not swap in an unqueued
    // post after comment collection and leave a false empty comment card.
    const scheduleScopedSources = scopedSources.map((source) => {
      const key = `${String(source.platform ?? "").toLocaleLowerCase()}|${this.normalizedSourceUrl(
        String(source.url ?? ""),
      )}`;
      const analysisComments = this.rankScheduleComments(scheduleCommentsBySource.get(key) ?? []);
      const platform = String(source.platform ?? "").toLocaleLowerCase();
      const topCommentsLimit = this.scheduledTopCommentsLimit(message, platform);
      return {
        ...source,
        analysisComments,
        // Persist the applied limit with every source. The history endpoint can
        // then hydrate fresh Dataset Center comments without falling back to a
        // hard-coded Top 10 and silently truncating per-platform custom limits.
        topCommentsLimit,
        topComments: analysisComments.slice(0, topCommentsLimit),
      };
    });
    const sources = await this.withDatasetPostIds(message.workspaceId, scheduleScopedSources);
    let generated;
    if (typeof databaseAnalyzer === "function") {
      generated = await this.withMissionHeartbeat(
        this.generateScheduledAnalysis(databaseAnalyzer, analysisContext, title, sources, message),
        message,
        {
          progress: 97,
          currentTask: "Menyusun analisis dan laporan eksekutif",
          worker: "Report AI",
        },
      );
    } else {
      // Compatibility path for isolated legacy unit doubles. Runtime production
      // always uses analyzeDatabaseSources and therefore reads only Database.
      generated = await this.withMissionHeartbeat(
        (async () => {
          return {
            analysis: await this.reports.summarizeScraping(message.workspaceId, message.userId, {
              context: analysisContext,
              jobs: references,
            }),
            intelligence: await this.reports.generateIntelligence(
              message.workspaceId,
              message.userId,
              {
                context: analysisContext,
                jobs: references,
              },
            ),
            whatsapp: {
              text: "",
              model: "not-generated",
              degraded: false,
              providerWarning: null,
            },
            commentStance: null,
          };
        })(),
        message,
        {
          progress: 97,
          currentTask: "Menyusun analisis dan laporan eksekutif",
          worker: "Report AI",
        },
      );
    }
    if (await this.isExecutionCancelled(message)) return [];
    const analysisDurationMs = Date.now() - analysisStartedAt;
    const analysis = {
      ...generated.analysis,
      failedJobs: operationalFailedJobs,
      pendingJobs: 0,
      partial: operationalFailedJobs > 0,
    };
    const intelligence = {
      ...generated.intelligence,
      failedJobs: operationalFailedJobs,
      pendingJobs: 0,
    };
    const displaySources = sources.map((source) => {
      const displaySource = { ...source };
      delete displaySource.analysisComments;
      displaySource.topComments = Array.isArray(source.topComments)
        ? source.topComments.slice(0, MAX_TOP_COMMENT_LIMIT)
        : [];
      return displaySource;
    });
    const scheduleCommentCorpus = sources.flatMap((source) => {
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

    await this.updateMissionProgress(message.workspaceId, message.executionId, {
      progress: 99,
      currentPlatform: "report",
      currentTask: "Menyimpan laporan eksekutif",
      worker: "Report Writer",
      retryCount: 0,
      synchronizedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    if (await this.isExecutionCancelled(message)) return [];

    const savedReport = await this.reports.create(message.workspaceId, message.userId, {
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
          topCommentsLimit: this.scheduledTopCommentsLimit(message),
          commentLimits: this.scheduledCommentLimits(message),
          jobs: references,
          generatedBy: "scheduler",
        },
        aiAnalysis: analysis,
        commentStanceAnalysis: generated.commentStance ?? null,
        intelligenceAnalysis: intelligence,
        whatsappSummary: generated.whatsapp.text,
        aiStatus: {
          degraded: analysis.degraded || intelligence.degraded || generated.whatsapp.degraded,
          models: [
            ...new Set(
              [analysis.model, intelligence.model, generated.whatsapp.model].filter(Boolean),
            ),
          ],
          providerWarnings: [
            ...new Set(
              [
                analysis.providerWarning,
                intelligence.providerWarning,
                generated.whatsapp.providerWarning,
              ].filter((value): value is string => Boolean(value)),
            ),
          ],
        },
        processingMetrics: {
          queuedAt: message.queuedAt,
          reportStartedAt: new Date(analysisStartedAt).toISOString(),
          reportFinishedAt: new Date().toISOString(),
          analysisDurationMs,
          totalDurationMs: Math.max(0, Date.now() - Date.parse(message.queuedAt)),
        },
        scheduleCommentCorpus,
        sources: displaySources,
      },
    });
    this.logger.log(
      JSON.stringify({
        event: "AI_ANALYSIS_REPORT_SAVED",
        analysisJobId: message.executionId,
        reportId:
          typeof (savedReport as { id?: unknown } | undefined)?.id === "string"
            ? (savedReport as { id: string }).id
            : null,
        executionId: message.executionId,
        durationMs: analysisDurationMs,
        status:
          analysis.degraded || intelligence.degraded || generated.whatsapp.degraded
            ? "DEGRADED"
            : "SUCCESS",
      }),
    );
    return displaySources;
  }

  private async generateScheduledAnalysis(
    databaseAnalyzer: ReportService["analyzeDatabaseSources"],
    context: string,
    title: string,
    sources: Array<Record<string, unknown>>,
    message: SchedulerQueueMessage,
  ): ReturnType<ReportService["analyzeDatabaseSources"]> {
    const attempts = this.scheduledAnalysisAttempts();
    const timeoutMs = this.scheduledAnalysisTimeoutMs(sources);
    let attempted = 0;
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      attempted = attempt;
      const controller = new AbortController();
      try {
        return await this.withExecutionCancellation(
          this.withTimeout(
            databaseAnalyzer.call(this.reports, context, title, sources, {
              requireLiveAi: true,
              analysisJobId: message.executionId,
              signal: controller.signal,
              onProgress: async (progress) => {
                const stage = String(progress.stage ?? "analysis");
                const status = String(progress.status ?? "running");
                const platform =
                  typeof progress.platform === "string" ? progress.platform : "report";
                await this.updateMissionProgressFromAiStage(
                  message.workspaceId,
                  message.executionId,
                  stage,
                  status,
                  platform,
                  progress.completed,
                  progress.total,
                );
              },
            }),
            timeoutMs,
            `Analisis AI schedule melewati batas waktu ${timeoutMs}ms`,
            () => controller.abort(),
          ),
          message,
          () => controller.abort(),
        );
      } catch (error) {
        if (
          this.isExecutionCancellationError(error) ||
          (await this.isExecutionCancelled(message))
        ) {
          controller.abort();
          throw this.executionCancellationError();
        }
        lastError = error;
        const errorMessage = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `Analisis AI schedule gagal pada percobaan ${attempt}/${attempts}: ${errorMessage}`,
        );
        if (this.isScheduledAnalysisTimeout(error)) break;
        if (attempt < attempts) {
          await this.withExecutionCancellation(
            this.delay(this.scheduledAnalysisRetryDelayMs(attempt)),
            message,
          );
        }
      }
    }
    const finalMessage =
      lastError instanceof Error ? lastError.message : "Analisis AI schedule gagal setelah retry";
    this.logger.warn(
      `Provider AI belum stabil setelah ${attempted} percobaan (${finalMessage}); laporan schedule tetap dibentuk dengan fallback terstruktur dari data valid yang tersedia`,
    );
    const fallback = await databaseAnalyzer.call(this.reports, context, title, sources, {
      requireLiveAi: false,
      skipLiveAi: true,
    });
    const providerWarning = this.scheduledAiFailureMessage(lastError);
    return {
      ...fallback,
      analysis: { ...fallback.analysis, providerWarning },
      intelligence: { ...fallback.intelligence, providerWarning },
      whatsapp: { ...fallback.whatsapp, providerWarning },
    };
  }

  private scheduledAnalysisAttempts(): number {
    const configured = Number(process.env.SCHEDULER_AI_ANALYSIS_ATTEMPTS ?? 2);
    return Number.isFinite(configured) ? Math.min(4, Math.max(1, Math.trunc(configured))) : 2;
  }

  private scheduledAiFailureMessage(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error ?? "");
    if (/\b(?:401|403)\b|unauthori[sz]ed|invalid.*(?:key|token)/i.test(message)) {
      return "Pemeriksaan otomatis gagal: API key atau hak akses combo ditolak provider.";
    }
    if (/\b429\b|quota|credit|balance|token.*(?:habis|exhaust|limit)/i.test(message)) {
      return "Pemeriksaan otomatis gagal: kuota combo habis atau terkena pembatasan sementara.";
    }
    if (/\b524\b|cloudflare|timed?\s*out|batas waktu|abort/i.test(message)) {
      return "Pemeriksaan otomatis gagal: combo aktif melewati batas waktu provider setelah reconnect dan retry.";
    }
    if (/tidak ada combo|belum dikonfigurasi/i.test(message)) {
      return "Pemeriksaan otomatis gagal: tidak ada combo AI aktif yang dapat digunakan.";
    }
    return "Pemeriksaan otomatis gagal: seluruh route AI tidak menyelesaikan analisis; laporan lokal terstruktur digunakan.";
  }

  private scheduledAnalysisTimeoutMs(sources: Array<Record<string, unknown>>): number {
    // ReportService owns the dynamic deadline. Keep this outer watchdog 30 seconds
    // longer so it never cancels a valid final response while it is being persisted.
    const timeoutResolver = (this.reports as Partial<ReportService>).analysisTimeoutMs;
    if (typeof timeoutResolver === "function") {
      return Math.min(3_630_000, timeoutResolver.call(this.reports, sources) + 30_000);
    }

    // Retain compatibility with lightweight workers/tests that inject only the
    // analyzer method, while production always delegates to ReportService.
    const configured = Number(process.env.SCHEDULER_AI_ANALYSIS_TIMEOUT_MS ?? 1_020_000);
    return Number.isFinite(configured)
      ? Math.min(3_600_000, Math.max(1_000, Math.trunc(configured)))
      : 1_020_000;
  }

  private isScheduledAnalysisTimeout(error: unknown): boolean {
    return error instanceof Error && error.name === "ScheduledAnalysisTimeoutError";
  }

  private executionCancellationError(): Error {
    const error = new Error("Scheduler execution cancelled during AI analysis");
    error.name = "SchedulerExecutionCancelledError";
    return error;
  }

  private isExecutionCancellationError(error: unknown): boolean {
    return error instanceof Error && error.name === "SchedulerExecutionCancelledError";
  }

  private async withExecutionCancellation<T>(
    work: Promise<T>,
    message: SchedulerQueueMessage,
    onCancel?: () => void,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const cancellation = new Promise<never>((_resolve, reject) => {
      const check = async (): Promise<void> => {
        try {
          const cancelled = await this.isExecutionCancelled(message);
          if (settled) return;
          if (cancelled) {
            onCancel?.();
            reject(this.executionCancellationError());
            return;
          }
        } catch {
          // A transient repository read must not abort a valid analysis. The
          // next poll will retry while the underlying work remains active.
        }
        if (!settled) timer = setTimeout(() => void check(), 1_000);
      };
      void check();
    });

    try {
      return await Promise.race([work, cancellation]);
    } finally {
      settled = true;
      if (timer) clearTimeout(timer);
    }
  }

  private async withTimeout<T>(
    work: Promise<T>,
    timeoutMs: number,
    message: string,
    onTimeout?: () => void,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        onTimeout?.();
        const error = new Error(message);
        error.name = "ScheduledAnalysisTimeoutError";
        reject(error);
      }, timeoutMs);
    });
    try {
      return await Promise.race([work, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async updateMissionProgressFromAiStage(
    workspaceId: string,
    executionId: string,
    stage: string,
    status: string,
    platform: string,
    completed: unknown,
    total: unknown,
  ): Promise<void> {
    const labels: Record<string, string> = {
      preparing_analysis: "Menyiapkan analisis AI",
      comment_stance: "Mengklasifikasikan komentar pro, kontra, dan netral",
      platform_analysis: `Menganalisis platform ${platform}`,
      cross_platform_synthesis: "Menyusun sintesis lintas platform",
      executive_analysis: "Menyusun analisis eksekutif",
      report_generation: "Membentuk laporan dan Copy WA",
    };
    const completedCount = typeof completed === "number" ? completed : 0;
    const totalCount = typeof total === "number" && total > 0 ? total : 1;
    const progress = Math.min(99, 97 + Math.floor((completedCount / totalCount) * 2));
    await this.updateMissionProgress(workspaceId, executionId, {
      progress,
      currentPlatform: platform,
      currentTask: `${labels[stage] ?? "Memproses analisis AI"}${
        status === "degraded" ? " (fallback parsial)" : status === "retry" ? " (retry)" : ""
      }`,
      worker: "Report AI",
      synchronizedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }

  private scheduledAnalysisRetryDelayMs(attempt: number): number {
    const configured = Number(process.env.SCHEDULER_AI_ANALYSIS_RETRY_DELAY_MS ?? 15_000);
    const base = Number.isFinite(configured) ? Math.max(1_000, Math.trunc(configured)) : 15_000;
    return Math.min(60_000, base * attempt);
  }

  private async enrichScheduledComments(
    message: SchedulerQueueMessage,
    searchReferences: ScrapingJobReferenceDto[],
    storedSources: Array<Record<string, unknown>> = [],
  ): Promise<ScrapingJobReferenceDto[]> {
    if (await this.isExecutionCancelled(message)) return [];
    if (
      message.configuration.type !== "engine_actor_group" ||
      message.configuration.includeTopComments !== true
    ) {
      return [];
    }
    const commentLimits = this.scheduledCommentLimits(message);
    const maxPostsPerPlatform = this.scheduledPostLimits(message);
    const queueContext = {
      schedulerExecutionId: message.executionId,
      maxPostsPerPlatform,
      commentBudgetsPerPost: commentLimits,
      commentSelectionStrategy: this.scheduledCommentSelectionStrategy(message),
      maxRetries: Math.max(0, Math.trunc(Number(message.maxRetries ?? 0))),
      retryDelaySeconds: Math.max(1, Math.trunc(Number(message.retryDelaySeconds ?? 1))),
      ...(message.queuePriority !== undefined
        ? { priority: Math.min(5, Math.max(1, Math.trunc(message.queuePriority))) }
        : {}),
    };
    const emptyEnrichment: Awaited<ReturnType<ReportService["enrichComments"]>> = {
      requestedPosts: 0,
      queuedJobs: 0,
      requestedByPlatform: { instagram: 0, tiktok: 0, twitter: 0 },
      queuedByPlatform: {},
      jobs: [],
      errors: [],
      createdAt: new Date().toISOString(),
    };
    const datasetEnricher = (
      this.reports as ReportService & {
        enrichDatasetComments?: ReportService["enrichDatasetComments"];
      }
    ).enrichDatasetComments;
    let enrichment: Awaited<ReturnType<ReportService["enrichComments"]>> = emptyEnrichment;
    let expectedCommentTargets = 0;
    let combinedSources: Array<Record<string, unknown>> = [];
    if (typeof datasetEnricher === "function") {
      let freshSources: Array<Record<string, unknown>> = [];
      if (searchReferences.length > 0) {
        const batch = await this.reports
          .scrapingResults(message.workspaceId, { jobs: searchReferences })
          .catch(() => null);
        if (batch) {
          freshSources = this.extractSources(batch.items, message.configuration.relevanceMode);
        }
      }
      // A platform can already have part of its requested sample in the
      // execution snapshot while the search job supplies only the missing
      // records. Reconcile both portions before creating comment jobs.
      // `storedSources` is the execution's frozen collection snapshot. Re-querying
      // Dataset Center here can admit rows ingested after the result cards were
      // selected, producing progress such as 1/48 while the execution exposes
      // only 46 final TikTok posts. Keep both the comment queue and its denominator
      // on that same snapshot. The reload remains only for compatibility callers
      // that do not provide an execution snapshot.
      const persistedSources =
        storedSources.length === 0 && this.prisma
          ? await this.datasetSourcesForSchedule(message, this.queries(message, [])).catch(
              (error: unknown) => {
                this.logger.warn(
                  `Dataset komentar execution ${message.executionId} tidak dapat dimuat ulang: ${
                    error instanceof Error ? error.message : "unknown error"
                  }; memakai sumber yang sudah tersedia`,
                );
                return [];
              },
            )
          : [];
      const selectedSources = this.limitSourcesForSchedule(
        message,
        this.queries(message, []),
        this.mergeReportSources(freshSources, [...storedSources, ...persistedSources]),
      );
      // Large active executions omit raw EngineJob payloads from the detail API.
      // Persist the complete selected post set so the live Dataset cards do not
      // collapse to only posts that happen to have a comment job.
      const selectedSourceSnapshot = this.selectedSourceSnapshot(selectedSources);
      combinedSources = this.eligibleScheduledCommentSources(message, selectedSources);
      this.logger.log(
        JSON.stringify({
          event: "scheduler_comment_targets_selected",
          executionId: message.executionId,
          selectedPostsByPlatform: this.selectedPlatformCoverage(
            this.configuredPlatforms(message),
            selectedSources,
          ),
          commentTargetsByPlatform: this.selectedPlatformCoverage(
            this.configuredPlatforms(message),
            combinedSources,
          ),
          skippedWithoutComments: Math.max(0, selectedSources.length - combinedSources.length),
          sourceSnapshot: storedSources.length > 0 ? "execution" : "dataset_fallback",
          executionSnapshotSources: storedSources.length,
          freshSearchSources: freshSources.length,
          fallbackDatasetSources: persistedSources.length,
        }),
      );
      // Publish the same engagement/date-qualified selection used by the
      // detail cards before comment workers start. Raw engine totals remain in
      // scrapedDatasets for diagnostics, but must never become the public
      // "hasil" count or the comment denominator.
      await this.updateMissionProgress(message.workspaceId, message.executionId, {
        datasets: this.selectedPlatformCoverage(this.configuredPlatforms(message), selectedSources),
        selectedSources: selectedSourceSnapshot,
        currentPlatform: null,
        currentTask: "Menyiapkan antrean komentar",
        worker: "comment-queue",
        retryCount: 0,
        retryAt: null,
        updatedAt: new Date().toISOString(),
      });
      expectedCommentTargets = combinedSources.filter((source) =>
        ["instagram", "tiktok", "twitter"].includes(
          String(source.platform ?? "").toLocaleLowerCase(),
        ),
      ).length;
      if (combinedSources.length > 0) {
        enrichment = await datasetEnricher.call(
          this.reports,
          message.workspaceId,
          message.userId,
          {
            investigationId: message.investigationId,
            sources: combinedSources,
            // Queue all selected social records once. ReportService keeps the
            // resulting jobs grouped by platform, avoiding repeated browser
            // engine cold-starts while retaining the same URL endpoints.
            maxPostsPerPlatform: Math.max(
              1,
              ...(["instagram", "tiktok", "twitter"] as const).map(
                (platform) =>
                  combinedSources.filter((source) => source.platform === platform).length,
              ),
            ),
            commentBudgetsPerPost: commentLimits,
          },
          queueContext,
        );
      }
    } else if (searchReferences.length > 0) {
      // Compatibility path for older integrations that do not yet expose the
      // Dataset Center enrichment method.
      enrichment = await this.reports.enrichComments(
        message.workspaceId,
        message.userId,
        {
          investigationId: message.investigationId,
          jobs: searchReferences,
          commentLimits,
        },
        queueContext,
      );
    }
    const requestedPosts = Number(enrichment.requestedPosts ?? enrichment.jobs.length);
    const queuedJobs = Number(enrichment.queuedJobs ?? enrichment.jobs.length);
    const queueErrors = Array.isArray(enrichment.errors) ? enrichment.errors : [];
    const requestedByPlatform = this.jsonRecord(enrichment.requestedByPlatform);
    const queuedByPlatform = this.jsonRecord(enrichment.queuedByPlatform);
    await this.updateMissionProgress(message.workspaceId, message.executionId, {
      commentCoverage: {
        expectedPosts: Math.max(requestedPosts, expectedCommentTargets),
        queuedPosts: queuedJobs,
        expectedByPlatform: Object.fromEntries(
          (["instagram", "tiktok", "twitter"] as const).map((platform) => {
            const persisted = Number(requestedByPlatform?.[platform]);
            const reconciled = combinedSources.filter(
              (source) => String(source.platform ?? "").toLocaleLowerCase() === platform,
            ).length;
            return [
              platform,
              Number.isFinite(persisted) ? Math.max(0, Math.trunc(persisted)) : reconciled,
            ];
          }),
        ),
        queuedByPlatform: Object.fromEntries(
          (["instagram", "tiktok", "twitter"] as const).map((platform) => {
            const persisted = Number(queuedByPlatform?.[platform]);
            const queued = enrichment.jobs.filter((job) => job.platform === platform).length;
            return [
              platform,
              Number.isFinite(persisted) ? Math.max(0, Math.trunc(persisted)) : queued,
            ];
          }),
        ),
        updatedAt: new Date().toISOString(),
      },
      updatedAt: new Date().toISOString(),
    });
    const expectedSocialCoverage = [...searchReferences, ...storedSources].some(
      (reference) =>
        reference.platform === "instagram" ||
        reference.platform === "tiktok" ||
        reference.platform === "twitter",
    );
    if (expectedSocialCoverage && requestedPosts === 0) {
      this.logger.warn(
        `Tidak ada URL komentar yang dapat diantrikan untuk execution ${message.executionId}; laporan tetap dibuat dari posting yang tersedia`,
      );
      return [];
    }
    if (
      queueErrors.length > 0 ||
      queuedJobs < requestedPosts ||
      (expectedCommentTargets > 0 && requestedPosts !== expectedCommentTargets)
    ) {
      const details = queueErrors
        .map((error) => {
          const record = this.jsonRecord(error);
          return String(record?.message ?? "comment actor gagal dibuat");
        })
        .join("; ");
      this.logger.warn(
        `Enrichment komentar parsial untuk execution ${message.executionId} (${queuedJobs}/${Math.max(requestedPosts, expectedCommentTargets)} job dibuat)${
          details ? `: ${details}` : ""
        }; laporan tetap dibuat dari komentar yang berhasil tersedia`,
      );
    }
    let references: ScrapingJobReferenceDto[] = [];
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
    const commentDeadlineAt = Date.now() + timeoutMs;
    const warningIntervalMs = Math.min(300_000, Math.max(60_000, Math.trunc(timeoutMs / 2)));
    let nextWarningAt = Date.now() + warningIntervalMs;
    let pendingReferences = references;
    let commentRetryAttempt = 0;
    const stoppedPlatforms = new Set<string>();
    for (;;) {
      if (await this.isExecutionCancelled(message)) {
        await this.cancelCommentReferences(message, references);
        return [];
      }
      const batch = await this.reports.scrapingResults(message.workspaceId, {
        jobs: references,
      });
      const terminalStatuses = new Set(["completed", "partial_success", "failed", "cancelled"]);
      const pendingItems = batch.items.filter((item) => !terminalStatuses.has(String(item.status)));

      // A single challenged/cooldown session is quarantined by its engine and
      // healthy sessions continue. Stop the platform only when the engine
      // explicitly reports that every usable session/lane is unavailable.
      const newlyStoppedPlatforms = new Set(
        batch.items
          .filter((item) => ["failed", "cancelled"].includes(String(item.status)))
          .flatMap((item) => {
            const platform = String(item.platform ?? "");
            return commentFailureStopsPlatform(String(item.errorMessage ?? "")) &&
              platform &&
              !stoppedPlatforms.has(platform)
              ? [platform]
              : [];
          }),
      );
      for (const platform of newlyStoppedPlatforms) {
        stoppedPlatforms.add(platform);
        const blockedReferences = pendingItems
          .filter((item) => String(item.platform) === platform)
          .map((item) => ({
            platform: item.platform,
            registryJobId: item.registryJobId,
            query: item.query,
            kind: "comments" as const,
            ...(typeof item.parentPostUrl === "string"
              ? { parentPostUrl: item.parentPostUrl }
              : {}),
          }));
        if (blockedReferences.length === 0) continue;
        await this.cancelCommentReferences(message, blockedReferences, false);
        this.logger.warn(
          JSON.stringify({
            event: "scheduler_comment_platform_circuit_open",
            executionId: message.executionId,
            platform,
            cancelledJobs: blockedReferences.length,
          }),
        );
        await this.updateMissionProgress(message.workspaceId, message.executionId, {
          currentPlatform: platform,
          currentTask: `${this.commentPlatformLabel(platform)} dihentikan: cooldown/session tidak tersedia; lanjutkan platform lain`,
          worker: "Comment Circuit Breaker",
          updatedAt: new Date().toISOString(),
        });
      }

      if (batch.pending > 0 && Date.now() >= commentDeadlineAt) {
        const timedOutReferences = pendingItems.map((item) => ({
          platform: item.platform,
          registryJobId: item.registryJobId,
          query: item.query,
          kind: "comments" as const,
          ...(typeof item.parentPostUrl === "string" ? { parentPostUrl: item.parentPostUrl } : {}),
        }));
        await this.cancelCommentReferences(message, timedOutReferences, false);
        const successfulIds = new Set(
          batch.items
            .filter((item) => ["completed", "partial_success"].includes(String(item.status)))
            .map((item) => String(item.registryJobId)),
        );
        const platformDiagnostics = Object.fromEntries(
          (["instagram", "tiktok", "twitter"] as const).map((platform) => {
            const platformItems = batch.items.filter(
              (item) => String(item.platform).toLocaleLowerCase() === platform,
            );
            return [
              platform,
              {
                requested: platformItems.length,
                completed: platformItems.filter((item) =>
                  ["completed", "partial_success"].includes(String(item.status)),
                ).length,
                failed: platformItems.filter((item) =>
                  ["failed", "cancelled"].includes(String(item.status)),
                ).length,
                pending: platformItems.filter((item) => !terminalStatuses.has(String(item.status)))
                  .length,
              },
            ];
          }),
        );
        this.logger.warn(
          JSON.stringify({
            event: "scheduler_comment_deadline_reached",
            executionId: message.executionId,
            timeoutMs,
            completedJobs: successfulIds.size,
            cancelledJobs: timedOutReferences.length,
            platforms: platformDiagnostics,
          }),
        );
        await this.updateMissionProgress(message.workspaceId, message.executionId, {
          progress: 96,
          currentPlatform: "comments",
          currentTask: `Batas waktu komentar tercapai; lanjut dengan ${successfulIds.size}/${references.length} postingan berhasil`,
          worker: "Comment Deadline Controller",
          updatedAt: new Date().toISOString(),
        });
        return references.filter((reference) => successfulIds.has(reference.registryJobId));
      }
      if (batch.pending === 0) {
        const failedComments = batch.items.filter((item) =>
          ["failed", "cancelled"].includes(String(item.status)),
        );
        const retryableFailedComments = failedComments.filter((item) => {
          const failure = classifyEngineFailure(String(item.errorMessage ?? ""));
          return failure?.retryable !== false;
        });
        const requiresFalseEmptyRecovery = retryableFailedComments.some((item) =>
          /komentar TikTok kosong|hasil harus dicoba ulang|EMPTY_DEADLINE_REACHED/i.test(
            String(item.errorMessage ?? ""),
          ),
        );
        const maximumCommentRetries = Math.max(
          this.maximumScheduledCommentRetries(),
          requiresFalseEmptyRecovery ? 1 : 0,
        );
        if (
          retryableFailedComments.length > 0 &&
          typeof datasetEnricher === "function" &&
          combinedSources.length > 0 &&
          commentRetryAttempt < maximumCommentRetries
        ) {
          const referenceById = new Map(
            references.map((reference) => [reference.registryJobId, reference]),
          );
          const failedTargets = new Set(
            retryableFailedComments
              .map((item) => {
                const registryJobId = String(item.registryJobId ?? "");
                return String(
                  item.parentPostUrl ?? referenceById.get(registryJobId)?.parentPostUrl ?? "",
                );
              })
              .map((url) => this.normalizedSourceUrl(url))
              .filter(Boolean),
          );
          const retrySources = combinedSources.filter((source) =>
            failedTargets.has(
              this.normalizedSourceUrl(String(source.url ?? source.sourceUrl ?? "")),
            ),
          );
          if (retrySources.length > 0) {
            commentRetryAttempt += 1;
            const retryWaitMs = Math.max(
              1_000,
              Math.trunc(Number(message.retryDelaySeconds ?? 1) * 1_000 * commentRetryAttempt),
            );
            await this.updateMissionProgress(message.workspaceId, message.executionId, {
              progress: 95,
              currentPlatform: String(retrySources[0]?.platform ?? "comments"),
              currentTask: `Retry komentar ${commentRetryAttempt}/${maximumCommentRetries} untuk ${retrySources.length} postingan`,
              worker: "Comment Retry Controller",
              retryCount: commentRetryAttempt,
              retryAt: new Date(Date.now() + retryWaitMs).toISOString(),
              updatedAt: new Date().toISOString(),
            });
            await this.delay(retryWaitMs);
            if (await this.isExecutionCancelled(message)) {
              await this.cancelCommentReferences(message, references);
              return [];
            }
            const retried = await datasetEnricher.call(
              this.reports,
              message.workspaceId,
              message.userId,
              {
                investigationId: message.investigationId,
                sources: retrySources,
                maxPostsPerPlatform: Math.max(
                  1,
                  ...(["instagram", "tiktok", "twitter"] as const).map(
                    (platform) =>
                      retrySources.filter((source) => source.platform === platform).length,
                  ),
                ),
                commentBudgetsPerPost: commentLimits,
              },
              {
                ...queueContext,
                maxRetries: 0,
                retryCount: commentRetryAttempt,
                finalRecovery: commentRetryAttempt >= maximumCommentRetries,
              },
            );
            const retryReferences = retried.jobs.flatMap<ScrapingJobReferenceDto>((job) => {
              if (
                (job.platform !== "instagram" &&
                  job.platform !== "tiktok" &&
                  job.platform !== "twitter") ||
                typeof job.registryJobId !== "string" ||
                typeof job.query !== "string"
              ) {
                return [];
              }
              return [
                {
                  platform: job.platform,
                  registryJobId: job.registryJobId,
                  query: job.query,
                  kind: "comments",
                  ...(typeof job.parentPostUrl === "string"
                    ? { parentPostUrl: job.parentPostUrl }
                    : {}),
                },
              ];
            });
            if (retryReferences.length > 0) {
              const retriedTargets = new Set(
                retryReferences
                  .map((reference) =>
                    this.normalizedSourceUrl(String(reference.parentPostUrl ?? "")),
                  )
                  .filter(Boolean),
              );
              references = [
                ...references.filter(
                  (reference) =>
                    !retriedTargets.has(
                      this.normalizedSourceUrl(String(reference.parentPostUrl ?? "")),
                    ),
                ),
                ...retryReferences,
              ];
              pendingReferences = retryReferences;
              continue;
            }
          }
        }
        if (failedComments.length > 0) {
          this.logger.warn(
            `Enrichment komentar parsial untuk ${failedComments
              .map((item) => {
                const target = String(item.parentPostUrl ?? item.query ?? "post");
                const detail = String(item.errorMessage ?? item.status ?? "gagal");
                return `${item.platform}:${target} (${detail})`;
              })
              .join(", ")}. Laporan tetap dibuat dari komentar yang berhasil tersedia.`,
          );
        }
        const failedIds = new Set(
          failedComments
            .map((item) => item.registryJobId)
            .filter((id): id is string => typeof id === "string" && id.length > 0),
        );
        return references.filter((reference) => !failedIds.has(reference.registryJobId));
      }
      pendingReferences = batch.items
        .filter((item) => !terminalStatuses.has(String(item.status)))
        .map((item) => ({
          platform: item.platform,
          registryJobId: item.registryJobId,
          query: item.query,
          kind: "comments" as const,
          ...(typeof item.parentPostUrl === "string" ? { parentPostUrl: item.parentPostUrl } : {}),
        }));
      const pendingPlatform = pendingReferences[0]?.platform ?? "comments";
      const platformReferences = references.filter(
        (reference) => reference.platform === pendingPlatform,
      );
      const platformPending = pendingReferences.filter(
        (reference) => reference.platform === pendingPlatform,
      );
      const completedComments = references.length - pendingReferences.length;
      const completedPlatformComments = platformReferences.length - platformPending.length;
      await this.updateMissionProgress(message.workspaceId, message.executionId, {
        progress: Math.min(
          96,
          91 + Math.round((completedComments / Math.max(1, references.length)) * 5),
        ),
        currentPlatform: pendingPlatform,
        currentTask: `Mengambil komentar ${this.commentPlatformLabel(pendingPlatform)} - Post ${Math.min(completedPlatformComments + 1, platformReferences.length)}/${platformReferences.length}`,
        worker: `${pendingPlatform}-comment-worker`,
        commentProgress: Object.fromEntries(
          (["instagram", "tiktok", "twitter"] as const).flatMap((platform) => {
            const total = references.filter((reference) => reference.platform === platform).length;
            if (total === 0) return [];
            const pending = pendingReferences.filter(
              (reference) => reference.platform === platform,
            ).length;
            return [[platform, { completed: total - pending, total }]];
          }),
        ),
        retryCount: 0,
        synchronizedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      if (Date.now() >= nextWarningAt) {
        this.logger.warn(
          `Masih menunggu ${pendingReferences.length} job komentar untuk execution ${message.executionId}; platform berikutnya belum akan dijalankan`,
        );
        nextWarningAt = Date.now() + warningIntervalMs;
      }
      await this.delay(2_000);
    }
  }

  private eligibleScheduledCommentSources(
    message: SchedulerQueueMessage,
    sources: Array<Record<string, unknown>>,
  ): Array<Record<string, unknown>> {
    const queries = this.queries(message, []);
    const enabledPlatforms = new Set<string>(
      this.configuredPlatforms(message).filter((platform) => platform !== "news"),
    );
    const excludedTerms = (message.configuration.excludedTerms ?? [])
      .map((term) => normalizeEntityText(term))
      .filter(Boolean);
    const { from, to } = this.scheduledSourceDateBounds(message);
    const eligible = this.limitSourcesForSchedule(message, queries, sources).filter((source) => {
      const platform = String(source.platform ?? "").toLocaleLowerCase();
      if (!enabledPlatforms.has(platform)) return false;
      if (
        !queries.some((query) =>
          this.sourceAttributedToQuery(source, query, this.queryMode(message)),
        )
      )
        return false;
      const sourceText = ` ${normalizeEntityText(this.sourceSearchText(source))} `;
      if (excludedTerms.some((term) => sourceText.includes(` ${term} `))) return false;
      const postedAt = new Date(String(source.postedAt ?? ""));
      const withinSchedule =
        Number.isFinite(postedAt.getTime()) &&
        postedAt.getTime() >= from.getTime() &&
        postedAt.getTime() <= to.getTime();
      if (!withinSchedule) return false;

      // A comment job is useful only for a post whose search/detail metadata
      // declares comments or already contains comment records. Previously all
      // final posts were queued, so high-view posts with zero comments consumed
      // the shared deadline while genuinely commented posts waited behind them.
      return (
        this.scheduledSourceCommentCount(source) > 0 ||
        (Array.isArray(source.topComments) && source.topComments.length > 0)
      );
    });
    // limitSourcesForSchedule already applies the final per-platform request
    // cap. Comment coverage is intentionally a subset of those final cards.
    return eligible;
  }

  private selectedSourceSnapshot(sources: Array<Record<string, unknown>>): Prisma.InputJsonArray {
    return sources.map((source) => ({
      ...(typeof source.datasetPostId === "string" && source.datasetPostId
        ? { datasetPostId: source.datasetPostId }
        : {}),
      platform: String(source.platform ?? ""),
      query: String(source.query ?? ""),
      matchedQueries: Array.isArray(source.matchedQueries)
        ? source.matchedQueries.map(String).filter(Boolean)
        : [],
      author: String(source.author ?? ""),
      caption: String(source.caption ?? ""),
      url: String(source.url ?? ""),
      imageUrl: String(source.imageUrl ?? ""),
      postedAt: String(source.postedAt ?? ""),
      likesCount: Math.max(0, Number(source.likesCount ?? 0) || 0),
      commentsCount: Math.max(0, Number(source.commentsCount ?? 0) || 0),
      viewsCount: Math.max(0, Number(source.viewsCount ?? 0) || 0),
      sharesCount: Math.max(0, Number(source.sharesCount ?? 0) || 0),
      topComments: [],
    })) as Prisma.InputJsonArray;
  }

  private reconcileFrozenReportSources(
    selectedSources: Array<Record<string, unknown>>,
    candidates: Array<Record<string, unknown>>,
  ): Array<Record<string, unknown>> {
    const candidatesByIdentity = new Map(
      candidates.map((candidate) => [
        `${String(candidate.platform ?? "").toLocaleLowerCase()}|${this.normalizedSourceUrl(
          String(candidate.url ?? candidate.sourceUrl ?? ""),
        )}`,
        candidate,
      ]),
    );
    return selectedSources.map((selected) => {
      const identity = `${String(selected.platform ?? "").toLocaleLowerCase()}|${this.normalizedSourceUrl(
        String(selected.url ?? selected.sourceUrl ?? ""),
      )}`;
      const enriched = candidatesByIdentity.get(identity);
      return enriched ? { ...selected, ...enriched } : selected;
    });
  }

  private scheduledSourceCommentCount(source: Record<string, unknown>): number {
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

  private async hydrateScheduledMetrics(
    message: SchedulerQueueMessage,
    queries: string[],
    sources: Array<Record<string, unknown>>,
    existingJobs: ExistingEngineJob[],
  ): Promise<ScheduledMetricHydrationResult> {
    const result: ScheduledMetricHydrationResult = {
      sources: [...sources],
      jobs: [],
      attempted: {},
      succeeded: {},
      failed: {},
    };
    if (message.configuration.type !== "engine_actor_group") return result;

    const { from, to } = this.scheduledSourceDateBounds(message);
    const desired = Math.max(1, this.scheduledQueryTarget(message) * Math.max(1, queries.length));
    const enabled = new Set(this.configuredPlatforms(message));
    for (const platform of ["instagram", "tiktok", "twitter"] as SourcePlatform[]) {
      const displayFilter = message.configuration.displayFilters?.[platform];
      if (!enabled.has(platform) || !displayFilter || !this.hasDisplayThreshold(displayFilter)) {
        continue;
      }

      const relevant = () =>
        result.sources.filter((source) => {
          if (String(source.platform ?? "").toLocaleLowerCase() !== platform) return false;
          const postedAt = new Date(String(source.postedAt ?? ""));
          if (
            !Number.isFinite(postedAt.getTime()) ||
            postedAt.getTime() < from.getTime() ||
            postedAt.getTime() > to.getTime()
          ) {
            return false;
          }
          return queries.some((query) =>
            this.sourceMatchesScheduledQuery(source, query, this.queryMode(message)),
          );
        });
      const qualifiedCount = () =>
        relevant().filter(
          (source) =>
            this.scheduledDisplayMetricsComplete(message, source) &&
            this.passesScheduledDisplayFilter(message, source),
        ).length;
      if (qualifiedCount() >= desired) continue;

      const pending = new Map<string, Record<string, unknown>>();
      for (const source of relevant()) {
        if (this.scheduledDisplayMetricsComplete(message, source)) continue;
        const identity = this.normalizedSourceUrl(String(source.url ?? source.sourceUrl ?? ""));
        if (identity) pending.set(identity, source);
      }
      const ordered = [...pending.values()].sort((left, right) => {
        const engagement = this.sourceEngagement(right) - this.sourceEngagement(left);
        if (engagement !== 0) return engagement;
        return (
          new Date(String(right.postedAt ?? "")).getTime() -
          new Date(String(left.postedAt ?? "")).getTime()
        );
      });

      for (const source of ordered) {
        if (qualifiedCount() >= desired || (await this.isExecutionCancelled(message))) break;
        result.attempted[platform] = (result.attempted[platform] ?? 0) + 1;
        const task = this.metricHydrationTask(message, platform, source, queries[0] ?? "");
        if (!task) {
          result.failed[platform] = (result.failed[platform] ?? 0) + 1;
          continue;
        }
        await this.updateMissionProgress(message.workspaceId, message.executionId, {
          currentPlatform: platform,
          currentTask: `Melengkapi metrik ${platform} ${result.attempted[platform]}`,
          worker: `${platform}-metric-hydration`,
          updatedAt: new Date().toISOString(),
        });
        try {
          const hydratedJob = {
            ...(await this.executeTask({ ...message, maxRetries: 0 }, task, existingJobs)),
            purpose: "metric_hydration" as const,
          };
          result.jobs.push(hydratedJob);
          if (hydratedJob.status !== "completed" || hydratedJob.records <= 0) {
            result.failed[platform] = (result.failed[platform] ?? 0) + 1;
            continue;
          }
          const batch = await this.reports.scrapingResults(message.workspaceId, {
            jobs: [
              {
                platform: platform as "instagram" | "tiktok" | "twitter",
                registryJobId: hydratedJob.registryJobId,
                query: hydratedJob.query,
                kind: "search",
              },
            ],
          });
          const extracted = this.extractSources(batch.items, message.configuration.relevanceMode);
          const merged = this.mergeReportSources(extracted, result.sources);
          const hydratedIdentity = this.normalizedSourceUrl(
            String(source.url ?? source.sourceUrl ?? ""),
          );
          const hydratedSource = merged.find(
            (candidate) =>
              String(candidate.platform ?? "").toLocaleLowerCase() === platform &&
              this.normalizedSourceUrl(String(candidate.url ?? candidate.sourceUrl ?? "")) ===
                hydratedIdentity,
          );
          if (hydratedSource && this.scheduledDisplayMetricsComplete(message, hydratedSource)) {
            result.sources = merged;
            result.succeeded[platform] = (result.succeeded[platform] ?? 0) + 1;
          } else {
            result.failed[platform] = (result.failed[platform] ?? 0) + 1;
          }
        } catch (error) {
          result.failed[platform] = (result.failed[platform] ?? 0) + 1;
          this.logger.warn(
            `Hydration metrik ${platform} gagal untuk ${String(source.url ?? "post")}: ${
              error instanceof Error ? error.message : "unknown error"
            }`,
          );
        }
      }
    }
    return result;
  }

  private metricHydrationTask(
    message: SchedulerQueueMessage,
    platform: SourcePlatform,
    source: Record<string, unknown>,
    logicalQuery: string,
  ): SchedulerActorTask | null {
    const url = String(source.url ?? source.sourceUrl ?? "").trim();
    if (!url) return null;
    const baseParams = {
      schedule_query: logicalQuery,
      dataset_keyword: logicalQuery,
      query_mode: this.queryMode(message),
      scheduler_metric_hydration: true,
      source_url: url,
    };
    if (platform === "instagram") {
      const reel = /\/reels?\//i.test(url);
      return {
        type: "engine_actor",
        platform,
        actor: reel ? "reels_stats" : "post_stats",
        mode: "sync",
        params: { ...baseParams, ...(reel ? { reel_url: url } : { post_url: url }) },
      };
    }
    if (platform === "tiktok") {
      return {
        type: "engine_actor",
        platform,
        actor: "video_detail",
        mode: "async",
        params: { ...baseParams, post_url: url },
      };
    }
    if (platform === "twitter") {
      const tweetId = url.match(/\/status\/(\d+)/i)?.[1] ?? String(source.externalId ?? "").trim();
      if (!tweetId) return null;
      return {
        type: "engine_actor",
        platform,
        actor: "twitter_tweet_detail",
        mode: "sync",
        params: { ...baseParams, tweet_id: tweetId },
      };
    }
    return null;
  }

  private hasDisplayThreshold(filter: {
    minLikes?: number;
    minComments?: number;
    minViews?: number;
    minShares?: number;
  }): boolean {
    return [filter.minLikes, filter.minComments, filter.minViews, filter.minShares].some(
      (value) => Number.isFinite(Number(value)) && Number(value) > 0,
    );
  }

  private passesScheduledDisplayFilter(
    message: SchedulerQueueMessage,
    source: Record<string, unknown>,
  ): boolean {
    const platform = String(source.platform ?? "").toLocaleLowerCase();
    const filter = message.configuration.displayFilters?.[platform as SourcePlatform];
    if (!filter) return true;
    const metric = (...values: unknown[]) => {
      const candidates = values.map(Number).filter(Number.isFinite);
      return candidates.length === 0 ? 0 : Math.max(0, ...candidates);
    };
    const availability = Array.isArray(source.metricAvailability)
      ? new Set(source.metricAvailability.map(String))
      : null;
    const known = (name: "likes" | "comments" | "views" | "shares", values: unknown[]) =>
      availability
        ? availability.has(name)
        : values.some((value) => Number.isFinite(Number(value)));
    const likes = [source.likesCount, source.likeCount, source.likes];
    const comments = [source.commentsCount, source.commentCount, source.comments];
    const views = [source.viewsCount, source.viewCount, source.views];
    const shares = [source.sharesCount, source.shareCount, source.shares];
    const alternatives = [
      filter.minLikes ? known("likes", likes) && metric(...likes) >= filter.minLikes : null,
      filter.minComments
        ? known("comments", comments) && metric(...comments) >= filter.minComments
        : null,
      filter.minViews ? known("views", views) && metric(...views) >= filter.minViews : null,
      filter.minShares ? known("shares", shares) && metric(...shares) >= filter.minShares : null,
    ].filter((value): value is boolean => value !== null);
    return alternatives.length === 0 || alternatives.some(Boolean);
  }

  private scheduledDisplayMetricsComplete(
    message: SchedulerQueueMessage,
    source: Record<string, unknown>,
  ): boolean {
    const platform = String(source.platform ?? "").toLocaleLowerCase();
    const filter = message.configuration.displayFilters?.[platform as SourcePlatform];
    if (!filter) return true;
    const required = [
      ...(filter.minLikes ? ["likes"] : []),
      ...(filter.minComments ? ["comments"] : []),
      ...(filter.minViews ? ["views"] : []),
      ...(filter.minShares ? ["shares"] : []),
    ];
    if (required.length === 0) return true;
    const availability = Array.isArray(source.metricAvailability)
      ? new Set(source.metricAvailability.map(String))
      : null;
    const aliases: Record<string, string[]> = {
      likes: ["likesCount", "likeCount", "likes"],
      comments: ["commentsCount", "commentCount", "comments"],
      views: ["viewsCount", "viewCount", "views"],
      shares: ["sharesCount", "shareCount", "shares"],
    };
    // With OR semantics, one known metric that already passes is sufficient.
    // Hydration is required only while every known alternative is below its
    // threshold and at least one configured metric is still unknown.
    if (this.passesScheduledDisplayFilter(message, source)) return true;
    return required.every((metric) =>
      availability
        ? availability.has(metric)
        : aliases[metric]!.some((key) => Number.isFinite(Number(source[key]))),
    );
  }

  private scheduledQualifiedCoverage(
    message: SchedulerQueueMessage,
    sources: Array<Record<string, unknown>>,
    platform: SourcePlatform,
    query: string,
  ): number {
    const { from, to } = this.scheduledSourceDateBounds(message);
    const unique = new Set<string>();
    for (const [index, source] of sources.entries()) {
      if (String(source.platform ?? "").toLocaleLowerCase() !== platform) continue;
      const postedAt = new Date(String(source.postedAt ?? ""));
      if (
        !Number.isFinite(postedAt.getTime()) ||
        postedAt.getTime() < from.getTime() ||
        postedAt.getTime() > to.getTime()
      ) {
        continue;
      }
      if (!this.sourceMatchesScheduledQuery(source, query, this.queryMode(message))) continue;
      if (!this.scheduledDisplayMetricsComplete(message, source)) continue;
      if (!this.passesScheduledDisplayFilter(message, source)) continue;
      const url = this.normalizedSourceUrl(String(source.url ?? source.sourceUrl ?? ""));
      const storedId = String(source.datasetPostId ?? source.id ?? "").trim();
      unique.add(url || storedId || `${platform}:qualified:${index}`);
    }
    return unique.size;
  }

  private discoveryTarget(platform: SourcePlatform, message: SchedulerQueueMessage): number {
    return platform === "instagram" || platform === "tiktok" || platform === "twitter"
      ? schedulerUniqueCandidateTarget(platform)
      : this.scheduledQueryTarget(message);
  }

  private sourcePlatformIdentity(source: Record<string, unknown>): string {
    const metadata = this.jsonRecord(source.metadata);
    const raw = this.jsonRecord(source.raw);
    for (const value of [
      source.externalId,
      source.shortcode,
      source.shortCode,
      source.videoId,
      source.video_id,
      source.tweetId,
      source.tweet_id,
      source.postId,
      source.post_id,
      metadata?.externalId,
      metadata?.shortcode,
      metadata?.video_id,
      metadata?.tweet_id,
      raw?.externalId,
      raw?.shortcode,
      raw?.video_id,
      raw?.tweet_id,
      raw?.id,
    ]) {
      const identity = String(value ?? "").trim();
      if (identity) return identity;
    }
    return this.normalizedSourceUrl(String(source.url ?? source.sourceUrl ?? ""));
  }

  private scheduledCandidateCoverage(
    message: SchedulerQueueMessage,
    sources: Array<Record<string, unknown>>,
    platform: SourcePlatform,
    query: string,
  ): number {
    const { from, to } = this.scheduledSourceDateBounds(message);
    const unique = new Set<string>();
    for (const source of sources) {
      if (String(source.platform ?? "").toLocaleLowerCase() !== platform) continue;
      const postedAt = new Date(String(source.postedAt ?? ""));
      if (
        !Number.isFinite(postedAt.getTime()) ||
        postedAt.getTime() < from.getTime() ||
        postedAt.getTime() > to.getTime() ||
        !this.sourceMatchesScheduledQuery(source, query, this.queryMode(message))
      ) {
        continue;
      }
      const identity = this.sourcePlatformIdentity(source);
      if (identity) unique.add(identity);
    }
    return unique.size;
  }

  private withUniqueCandidateContext(
    message: SchedulerQueueMessage,
    task: SchedulerActorTask,
    logicalQuery: string,
    cachedSources: Array<Record<string, unknown>>,
  ): SchedulerActorTask {
    if (!(["instagram", "tiktok", "twitter"] as SourcePlatform[]).includes(task.platform)) {
      return task;
    }
    const excluded = cachedSources
      .filter(
        (source) =>
          String(source.platform ?? "").toLocaleLowerCase() === task.platform &&
          this.sourceAttributedToQuery(source, logicalQuery, this.queryMode(message)),
      )
      .map((source) => this.sourcePlatformIdentity(source))
      .filter(Boolean)
      .filter((value, index, values) => values.indexOf(value) === index)
      .slice(0, SCHEDULER_EXCLUDED_ID_LIMIT);
    const qualified = this.scheduledQualifiedCoverage(
      message,
      cachedSources,
      task.platform,
      logicalQuery,
    );
    const qualifiedShortfall = Math.max(0, this.scheduledQueryTarget(message) - qualified);
    const candidateTarget = schedulerUniqueCandidateTarget(task.platform);
    const shortage = Math.min(
      candidateTarget,
      Math.max(candidateTarget - excluded.length, qualifiedShortfall * 6),
    );
    return {
      ...task,
      params: {
        ...task.params,
        unique_candidate_target: candidateTarget,
        new_candidate_target: shortage,
        exclude_post_ids: excluded,
        continuation: {
          execution_id: message.executionId,
          query: logicalQuery,
          lane: String(
            task.params.retrieval_lane ?? task.params.schedule_query_variant ?? "primary",
          ),
          round: Math.max(0, Math.trunc(Number(task.params.asre_recovery_round ?? 0))),
          cached: excluded.length,
        },
      },
    };
  }

  private dedupeDiagnosticsJson(
    diagnostics: Map<string, SchedulerDedupeDiagnostic>,
  ): Prisma.InputJsonObject {
    return Object.fromEntries(
      [...diagnostics.entries()].map(([key, value]) => [
        key,
        { ...value } as Prisma.InputJsonObject,
      ]),
    ) as Prisma.InputJsonObject;
  }

  private mergePlatformCounters(
    left: Partial<Record<SourcePlatform, number>>,
    right: Partial<Record<SourcePlatform, number>>,
  ): Partial<Record<SourcePlatform, number>> {
    return Object.fromEntries(
      (["instagram", "tiktok", "twitter", "news"] as SourcePlatform[]).flatMap((platform) => {
        const total =
          Math.max(0, Number(left[platform] ?? 0)) + Math.max(0, Number(right[platform] ?? 0));
        return total > 0 ? [[platform, total]] : [];
      }),
    );
  }

  private selectionFunnelForSchedule(
    message: SchedulerQueueMessage,
    queries: string[],
    candidates: Array<Record<string, unknown>>,
    finalSources: Array<Record<string, unknown>>,
    jobs: SchedulerManagedJob[],
    cachedSources: Array<Record<string, unknown>> = [],
    hydration?: ScheduledMetricHydrationResult,
  ): Prisma.InputJsonObject {
    const { from, to } = this.scheduledSourceDateBounds(message);
    const queryMode = this.queryMode(message);
    const desired = Math.max(1, this.scheduledQueryTarget(message) * Math.max(1, queries.length));
    return Object.fromEntries(
      this.configuredPlatforms(message).map((platform) => {
        const platformJobs = jobs.filter(
          (job) => job.platform === platform && job.purpose !== "metric_hydration",
        );
        const raw = platformJobs.reduce(
          (total, job) => total + Math.max(0, Math.trunc(Number(job.records) || 0)),
          0,
        );
        const cachedIdentities = new Set(
          cachedSources
            .filter(
              (source) =>
                String(source.platform ?? "").toLocaleLowerCase() === platform &&
                queries.some((query) => this.sourceAttributedToQuery(source, query, queryMode)),
            )
            .map((source) => this.sourcePlatformIdentity(source))
            .filter(Boolean),
        );
        const cached = cachedIdentities.size;
        const platformCandidates = candidates.filter(
          (source) => String(source.platform ?? "").toLocaleLowerCase() === platform,
        );
        const unique = new Map<string, Record<string, unknown>>();
        for (const source of platformCandidates) {
          const identity = this.sourcePlatformIdentity(source);
          if (identity) unique.set(identity, source);
        }
        const uniqueCandidates = [...unique.values()];
        const newCandidates = uniqueCandidates.filter(
          (source) => !cachedIdentities.has(this.sourcePlatformIdentity(source)),
        ).length;
        const duplicateSkipped = Math.max(0, raw - newCandidates);
        const inDate = uniqueCandidates.filter((source) => {
          const postedAt = new Date(String(source.postedAt ?? ""));
          return (
            Number.isFinite(postedAt.getTime()) &&
            postedAt.getTime() >= from.getTime() &&
            postedAt.getTime() <= to.getTime()
          );
        });
        const relevant = inDate.filter((source) =>
          queries.some((query) => this.sourceMatchesScheduledQuery(source, query, queryMode)),
        );
        const metricsComplete = relevant.filter((source) =>
          this.scheduledDisplayMetricsComplete(message, source),
        );
        const engagementQualified = metricsComplete.filter((source) =>
          this.passesScheduledDisplayFilter(message, source),
        );
        const final = finalSources.filter(
          (source) => String(source.platform ?? "").toLocaleLowerCase() === platform,
        ).length;
        const allLanesTerminal = queries.every((query) => {
          const qualifiedForQuery = this.scheduledQualifiedCoverage(
            message,
            uniqueCandidates,
            platform,
            query,
          );
          if (qualifiedForQuery >= this.scheduledQueryTarget(message)) return true;
          const queryJobs = platformJobs.filter(
            (job) => normalizeEntityText(String(job.query ?? "")) === normalizeEntityText(query),
          );
          return (
            queryJobs.length >= 4 &&
            queryJobs.every((job) => job.status === "completed" || job.status === "partial_success")
          );
        });
        const hydrationAttempted = Math.max(0, Number(hydration?.attempted[platform] ?? 0));
        const hydrationSucceeded = Math.max(0, Number(hydration?.succeeded[platform] ?? 0));
        const hydrationFailed = Math.max(0, Number(hydration?.failed[platform] ?? 0));
        const hasUnknownMetrics = metricsComplete.length < relevant.length;
        const hasFailedLane = platformJobs.some(
          (job) => job.status !== "completed" && job.status !== "partial_success",
        );
        const exhausted =
          final < desired && allLanesTerminal && !hasUnknownMetrics && hydrationFailed === 0;
        const shortfallReason =
          final >= desired
            ? null
            : raw === 0 && cached === 0
              ? "source_empty"
              : inDate.length === 0
                ? "outside_date_window"
                : relevant.length === 0
                  ? "required_concepts_missing"
                  : hasUnknownMetrics || hydrationFailed > 0
                    ? "metric_hydration_unavailable"
                    : hasFailedLane
                      ? "source_lane_failed"
                      : engagementQualified.length === 0
                        ? "below_engagement_threshold"
                        : "qualified_supply_exhausted";
        return [
          platform,
          {
            raw,
            cached,
            new: newCandidates,
            duplicateSkipped,
            unique: uniqueCandidates.length,
            inDate: inDate.length,
            relevant: relevant.length,
            hydrationAttempted,
            hydrationSucceeded,
            metricsComplete: metricsComplete.length,
            engagementQualified: engagementQualified.length,
            final,
            desired,
            attemptedLanes: platformJobs.length,
            exhausted,
            shortfallReason,
          },
        ];
      }),
    ) as Prisma.InputJsonObject;
  }

  private scheduledSourceDateBounds(message: SchedulerQueueMessage): { from: Date; to: Date } {
    // Anchor a rolling window to the time this execution was queued. Recovery
    // can cross midnight WIB, and recomputing from Date.now() would otherwise
    // move the window by one day midway through the same execution.
    const queuedAt = new Date(message.queuedAt);
    const anchor = Number.isFinite(queuedAt.getTime()) ? queuedAt : new Date();
    const nowWib = new Date(anchor.getTime() + 7 * 60 * 60 * 1000);
    const fallbackTo = nowWib.toISOString().slice(0, 10);
    const lookbackDays = this.scheduledSourceLookbackDays(message.configuration);
    nowWib.setUTCDate(nowWib.getUTCDate() - (lookbackDays - 1));
    const fallbackFrom = nowWib.toISOString().slice(0, 10);
    // Every Schedule range is anchored to the WIB execution day. Presets use
    // 7/14/30 days, while Custom uses the inclusive duration selected by the
    // user. Recurrence only decides when execution happens and never freezes
    // the Dataset Center display window.
    return {
      from: new Date(`${fallbackFrom}T00:00:00.000+07:00`),
      to: new Date(`${fallbackTo}T23:59:59.999+07:00`),
    };
  }

  private scheduledSourceLookbackDays(
    configuration: SchedulerQueueMessage["configuration"],
  ): number {
    const configuredFrom = configuration.dateFrom;
    const configuredTo = configuration.dateTo;
    let inclusiveConfiguredDays: number | null = null;
    if (
      typeof configuredFrom === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(configuredFrom) &&
      typeof configuredTo === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(configuredTo)
    ) {
      const from = new Date(`${configuredFrom}T00:00:00.000Z`);
      const to = new Date(`${configuredTo}T00:00:00.000Z`);
      const inclusiveDays = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
      if (inclusiveDays > 0) inclusiveConfiguredDays = inclusiveDays;
    }
    if (configuration.dateRangeMode !== "rolling" && inclusiveConfiguredDays) {
      return inclusiveConfiguredDays;
    }
    const configuredDays = Number(configuration.lookbackDays);
    if (Number.isInteger(configuredDays) && configuredDays > 0) return configuredDays;
    if (inclusiveConfiguredDays) return inclusiveConfiguredDays;
    return 7;
  }

  private wibDate(value: Date): string {
    return new Date(value.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  private commentPlatformLabel(platform: string): string {
    if (platform === "twitter") return "X / Twitter";
    if (platform === "tiktok") return "TikTok";
    if (platform === "instagram") return "Instagram";
    return "komentar";
  }

  private scheduledCommentSelectionStrategy(
    message: SchedulerQueueMessage,
  ): CommentSelectionStrategy {
    return message.configuration.commentSelectionStrategy === "latest_activity"
      ? "latest_activity"
      : "top_engagement";
  }

  private scheduledCommentLimits(
    message: SchedulerQueueMessage,
  ): Partial<Record<"instagram" | "tiktok" | "twitter", number>> {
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

    const configured = message.configuration.commentLimits ?? {};
    return Object.fromEntries(
      (["instagram", "tiktok", "twitter"] as const).flatMap((platform) => {
        if (!enabledPlatforms.has(platform)) return [];
        const requested = Number(configured[platform]);
        const fallback = this.scheduledTopCommentsLimit(message);
        const displayLimit = Math.min(
          MAX_TOP_COMMENT_LIMIT,
          Math.max(1, Math.trunc(Number.isFinite(requested) ? requested : fallback)),
        );
        return [
          [
            platform,
            Math.min(
              COMMENT_CANDIDATE_LIMIT,
              Math.max(SCHEDULER_MIN_COMMENT_CANDIDATES, displayLimit),
            ),
          ],
        ];
      }),
    );
  }

  private scheduledPostLimits(
    message: SchedulerQueueMessage,
  ): Partial<Record<"instagram" | "tiktok" | "twitter", number>> {
    const configuredTarget = Math.trunc(Number(message.configuration.targetPerPlatform ?? 0));
    const configuredQueryCount = Math.max(1, this.queries(message, []).length);
    return Object.fromEntries(
      (["instagram", "tiktok", "twitter"] as const).flatMap((platform) => {
        const tasks = (message.configuration.tasks ?? []).filter(
          (task) => task.platform === platform,
        );
        if (tasks.length === 0) return [];
        const taskTarget = tasks.reduce(
          (total, task) =>
            total + Math.max(1, this.requestedResultLimit(task.params) ?? (configuredTarget || 1)),
          0,
        );
        return [
          [
            platform,
            Math.min(
              COMMENT_CANDIDATE_LIMIT,
              Math.max(
                1,
                taskTarget,
                configuredTarget > 0 ? configuredTarget * configuredQueryCount : 0,
              ),
            ),
          ],
        ];
      }),
    );
  }

  private missionValidationTargetPerPlatform(message: SchedulerQueueMessage): number {
    const targetPerKeyword = Math.max(
      1,
      Math.trunc(Number(message.configuration.targetPerPlatform ?? 1)),
    );
    return targetPerKeyword * Math.max(1, this.queries(message, []).length);
  }

  private keywordPlatformCoverage(
    message: SchedulerQueueMessage,
    sources: Array<Record<string, unknown>>,
  ): Record<string, number> {
    const queries = this.queries(message, []);
    return sources.reduce<Record<string, number>>((totals, source) => {
      const platform = String(source.platform ?? "").toLocaleLowerCase("id-ID");
      if (!this.isReportPlatform(platform)) return totals;

      const attributedQueries = queries.filter((query) => {
        const normalizedQuery = normalizeEntityText(query);
        const matchedQueries = Array.isArray(source.matchedQueries)
          ? source.matchedQueries.map((candidate) => normalizeEntityText(String(candidate)))
          : [];
        return (
          matchedQueries.includes(normalizedQuery) ||
          (matchedQueries.length === 0 &&
            this.sourceMatchesScheduledQuery(source, query, this.queryMode(message)))
        );
      });
      // Coverage is a keyword allocation metric. A deduplicated URL that is
      // valid for two configured keywords fills one slot for each keyword.
      // The report source collection itself remains URL-deduplicated.
      totals[platform] = (totals[platform] ?? 0) + attributedQueries.length;
      return totals;
    }, {});
  }

  private selectedPlatformCoverage(
    platforms: SourcePlatform[],
    sources: Array<Record<string, unknown>>,
  ): Record<string, number> {
    const identities = new Map<string, Set<string>>(
      platforms.map((platform) => [platform, new Set<string>()]),
    );
    for (const [index, source] of sources.entries()) {
      const platform = String(source.platform ?? "").toLocaleLowerCase("id-ID");
      const platformIdentities = identities.get(platform);
      if (!platformIdentities) continue;
      const url = this.normalizedSourceUrl(
        String(source.url ?? source.sourceUrl ?? source.source_url ?? ""),
      );
      const storedId = String(source.datasetPostId ?? source.id ?? "").trim();
      platformIdentities.add(url || storedId || `selected:${index}`);
    }
    return Object.fromEntries(
      platforms.map((platform) => [platform, identities.get(platform)?.size ?? 0]),
    );
  }

  private scheduledCommentCoverage(
    engineJobs: Array<{
      status: JobStatus;
      input: unknown;
      engine: { platform: string };
    }>,
    progressState: unknown,
    actualCounts: Record<string, number>,
    enabled: boolean,
  ): { expected: number; completed: number; incomplete: number } {
    if (!enabled) return { expected: 0, completed: 0, incomplete: 0 };
    const progress = this.jsonRecord(progressState);
    const commentCoverage = this.jsonRecord(progress?.commentCoverage);
    const expectedByPlatform = this.jsonRecord(commentCoverage?.expectedByPlatform);
    const latestAttempts = new Map<string, (typeof engineJobs)[number]>();
    for (const [index, job] of engineJobs.entries()) {
      const input = this.jsonRecord(job.input);
      const actor = String(input?.actor ?? "");
      const taskKey = String(input?.schedulerTaskKey ?? "");
      if (!taskKey.startsWith("scheduler-comment:") && !/comments|replies/i.test(actor)) {
        continue;
      }
      const params = this.jsonRecord(input?.params);
      const target = String(
        params?.post_url ??
          params?.reel_url ??
          params?.tweet_url ??
          params?.tweet_id ??
          params?.url ??
          "",
      );
      const key =
        taskKey ||
        `${job.engine.platform}:${this.normalizedSourceUrl(target) || target || `job:${index}`}`;
      latestAttempts.set(key, job);
    }
    let completed = 0;
    const expected = (["instagram", "tiktok", "twitter"] as const).reduce((total, platform) => {
      const persisted = Number(expectedByPlatform?.[platform]);
      const platformAttempts = [...latestAttempts.values()].filter(
        (job) => job.engine.platform === platform,
      );
      const observedTargets = platformAttempts.length;
      const finalSelected = Number(actualCounts[platform]);
      const platformExpected = Number.isFinite(persisted)
        ? Math.max(0, Math.trunc(persisted))
        : Number.isFinite(finalSelected)
          ? Math.max(0, Math.trunc(finalSelected))
          : observedTargets;
      const platformCompleted = platformAttempts.filter(
        (job) => job.status === JobStatus.COMPLETED || job.status === JobStatus.PARTIAL_SUCCESS,
      ).length;
      completed += Math.min(platformExpected, platformCompleted);
      return total + platformExpected;
    }, 0);
    return {
      expected,
      completed,
      incomplete: Math.max(0, expected - completed),
    };
  }

  private scheduledCommentFailureCount(
    engineJobs: Array<{
      status: JobStatus;
      input: unknown;
      engine: { platform: string };
    }>,
  ): number {
    const latestAttempts = new Map<string, (typeof engineJobs)[number]>();
    for (const [index, job] of engineJobs.entries()) {
      const input = this.jsonRecord(job.input);
      const actor = String(input?.actor ?? "");
      const taskKey = String(input?.schedulerTaskKey ?? "");
      if (!taskKey.startsWith("scheduler-comment:") && !/comments|replies/i.test(actor)) continue;
      const params = this.jsonRecord(input?.params);
      const target = String(
        params?.post_url ??
          params?.reel_url ??
          params?.tweet_url ??
          params?.tweet_id ??
          params?.url ??
          "",
      );
      const key =
        taskKey ||
        `${job.engine.platform}:${this.normalizedSourceUrl(target) || target || `job:${index}`}`;
      latestAttempts.set(key, job);
    }
    return [...latestAttempts.values()].filter(
      (job) => job.status === JobStatus.FAILED || job.status === JobStatus.CANCELLED,
    ).length;
  }

  private scheduledQueryTarget(message: SchedulerQueueMessage): number {
    return Math.max(
      1,
      Math.min(50, Math.trunc(Number(message.configuration.targetPerPlatform ?? 1))),
    );
  }

  private preloadedCoverageForQuery(
    sources: Array<Record<string, unknown>>,
    counts: Record<string, number>,
    platform: string,
    query: string,
    queryCount: number,
    mode: "single" | "all_terms" | "separate" = "separate",
  ): number {
    const concrete = sources.filter(
      (source) =>
        String(source.platform ?? "") === platform &&
        this.sourceMatchesScheduledQuery(source, query, mode),
    ).length;
    if (concrete > 0) return concrete;
    // Aggregate platform counts cannot prove a Natural AND match. Reusing
    // them made an unrelated 50-row cache skip the live hashtag scrape even
    // when zero concrete rows contained every required term.
    if (mode === "all_terms") return 0;
    if (queryCount !== 1) return 0;
    const aggregate = Number(counts[platform] ?? 0);
    return Number.isFinite(aggregate) ? Math.max(0, Math.trunc(aggregate)) : 0;
  }

  private commentEnrichmentTimeout(references: ScrapingJobReferenceDto[]): number {
    const jobsByPlatform = new Map<string, number>();
    for (const reference of references) {
      jobsByPlatform.set(reference.platform, (jobsByPlatform.get(reference.platform) ?? 0) + 1);
    }
    const estimatedQueueTime = Math.max(
      0,
      ...[...jobsByPlatform.entries()].map(([platform, jobs]) => {
        // TikTok uses a serialized authenticated lane and can spend up to
        // 180s on a slow post. Account for the real worker limit, not the
        // earlier 75s estimate, before imposing the schedule deadline.
        const perJobMs = platform === "twitter" ? 30_000 : platform === "tiktok" ? 180_000 : 75_000;
        return jobs * perJobMs;
      }),
    );
    const configured = Number(process.env.SCHEDULER_COMMENT_ENRICHMENT_TIMEOUT_MS);
    const configuredMs = Number.isFinite(configured) && configured > 0 ? configured : 0;
    // A configured timeout must not cut off a known 50-post TikTok queue.
    // Retain a bounded deadline for unavailable providers.
    return Math.min(Math.max(300_000, configuredMs, estimatedQueueTime + 300_000), 14_400_000);
  }

  private maximumScheduledCommentRetries(): number {
    const configured = Number(process.env.SCHEDULER_COMMENT_TERMINAL_RETRIES ?? 0);
    return Number.isFinite(configured) ? Math.max(0, Math.min(Math.trunc(configured), 1)) : 0;
  }

  private async cancelCommentReferences(
    message: SchedulerQueueMessage,
    references: ScrapingJobReferenceDto[],
    cancelExecutionJobs = true,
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
    if (cancelExecutionJobs) {
      await this.repository.cancelExecutionEngineJobs(message.workspaceId, message.executionId);
    }
  }

  private async isExecutionCancelled(message: SchedulerQueueMessage): Promise<boolean> {
    const statusLoader = (
      this.repository as SchedulerRepository & {
        findExecutionStatus?: SchedulerRepository["findExecutionStatus"];
      }
    ).findExecutionStatus;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const execution =
          typeof statusLoader === "function"
            ? await statusLoader.call(this.repository, message.workspaceId, message.executionId)
            : await this.repository.findExecution(message.workspaceId, message.executionId);
        return !execution || execution.status === JobStatus.CANCELLED;
      } catch (error) {
        if (!this.isDatabasePoolTimeout(error)) throw error;
        if (attempt < 2) {
          await this.delay(250 * 2 ** attempt);
          continue;
        }
        // A saturated read must not turn a healthy scrape into FAILED. The next
        // checkpoint will observe an operator cancellation once the pool frees.
        this.logger.warn(
          `Pengecekan status execution ${message.executionId} ditunda karena database pool penuh`,
        );
        return false;
      }
    }
    return false;
  }

  private isDatabasePoolTimeout(error: unknown): boolean {
    if (typeof error !== "object" || error === null) return false;
    const candidate = error as { code?: unknown; message?: unknown };
    return (
      candidate.code === "P2024" ||
      (typeof candidate.message === "string" &&
        /timed out fetching a new connection from the connection pool/i.test(candidate.message))
    );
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
    if (message.configuration.type === "engine_actor_group") {
      const configured = Array.isArray(message.configuration.queries)
        ? message.configuration.queries
        : [message.configuration.query];
      const queries = configured
        .filter((query): query is string => typeof query === "string")
        .map((query) => query.trim().replace(/^#+/, ""))
        .filter(Boolean);
      if (queries.length > 0) return queries;
    }
    return [...new Set(jobs.map((job) => job.query.trim().replace(/^#+/, "")).filter(Boolean))];
  }

  private queryMode(message: SchedulerQueueMessage): SchedulerQueryMode {
    if (message.configuration.type === "engine_actor_group") {
      const configured = message.configuration.queryMode;
      if (configured === "single" || configured === "all_terms" || configured === "separate") {
        return configured;
      }
      const queries = this.queries(message, []);
      if (queries.length > 1) return "separate";
      return schedulerQueryTerms(queries[0] ?? "").length > 1 ? "all_terms" : "single";
    }
    return "single";
  }

  private mergeMatchedQueries(left: unknown, right: unknown): string[] {
    const values = [...(Array.isArray(left) ? left : []), ...(Array.isArray(right) ? right : [])]
      .map((value) => String(value).trim())
      .filter(Boolean);
    const unique = new Map<string, string>();
    for (const value of values) {
      const normalized = value.toLocaleLowerCase("id-ID");
      if (!unique.has(normalized)) unique.set(normalized, value);
    }
    return [...unique.values()];
  }

  private sourceMatchesScheduledQuery(
    source: Record<string, unknown>,
    query: string,
    mode: SchedulerQueryMode = "separate",
  ): boolean {
    const normalizedQuery = normalizeEntityText(query);
    if (!normalizedQuery) return false;
    const sourceText = this.sourceSearchText(source);
    if (!sourceText.trim()) return false;
    const normalizedSource = normalizeEntityText(sourceText);
    if (mode === "single" || mode === "all_terms") {
      return matchesSchedulerQuery(sourceText, query, mode);
    }
    const compactQuery = normalizedQuery.replace(/\s+/g, "");
    const compactSource = normalizedSource.replace(/\s+/g, "");
    // Acronyms are frequently returned with editorial spacing (for example
    // query "BEMUI" versus caption "BEM UI"). Preserve exact word matching,
    // but accept the equivalent compact form for meaningful 4+ char queries.
    if (
      ` ${normalizedSource} `.includes(` ${normalizedQuery} `) ||
      (compactQuery.length >= 4 && compactSource.includes(compactQuery))
    ) {
      return true;
    }
    const profile = buildDynamicEntityProfile(query);
    if (profile) {
      return scoreDynamicEntityCandidate(sourceText, profile, this.sourceEngagementScore(source))
        .accepted;
    }
    return false;
  }

  private sourceAttributedToQuery(
    source: Record<string, unknown>,
    query: string,
    mode: SchedulerQueryMode = "separate",
  ): boolean {
    const normalizedQuery = normalizeEntityText(query);
    const matchedQueries = Array.isArray(source.matchedQueries)
      ? source.matchedQueries.map((candidate) => normalizeEntityText(String(candidate)))
      : [];
    return (
      matchedQueries.includes(normalizedQuery) ||
      this.sourceMatchesScheduledQuery(source, query, mode)
    );
  }

  private limitSourcesForSchedule(
    message: SchedulerQueueMessage,
    queries: string[],
    sources: Array<Record<string, unknown>>,
  ): Array<Record<string, unknown>> {
    const configuredQueries = queries.map((query) => query.trim()).filter(Boolean);
    if (configuredQueries.length === 0) return [];
    const configuredPlatforms = new Set<string>([
      ...this.configuredPlatforms(message),
      ...sources.map((source) => String(source.platform ?? "").toLocaleLowerCase()).filter(Boolean),
    ]);
    const { from, to } = this.scheduledSourceDateBounds(message);
    const canonicalized: Array<Record<string, unknown>> = sources.flatMap<Record<string, unknown>>(
      (source) => {
        const platform = String(source.platform ?? "").toLocaleLowerCase();
        if (!configuredPlatforms.has(platform)) return [];
        const postedAt = new Date(String(source.postedAt ?? ""));
        const hasExplicitDateRange = Boolean(
          message.configuration.dateFrom && message.configuration.dateTo,
        );
        if (
          (hasExplicitDateRange && !Number.isFinite(postedAt.getTime())) ||
          (Number.isFinite(postedAt.getTime()) &&
            (postedAt.getTime() < from.getTime() || postedAt.getTime() > to.getTime()))
        ) {
          return [];
        }
        if (!this.passesScheduledDisplayFilter(message, source)) return [];
        // Query attribution is provenance, not proof that the returned post
        // actually discusses the issue. Always validate the content itself
        // with the same matcher used by comment eligibility.
        const matchedQueries = configuredQueries.filter((query) =>
          this.sourceMatchesScheduledQuery(source, query, this.queryMode(message)),
        );
        const allowBroadSocialAlias =
          message.configuration.relevanceMode === "broad" &&
          this.queryMode(message) !== "all_terms" &&
          (platform === "instagram" || platform === "twitter");
        // Broad social candidates must reach the cohort resolver. An
        // exact-original-query prefilter here used to discard evidence-backed
        // aliases before final ranking could evaluate them.
        if (matchedQueries.length === 0 && !allowBroadSocialAlias) return [];
        return [
          {
            ...source,
            platform,
            query: matchedQueries.join(", "),
            matchedQueries,
          },
        ];
      },
    );

    const selected = new Map<string, Record<string, unknown>>();
    for (const platform of configuredPlatforms) {
      for (const query of configuredQueries) {
        const queryTarget = this.scheduledQueryTarget(message);
        const allowBroadSocialAlias =
          message.configuration.relevanceMode === "broad" &&
          this.queryMode(message) !== "all_terms" &&
          (platform === "instagram" || platform === "twitter");
        const platformCandidates = canonicalized.filter(
          (source) =>
            source.platform === platform &&
            (allowBroadSocialAlias ||
              (Array.isArray(source.matchedQueries) &&
                source.matchedQueries.some(
                  (candidate) =>
                    normalizeEntityText(String(candidate)) === normalizeEntityText(query),
                ))),
        );
        let candidates: Array<Record<string, unknown>>;
        if (
          message.configuration.relevanceMode === "broad" &&
          this.queryMode(message) !== "all_terms" &&
          (platform === "instagram" || platform === "twitter")
        ) {
          const ranked = rankGeneralSearchCandidatesWithDiagnostics(
            platformCandidates,
            query,
            // Rank the complete relevant pool. The per-query display cap is
            // applied below after global URL deduplication, so candidates
            // shared by two configured queries cannot consume both quotas and
            // hide the next lower-engagement (but still relevant) posts.
            Math.max(queryTarget, platformCandidates.length),
            [],
            { selectionPolicy: "inclusive" },
          );
          const sourceByUrl = new Map(
            platformCandidates.map((source) => [
              this.normalizedSourceUrl(String(source.url ?? "")),
              source,
            ]),
          );
          candidates = ranked.items.flatMap((source) => {
            const original = sourceByUrl.get(this.normalizedSourceUrl(String(source.url ?? "")));
            return original ? [original] : [];
          });
          this.logger.debug(
            JSON.stringify({
              event: "scheduler_general_final_selection",
              executionId: message.executionId,
              platform,
              keyword: query,
              requested: queryTarget,
              candidate_pool: schedulerCandidatePoolLimit(queryTarget, platform as SourcePlatform),
              expanded_pool: ranked.diagnostics.expandedPoolSize,
              relevance_pass: ranked.diagnostics.relevancePassCount,
              quality_pass: ranked.diagnostics.qualityPassCount,
              tier_a: ranked.diagnostics.tierACount,
              tier_b: ranked.diagnostics.tierBCount,
              tier_c: ranked.diagnostics.tierCCount,
              tier_d: ranked.diagnostics.tierDCount,
              quality_a: ranked.diagnostics.qualityACount,
              quality_b: ranked.diagnostics.qualityBCount,
              quality_c: ranked.diagnostics.qualityCCount,
              quality_d: ranked.diagnostics.qualityDCount,
              engagement_a: ranked.diagnostics.engagementACount,
              engagement_b: ranked.diagnostics.engagementBCount,
              engagement_c: ranked.diagnostics.engagementCCount,
              engagement_d: ranked.diagnostics.engagementDCount,
              engagement_z: ranked.diagnostics.engagementZCount,
              engagement_unknown: ranked.diagnostics.engagementUnknownCount,
              small_sample_mode: ranked.diagnostics.smallSampleMode,
              engagement_coverage: ranked.diagnostics.engagementCoverage,
              current_cutoff_score: ranked.diagnostics.currentCutoffScore,
              best_candidate_score: ranked.diagnostics.bestCandidateScore,
              duplicate_removed: ranked.diagnostics.rejectedDuplicateCount,
              zero_engagement_removed_from_display:
                ranked.diagnostics.zeroEngagementRemovedFromDisplayCount,
              final_selected: ranked.diagnostics.finalSelectedCount,
              expansion_rounds: ranked.diagnostics.expansionRounds,
              ...ranked.diagnostics,
            }),
          );
        } else {
          candidates = platformCandidates.sort((left, right) => {
            const thresholdDifference =
              this.scheduledDisplayThresholdPassCount(message, right) -
              this.scheduledDisplayThresholdPassCount(message, left);
            return (
              thresholdDifference ||
              this.sourceEngagementScore(right) - this.sourceEngagementScore(left)
            );
          });
        }
        // The engine ranking above remains the relevance gate. For the final
        // Instagram presentation only, order that relevant pool by direct
        // interactions (likes + comments + shares), with views as a tie-break.
        // This deliberately does not change acquisition, recovery, or engine
        // dispatch behavior.
        if (platform === "instagram") {
          candidates = this.sortInstagramDisplayCandidates(message, candidates);
        }
        let addedForQuery = 0;
        for (const source of candidates) {
          const key = `${platform}|${this.normalizedSourceUrl(String(source.url ?? ""))}`;
          const current = selected.get(key);
          const matchedQueries = this.mergeMatchedQueries(
            Array.isArray(current?.matchedQueries) ? current.matchedQueries.map(String) : [],
            [query],
          );
          if (current) {
            selected.set(key, {
              ...current,
              query: matchedQueries.join(", "),
              matchedQueries,
            });
            continue;
          }
          selected.set(key, {
            ...source,
            query: matchedQueries.join(", "),
            matchedQueries,
          });
          addedForQuery += 1;
          if (addedForQuery >= queryTarget) break;
        }
      }
    }
    return [...selected.values()];
  }

  private sourceSearchText(source: Record<string, unknown>): string {
    const metadata = this.jsonRecord(source.metadata);
    const raw = this.jsonRecord(source.raw);
    const values = [
      source.author,
      source.authorDisplayName,
      source.authorUsername,
      source.caption,
      source.normalizedCaption,
      source.title,
      source.text,
      source.content,
      source.summary,
      source.description,
      source.aiTopic,
      source.url,
      metadata?.author,
      metadata?.title,
      metadata?.caption,
      metadata?.text,
      metadata?.content,
      metadata?.summary,
      metadata?.description,
      metadata?.rawContent,
      raw?.author,
      raw?.title,
      raw?.caption,
      raw?.text,
      raw?.content,
      raw?.summary,
      raw?.description,
      raw?.rawContent,
    ];
    return values.map((value) => String(value ?? "")).join(" ");
  }

  private sourceEngagementScore(source: Record<string, unknown>): number {
    const raw =
      Number(source.likesCount ?? source.likes ?? 0) +
      Number(source.commentsCount ?? source.comments ?? 0) +
      Number(source.viewsCount ?? source.views ?? 0) +
      Number(source.sharesCount ?? source.shares ?? 0);
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return Math.min(100, Math.log10(raw + 1) * 20);
  }

  private sourceMetricValue(source: Record<string, unknown>, keys: string[]): number {
    for (const key of keys) {
      const value = Number(source[key]);
      if (Number.isFinite(value) && value >= 0) return value;
    }
    return 0;
  }

  private scheduledDisplayThresholdPassCount(
    message: SchedulerQueueMessage,
    source: Record<string, unknown>,
  ): number {
    const platform = String(source.platform ?? "").toLocaleLowerCase();
    const filter = message.configuration.displayFilters?.[platform as SourcePlatform];
    if (!filter) return 0;
    return [
      filter.minLikes
        ? this.sourceMetricValue(source, ["likesCount", "likeCount", "likes"]) >= filter.minLikes
        : false,
      filter.minComments
        ? this.sourceMetricValue(source, ["commentsCount", "commentCount", "comments"]) >=
          filter.minComments
        : false,
      filter.minViews
        ? this.sourceMetricValue(source, ["viewsCount", "viewCount", "views"]) >= filter.minViews
        : false,
      filter.minShares
        ? this.sourceMetricValue(source, ["sharesCount", "shareCount", "shares"]) >=
          filter.minShares
        : false,
    ].filter(Boolean).length;
  }

  private instagramDisplayEngagement(source: Record<string, unknown>): number {
    return (
      this.sourceMetricValue(source, ["likesCount", "likeCount", "likes"]) +
      this.sourceMetricValue(source, ["commentsCount", "commentCount", "comments"]) +
      this.sourceMetricValue(source, ["sharesCount", "shareCount", "shares"])
    );
  }

  private sortInstagramDisplayCandidates<T extends Record<string, unknown>>(
    message: SchedulerQueueMessage,
    candidates: T[],
  ): T[] {
    return [...candidates].sort((left, right) => {
      const thresholdDifference =
        this.scheduledDisplayThresholdPassCount(message, right) -
        this.scheduledDisplayThresholdPassCount(message, left);
      if (thresholdDifference !== 0) return thresholdDifference;
      const engagementDifference =
        this.instagramDisplayEngagement(right) - this.instagramDisplayEngagement(left);
      if (engagementDifference !== 0) return engagementDifference;
      const viewsDifference =
        this.sourceMetricValue(right, ["viewsCount", "viewCount", "views"]) -
        this.sourceMetricValue(left, ["viewsCount", "viewCount", "views"]);
      if (viewsDifference !== 0) return viewsDifference;
      const dateDifference =
        new Date(String(right.postedAt ?? "")).getTime() -
        new Date(String(left.postedAt ?? "")).getTime();
      if (Number.isFinite(dateDifference) && dateDifference !== 0) return dateDifference;
      return String(left.url ?? left.sourceUrl ?? "").localeCompare(
        String(right.url ?? right.sourceUrl ?? ""),
      );
    });
  }

  private extractSources(
    items: Array<Record<string, unknown>>,
    relevanceMode: "strict" | "broad" = "strict",
  ): Array<Record<string, unknown>> {
    const commentSources = new Map<
      string,
      {
        platform: string;
        query: string;
        matchedQueries: string[];
        author: string;
        caption: string;
        url: string;
        imageUrl: string;
        postedAt: string;
        likesCount: number;
        viewsCount: number;
        commentsCount: number;
        sharesCount: number;
        metricAvailability: string[];
        topComments: Array<Record<string, unknown>>;
        analysisComments: Array<Record<string, unknown>>;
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
        const rawCaption =
          typeof result.parentPostCaption === "string"
            ? result.parentPostCaption
            : (current?.caption ?? "");
        const embedded = this.embeddedEngagement(rawCaption);
        const analysisComments = this.rankScheduleComments([
          ...(current?.analysisComments ?? []),
          ...result.topComments,
        ]);
        commentSources.set(key, {
          platform,
          query: typeof item.query === "string" ? item.query : (current?.query ?? ""),
          matchedQueries: this.mergeMatchedQueries(
            current?.matchedQueries,
            typeof item.query === "string" ? [item.query] : [],
          ),
          author:
            typeof result.parentPostAuthor === "string"
              ? result.parentPostAuthor
              : (current?.author ?? ""),
          caption: embedded.caption,
          url: parentPostUrl,
          imageUrl:
            typeof result.parentPostImageUrl === "string"
              ? result.parentPostImageUrl
              : (current?.imageUrl ?? ""),
          postedAt:
            typeof result.parentPostPostedAt === "string"
              ? result.parentPostPostedAt
              : (current?.postedAt ?? ""),
          likesCount: current?.likesCount || embedded.likesCount,
          viewsCount: current?.viewsCount || embedded.viewsCount,
          commentsCount: current?.commentsCount || embedded.commentsCount,
          sharesCount: current?.sharesCount || embedded.sharesCount,
          metricAvailability: [
            ...(current?.metricAvailability ?? []),
            ...(embedded.likesCount > 0 ? ["likes"] : []),
            ...(embedded.commentsCount > 0 ? ["comments"] : []),
            ...(embedded.viewsCount > 0 ? ["views"] : []),
            ...(embedded.sharesCount > 0 ? ["shares"] : []),
          ].filter((value, index, values) => values.indexOf(value) === index),
          topComments: analysisComments.slice(0, MAX_TOP_COMMENT_LIMIT),
          analysisComments,
        });
      }
    }

    const extractedSources = items.flatMap((item) => {
      if (item.kind === "comments") return [];
      const platform =
        typeof item.platform === "string" ? item.platform.toLocaleLowerCase() : "unknown";
      const query = typeof item.query === "string" ? item.query : "";
      const resultEnvelope = this.jsonRecord(item.result);
      const records = this.flattenRecords(resultEnvelope?.result ?? item.result);
      // Preserve the complete bounded acquisition pool for scheduler
      // reconciliation. Truncating at 80 discarded valid candidates before
      // date, AND-query, deduplication, and ranking filters were evaluated.
      return records.slice(0, GENERAL_CANDIDATE_SAFE_LIMIT).flatMap((record) => {
        if (
          platform === "twitter" &&
          relevanceMode === "strict" &&
          !this.isOfficialOriginalTwitterRecord(record)
        ) {
          return [];
        }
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
        const embedded = this.embeddedEngagement(
          this.stringField(record, [
            "caption",
            "text",
            "content",
            "description",
            "title",
            "desc",
            "full_text",
            "rawContent",
            "tweetText",
          ]),
        );
        const likeKeys = [
          "likes",
          "likeCount",
          "like_count",
          "likes_count",
          "favorite_count",
          "favoriteCount",
          "digg_count",
          "diggCount",
        ];
        const viewKeys = ["views", "viewCount", "view_count", "play_count", "playCount"];
        const commentKeys = [
          "comments",
          "commentCount",
          "comment_count",
          "comments_count",
          "reply_count",
          "replyCount",
        ];
        const shareKeys = ["shares", "shareCount", "share_count", "retweet_count", "retweetCount"];
        return [
          {
            platform,
            query,
            matchedQueries: query ? [query] : [],
            author: this.stringField(record, [
              "author",
              "username",
              "user",
              "account",
              "name",
              "source",
              "owner_username",
              "ownerUsername",
              "owner_full_name",
              "ownerFullName",
              "screen_name",
              "screenName",
            ]),
            caption: embedded.caption,
            url,
            imageUrl: this.mediaImageField(record),
            postedAt: this.dateField(record, [
              "postedAt",
              "posted_at",
              "publishedAt",
              "published_at",
              "createdAt",
              "created_at",
              "timestamp",
              "taken_at_iso",
              "create_time_iso",
              "published_time_iso",
              "publish_date",
              "publish_ts",
              "date",
              "taken_at",
              "create_time",
              "published_time",
            ]),
            likesCount: this.numberField(record, likeKeys) || embedded.likesCount,
            viewsCount: this.numberField(record, viewKeys) || embedded.viewsCount,
            commentsCount: this.numberField(record, commentKeys) || embedded.commentsCount,
            sharesCount: this.numberField(record, shareKeys) || embedded.sharesCount,
            metricAvailability: [
              ...(this.numberFieldAvailable(record, likeKeys) || embedded.likesCount > 0
                ? ["likes"]
                : []),
              ...(this.numberFieldAvailable(record, commentKeys) || embedded.commentsCount > 0
                ? ["comments"]
                : []),
              ...(this.numberFieldAvailable(record, viewKeys) || embedded.viewsCount > 0
                ? ["views"]
                : []),
              ...(this.numberFieldAvailable(record, shareKeys) || embedded.sharesCount > 0
                ? ["shares"]
                : []),
            ],
            topComments:
              commentSources.get(`${platform}|${this.normalizedSourceUrl(url)}`)?.topComments ?? [],
            analysisComments:
              commentSources.get(`${platform}|${this.normalizedSourceUrl(url)}`)
                ?.analysisComments ?? [],
          },
        ];
      });
    });
    const sources = new Map<string, (typeof extractedSources)[number]>();
    for (const source of extractedSources) {
      const key = `${source.platform}|${this.normalizedSourceUrl(String(source.url))}`;
      const current = sources.get(key);
      sources.set(key, {
        ...(current ?? source),
        ...source,
        likesCount: Math.max(Number(current?.likesCount ?? 0), Number(source.likesCount ?? 0)),
        commentsCount: Math.max(
          Number(current?.commentsCount ?? 0),
          Number(source.commentsCount ?? 0),
        ),
        viewsCount: Math.max(Number(current?.viewsCount ?? 0), Number(source.viewsCount ?? 0)),
        sharesCount: Math.max(Number(current?.sharesCount ?? 0), Number(source.sharesCount ?? 0)),
        metricAvailability: [
          ...(current?.metricAvailability ?? []),
          ...source.metricAvailability,
        ].filter((value, index, values) => values.indexOf(value) === index),
        query: this.mergeMatchedQueries(current?.matchedQueries, source.matchedQueries).join(", "),
        matchedQueries: this.mergeMatchedQueries(current?.matchedQueries, source.matchedQueries),
      });
    }
    for (const [key, commentSource] of commentSources) {
      const existing = sources.get(key);
      if (existing) {
        sources.set(key, {
          ...existing,
          author: String(existing.author || commentSource.author),
          caption: String(existing.caption || commentSource.caption),
          imageUrl: String(existing.imageUrl || commentSource.imageUrl),
          query: this.mergeMatchedQueries(
            existing.matchedQueries,
            commentSource.matchedQueries,
          ).join(", "),
          matchedQueries: this.mergeMatchedQueries(
            existing.matchedQueries,
            commentSource.matchedQueries,
          ),
          topComments: commentSource.topComments,
          analysisComments: commentSource.analysisComments,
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
      platformSources.sort((left, right) => {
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
      }),
    );
  }

  private async datasetCandidatePoolForSchedule(
    message: SchedulerQueueMessage,
    queries: string[],
  ): Promise<Array<Record<string, unknown>>> {
    if (!this.prisma) return [];
    const datasetPostRepository = (
      this.prisma as unknown as {
        datasetPost?: { findMany?: PrismaService["datasetPost"]["findMany"] };
      }
    ).datasetPost;
    if (typeof datasetPostRepository?.findMany !== "function") {
      return (await this.datasetSourcesForSchedule(message, queries)) ?? [];
    }
    const searchTerms = (queries.length > 0 ? queries : [String(message.configuration.query ?? "")])
      .map((value) => value.trim())
      .filter(Boolean)
      .filter((value, index, values) => values.indexOf(value) === index);
    if (searchTerms.length === 0) return [];
    const { from, to } = this.scheduledSourceDateBounds(message);
    const selected = new Map<string, Record<string, unknown>>();
    const socialPlatforms = this.configuredPlatforms(message).filter(
      (platform) => platform === "instagram" || platform === "tiktok" || platform === "twitter",
    );
    for (const platform of socialPlatforms) {
      for (const query of searchTerms) {
        const terms = [query, ...schedulerQueryTerms(query)]
          .map((value) => value.trim())
          .filter(Boolean)
          .filter((value, index, values) => values.indexOf(value) === index)
          .slice(0, 18);
        const posts = await datasetPostRepository.findMany({
          where: {
            workspaceId: message.workspaceId,
            platform,
            archivedAt: null,
            postedAt: { gte: from, lte: to },
            OR: terms.flatMap((term) => [
              { text: { contains: term, mode: "insensitive" as const } },
              { normalizedCaption: { contains: term, mode: "insensitive" as const } },
              { aiTopic: { contains: term, mode: "insensitive" as const } },
              { authorDisplayName: { contains: term, mode: "insensitive" as const } },
              { authorUsername: { contains: term, mode: "insensitive" as const } },
              {
                keyword: {
                  is: { keyword: { contains: term, mode: "insensitive" as const } },
                },
              },
            ]),
          },
          include: { keyword: { select: { keyword: true } } },
          orderBy: [{ postedAt: "desc" }, { likeCount: "desc" }, { externalId: "asc" }],
          take: SCHEDULER_EXCLUDED_ID_LIMIT,
        });
        for (const post of posts) {
          const metadata = this.jsonRecord(post.metadata);
          const source: Record<string, unknown> = {
            datasetPostId: post.id,
            platform: post.platform,
            externalId: post.externalId,
            author: post.authorDisplayName ?? post.authorUsername ?? "",
            authorDisplayName: post.authorDisplayName ?? "",
            authorUsername: post.authorUsername ?? "",
            caption: post.text,
            normalizedCaption: post.normalizedCaption ?? "",
            aiTopic: post.aiTopic ?? "",
            title: metadata?.title ?? "",
            summary: metadata?.summary ?? metadata?.description ?? "",
            metadata: post.metadata,
            url: post.sourceUrl ?? post.normalizedUrl ?? "",
            postedAt: post.postedAt?.toISOString() ?? "",
            likesCount: Number(post.likeCount),
            commentsCount: Number(post.commentCount),
            viewsCount: Number(post.viewCount),
            sharesCount: Number(post.shareCount),
            query,
            matchedQueries: [query],
          };
          if (!this.sourceMatchesScheduledQuery(source, query, this.queryMode(message))) continue;
          const identity = this.sourcePlatformIdentity(source);
          if (!identity) continue;
          const key = `${platform}|${identity}`;
          const current = selected.get(key);
          selected.set(key, {
            ...(current ?? {}),
            ...source,
            matchedQueries: this.mergeMatchedQueries(
              Array.isArray(current?.matchedQueries) ? current.matchedQueries.map(String) : [],
              [query],
            ),
          });
        }
      }
    }
    return [...selected.values()];
  }

  private async datasetSourcesForSchedule(
    message: SchedulerQueueMessage,
    queries: string[],
  ): Promise<Array<Record<string, unknown>>> {
    if (!this.prisma) return [];
    const baseQuery = String(message.configuration.query ?? queries[0] ?? "").trim();
    const searchTerms = (queries.length > 0 ? queries : [baseQuery])
      .map((value) => value.trim())
      .filter(Boolean)
      .filter((value, index, values) => values.indexOf(value) === index);
    if (searchTerms.length === 0) return [];

    const { from, to } = this.scheduledSourceDateBounds(message);

    const maximumPerKeywordPerPlatform = Math.max(
      1,
      Math.trunc(Number(message.configuration.targetPerPlatform ?? 1)),
    );
    const commentSelectionStrategy = this.scheduledCommentSelectionStrategy(message);
    const commentOrderBy =
      commentSelectionStrategy === "latest_activity"
        ? ([
            { postedAt: "desc" },
            { likeCount: "desc" },
            { replyCount: "desc" },
            { externalId: "asc" },
          ] satisfies Prisma.DatasetCommentOrderByWithRelationInput[])
        : ([
            { likeCount: "desc" },
            { replyCount: "desc" },
            { postedAt: "desc" },
            { externalId: "asc" },
          ] satisfies Prisma.DatasetCommentOrderByWithRelationInput[]);
    const selected = new Map<string, Record<string, unknown>>();
    for (const searchTerm of searchTerms) {
      const entityProfile = buildDynamicEntityProfile(searchTerm);
      const discoveryTerms = [
        searchTerm,
        ...(entityProfile?.aliases ?? []),
        ...(entityProfile?.tokens ?? []),
      ]
        .map((value) => value.trim())
        .filter(Boolean)
        .filter((value, index, values) => values.indexOf(value) === index)
        .slice(0, 18);
      // Fetch every platform independently and preserve full-phrase candidates
      // before the wider alias/token discovery. Previously generic tokens such
      // as "merah" and "putih" filled the global engagement-sorted limit, so
      // exact low-engagement Kopdes News rows were discarded before validation.
      type DatasetCandidate = Prisma.DatasetPostGetPayload<{
        include: {
          keyword: { select: { keyword: true } };
          comments: true;
        };
      }>;
      const candidatesById = new Map<string, DatasetCandidate>();
      const platforms = ["instagram", "tiktok", "twitter", "news"] as const;
      const exactTerms = [searchTerm, ...(entityProfile?.aliases ?? [])]
        .map((value) => value.trim())
        .filter((value) => value.split(/\s+/).length > 1)
        .filter((value, index, values) => values.indexOf(value) === index)
        .slice(0, 8);
      for (const platform of platforms) {
        const displayFilter = message.configuration.displayFilters?.[platform];
        const commonWhere = {
          workspaceId: message.workspaceId,
          ...(message.configuration.relevanceMode === "strict" ? { official: true } : {}),
          archivedAt: null,
          sourceUrl: { not: null },
          platform,
          postedAt: { gte: from, lte: to },
          // This is a Dataset Center selection constraint, not an acquisition
          // parameter. Engine dispatch is independently guarded by
          // assertNoDisplayThresholds(). Keep its OR group nested because the
          // caller adds a separate OR group for discovery terms.
          AND: [schedulerDisplayFilterWhere(displayFilter)],
        };
        const exactCandidates =
          exactTerms.length > 0
            ? await this.prisma.datasetPost.findMany({
                where: {
                  ...commonWhere,
                  OR: exactTerms.flatMap((term) => [
                    { text: { contains: term, mode: "insensitive" as const } },
                    { normalizedCaption: { contains: term, mode: "insensitive" as const } },
                    { aiTopic: { contains: term, mode: "insensitive" as const } },
                    {
                      keyword: {
                        is: { keyword: { contains: term, mode: "insensitive" as const } },
                      },
                    },
                  ]),
                },
                include: {
                  keyword: { select: { keyword: true } },
                  comments: {
                    orderBy: commentOrderBy,
                    take: COMMENT_CANDIDATE_LIMIT,
                  },
                },
                orderBy: [
                  { likeCount: "desc" },
                  { commentCount: "desc" },
                  { viewCount: "desc" },
                  { postedAt: "desc" },
                ],
                take: Math.min(160, maximumPerKeywordPerPlatform * 8),
              })
            : [];
        for (const candidate of exactCandidates) {
          if (candidate.platform === platform) candidatesById.set(candidate.id, candidate);
        }
        // Raw exact matches are not proof of usable coverage. They can all be
        // below the display engagement floor or have incomplete metrics, so
        // always evaluate the bounded alias/token pool before final selection.
        const expandedCandidates = await this.prisma.datasetPost.findMany({
          where: {
            ...commonWhere,
            OR: discoveryTerms.flatMap((term) => [
              { text: { contains: term, mode: "insensitive" as const } },
              { normalizedCaption: { contains: term, mode: "insensitive" as const } },
              { aiTopic: { contains: term, mode: "insensitive" as const } },
              { authorDisplayName: { contains: term, mode: "insensitive" as const } },
              { authorUsername: { contains: term, mode: "insensitive" as const } },
              {
                keyword: {
                  is: { keyword: { contains: term, mode: "insensitive" as const } },
                },
              },
            ]),
          },
          include: {
            keyword: { select: { keyword: true } },
            comments: {
              orderBy: commentOrderBy,
              take: COMMENT_CANDIDATE_LIMIT,
            },
          },
          orderBy: [
            { likeCount: "desc" },
            { commentCount: "desc" },
            { viewCount: "desc" },
            { postedAt: "desc" },
          ],
          // Inspect at least the complete 350-record Twitter acquisition pool.
          // The old 320 cap could discard valid multi-metric combinations
          // before the display filter was evaluated.
          take: Math.min(GENERAL_CANDIDATE_SAFE_LIMIT, maximumPerKeywordPerPlatform * 16),
        });
        for (const candidate of expandedCandidates) {
          if (candidate.platform === platform && !candidatesById.has(candidate.id)) {
            candidatesById.set(candidate.id, candidate);
          }
        }
      }
      const candidates = [...candidatesById.values()];
      const rankingCandidates = candidates.map((post) => ({
        ...post,
        caption: post.text,
        url: post.sourceUrl ?? "",
        author: post.authorDisplayName ?? post.authorUsername ?? "",
        username: post.authorUsername ?? "",
      }));
      const rankedCandidates =
        message.configuration.relevanceMode === "broad"
          ? ["instagram", "tiktok", "twitter", "news"].flatMap((platform) => {
              const platformCandidates = rankingCandidates.filter(
                (candidate) => candidate.platform === platform,
              );
              // Natural AND is a hard eligibility rule, even when discovery is
              // broad. Rank only candidates that already satisfy every required
              // term; otherwise high-engagement single-term posts can consume
              // the per-platform cap and leave valid cached posts behind.
              const eligiblePlatformCandidates =
                this.queryMode(message) === "all_terms"
                  ? platformCandidates.filter((candidate) =>
                      this.sourceMatchesScheduledQuery(candidate, searchTerm, "all_terms"),
                    )
                  : platformCandidates;
              const ranking = rankGeneralSearchCandidatesWithDiagnostics(
                eligiblePlatformCandidates,
                searchTerm,
                // Keep the complete relevant ordering here. The display cap
                // is enforced only after the cross-query URL map below has
                // skipped records already selected for another keyword.
                Math.max(maximumPerKeywordPerPlatform, eligiblePlatformCandidates.length),
                [],
                { selectionPolicy: "inclusive" },
              );
              this.logger.debug(
                JSON.stringify({
                  event: "scheduler_general_search_pipeline",
                  executionId: message.executionId,
                  platform,
                  keyword: searchTerm,
                  candidateCount: platformCandidates.length,
                  requested: maximumPerKeywordPerPlatform,
                  candidate_pool: platformCandidates.length,
                  expanded_pool: ranking.diagnostics.expandedPoolSize,
                  relevance_pass: ranking.diagnostics.relevancePassCount,
                  quality_pass: ranking.diagnostics.qualityPassCount,
                  tier_a: ranking.diagnostics.tierACount,
                  tier_b: ranking.diagnostics.tierBCount,
                  tier_c: ranking.diagnostics.tierCCount,
                  tier_d: ranking.diagnostics.tierDCount,
                  quality_a: ranking.diagnostics.qualityACount,
                  quality_b: ranking.diagnostics.qualityBCount,
                  quality_c: ranking.diagnostics.qualityCCount,
                  quality_d: ranking.diagnostics.qualityDCount,
                  engagement_a: ranking.diagnostics.engagementACount,
                  engagement_b: ranking.diagnostics.engagementBCount,
                  engagement_c: ranking.diagnostics.engagementCCount,
                  engagement_d: ranking.diagnostics.engagementDCount,
                  engagement_z: ranking.diagnostics.engagementZCount,
                  engagement_unknown: ranking.diagnostics.engagementUnknownCount,
                  small_sample_mode: ranking.diagnostics.smallSampleMode,
                  engagement_coverage: ranking.diagnostics.engagementCoverage,
                  current_cutoff_score: ranking.diagnostics.currentCutoffScore,
                  best_candidate_score: ranking.diagnostics.bestCandidateScore,
                  duplicate_removed: ranking.diagnostics.rejectedDuplicateCount,
                  zero_engagement_removed_from_display:
                    ranking.diagnostics.zeroEngagementRemovedFromDisplayCount,
                  sourceAccepted: eligiblePlatformCandidates.length,
                  final_selected: ranking.diagnostics.finalSelectedCount,
                  expansion_rounds: ranking.diagnostics.expansionRounds,
                  display_filter_stage: message.configuration.displayFilters?.[
                    platform as SourcePlatform
                  ]
                    ? "dataset_selection"
                    : "inactive",
                  display_filter_forwarded_to_engine: false,
                  display_filter:
                    message.configuration.displayFilters?.[platform as SourcePlatform] ?? null,
                }),
              );
              return platform === "instagram"
                ? this.sortInstagramDisplayCandidates(message, ranking.items)
                : ranking.items;
            })
          : rankingCandidates;
      const perPlatform = new Map<string, number>();
      for (const post of rankedCandidates) {
        if (post.platform === "twitter" && /^RT\s+@/i.test(post.text)) continue;
        if (
          !this.passesScheduledDisplayFilter(message, {
            platform: post.platform,
            likesCount: Number(post.likeCount),
            commentsCount: Number(post.commentCount),
            viewsCount: Number(post.viewCount),
            sharesCount: Number(post.shareCount),
          })
        ) {
          continue;
        }
        const metadata = this.jsonRecord(post.metadata);
        const postSearchText = this.sourceSearchText({
          author: post.authorDisplayName ?? post.authorUsername ?? "",
          authorDisplayName: post.authorDisplayName ?? "",
          authorUsername: post.authorUsername ?? "",
          caption: post.text,
          normalizedCaption: post.normalizedCaption ?? "",
          text: post.text,
          title: metadata?.title,
          content: metadata?.content,
          summary: metadata?.summary,
          description: metadata?.description,
          aiTopic: post.aiTopic ?? "",
          url: post.sourceUrl ?? "",
          metadata: post.metadata,
        });
        if (entityProfile && message.configuration.relevanceMode !== "broad") {
          const relevance = scoreDynamicEntityCandidate(
            postSearchText,
            entityProfile,
            Math.min(100, Math.log10(Number(post.likeCount) + 1) * 25),
          );
          if (!relevance.accepted) continue;
        }
        const key = `${post.platform}|${this.normalizedSourceUrl(post.sourceUrl ?? "")}`;
        const current = selected.get(key);
        const matchedQueries = this.mergeMatchedQueries(
          Array.isArray(current?.matchedQueries) ? current.matchedQueries.map(String) : [],
          [searchTerm],
        );
        if (current) {
          selected.set(key, {
            ...current,
            query: matchedQueries.join(", "),
            matchedQueries,
          });
          continue;
        }
        const currentCount = perPlatform.get(post.platform) ?? 0;
        const queryTarget = this.scheduledQueryTarget(message);
        if (currentCount >= queryTarget) continue;
        perPlatform.set(post.platform, currentCount + 1);
        selected.set(key, {
          datasetPostId: post.id,
          platform: post.platform,
          query: matchedQueries.join(", "),
          matchedQueries,
          author: post.authorDisplayName ?? post.authorUsername ?? "",
          title: metadata?.title ?? "",
          caption: post.text,
          normalizedCaption: post.normalizedCaption ?? "",
          aiTopic: post.aiTopic ?? "",
          summary: metadata?.summary ?? metadata?.description ?? "",
          metadata: post.metadata,
          url: post.sourceUrl ?? "",
          imageUrl: post.thumbnailUrl ?? "",
          postedAt: post.postedAt?.toISOString() ?? "",
          likesCount: Number(post.likeCount),
          viewsCount: Number(post.viewCount),
          commentsCount: Number(post.commentCount),
          sharesCount: Number(post.shareCount),
          // Dataset ingestion persists normalized numeric columns. At this
          // stage zero is an observed value, unlike a missing provider field
          // on a fresh result envelope.
          metricAvailability: ["likes", "comments", "views", "shares"],
          topComments: this.finalTopComments(
            post.comments,
            commentSelectionStrategy,
            this.scheduledTopCommentsLimit(message, post.platform),
          ),
        });
      }
    }
    return [...selected.values()];
  }

  private mergeReportSources(
    freshSources: Array<Record<string, unknown>>,
    storedSources: Array<Record<string, unknown>>,
  ): Array<Record<string, unknown>> {
    const merged = new Map<string, Record<string, unknown>>();
    for (const source of [...storedSources, ...freshSources]) {
      const platform = String(source.platform ?? "unknown").toLocaleLowerCase();
      const url = String(source.url ?? "");
      if (!url) continue;
      const key = `${platform}|${this.normalizedSourceUrl(url)}`;
      const current = merged.get(key);
      merged.set(key, {
        ...(current ?? {}),
        ...source,
        datasetPostId: source.datasetPostId ?? current?.datasetPostId,
        author: source.author || current?.author || "",
        caption: source.caption || current?.caption || "",
        imageUrl: source.imageUrl || current?.imageUrl || "",
        postedAt: source.postedAt || current?.postedAt || "",
        likesCount: Math.max(Number(current?.likesCount ?? 0), Number(source.likesCount ?? 0)),
        commentsCount: Math.max(
          Number(current?.commentsCount ?? 0),
          Number(source.commentsCount ?? 0),
        ),
        viewsCount: Math.max(Number(current?.viewsCount ?? 0), Number(source.viewsCount ?? 0)),
        sharesCount: Math.max(Number(current?.sharesCount ?? 0), Number(source.sharesCount ?? 0)),
        metricAvailability: [
          ...(Array.isArray(current?.metricAvailability)
            ? current.metricAvailability.map(String)
            : []),
          ...(Array.isArray(source.metricAvailability)
            ? source.metricAvailability.map(String)
            : []),
        ].filter((value, index, values) => values.indexOf(value) === index),
        query: this.mergeMatchedQueries(
          Array.isArray(current?.matchedQueries) ? current.matchedQueries.map(String) : [],
          Array.isArray(source.matchedQueries)
            ? source.matchedQueries.map(String)
            : [String(source.query ?? "")],
        ).join(", "),
        matchedQueries: this.mergeMatchedQueries(
          Array.isArray(current?.matchedQueries) ? current.matchedQueries.map(String) : [],
          Array.isArray(source.matchedQueries)
            ? source.matchedQueries.map(String)
            : [String(source.query ?? "")],
        ),
        topComments:
          Array.isArray(source.topComments) && source.topComments.length > 0
            ? source.topComments
            : Array.isArray(current?.topComments)
              ? current.topComments
              : [],
        analysisComments: Array.isArray(source.analysisComments)
          ? source.analysisComments
          : Array.isArray(current?.analysisComments)
            ? current.analysisComments
            : [],
      });
    }
    const grouped = new Map<string, Array<Record<string, unknown>>>();
    for (const source of merged.values()) {
      const platform = String(source.platform ?? "unknown").toLocaleLowerCase();
      grouped.set(platform, [...(grouped.get(platform) ?? []), source]);
    }
    return [...grouped.values()].flatMap((sources) =>
      sources.sort((left, right) => this.sourceEngagement(right) - this.sourceEngagement(left)),
    );
  }

  private async withDatasetPostIds(
    workspaceId: string,
    sources: Array<Record<string, unknown>>,
  ): Promise<Array<Record<string, unknown>>> {
    if (!this.prisma) return sources;
    const urls = sources.map((source) => String(source.url ?? "")).filter(Boolean);
    if (urls.length === 0) return sources;
    const externalIds = urls.flatMap((url) => {
      const match = url.match(/\/(?:status|video|p|reel|reels)\/([^/?#]+)/i)?.[1];
      return match ? [match] : [];
    });
    const posts = await this.prisma.datasetPost.findMany({
      where: {
        workspaceId,
        archivedAt: null,
        OR: [
          { sourceUrl: { in: urls } },
          ...(externalIds.length > 0 ? [{ externalId: { in: externalIds } }] : []),
        ],
      },
      include: {
        keyword: { select: { keyword: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
    const byUrl = new Map(
      posts
        .filter((post) => post.sourceUrl)
        .map((post) => [
          `${post.platform}|${this.normalizedSourceUrl(post.sourceUrl ?? "")}`,
          post,
        ]),
    );
    return sources.map((source) => {
      const platform = String(source.platform ?? "").toLocaleLowerCase("id-ID");
      const post = byUrl.get(`${platform}|${this.normalizedSourceUrl(String(source.url ?? ""))}`);
      if (!post) return source;
      return {
        ...source,
        datasetPostId: post.id,
        author: post.authorDisplayName ?? post.authorUsername ?? source.author ?? "",
        caption: post.text || source.caption || "",
        url: post.sourceUrl ?? source.url ?? "",
        imageUrl: post.thumbnailUrl ?? source.imageUrl ?? "",
        postedAt: post.postedAt?.toISOString() ?? source.postedAt ?? "",
        likesCount: Number(post.likeCount),
        commentsCount: Number(post.commentCount),
        viewsCount: Number(post.viewCount),
        sharesCount: Number(post.shareCount),
        matchedQueries: this.mergeMatchedQueries(
          source.matchedQueries,
          post.keyword?.keyword ? [post.keyword.keyword] : [],
        ),
        // Comment data remains the immutable snapshot returned by this
        // scheduler execution. Dataset Center is used only for post identity
        // and engagement enrichment, never to widen the analysis corpus.
        topComments: Array.isArray(source.topComments)
          ? source.topComments.slice(0, MAX_TOP_COMMENT_LIMIT)
          : [],
        analysisComments: Array.isArray(source.analysisComments) ? source.analysisComments : [],
      };
    });
  }

  private rankScheduleComments(values: unknown[]): Array<Record<string, unknown>> {
    const unique = new Map<string, Record<string, unknown>>();
    for (const value of values) {
      const comment = this.jsonRecord(value);
      if (!comment) continue;
      const text = this.stringField(comment, ["text", "comment", "content"]);
      if (!text) continue;
      const author = this.stringField(comment, [
        "author",
        "authorUsername",
        "author_username",
        "username",
        "user",
      ]);
      const id = this.stringField(comment, ["id", "commentId", "comment_id", "externalId"]);
      const fingerprint = id
        ? `id:${id}`
        : `text:${author.toLocaleLowerCase("id-ID")}|${text
            .toLocaleLowerCase("id-ID")
            .replace(/\s+/g, " ")}`;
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

  private sourceEngagement(source: Record<string, unknown>): number {
    return (
      Number(source.likesCount ?? 0) +
      Number(source.commentsCount ?? 0) +
      Number(source.viewsCount ?? 0) +
      Number(source.sharesCount ?? 0)
    );
  }

  private finalTopComments(
    comments: Array<{
      externalId: string;
      text: string;
      authorUsername: string | null;
      authorDisplayName: string | null;
      likeCount: bigint;
      replyCount: bigint;
      postedAt: Date | null;
      metadata: Prisma.JsonValue | null;
    }>,
    strategy: CommentSelectionStrategy = "top_engagement",
    selectedLimit = FINAL_TOP_COMMENT_LIMIT,
  ): Array<Record<string, unknown>> {
    const selection = selectComments(
      comments.map((comment) => ({
        id: comment.externalId,
        author: comment.authorDisplayName ?? comment.authorUsername ?? "pengguna",
        text: comment.text,
        likes: Number(comment.likeCount),
        replies: Number(comment.replyCount),
        posted_at: comment.postedAt?.toISOString() ?? null,
      })),
      {
        strategy,
        maxCandidates: COMMENT_CANDIDATE_LIMIT,
        selectedLimit: Math.min(MAX_TOP_COMMENT_LIMIT, Math.max(1, Math.trunc(selectedLimit))),
      },
    );
    return selection.selected.map((comment) => ({
      id: comment.externalId,
      author: comment.author,
      text: comment.text,
      likes: comment.likes,
      replies: comment.replies,
      postedAt: comment.postedAt ?? "",
      selectionScore: comment.score,
      selectionStrategy: strategy,
      selectionCategories: comment.categories,
    }));
  }

  private scheduledTopCommentsLimit(message: SchedulerQueueMessage, platform?: string): number {
    const perPlatform =
      platform === "instagram" || platform === "tiktok" || platform === "twitter"
        ? Number(message.configuration.commentLimits?.[platform])
        : Number.NaN;
    return Math.min(
      MAX_TOP_COMMENT_LIMIT,
      Math.max(
        1,
        Math.trunc(
          (Number.isFinite(perPlatform)
            ? perPlatform
            : Number(message.configuration.topCommentsLimit)) || FINAL_TOP_COMMENT_LIMIT,
        ),
      ),
    );
  }

  private validDate(value: unknown, fallback: Date, endOfDay = false): Date {
    if (typeof value !== "string" || !value.trim()) return fallback;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return fallback;
    if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(value)) parsed.setHours(23, 59, 59, 999);
    return parsed;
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
    // Some engine adapters wrap the actual collection in one or more object
    // envelopes (for example result.item.posts). Traverse only records that do
    // not already look like a source item so a nested author/user object can
    // never replace a valid post.
    const hasSourceIdentity = Boolean(
      this.stringField(record, [
        "url",
        "postUrl",
        "post_url",
        "video_url",
        "tweet_url",
        "permalink",
        "webVideoUrl",
        "source_url",
        "link",
      ]),
    );
    if (!hasSourceIdentity) {
      for (const key of ["result", "item", "payload", "response"]) {
        const nested = this.flattenRecords(record[key]);
        if (nested.length > 0) return nested;
      }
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

  private dateField(record: Record<string, unknown>, keys: string[]): string {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) return value.trim();
        const parsed = new Date(numeric < 10_000_000_000 ? numeric * 1_000 : numeric);
        if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
      }
      if (typeof value === "number" && Number.isFinite(value)) {
        const parsed = new Date(value < 10_000_000_000 ? value * 1_000 : value);
        if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
      }
    }
    return "";
  }

  private isOfficialOriginalTwitterRecord(record: Record<string, unknown>): boolean {
    const text = this.stringField(record, ["text", "full_text", "rawContent", "content"]);
    const retweeted =
      record.retweeted === true ||
      record.isRetweet === true ||
      record.is_retweet === true ||
      /^RT\s+@/i.test(text);
    if (retweeted) return false;

    const author = this.stringField(record, [
      "username",
      "author",
      "screen_name",
      "user",
      "account",
    ])
      .replace(/^@/, "")
      .toLocaleLowerCase();
    const officialMedia = new Set([
      "detikcom",
      "kompascom",
      "cnnindonesia",
      "tempodotco",
      "liputan6dotcom",
      "kumparan",
      "antaranews",
      "metro_tv",
      "tvonenews",
      "cnbcindonesia",
      "bisniscom",
      "kontannews",
      "republikaonline",
      "beritasatu",
      "sindonews",
      "idx_channel",
    ]);
    return officialMedia.has(author);
  }

  private numberField(record: Record<string, unknown>, keys: string[]): number {
    const stats = this.jsonRecord(record.stats);
    for (const key of keys) {
      const numeric = Number(record[key] ?? stats?.[key]);
      if (Number.isFinite(numeric) && numeric >= 0) return numeric;
    }
    return 0;
  }

  private numberFieldAvailable(record: Record<string, unknown>, keys: string[]): boolean {
    const stats = this.jsonRecord(record.stats);
    return keys.some((key) => {
      const value = record[key] ?? stats?.[key];
      return value !== null && value !== undefined && Number.isFinite(Number(value));
    });
  }

  private embeddedEngagement(value: string): {
    caption: string;
    likesCount: number;
    commentsCount: number;
    viewsCount: number;
    sharesCount: number;
  } {
    const empty = {
      caption: value,
      likesCount: 0,
      commentsCount: 0,
      viewsCount: 0,
      sharesCount: 0,
    };
    const prefix = value.match(/^\s*(.{1,160}?)\s*[–—-]\s*(.+)$/s);
    if (!prefix) return empty;

    const metrics = { likesCount: 0, commentsCount: 0, viewsCount: 0, sharesCount: 0 };
    const metricPattern =
      /([\d.,]+\s*(?:k|m|b|rb|ribu|jt|juta|miliar)?)\s*(likes?|suka|comments?|komentar|views?|tayangan|shares?|bagikan)\b/gi;
    let matches = 0;
    for (const match of (prefix[1] ?? "").matchAll(metricPattern)) {
      const amount = this.compactMetric(match[1] ?? "");
      const label = (match[2] ?? "").toLocaleLowerCase();
      if (/like|suka/.test(label)) metrics.likesCount = amount;
      else if (/comment|komentar/.test(label)) metrics.commentsCount = amount;
      else if (/view|tayangan/.test(label)) metrics.viewsCount = amount;
      else if (/share|bagikan/.test(label)) metrics.sharesCount = amount;
      matches += 1;
    }
    if (matches === 0) return empty;

    let caption = (prefix[2] ?? value).trim();
    caption = caption.match(/^[\w.]+\s+on\s+[^:]+:\s*(.+)$/is)?.[1]?.trim() ?? caption;
    if (
      caption.length >= 2 &&
      caption[0] === caption[caption.length - 1] &&
      (caption[0] === '"' || caption[0] === "'")
    ) {
      caption = caption.slice(1, -1).trim();
    }
    return { caption, ...metrics };
  }

  private compactMetric(value: string): number {
    const normalized = value.trim().toLocaleLowerCase().replace(/\s+/g, "");
    const suffix = normalized.match(/(miliar|juta|ribu|rb|jt|[kmb])$/)?.[1] ?? "";
    const multiplier = ["k", "rb", "ribu"].includes(suffix)
      ? 1_000
      : ["m", "jt", "juta"].includes(suffix)
        ? 1_000_000
        : ["b", "miliar"].includes(suffix)
          ? 1_000_000_000
          : 1;
    let digits = suffix ? normalized.slice(0, -suffix.length) : normalized;
    if (multiplier > 1) {
      digits = digits.replace(",", ".").replace(/\.(?=.*\.)/g, "");
    } else {
      digits = digits.replace(/[.,](?=\d{3}(?:\D|$))/g, "").replace(",", ".");
    }
    const parsed = Number(digits) * multiplier;
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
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
      "thumbnail_src",
      "thumbnail",
      "video_thumbnail",
      "displayImage",
      "displayUrl",
      "display_url",
      "image_url",
      "imageUrl",
      "cover",
      "coverUrl",
      "cover_url",
      "originCover",
      "origin_cover",
      "dynamicCover",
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
      let host = url.hostname.toLocaleLowerCase("id-ID").replace(/^www\./, "");
      if (host === "twitter.com" || host === "mobile.twitter.com") host = "x.com";
      let path = url.pathname.replace(/\/+$/, "").toLocaleLowerCase("id-ID");
      path = path.match(/\/(?:p|reel|reels|video|status)\/[^/]+/i)?.[0] ?? path;
      path = path.replace(/^\/reels\//, "/reel/");
      return `${host}${path}`;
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
    for (const key of ["schedule_query", "keyword", "hashtag", "target", "url", "username"]) {
      const value = params[key];
      if (typeof value === "string" && value.trim()) return value.trim().replace(/^#+/, "");
    }
    return "scheduled-query";
  }

  private withRecoveryAcquisitionLane(
    message: SchedulerQueueMessage,
    task: SchedulerActorTask,
    logicalQuery: string,
    sources: Array<Record<string, unknown>>,
    recoveryRound: number,
  ): { actor: string; params: Record<string, unknown> } {
    const round = Math.max(1, Math.min(4, Math.trunc(recoveryRound)));
    let actor = task.actor;
    const equivalentParams = this.withEquivalentRecoveryQuery(task.params, logicalQuery, sources);
    // Recovery helpers may preserve the original parameter object. Clone it so
    // constructing a later lane cannot retroactively mutate an earlier lane or
    // the configured primary task.
    const params = {
      ...this.withRecoverySourceCoverage(task.platform, equivalentParams, round),
    };
    params.schedule_query = logicalQuery;
    params.dataset_keyword = logicalQuery;
    params.query_mode = this.queryMode(message);
    params.schedule_query_variant = `${task.platform}-coverage-lane-${round}`;
    params.retrieval_lane = `${task.platform}-coverage-lane-${round}`;

    if (task.platform === "twitter") {
      for (const key of [
        "date_from",
        "date_to",
        "dateFrom",
        "dateTo",
        "lookback_days",
        "lookbackDays",
        "days",
        "since",
        "until",
        "watermark_from",
        "watermarkFrom",
        "start_date",
        "end_date",
        "startDate",
        "endDate",
      ]) {
        delete params[key];
      }
      params.collection_window = "all_available";
      const configuredVariants = Array.isArray(params.query_variants)
        ? params.query_variants.map(String)
        : [];
      const plain = logicalQuery.replace(/\s+AND\s+/gi, " ").trim();
      const compact = `#${normalizeEntityText(plain).replace(/\s+/g, "")}`;
      const laneVariants = [...configuredVariants, plain, compact]
        .map((variant) => this.sanitizeTwitterQueryVariant(variant))
        .filter(Boolean)
        .filter((variant) => matchesSchedulerQuery(variant, logicalQuery, this.queryMode(message)))
        .filter(
          (variant, index, values) =>
            values.findIndex(
              (candidate) => normalizeEntityText(candidate) === normalizeEntityText(variant),
            ) === index,
        );
      const laneVariant = laneVariants[(round - 1) % Math.max(1, laneVariants.length)] ?? plain;
      for (const key of ["keyword", "hashtag", "query", "search", "target"]) {
        delete params[key];
      }
      params.keyword = laneVariant;
      params.retrieval_query_variant = laneVariant;
      params.product = ["Latest", "Media", "Top"][round - 1] ?? "Latest";
      return { actor, params };
    }

    if (task.platform === "tiktok") {
      const plain = logicalQuery
        .replace(/\s+AND\s+/gi, " ")
        .replace(/^#+/, "")
        .trim();
      for (const key of ["hashtag", "query", "search", "target", "expanded_terms"]) {
        delete params[key];
      }
      // Recovery resumes keyword-only tiered cursors and never dispatches a
      // TikTok hashtag actor. The backend may still submit a compact hashtag
      // as a signed keyword-search lane; final relevance remains in Core API.
      actor = "keyword_search";
      params.keyword = plain;
      params.retrieval_query_variant = plain;
      params.tiktok_tiered_keyword_variants = true;
      params.tiktok_tiered_keyword_variant_round = round;
      return { actor, params };
    }

    if (task.platform === "instagram") {
      const terms = schedulerQueryTerms(logicalQuery);
      const compact = normalizeEntityText(logicalQuery).replace(/\s+/g, "");
      const hashtagVariants = [compact, ...terms]
        .map((value) =>
          normalizeEntityText(value)
            .replace(/[^\p{L}\p{N}]+/gu, "")
            .slice(0, 100),
        )
        .filter(Boolean)
        .filter((value, index, values) => values.indexOf(value) === index);
      for (const key of ["keyword", "hashtag", "query", "search", "target"]) {
        delete params[key];
      }
      const originalKeywordActor = task.actor === "keyword_search";
      const useKeywordActor = originalKeywordActor
        ? round === 2 || round === 4
        : round === 1 || round === 3;
      if (useKeywordActor) {
        actor = "keyword_search";
        params.keyword = String(params.retrieval_query_variant ?? logicalQuery).trim();
        params.media_only = false;
        params.preserve_unfiltered = true;
        delete params.sort;
        delete params.include_top;
        delete params.include_recent;
        delete params.recent_pages;
      } else if (round <= 2) {
        actor = "hashtag_search";
        params.hashtag = hashtagVariants[0] ?? compact;
        params.sort = "recent";
        params.include_top = false;
        params.include_recent = true;
        params.recent_pages = Math.min(12, Math.max(5, Number(params.recent_pages ?? 5)));
      } else {
        actor = "hashtag_search";
        params.hashtag = hashtagVariants[1] ?? hashtagVariants[0] ?? compact;
        params.sort = "recent";
        params.include_top = false;
        params.include_recent = true;
        params.preserve_unfiltered = true;
      }
      return { actor, params };
    }

    if (task.platform === "news") {
      const terms = schedulerQueryTerms(logicalQuery);
      const reversed = [...terms].reverse().join(" ");
      const mbgExpanded = terms
        .map((term) => (term === "mbg" ? "makan bergizi gratis" : term))
        .join(" ");
      const variants = [reversed, mbgExpanded]
        .map((variant) => variant.trim())
        .filter(Boolean)
        .filter(
          (variant, index, values) =>
            normalizeEntityText(variant) !== normalizeEntityText(logicalQuery) &&
            values.findIndex(
              (candidate) => normalizeEntityText(candidate) === normalizeEntityText(variant),
            ) === index,
        );
      const laneVariant = variants[(round - 1) % Math.max(1, variants.length)] ?? logicalQuery;
      for (const key of ["hashtag", "query", "search", "target"]) delete params[key];
      params.keyword = laneVariant;
      params.retrieval_query_variant = laneVariant;
      return { actor, params };
    }

    return { actor, params };
  }

  private withEquivalentRecoveryQuery(
    params: Record<string, unknown>,
    logicalQuery: string,
    sources: Array<Record<string, unknown>>,
  ): Record<string, unknown> {
    const retrievalQuery = this.equivalentEditorialQuery(logicalQuery, sources);
    if (retrievalQuery === logicalQuery) return params;

    const updated: Record<string, unknown> = {
      ...params,
      schedule_query: logicalQuery,
      retrieval_query_variant: retrievalQuery,
    };
    for (const key of ["keyword", "hashtag", "query", "target"] as const) {
      if (typeof params[key] === "string" && params[key].trim()) {
        updated[key] = retrievalQuery;
        break;
      }
    }
    return updated;
  }

  private withRecoverySourceCoverage(
    platform: SourcePlatform,
    params: Record<string, unknown>,
    recoveryRound: number,
  ): Record<string, unknown> {
    if (platform !== "tiktok" || !Array.isArray(params.official_media_accounts)) return params;
    const accounts = params.official_media_accounts
      .map(String)
      .map((value) => value.trim())
      .filter(Boolean)
      .filter((value, index, values) => values.indexOf(value) === index);
    if (accounts.length <= 4) return params;

    // TikTok's safe official-media collector intentionally probes four account
    // queries per request. Rotate that window on recovery so every round covers
    // new publishers instead of repeatedly returning the same duplicate pool.
    const offset = (Math.max(1, Math.trunc(recoveryRound)) * 4) % accounts.length;
    return {
      ...params,
      official_media_accounts: [...accounts.slice(offset), ...accounts.slice(0, offset)],
      asre_official_media_offset: offset,
    };
  }

  private equivalentEditorialQuery(query: string, sources: Array<Record<string, unknown>>): string {
    const normalizedQuery = normalizeEntityText(query);
    if (!normalizedQuery || sources.length === 0) return query;
    const compactQuery = normalizedQuery.replace(/\s+/g, "");
    if (compactQuery.length >= 4) {
      for (const source of sources) {
        const words = normalizeEntityText(this.sourceSearchText(source))
          .split(/\s+/)
          .filter(Boolean);
        for (let start = 0; start < words.length; start += 1) {
          let compactCandidate = "";
          for (let end = start; end < Math.min(words.length, start + 4); end += 1) {
            compactCandidate += words[end];
            if (!compactQuery.startsWith(compactCandidate)) break;
            if (end > start && compactCandidate === compactQuery) {
              return words.slice(start, end + 1).join(" ");
            }
          }
        }
      }
    }
    const resolution = resolveEvidenceQuery(query, sources);
    const evidenceBacked = [
      ...resolution.activeVariants,
      ...resolution.candidates
        .filter(
          (candidate) =>
            candidate.state === "resolved" &&
            candidate.supportCount >= 3 &&
            candidate.distinctAuthors >= 3,
        )
        .map((candidate) => candidate.value),
    ].find((variant) => normalizeEntityText(variant) !== normalizedQuery);
    return evidenceBacked || query;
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

  private async withMissionHeartbeat<T>(
    work: Promise<T>,
    message: SchedulerQueueMessage,
    state: { progress: number; currentTask: string; worker: string },
  ): Promise<T> {
    const settled: Promise<{ type: "complete"; value: T } | { type: "error"; error: unknown }> =
      work.then(
        (value) => ({ type: "complete" as const, value }),
        (error: unknown) => ({ type: "error" as const, error }),
      );

    for (;;) {
      let heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
      const heartbeat = new Promise<{ type: "heartbeat" }>((resolve) => {
        heartbeatTimer = setTimeout(() => resolve({ type: "heartbeat" }), 2_000);
      });
      const outcome = await Promise.race([settled, heartbeat]);
      if (outcome.type === "complete") {
        if (heartbeatTimer) clearTimeout(heartbeatTimer);
        return outcome.value;
      }
      if (outcome.type === "error") {
        if (heartbeatTimer) clearTimeout(heartbeatTimer);
        throw outcome.error;
      }
      await this.updateMissionProgress(message.workspaceId, message.executionId, {
        progress: state.progress,
        currentPlatform: "report",
        currentTask: state.currentTask,
        worker: state.worker,
        retryCount: 0,
        synchronizedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  private interKeywordCooldownMs(): number {
    const configuredMinimum = process.env.SCHEDULER_INTER_KEYWORD_COOLDOWN_MIN_MS;
    const configuredMaximum = process.env.SCHEDULER_INTER_KEYWORD_COOLDOWN_MAX_MS;
    if (
      configuredMinimum === undefined &&
      configuredMaximum === undefined &&
      process.env.NODE_ENV === "test"
    ) {
      return 0;
    }
    return schedulerInterKeywordCooldownMs(
      Math.random(),
      configuredMinimum === undefined
        ? DEFAULT_INTER_KEYWORD_COOLDOWN_MIN_MS
        : Number(configuredMinimum),
      configuredMaximum === undefined
        ? DEFAULT_INTER_KEYWORD_COOLDOWN_MAX_MS
        : Number(configuredMaximum),
    );
  }
}
