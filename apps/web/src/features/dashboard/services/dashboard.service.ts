import { api } from "../../../services/api";
import { DashboardOverview } from "../types/dashboard.types";

export const dashboardService = {
  getOverview: (workspaceId: string): Promise<DashboardOverview> =>
    api.get("/dashboard/overview", { params: { workspaceId } }),
};
