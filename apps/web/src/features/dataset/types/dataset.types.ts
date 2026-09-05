export type DatasetPlatform = "instagram" | "tiktok" | "twitter" | "news";

export interface MasterTopic {
  id: string;
  name: string;
  category: string;
  priority: number;
  trending: boolean;
  active: boolean;
  _count: { keywords: number; posts: number };
}

export interface DatasetPost {
  id: string;
  platform: DatasetPlatform;
  externalId: string;
  sourceUrl: string | null;
  thumbnailUrl: string | null;
  text: string;
  authorUsername: string | null;
  authorDisplayName: string | null;
  authorAvatarUrl: string | null;
  authorProfileUrl: string | null;
  verified: boolean;
  official: boolean;
  postedAt: string | null;
  likeCount: number;
  commentCount: number;
  viewCount: number;
  shareCount: number;
  updatedAt: string;
  permanent: boolean;
  masterTopic: Pick<MasterTopic, "id" | "name" | "category"> | null;
  keyword?: { id: string; keyword: string } | null;
  _count?: { snapshots: number; comments: number };
  snapshots?: DatasetSnapshot[];
  comments?: DatasetComment[];
}

export interface DatasetSnapshot {
  id: string;
  capturedAt: string;
  likeCount: number;
  commentCount: number;
  viewCount: number;
  shareCount: number;
}

export interface DatasetComment {
  id: string;
  text: string;
  authorUsername: string | null;
  authorDisplayName?: string | null;
  authorAvatarUrl?: string | null;
  likeCount: number;
  replyCount?: number;
  postedAt?: string | null;
  sentiment: string | null;
  stance: string | null;
  post?: Pick<
    DatasetPost,
    | "id"
    | "platform"
    | "text"
    | "sourceUrl"
    | "thumbnailUrl"
    | "authorUsername"
    | "authorDisplayName"
    | "postedAt"
  >;
}

export interface DatasetOverview {
  totals: {
    posts: number;
    snapshots: number;
    comments: number;
    keywords: number;
    running: number;
  };
  platforms: Array<{ platform: DatasetPlatform; count: number }>;
  recent: DatasetPost[];
  collector: {
    enabled: boolean;
    paused: boolean;
    scope: "priority" | "all";
    priorityActive: boolean;
    draining: boolean;
    batchSize: number;
    mode: string;
    collectionWindow: "all_available";
    dateFilterScope: "display_only";
  };
}

export interface DatasetKeyword {
  id: string;
  masterTopicId: string;
  keyword: string;
  queryMode: "single" | "all_terms" | "separate";
  priority: number;
  status: string;
  active: boolean;
  pausedAt: string | null;
  pausedBy: string | null;
  pauseReason: string | null;
  platformCursor: number;
  crawlCount: number;
  resultCount: number;
  lastCrawlAt: string | null;
  nextCrawlAt: string | null;
  errorMessage: string | null;
  activeJob: {
    status: "CREATED" | "QUEUED" | "RUNNING" | "RETRYING";
    platform: DatasetPlatform;
  } | null;
  platformProgress: Record<DatasetPlatform, number>;
  cycleProgress: Record<DatasetPlatform, number>;
  platformIssues?: Array<{
    platform: DatasetPlatform;
    code: "SESSION_REQUIRED" | "RATE_LIMIT";
    message: string;
    blockedAt: string;
    retryAt: string | null;
    dateFrom: string | null;
    dateTo: string | null;
  }>;
  targetPerPlatform: number;
  totalTarget: number;
  masterTopic: { name: string; category: string; trending: boolean };
}

export interface DatasetKeywordPage {
  items: DatasetKeyword[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface DatasetAnalysis {
  id: string;
  title: string;
  status: string;
  masterTopicId: string | null;
  masterTopic?: Pick<MasterTopic, "name" | "category"> | null;
  datasetFilter: Record<string, unknown>;
  datasetStep: Record<string, unknown> | null;
  summaryStep: Record<string, unknown> | null;
  entityStep: Record<string, unknown> | null;
  sentimentStep: Record<string, unknown> | null;
  trendStep: Record<string, unknown> | null;
  networkStep: Record<string, unknown> | null;
  finalStep: Record<string, unknown> | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DatasetPostAnalysis extends DatasetAnalysis {
  commentJobs: Array<{ id: string; status: string; errorMessage: string | null }>;
  history: DatasetAnalysis[];
}
