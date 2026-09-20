import { api } from "../../../services/api";
import type {
  CreateSchedulerInput,
  SchedulerExecution,
  SchedulerExecutionDetail,
  SchedulerExecutionStatus,
  SchedulerDailyReport,
  SchedulerItem,
  UpdateSchedulerInput,
} from "../types/scheduler.types";

function readableText(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map(readableText).filter(Boolean).join("\n\n");
  }
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) return parsed.map(readableText).filter(Boolean).join("\n\n");
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function completedFrontendStatus(status: string): string {
  return status.toUpperCase().includes("PARTIAL") ? "COMPLETED" : status;
}

function normalizeDailyReport(report: SchedulerDailyReport): SchedulerDailyReport {
  return {
    ...report,
    summary: readableText(report.summary),
    executiveSummary: readableText(report.executiveSummary),
    situationOverview: readableText(report.situationOverview),
    impactAssessment: readableText(report.impactAssessment),
    outlook: readableText(report.outlook),
    threatAssessment: readableText(report.threatAssessment),
    queries: Array.isArray(report.queries) ? report.queries : [],
    sourceOverview: Array.isArray(report.sourceOverview) ? report.sourceOverview : [],
    controversialCommentInsights: Array.isArray(report.controversialCommentInsights)
      ? report.controversialCommentInsights
      : [],
    issues: Array.isArray(report.issues) ? report.issues : [],
    findings: Array.isArray(report.findings) ? report.findings : [],
    recommendations: Array.isArray(report.recommendations) ? report.recommendations : [],
    keyJudgments: Array.isArray(report.keyJudgments) ? report.keyJudgments : [],
    indicators: Array.isArray(report.indicators) ? report.indicators : [],
    intelligenceGaps: Array.isArray(report.intelligenceGaps) ? report.intelligenceGaps : [],
    priorityActions: Array.isArray(report.priorityActions) ? report.priorityActions : [],
    sources: Array.isArray(report.sources) ? report.sources : [],
  };
}

function scheduleExportSummary(executions: SchedulerExecutionDetail[]) {
  const platformCounts: Record<string, number> = {};
  const executionCounts = executions.map((execution) => {
    const sources = execution.dailyReport?.sources ?? [];
    const counts: Record<string, number> = {};

    for (const source of sources) {
      const platform = source.platform.trim().toUpperCase() || "UNKNOWN";
      counts[platform] = (counts[platform] ?? 0) + 1;
      platformCounts[platform] = (platformCounts[platform] ?? 0) + 1;
    }

    return {
      executionId: execution.id,
      reportId: execution.dailyReport?.id ?? null,
      postCount: sources.length,
      platformCounts: counts,
    };
  });

  return {
    executionCount: executions.length,
    postCount: executionCounts.reduce((total, execution) => total + execution.postCount, 0),
    platformCounts,
    executions: executionCounts,
  };
}

function schedulerMetadataForExport(scheduler: SchedulerItem) {
  const metadata: Partial<SchedulerItem> = { ...scheduler };
  delete metadata.datasetPreview;
  return metadata;
}

function executionsForExport(executions: SchedulerExecutionDetail[]) {
  return executions.map((execution) => ({
    ...execution,
    analysisHistory: execution.analysisHistory
      .filter((report) => report.id !== execution.dailyReport?.id)
      .map((report) => {
        const historicalReport: Partial<SchedulerDailyReport> = { ...report };
        delete historicalReport.sources;
        return historicalReport;
      }),
  }));
}

function normalizeMission<T extends Record<string, unknown> | null | undefined>(mission: T) {
  if (!mission) return null;
  const platforms = Array.isArray(mission.platforms)
    ? mission.platforms.map((value) => {
        const platform =
          value && typeof value === "object" && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : {};
        const records = Number.isFinite(Number(platform.records))
          ? Math.max(0, Math.trunc(Number(platform.records)))
          : 0;
        const target =
          Number.isFinite(Number(platform.target)) && Number(platform.target) > 0
            ? Math.max(1, Math.trunc(Number(platform.target)))
            : Math.max(1, records);
        const comments =
          platform.comments &&
          typeof platform.comments === "object" &&
          !Array.isArray(platform.comments)
            ? (platform.comments as Record<string, unknown>)
            : {};
        const commentTotal = Number.isFinite(Number(comments.total))
          ? Math.max(0, Math.trunc(Number(comments.total)))
          : 0;
        const commentCompleted = Number.isFinite(Number(comments.completed))
          ? Math.min(commentTotal, Math.max(0, Math.trunc(Number(comments.completed))))
          : 0;
        const status = completedFrontendStatus(
          typeof platform.status === "string" ? platform.status : "queued",
        ).toLowerCase();
        const stage =
          platform.stage === "collection" ||
          platform.stage === "comments" ||
          platform.stage === "completed"
            ? platform.stage
            : status === "completed"
              ? "completed"
              : "collection";
        return {
          ...platform,
          status,
          searchStatus: typeof platform.searchStatus === "string" ? platform.searchStatus : status,
          stage,
          records,
          target,
          remaining: Number.isFinite(Number(platform.remaining))
            ? Math.max(0, Math.trunc(Number(platform.remaining)))
            : Math.max(0, target - records),
          etaSeconds: Number.isFinite(Number(platform.etaSeconds))
            ? Math.max(0, Math.trunc(Number(platform.etaSeconds)))
            : 0,
          estimatedCompletionAt:
            typeof platform.estimatedCompletionAt === "string"
              ? platform.estimatedCompletionAt
              : null,
          postThroughputPerMinute: Number.isFinite(Number(platform.postThroughputPerMinute))
            ? Math.max(0, Number(platform.postThroughputPerMinute))
            : null,
          comments: {
            completed: commentCompleted,
            total: commentTotal,
            limitPerPost: Number.isFinite(Number(comments.limitPerPost))
              ? Math.max(0, Math.trunc(Number(comments.limitPerPost)))
              : 0,
          },
        };
      })
    : [];
  const status = completedFrontendStatus(String(mission.status ?? "")).toLowerCase();
  const active = ["created", "queued", "running", "retry", "retrying"].includes(status);
  const progress = Number.isFinite(Number(mission.progress))
    ? Math.max(0, Math.min(100, Math.round(Number(mission.progress))))
    : 0;
  const currentTask = typeof mission.currentTask === "string" ? mission.currentTask.trim() : "";
  const terminalTask = /\b(?:misi|mission)\s+(?:selesai|completed)\b/i.test(currentTask);
  const currentPlatform =
    typeof mission.currentPlatform === "string" ? mission.currentPlatform : null;
  const worker = typeof mission.worker === "string" ? mission.worker : null;
  return {
    ...mission,
    status,
    progress,
    currentTask:
      active && terminalTask
        ? progress >= 100
          ? "Finalisasi mission"
          : "Menyiapkan mission"
        : currentTask,
    currentPlatform:
      active && /^(?:completed|selesai)$/i.test(currentPlatform ?? "") ? null : currentPlatform,
    worker: active && /^(?:completed|selesai)$/i.test(worker ?? "") ? null : worker,
    platforms,
    timeline: Array.isArray(mission.timeline) ? mission.timeline : [],
    datasets: mission.datasets && typeof mission.datasets === "object" ? mission.datasets : {},
  };
}

function normalizeScheduler(value: SchedulerItem): SchedulerItem {
  const configuration = value.configuration;
  const datasetPreview = value.datasetPreview;
  const counts = value._count as Partial<SchedulerItem["_count"]> | null | undefined;
  const executionCount = Number(counts?.executions);
  const queueItemCount = Number(counts?.queueItems);
  return {
    ...value,
    status: completedFrontendStatus(value.status),
    _count: {
      executions: Number.isFinite(executionCount) ? Math.max(0, Math.trunc(executionCount)) : 0,
      queueItems: Number.isFinite(queueItemCount) ? Math.max(0, Math.trunc(queueItemCount)) : 0,
    },
    configuration:
      configuration?.type === "engine_actor_group"
        ? {
            ...configuration,
            tasks: Array.isArray(configuration.tasks) ? configuration.tasks : [],
            queries: Array.isArray(configuration.queries) ? configuration.queries : [],
            scheduleTimes: Array.isArray(configuration.scheduleTimes)
              ? configuration.scheduleTimes
              : [],
          }
        : configuration,
    activeMission: normalizeMission(
      value.activeMission as unknown as Record<string, unknown> | null,
    ) as SchedulerItem["activeMission"],
    coverSources: Array.isArray(value.coverSources)
      ? value.coverSources.filter(
          (source) =>
            source &&
            ["instagram", "tiktok", "twitter"].includes(source.platform) &&
            typeof source.imageUrl === "string",
        )
      : [],
    datasetPreview: datasetPreview
      ? {
          ...datasetPreview,
          queries: Array.isArray(datasetPreview.queries) ? datasetPreview.queries : [],
          counts:
            datasetPreview.counts && typeof datasetPreview.counts === "object"
              ? datasetPreview.counts
              : {},
          queryCounts:
            datasetPreview.queryCounts && typeof datasetPreview.queryCounts === "object"
              ? datasetPreview.queryCounts
              : {},
          items: Array.isArray(datasetPreview.items)
            ? datasetPreview.items.map((item) => ({
                ...item,
                matchedQueries: Array.isArray(item.matchedQueries) ? item.matchedQueries : [],
                topComments: Array.isArray(item.topComments) ? item.topComments : [],
              }))
            : [],
        }
      : null,
  };
}

function normalizeExecution(value: SchedulerExecution): SchedulerExecution {
  return {
    ...value,
    status: completedFrontendStatus(value.status),
    jobs: Array.isArray(value.jobs)
      ? value.jobs.map((job) => ({ ...job, status: completedFrontendStatus(job.status) }))
      : [],
    mission: normalizeMission(
      value.mission as unknown as Record<string, unknown>,
    ) as SchedulerExecution["mission"],
  };
}

function normalizeExecutionDetail(response: SchedulerExecutionDetail): SchedulerExecutionDetail {
  return {
    ...response,
    status: completedFrontendStatus(response.status),
    jobs: Array.isArray(response.jobs) ? response.jobs : [],
    mission: normalizeMission(
      response.mission as unknown as Record<string, unknown>,
    ) as SchedulerExecutionDetail["mission"],
    dailyReport: response.dailyReport ? normalizeDailyReport(response.dailyReport) : null,
    analysisHistory: Array.isArray(response.analysisHistory)
      ? response.analysisHistory.map(normalizeDailyReport)
      : [],
    liveSources: Array.isArray(response.liveSources) ? response.liveSources : [],
  };
}

function normalizeExecutionStatus(response: SchedulerExecutionStatus): SchedulerExecutionStatus {
  return {
    ...response,
    status: completedFrontendStatus(response.status),
    mission: normalizeMission(
      response.mission as unknown as Record<string, unknown>,
    ) as SchedulerExecutionStatus["mission"],
  };
}

interface SchedulerReanalysisJob {
  id: string;
  status: "PROCESSING" | "COMPLETED" | "FAILED";
  startedAt: string;
  finishedAt: string | null;
  reportId: string | null;
  errorMessage: string | null;
  detail?: SchedulerExecutionDetail;
}

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));
}

function reanalysisStorageKey(schedulerId: string, executionId: string) {
  return `sios:scheduler-reanalysis:${schedulerId}:${executionId}`;
}

function storeReanalysisJob(schedulerId: string, executionId: string, jobId: string) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(reanalysisStorageKey(schedulerId, executionId), jobId);
}

function clearReanalysisJob(schedulerId: string, executionId: string, jobId?: string) {
  if (typeof window === "undefined") return;
  const key = reanalysisStorageKey(schedulerId, executionId);
  if (jobId && window.localStorage.getItem(key) !== jobId) return;
  window.localStorage.removeItem(key);
}

async function waitForReanalysisJob(
  schedulerId: string,
  executionId: string,
  jobId: string,
): Promise<SchedulerExecutionDetail> {
  const deadline = Date.now() + 24 * 60_000;
  try {
    while (Date.now() < deadline) {
      const status = await api.get<SchedulerReanalysisJob, SchedulerReanalysisJob>(
        `/schedulers/${encodeURIComponent(schedulerId)}/executions/${encodeURIComponent(executionId)}/reanalysis-jobs/${encodeURIComponent(jobId)}`,
        { timeout: 30_000 },
      );
      if (status.status === "FAILED") {
        throw new Error(
          status.errorMessage ||
            "Analisis ulang AI gagal. Laporan sebelumnya tetap ditampilkan; periksa AI Routing.",
        );
      }
      if (status.status === "COMPLETED") {
        clearReanalysisJob(schedulerId, executionId, jobId);
        if (status.detail) return normalizeExecutionDetail(status.detail);
        return schedulerService.executionDetail(schedulerId, executionId);
      }
      await wait(2_000);
    }
    throw new Error(
      "Analisis ulang AI belum selesai setelah 24 menit. Tiket lama sudah dilepas; klik Analisis Ulang untuk memeriksa atau memulai kembali proses.",
    );
  } catch (error) {
    // The backend ticket is intentionally process-local. A deploy/restart can
    // invalidate it while localStorage survives, so every terminal polling
    // error must release the UI instead of leaving the button disabled.
    clearReanalysisJob(schedulerId, executionId, jobId);
    throw error;
  }
}

export const schedulerService = {
  list: async (): Promise<SchedulerItem[]> => {
    const response = await api.get<unknown, unknown>("/schedulers");
    return (Array.isArray(response) ? response : []).map((item) =>
      normalizeScheduler(item as SchedulerItem),
    );
  },
  detail: async (id: string): Promise<SchedulerItem> =>
    normalizeScheduler(await api.get(`/schedulers/${encodeURIComponent(id)}`)),
  create: (_workspaceId: string, input: CreateSchedulerInput): Promise<SchedulerItem> =>
    api.post("/schedulers", input),
  update: (_workspaceId: string, id: string, input: UpdateSchedulerInput): Promise<SchedulerItem> =>
    api.put(`/schedulers/${encodeURIComponent(id)}`, input),
  remove: (_workspaceId: string, id: string) => api.delete(`/schedulers/${encodeURIComponent(id)}`),
  run: (_workspaceId: string, id: string) => api.post(`/schedulers/${encodeURIComponent(id)}/run`),
  refresh: (_workspaceId: string, id: string) =>
    api.post(`/schedulers/${encodeURIComponent(id)}/refresh`),
  stop: (_workspaceId: string, id: string) =>
    api.post(`/schedulers/${encodeURIComponent(id)}/stop`),
  pause: (_workspaceId: string, id: string) =>
    api.post(`/schedulers/${encodeURIComponent(id)}/pause`),
  resume: (_workspaceId: string, id: string) =>
    api.post(`/schedulers/${encodeURIComponent(id)}/resume`),
  executions: async (id: string): Promise<SchedulerExecution[]> => {
    const response = await api.get<unknown, unknown>(
      `/schedulers/${encodeURIComponent(id)}/executions`,
    );
    return (Array.isArray(response) ? response : []).map((item) =>
      normalizeExecution(item as SchedulerExecution),
    );
  },
  executionDetail: async (
    schedulerId: string,
    executionId: string,
  ): Promise<SchedulerExecutionDetail> => {
    const response = await api.get<SchedulerExecutionDetail, SchedulerExecutionDetail>(
      `/schedulers/${encodeURIComponent(schedulerId)}/executions/${encodeURIComponent(executionId)}`,
      { timeout: 240_000 },
    );
    return normalizeExecutionDetail(response);
  },
  executionStatus: async (
    schedulerId: string,
    executionId: string,
  ): Promise<SchedulerExecutionStatus> =>
    normalizeExecutionStatus(
      await api.get(
        `/schedulers/${encodeURIComponent(schedulerId)}/executions/${encodeURIComponent(executionId)}/status`,
      ),
    ),
  exportAll: async (schedulerId: string) => {
    const [scheduler, executions] = await Promise.all([
      schedulerService.detail(schedulerId),
      schedulerService.executions(schedulerId),
    ]);
    const executionDetails: SchedulerExecutionDetail[] = [];
    for (const execution of executions) {
      executionDetails.push(await schedulerService.executionDetail(schedulerId, execution.id));
    }
    return {
      schemaVersion: 1,
      source: "schedule",
      exportedAt: new Date().toISOString(),
      scheduler: schedulerMetadataForExport(scheduler),
      summary: scheduleExportSummary(executionDetails),
      executions: executionsForExport(executionDetails),
    };
  },
  removeExecution: (schedulerId: string, executionId: string) =>
    api.delete(
      `/schedulers/${encodeURIComponent(schedulerId)}/executions/${encodeURIComponent(executionId)}`,
    ),
  reanalyzeExecution: async (
    schedulerId: string,
    executionId: string,
  ): Promise<SchedulerExecutionDetail> => {
    const ticket = await api.post<SchedulerReanalysisJob, SchedulerReanalysisJob>(
      `/schedulers/${encodeURIComponent(schedulerId)}/executions/${encodeURIComponent(executionId)}/reanalysis-jobs`,
      undefined,
      { timeout: 30_000 },
    );
    storeReanalysisJob(schedulerId, executionId, ticket.id);
    return waitForReanalysisJob(schedulerId, executionId, ticket.id);
  },
  storedReanalysisJob: (schedulerId: string, executionId: string): string | null => {
    if (typeof window === "undefined") return null;
    return window.localStorage.getItem(reanalysisStorageKey(schedulerId, executionId));
  },
  resumeReanalysis: (
    schedulerId: string,
    executionId: string,
    jobId: string,
  ): Promise<SchedulerExecutionDetail> => waitForReanalysisJob(schedulerId, executionId, jobId),
  clearReanalysis: clearReanalysisJob,
};
