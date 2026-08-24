import { SchedulerRepository } from "./scheduler.repository";

describe("SchedulerRepository", () => {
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
    const findMany = jest.fn(async (input: Record<string, unknown>) => {
      void input;
      return [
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

    expect(findMany.mock.calls[0]?.[0]?.where).not.toHaveProperty("official");
    expect(preview.items.map((item) => item.datasetPostId)).toEqual([
      "instagram-media",
      "instagram-public",
      "news-unclassified",
    ]);
    expect(preview.counts).toEqual({ instagram: 2, news: 1 });
  });
});
