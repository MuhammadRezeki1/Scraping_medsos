import { automaticCollectorPriority, DatasetService } from "./dataset.service";

describe("DatasetService collector priority scope", () => {
  it("keeps automatic collector work below scheduled missions", () => {
    expect(automaticCollectorPriority(5)).toBe(3);
    expect(automaticCollectorPriority(4)).toBe(3);
    expect(automaticCollectorPriority(2)).toBe(2);
    expect(automaticCollectorPriority(0)).toBe(1);
  });

  it("restricts automatic collection to Search Issue and Schedule Report keywords", async () => {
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
      datasetAnalysis: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { datasetFilter: { kind: "issue", issueKeyword: "Luhut Binsar Panjaitan" } },
          ]),
      },
      scheduler: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ name: "TNI", configuration: { query: "TNI", queries: ["TNI"] } }]),
      },
    };
    const service = new DatasetService(prisma as never, {} as never, {} as never, {} as never);

    await service.runNextKeyword("workspace-1", "user-1");

    expect(findMany.mock.calls[0]?.[0]?.where.normalizedKeyword.in).toEqual([
      "tni",
      "luhut binsar panjaitan",
    ]);
    const where = findMany.mock.calls[1]?.[0]?.where;
    expect(where.id.in).toEqual(["keyword-tni", "keyword-luhut"]);
    expect(where.status.in).toEqual(["WAITING", "RETRY", "COMPLETED"]);
    expect(where.AND[0].OR).toEqual([
      { nextCrawlAt: null },
      { nextCrawlAt: { lte: expect.any(Date) } },
    ]);
  });

  it("recovers stale running keywords that no longer have an active engine job", async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      datasetKeyword: {
        findMany: jest.fn().mockResolvedValue([{ id: "keyword-stale" }]),
        updateMany,
      },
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
