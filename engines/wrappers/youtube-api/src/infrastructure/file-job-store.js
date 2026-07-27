import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export class FileJobStore {
  constructor(root) {
    this.root = root;
  }

  async create(job) {
    await this.#writeJob(job);
    return job;
  }

  async get(jobId) {
    try {
      return JSON.parse(await readFile(this.#jobPath(jobId), "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw error;
    }
  }

  async update(jobId, changes) {
    const current = await this.get(jobId);
    if (!current) throw new Error(`Job not found: ${jobId}`);
    const updated = { ...current, ...changes };
    await this.#writeJob(updated);
    return updated;
  }

  async saveResult(jobId, result) {
    const resultPath = path.join(this.#jobDirectory(jobId), "result.json");
    await this.#writeJson(resultPath, result);
    return resultPath;
  }

  async loadResult(job) {
    if (!job.resultPath) return null;
    try {
      return JSON.parse(await readFile(job.resultPath, "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw error;
    }
  }

  async recoverInterrupted() {
    const { readdir } = await import("node:fs/promises");
    let entries = [];
    try {
      entries = await readdir(this.root, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") return;
      throw error;
    }

    await Promise.all(
      entries
        .filter((entry) => entry.isDirectory())
        .map(async (entry) => {
          const job = await this.get(entry.name);
          if (job && ["queued", "running"].includes(job.status)) {
            await this.update(job.jobId, {
              status: "failed",
              finishedAt: new Date().toISOString(),
              errorMessage: "Wrapper restarted before the job completed",
            });
          }
        }),
    );
  }

  #jobDirectory(jobId) {
    return path.join(this.root, jobId);
  }

  #jobPath(jobId) {
    return path.join(this.#jobDirectory(jobId), "job.json");
  }

  async #writeJob(job) {
    await this.#writeJson(this.#jobPath(job.jobId), job);
  }

  async #writeJson(destination, value) {
    await mkdir(path.dirname(destination), { recursive: true });
    const temporary = `${destination}.tmp`;
    await writeFile(temporary, JSON.stringify(value, null, 2), "utf8");
    await rename(temporary, destination);
  }
}
