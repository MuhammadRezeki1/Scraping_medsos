import { QueuePriority, SchedulerStatus, SchedulerTriggerType } from "@prisma/client";
import { SchedulerRepository } from "./scheduler.repository";

describe("SchedulerRepository", () => {
  it("recovers due recurring schedules with failed, null, or stale clock state", async () => {
    const findMany = jest.fn(async () => []);
    const repository = new SchedulerRepository({ scheduler: { findMany } } as never);
    const now = new Date("2026-09-11T05:00:00.000Z");

    await repository.findDue(now);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: { in: [SchedulerStatus.SCHEDULED, SchedulerStatus.FAILED] },
          triggerType: { in: [SchedulerTriggerType.CRON, SchedulerTriggerType.INTERVAL] },
          deletedAt: null,
          OR: [{ nextRunAt: { lte: now } }, { nextRunAt: null }],
        },
      }),
    );
  });

  it("persists the following recurrence in the same transaction as enqueue", async () => {
    const nextRunAt = new Date("2026-09-12T05:00:00.000Z");
    const transaction = {
      schedulerExecution: {
        create: jest.fn(async () => ({ id: "execution-1" })),
      },
      schedulerQueue: {
        create: jest.fn(async () => ({ id: "queue-1" })),
      },
      scheduler: { update: jest.fn(async () => ({})) },
      schedulerHistory: { create: jest.fn(async () => ({})) },
    };
    const prisma = {
      $transaction: jest.fn(async (operation: (tx: typeof transaction) => Promise<unknown>) =>
        operation(transaction),
      ),
    };
    const repository = new SchedulerRepository(prisma as never);

    await repository.enqueue(
      "workspace-1",
      "scheduler-1",
      "investigation-1",
      QueuePriority.NORMAL,
      {},
      "correlation-1",
      nextRunAt,
    );

    expect(transaction.scheduler.update).toHaveBeenCalledWith({
      where: { id: "scheduler-1", workspaceId: "workspace-1" },
      data: {
        status: SchedulerStatus.QUEUED,
        lastRunAt: expect.any(Date),
        nextRunAt,
      },
    });
  });

  it("loads scheduler polling progress without raw engine output", async () => {
    let receivedQuery: Record<string, unknown> | undefined;
    const findMany = jest.fn(async (query: Record<string, unknown>) => {
      receivedQuery = query;
      return [
        {
          id: "scheduler-1",
          executions: [
            {
              id: "execution-1",
              engineJobs: [
                {
                  status: "RUNNING",
                  input: {},
                  engine: { platform: "instagram", name: "Instagram" },
                },
              ],
            },
          ],
        },
      ];
    });
    const repository = new SchedulerRepository({ scheduler: { findMany } } as never);

    const schedulers = await repository.list("workspace-1");

    const include = receivedQuery?.include as {
      executions?: { include?: { engineJobs?: { select?: Record<string, unknown> } } };
    };
    expect(include.executions?.include?.engineJobs?.select).not.toHaveProperty("output");
    expect(schedulers[0]?.executions[0]?.engineJobs[0]).toMatchObject({ output: null });
  });

  it("checks execution cancellation using status-only projection", async () => {
    const findFirst = jest.fn(async () => ({ id: "execution-1", status: "RUNNING" }));
    const repository = new SchedulerRepository({ schedulerExecution: { findFirst } } as never);

    await repository.findExecutionStatus("workspace-1", "execution-1");

    expect(findFirst).toHaveBeenCalledWith({
      where: { id: "execution-1", workspaceId: "workspace-1" },
      select: { id: true, status: true },
    });
  });

  it("filters execution reports in PostgreSQL instead of loading workspace report bodies", async () => {
    const findMany = jest.fn(async () => []);
    const repository = new SchedulerRepository({ report: { findMany } } as never);

    await repository.dailyReportsForExecution("workspace-1", "execution-1");

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: "workspace-1",
          deletedAt: null,
          AND: [
            { content: { path: ["scraping", "source"], equals: "scheduler" } },
            {
              content: {
                path: ["scraping", "schedulerExecutionId"],
                equals: "execution-1",
              },
            },
          ],
        },
        take: 20,
      }),
    );
  });

  it("loads cover reports only for the requested schedule executions", async () => {
    const findMany = jest.fn(async () => []);
    const repository = new SchedulerRepository({ report: { findMany } } as never);

    await repository.dailyReportsForExecutions("workspace-1", ["execution-1", "execution-2"]);

    expect(findMany).toHaveBeenCalledWith({
      where: {
        workspaceId: "workspace-1",
        deletedAt: null,
        AND: [
          { content: { path: ["scraping", "source"], equals: "scheduler" } },
          {
            OR: ["execution-1", "execution-2"].map((executionId) => ({
              content: {
                path: ["scraping", "schedulerExecutionId"],
                equals: executionId,
              },
            })),
          },
        ],
      },
      select: { content: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
    });
  });

  it("omits raw engine output when a persisted report can serve execution evidence", async () => {
    let receivedQuery: Record<string, unknown> | undefined;
    const findFirst = jest.fn(async (query: Record<string, unknown>) => {
      receivedQuery = query;
      return {
        id: "execution-1",
        engineJobs: [{ id: "job-1", input: {}, engine: { platform: "news", name: "News" } }],
      };
    });
    const repository = new SchedulerRepository({ schedulerExecution: { findFirst } } as never);

    const execution = await repository.executionDetail(
      "workspace-1",
      "scheduler-1",
      "execution-1",
      false,
    );

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          engineJobs: expect.objectContaining({
            select: expect.objectContaining({ input: true, engine: expect.any(Object) }),
          }),
        },
      }),
    );
    const include = receivedQuery?.include as {
      engineJobs?: { select?: Record<string, unknown> };
    };
    expect(include.engineJobs?.select).not.toHaveProperty("output");
    expect(execution?.engineJobs[0]).toMatchObject({ id: "job-1", output: null });
  });

  it("loads execution history metadata without raw engine output", async () => {
    let receivedQuery: Record<string, unknown> | undefined;
    const findMany = jest.fn(async (query: Record<string, unknown>) => {
      receivedQuery = query;
      return [
        {
          id: "execution-1",
          engineJobs: [
            { id: "job-1", input: {}, engine: { platform: "instagram", name: "Instagram" } },
          ],
        },
      ];
    });
    const repository = new SchedulerRepository({ schedulerExecution: { findMany } } as never);

    const executions = await repository.executions("workspace-1", "scheduler-1");

    const select = receivedQuery?.select as {
      engineJobs?: { select?: Record<string, unknown> };
    };
    expect(select.engineJobs?.select).not.toHaveProperty("output");
    expect(executions[0]?.engineJobs[0]).toMatchObject({ id: "job-1", output: null });
  });

  it("loads an archived scheduler only through the read-specific lookup", async () => {
    const findFirst = jest.fn(async () => ({ id: "scheduler-archived" }));
    const repository = new SchedulerRepository({ scheduler: { findFirst } } as never);

    await repository.findByIdIncludingDeleted("workspace-1", "scheduler-archived");
    await repository.findIdentityIncludingDeleted("workspace-1", "scheduler-archived");

    expect(findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { id: "scheduler-archived", workspaceId: "workspace-1" },
      }),
    );
    expect(findFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { id: "scheduler-archived", workspaceId: "workspace-1" },
        select: expect.objectContaining({ deletedAt: true }),
      }),
    );
  });

  it("includes publisher and public accounts in a broad Dataset Center preview", async () => {
    const records = [
      {
        id: "instagram-media",
        platform: "instagram",
        official: true,
        sourceUrl: "https://instagram.com/p/media",
        thumbnailUrl: null,
        authorDisplayName: "Kompas.com",
        authorUsername: "kompascom",
        text: "Karhutla kembali dibahas hari ini",
        postedAt: new Date("2026-08-24T05:00:00.000Z"),
        likeCount: 20n,
        commentCount: 2n,
        viewCount: 100n,
        shareCount: 1n,
        keyword: { keyword: "Karhutla" },
        masterTopic: { name: "Karhutla" },
      },
      {
        id: "instagram-public",
        platform: "instagram",
        official: false,
        sourceUrl: "https://instagram.com/p/public",
        thumbnailUrl: null,
        authorDisplayName: "Warga Riau",
        authorUsername: "warga_riau",
        text: "Karhutla terlihat dari permukiman",
        postedAt: new Date("2026-08-24T06:00:00.000Z"),
        likeCount: 0n,
        commentCount: 0n,
        viewCount: 0n,
        shareCount: 0n,
        keyword: { keyword: "Karhutla" },
        masterTopic: { name: "Karhutla" },
      },
      {
        id: "news-unclassified",
        platform: "news",
        official: false,
        sourceUrl: "https://example.com/karhutla",
        thumbnailUrl: null,
        authorDisplayName: "Portal Daerah",
        authorUsername: "portal-daerah",
        text: "Berita Karhutla Riau hari ini",
        postedAt: new Date("2026-08-24T07:00:00.000Z"),
        likeCount: 0n,
        commentCount: 0n,
        viewCount: 0n,
        shareCount: 0n,
        keyword: { keyword: "Karhutla" },
        masterTopic: { name: "Karhutla" },
      },
    ];
    const findMany = jest.fn(async (input: Record<string, unknown>) => {
      const where = input.where as { platform?: string };
      return records.filter((record) => record.platform === where.platform);
    });
    const repository = new SchedulerRepository({ datasetPost: { findMany } } as never);

    const preview = await repository.datasetPreviewForSchedule("workspace-1", {
      queries: ["Karhutla"],
      platforms: ["instagram", "news"],
      dateFrom: "2026-08-24",
      dateTo: "2026-08-24",
      limitPerPlatform: 10,
      relevanceMode: "broad",
    });

    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[0]?.[0]?.where).not.toHaveProperty("official");
    expect(findMany.mock.calls[1]?.[0]?.where).not.toHaveProperty("official");
    expect(preview.items.map((item) => item.datasetPostId)).toEqual([
      "instagram-media",
      "instagram-public",
      "news-unclassified",
    ]);
    expect(preview.counts).toEqual({ instagram: 2, news: 1 });
  });

  it("keeps master-topic labels out of scheduler query matching", async () => {
    const findMany = jest.fn(async (input: Record<string, unknown>) => {
      void input;
      return [
        {
          id: "unrelated-post",
          platform: "twitter",
          official: true,
          sourceUrl: "https://x.com/example/status/1",
          thumbnailUrl: null,
          authorDisplayName: "Example",
          authorUsername: "example",
          text: "Agenda ekonomi daerah dibahas hari ini",
          postedAt: new Date("2026-08-27T05:00:00.000Z"),
          likeCount: 1n,
          commentCount: 0n,
          viewCount: 10n,
          shareCount: 0n,
          keyword: { keyword: "ekonomi" },
          masterTopic: { name: "Budi Arie" },
        },
      ];
    });
    const repository = new SchedulerRepository({ datasetPost: { findMany } } as never);

    const preview = await repository.datasetPreviewForSchedule("workspace-1", {
      queries: ["Budi Arie"],
      platforms: ["twitter"],
      dateFrom: "2026-08-25",
      dateTo: "2026-08-27",
      limitPerPlatform: 20,
      queryMode: "all_terms",
      relevanceMode: "strict",
    });

    expect(preview.total).toBe(0);
    expect(JSON.stringify(findMany.mock.calls[0]?.[0]?.where)).not.toContain("masterTopic");
  });

  it("applies engagement thresholds only to the schedule preview", async () => {
    const findMany = jest.fn(async () => [
      {
        id: "low-engagement",
        platform: "instagram",
        official: false,
        sourceUrl: "https://instagram.com/p/low",
        thumbnailUrl: null,
        authorDisplayName: "Warga",
        authorUsername: "warga",
        text: "Jokowi dibahas hari ini",
        postedAt: new Date("2026-08-24T05:00:00.000Z"),
        likeCount: 4n,
        commentCount: 1n,
        viewCount: 10n,
        shareCount: 0n,
        keyword: { keyword: "Jokowi" },
        masterTopic: { name: "Politik" },
      },
      {
        id: "high-engagement",
        platform: "instagram",
        official: false,
        sourceUrl: "https://instagram.com/p/high",
        thumbnailUrl: null,
        authorDisplayName: "Media",
        authorUsername: "media",
        text: "Jokowi dibahas hari ini",
        postedAt: new Date("2026-08-24T06:00:00.000Z"),
        likeCount: 40n,
        commentCount: 10n,
        viewCount: 100n,
        shareCount: 2n,
        keyword: { keyword: "Jokowi" },
        masterTopic: { name: "Politik" },
      },
      {
        id: "likes-only",
        platform: "instagram",
        official: false,
        sourceUrl: "https://instagram.com/p/likes-only",
        thumbnailUrl: null,
        authorDisplayName: "Kreator",
        authorUsername: "kreator",
        text: "Jokowi dibahas hari ini",
        postedAt: new Date("2026-08-24T05:30:00.000Z"),
        likeCount: 25n,
        commentCount: 0n,
        viewCount: 80n,
        shareCount: 1n,
        keyword: { keyword: "Jokowi" },
        masterTopic: { name: "Politik" },
      },
    ]);
    const repository = new SchedulerRepository({ datasetPost: { findMany } } as never);
    const preview = await repository.datasetPreviewForSchedule("workspace-1", {
      queries: ["Jokowi"],
      platforms: ["instagram"],
      limitPerPlatform: 30,
      relevanceMode: "broad",
      displayFilters: { instagram: { minLikes: 20, minComments: 5 } },
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            { OR: [{ likeCount: { gte: 20 } }, { commentCount: { gte: 5 } }] },
          ]),
        }),
      }),
    );
    expect(preview.items.map((item) => item.datasetPostId)).toEqual([
      "high-engagement",
      "likes-only",
    ]);
  });

  it("orders relevant Instagram preview results by direct engagement and uses views as tie-breaker", async () => {
    const post = (
      id: string,
      metrics: { likes?: bigint; comments?: bigint; shares?: bigint; views?: bigint },
    ) => ({
      id,
      platform: "instagram",
      official: false,
      sourceUrl: `https://instagram.com/p/${id}`,
      thumbnailUrl: null,
      authorDisplayName: id,
      authorUsername: id,
      text: "Prabowo membahas agenda pemerintahan",
      postedAt: new Date("2026-09-02T05:00:00.000Z"),
      likeCount: metrics.likes ?? 0n,
      commentCount: metrics.comments ?? 0n,
      viewCount: metrics.views ?? 0n,
      shareCount: metrics.shares ?? 0n,
      keyword: { keyword: "Prabowo" },
      masterTopic: { name: "Politik" },
    });
    const findMany = jest.fn(async () => [
      post("views-only", { views: 1_000_000n }),
      post("comments", { comments: 500n, views: 100n }),
      post("mixed", { likes: 400n, shares: 100n, views: 1_000n }),
    ]);
    const repository = new SchedulerRepository({ datasetPost: { findMany } } as never);

    const preview = await repository.datasetPreviewForSchedule("workspace-1", {
      queries: ["Prabowo"],
      platforms: ["instagram"],
      limitPerPlatform: 2,
      relevanceMode: "broad",
    });

    expect(preview.items.map((item) => item.datasetPostId)).toEqual(["mixed", "comments"]);
  });

  it("backfills duplicate multi-query preview winners with zero-engagement matches", async () => {
    const record = (id: string, text: string, engagement: bigint) => ({
      id,
      platform: "instagram",
      official: false,
      sourceUrl: `https://instagram.com/p/${id}`,
      thumbnailUrl: null,
      authorDisplayName: id,
      authorUsername: id,
      text,
      postedAt: new Date("2026-09-02T05:00:00.000Z"),
      likeCount: engagement,
      commentCount: engagement,
      viewCount: engagement,
      shareCount: 0n,
      keyword: { keyword: text },
      masterTopic: { name: "Politik" },
    });
    const findMany = jest.fn(async () => [
      record("shared-1", "Prabowo membahas RUU Perampasan Aset", 10_000n),
      record("shared-2", "Prabowo mendukung RUU Perampasan Aset", 9_000n),
      record("low-1", "Prabowo menyampaikan agenda pemerintahan", 0n),
      record("low-2", "Prabowo menghadiri kegiatan publik", 0n),
    ]);
    const repository = new SchedulerRepository({ datasetPost: { findMany } } as never);

    const preview = await repository.datasetPreviewForSchedule("workspace-1", {
      queries: ["RUU Perampasan Aset", "Prabowo"],
      platforms: ["instagram"],
      limitPerPlatform: 2,
      queryMode: "separate",
      relevanceMode: "broad",
    });

    expect(preview.items).toHaveLength(4);
    expect(preview.items.filter((item) => item.likesCount === 0)).toHaveLength(2);
  });
});
