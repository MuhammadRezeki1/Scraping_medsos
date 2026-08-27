import { DatasetKeywordStatus, JobStatus } from "@prisma/client";
import { DatasetService } from "./dataset.service";
import { jakartaDateKey, shiftDateKey } from "./dataset-crawl-policy";

describe("DatasetService today-first orchestration", () => {
  const keyword = {
    id: "keyword-haji-isam",
    workspaceId: "workspace-1",
    masterTopicId: "topic-1",
    keyword: "Haji Isam",
    normalizedKeyword: "haji isam",
    relevanceMode: "broad",
    priority: 5,
    status: DatasetKeywordStatus.WAITING,
    active: true,
    pausedAt: null,
    deletedAt: null,
    platformCursor: 0,
    crawlCount: 0,
    nextCrawlAt: new Date(),
    updatedAt: new Date(),
    createdAt: new Date(),
    masterTopic: { name: "Politik" },
  };

  function serviceFor(
    lifecycle: "BOOTSTRAPPING" | "ACTIVE",
    options: {
      scheduleUrgent?: boolean;
      fresh?: boolean;
      jobs?: jest.Mock;
      posts?: Array<{ platform: string; postedAt: Date | null }>;
      manualRun?: boolean;
    } = {},
  ) {
    const prisma = {
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue({
          value: {
            lifecycle,
            scheduleUrgent: options.scheduleUrgent === true,
            requestedAt: options.manualRun ? new Date(Date.now() - 60_000).toISOString() : null,
            bootstrapCompletedAt: lifecycle === "ACTIVE" ? new Date().toISOString() : null,
            ...(options.manualRun
              ? {
                  manualCycle: "manual-2026-08-25-test",
                  manualDateFrom: shiftDateKey(jakartaDateKey(), -1),
                  manualDateTo: jakartaDateKey(),
                }
              : {}),
          },
        }),
        upsert: jest.fn().mockResolvedValue({}),
      },
      datasetKeyword: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      datasetPost: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue(options.posts ?? []),
      },
      engineJob: {
        findFirst: jest.fn().mockResolvedValue(options.fresh ? { id: "fresh-job" } : null),
        findMany: options.jobs ?? jest.fn().mockResolvedValue([]),
      },
    };
    return {
      prisma,
      service: new DatasetService(prisma as never, {} as never, {} as never, {} as never),
    };
  }

  it("plans TODAY_INITIAL before any historical backfill for a new keyword", async () => {
    const { service } = serviceFor("BOOTSTRAPPING");
    const plan = (
      service as unknown as {
        planKeywordCrawlTask(
          workspaceId: string,
          value: typeof keyword,
        ): Promise<{
          mode: string;
          dateFrom: string;
          dateTo: string;
          platform: string;
        }>;
      }
    ).planKeywordCrawlTask.bind(service);

    await expect(plan("workspace-1", keyword)).resolves.toEqual(
      expect.objectContaining({
        mode: "TODAY_INITIAL",
        dateFrom: jakartaDateKey(),
        dateTo: jakartaDateKey(),
        platform: "instagram",
      }),
    );
  });

  it("keeps manual Play clicks in one two-day cycle", async () => {
    const { service } = serviceFor("ACTIVE");
    const manualTask = (
      service as unknown as {
        defaultKeywordCrawlTask(
          workspaceId: string,
          value: typeof keyword,
          platform: "instagram",
          options: { forceNewCycle: boolean },
        ): Promise<{
          dateFrom: string;
          dateTo: string;
          cycle: string;
          operationKey: string;
          requested: number;
        }>;
      }
    ).defaultKeywordCrawlTask.bind(service);

    const first = await manualTask("workspace-1", keyword, "instagram", {
      forceNewCycle: true,
    });
    const second = await manualTask("workspace-1", keyword, "instagram", {
      forceNewCycle: true,
    });

    expect(first).toMatchObject({
      dateFrom: shiftDateKey(jakartaDateKey(), -1),
      dateTo: jakartaDateKey(),
      cycle: expect.stringContaining("manual"),
      requested: 200,
    });
    expect(second.cycle).toBe(first.cycle);
    expect(second.operationKey).toBe(first.operationKey);
  });

  it.each([
    ["instagram", 200],
    ["tiktok", 120],
    ["twitter", 120],
    ["news", 120],
  ] as const)("uses the bounded manual Play pool for %s", async (platform, requested) => {
    const { service } = serviceFor("ACTIVE");
    const manualTask = (
      service as unknown as {
        defaultKeywordCrawlTask(
          workspaceId: string,
          value: typeof keyword,
          selectedPlatform: typeof platform,
          options: { forceNewCycle: boolean },
        ): Promise<{ requested: number }>;
      }
    ).defaultKeywordCrawlTask.bind(service);

    await expect(
      manualTask("workspace-1", keyword, platform, { forceNewCycle: true }),
    ).resolves.toMatchObject({ requested });
  });

  it("moves to the first historical day only after every today platform is terminal", async () => {
    const jobs = jest.fn(async (query: Record<string, unknown>) => {
      const where = query.where as { AND: Array<{ input: { equals: string } }> };
      const operationKey = where.AND[1]?.input.equals ?? "";
      if (!operationKey.includes("bootstrap-today")) return [];
      return [
        {
          status: JobStatus.COMPLETED,
          input: { params: { harvest_budget: 50 } },
          output: { result: [] },
          errorMessage: null,
          createdAt: new Date("2026-08-24T01:00:00.000Z"),
          finishedAt: new Date("2026-08-24T01:01:00.000Z"),
        },
      ];
    });
    const { service } = serviceFor("BOOTSTRAPPING", { jobs });
    const plan = (
      service as unknown as {
        planKeywordCrawlTask(
          workspaceId: string,
          value: typeof keyword,
        ): Promise<{
          mode: string;
          dateFrom: string;
        }>;
      }
    ).planKeywordCrawlTask.bind(service);

    await expect(plan("workspace-1", keyword)).resolves.toEqual(
      expect.objectContaining({
        mode: "BOOTSTRAP_BACKFILL",
        dateFrom: shiftDateKey(jakartaDateKey(), -1),
      }),
    );
  });

  it("does not crawl an existing urgent keyword when a recent today job is fresh", async () => {
    const { service, prisma } = serviceFor("ACTIVE", { scheduleUrgent: true, fresh: true });
    const plan = (
      service as unknown as {
        planKeywordCrawlTask(workspaceId: string, value: typeof keyword): Promise<unknown>;
      }
    ).planKeywordCrawlTask.bind(service);

    await expect(plan("workspace-1", { ...keyword, crawlCount: 5 })).resolves.toBeNull();
    expect(prisma.datasetKeyword.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "COMPLETED" }) }),
    );
  });

  it("uses SCHEDULE_REFRESH for stale existing coverage", async () => {
    const { service } = serviceFor("ACTIVE", { scheduleUrgent: true });
    const plan = (
      service as unknown as {
        planKeywordCrawlTask(
          workspaceId: string,
          value: typeof keyword,
        ): Promise<{
          mode: string;
        }>;
      }
    ).planKeywordCrawlTask.bind(service);
    await expect(plan("workspace-1", { ...keyword, crawlCount: 5 })).resolves.toEqual(
      expect.objectContaining({ mode: "SCHEDULE_REFRESH" }),
    );
  });

  it("keeps schedule refresh urgent until every platform has fresh coverage", async () => {
    const { service, prisma } = serviceFor("ACTIVE", { scheduleUrgent: true });
    prisma.engineJob.findFirst.mockImplementation(async (query: Record<string, unknown>) => {
      const where = query.where as {
        AND?: Array<{ input?: { path?: string[]; equals?: string } }>;
      };
      const platform = where.AND?.find((item) => item.input?.path?.at(-1) === "dataset_platform")
        ?.input?.equals;
      return platform === "instagram" ? { id: "fresh-instagram" } : null;
    });
    const plan = (
      service as unknown as {
        planKeywordCrawlTask(
          workspaceId: string,
          value: typeof keyword,
        ): Promise<{ mode: string; platform: string }>;
      }
    ).planKeywordCrawlTask.bind(service);

    await expect(plan("workspace-1", { ...keyword, crawlCount: 5 })).resolves.toEqual(
      expect.objectContaining({ mode: "SCHEDULE_REFRESH", platform: "instagram" }),
    );
  });

  it("continues a manual two-day cycle with the next unfinished platform", async () => {
    const jobs = jest.fn(async (query: Record<string, unknown>) => {
      const where = query.where as { AND: Array<{ input: { equals: string } }> };
      const operationKey = where.AND[1]?.input.equals ?? "";
      return operationKey.includes(":instagram:")
        ? [
            {
              status: JobStatus.COMPLETED,
              input: { params: { harvest_budget: 50 } },
              output: { result: [] },
              errorMessage: null,
              createdAt: new Date(),
              finishedAt: new Date(),
            },
          ]
        : [];
    });
    const { service, prisma } = serviceFor("ACTIVE", {
      scheduleUrgent: true,
      manualRun: true,
      jobs,
    });
    prisma.engineJob.findFirst.mockImplementation(async (query: Record<string, unknown>) => {
      const where = query.where as {
        finishedAt?: unknown;
        AND?: Array<{ input?: { path?: string[]; equals?: string } }>;
      };
      const platform = where.AND?.find((item) => item.input?.path?.at(-1) === "dataset_platform")
        ?.input?.equals;
      return where.finishedAt && platform === "instagram" ? { id: "fresh-instagram" } : null;
    });
    const plan = (
      service as unknown as {
        planKeywordCrawlTask(
          workspaceId: string,
          value: typeof keyword,
        ): Promise<{
          mode: string;
          platform: string;
          dateFrom: string;
          dateTo: string;
          cycle: string;
        }>;
      }
    ).planKeywordCrawlTask.bind(service);

    await expect(plan("workspace-1", { ...keyword, crawlCount: 5 })).resolves.toEqual(
      expect.objectContaining({
        mode: "SCHEDULE_REFRESH",
        platform: "tiktok",
        dateFrom: shiftDateKey(jakartaDateKey(), -1),
        dateTo: jakartaDateKey(),
        cycle: "manual-2026-08-25-test",
      }),
    );
  });

  it("uses TODAY_INCREMENTAL for the normal active rotation", async () => {
    const { service } = serviceFor("ACTIVE");
    const plan = (
      service as unknown as {
        planKeywordCrawlTask(
          workspaceId: string,
          value: typeof keyword,
        ): Promise<{
          mode: string;
        }>;
      }
    ).planKeywordCrawlTask.bind(service);
    await expect(plan("workspace-1", { ...keyword, crawlCount: 5 })).resolves.toEqual(
      expect.objectContaining({ mode: "TODAY_INCREMENTAL" }),
    );
  });

  it("isolates a failed platform and gives the next platform an opportunity", async () => {
    const jobs = jest.fn(async (query: Record<string, unknown>) => {
      const where = query.where as { AND: Array<{ input: { equals: string } }> };
      const operationKey = where.AND[1]?.input.equals ?? "";
      return operationKey.includes(":instagram:")
        ? [
            {
              status: JobStatus.FAILED,
              input: { params: {} },
              output: null,
              errorMessage: "session expired",
              createdAt: new Date(),
              finishedAt: new Date(),
            },
          ]
        : [];
    });
    const { service } = serviceFor("ACTIVE", { jobs });
    const plan = (
      service as unknown as {
        planKeywordCrawlTask(
          workspaceId: string,
          value: typeof keyword,
        ): Promise<{
          platform: string;
        }>;
      }
    ).planKeywordCrawlTask.bind(service);
    await expect(plan("workspace-1", { ...keyword, crawlCount: 5 })).resolves.toEqual(
      expect.objectContaining({ platform: "tiktok" }),
    );
  });

  it("parks a session-required platform across date operations", async () => {
    const { service, prisma } = serviceFor("BOOTSTRAPPING");
    prisma.engineJob.findFirst.mockResolvedValue({
      status: JobStatus.FAILED,
      errorMessage: "session expired",
      createdAt: new Date(),
    });
    const resolve = (
      service as unknown as {
        resolveDatasetCrawlTask(
          workspaceId: string,
          keywordId: string,
          input: Record<string, unknown>,
        ): Promise<unknown>;
      }
    ).resolveDatasetCrawlTask.bind(service);

    await expect(
      resolve("workspace-1", keyword.id, {
        platform: "instagram",
        mode: "BOOTSTRAP_BACKFILL",
        dateFrom: shiftDateKey(jakartaDateKey(), -1),
        dateTo: shiftDateKey(jakartaDateKey(), -1),
        cycle: "bootstrap-history",
        priority: 1,
      }),
    ).resolves.toEqual({ status: "COMPLETE", stopReason: "SESSION_REQUIRED" });
    expect(prisma.engineJob.findMany).not.toHaveBeenCalled();
  });

  it("reopens the blocked date operation after a newer session recovery marker", async () => {
    const failedAt = new Date(Date.now() - 5 * 60 * 1000);
    const { service, prisma } = serviceFor("BOOTSTRAPPING");
    prisma.engineJob.findFirst.mockResolvedValue({
      status: JobStatus.FAILED,
      errorMessage: "SESSION_REQUIRED: session expired",
      createdAt: failedAt,
    });
    prisma.systemSetting.findUnique.mockImplementation(async (query: unknown) => {
      const key = (query as { where?: { workspaceId_key?: { key?: string } } }).where
        ?.workspaceId_key?.key;
      return key === "dataset-session-recovery:instagram"
        ? { value: { recoveredAt: new Date().toISOString() } }
        : {
            value: {
              lifecycle: "BOOTSTRAPPING",
              scheduleUrgent: false,
              requestedAt: null,
              bootstrapCompletedAt: null,
            },
          };
    });
    const resolve = (
      service as unknown as {
        resolveDatasetCrawlTask(
          workspaceId: string,
          keywordId: string,
          input: Record<string, unknown>,
        ): Promise<unknown>;
      }
    ).resolveDatasetCrawlTask.bind(service);

    await expect(
      resolve("workspace-1", keyword.id, {
        platform: "instagram",
        mode: "BOOTSTRAP_BACKFILL",
        dateFrom: shiftDateKey(jakartaDateKey(), -1),
        dateTo: shiftDateKey(jakartaDateKey(), -1),
        cycle: "bootstrap-history",
        priority: 1,
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        status: "READY",
        task: expect.objectContaining({ platform: "instagram", round: 1 }),
      }),
    );
    expect(prisma.engineJob.findMany).toHaveBeenCalled();
  });

  it("wakes blocked keywords after the platform session validates successfully", async () => {
    const failedAt = new Date(Date.now() - 5 * 60 * 1000);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const upsert = jest.fn().mockResolvedValue({});
    const sessionStatus = jest.fn().mockResolvedValue({
      platform: "instagram",
      supported: true,
      required: true,
      kind: "cookies",
      configured: true,
      status: "ready",
      message: "Session ready",
      updatedAt: new Date().toISOString(),
    });
    const prisma = {
      engineJob: {
        findMany: jest.fn().mockResolvedValue([
          {
            input: {
              params: {
                dataset_keyword_id: keyword.id,
                dataset_platform: "instagram",
                date_from: shiftDateKey(jakartaDateKey(), -1),
                date_to: jakartaDateKey(),
              },
            },
            errorMessage: "SESSION_REQUIRED: session expired",
            createdAt: failedAt,
            engine: { platform: "instagram" },
          },
        ]),
      },
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert,
      },
      datasetKeyword: { updateMany },
    };
    const service = new DatasetService(
      prisma as never,
      { sessionStatus } as never,
      {} as never,
      {} as never,
    );

    await expect(service.recoverSessionBlockedKeywords("workspace-1")).resolves.toBe(1);
    expect(sessionStatus).toHaveBeenCalledWith("workspace-1", "instagram");
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId_key: {
            workspaceId: "workspace-1",
            key: "dataset-session-recovery:instagram",
          },
        },
      }),
    );
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { in: [keyword.id] } }),
        data: expect.objectContaining({
          status: DatasetKeywordStatus.WAITING,
          nextCrawlAt: expect.any(Date),
          retryCount: 0,
          errorMessage: null,
        }),
      }),
    );
    await expect(service.recoverSessionBlockedKeywords("workspace-1")).resolves.toBe(0);
    expect(prisma.engineJob.findMany).toHaveBeenCalledTimes(1);
    expect(sessionStatus).toHaveBeenCalledTimes(1);
  });

  it("keeps blocked keywords parked while the platform session is invalid", async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const upsert = jest.fn().mockResolvedValue({});
    const sessionStatus = jest.fn().mockResolvedValue({
      platform: "instagram",
      configured: false,
      status: "invalid",
      updatedAt: new Date().toISOString(),
    });
    const prisma = {
      engineJob: {
        findMany: jest.fn().mockResolvedValue([
          {
            input: {
              params: {
                dataset_keyword_id: keyword.id,
                dataset_platform: "instagram",
              },
            },
            errorMessage: "SESSION_REQUIRED: session expired",
            createdAt: new Date(Date.now() - 5 * 60 * 1000),
            engine: { platform: "instagram" },
          },
        ]),
      },
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert,
      },
      datasetKeyword: { updateMany },
    };
    const service = new DatasetService(
      prisma as never,
      { sessionStatus } as never,
      {} as never,
      {} as never,
    );

    await expect(service.recoverSessionBlockedKeywords("workspace-1")).resolves.toBe(0);
    expect(sessionStatus).toHaveBeenCalledWith("workspace-1", "instagram");
    expect(upsert).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("checkpoints a transient failure and retries only after cooldown", async () => {
    const jobs = jest.fn().mockResolvedValue([
      {
        status: JobStatus.FAILED,
        input: { params: {} },
        output: null,
        errorMessage: "fetch failed",
        createdAt: new Date(),
        finishedAt: new Date(),
      },
    ]);
    const { service } = serviceFor("BOOTSTRAPPING", { jobs });
    const resolve = (
      service as unknown as {
        resolveDatasetCrawlTask(
          workspaceId: string,
          keywordId: string,
          input: Record<string, unknown>,
        ): Promise<unknown>;
      }
    ).resolveDatasetCrawlTask.bind(service);
    const input = {
      platform: "tiktok",
      mode: "BOOTSTRAP_BACKFILL",
      dateFrom: shiftDateKey(jakartaDateKey(), -4),
      dateTo: shiftDateKey(jakartaDateKey(), -4),
      cycle: "bootstrap-transient",
      priority: 1,
    };

    await expect(resolve("workspace-1", keyword.id, input)).resolves.toEqual({ status: "BUSY" });
    jobs.mockResolvedValue([
      {
        status: JobStatus.FAILED,
        input: { params: {} },
        output: null,
        errorMessage: "fetch failed",
        createdAt: new Date(Date.now() - 31 * 60 * 1000),
        finishedAt: new Date(Date.now() - 31 * 60 * 1000),
      },
    ]);
    await expect(resolve("workspace-1", keyword.id, input)).resolves.toEqual(
      expect.objectContaining({ status: "READY" }),
    );
  });

  it("detects only the missing date between known neighboring coverage", async () => {
    const today = jakartaDateKey();
    const missing = shiftDateKey(today, -3);
    const { service } = serviceFor("ACTIVE", {
      posts: [
        {
          platform: "twitter",
          postedAt: new Date(`${shiftDateKey(missing, -1)}T12:00:00.000+07:00`),
        },
        {
          platform: "twitter",
          postedAt: new Date(`${shiftDateKey(missing, 1)}T12:00:00.000+07:00`),
        },
      ],
    });
    const detect = (
      service as unknown as {
        knownHistoricalGap(
          workspaceId: string,
          keywordId: string,
          platforms: Array<"instagram" | "tiktok" | "twitter" | "news">,
          date: string,
        ): Promise<unknown>;
      }
    ).knownHistoricalGap.bind(service);
    await expect(
      detect("workspace-1", keyword.id, ["instagram", "tiktok", "twitter", "news"], today),
    ).resolves.toEqual({ platform: "twitter", date: missing });
  });

  it("rotates platform order from the persisted cursor", () => {
    const { service } = serviceFor("ACTIVE");
    const rotate = (
      service as unknown as {
        rotatedDatasetPlatforms(cursor: number): string[];
      }
    ).rotatedDatasetPlatforms.bind(service);
    expect(rotate(2)).toEqual(["twitter", "news", "instagram", "tiktok"]);
  });

  it("registers Schedule demand and dispatches its bootstrap immediately", async () => {
    const { service, prisma } = serviceFor("BOOTSTRAPPING");
    jest
      .spyOn(service as never, "ensureOperationalPriorityKeywords" as never)
      .mockResolvedValue([keyword] as never);
    jest.spyOn(service, "activeCollectorJobCount").mockResolvedValue(0);
    jest
      .spyOn(service as never, "planKeywordCrawlTask" as never)
      .mockResolvedValue({ mode: "TODAY_INITIAL" } as never);
    const run = jest.spyOn(service, "runKeyword").mockResolvedValue({ job: {} } as never);

    await expect(
      service.prioritizeScheduleDemand("workspace-1", "user-1", {
        query: "Haji Isam",
        queries: ["Haji Isam"],
      }),
    ).resolves.toEqual({ keywordIds: [keyword.id], dispatched: true });
    expect(prisma.datasetKeyword.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ priority: 5 }) }),
    );
    expect(run).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      keyword.id,
      expect.objectContaining({ task: expect.objectContaining({ mode: "TODAY_INITIAL" }) }),
    );
  });
});
