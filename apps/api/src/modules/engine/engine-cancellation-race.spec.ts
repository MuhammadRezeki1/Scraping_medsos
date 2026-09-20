import { JobStatus } from "@prisma/client";
import { EngineService } from "./engine.service";

const baseJob = {
  id: "registry-job-1",
  workspaceId: "workspace-1",
  engineId: "engine-instagram",
  investigationId: "investigation-1",
  externalJobId: "ig_job_1",
  status: JobStatus.RUNNING,
  input: { actor: "keyword_search", params: { keyword: "prabowo" } },
  output: null,
  errorMessage: null,
  target: "prabowo",
  createdAt: new Date("2026-08-18T01:00:00.000Z"),
  startedAt: new Date("2026-08-18T01:00:01.000Z"),
  finishedAt: null,
  engine: { platform: "instagram", name: "Instagram Engine" },
  investigation: { title: "Prabowo" },
  schedulerExecution: null,
};

function service(repository: Record<string, jest.Mock>, orchestrator: Record<string, jest.Mock>) {
  return new EngineService(
    repository as never,
    { record: jest.fn(async () => undefined) } as never,
    orchestrator as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe("EngineService cancellation races", () => {
  it("does not let a cancelled old attempt overwrite a retry replacement", async () => {
    const retrying = {
      ...baseJob,
      externalJobId: "ig_job_2",
      status: JobStatus.RETRYING,
      errorMessage: "SCRAPE_EXECUTION_TIMEOUT: retry scheduled",
    };
    const repository = {
      findByPlatform: jest.fn(async () => ({
        id: "engine-instagram",
        enabled: true,
        configurations: [{ enabled: true }],
      })),
      findJob: jest.fn(async () => baseJob),
      getJob: jest.fn(async () => retrying),
      updateActiveJob: jest.fn(async () => ({ count: 1 })),
    };
    const orchestrator = {
      status: jest.fn(async () => ({ jobId: "ig_job_1", status: "cancelled", records: 0 })),
    };

    const result = await service(repository, orchestrator).status(
      "workspace-1",
      "instagram",
      baseJob.id,
    );

    expect(result.status).toBe("retrying");
    expect(result.jobId).toBe("ig_job_2");
    expect(repository.updateActiveJob).not.toHaveBeenCalled();
  });

  it("does not revive a cancelled job when frontend list polling returns late", async () => {
    const cancelled = {
      ...baseJob,
      status: JobStatus.CANCELLED,
      finishedAt: new Date("2026-08-18T01:00:02.000Z"),
    };
    const repository = {
      listJobs: jest.fn(async () => [baseJob]),
      updateActiveJob: jest.fn(async () => ({ count: 0 })),
      getJob: jest.fn(async () => cancelled),
    };
    const orchestrator = {
      status: jest.fn(async () => ({ jobId: "ig_job_1", status: "running", records: 0 })),
    };

    const jobs = await service(repository, orchestrator).listJobs("workspace-1");

    expect(jobs[0]?.status).toBe("cancelled");
    expect(repository.updateActiveJob).toHaveBeenCalledWith(
      baseJob.id,
      expect.objectContaining({ status: JobStatus.RUNNING }),
    );
  });

  it("cancels the backend only when the conditional cancellation wins", async () => {
    const cancelled = {
      ...baseJob,
      status: JobStatus.CANCELLED,
      finishedAt: new Date("2026-08-18T01:00:02.000Z"),
    };
    const repository = {
      findByPlatform: jest.fn(async () => ({
        id: "engine-instagram",
        enabled: true,
        configurations: [{ enabled: true }],
      })),
      findJob: jest.fn(async () => baseJob),
      updateActiveJob: jest.fn(async () => ({ count: 1 })),
      getJob: jest.fn(async () => cancelled),
    };
    const orchestrator = {
      cancel: jest.fn(async () => ({ jobId: "ig_job_1", status: "cancelled", records: 0 })),
    };

    const result = await service(repository, orchestrator).cancel(
      "workspace-1",
      "user-1",
      "instagram",
      baseJob.id,
    );

    expect(result.status).toBe("cancelled");
    expect(orchestrator.cancel).toHaveBeenCalledWith("instagram", "ig_job_1");
  });
});
