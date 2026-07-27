export interface DashboardSummary {
  totalInvestigations: number;
  investigationsChange: number;
  activeRuntimes: number;
  runtimesChange: number;
  activeBrowsers: number;
  browsersChange: number;
  successRate: number;
  successRateChange: number;
}

export interface DashboardActivity {
  id: string;
  type: "investigation" | "runtime" | "engine" | "browser" | "report";
  title: string;
  description: string;
  timestamp: string;
  status: "success" | "warning" | "failed" | "info";
}

export interface DashboardOverview {
  summary: DashboardSummary;
  activity: DashboardActivity[];
}
