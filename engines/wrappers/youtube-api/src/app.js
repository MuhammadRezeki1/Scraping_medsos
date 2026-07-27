import Fastify from "fastify";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JobService } from "./application/job-service.js";
import { registerRoutes } from "./api/routes.js";
import { FileJobStore } from "./infrastructure/file-job-store.js";
import { YouTubeCliRunner } from "./infrastructure/youtube-cli-runner.js";

const wrapperRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function createApp(options = {}) {
  const sourcePath =
    options.sourcePath ??
    process.env.YOUTUBE_ENGINE_SOURCE_PATH ??
    path.resolve(wrapperRoot, "../sources/youtube");
  const jobRoot =
    options.jobRoot ?? process.env.YOUTUBE_JOB_DIRECTORY ?? path.resolve(wrapperRoot, "data/jobs");
  const runner = options.runner ?? new YouTubeCliRunner(sourcePath, jobRoot);
  const store = options.store ?? new FileJobStore(jobRoot);
  const service = new JobService(store, runner);
  await service.startup();

  const app = Fastify({ logger: options.logger ?? true });
  registerRoutes(app, service, runner);
  return app;
}
