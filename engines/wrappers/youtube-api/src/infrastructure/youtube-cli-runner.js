import { spawn } from "node:child_process";
import { access, mkdir, readFile, readdir } from "node:fs/promises";
import path from "node:path";

const ACTORS = new Set(["video", "channel", "search"]);
const COMMENT_MODES = new Set(["top", "newest", "likes", "pinned", "pinned-likes"]);

export class YouTubeCliRunner {
  constructor(sourcePath, jobRoot) {
    this.sourcePath = sourcePath;
    this.jobRoot = jobRoot;
    this.processes = new Map();
  }

  async isReady() {
    try {
      await access(path.join(this.sourcePath, "scrape-youtube.mjs"));
      return true;
    } catch {
      return false;
    }
  }

  async run(jobId, actor, params) {
    const args = this.#arguments(actor, params);
    const workDirectory = path.join(this.jobRoot, jobId, "work");
    await mkdir(workDirectory, { recursive: true });
    await this.#spawn(jobId, workDirectory, args);

    const outputDirectory = path.join(workDirectory, "output");
    const files = (await readdir(outputDirectory)).filter((file) => file.endsWith(".json"));
    if (files.length !== 1) {
      throw new Error(`Expected one CLI result file, received ${files.length}`);
    }
    return JSON.parse(await readFile(path.join(outputDirectory, files[0]), "utf8"));
  }

  cancel(jobId) {
    const child = this.processes.get(jobId);
    return child ? child.kill("SIGTERM") : false;
  }

  #arguments(actor, params) {
    if (!ACTORS.has(actor)) {
      throw new Error(`Unsupported YouTube actor: ${actor}`);
    }
    const target = this.#text(params.target, "params.target");
    const commentMode = this.#commentMode(params.commentMode ?? "top");
    const replies = this.#replies(params.repliesPerComment ?? 0);

    if (actor === "video") {
      return [actor, target, String(this.#integer(params.commentLimit, 0)), commentMode, replies];
    }
    return [
      actor,
      target,
      String(this.#integer(params.limit, 10)),
      String(this.#integer(params.commentsPerVideo, 0)),
      commentMode,
      replies,
    ];
  }

  #spawn(jobId, workDirectory, args) {
    const script = path.join(this.sourcePath, "scrape-youtube.mjs");
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [script, ...args], {
        cwd: workDirectory,
        env: process.env,
        windowsHide: true,
      });
      this.processes.set(jobId, child);

      let stderr = "";
      child.stderr.on("data", (chunk) => {
        stderr = `${stderr}${chunk}`.slice(-16_000);
      });
      child.once("error", reject);
      child.once("close", (code, signal) => {
        this.processes.delete(jobId);
        if (code === 0) resolve();
        else
          reject(new Error(signal ? `CLI stopped by ${signal}` : stderr || `CLI exited ${code}`));
      });
    });
  }

  #text(value, name) {
    if (typeof value !== "string" || !value.trim()) throw new Error(`${name} is required`);
    return value.trim();
  }

  #integer(value, fallback) {
    const candidate = value ?? fallback;
    if (!Number.isInteger(candidate) || candidate < 0) {
      throw new Error("Numeric crawl parameters must be non-negative integers");
    }
    return candidate;
  }

  #commentMode(value) {
    if (typeof value !== "string" || !COMMENT_MODES.has(value)) {
      throw new Error(`Unsupported comment mode: ${value}`);
    }
    return value;
  }

  #replies(value) {
    if (value === "all") return value;
    return String(this.#integer(value, 0));
  }
}
