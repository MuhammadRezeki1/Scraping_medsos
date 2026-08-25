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
    } = {},
  ) {
    const prisma = {
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue({
          value: {
            lifecycle,
            scheduleUrgent: options.scheduleUrgent === true,
            requestedAt: null,
            bootstrapCompletedAt: lifecycle === "ACTIVE" ? new Date().toISOString() : null,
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
        ): Promise<{ dateFrom: string; dateTo: string; cycle: string; operationKey: string }>;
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
    });
    expect(second.cycle).toBe(first.cycle);
    expect(second.operationKey).toBe(first.operationKey);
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
