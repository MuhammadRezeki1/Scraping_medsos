import { randomUUID } from "node:crypto";
import { createJob, TERMINAL_STATUSES } from "../domain/job.js";

export class JobNotFoundError extends Error {}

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
    this.runner.cancel(jobId);
    await this.executions.get(jobId)?.catch(() => undefined);
    return this.store.get(jobId);
  }

  async #execute(job) {
    try {
      await this.store.update(job.jobId, {
        status: "running",
        startedAt: new Date().toISOString(),
      });
      const result = await this.runner.run(job.jobId, job.actor, job.params);
      const current = await this.store.get(job.jobId);
      if (current?.status === "cancelled") return;
      const resultPath = await this.store.saveResult(job.jobId, result);
      const records = Array.isArray(result)
        ? result.length
        : Array.isArray(result?.videos)
          ? result.videos.length
          : 1;
      await this.store.update(job.jobId, {
        status: "completed",
        records,
        resultPath,
        finishedAt: new Date().toISOString(),
      });
    } catch (error) {
      const current = await this.store.get(job.jobId);
      if (current?.status !== "cancelled") {
        await this.store.update(job.jobId, {
          status: "failed",
          errorMessage: error instanceof Error ? error.message : String(error),
          finishedAt: new Date().toISOString(),
        });
      }
    }
  }
}
