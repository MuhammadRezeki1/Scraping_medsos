import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createApp } from "../src/app.js";

class FakeRunner {
  async isReady() {
    return true;
  }

  async run() {
    return { videos: [] };
  }

  cancel() {
    return true;
  }
}

test("exposes the standard contract and protects job routes", async () => {
  const originalKey = process.env.ENGINE_API_KEY;
  process.env.ENGINE_API_KEY = "test-secret";
  const root = await mkdtemp(path.join(os.tmpdir(), "sios-youtube-api-test-"));
  const app = await createApp({ jobRoot: root, runner: new FakeRunner(), logger: false });

  const health = await app.inject({ method: "GET", url: "/health" });
  const unauthorized = await app.inject({ method: "GET", url: "/status/missing" });
  const routes = app.printRoutes({ commonPrefix: false });
  await app.close();

  if (originalKey === undefined) delete process.env.ENGINE_API_KEY;
  else process.env.ENGINE_API_KEY = originalKey;

  assert.equal(health.statusCode, 200);
  assert.deepEqual(health.json(), { platform: "youtube", status: "healthy" });
  assert.equal(unauthorized.statusCode, 401);
  assert.match(routes, /\/crawl/);
  assert.match(routes, /\/status\/:jobId/);
  assert.match(routes, /\/health/);
  assert.match(routes, /\/cancel\/:jobId/);
});
