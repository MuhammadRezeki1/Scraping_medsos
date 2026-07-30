import type { EngineJobResult } from "@sios/engine-contracts";

export type ReportStatus = "draft" | "review" | "approved" | "published" | "archived";

export interface ReportItem {
  id: string;
  title: string;
  status: ReportStatus;
  author: string;
  updatedAt: string;
}

export interface ReportOverview {
  total: number;
  drafts: number;
  approved: number;
  reports: ReportItem[];
}

export interface CreateReportInput {
  investigationId: string;
  title: string;
  content: Record<string, unknown>;
}

export interface ReportExport {
  filename: string;
  format: string;
  generatedAt: string;
  report: Record<string, unknown>;
}

export interface ReportDetail {
  id: string;
  title: string;
  content: Record<string, unknown>;
  status: ReportStatus;
  updatedAt: string;
}

export type ScrapingPlatform = "instagram" | "tiktok" | "twitter" | "news";
export type ScrapingLookbackDays = 7 | 14 | 30;

export interface StartScrapingInput {
  investigationId: string;
  mode: "keyword" | "hashtag";
  relevanceMode: "strict" | "broad";
  queries: string[];
  context: string;
  lookbackDays: ScrapingLookbackDays;
  dateFrom: string;
  dateTo: string;
  requiredTermGroups?: string[][];
  excludedTerms?: string[];
  platformQueries?: Partial<Record<ScrapingPlatform, string[]>>;
  recommendationSourceUrl?: string;
  platforms: ScrapingPlatform[];
  limits: Record<ScrapingPlatform, number>;
  includeTopComments?: boolean;
  commentLimits?: Partial<Record<ScrapingPlatform, number>>;
}

export interface ScrapingJobReference {
  platform: ScrapingPlatform;
  registryJobId: string;
  query: string;
  kind?: "search" | "comments";
  parentPostUrl?: string;
}

export interface StartScrapingResult {
  investigationId: string;
  mode: StartScrapingInput["mode"];
  relevanceMode: StartScrapingInput["relevanceMode"];
  queries: string[];
  context: string;
  lookbackDays: ScrapingLookbackDays;
  dateFrom: string;
  dateTo: string;
  requiredTermGroups?: string[][];
  excludedTerms?: string[];
  recommendationSourceUrl?: string | null;
  includeTopComments: boolean;
  commentLimits: Partial<Record<ScrapingPlatform, number>>;
  requestedPlatforms: number;
  requestedJobs: number;
  queuedJobs: number;
  jobs: Array<{
    platform: ScrapingPlatform;
    query: string;
    registryJobId: string;
    jobId: string;
    status: string;
  }>;
  errors: Array<{
    platform: ScrapingPlatform;
    query: string;
    message: string;
  }>;
  createdAt: string;
}

export interface SearchTermRecommendation {
  sourceUrl: string;
  sourceTitle: string;
  sourceDescription: string;
  title: string;
  summary: string;
  queries: string[];
  hashtags: string[];
  requiredTermGroups: string[][];
  excludedTerms: string[];
  platformQueries: Record<ScrapingPlatform, string[]>;
  model: string;
  generatedAt: string;
  degraded: boolean;
  providerWarning: string | null;
}

export interface CommentEnrichmentResult {
  requestedPosts: number;
  queuedJobs: number;
  jobs: Array<{
    platform: ScrapingPlatform;
    query: string;
    registryJobId: string;
    jobId: string;
    status: string;
    kind: "comments";
    parentPostUrl: string;
  }>;
  errors: Array<{
    platform: ScrapingPlatform;
    query: string;
    parentPostUrl: string;
    message: string;
  }>;
  createdAt: string;
}

export interface ScrapingBatchItem extends ScrapingJobReference {
  jobId: string;
  actor?: string;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  records: number;
  errorMessage: string | null;
  failureCode:
    "session_required" | "rate_limited" | "capacity_limited" | "timeout" | "engine_error" | null;
  requiresSessionUpdate: boolean;
  result: EngineJobResult | null;
}

export interface ScrapingBatchResult {
  total: number;
  completed: number;
  failed: number;
  pending: number;
  items: ScrapingBatchItem[];
}

export interface ReportAiAnalysis {
  summary: string;
  sourceOverview: string[];
  controversialCommentInsights: string[];
  issues: string[];
  findings: string[];
  sentiment: string;
  recommendations: string[];
  model: string;
  generatedAt: string;
  sourceCount: number;
  completedJobs: number;
  failedJobs: number;
  pendingJobs: number;
  partial: boolean;
  warnings: string[];
  degraded: boolean;
  providerWarning: string | null;
}

export interface ReportIntelligenceAnalysis {
  executiveSummary: string;
  situationOverview: string;
  impactAssessment: string;
  outlook: string;
  keyJudgments: string[];
  threatAssessment: string;
  actorsAndNarratives: string[];
  indicators: string[];
  intelligenceGaps: string[];
  recommendations: string[];
  priorityActions: string[];
  confidence: string;
  model: string;
  generatedAt: string;
  degraded: boolean;
  providerWarning: string | null;
  sourceCount: number;
  completedJobs: number;
  failedJobs: number;
  pendingJobs: number;
  partial: boolean;
}

export type ReportAiJobType = "ANALYSIS" | "INTELLIGENCE";
export type ReportAiJobStatus = "PROCESSING" | "COMPLETED" | "FAILED";

export interface ReportAiJobTicket {
  id: string;
  type: ReportAiJobType;
  status: ReportAiJobStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ReportAiJob extends ReportAiJobTicket {
  result: ReportAiAnalysis | ReportIntelligenceAnalysis | null;
  errorMessage: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}
