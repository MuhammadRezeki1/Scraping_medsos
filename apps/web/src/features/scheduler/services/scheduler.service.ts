import { api } from "../../../services/api";
import type {
  CreateSchedulerInput,
  SchedulerExecution,
  SchedulerExecutionDetail,
  SchedulerDailyReport,
  SchedulerItem,
  UpdateSchedulerInput,
} from "../types/scheduler.types";

function normalizeDailyReport(report: SchedulerDailyReport): SchedulerDailyReport {
  return {
    ...report,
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

function normalizeMission<T extends Record<string, unknown> | null | undefined>(mission: T) {
  if (!mission) return null;
  return {
    ...mission,
    platforms: Array.isArray(mission.platforms) ? mission.platforms : [],
    timeline: Array.isArray(mission.timeline) ? mission.timeline : [],
    datasets: mission.datasets && typeof mission.datasets === "object" ? mission.datasets : {},
  };
}

function normalizeScheduler(value: SchedulerItem): SchedulerItem {
  const configuration = value.configuration;
  const datasetPreview = value.datasetPreview;
  return {
    ...value,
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
    jobs: Array.isArray(value.jobs) ? value.jobs : [],
    mission: normalizeMission(
      value.mission as unknown as Record<string, unknown>,
    ) as SchedulerExecution["mission"],
  };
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
    );
    return {
      ...response,
      jobs: Array.isArray(response.jobs) ? response.jobs : [],
      mission: normalizeMission(
        response.mission as unknown as Record<string, unknown>,
      ) as SchedulerExecutionDetail["mission"],
      dailyReport: response.dailyReport ? normalizeDailyReport(response.dailyReport) : null,
      analysisHistory: Array.isArray(response.analysisHistory)
        ? response.analysisHistory.map(normalizeDailyReport)
        : [],
    };
  },
  reanalyzeExecution: (
    schedulerId: string,
    executionId: string,
  ): Promise<SchedulerExecutionDetail> =>
    api.post(
      `/schedulers/${encodeURIComponent(schedulerId)}/executions/${encodeURIComponent(executionId)}/reanalyze`,
      undefined,
      { timeout: 180_000 },
    ),
};
