import { randomUUID } from "node:crypto";
import { createJob, TERMINAL_STATUSES } from "../domain/job.js";
import { records } from "../infrastructure/tiktok-bridge-runner.js";

export class JobNotFoundError extends Error {}

function normalizedError(error) {
  const message = error instanceof Error ? error.message : String(error);
  const cause =
    error instanceof Error && error.cause && typeof error.cause === "object" ? error.cause : null;
  const causeCode = typeof cause?.code === "string" ? cause.code : null;
  const causeMessage = typeof cause?.message === "string" ? cause.message : null;
  return {
    message: causeCode && !message.includes(causeCode) ? `${message} (${causeCode})` : message,
    causeCode,
    causeMessage,
  };
}

export class JobService {
  constructor(store, runner) {
    this.store = store;
    this.runner = runner;
    this.executions = new Map();
  }

  async startup() {
    await this.store.recoverInterrupted();
  }

  async start(actor, params) {
    if (!this.runner.actorIds().includes(actor)) {
      throw new Error(`Unsupported TikTok actor: ${actor}`);
    }
    const job = await this.store.create(createJob(randomUUID(), actor, params));
    const execution = this.#execute(job);
    this.executions.set(job.jobId, execution);
    execution.finally(() => this.executions.delete(job.jobId)).catch(() => undefined);
    return job;
  }

  async get(jobId) {
    const job = await this.store.get(jobId);
    if (!job) throw new JobNotFoundError(jobId);
    const result = job.status === "completed" ? await this.store.loadResult(job) : null;
    return { job, result };
  }

  async cancel(jobId) {
    const job = await this.store.get(jobId);
    if (!job) throw new JobNotFoundError(jobId);
    if (TERMINAL_STATUSES.has(job.status)) return job;

    await this.store.update(jobId, {
      status: "cancelled",
      finishedAt: new Date().toISOString(),
    });
    await this.runner.cancel(jobId);
    await this.executions.get(jobId)?.catch(() => undefined);
    return this.store.get(jobId);
  }

  async #execute(job) {
    const startedAt = Date.now();
    const query =
      typeof job.params?.keyword === "string"
        ? job.params.keyword
        : typeof job.params?.hashtag === "string"
          ? job.params.hashtag
          : undefined;
    try {
      await this.store.update(job.jobId, {
        status: "running",
        startedAt: new Date().toISOString(),
      });
      console.warn(
        "[tiktok-adapter-job]",
        JSON.stringify({
          event: "job_started",
          job_id: job.jobId,
          actor: job.actor,
          ...(query ? { query } : {}),
        }),
      );
      const result = await this.runner.run(job.jobId, job.actor, job.params);
      const current = await this.store.get(job.jobId);
      if (current?.status === "cancelled") return;
      const resultPath = await this.store.saveResult(job.jobId, result);
      await this.store.update(job.jobId, {
        status: "completed",
        records: records(result),
        resultPath,
        finishedAt: new Date().toISOString(),
      });
      console.warn(
        "[tiktok-adapter-job]",
        JSON.stringify({
          event: "job_completed",
          job_id: job.jobId,
          actor: job.actor,
          ...(query ? { query } : {}),
          records: records(result),
          duration_ms: Date.now() - startedAt,
          session_failover: result?.session_parallel ?? null,
          search_diagnostics: result?.search_diagnostics ?? null,
        }),
      );
    } catch (error) {
      const current = await this.store.get(job.jobId);
      if (current?.status !== "cancelled") {
        const failure = normalizedError(error);
        await this.store.update(job.jobId, {
          status: "failed",
          errorMessage: failure.message,
          finishedAt: new Date().toISOString(),
        });
        console.error(
          "[tiktok-adapter-job]",
          JSON.stringify({
            event: "job_failed",
            job_id: job.jobId,
            actor: job.actor,
            ...(query ? { query } : {}),
            duration_ms: Date.now() - startedAt,
            error_type: error instanceof Error ? error.name : "UnknownError",
            error: failure.message.slice(0, 500),
            cause_code: failure.causeCode,
            cause_message: failure.causeMessage?.slice(0, 500) ?? null,
          }),
        );
      }
    }
  }
}
