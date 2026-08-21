import { DatasetKeywordStatus } from "@prisma/client";
import { DatasetService } from "./dataset.service";

describe("DatasetService keyword dispatch", () => {
  it("keeps strict TikTok discovery at the requested official-media target", async () => {
    const crawl = jest.fn().mockResolvedValue({ jobId: "job-tiktok-1", status: "queued" });
    const keyword = {
      id: "keyword-1",
      workspaceId: "workspace-1",
      masterTopicId: "topic-1",
      masterTopic: { name: "Energi" },
      keyword: "Pertamina",
      normalizedKeyword: "pertamina",
      relevanceMode: "strict",
      priority: 5,
      platformCursor: 0,
      status: DatasetKeywordStatus.WAITING,
      active: true,
      pausedAt: null,
      deletedAt: null,
    };
    const prisma = {
      datasetKeyword: {
        findFirst: jest.fn().mockResolvedValue(keyword),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      engineJob: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new DatasetService(
      prisma as never,
      { crawl } as never,
      {} as never,
      {} as never,
    ) as DatasetService & Record<string, unknown>;
    Object.assign(service, {
      operationalKeywordCollectionSpec: jest.fn().mockResolvedValue({
        relevanceMode: "strict",
        targetPerPlatform: 50,
        lookbackDays: 30,
      }),
      keywordCycleKey: jest.fn().mockResolvedValue("2026-08-21T16"),
      keywordCycleState: jest.fn().mockResolvedValue({
        progress: { instagram: 5, tiktok: 0, twitter: 0, news: 11 },
        complete: false,
        jobCount: 3,
      }),
      collectorInvestigation: jest.fn().mockResolvedValue({ id: "investigation-1" }),
      collectorSearchTerms: jest.fn().mockReturnValue(["pertamina", "energi"]),
    });

    await service.runKeyword("workspace-1", "user-1", keyword.id, { platform: "tiktok" });

    expect(crawl).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      "tiktok",
      expect.objectContaining({
        params: expect.objectContaining({
          max_posts: 50,
          discovery_candidate_limit: 50,
          relevance_mode: "strict",
          media_only: true,
          official_media_accounts: expect.arrayContaining(["detikcom", "kompascom", "antaranews"]),
        }),
      }),
    );
  });
});
