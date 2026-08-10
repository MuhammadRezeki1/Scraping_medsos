export interface WorkloadPolicy {
  paused: boolean;
  minWorkers: number;
  maxWorkers: number;
  concurrency: number;
  rateLimitPerMinute: number;
  timeoutSeconds: number;
  maxRetries: number;
  defaultPriority: number;
  cpuWarningPercent: number;
  memoryWarningPercent: number;
  storageWarningPercent: number;
  queueWarningDepth: number;
}

export interface SystemWorkloadDashboard {
  generatedAt: string;
  period: "15m" | "1h" | "6h" | "24h" | "7d";
  infrastructure: {
    node: Record<string, string | number | null | unknown[]>;
    cpu: {
      utilizationPercent: number;
      perCore: Array<{ core: number; utilizationPercent: number }>;
    };
    memory: {
      totalBytes: number;
      usedBytes: number;
      availableBytes: number;
      utilizationPercent: number;
    };
    storage: {
      totalBytes: number;
      usedBytes: number;
      availableBytes: number;
      utilizationPercent: number;
      volumes: Array<{
        fs: string;
        mount: string;
        type: string;
        sizeBytes: number;
        usedBytes: number;
        utilizationPercent: number;
      }>;
    };
    network: {
      rxBytesPerSecond: number;
      txBytesPerSecond: number;
      interfaces: Array<{ interface: string; rxBytesPerSecond: number; txBytesPerSecond: number }>;
    };
    gpu: {
      available: boolean;
      utilizationPercent: number | null;
      devices: Array<{
        model: string;
        vendor: string;
        utilizationPercent: number | null;
        memoryUsedMb: number | null;
        memoryTotalMb: number | null;
      }>;
    };
    containers: { available: boolean; message: string };
  };
  application: {
    api: {
      pid: number;
      uptimeSeconds: number;
      nodeVersion: string;
      environment: string;
      memoryBytes: Record<string, number>;
    };
    services: Array<{ id: string; service: string; status: string; lastHeartbeat: string | null }>;
    database: { status: string; latencyMs: number };
  };
  workload: {
    summary: Record<string, number>;
    performance: {
      queueLength: number;
      averageWaitMs: number;
      throughputPerHour: number;
      averageDurationMs: number;
      successRatePercent: number;
      errorRatePercent: number;
    };
    jobs: Array<{
      id: string;
      kind: string;
      name: string;
      service: string;
      status: string;
      createdAt: string;
      startedAt: string | null;
      finishedAt: string | null;
      durationMs: number | null;
      errorMessage: string | null;
    }>;
    queues: Array<{
      name: string;
      queued: number;
      running: number;
      completed: number;
      failed: number;
      oldestQueuedAt: string | null;
    }>;
    workers: Array<{
      id: string;
      workerId: string;
      platform: string | null;
      status: string;
      currentTask: string | null;
      busyPercent: number;
      completedJobs: number;
      failedJobs: number;
      lastSeenAt: string;
      healthy: boolean;
    }>;
    queueAdapter: {
      adapter: string;
      connected: boolean;
      queue: string;
      messageCount: number | null;
      consumerCount: number | null;
      concurrency?: number;
      error?: string;
    };
    policy: WorkloadPolicy;
  };
  history: Array<Record<string, string | number>>;
  schedulers: Array<{
    id: string;
    name: string;
    status: string;
    triggerType: string;
    cronExpression: string | null;
    intervalSeconds: number | null;
    nextRunAt: string | null;
    lastRunAt: string | null;
    maxRetries: number;
    retryDelaySeconds: number;
    histories: Array<{
      id: string;
      event: string;
      status: string;
      detail: string | null;
      createdAt: string;
    }>;
  }>;
  alerts: Array<{ severity: "warning" | "critical"; source: string; message: string }>;
  recommendations: string[];
  auditTrail: Array<{
    id: string;
    action: string;
    metadata: unknown;
    createdAt: string;
    user: { name: string; email: string };
  }>;
  adapters: Array<{ type: string; name: string; connected: boolean }>;
}
