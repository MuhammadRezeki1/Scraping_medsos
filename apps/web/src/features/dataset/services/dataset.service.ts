import { api } from "../../../services/api";
import type {
  DatasetAnalysis,
  DatasetComment,
  DatasetKeywordPage,
  DatasetIssue,
  DatasetOverview,
  DatasetPost,
  DatasetPostAnalysis,
  MasterTopic,
} from "../types/dataset.types";

export interface DatasetPostFilters {
  topicId?: string;
  category?: string;
  platform?: string;
  permanent?: boolean;
  search?: string;
  sortBy?: string;
  from?: string;
  to?: string;
  range?: "all" | "7d" | "14d" | "30d";
  page?: number;
  limit?: number;
}

interface DatasetReanalysisJob {
  id: string;
  status: "PROCESSING" | "COMPLETED" | "FAILED";
  startedAt: string;
  finishedAt: string | null;
  errorMessage: string | null;
  analysis?: DatasetAnalysis;
}

interface DatasetAnalysisStepJob extends DatasetReanalysisJob {
  step: "summary" | "entity" | "sentiment" | "trend" | "network" | "final";
}

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));
}

export const datasetService = {
  overview: (): Promise<DatasetOverview> => api.get("/dataset/overview"),
  savedPostsOverview: (): Promise<{
    total: number;
    platforms: DatasetOverview["platforms"];
  }> => api.get("/dataset/saved-posts/overview"),
  topics: (): Promise<{ items: MasterTopic[] }> => api.get("/dataset/topics"),
  keywords: (params: {
    page: number;
    limit: number;
    scope?: "priority" | "all";
  }): Promise<DatasetKeywordPage> => api.get("/dataset/keywords", { params }),
  posts: (
    params: DatasetPostFilters,
  ): Promise<{ items: DatasetPost[]; total: number; page: number; limit: number }> =>
    api.get("/dataset/posts", { params }),
  comments: (
    params: DatasetPostFilters,
  ): Promise<{ items: DatasetComment[]; total: number; page: number; limit: number }> =>
    api.get("/dataset/comments", { params }),
  post: (id: string): Promise<DatasetPost> => api.get(`/dataset/posts/${encodeURIComponent(id)}`),
  postAnalysis: (id: string): Promise<DatasetPostAnalysis | null> =>
    api.get(`/dataset/posts/${encodeURIComponent(id)}/analysis`),
  createPostAnalysis: (id: string, restart = false): Promise<DatasetPostAnalysis> =>
    api.post(`/dataset/posts/${encodeURIComponent(id)}/analysis`, { restart }),
  setPermanent: (id: string, permanent: boolean): Promise<{ id: string; permanent: boolean }> =>
    api.post(`/dataset/posts/${encodeURIComponent(id)}/permanent`, { permanent }),
  removePost: (id: string): Promise<{ id: string; archived: boolean }> =>
    api.delete(`/dataset/posts/${encodeURIComponent(id)}`),
  runKeyword: (id: string) => api.post(`/dataset/keywords/${encodeURIComponent(id)}/run`),
  pauseKeyword: (
    id: string,
  ): Promise<{ id: string; status: string; active: boolean; cancelledJobs: number }> =>
    api.post(`/dataset/keywords/${encodeURIComponent(id)}/pause`),
  resumeKeyword: (id: string): Promise<{ id: string; status: string; active: boolean }> =>
    api.post(`/dataset/keywords/${encodeURIComponent(id)}/resume`),
  createKeyword: (data: {
    keyword: string;
    masterTopicId: string;
    relevanceMode: "strict" | "broad";
    priority?: number;
  }) => api.post("/dataset/keywords", data),
  runAllKeywords: (): Promise<{
    queued: number;
    completed: number;
    targetPerPlatform: number;
    totalTarget: number;
  }> => api.post("/dataset/keywords/run-all"),
  runPriorityKeywords: (): Promise<{
    priorityKeywords: string[];
    queued: number;
    completed: number;
    targetPerPlatform: number;
    fetchLimit: number;
    totalTarget: number;
  }> => api.post("/dataset/keywords/run-priority"),
  stopKeywords: (): Promise<{
    paused: boolean;
    draining: boolean;
    activeJobs: Array<{ id: string; target: string; status: string }>;
    message: string;
  }> => api.post("/dataset/keywords/stop"),
  updateKeyword: (
    id: string,
    data: {
      keyword?: string;
      masterTopicId?: string;
      relevanceMode?: "strict" | "broad";
      active?: boolean;
      priority?: number;
    },
  ) => api.patch(`/dataset/keywords/${encodeURIComponent(id)}`, data),
  deleteKeyword: (id: string): Promise<{ id: string; deleted: boolean; cancelledJobs: number }> =>
    api.delete(`/dataset/keywords/${encodeURIComponent(id)}`),
  expandTopic: (id: string) => api.post(`/dataset/topics/${encodeURIComponent(id)}/expand`),
  analyses: (): Promise<{ items: DatasetAnalysis[] }> => api.get("/dataset/analyses"),
  analysis: (id: string): Promise<DatasetAnalysis> =>
    api.get(`/dataset/analyses/${encodeURIComponent(id)}`),
  createAnalysis: (data: {
    title: string;
    masterTopicId?: string;
    filter: Record<string, unknown>;
  }): Promise<DatasetAnalysis> => api.post("/dataset/analyses", data),
  runStep: (
    id: string,
    step: "summary" | "entity" | "sentiment" | "trend" | "network" | "final",
    context?: string,
  ): Promise<DatasetAnalysis> => datasetService.runStepJob(id, step, context),
  runStepJob: async (
    id: string,
    step: "summary" | "entity" | "sentiment" | "trend" | "network" | "final",
    context?: string,
  ): Promise<DatasetAnalysis> => {
    const ticket = await api.post<DatasetAnalysisStepJob, DatasetAnalysisStepJob>(
      `/dataset/analyses/${encodeURIComponent(id)}/step-jobs`,
      { step, context },
      { timeout: 30_000 },
    );
    const deadline = Date.now() + 12 * 60_000;
    while (Date.now() < deadline) {
      const status = await api.get<DatasetAnalysisStepJob, DatasetAnalysisStepJob>(
        `/dataset/analyses/${encodeURIComponent(id)}/step-jobs/${encodeURIComponent(ticket.id)}`,
        { timeout: 30_000 },
      );
      if (status.status === "FAILED") {
        throw new Error(status.errorMessage || "Analisis AI gagal.");
      }
      if (status.status === "COMPLETED") {
        return status.analysis ?? datasetService.analysis(id);
      }
      await wait(2_000);
    }
    throw new Error(
      "Analisis belum selesai setelah 12 menit. Proses mungkin masih berjalan; muat ulang halaman untuk memeriksa versi terbaru.",
    );
  },
  reanalyzeIntelligence: async (id: string): Promise<DatasetAnalysis> => {
    const ticket = await api.post<DatasetReanalysisJob, DatasetReanalysisJob>(
      `/dataset/analyses/${encodeURIComponent(id)}/reanalysis-jobs`,
      undefined,
      { timeout: 30_000 },
    );
    const deadline = Date.now() + 12 * 60_000;
    while (Date.now() < deadline) {
      const status = await api.get<DatasetReanalysisJob, DatasetReanalysisJob>(
        `/dataset/analyses/${encodeURIComponent(id)}/reanalysis-jobs/${encodeURIComponent(ticket.id)}`,
        { timeout: 30_000 },
      );
      if (status.status === "FAILED") {
        throw new Error(
          status.errorMessage ||
            "Analisis ulang AI gagal. Versi Search Issue sebelumnya tetap dipertahankan.",
        );
      }
      if (status.status === "COMPLETED") {
        return status.analysis ?? datasetService.analysis(id);
      }
      await wait(2_000);
    }
    throw new Error(
      "Analisis ulang Search Issue belum selesai setelah 12 menit. Proses mungkin masih berjalan; muat ulang halaman untuk memeriksa versi terbaru.",
    );
  },
  scrapeComments: (id: string, postIds?: string[]): Promise<{ queued: number }> =>
    api.post(
      `/dataset/analyses/${encodeURIComponent(id)}/comments`,
      postIds?.length ? { postIds } : undefined,
      {
        timeout: 120_000,
      },
    ),
  whatsapp: (id: string): Promise<{ text: string }> =>
    api.post(`/dataset/analyses/${encodeURIComponent(id)}/whatsapp`, undefined, {
      timeout: 120_000,
    }),
  issues: (
    params: { page?: number; limit?: number } = {},
  ): Promise<{
    items: DatasetAnalysis[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> => api.get("/dataset/issues", { params }),
  createIssue: (
    keyword: string,
    filters: Pick<DatasetPostFilters, "platform" | "from" | "to" | "range" | "sortBy"> & {
      targetPosts?: number;
      relevanceMode?: "strict" | "broad";
      officialSources?: string[];
    } = {},
  ): Promise<DatasetIssue> =>
    api.post("/dataset/issues", { keyword, ...filters }, { timeout: 120_000 }),
  issue: (id: string): Promise<DatasetIssue> =>
    api.get(`/dataset/issues/${encodeURIComponent(id)}`),
  refreshIssue: (id: string): Promise<DatasetIssue> =>
    api.post(`/dataset/issues/${encodeURIComponent(id)}/refresh`),
  removeIssue: (id: string): Promise<{ id: string; deleted: boolean; cancelledJobs: number }> =>
    api.delete(`/dataset/issues/${encodeURIComponent(id)}`),
};
