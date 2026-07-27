import { api } from "../../../services/api";
import type { EngineJobResult } from "@sios/engine-contracts";
import type {
  MonitoringDashboard,
  ScrapingAnalysisFilters,
  ScrapingAnalysisPage,
  ScrapingRunFilters,
  ScrapingRunsPage,
} from "../types/monitoring.types";

export const monitoringService = {
  dashboard: (): Promise<MonitoringDashboard> =>
    api.get("/monitoring/dashboard"),
  scrapingRuns: (filters: ScrapingRunFilters): Promise<ScrapingRunsPage> =>
    api.get("/monitoring/scraping-runs", {
      params: filters,
    }),
  scrapingRun: (id: string): Promise<EngineJobResult> =>
    api.get(`/monitoring/scraping-runs/${encodeURIComponent(id)}`),
  scrapingAnalysis: (
    filters: ScrapingAnalysisFilters,
  ): Promise<ScrapingAnalysisPage> =>
    api.get("/monitoring/scraping-analysis", { params: filters }),
};
