import { EngineJobProcessor } from "./engine-job.processor";

describe("EngineJobProcessor", () => {
  const originalCooldown = process.env.ENGINE_PLATFORM_COOLDOWN_MS;

  beforeEach(() => {
    process.env.ENGINE_PLATFORM_COOLDOWN_MS = "0";
  });

  afterAll(() => {
    process.env.ENGINE_PLATFORM_COOLDOWN_MS = originalCooldown;
  });

  it("keeps report and scheduler jobs serial until the platform job is terminal", async () => {
    let active = 0;
    let maximumActive = 0;
    const repository = {
      getJob: jest.fn(async (id: string) => ({
        id,
        status: "QUEUED",
        startedAt: null,
        input: {
          actor: "keyword_search",
          params: { keyword: "prabowo", max_posts: 5 },
        },
      })),
      updateJob: jest.fn(async () => undefined),
      markJobFailed: jest.fn(async () => undefined),
    };
    const orchestrator = {
      crawl: jest.fn(async () => {
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        return {
          jobId: `external-${Date.now()}-${active}`,
          status: "queued",
          records: 0,
        };
      }),
      status: jest.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        active -= 1;
        return {
          jobId: `external-${Date.now()}`,
          status: "completed",
          records: 1,
        };
      }),
      result: jest.fn(async () => ({
        status: "completed",
        records: 1,
        result: [{ caption: "hasil prabowo" }],
      })),
    };
    const audit = { record: jest.fn(async () => undefined) };
    const alerts = { notifyEngineAction: jest.fn(async () => undefined) };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      audit as never,
      alerts as never,
    );

    await Promise.all(
      ["report-job", "scheduler-job", "second-report-job"].map((registryJobId) =>
        processor.process({
          registryJobId,
          workspaceId: "workspace-1",
          userId: "user-1",
          platform: "facebook",
          request: {
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "prabowo", max_posts: 5 },
          },
        }),
      ),
    );

    expect(maximumActive).toBe(1);
    expect(orchestrator.crawl).toHaveBeenCalledTimes(3);
    expect(orchestrator.result).toHaveBeenCalledTimes(3);
  });

  it("keeps a date-bounded search completed when the selected range has no results", async () => {
    const repository = {
      getJob: jest.fn(async () => ({
        id: "bounded-job",
        status: "QUEUED",
        startedAt: null,
        input: {
          actor: "keyword_search",
          params: {
            keyword: "prabowo",
            max_posts: 5,
            lookback_days: 7,
          },
        },
      })),
      updateJob: jest.fn(async () => undefined),
      markJobFailed: jest.fn(async () => undefined),
    };
    const orchestrator = {
      crawl: jest.fn(async () => ({
        jobId: "external-bounded-job",
        status: "completed",
        records: 0,
      })),
      result: jest.fn(async () => ({
        status: "completed",
        records: 0,
        result: [],
      })),
    };
    const audit = { record: jest.fn(async () => undefined) };
    const alerts = { notifyEngineAction: jest.fn(async () => undefined) };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      audit as never,
      alerts as never,
    );

    await processor.process({
      registryJobId: "bounded-job",
      workspaceId: "workspace-1",
      userId: "user-1",
      platform: "twitter",
      request: {
        actor: "keyword_search",
        mode: "async",
        params: {
          keyword: "prabowo",
          max_posts: 5,
          lookback_days: 7,
        },
      },
    });

    expect(repository.updateJob).toHaveBeenLastCalledWith(
      "bounded-job",
      expect.objectContaining({
        status: "COMPLETED",
        errorMessage: null,
      }),
    );
    expect(alerts.notifyEngineAction).not.toHaveBeenCalled();
  });
});
