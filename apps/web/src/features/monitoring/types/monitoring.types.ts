export interface ServiceHealth {
  id: string;
  service: string;
  status: "HEALTHY" | "DEGRADED" | "UNHEALTHY" | "OFFLINE" | "UNKNOWN";
  lastHeartbeat: string | null;
  metadata: { latencyMs?: number; message?: string } | null;
}

export interface MonitoringIncident {
  id: string;
  source: string;
  title: string;
  description: string | null;
  severity: "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  status: string;
  detectedAt: string;
}

export interface MonitoringDashboard {
  systemHealth: ServiceHealth["status"];
  services: ServiceHealth[];
  incidents: MonitoringIncident[];
  counts: {
    runtimes: number;
    browsers: number;
    engines: number;
    schedulers: number;
    investigations: number;
    alerts: number;
  };
}

export type MonitoringScrapingPlatform = "instagram" | "tiktok" | "twitter" | "news";

export type MonitoringScrapingStatus =
  "created" | "queued" | "running" | "retrying" | "completed" | "failed" | "cancelled";

export interface ScrapingRunItem {
  id: string;
  jobId: string;
  platform: MonitoringScrapingPlatform;
  engineName: string;
  actor: string;
  mode: "keyword" | "hashtag";
  query: string;
  requestedPosts: number | null;
  records: number;
  status: MonitoringScrapingStatus;
  errorMessage: string | null;
  investigation: { id: string; title: string };
  resultAvailable: boolean;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ScrapingRunsPage {
  date: string;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  counts: { completed: number; running: number; failed: number };
  items: ScrapingRunItem[];
}

export interface ScrapingRunFilters {
  date: string;
  page: number;
  pageSize: number;
  platform?: MonitoringScrapingPlatform;
  status?: MonitoringScrapingStatus;
}

export interface ScrapingAnalysisFilters {
  mode: "keyword" | "hashtag";
  source?: "report" | "scheduler";
  date: string;
  page: number;
  pageSize: number;
  hour?: number;
}

export interface ScrapingAnalysisItem {
  id: string;
  title: string;
  mode: ScrapingAnalysisFilters["mode"];
  source: "report" | "scheduler";
  context: string;
  queries: string[];
  platforms: string[];
  summary: string;
  sourceOverview: string[];
  controversialCommentInsights: string[];
  issues: string[];
  findings: string[];
  sentiment: string;
  recommendations: string[];
  model: string;
  sourceCount: number;
  completedJobs: number;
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
  topCommentsByPlatform: Array<{
    platform: string;
    posts?: Array<{
      postUrl: string;
      postAuthor: string;
      postCaption: string;
      postImageUrl?: string;
      likesCount?: number;
      viewsCount?: number;
      commentsCount?: number;
      sharesCount?: number;
      comments: Array<{
        author: string;
        text: string;
        likes: number;
      }>;
    }>;
    comments?: Array<{
      author: string;
      text: string;
      likes: number;
      postUrl: string;
      postAuthor: string;
    }>;
  }>;
  generatedAt: string;
  createdAt: string;
  investigation: { id: string; title: string } | null;
}

export interface ScrapingAnalysisPage {
  mode: ScrapingAnalysisFilters["mode"];
  date: string;
  hour: number | null;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  items: ScrapingAnalysisItem[];
}
