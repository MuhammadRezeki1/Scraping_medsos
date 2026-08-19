import { DatasetKeywordStatus } from "@prisma/client";
import { DatasetService } from "./dataset.service";

describe("DatasetService keyword lifecycle", () => {
  const keyword = {
    id: "keyword-1",
    workspaceId: "workspace-1",
    masterTopicId: "topic-1",
    keyword: "Demo Mahasiswa",
    normalizedKeyword: "demo mahasiswa",
    priority: 5,
    status: DatasetKeywordStatus.RUNNING,
    active: true,
    pausedAt: null,
    pausedBy: null,
    pauseReason: null,
    deletedAt: null,
    deletedBy: null,
    platformCursor: 1,
    crawlCount: 1,
    resultCount: 0,
    retryCount: 0,
    lastCrawlAt: new Date(),
    nextCrawlAt: new Date(),
    errorMessage: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it("persists a pause before cancelling only automatic collector jobs", async () => {
    const paused = {
      ...keyword,
      active: false,
      status: DatasetKeywordStatus.PAUSED,
      pausedAt: new Date(),
    };
    const update = jest.fn().mockResolvedValue(paused);
    const cancel = jest.fn().mockResolvedValue({ status: "CANCELLED" });
    const prisma = {
      datasetKeyword: {
        findFirst: jest.fn().mockResolvedValue(keyword),
        update,
      },
      engineJob: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "collector-job",
            input: { params: { dataset_keyword_id: keyword.id } },
            engine: { platform: "instagram" },
          },
          {
            id: "issue-job",
            input: {
              params: {
                dataset_keyword_id: keyword.id,
                dataset_analysis_id: "analysis-1",
              },
            },
            engine: { platform: "tiktok" },
          },
        ]),
      },
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new DatasetService(
      prisma as never,
      { cancel } as never,
      {} as never,
      {} as never,
      audit as never,
    );

    await expect(service.pauseKeyword("workspace-1", "user-1", keyword.id)).resolves.toMatchObject({
      active: false,
      status: "PAUSED",
      cancelledJobs: 1,
    });

    expect(update).toHaveBeenCalledWith({
      where: { id: keyword.id },
      data: expect.objectContaining({
        active: false,
        status: "PAUSED",
        pausedBy: "user-1",
        pauseReason: "operator",
        nextCrawlAt: null,
      }),
    });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      "instagram",
      "collector-job",
      undefined,
      { force: true },
    );
  });

  it("does not reactivate a paused operational keyword during priority synchronization", async () => {
    const paused = {
      ...keyword,
      active: false,
      status: DatasetKeywordStatus.PAUSED,
      pausedAt: new Date(),
      masterTopic: { name: "Sosial" },
    };
    const update = jest.fn();
    const prisma = {
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue({ value: { ids: [paused.id] } }),
        upsert: jest.fn().mockResolvedValue({}),
      },
      datasetAnalysis: { findMany: jest.fn().mockResolvedValue([]) },
      scheduler: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ name: paused.keyword, configuration: { query: paused.keyword } }]),
      },
      datasetKeyword: {
        findMany: jest.fn().mockResolvedValueOnce([paused]).mockResolvedValueOnce([paused]),
        update,
      },
    };
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);
    const internals = service as unknown as {
      ensureOperationalPriorityKeywords(workspaceId: string): Promise<(typeof paused)[]>;
    };

    await expect(internals.ensureOperationalPriorityKeywords("workspace-1")).resolves.toEqual([
      paused,
    ]);
    expect(update).not.toHaveBeenCalled();
  });

  it("soft-deletes a keyword and cancels its active collector job", async () => {
    const update = jest.fn().mockResolvedValue({ ...keyword, deletedAt: new Date() });
    const cancel = jest.fn().mockResolvedValue({ status: "CANCELLED" });
    const prisma = {
      datasetKeyword: {
        findFirst: jest.fn().mockResolvedValue(keyword),
        update,
      },
      engineJob: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "collector-job",
            input: { params: { dataset_keyword_id: keyword.id } },
            engine: { platform: "news" },
          },
        ]),
      },
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue({ value: { ids: [keyword.id] } }),
        upsert: jest.fn().mockResolvedValue({}),
      },
    };
    const service = new DatasetService(
      prisma as never,
      { cancel } as never,
      {} as never,
      {} as never,
    );

    await expect(service.deleteKeyword("workspace-1", "user-1", keyword.id)).resolves.toEqual({
      id: keyword.id,
      deleted: true,
      cancelledJobs: 1,
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: keyword.id },
      data: expect.objectContaining({
        active: false,
        status: "CANCELLED",
        deletedBy: "user-1",
        nextCrawlAt: null,
      }),
    });
    expect(prisma.systemSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { value: { ids: [] } } }),
    );
  });

  it("starts a fresh manual cycle for a completed keyword", async () => {
    const completed = { ...keyword, status: DatasetKeywordStatus.COMPLETED };
    const prisma = {
      datasetKeyword: {
        findFirst: jest.fn().mockResolvedValue(completed),
        update: jest.fn().mockResolvedValue({ ...completed, status: DatasetKeywordStatus.WAITING }),
      },
      engineJob: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);
    const runKeyword = jest.spyOn(service, "runKeyword").mockResolvedValue({ job: {} } as never);

    await service.startKeyword("workspace-1", "user-1", keyword.id);

    expect(runKeyword).toHaveBeenCalledWith("workspace-1", "user-1", keyword.id, {
      forceNewCycle: true,
    });
  });
});
