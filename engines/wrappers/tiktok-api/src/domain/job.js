export const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled"]);

export function createJob(jobId, actor, params) {
  return {
    jobId,
    platform: "tiktok",
    actor,
    params,
    status: "queued",
    records: 0,
    upstreamJobId: null,
    upstreamKind: null,
    createdAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
    errorMessage: null,
    resultPath: null,
  };
}
