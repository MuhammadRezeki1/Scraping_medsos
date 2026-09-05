import { api } from "../../../services/api";
import type {
  DatasetAnalysis,
  DatasetComment,
  DatasetKeywordPage,
  DatasetOverview,
  DatasetPost,
  DatasetPostAnalysis,
  MasterTopic,
} from "../types/dataset.types";

export interface DatasetPostFilters {
  keywordId?: string;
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

interface DatasetAsyncJob {
  id: string;
  status: "PROCESSING" | "COMPLETED" | "FAILED";
  startedAt: string;
  finishedAt: string | null;
  errorMessage: string | null;
  analysis?: DatasetAnalysis;
}

interface DatasetAnalysisStepJob extends DatasetAsyncJob {
  step: "summary" | "entity" | "sentiment" | "trend" | "network" | "final";
}

interface DatasetPage<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));
}

async function allPages<T>(
  load: (page: number) => Promise<DatasetPage<T>>,
  concurrency = 1,
): Promise<T[]> {
  const first = await load(1);
  const items = [...first.items];
  const pageCount = Math.ceil(first.total / Math.max(1, first.limit));
  const batchSize = Math.max(1, Math.trunc(concurrency));
  for (let page = 2; page <= pageCount; page += batchSize) {
    const pages = Array.from(
      { length: Math.min(batchSize, pageCount - page + 1) },
      (_, index) => page + index,
    );
    const responses = await Promise.all(pages.map((pageNumber) => load(pageNumber)));
    for (const response of responses) items.push(...response.items);
  }
  return items;
}

async function exportRead<T>(load: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await load();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await wait(attempt * 1_500);
    }
  }
  throw lastError;
}

export const datasetService = {
  overview: (): Promise<DatasetOverview> => api.get("/dataset/overview"),
  savedPostsOverview: (): Promise<{
    total: number;
    platforms: DatasetOverview["platforms"];
  }> => api.get("/dataset/saved-posts/overview"),
  topics: (): Promise<{ items: MasterTopic[] }> => api.get("/dataset/topics"),
  keywords: (
    params: {
      page: number;
      limit: number;
      scope?: "priority" | "all";
    },
    timeout?: number,
  ): Promise<DatasetKeywordPage> =>
    api.get("/dataset/keywords", { params, ...(timeout ? { timeout } : {}) }),
  posts: (
    params: DatasetPostFilters,
    timeout?: number,
  ): Promise<{ items: DatasetPost[]; total: number; page: number; limit: number }> =>
    api.get("/dataset/posts", { params, ...(timeout ? { timeout } : {}) }),
  comments: (
    params: DatasetPostFilters,
    timeout?: number,
  ): Promise<{ items: DatasetComment[]; total: number; page: number; limit: number }> =>
    api.get("/dataset/comments", { params, ...(timeout ? { timeout } : {}) }),
  exportFiltered: (params: DatasetPostFilters) =>
    api.get("/dataset/export", { params, timeout: 120_000 }),
  exportKeyword: (id: string) =>
    api.get(`/dataset/keywords/${encodeURIComponent(id)}/export`, { timeout: 120_000 }),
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
    masterTopicId?: string;
    queryMode: "single" | "all_terms" | "separate";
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
      queryMode?: "single" | "all_terms" | "separate";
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
  exportAll: async () => {
    // Full exports serialize heavy reads so a large corpus does not compete
    // with itself for database and proxy capacity.
    const overview: DatasetOverview = await exportRead(() =>
      api.get("/dataset/overview", { timeout: 120_000 }),
    );
    const topics: { items: MasterTopic[] } = await exportRead(() =>
      api.get("/dataset/topics", { timeout: 120_000 }),
    );
    const analyses: { items: DatasetAnalysis[] } = await exportRead(() =>
      api.get("/dataset/analyses", { timeout: 120_000 }),
    );
    const keywords = await allPages((page) =>
      exportRead(() => datasetService.keywords({ page, limit: 100, scope: "all" }, 120_000)),
    );
    const posts = await allPages((page) =>
      exportRead(() => datasetService.posts({ range: "all", page, limit: 100 }, 120_000)),
    );
    const comments = await allPages((page) =>
      exportRead(() => datasetService.comments({ range: "all", page, limit: 100 }, 120_000)),
    );
    return {
      schemaVersion: 1,
      source: "dataset_center",
      exportedAt: new Date().toISOString(),
      overview,
      topics: topics.items,
      keywords,
      posts,
      comments,
      analyses: analyses.items,
    };
  },
};
