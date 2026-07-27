import Fastify from "fastify";
import path from "node:path";
import { JobService } from "./application/job-service.js";
import { registerRoutes } from "./api/routes.js";
import { FileJobStore } from "./infrastructure/file-job-store.js";
import { TikTokBridgeRunner } from "./infrastructure/tiktok-bridge-runner.js";

export async function createApp(options = {}) {
  const jobRoot =
    options.jobRoot ??
    process.env.TIKTOK_JOB_DIRECTORY ??
    path.resolve("data/tiktok-jobs");
  const runner =
    options.runner ??
    new TikTokBridgeRunner(options.bridgeUrl ?? process.env.TIKTOK_BRIDGE_URL);
  const store = options.store ?? new FileJobStore(jobRoot);
  const service = new JobService(store, runner);
  await service.startup();

  const app = Fastify({ logger: options.logger ?? true });
  registerRoutes(app, service, runner);
  return app;
}
