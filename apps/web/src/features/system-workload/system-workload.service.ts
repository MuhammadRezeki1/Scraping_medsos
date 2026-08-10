import { api } from "../../services/api";
import type { SystemWorkloadDashboard, WorkloadPolicy } from "./system-workload.types";

export const systemWorkloadService = {
  dashboard: (period: SystemWorkloadDashboard["period"]): Promise<SystemWorkloadDashboard> =>
    api.get("/system-workload", { params: { period } }),
  updatePolicy: (policy: Omit<WorkloadPolicy, "paused">) =>
    api.put("/system-workload/policy", { ...policy, confirm: true }),
  pause: () => api.post("/system-workload/queue/pause", { confirm: true }),
  resume: () => api.post("/system-workload/queue/resume", { confirm: true }),
};
