import { useQuery } from "@tanstack/react-query";
import { dashboardService } from "../services/dashboard.service";

export function useDashboard(workspaceId: string | null) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "dashboard", "overview"],
    queryFn: () => dashboardService.getOverview(workspaceId as string),
    enabled: Boolean(workspaceId),
    staleTime: 30_000,
    refetchInterval: 30000,
  });
}
