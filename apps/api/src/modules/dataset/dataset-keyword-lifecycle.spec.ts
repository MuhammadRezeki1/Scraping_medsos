import { ConflictException } from "@nestjs/common";
import { DatasetKeywordStatus } from "@prisma/client";
import { DatasetService } from "./dataset.service";

describe("DatasetService keyword lifecycle", () => {
  const keyword = {
    id: "keyword-1",
    workspaceId: "workspace-1",
    masterTopicId: "topic-1",
    keyword: "Demo Mahasiswa",
    normalizedKeyword: "demo mahasiswa",
    relevanceMode: "broad",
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

  it("does not use a generic master topic as a collector search lane", () => {
    const service = new DatasetService({} as never, {} as never, {} as never, {} as never);
    const internals = service as unknown as {
      collectorSearchTerms(keyword: string): string[];
    };

    expect(internals.collectorSearchTerms("jhonlin")).toEqual(["jhonlin"]);
    expect(internals.collectorSearchTerms("Demonstrasi Jakarta")).toEqual([
      "Demonstrasi Jakarta",
      "demonstrasi",
      "jakarta",
    ]);
  });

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
            id: "keyword-job",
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

  it("starts a fresh manual cycle regardless of the persisted keyword status", async () => {
    const completed = { ...keyword, status: DatasetKeywordStatus.WAITING };
    const saveState = jest.fn().mockResolvedValue({});
    const prisma = {
      datasetKeyword: {
        findFirst: jest.fn().mockResolvedValue(completed),
        update: jest.fn().mockResolvedValue({ ...completed, status: DatasetKeywordStatus.WAITING }),
      },
      engineJob: { findMany: jest.fn().mockResolvedValue([]) },
      datasetPost: { count: jest.fn().mockResolvedValue(1) },
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue({
          value: {
            lifecycle: "ACTIVE",
            scheduleUrgent: false,
            requestedAt: null,
            bootstrapCompletedAt: new Date().toISOString(),
          },
        }),
        upsert: saveState,
      },
    };
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);
    const runKeyword = jest.spyOn(service, "runKeyword").mockResolvedValue({ job: {} } as never);

    await service.startKeyword("workspace-1", "user-1", keyword.id);

    expect(runKeyword).toHaveBeenCalledTimes(4);
    for (const platform of ["instagram", "tiktok", "twitter", "news"]) {
      expect(runKeyword).toHaveBeenCalledWith("workspace-1", "user-1", keyword.id, {
        forceNewCycle: true,
        platform,
        allowConcurrent: true,
      });
    }
    expect(saveState).toHaveBeenCalledWith(
      expect.objectContaining({
        update: {
          value: expect.objectContaining({
            scheduleUrgent: true,
            requestedAt: expect.any(String),
            manualCycle: expect.stringMatching(/^manual-\d{4}-\d{2}-\d{2}-/),
            manualDateFrom: expect.any(String),
            manualDateTo: expect.any(String),
          }),
        },
      }),
    );
  });

  it("rejects a source-filter change while a collector job is active", async () => {
    const prisma = {
      datasetKeyword: {
        findFirst: jest.fn().mockResolvedValueOnce(keyword).mockResolvedValueOnce(null),
      },
      engineJob: {
        findFirst: jest.fn().mockResolvedValue({ id: "collector-job" }),
      },
    };
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);

    await expect(
      service.updateKeyword("workspace-1", keyword.id, { relevanceMode: "strict" }, "user-1"),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.engineJob.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: "workspace-1",
          input: { path: ["params", "dataset_keyword_id"], equals: keyword.id },
        }),
      }),
    );
  });

  it("uses the keyword source filter when no scheduler configuration matches", async () => {
    const prisma = {
      scheduler: { findMany: jest.fn().mockResolvedValue([]) },
      datasetAnalysis: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);
    const internals = service as unknown as {
      operationalKeywordCollectionSpec(
        workspaceId: string,
        normalizedKeyword: string,
        relevanceMode: string | null,
      ): Promise<{ relevanceMode: "strict" | "broad"; targetPerPlatform: number }>;
    };

    await expect(
      internals.operationalKeywordCollectionSpec("workspace-1", "pertamina", "strict"),
    ).resolves.toMatchObject({ relevanceMode: "strict", targetPerPlatform: 50 });
  });

  it("keeps the stored keyword filter authoritative when a scheduler also matches", async () => {
    const prisma = {
      scheduler: {
        findMany: jest.fn().mockResolvedValue([
          {
            name: "Pertamina",
            configuration: {
              queries: ["Pertamina"],
              relevanceMode: "strict",
              targetPerPlatform: 10,
              lookbackDays: 7,
            },
          },
        ]),
      },
      datasetAnalysis: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);
    const internals = service as unknown as {
      operationalKeywordCollectionSpec(
        workspaceId: string,
        normalizedKeyword: string,
        relevanceMode: string | null,
      ): Promise<{
        relevanceMode: "strict" | "broad";
        targetPerPlatform: number;
        lookbackDays: number;
      }>;
    };

    await expect(
      internals.operationalKeywordCollectionSpec("workspace-1", "pertamina", "broad"),
    ).resolves.toEqual({ relevanceMode: "broad", targetPerPlatform: 10, lookbackDays: 7 });
  });

  it("isolates keyword-cycle progress by the effective source filter", async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { engineJob: { findMany } };
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);
    const internals = service as unknown as {
      keywordCycleState(
        workspaceId: string,
        keywordId: string,
        cycleDay: string,
        relevanceMode: "strict" | "broad",
      ): Promise<unknown>;
    };

    await internals.keywordCycleState("workspace-1", keyword.id, "2026-08-21T16", "strict");

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            { input: { path: ["params", "dataset_keyword_id"], equals: keyword.id } },
            { input: { path: ["params", "dataset_cycle_day"], equals: "2026-08-21T16" } },
            { input: { path: ["params", "relevance_mode"], equals: "strict" } },
          ]),
        }),
      }),
    );
  });
});
