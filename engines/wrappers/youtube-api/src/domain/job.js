export const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled"]);

export function createJob(jobId, actor, params) {
  return {
    jobId,
    platform: "youtube",
    actor,
    params,
    status: "queued",
    records: 0,
    createdAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
    errorMessage: null,
    resultPath: null,
  };
}
