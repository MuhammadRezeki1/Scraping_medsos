import { DatasetKeywordStatus } from "@prisma/client";
import { DatasetService } from "./dataset.service";

describe("DatasetService keyword dispatch", () => {
  it("atomically prevents two workers from dispatching the same keyword operation", async () => {
    const crawl = jest.fn();
    const keyword = {
      id: "keyword-race",
      workspaceId: "workspace-1",
      masterTopicId: "topic-1",
      masterTopic: { name: "Karhutla" },
      keyword: "karhutla riau",
      normalizedKeyword: "karhutla riau",
      relevanceMode: "broad",
      priority: 5,
      platformCursor: 0,
      status: DatasetKeywordStatus.WAITING,
      active: true,
      pausedAt: null,
      deletedAt: null,
    };
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const prisma = {
      datasetKeyword: { findFirst: jest.fn().mockResolvedValue(keyword), updateMany },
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
        relevanceMode: "broad",
        targetPerPlatform: 50,
        lookbackDays: 7,
      }),
      collectorInvestigation: jest.fn().mockResolvedValue({ id: "investigation-1" }),
    });

    await expect(
      service.runKeyword("workspace-1", "user-1", keyword.id, {
        task: {
          platform: "instagram",
          mode: "TODAY_INITIAL",
          dateFrom: "2026-08-24",
          dateTo: "2026-08-24",
          cycle: "2026-08-24",
          operationKey: "TODAY_INITIAL:instagram:2026-08-24:2026-08-24:bootstrap-today",
          round: 1,
          requested: 50,
          priority: 5,
        } as never,
      }),
    ).rejects.toThrow("Keyword sudah diklaim worker lain");

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: {
            in: [
              DatasetKeywordStatus.WAITING,
              DatasetKeywordStatus.RETRY,
              DatasetKeywordStatus.COMPLETED,
            ],
          },
        }),
      }),
    );
    expect(crawl).not.toHaveBeenCalled();
  });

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

  it.each([
    ["instagram", "keyword_search", "max_posts"],
    ["twitter", "twitter_search_tweets", "limit"],
  ] as const)(
    "routes broad automatic %s collection through an unfiltered harvest batch",
    async (platform, actor, providerLimitKey) => {
      const crawl = jest.fn().mockResolvedValue({ jobId: `job-${platform}`, status: "queued" });
      const keyword = {
        id: "keyword-general",
        workspaceId: "workspace-1",
        masterTopicId: "topic-1",
        masterTopic: { name: "Lingkungan" },
        keyword: "Karhutla Riau",
        normalizedKeyword: "karhutla riau",
        relevanceMode: "broad",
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
          relevanceMode: "broad",
          targetPerPlatform: 10,
          lookbackDays: 7,
        }),
        keywordCycleKey: jest.fn().mockResolvedValue("2026-08-23T00"),
        keywordCycleState: jest.fn().mockResolvedValue({
          progress: { instagram: 0, tiktok: 0, twitter: 0, news: 0 },
          complete: false,
          jobCount: 0,
        }),
        collectorInvestigation: jest.fn().mockResolvedValue({ id: "investigation-1" }),
        collectorSearchTerms: jest.fn().mockReturnValue(["karhutla", "lingkungan"]),
      });

      await service.runKeyword("workspace-1", "user-1", keyword.id, { platform });

      expect(crawl).toHaveBeenCalledWith(
        "workspace-1",
        "user-1",
        platform,
        expect.objectContaining({
          actor,
          params: expect.objectContaining({
            [providerLimitKey]: 50,
            asre_requested_output: 50,
            asre_initial_pool_size: 50,
            asre_candidate_pool_limit: 50,
            asre_candidate_pool_round: 1,
            relevance_mode: "broad",
            media_only: false,
            preserve_unfiltered: true,
            dataset_require_all_terms: true,
            required_term_groups:
              platform === "twitter"
                ? [
                    ["karhutla", "kebakaran hutan dan lahan", "kebakaran hutan", "kebakaran lahan"],
                    ["riau"],
                  ]
                : [["karhutla"], ["riau"]],
          }),
        }),
      );
    },
  );
});
