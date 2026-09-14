import {
  automaticCollectorPriority,
  canonicalDatasetKeywordIdentity,
  DatasetService,
  displayDatasetKeyword,
} from "./dataset.service";

describe("DatasetService collector priority scope", () => {
  it("treats spaced and camel-case spellings as one keyword identity", () => {
    expect(displayDatasetKeyword("KarhutlaRiau")).toBe("Karhutla Riau");
    expect(canonicalDatasetKeywordIdentity("KarhutlaRiau")).toBe("karhutlariau");
    expect(canonicalDatasetKeywordIdentity("karhutla riau")).toBe("karhutlariau");
    expect(canonicalDatasetKeywordIdentity("#Karhutla-Riau")).toBe("karhutlariau");
  });

  it("keeps automatic collector work below scheduled missions", () => {
    expect(automaticCollectorPriority(5)).toBe(3);
    expect(automaticCollectorPriority(4)).toBe(3);
    expect(automaticCollectorPriority(2)).toBe(2);
    expect(automaticCollectorPriority(0)).toBe(1);
  });

  it("restricts automatic collection to Schedule Report keywords", async () => {
    const operational = [
      {
        id: "keyword-luhut",
        keyword: "Luhut Binsar Panjaitan",
        normalizedKeyword: "luhut binsar panjaitan",
        active: true,
        priority: 5,
        masterTopic: { name: "Politik" },
      },
      {
        id: "keyword-tni",
        keyword: "TNI",
        normalizedKeyword: "tni",
        active: true,
        priority: 5,
        masterTopic: { name: "TNI" },
      },
    ];
    const findMany = jest.fn().mockResolvedValueOnce(operational).mockResolvedValueOnce([]);
    const prisma = {
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue({ value: { paused: false } }),
        upsert: jest.fn().mockResolvedValue({}),
      },
      datasetKeyword: { findMany },
      scheduler: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ name: "TNI", configuration: { query: "TNI", queries: ["TNI"] } }]),
      },
    };
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);

    await service.runNextKeyword("workspace-1", "user-1");

    expect(findMany.mock.calls[0]?.[0]?.where).toEqual({
      workspaceId: "workspace-1",
      deletedAt: null,
    });
    const where = findMany.mock.calls[1]?.[0]?.where;
    expect(where.id.in).toEqual(["keyword-tni"]);
    expect(where.status.in).toEqual(["WAITING", "RETRY", "COMPLETED"]);
    expect(where.AND[0].OR).toEqual([
      { nextCrawlAt: null },
      { nextCrawlAt: { lte: expect.any(Date) } },
    ]);
  });

  it("keeps every operational keyword without truncating the queue to 20", async () => {
    const operational = Array.from({ length: 25 }, (_, index) => ({
      id: `keyword-${index + 1}`,
      keyword: `Keyword ${index + 1}`,
      normalizedKeyword: `keyword ${index + 1}`,
      active: true,
      priority: 5,
      masterTopic: { name: "Politik" },
    }));
    const findMany = jest.fn().mockResolvedValueOnce(operational).mockResolvedValueOnce([]);
    const prisma = {
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue({ value: { paused: false } }),
        upsert: jest.fn().mockResolvedValue({}),
      },
      datasetKeyword: { findMany },
      datasetAnalysis: { findMany: jest.fn().mockResolvedValue([]) },
      scheduler: {
        findMany: jest.fn().mockResolvedValue(
          operational.map((item) => ({
            name: item.keyword,
            configuration: { query: item.keyword, queries: [item.keyword] },
          })),
        ),
      },
    };
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);

    await service.runNextKeyword("workspace-1", "user-1");

    expect(findMany.mock.calls[0]?.[0]?.where).toEqual({
      workspaceId: "workspace-1",
      deletedAt: null,
    });
    expect(findMany.mock.calls[1]?.[0]?.where.id.in).toHaveLength(25);
  });

  it("keeps the existing priority order before appending a new source keyword", async () => {
    const firstOldKeyword = {
      id: "keyword-old-1",
      keyword: "Keyword Lama Pertama",
      normalizedKeyword: "keyword lama pertama",
      active: true,
      priority: 5,
      masterTopic: { name: "Politik" },
    };
    const secondOldKeyword = {
      id: "keyword-old-2",
      keyword: "Keyword Lama Kedua",
      normalizedKeyword: "keyword lama kedua",
      active: true,
      priority: 5,
      masterTopic: { name: "Politik" },
    };
    const newKeyword = {
      id: "keyword-new",
      keyword: "Keyword Baru",
      normalizedKeyword: "keyword baru",
      active: true,
      priority: 5,
      masterTopic: { name: "Politik" },
    };
    const findMany = jest
      .fn()
      // A SQL `IN` query may return the pinned rows in any order.
      .mockResolvedValueOnce([secondOldKeyword, firstOldKeyword])
      .mockResolvedValueOnce([firstOldKeyword, secondOldKeyword, newKeyword])
      .mockResolvedValueOnce([]);
    const upsert = jest.fn().mockResolvedValue({});
    const prisma = {
      systemSetting: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({ value: { paused: false } })
          .mockResolvedValueOnce({
            value: { ids: [firstOldKeyword.id, secondOldKeyword.id] },
          }),
        upsert,
      },
      datasetKeyword: { findMany },
      datasetAnalysis: { findMany: jest.fn().mockResolvedValue([]) },
      scheduler: {
        findMany: jest.fn().mockResolvedValue([
          {
            name: newKeyword.keyword,
            configuration: { query: newKeyword.keyword, queries: [newKeyword.keyword] },
          },
        ]),
      },
    };
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);

    await service.runNextKeyword("workspace-1", "user-1");

    expect(findMany.mock.calls[1]?.[0]?.where).toEqual({
      workspaceId: "workspace-1",
      deletedAt: null,
    });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: {
          value: {
            ids: [firstOldKeyword.id, secondOldKeyword.id, newKeyword.id],
          },
        },
      }),
    );
  });

  it("shows a running job from the latest unfinished cycle in the keyword table", async () => {
    const keyword = {
      id: "keyword-demo",
      workspaceId: "workspace-1",
      masterTopicId: "topic-1",
      keyword: "Demo Mahasiswa",
      normalizedKeyword: "demo mahasiswa",
      priority: 5,
      status: "WAITING",
      active: true,
      platformCursor: 1,
      crawlCount: 2,
      resultCount: 0,
      retryCount: 0,
      lastCrawlAt: new Date(),
      nextCrawlAt: new Date(),
      errorMessage: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      masterTopic: { name: "Sosial", category: "Sosial", trending: false },
    };
    const progressJobs = [
      {
        id: "job-running",
        status: "RUNNING",
        input: {
          params: { dataset_keyword_id: keyword.id, dataset_cycle_day: "2026-08-10T18" },
        },
        output: null,
        engine: { platform: "tiktok" },
      },
      {
        id: "job-current-completed",
        status: "COMPLETED",
        input: {
          params: { dataset_keyword_id: keyword.id, dataset_cycle_day: "2026-08-10T18" },
        },
        output: {
          items: Array.from({ length: 30 }, (_, index) => ({
            external_id: `ig-${index}`,
            text: `Posting Instagram ${index}`,
          })),
        },
        engine: { platform: "instagram" },
      },
      {
        id: "job-old-completed",
        status: "COMPLETED",
        input: {
          params: { dataset_keyword_id: keyword.id, dataset_cycle_day: "2026-08-10T17" },
        },
        output: {
          items: Array.from({ length: 30 }, (_, index) => ({
            external_id: `old-${index}`,
            text: `Posting lama ${index}`,
          })),
        },
        engine: { platform: "news" },
      },
      {
        id: "job-session-failed",
        status: "FAILED",
        input: {
          params: {
            dataset_keyword_id: keyword.id,
            dataset_platform: "twitter",
            date_from: "2026-08-24",
            date_to: "2026-08-25",
          },
        },
        output: null,
        errorMessage: "SESSION_REQUIRED: cookie expired",
        createdAt: new Date(),
        engine: { platform: "twitter" },
      },
    ];
    const findJobs = jest
      .fn()
      .mockResolvedValueOnce(progressJobs.slice(0, 3))
      .mockResolvedValueOnce(
        progressJobs.slice(1, 3).map((job) => ({ id: job.id, output: job.output })),
      )
      .mockResolvedValueOnce([progressJobs[3]]);
    const prisma = {
      datasetKeyword: {
        findMany: jest.fn().mockResolvedValue([keyword]),
        count: jest.fn().mockResolvedValue(1),
      },
      datasetPost: {
        findMany: jest.fn().mockResolvedValue(
          [
            ["instagram", 91],
            ["tiktok", 40],
            ["twitter", 90],
            ["news", 5],
          ].flatMap(([platform, count]) =>
            Array.from({ length: Number(count) }, (_, index) => ({
              keywordId: keyword.id,
              platform: String(platform),
              externalId: `${platform}-${index}`,
              sourceUrl: `https://example.test/${platform}/${index}`,
              normalizedUrl: null,
              duplicateOfId: null,
              updatedAt: new Date(),
              likeCount: 0n,
              commentCount: 0n,
              viewCount: 0n,
              shareCount: 0n,
            })),
          ),
        ),
      },
      engineJob: { findMany: findJobs },
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);
    jest.spyOn(service as never, "seedWorkspace" as never).mockResolvedValue(undefined as never);
    jest
      .spyOn(service as never, "ensureOperationalPriorityKeywords" as never)
      .mockResolvedValue([keyword] as never);

    const result = await service.keywords("workspace-1", {
      page: 1,
      limit: 20,
      scope: "priority",
    });

    expect(result.items[0]).toMatchObject({
      keyword: "Demo Mahasiswa",
      status: "RUNNING",
      activeJob: { status: "RUNNING", platform: "tiktok" },
      platformProgress: { instagram: 91, tiktok: 40, twitter: 90, news: 5 },
      cycleProgress: { instagram: 30, tiktok: 0, twitter: 0, news: 0 },
      platformIssues: [
        expect.objectContaining({
          platform: "twitter",
          code: "SESSION_REQUIRED",
          dateFrom: "2026-08-24",
          dateTo: "2026-08-25",
        }),
      ],
      resultCount: 226,
      targetPerPlatform: 50,
      totalTarget: 200,
    });
    expect(findJobs.mock.calls[0]?.[0]?.where).not.toHaveProperty("input");
    expect(findJobs.mock.calls[0]?.[0]?.select).not.toHaveProperty("output");
    expect(findJobs.mock.calls[1]?.[0]?.where).toEqual({
      id: { in: ["job-current-completed"] },
    });
  });

  it("merges stored posts and priority state from duplicate keyword aliases", async () => {
    const canonical = {
      id: "keyword-spaced",
      masterTopicId: "topic-1",
      keyword: "Karhutla Riau",
      normalizedKeyword: "karhutla riau",
      relevanceMode: "broad",
      priority: 5,
      platformCursor: 2,
      crawlCount: 4,
      createdAt: new Date("2026-08-24T00:00:00.000Z"),
    };
    const alias = {
      ...canonical,
      id: "keyword-joined",
      keyword: "KarhutlaRiau",
      normalizedKeyword: "karhutlariau",
      platformCursor: 4,
      crawlCount: 8,
      createdAt: new Date("2026-08-23T00:00:00.000Z"),
    };
    const keywordUpdate = jest.fn().mockResolvedValue({});
    const postUpdate = jest.fn().mockResolvedValue({ count: 12 });
    const savePriority = jest.fn().mockResolvedValue({});
    const prisma: Record<string, unknown> = {
      datasetKeyword: {
        findMany: jest.fn().mockResolvedValue([canonical, alias]),
        update: keywordUpdate,
      },
      datasetPost: {
        updateMany: postUpdate,
        count: jest.fn().mockResolvedValue(140),
      },
      engineJob: { findMany: jest.fn().mockResolvedValue([]) },
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue({ value: { ids: [alias.id] } }),
        upsert: savePriority,
      },
    };
    prisma.$transaction = jest.fn(async (callback: (transaction: unknown) => Promise<unknown>) =>
      callback(prisma),
    );
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);

    await expect(service.reconcileKeywordAliases("workspace-1")).resolves.toBe(1);
    expect(postUpdate).toHaveBeenCalledWith({
      where: { workspaceId: "workspace-1", keywordId: alias.id },
      data: { keywordId: canonical.id },
    });
    expect(keywordUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: canonical.id },
        data: expect.objectContaining({
          keyword: "Karhutla Riau",
          normalizedKeyword: "karhutlariau",
          resultCount: 140,
          platformCursor: 4,
          crawlCount: 8,
        }),
      }),
    );
    expect(savePriority).toHaveBeenCalledWith(
      expect.objectContaining({ update: { value: { ids: [canonical.id] } } }),
    );
  });

  it("recovers stale running keywords that no longer have an active engine job", async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      datasetKeyword: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "keyword-stale",
            normalizedKeyword: "demo mahasiswa",
            relevanceMode: "broad",
          },
        ]),
        updateMany,
      },
      scheduler: { findMany: jest.fn().mockResolvedValue([]) },
      datasetAnalysis: { findMany: jest.fn().mockResolvedValue([]) },
      engineJob: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]),
      },
    };
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);

    await expect(service.recoverStaleKeywordStatuses("workspace-1")).resolves.toBe(1);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "keyword-stale",
          status: { in: ["RUNNING", "RETRY"] },
        }),
        data: expect.objectContaining({ status: "WAITING", resultCount: 0 }),
      }),
    );
  });
});
