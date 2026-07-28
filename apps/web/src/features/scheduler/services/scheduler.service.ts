import { api } from "../../../services/api";
import type {
  CreateSchedulerInput,
  SchedulerExecution,
  SchedulerExecutionDetail,
  SchedulerItem,
} from "../types/scheduler.types";

export const schedulerService = {
  list: (): Promise<SchedulerItem[]> => api.get("/schedulers"),
  create: (_workspaceId: string, input: CreateSchedulerInput) => api.post("/schedulers", input),
  run: (_workspaceId: string, id: string) => api.post(`/schedulers/${encodeURIComponent(id)}/run`),
  stop: (_workspaceId: string, id: string) =>
    api.post(`/schedulers/${encodeURIComponent(id)}/stop`),
  pause: (_workspaceId: string, id: string) =>
    api.post(`/schedulers/${encodeURIComponent(id)}/pause`),
  resume: (_workspaceId: string, id: string) =>
    api.post(`/schedulers/${encodeURIComponent(id)}/resume`),
  executions: (id: string): Promise<SchedulerExecution[]> =>
    api.get(`/schedulers/${encodeURIComponent(id)}/executions`),
  executionDetail: (schedulerId: string, executionId: string): Promise<SchedulerExecutionDetail> =>
    api.get(
      `/schedulers/${encodeURIComponent(schedulerId)}/executions/${encodeURIComponent(executionId)}`,
    ),
};
