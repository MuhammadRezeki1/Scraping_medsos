import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { JobService } from "../src/application/job-service.js";
import { FileJobStore } from "../src/infrastructure/file-job-store.js";

class FakeRunner {
  async run(jobId, actor, params) {
    assert.ok(jobId);
    return { actor, target: params.target, videos: [{ id: "video-1" }] };
  }

  cancel() {
    return true;
  }
}

test("persists a completed CLI result", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sios-youtube-test-"));
  const service = new JobService(new FileJobStore(root), new FakeRunner());
  const created = await service.start("search", { target: "SIOS" });

  let result;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    result = await service.get(created.jobId);
    if (result.job.status === "completed") break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  assert.equal(result.job.status, "completed");
  assert.equal(result.job.records, 1);
  assert.equal(result.result.target, "SIOS");
});
