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

export type DashboardDatasetPlatform = "instagram" | "tiktok" | "twitter" | "news";

export interface DashboardDatasetPlatformCount {
  platform: DashboardDatasetPlatform;
  count: number;
}

export interface DashboardDatasetHourlyPoint {
  label: string;
  records: number;
  jobs: number;
  failures: number;
}

export interface DashboardDatasetHourlyPlatform {
  platform: DashboardDatasetPlatform;
  points: DashboardDatasetHourlyPoint[];
}

export interface DashboardDatasetTopic {
  id: string;
  name: string;
  category: string;
  priority: number;
  trending: boolean;
  posts: number;
}

export interface DashboardDatasetKeyword {
  id: string;
  keyword: string;
  masterTopicId: string;
  masterTopicName: string;
  category: string;
  priority: number;
  posts: number;
}

export interface DashboardDatasetSource {
  source: string;
  displayName: string;
  platform: DashboardDatasetPlatform | string;
  posts: number;
  likes: number;
  comments: number;
  views: number;
  shares: number;
}

export interface DashboardDatasetRecentPost {
  id: string;
  platform: DashboardDatasetPlatform | string;
  title: string;
  source: string;
  authorUsername: string | null;
  postedAt: string;
  topic: string | null;
  engagement: {
    likes: number;
    comments: number;
    views: number;
    shares: number;
  };
}

export interface DashboardDatasetTelemetry {
  totals: {
    posts: number;
    officialPosts: number;
    snapshots: number;
    comments: number;
    keywords: number;
    activeJobs: number;
    officialRate: number;
    collectorSuccessRate: number;
    activeRuntimes: number;
  };
  platforms: DashboardDatasetPlatformCount[];
  hourly?: DashboardDatasetHourlyPlatform[];
  topics: DashboardDatasetTopic[];
  keywords?: DashboardDatasetKeyword[];
  sources: DashboardDatasetSource[];
  recent: DashboardDatasetRecentPost[];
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
  dataset?: DashboardDatasetTelemetry;
  activity: DashboardActivity[];
}
