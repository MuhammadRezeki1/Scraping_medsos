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

export interface EngineActorGroupSchedulerConfiguration {
  type: "engine_actor_group";
  searchType: "keyword" | "hashtag";
  relevanceMode?: "strict" | "broad";
  query: string;
  queries: string[];
  lookbackDays: 7 | 14 | 30;
  dateFrom: string;
  dateTo: string;
  context?: string;
  requiredTermGroups?: string[][];
  excludedTerms?: string[];
  platformQueries?: Partial<Record<SourcePlatform, string[]>>;
  recommendationSourceUrl?: string;
  includeTopComments?: boolean;
  commentLimits?: Partial<Record<"instagram" | "tiktok" | "twitter", number>>;
  scheduleTimes?: DailyScheduleSlot[] | undefined;
  tasks: EngineActorTask[];
  timezone: string;
}

export type SchedulerConfiguration =
  EngineActorSchedulerConfiguration | EngineActorGroupSchedulerConfiguration;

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
  investigation: { id: string; title: string };
  _count: { executions: number; queueItems: number };
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateSchedulerInput {
  investigationId: string;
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
  createdAt: string;
  jobs: SchedulerExecutionJob[];
}

export interface SchedulerExecutionResultJob extends EngineJobResult {
  id: string;
  engineName: string;
  target: string;
  errorMessage: string | null;
}

export interface SchedulerExecutionDetail extends Omit<SchedulerExecution, "jobs"> {
  jobs: SchedulerExecutionResultJob[];
  dailyReport: {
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
    sources: Array<{
      platform: string;
      query: string;
      author: string;
      caption: string;
      url: string;
      imageUrl: string;
      topComments: Array<{ author: string; text: string; likes: number }>;
    }>;
  } | null;
}
