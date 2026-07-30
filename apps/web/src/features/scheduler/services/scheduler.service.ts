import { api } from "../../../services/api";
import type {
  CreateSchedulerInput,
  SchedulerExecution,
  SchedulerExecutionDetail,
  SchedulerItem,
  UpdateSchedulerInput,
} from "../types/scheduler.types";

export const schedulerService = {
  list: (): Promise<SchedulerItem[]> => api.get("/schedulers"),
  create: (_workspaceId: string, input: CreateSchedulerInput): Promise<SchedulerItem> =>
    api.post("/schedulers", input),
  update: (_workspaceId: string, id: string, input: UpdateSchedulerInput): Promise<SchedulerItem> =>
    api.put(`/schedulers/${encodeURIComponent(id)}`, input),
  remove: (_workspaceId: string, id: string) => api.delete(`/schedulers/${encodeURIComponent(id)}`),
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
