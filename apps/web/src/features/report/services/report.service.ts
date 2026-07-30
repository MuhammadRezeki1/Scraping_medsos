import { api } from "../../../services/api";
import {
  CreateReportInput,
  CommentEnrichmentResult,
  ReportDetail,
  ReportExport,
  ReportAiJob,
  ReportAiJobTicket,
  ReportOverview,
  ScrapingBatchResult,
  ScrapingJobReference,
  ScrapingPlatform,
  SearchTermRecommendation,
  StartScrapingInput,
  StartScrapingResult,
} from "../types/report.types";

export const reportService = {
  getOverview: (workspaceId: string): Promise<ReportOverview> =>
    api.get("/reports", { params: { workspaceId } }),
  create: (_workspaceId: string, input: CreateReportInput): Promise<ReportDetail> =>
    api.post("/reports", input),
  publish: (_workspaceId: string, id: string) =>
    api.post(`/reports/${encodeURIComponent(id)}/publish`),
  generate: (_workspaceId: string, id: string) =>
    api.post(`/reports/${encodeURIComponent(id)}/generate`),
  approve: (_workspaceId: string, id: string) =>
    api.post(`/reports/${encodeURIComponent(id)}/approve`),
  export: (workspaceId: string, id: string): Promise<ReportExport> =>
    api.get(`/reports/${encodeURIComponent(id)}/export/json`, {
      params: { workspaceId },
    }),
  detail: (workspaceId: string, id: string): Promise<ReportDetail> =>
    api.get(`/reports/${encodeURIComponent(id)}`, { params: { workspaceId } }),
  startScraping: (_workspaceId: string, input: StartScrapingInput): Promise<StartScrapingResult> =>
    api.post("/reports/scraping", input),
  recommendKeywords: (url: string): Promise<SearchTermRecommendation> =>
    api.post("/reports/scraping/recommend-keywords", { url }, { timeout: 120_000 }),
  scrapingResults: (jobs: ScrapingJobReference[]): Promise<ScrapingBatchResult> =>
    api.post("/reports/scraping/results", { jobs }),
  summarizeScraping: (input: {
    context: string;
    jobs: ScrapingJobReference[];
  }): Promise<ReportAiJobTicket> => {
    const jobs = input.jobs.map(({ platform, registryJobId, query, kind, parentPostUrl }) => ({
      platform,
      registryJobId,
      query,
      ...(kind ? { kind } : {}),
      ...(parentPostUrl ? { parentPostUrl } : {}),
    }));

    return api.post("/reports/scraping/ai-jobs", {
      context: input.context,
      jobs,
    });
  },
  aiJobStatus: (jobId: string): Promise<ReportAiJob> =>
    api.get(`/reports/scraping/ai-jobs/${encodeURIComponent(jobId)}`),
  enrichComments: (input: {
    investigationId: string;
    commentLimits: Partial<Record<ScrapingPlatform, number>>;
    jobs: ScrapingJobReference[];
  }): Promise<CommentEnrichmentResult> =>
    api.post("/reports/scraping/comments", input, { timeout: 120_000 }),
  generateIntelligence: (input: {
    context: string;
    jobs: ScrapingJobReference[];
  }): Promise<ReportAiJobTicket> => api.post("/reports/scraping/intelligence-jobs", input),
};
