import { DatasetKeywordStatus } from "@prisma/client";
import { DatasetService } from "./dataset.service";

const ENGINE_DATE_BOUND_KEYS = [
  "date_from",
  "date_to",
  "dateFrom",
  "dateTo",
  "lookback_days",
  "lookbackDays",
  "days",
  "since",
  "until",
  "watermark_from",
  "watermarkFrom",
  "start_date",
  "end_date",
  "startDate",
  "endDate",
];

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

  it("uses scheduler AND semantics for a Dataset Queue TikTok keyword", async () => {
    const crawl = jest.fn().mockResolvedValue({ jobId: "job-tiktok-1", status: "queued" });
    const keyword = {
      id: "keyword-1",
      workspaceId: "workspace-1",
      masterTopicId: "topic-1",
      masterTopic: { name: "Energi" },
      keyword: "Pertamina",
      normalizedKeyword: "pertamina",
      queryMode: "all_terms",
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
        actor: "keyword_search",
        params: expect.objectContaining({
          max_posts: 25,
          session_concurrency: 3,
          use_all_sessions: true,
          discovery_candidate_limit: 25,
          relevance_mode: "broad",
          query_mode: "all_terms",
          keyword: "Pertamina",
          media_only: false,
          dataset_require_all_terms: true,
          tiktok_tiered_keyword_variants: true,
          tiktok_tiered_keyword_variant_round: 0,
        }),
      }),
    );
    const params = crawl.mock.calls[0]?.[3]?.params as Record<string, unknown>;
    expect(params).not.toHaveProperty("official_media_accounts");
    expect(params).not.toHaveProperty("expanded_terms");
  });

  it.each(["instagram", "tiktok"] as const)(
    "searches AND Karhutla Riau on %s and requires both concepts",
    async (platform) => {
      const crawl = jest.fn().mockResolvedValue({ jobId: `job-${platform}`, status: "queued" });
      const keyword = {
        id: `keyword-${platform}`,
        workspaceId: "workspace-1",
        masterTopicId: "topic-1",
        masterTopic: { name: "Lingkungan" },
        keyword: "Karhutla Riau",
        normalizedKeyword: "karhutla riau",
        queryMode: "all_terms",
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
          lookbackDays: 2,
        }),
        collectorInvestigation: jest.fn().mockResolvedValue({ id: "investigation-1" }),
      });

      await service.runKeyword("workspace-1", "user-1", keyword.id, {
        platform,
        task: {
          platform,
          mode: "SCHEDULE_REFRESH",
          dateFrom: "2026-08-24",
          dateTo: "2026-08-25",
          cycle: "2026-08-25",
          operationKey: `strict-${platform}`,
          round: 1,
          requested: 50,
          priority: 5,
        } as never,
      });

      expect(crawl).toHaveBeenCalledWith(
        "workspace-1",
        "user-1",
        platform,
        expect.objectContaining({
          actor: "keyword_search",
          params: expect.objectContaining({
            keyword: "Karhutla Riau",
            query_mode: "all_terms",
            relevance_mode: "broad",
            collection_window: "all_available",
            required_term_groups: [
              [
                "karhutla",
                "kebakaran hutan dan lahan",
                "kebakaran hutan",
                "kebakaran lahan",
                "titik api",
              ],
              [
                "riau",
                "pekanbaru",
                "dumai",
                "bengkalis",
                "kampar",
                "pelalawan",
                "siak",
                "rokan hilir",
              ],
            ],
            excluded_terms: ["kepulauan riau", "kepri", "batam"],
            dataset_context_terms: expect.arrayContaining([
              "riau",
              "pekanbaru",
              "kampar",
              "pelalawan",
            ]),
            dataset_conflicting_context_terms: expect.arrayContaining([
              "kalimantan",
              "sumatera selatan",
              "jambi",
              "kepulauan riau",
            ]),
            dataset_require_all_terms: true,
            media_only: false,
            session_concurrency: platform === "instagram" ? 2 : 3,
            use_all_sessions: platform !== "instagram",
          }),
        }),
      );
      const params = crawl.mock.calls[0]?.[3]?.params as Record<string, unknown>;
      for (const key of ENGINE_DATE_BOUND_KEYS) expect(params).not.toHaveProperty(key);
    },
  );

  it.each([
    ["instagram", "keyword_search", "max_posts"],
    ["twitter", "twitter_search_tweets", "limit"],
  ] as const)(
    "routes Single automatic %s collection through an unfiltered harvest batch",
    async (platform, actor, providerLimitKey) => {
      const crawl = jest.fn().mockResolvedValue({ jobId: `job-${platform}`, status: "queued" });
      const keyword = {
        id: "keyword-general",
        workspaceId: "workspace-1",
        masterTopicId: "topic-1",
        masterTopic: { name: "Lingkungan" },
        keyword: "Karhutla Riau",
        normalizedKeyword: "karhutla riau",
        queryMode: "single",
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
            query_mode: "single",
            collection_window: "all_available",
            media_only: false,
            preserve_unfiltered: true,
            dataset_require_all_terms: false,
            required_term_groups: [["karhutla riau"]],
            excluded_terms: ["kepulauan riau", "kepri", "batam"],
            dataset_context_terms: expect.arrayContaining(["riau", "pekanbaru", "kampar"]),
            dataset_conflicting_context_terms: expect.arrayContaining([
              "kalimantan",
              "sumatera selatan",
              "jambi",
            ]),
          }),
        }),
      );
      const params = crawl.mock.calls[0]?.[3]?.params as Record<string, unknown>;
      for (const key of ENGINE_DATE_BOUND_KEYS) expect(params).not.toHaveProperty(key);
    },
  );

  it("dispatches official corpus collection without a provider date boundary", async () => {
    const crawl = jest.fn().mockResolvedValue({ jobId: "corpus-job", status: "queued" });
    const service = new DatasetService(
      {} as never,
      { crawl } as never,
      {} as never,
      {} as never,
    ) as DatasetService & Record<string, unknown>;
    Object.assign(service, {
      collectorInvestigation: jest.fn().mockResolvedValue({ id: "investigation-1" }),
    });

    await service.runCorpusSource("workspace-1", "user-1", "news", {
      name: "Kompas",
      newsDomain: "kompas.com",
      instagram: "kompascom",
      tiktok: "kompascom",
      twitter: "kompascom",
    } as never);

    const params = crawl.mock.calls[0]?.[3]?.params as Record<string, unknown>;
    expect(params).toEqual(
      expect.objectContaining({
        collection_window: "all_available",
        preserve_unfiltered: true,
      }),
    );
    for (const key of ENGINE_DATE_BOUND_KEYS) expect(params).not.toHaveProperty(key);
  });

  it("honors a fresh manual cycle even when no platform is explicitly supplied", async () => {
    const crawl = jest.fn().mockResolvedValue({ jobId: "manual-job", status: "queued" });
    const keyword = {
      id: "keyword-manual",
      workspaceId: "workspace-1",
      masterTopicId: "topic-1",
      masterTopic: { name: "Lingkungan" },
      keyword: "Karhutla Riau",
      normalizedKeyword: "karhutla riau",
      relevanceMode: "broad",
      priority: 5,
      platformCursor: 2,
      crawlCount: 4,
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
    const defaultTask = jest.fn().mockResolvedValue({
      platform: "twitter",
      mode: "TODAY_INCREMENTAL",
      dateFrom: "2026-08-25",
      dateTo: "2026-08-25",
      cycle: "2026-08-25T12-manual-test",
      operationKey: "manual-twitter",
      round: 1,
      requested: 50,
      priority: 3,
      watermark: null,
    });
    const automaticTask = jest.fn();
    Object.assign(service, {
      operationalKeywordCollectionSpec: jest.fn().mockResolvedValue({ relevanceMode: "broad" }),
      collectorInvestigation: jest.fn().mockResolvedValue({ id: "investigation-1" }),
      collectorSearchTerms: jest.fn().mockReturnValue(["karhutla riau"]),
      defaultKeywordCrawlTask: defaultTask,
      planKeywordCrawlTask: automaticTask,
    });

    await service.runKeyword("workspace-1", "user-1", keyword.id, { forceNewCycle: true });

    expect(defaultTask).toHaveBeenCalledWith("workspace-1", keyword, "twitter", {
      forceNewCycle: true,
    });
    expect(automaticTask).not.toHaveBeenCalled();
    expect(crawl).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      "twitter",
      expect.objectContaining({
        params: expect.objectContaining({ dataset_cycle_day: expect.stringContaining("manual") }),
      }),
    );
  });
});
