import { useQuery } from "@tanstack/react-query";
import { monitoringService } from "../services/monitoring.service";
import type { ScrapingAnalysisFilters, ScrapingRunFilters } from "../types/monitoring.types";

interface QueryActivationOptions {
  enabled?: boolean;
}

export function useMonitoring(workspaceId: string | null, options: QueryActivationOptions = {}) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "monitoring", "dashboard"],
    queryFn: () => monitoringService.dashboard(),
    enabled: Boolean(workspaceId) && options.enabled !== false,
    refetchInterval: 30_000,
  });
}

export function useScrapingRuns(
  workspaceId: string | null,
  filters: ScrapingRunFilters,
  options: QueryActivationOptions = {},
) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "monitoring", "scraping-runs", filters],
    queryFn: () => monitoringService.scrapingRuns(filters),
    enabled: Boolean(workspaceId) && options.enabled !== false,
    refetchInterval: 10_000,
  });
}

export function useScrapingRunDetail(workspaceId: string | null, id: string | null) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "monitoring", "scraping-runs", id],
    queryFn: () => monitoringService.scrapingRun(id as string),
    enabled: Boolean(workspaceId && id),
  });
}

export function useScrapingAnalysis(
  workspaceId: string | null,
  filters: ScrapingAnalysisFilters,
  options: QueryActivationOptions = {},
) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "monitoring", "scraping-analysis", filters],
    queryFn: () => monitoringService.scrapingAnalysis(filters),
    enabled: Boolean(workspaceId) && options.enabled !== false,
  });
}
