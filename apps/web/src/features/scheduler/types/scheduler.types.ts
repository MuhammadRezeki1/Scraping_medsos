import type { SourcePlatform } from "@sios/engine-contracts";
import type { EngineJobResult } from "@sios/engine-contracts";

export interface EngineActorSchedulerConfiguration {
  type: "engine_actor";
  platform: SourcePlatform;
  actor: string;
  mode: "sync" | "async";
  params: Record<string, unknown>;
  priority: number;
  timezone: string;
}

export interface EngineActorTask {
  type: "engine_actor";
  platform: SourcePlatform;
  actor: string;
  mode: "sync" | "async";
  params: Record<string, unknown>;
  priority: number;
  timezone: string;
}

export interface DailyScheduleSlot {
  hour: number;
  minute: number;
}

export interface SchedulerDisplayFilter {
  minLikes?: number;
  minComments?: number;
  minViews?: number;
  minShares?: number;
}

export interface EngineActorGroupSchedulerConfiguration {
  type: "engine_actor_group";
  searchType: "keyword" | "hashtag";
  queryMode?: "single" | "all_terms" | "separate";
  relevanceMode?: "strict" | "broad";
  officialSources?: string[];
  query: string;
  queries: string[];
  lookbackDays: number;
  dateRangeMode?: "rolling" | "custom";
  dateFrom: string;
  dateTo: string;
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
  scheduleTimes?: DailyScheduleSlot[] | undefined;
  recurrenceMode?: "daily" | "weekly" | "monthly";
  scheduleWeekdays?: number[];
  scheduleMonthlyDay?: number;
  scheduleMonthlyDays?: number[];
  displayFilters?: Partial<Record<SourcePlatform, SchedulerDisplayFilter>>;
  tasks: EngineActorTask[];
  timezone: string;
  targetPerPlatform?: number;
}

export type SchedulerConfiguration =
  EngineActorSchedulerConfiguration | EngineActorGroupSchedulerConfiguration;

export interface SchedulerDataFilter {
  mode: "official" | "general";
  label: "Media Resmi" | "Umum";
  platforms: Partial<
    Record<SourcePlatform, { mode: "official" | "general"; label: "Media Resmi" | "Umum" }>
  >;
}

export interface SchedulerDatasetPreviewItem {
  datasetPostId: string;
  platform: string;
  query: string;
  matchedQueries?: string[];
  author: string;
  authorUsername: string;
  caption: string;
  url: string;
  imageUrl: string;
  postedAt: string;
  likesCount: number;
  viewsCount: number;
  commentsCount: number;
  sharesCount: number;
  topComments: Array<{ author: string; text: string; likes: number }>;
}

export interface SchedulerDatasetPreview {
  source: "dataset_center";
  status: "READY" | "NO_MATCH" | "SOURCE_ERROR";
  queries: string[];
  dateFrom: string;
  dateTo: string;
  targetPerPlatform: number;
  total: number;
  counts: Record<string, number>;
  queryCounts: Record<string, Record<string, number>>;
  items: SchedulerDatasetPreviewItem[];
  checkedAt: string;
  error?: string;
}

export interface SchedulerItem {
  id: string;
  investigationId: string;
  name: string;
  triggerType: "CRON" | "INTERVAL" | "MANUAL" | "IMMEDIATE";
  cronExpression: string | null;
  intervalSeconds: number | null;
  priority: "LOWEST" | "LOW" | "NORMAL" | "HIGH" | "HIGHEST";
  status: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  configuration: SchedulerConfiguration | null;
  dataFilter?: SchedulerDataFilter | null;
  investigation: { id: string; title: string };
  _count: { executions: number; queueItems: number };
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
  activeMission: SchedulerMission | null;
  datasetPreview: SchedulerDatasetPreview | null;
  coverSources: SchedulerCoverSource[];
}

export interface SchedulerCoverSource {
  platform: "instagram" | "tiktok" | "twitter";
  url: string;
  imageUrl: string;
  commentsCount: number;
}

export interface SchedulerMissionPlatform {
  platform: string;
  status: "queued" | "waiting" | "running" | "completed" | "partial" | "retry" | "failed";
  searchStatus: "queued" | "waiting" | "running" | "completed" | "retry" | "failed";
  stage: "collection" | "comments" | "completed";
  records: number;
  target: number;
  remaining: number;
  etaSeconds: number;
  estimatedCompletionAt: string | null;
  postThroughputPerMinute: number | null;
  comments: {
    completed: number;
    total: number;
    limitPerPost: number;
  };
  startedAt: string | null;
  finishedAt: string | null;
}

export interface SchedulerMission {
  id: string;
  type: "immediate" | "dataset_empty" | "scheduled" | "manual_refresh";
  priority: "CRITICAL" | "HIGH" | "NORMAL" | "LOW";
  status: string;
  progress: number;
  currentPlatform: string | null;
  currentTask: string;
  worker: string | null;
  updatedAt?: string;
  etaSeconds: number;
  datasets: Record<string, number>;
  selectionFunnel?: Record<
    string,
    {
      raw: number;
      cached: number;
      new: number;
      duplicateSkipped: number;
      unique: number;
      inDate: number;
      relevant: number;
      hydrationAttempted: number;
      hydrationSucceeded: number;
      metricsComplete: number;
      engagementQualified: number;
      final: number;
      desired: number;
      attemptedLanes: number;
      exhausted: boolean;
      shortfallReason: string | null;
    }
  >;
  platforms: SchedulerMissionPlatform[];
  timeline: Array<{ event: string; timestamp: string; timestampWib: string }>;
}

export interface CreateSchedulerInput {
  investigationId?: string;
  name: string;
  triggerType: "CRON" | "INTERVAL" | "MANUAL";
  cronExpression?: string;
  intervalSeconds?: number;
  priority: "LOW" | "NORMAL" | "HIGH";
  configuration: SchedulerConfiguration;
}

export type UpdateSchedulerInput = Partial<CreateSchedulerInput>;

export interface SchedulerExecutionJob {
  id: string;
  platform: SourcePlatform;
  engineName: string;
  actor: string;
  jobId: string;
  status: string;
  records: number;
  target: string;
  errorMessage: string | null;
  resultAvailable: boolean;
}

export interface SchedulerExecution {
  id: string;
  status: string;
  attempt: number;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  errorMessage: string | null;
  correlationId?: string;
  validationStatus?: "PENDING" | "VALID" | "PARTIAL" | "INVALID";
  plannedTargets?: unknown;
  progressState?: unknown;
  createdAt: string;
  jobs: SchedulerExecutionJob[];
  mission: Omit<SchedulerMission, "type" | "priority">;
}

export interface SchedulerExecutionResultJob extends EngineJobResult {
  id: string;
  engineName: string;
  target: string;
  errorMessage: string | null;
}

export interface SchedulerDailyReport {
  id: string;
  title: string;
  status: string;
  updatedAt: string;
  mode: "keyword" | "hashtag";
  context: string;
  queries: string[];
  summary: string;
  sourceOverview: string[];
  controversialCommentInsights: string[];
  issues: string[];
  findings: string[];
  recommendations: string[];
  sentiment: string;
  proContra: {
    overview: string;
    proAnalysis: string;
    kontraAnalysis: string;
    neutralAnalysis: string;
    keyDifferences: string[];
    proCount: number;
    kontraCount: number;
    neutralCount: number;
  };
  sourceCount: number;
  failedJobs: number;
  executiveSummary: string;
  situationOverview: string;
  impactAssessment: string;
  outlook: string;
  keyJudgments: string[];
  threatAssessment: string;
  indicators: string[];
  intelligenceGaps: string[];
  priorityActions: string[];
  confidence: string;
  whatsappSummary: string;
  aiModel: string | null;
  aiDegraded: boolean;
  aiProviderWarning: string | null;
  processingMetrics: {
    queuedAt: string | null;
    reportStartedAt: string | null;
    reportFinishedAt: string | null;
    analysisDurationMs: number | null;
    totalDurationMs: number | null;
  };
  commentCorpus: {
    scope: "schedule";
    capturedCount: number;
    uniqueCount: number;
    displayedLimitPerPost: number;
    platformCounts: Record<string, number>;
  };
  sources: Array<{
    datasetPostId?: string;
    platform: string;
    query: string;
    matchedQueries?: string[];
    author: string;
    caption: string;
    title?: string;
    summary?: string;
    stance?: "PRO" | "KONTRA" | "NETRAL" | "BELUM DINILAI";
    stanceBasis?: "source_metadata" | "classified_comments" | "unavailable";
    normalizedCaption?: string;
    metadata?: Record<string, unknown>;
    url: string;
    imageUrl: string;
    postedAt: string;
    likesCount: number;
    viewsCount: number;
    commentsCount: number;
    sharesCount: number;
    topComments: Array<{ author: string; text: string; likes: number }>;
  }>;
}

export interface SchedulerExecutionDetail extends Omit<SchedulerExecution, "jobs"> {
  jobs: SchedulerExecutionResultJob[];
  dailyReport: SchedulerDailyReport | null;
  analysisHistory: SchedulerDailyReport[];
  selectionWindow?: {
    dateFrom: string;
    dateTo: string;
    lookbackDays: number;
    dateRangeMode: "rolling" | "custom";
  } | null;
  liveSources?: SchedulerDailyReport["sources"];
}

export interface SchedulerExecutionStatus {
  id: string;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  validationStatus: "PENDING" | "VALID" | "PARTIAL" | "INVALID";
  mission: Omit<SchedulerMission, "type" | "priority">;
  dataVersion: string;
}
