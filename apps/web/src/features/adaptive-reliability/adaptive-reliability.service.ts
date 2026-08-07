import { api } from "../../services/api";

export interface AdaptiveReliabilityDashboard {
  generatedAt: string;
  timezone: string;
  health: Array<{
    id: string;
    platform: string;
    endpoint: string;
    latencyMs: number | null;
    httpStatus: number | null;
    domStatus: boolean | null;
    loginRequired: boolean;
    rateLimited: boolean;
    selectorStatus: string | null;
    availability: number;
    failureCode: string | null;
    checkedAt: string;
  }>;
  workers: Array<{
    workerId: string;
    platform: string | null;
    status: string;
    currentTask: string | null;
    busyPercent: number;
    completedJobs: number;
    failedJobs: number;
    lastSeenAt: string;
  }>;
  traces: Array<{
    id: string;
    correlationId: string;
    keyword: string | null;
    platform: string | null;
    layer: string | null;
    worker: string | null;
    retryCount: number;
    event: string;
    status: string;
    failureCode: string | null;
    confidenceScore: number | null;
    createdAt: string;
  }>;
  missions: Array<{
    executionId: string;
    durationMs: number | null;
    queueTimeMs: number | null;
    retryCount: number;
    datasetGrowth: number;
    successRate: number;
    failureRate: number;
    etaSeconds: number | null;
    validationStatus: string;
    platformTargets: unknown;
    createdAt: string;
  }>;
  queue: Array<{
    id: string;
    status: string;
    priority: string;
    lockedBy: string | null;
    createdAt: string;
    scheduler: { name: string };
  }>;
  failures: Array<{ code: string; count: number }>;
  metrics: {
    workerBusyPercent: number;
    successRate: number;
    failureRate: number;
    averageScrapingTimeMs: number;
    retryCount: number;
    datasetGrowth: number;
  };
}

function arrays(value: AdaptiveReliabilityDashboard): AdaptiveReliabilityDashboard {
  return {
    ...value,
    health: Array.isArray(value.health) ? value.health : [],
    workers: Array.isArray(value.workers) ? value.workers : [],
    traces: Array.isArray(value.traces) ? value.traces : [],
    missions: Array.isArray(value.missions) ? value.missions : [],
    queue: Array.isArray(value.queue) ? value.queue : [],
    failures: Array.isArray(value.failures) ? value.failures : [],
  };
}

export const adaptiveReliabilityService = {
  dashboard: async () => arrays(await api.get("/adaptive-reliability/dashboard")),
  checkHealth: () => api.post("/adaptive-reliability/platform-health/check"),
};
