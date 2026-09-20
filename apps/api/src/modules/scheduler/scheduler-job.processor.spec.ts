import { JobStatus } from "@prisma/client";
import {
  adaptiveGeneralCandidatePoolLimit,
  instagramGeneralCandidatePoolLimit,
  schedulerAdaptiveRecoveryRounds,
  schedulerCandidatePoolLimit,
  schedulerInterKeywordCooldownMs,
  schedulerInlineRetryDelayMs,
  schedulerRequiresInterKeywordCooldown,
  commentFailureStopsPlatform,
  SCHEDULER_UNIQUE_CANDIDATE_TARGET,
  SchedulerJobProcessor,
  twitterGeneralCandidatePoolLimit,
  twitterGeneralExpansionDecision,
  twitterGeneralQualityBufferTarget,
  type SchedulerQueueMessage,
} from "./scheduler-job.processor";

const message: SchedulerQueueMessage = {
  schedulerId: "scheduler-1",
  workspaceId: "workspace-1",
  investigationId: "investigation-1",
  userId: "user-1",
  executionId: "execution-1",
  queueId: "queue-1",
  recurring: false,
  maxRetries: 1,
  retryDelaySeconds: 1,
  configuration: {
    type: "engine_actor_group",
    tasks: [
      {
        type: "engine_actor",
        platform: "tiktok",
        actor: "hashtag_search",
        mode: "async",
        params: { hashtag: "prabowo", max_posts: 5 },
      },
    ],
  },
  queuedAt: new Date().toISOString(),
};

describe("SchedulerJobProcessor", () => {
  it("uses fixed recovery budgets for new and existing keywords", () => {
    expect(schedulerAdaptiveRecoveryRounds(false)).toBe(2);
    expect(schedulerAdaptiveRecoveryRounds(true)).toBe(1);
  });

  it("caps the configured displayed comments per post at 100", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const scheduledTopCommentsLimit = (
      processor as unknown as {
        scheduledTopCommentsLimit(value: SchedulerQueueMessage): number;
      }
    ).scheduledTopCommentsLimit.bind(processor);

    expect(
      scheduledTopCommentsLimit({
        ...message,
        configuration: { ...message.configuration, topCommentsLimit: 50 },
      }),
    ).toBe(50);
    expect(
      scheduledTopCommentsLimit({
        ...message,
        configuration: { ...message.configuration, topCommentsLimit: 500 },
      }),
    ).toBe(100);
  });

  it("keeps short retries automatic without blocking the scheduler for a day", () => {
    expect(schedulerInlineRetryDelayMs(60_000, 96_000)).toBe(96_000);
    expect(schedulerInlineRetryDelayMs(120_000, 0)).toBe(120_000);
    expect(schedulerInlineRetryDelayMs(120_000, 86_400_000)).toBeNull();
  });

  it("randomizes separate-keyword cooldown inclusively between one and two minutes", () => {
    expect(schedulerInterKeywordCooldownMs(0)).toBe(60_000);
    expect(schedulerInterKeywordCooldownMs(0.5)).toBe(90_000);
    expect(schedulerInterKeywordCooldownMs(1)).toBe(120_000);
  });

  it("normalizes reversed separate-keyword cooldown boundaries safely", () => {
    expect(schedulerInterKeywordCooldownMs(0, 120_000, 60_000)).toBe(60_000);
    expect(schedulerInterKeywordCooldownMs(1, 120_000, 60_000)).toBe(120_000);
  });

  it("applies inter-keyword cooldown only to Separate mode with another keyword", () => {
    expect(schedulerRequiresInterKeywordCooldown("separate", true)).toBe(true);
    expect(schedulerRequiresInterKeywordCooldown("separate", false)).toBe(false);
    expect(schedulerRequiresInterKeywordCooldown("single", true)).toBe(false);
    expect(schedulerRequiresInterKeywordCooldown("all_terms", true)).toBe(false);
  });

  it("keeps one challenged comment session isolated from the platform circuit", () => {
    expect(commentFailureStopsPlatform("RuntimeError: Challenge terdeteksi")).toBe(false);
    expect(
      commentFailureStopsPlatform(
        "PROVIDER_COOLDOWN: semua lane TikTok sedang dibatasi; hasil yang sudah ada tetap dipakai",
      ),
    ).toBe(true);
    expect(
      commentFailureStopsPlatform(
        "PROVIDER_COOLDOWN: Twitter reply queue is locked until 14:18:08",
      ),
    ).toBe(true);
    expect(
      commentFailureStopsPlatform(
        "Instagram provider_cooldown aktif setelah sinyal akses bermasalah (rate_limited)",
      ),
    ).toBe(true);
  });

  it("retries an empty Twitter cooldown result but preserves partial results", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      isAcceptedTerminalResult(job: {
        status: string;
        records: number;
        errorMessage?: string | null;
      }): boolean;
      providerCooldownDelayMs(message?: string | null): number;
    };
    const transient = "Twitter discovery PROVIDER_COOLDOWN; zero results are transient";

    expect(
      internals.isAcceptedTerminalResult({
        status: "completed",
        records: 0,
        errorMessage: transient,
      }),
    ).toBe(false);
    expect(
      internals.isAcceptedTerminalResult({
        status: "completed",
        records: 3,
        errorMessage: transient,
      }),
    ).toBe(true);
    const cooldown = new Date(Date.now() + 60_000).toISOString();
    expect(
      internals.providerCooldownDelayMs(`provider cooldown until ${cooldown}`),
    ).toBeGreaterThan(60_000);
  });

  it("aborts an in-flight scheduled AI analysis when its execution is cancelled", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.CANCELLED })),
    };
    let analysisSignal: AbortSignal | undefined;
    const analyzer = jest.fn(
      async (
        _context: string,
        _title: string,
        _sources: Array<Record<string, unknown>>,
        options: { signal: AbortSignal },
      ) => {
        analysisSignal = options.signal;
        return await new Promise<never>((_resolve, reject) => {
          options.signal.addEventListener(
            "abort",
            () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
            { once: true },
          );
        });
      },
    );
    const processor = new SchedulerJobProcessor(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const internals = processor as unknown as {
      generateScheduledAnalysis(
        databaseAnalyzer: typeof analyzer,
        context: string,
        title: string,
        sources: Array<Record<string, unknown>>,
        value: SchedulerQueueMessage,
      ): Promise<unknown>;
    };

    await expect(
      internals.generateScheduledAnalysis(analyzer, "context", "title", [], message),
    ).rejects.toMatchObject({ name: "SchedulerExecutionCancelledError" });
    expect(analysisSignal?.aborted).toBe(true);
    expect(analyzer).toHaveBeenCalledTimes(1);
  });

  it("checks cancellation through the lightweight status query", async () => {
    const repository = {
      findExecutionStatus: jest.fn(async () => ({ id: "execution-1", status: JobStatus.RUNNING })),
      findExecution: jest.fn(),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, {} as never);
    const isExecutionCancelled = (
      processor as unknown as {
        isExecutionCancelled(value: SchedulerQueueMessage): Promise<boolean>;
      }
    ).isExecutionCancelled.bind(processor);

    await expect(isExecutionCancelled(message)).resolves.toBe(false);
    expect(repository.findExecutionStatus).toHaveBeenCalledWith("workspace-1", "execution-1");
    expect(repository.findExecution).not.toHaveBeenCalled();
  });

  it("recognizes Prisma pool exhaustion as a recoverable database timeout", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const isDatabasePoolTimeout = (
      processor as unknown as { isDatabasePoolTimeout(error: unknown): boolean }
    ).isDatabasePoolTimeout.bind(processor);

    expect(isDatabasePoolTimeout({ code: "P2024" })).toBe(true);
    expect(
      isDatabasePoolTimeout(
        new Error("Timed out fetching a new connection from the connection pool."),
      ),
    ).toBe(true);
    expect(isDatabasePoolTimeout(new Error("provider timeout"))).toBe(false);
  });

  it("sums separate keyword scrape coverage without double-counting retries", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      scrapedKeywordCoverage(
        value: SchedulerQueueMessage,
        jobs: Array<{
          jobId: string;
          registryJobId: string;
          platform: string;
          actor: string;
          query: string;
          status: string;
          records: number;
        }>,
      ): Record<string, number>;
    };
    const separateMessage: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        queryMode: "separate",
        queries: ["Polemik Data Desil", "Bansos Tidak Tepat Sasaran"],
        targetPerPlatform: 30,
        tasks: (["instagram", "tiktok"] as const).map((platform) => ({
          type: "engine_actor" as const,
          platform,
          actor: "keyword_search",
          mode: "async" as const,
          params: {},
        })),
      },
    };
    const managedJob = (platform: string, query: string, records: number, suffix: string) => ({
      jobId: `job-${suffix}`,
      registryJobId: `registry-${suffix}`,
      platform,
      actor: "keyword_search",
      query,
      status: "completed",
      records,
    });

    expect(
      internals.scrapedKeywordCoverage(separateMessage, [
        managedJob("instagram", "Polemik Data Desil", 30, "ig-1"),
        managedJob("instagram", "Polemik Data Desil", 15, "ig-retry"),
        managedJob("instagram", "Bansos Tidak Tepat Sasaran", 22, "ig-2"),
        managedJob("tiktok", "Polemik Data Desil", 30, "tt-1"),
        managedJob("tiktok", "Bansos Tidak Tepat Sasaran", 30, "tt-2"),
      ]),
    ).toEqual({ instagram: 52, tiktok: 60 });
  });

  it("enforces all-source broad discovery including News in general mode", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      withRelevanceMode(
        value: SchedulerQueueMessage,
        tasks: Array<{
          type: "engine_actor";
          platform: "instagram" | "tiktok" | "twitter" | "news";
          actor: string;
          mode: "async";
          params: Record<string, unknown>;
        }>,
      ): Array<{ platform: string; params: Record<string, unknown> }>;
    };
    const tasks = internals.withRelevanceMode(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          relevanceMode: "broad",
          tasks: [],
        },
      },
      [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "keyword_search",
          mode: "async",
          params: {
            keyword: "purbaya",
            media_only: true,
            official_media_accounts: ["detikcom"],
            official_media_account: "detikcom",
            official_accounts: ["detikcom"],
          },
        },
        {
          type: "engine_actor",
          platform: "news",
          actor: "keyword_search",
          mode: "async",
          params: {
            keyword: "purbaya",
            official_media_domains: ["detik.com"],
          },
        },
        {
          type: "engine_actor",
          platform: "twitter",
          actor: "twitter_search_tweets",
          mode: "async",
          params: { keyword: "purbaya", search_scope: "strict" },
        },
      ],
    );

    expect(tasks[0]?.params).toMatchObject({
      relevance_mode: "broad",
      media_only: false,
    });
    expect(tasks[0]?.params).not.toHaveProperty("exclude_official_media");
    expect(tasks[0]?.params).not.toHaveProperty("official_media_accounts");
    expect(tasks[0]?.params).not.toHaveProperty("official_media_account");
    expect(tasks[0]?.params).not.toHaveProperty("official_accounts");
    expect(tasks[1]?.params).toMatchObject({
      relevance_mode: "broad",
      media_only: false,
    });
    expect(tasks[1]?.params).not.toHaveProperty("official_media_domains");
    expect(tasks[2]?.params).toMatchObject({
      relevance_mode: "broad",
      search_scope: "broad",
      media_only: false,
    });
  });

  it("separates the requested output from a bounded adaptive General candidate pool", () => {
    expect(adaptiveGeneralCandidatePoolLimit(5, "instagram", { keyword: "Prabowo" })).toBe(50);
    expect(
      adaptiveGeneralCandidatePoolLimit(10, "instagram", {
        keyword: "Prabowo",
        lookback_days: 7,
      }),
    ).toBe(100);
    expect([1, 5, 10, 20, 30, 40, 50].map(instagramGeneralCandidatePoolLimit)).toEqual([
      10, 50, 100, 150, 200, 250, 300,
    ]);
    expect(
      adaptiveGeneralCandidatePoolLimit(10, "twitter", {
        keyword: "Mayor Teddy",
        lookback_days: 7,
      }),
    ).toBe(55);
    expect(
      adaptiveGeneralCandidatePoolLimit(50, "twitter", { keyword: "isu publik" }),
    ).toBeLessThanOrEqual(500);
    expect([1, 2, 3, 4, 5, 6].map(twitterGeneralCandidatePoolLimit)).toEqual([
      300, 350, 350, 350, 350, 350,
    ]);
    expect([1, 10, 50].map(twitterGeneralQualityBufferTarget)).toEqual([2, 15, 50]);
  });

  it("uses a full raw candidate pool even when the requested display target is small", () => {
    expect(
      [5, 10, 11, 20, 21, 30, 31, 50].map((value) => schedulerCandidatePoolLimit(value)),
    ).toEqual([350, 350, 350, 350, 350, 350, 350, 350]);
    expect(schedulerCandidatePoolLimit(30, "instagram")).toBe(300);
    expect(schedulerCandidatePoolLimit(30, "tiktok")).toBe(50);
    expect(schedulerCandidatePoolLimit(31, "tiktok")).toBe(50);
    expect(schedulerCandidatePoolLimit(50, "tiktok")).toBe(50);
    expect(schedulerCandidatePoolLimit(30, "twitter")).toBe(300);
    expect(schedulerCandidatePoolLimit(50, "instagram")).toBe(300);
    expect(schedulerCandidatePoolLimit(50, "twitter")).toBe(300);
  });

  it("bounds each TikTok actor to 50 candidates for a 50-post target", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      withGeneralCandidatePool(
        value: SchedulerQueueMessage,
        tasks: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>,
      ): Array<{ actor: string; params: Record<string, unknown> }>;
    };
    const tasks = internals.withGeneralCandidatePool(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          targetPerPlatform: 50,
          tasks: [],
        },
      },
      [
        {
          type: "engine_actor",
          platform: "tiktok",
          actor: "hashtag_search",
          mode: "async",
          params: {
            schedule_query: "erupsi anak krakatau",
            hashtag: "erupsianakkrakatau",
            expanded_terms: ["erupsi", "anak", "krakatau"],
            max_posts: 50,
          },
        },
      ],
    );

    expect(tasks[0]?.params).toMatchObject({
      max_posts: 50,
      discovery_candidate_limit: 50,
      dataset_collection_limit: 50,
      schedule_output_limit: 50,
      tiktok_tiered_keyword_variants: true,
      tiktok_tiered_keyword_variant_round: 0,
      keyword: "erupsi anak krakatau",
    });
    expect(tasks[0]?.actor).toBe("keyword_search");
    expect(tasks[0]?.params).not.toHaveProperty("expanded_terms");
    expect(tasks[0]?.params).not.toHaveProperty("hashtag");
  });

  it("counts cached candidates by platform identity before engagement filters", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      scheduledCandidateCoverage(
        value: SchedulerQueueMessage,
        sources: Array<Record<string, unknown>>,
        platform: "instagram",
        query: string,
      ): number;
      withUniqueCandidateContext(
        value: SchedulerQueueMessage,
        task: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>[number],
        query: string,
        sources: Array<Record<string, unknown>>,
      ): { params: Record<string, unknown> };
    };
    const dated = new Date().toISOString();
    const candidates = [
      {
        platform: "instagram",
        externalId: "same-id",
        url: "https://instagram.com/p/one",
        caption: "Bencana Alam di Riau",
        postedAt: dated,
      },
      {
        platform: "instagram",
        externalId: "same-id",
        url: "https://instagram.com/p/duplicate-url",
        caption: "Bencana Alam di Riau",
        postedAt: dated,
      },
      {
        platform: "instagram",
        externalId: "new-id",
        url: "https://instagram.com/p/two",
        caption: "Bencana Alam di Riau",
        postedAt: dated,
      },
    ];
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        queryMode: "all_terms",
        query: "Bencana Alam",
        queries: ["Bencana Alam"],
        targetPerPlatform: 50,
        tasks: [],
      },
    };

    expect(
      internals.scheduledCandidateCoverage(value, candidates, "instagram", "Bencana Alam"),
    ).toBe(2);
    const contextual = internals.withUniqueCandidateContext(
      value,
      {
        type: "engine_actor",
        platform: "instagram",
        actor: "keyword_search",
        mode: "async",
        params: { keyword: "Bencana Alam" },
      },
      "Bencana Alam",
      candidates,
    );
    expect(contextual.params).toMatchObject({
      unique_candidate_target: SCHEDULER_UNIQUE_CANDIDATE_TARGET,
      new_candidate_target: 298,
      exclude_post_ids: ["same-id", "new-id"],
    });
  });

  it("keeps the full collection pool for all-concept queries", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      withGeneralCandidatePool(
        value: SchedulerQueueMessage,
        tasks: Array<{
          type: "engine_actor";
          platform: "instagram";
          actor: string;
          mode: "async";
          params: Record<string, unknown>;
        }>,
      ): Array<{ params: Record<string, unknown> }>;
    };
    const tasks = internals.withGeneralCandidatePool(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          relevanceMode: "broad",
          queryMode: "all_terms",
          targetPerPlatform: 30,
          tasks: [],
        },
      },
      [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "hashtag_search",
          mode: "async",
          params: {
            hashtag: "demonstrasijakarta",
            dataset_require_all_terms: true,
            max_posts: 30,
          },
        },
      ],
    );

    expect(tasks[0]?.params).toMatchObject({
      max_posts: 300,
      schedule_output_limit: 30,
      dataset_collection_limit: 300,
      asre_requested_output: 30,
      asre_initial_pool_size: 300,
      asre_candidate_pool_limit: 300,
      preserve_unfiltered: true,
    });
  });

  it("marks Twitter acquisition as an unfiltered Dataset Center harvest", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      withGeneralCandidatePool(
        value: SchedulerQueueMessage,
        tasks: Array<{
          type: "engine_actor";
          platform: "twitter";
          actor: string;
          mode: "async";
          params: Record<string, unknown>;
        }>,
      ): Array<{ params: Record<string, unknown> }>;
    };

    const [task] = internals.withGeneralCandidatePool(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          relevanceMode: "broad",
          queryMode: "all_terms",
          targetPerPlatform: 20,
          tasks: [],
        },
      },
      [
        {
          type: "engine_actor",
          platform: "twitter",
          actor: "twitter_search_tweets",
          mode: "async",
          params: { keyword: "ruu AND perampasan AND aset" },
        },
      ],
    );

    expect(task?.params).toMatchObject({
      limit: 300,
      schedule_output_limit: 20,
      dataset_collection_limit: 300,
      preserve_unfiltered: true,
      product: "Top",
    });
  });

  it("links Schedule tasks to the matching Dataset Center keyword", async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: "keyword-gempa",
        keyword: "Gempa NTT",
        masterTopicId: "topic-bencana",
        createdAt: new Date("2026-09-01T00:00:00.000Z"),
      },
    ]);
    const findRelevantPosts = jest
      .fn()
      .mockResolvedValue([{ keywordId: "keyword-gempa", platform: "instagram" }]);
    const processor = new SchedulerJobProcessor(
      {} as never,
      {} as never,
      {} as never,
      {
        datasetKeyword: { findMany },
        datasetPost: { findMany: findRelevantPosts },
      } as never,
    );
    const linked = await (
      processor as unknown as {
        withDatasetKeywordContext(
          value: SchedulerQueueMessage,
          tasks: Array<{
            type: "engine_actor";
            platform: "instagram";
            actor: string;
            mode: "async";
            params: Record<string, unknown>;
          }>,
        ): Promise<Array<{ params: Record<string, unknown> }>>;
      }
    ).withDatasetKeywordContext(
      {
        ...message,
        schedulerCreatedAt: "2026-09-02T00:00:00.000Z",
        configuration: { type: "engine_actor_group", tasks: [] },
      },
      [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "hashtag_search",
          mode: "async",
          params: { hashtag: "gempantt", dataset_keyword: "Gempa NTT" },
        },
      ],
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workspaceId: message.workspaceId }),
      }),
    );
    expect(linked[0]?.params).toMatchObject({
      dataset_keyword: "Gempa NTT",
      dataset_keyword_id: "keyword-gempa",
      dataset_keyword_preexisting: true,
      dataset_keyword_has_relevant_posts: true,
      master_topic_id: "topic-bencana",
      crawl_mode: "SCHEDULE_REFRESH",
      dataset_cycle_day: `schedule-${message.executionId}`,
    });
    expect(findRelevantPosts).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: message.workspaceId,
          keywordId: { in: ["keyword-gempa"] },
          platform: { in: ["instagram"] },
          archivedAt: null,
          duplicateOfId: null,
        }),
      }),
    );
  });

  it("uses existing-keyword recovery when historical posts exist outside the date window", async () => {
    const findPosts = jest
      .fn()
      .mockResolvedValueOnce([{ keywordId: "keyword-empty", platform: "tiktok" }])
      .mockResolvedValueOnce([]);
    const processor = new SchedulerJobProcessor(
      {} as never,
      {} as never,
      {} as never,
      {
        datasetKeyword: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: "keyword-empty",
              keyword: "Keyword Kosong",
              masterTopicId: "topic-empty",
              createdAt: new Date("2026-09-01T00:00:00.000Z"),
            },
          ]),
        },
        datasetPost: { findMany: findPosts },
      } as never,
    );
    const [linked] = await (
      processor as unknown as {
        withDatasetKeywordContext(
          value: SchedulerQueueMessage,
          tasks: Array<{
            type: "engine_actor";
            platform: "tiktok";
            actor: string;
            mode: "async";
            params: Record<string, unknown>;
          }>,
        ): Promise<Array<{ params: Record<string, unknown> }>>;
      }
    ).withDatasetKeywordContext(
      {
        ...message,
        schedulerCreatedAt: "2026-09-02T00:00:00.000Z",
        configuration: { type: "engine_actor_group", tasks: [] },
      },
      [
        {
          type: "engine_actor",
          platform: "tiktok",
          actor: "keyword_search",
          mode: "async",
          params: { keyword: "Keyword Kosong", dataset_keyword: "Keyword Kosong" },
        },
      ],
    );

    expect(linked?.params).toMatchObject({
      dataset_keyword_id: "keyword-empty",
      dataset_keyword_preexisting: true,
      dataset_keyword_has_relevant_posts: false,
    });
    expect(findPosts).toHaveBeenCalledTimes(2);
  });

  it("keeps explicit broad Instagram keyword searches on the keyword actor", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      withInstagramGeneralHashtags(
        value: SchedulerQueueMessage,
        tasks: Array<{
          type: "engine_actor";
          platform: "instagram";
          actor: string;
          mode: "async";
          params: Record<string, unknown>;
        }>,
      ): Array<{ actor: string; params: Record<string, unknown> }>;
    };

    const tasks = internals.withInstagramGeneralHashtags(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          relevanceMode: "broad",
          searchType: "keyword",
          tasks: [],
        },
      },
      [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "keyword_search",
          mode: "async",
          params: { keyword: "Prabowo Subianto, Karhutla", max_posts: 10 },
        },
      ],
    );

    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      actor: "keyword_search",
      params: {
        schedule_query: "Prabowo Subianto, Karhutla",
        dataset_keyword: "Prabowo Subianto, Karhutla",
        keyword: "Prabowo Subianto, Karhutla",
      },
    });
    expect(tasks[0]?.params).not.toHaveProperty("hashtag");
  });

  it("canonicalizes stored Natural AND Instagram hashtag tasks to one keyword query", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      withInstagramGeneralHashtags(
        value: SchedulerQueueMessage,
        tasks: Array<{
          type: "engine_actor";
          platform: "instagram";
          actor: string;
          mode: "async";
          params: Record<string, unknown>;
        }>,
      ): Array<{ actor: string; params: Record<string, unknown> }>;
    };

    const tasks = internals.withInstagramGeneralHashtags(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          relevanceMode: "broad",
          queryMode: "all_terms",
          searchType: "keyword",
          tasks: [],
        },
      },
      [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "hashtag_search",
          mode: "async",
          params: {
            hashtag: "jokowigibran",
            schedule_query: "Jokowi Gibran",
            expanded_terms: ["Jokowi", "Gibran"],
            max_posts: 30,
            sort: "top",
          },
        },
      ],
    );

    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      actor: "keyword_search",
      params: {
        keyword: "Jokowi Gibran",
        schedule_query: "Jokowi Gibran",
        dataset_keyword: "Jokowi Gibran",
      },
    });
    expect(tasks[0]?.params).not.toHaveProperty("hashtag");
    expect(tasks[0]?.params).not.toHaveProperty("expanded_terms");
    expect(tasks[0]?.params).not.toHaveProperty("sort");
  });

  it("uses Top Twitter retrieval without applying display engagement thresholds", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      withGeneralCandidatePool(
        value: SchedulerQueueMessage,
        tasks: Array<{
          type: "engine_actor";
          platform: "twitter";
          actor: string;
          mode: "async";
          params: Record<string, unknown>;
        }>,
      ): Array<{ params: Record<string, unknown> }>;
    };
    const [task] = internals.withGeneralCandidatePool(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          relevanceMode: "broad",
          targetPerPlatform: 30,
          tasks: [],
        },
      },
      [
        {
          type: "engine_actor",
          platform: "twitter",
          actor: "twitter_search_tweets",
          mode: "async",
          params: { keyword: "Jokowi Gibran", limit: 30, product: "Latest" },
        },
      ],
    );

    expect(task?.params).toMatchObject({ product: "Top", limit: 300 });
    expect(task?.params).not.toHaveProperty("minLikes");
    expect(task?.params).not.toHaveProperty("minComments");
  });

  it("uses four unbounded Twitter surfaces without forwarding date or display filters", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      withRecoveryAcquisitionLane(
        value: SchedulerQueueMessage,
        task: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>[number],
        query: string,
        sources: Array<Record<string, unknown>>,
        round: number,
      ): { actor: string; params: Record<string, unknown> };
    };
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        query: "Jokowi Gibran",
        queries: ["Jokowi Gibran"],
        queryMode: "all_terms",
        relevanceMode: "broad",
        targetPerPlatform: 50,
        displayFilters: { twitter: { minLikes: 100, minComments: 50 } },
        tasks: [],
      },
    };
    const task = {
      type: "engine_actor" as const,
      platform: "twitter" as const,
      actor: "twitter_search_tweets",
      mode: "async" as const,
      params: {
        schedule_query: "Jokowi Gibran",
        keyword: "Jokowi Gibran",
        limit: 350,
        date_from: "2026-08-20",
        date_to: "2026-09-02",
        since: "2026-08-20",
        until: "2026-09-03",
        query_variants: ["Jokowi Gibran", "#jokowigibran", "Gibran Jokowi"],
      },
    };
    const lanes = [1, 2, 3].map((round) =>
      internals.withRecoveryAcquisitionLane(value, task, "Jokowi Gibran", [], round),
    );

    expect(lanes.map((lane) => lane.params.product)).toEqual(["Latest", "Media", "Top"]);
    expect(lanes.map((lane) => lane.params.schedule_query_variant)).toEqual([
      "twitter-coverage-lane-1",
      "twitter-coverage-lane-2",
      "twitter-coverage-lane-3",
    ]);
    for (const lane of lanes) {
      expect(lane.params.collection_window).toBe("all_available");
      expect(lane.params).not.toHaveProperty("date_from");
      expect(lane.params).not.toHaveProperty("date_to");
      expect(lane.params).not.toHaveProperty("since");
      expect(lane.params).not.toHaveProperty("until");
      expect(lane.params).not.toHaveProperty("minLikes");
      expect(lane.params).not.toHaveProperty("minComments");
    }
  });

  it("keeps TikTok recovery on keyword-only tiered cursors", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      withRecoveryAcquisitionLane(
        value: SchedulerQueueMessage,
        task: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>[number],
        query: string,
        sources: Array<Record<string, unknown>>,
        round: number,
      ): { actor: string; params: Record<string, unknown> };
    };
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        query: "Prabowo MBG",
        queries: ["Prabowo MBG"],
        queryMode: "all_terms",
        relevanceMode: "broad",
        targetPerPlatform: 50,
        tasks: [],
      },
    };
    const task = {
      type: "engine_actor" as const,
      platform: "tiktok" as const,
      actor: "keyword_search",
      mode: "async" as const,
      params: {
        schedule_query: "Prabowo MBG",
        keyword: "Prabowo MBG",
        expanded_terms: ["Prabowo", "MBG"],
        max_posts: 300,
      },
    };
    const lanes = [1, 2].map((round) =>
      internals.withRecoveryAcquisitionLane(value, task, "Prabowo MBG", [], round),
    );

    expect(lanes.map((lane) => lane.actor)).toEqual(["keyword_search", "keyword_search"]);
    expect(lanes.map((lane) => lane.params.keyword)).toEqual(["Prabowo MBG", "Prabowo MBG"]);
    expect(lanes.map((lane) => lane.params.tiktok_tiered_keyword_variant_round)).toEqual([1, 2]);
    for (const lane of lanes) {
      expect(lane.params.tiktok_tiered_keyword_variants).toBe(true);
      expect(lane.params.retrieval_query_variant).toBe("Prabowo MBG");
      expect(lane.params).not.toHaveProperty("expanded_terms");
      expect(lane.params).not.toHaveProperty("hashtag");
    }
  });

  it("uses distinct Instagram hashtag and caption recovery lanes for Natural AND", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      withRecoveryAcquisitionLane(
        value: SchedulerQueueMessage,
        task: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>[number],
        query: string,
        sources: Array<Record<string, unknown>>,
        round: number,
      ): { actor: string; params: Record<string, unknown> };
    };
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        query: "Jokowi Gibran",
        queries: ["Jokowi Gibran"],
        queryMode: "all_terms",
        relevanceMode: "broad",
        targetPerPlatform: 50,
        tasks: [],
      },
    };
    const task = {
      type: "engine_actor" as const,
      platform: "instagram" as const,
      actor: "keyword_search",
      mode: "async" as const,
      params: {
        schedule_query: "Jokowi Gibran",
        keyword: "Jokowi Gibran",
        max_posts: 350,
        date_from: "2026-08-20",
        date_to: "2026-09-02",
      },
    };
    const lanes = [1, 2, 3].map((round) =>
      internals.withRecoveryAcquisitionLane(value, task, "Jokowi Gibran", [], round),
    );

    expect(lanes.map((lane) => lane.actor)).toEqual([
      "hashtag_search",
      "keyword_search",
      "hashtag_search",
    ]);
    expect(lanes[0]?.params).toMatchObject({
      hashtag: "jokowigibran",
      sort: "recent",
    });
    expect(lanes[1]?.params).toMatchObject({
      keyword: "Jokowi Gibran",
      preserve_unfiltered: true,
    });
    expect(lanes[2]?.params).toMatchObject({
      hashtag: "jokowi",
      sort: "recent",
      preserve_unfiltered: true,
    });
  });

  it("searches Twitter again when a large cached pool contains fewer than the requested qualified posts", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
      updateMissionProgress: jest.fn(async () => undefined),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, {} as never);
    const internals = processor as unknown as {
      executeEngineJobs(
        value: SchedulerQueueMessage,
        jobs: [],
        counts: Record<string, number>,
        sources: Array<Record<string, unknown>>,
        candidates: Array<Record<string, unknown>>,
      ): Promise<unknown>;
      executeTask: jest.Mock;
      enrichScheduledComments: jest.Mock;
    };
    const candidates = Array.from({ length: 300 }, (_, index) => ({
      platform: "twitter",
      externalId: `tweet-${index}`,
      text: `Karhutla dibahas pada postingan ${index}`,
      url: `https://x.com/source/status/${index}`,
      postedAt: new Date().toISOString(),
      likesCount: index < 14 ? 100 : 0,
      commentsCount: index < 14 ? 50 : 0,
      metricAvailability: ["likes", "comments"],
    }));
    internals.executeTask = jest.fn(async (_value, task) => ({
      jobId: "twitter-job",
      registryJobId: "twitter-registry",
      platform: task.platform,
      actor: task.actor,
      query: "Karhutla",
      status: "completed",
      records: 0,
    }));
    internals.enrichScheduledComments = jest.fn(async () => []);

    await internals.executeEngineJobs(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          query: "Karhutla",
          queries: ["Karhutla"],
          targetPerPlatform: 50,
          displayFilters: { twitter: { minLikes: 20, minComments: 20 } },
          tasks: [
            {
              type: "engine_actor",
              platform: "twitter",
              actor: "twitter_search_tweets",
              mode: "async",
              params: { keyword: "Karhutla", limit: 50 },
            },
          ],
        },
      },
      [],
      {},
      [],
      candidates,
    );

    const twitterCalls = internals.executeTask.mock.calls.filter(
      (call) => call[1].platform === "twitter",
    );
    expect(twitterCalls).toHaveLength(1);
    expect(twitterCalls[0]?.[1].params).toMatchObject({
      new_candidate_target: expect.any(Number),
    });
    expect(twitterCalls[0]?.[1].params.new_candidate_target).toBeGreaterThan(0);
  });

  it("runs all fixed Twitter recovery batches even when coverage reaches the target", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const reliability = {
      currentHealth: jest.fn(async () => []),
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
      reliability as never,
    );
    const internals = processor as unknown as {
      executeEngineJobs(
        value: SchedulerQueueMessage,
        jobs: [],
      ): Promise<{ jobs: Array<Record<string, unknown>> }>;
      executeTask: jest.Mock;
      datasetSourcesForSchedule: jest.Mock;
      datasetCandidatePoolForSchedule: jest.Mock;
      enrichScheduledComments: jest.Mock;
    };
    internals.executeTask = jest.fn(async (_value, task) => ({
      jobId: `job-${internals.executeTask.mock.calls.length}`,
      registryJobId: `registry-${internals.executeTask.mock.calls.length}`,
      platform: task.platform,
      actor: task.actor,
      query: "Prabowo",
      status: "completed",
      records: 5,
    }));
    const sources = (count: number) => [
      ...Array.from({ length: count }, (_, index) => ({
        platform: "twitter",
        query: "Prabowo",
        matchedQueries: ["Prabowo"],
        text: `Prabowo membahas kebijakan publik nasional secara substantif ${index}`,
        url: `https://x.com/source/status/${index}`,
        authorUsername: `source-${index}`,
        postedAt: message.queuedAt,
        likesCount: 1_000 - index,
        commentsCount: 100 - index,
        viewsCount: 10_000 - index,
        sharesCount: 50 - index,
      })),
      ...Array.from({ length: 10 }, (_, index) => ({
        platform: "news",
        text: `Prabowo membahas kebijakan publik dalam berita ${index}`,
        url: `https://example.com/news/${index}`,
        postedAt: message.queuedAt,
      })),
    ];
    internals.datasetSourcesForSchedule = jest
      .fn()
      .mockResolvedValueOnce(sources(5))
      .mockResolvedValueOnce(sources(16))
      .mockResolvedValue(sources(16));
    internals.datasetCandidatePoolForSchedule = jest
      .fn()
      .mockResolvedValueOnce(sources(100))
      .mockResolvedValueOnce(sources(300));
    internals.enrichScheduledComments = jest.fn(async () => []);

    await internals.executeEngineJobs(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          relevanceMode: "broad",
          query: "Prabowo",
          queries: ["Prabowo"],
          targetPerPlatform: 10,
          tasks: [
            {
              type: "engine_actor",
              platform: "twitter",
              actor: "twitter_search_tweets",
              mode: "async",
              params: { keyword: "Prabowo", limit: 10, lookback_days: 7 },
            },
          ],
        },
      },
      [],
    );

    const twitterCalls = internals.executeTask.mock.calls.filter(
      (call) => call[1].platform === "twitter",
    );
    expect(twitterCalls).toHaveLength(3);
    expect(twitterCalls[0]?.[1].params).toMatchObject({
      limit: 300,
      asre_requested_output: 10,
      asre_candidate_pool_round: 1,
    });
    expect(twitterCalls[1]?.[1].params).toMatchObject({
      limit: 350,
      asre_adaptive_recovery: true,
      asre_candidate_pool_round: 2,
    });
    expect(twitterCalls.slice(1).map((call) => call[1].params.asre_candidate_pool_round)).toEqual([
      2, 3,
    ]);
    for (const call of twitterCalls.slice(1)) {
      expect(call[0]).toMatchObject({ maxRetries: message.maxRetries });
    }
  });

  it("keeps the fixed Twitter recovery budget when the primary lane has a healthy buffer", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const reliability = {
      currentHealth: jest.fn(async () => []),
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
      reliability as never,
    );
    const internals = processor as unknown as {
      executeEngineJobs(
        value: SchedulerQueueMessage,
        jobs: [],
      ): Promise<{ jobs: Array<Record<string, unknown>> }>;
      executeTask: jest.Mock;
      datasetSourcesForSchedule: jest.Mock;
      datasetCandidatePoolForSchedule: jest.Mock;
      enrichScheduledComments: jest.Mock;
    };
    internals.executeTask = jest.fn(async (_value, task) => ({
      jobId: "job-initial",
      registryJobId: "registry-initial",
      platform: task.platform,
      actor: task.actor,
      query: "Prabowo",
      status: "completed",
      records: 50,
    }));
    internals.datasetSourcesForSchedule = jest.fn(async () =>
      Array.from({ length: 16 }, (_, index) => ({
        platform: "twitter",
        query: "Prabowo",
        matchedQueries: ["Prabowo"],
        text: `Prabowo membahas kebijakan publik nasional secara substantif ${index}`,
        url: `https://x.com/quality/status/${index}`,
        authorUsername: `quality-${index}`,
        postedAt: message.queuedAt,
        likesCount: 1_000 - index,
        commentsCount: 100 - index,
        viewsCount: 10_000 - index,
        sharesCount: 50 - index,
      })),
    );
    internals.datasetCandidatePoolForSchedule = jest.fn(async () =>
      Array.from({ length: 300 }, (_, index) => ({
        platform: "twitter",
        externalId: `quality-${index}`,
        text: `Prabowo membahas kebijakan publik ${index}`,
        url: `https://x.com/quality/status/${index}`,
        postedAt: message.queuedAt,
        matchedQueries: ["Prabowo"],
      })),
    );
    internals.enrichScheduledComments = jest.fn(async () => []);

    await internals.executeEngineJobs(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          relevanceMode: "broad",
          query: "Prabowo",
          queries: ["Prabowo"],
          targetPerPlatform: 10,
          tasks: [
            {
              type: "engine_actor",
              platform: "twitter",
              actor: "twitter_search_tweets",
              mode: "async",
              params: { keyword: "Prabowo", limit: 10, lookback_days: 7 },
            },
          ],
        },
      },
      [],
    );

    const twitterCalls = internals.executeTask.mock.calls.filter(
      (call) => call[1].platform === "twitter",
    );
    expect(twitterCalls).toHaveLength(3);
    expect(twitterCalls[0]?.[1].params.limit).toBe(300);
    expect(twitterCalls.slice(1).map((call) => call[1].params.asre_recovery_round)).toEqual([1, 2]);
  });

  it("keeps recovering an existing Dataset Center keyword while qualified coverage is short", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const reliability = {
      currentHealth: jest.fn(async () => []),
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
      reliability as never,
    );
    const internals = processor as unknown as {
      executeEngineJobs(
        value: SchedulerQueueMessage,
        jobs: [],
      ): Promise<{ jobs: Array<Record<string, unknown>> }>;
      executeTask: jest.Mock;
      datasetSourcesForSchedule: jest.Mock;
      datasetCandidatePoolForSchedule: jest.Mock;
      enrichScheduledComments: jest.Mock;
    };
    internals.executeTask = jest.fn(async (_value, task) => ({
      jobId: `job-${internals.executeTask.mock.calls.length}`,
      registryJobId: `registry-${internals.executeTask.mock.calls.length}`,
      platform: task.platform,
      actor: task.actor,
      query: "Jokowi Gibran",
      status: "completed",
      records: 50,
    }));
    internals.datasetSourcesForSchedule = jest.fn(async () =>
      Array.from({ length: 50 }, (_, index) => ({
        platform: "twitter",
        text: `Jokowi dan Gibran dalam agenda nasional ${index}`,
        url: `https://x.com/coverage/status/${index}`,
        postedAt: message.queuedAt,
        matchedQueries: ["Jokowi Gibran"],
        metricAvailability: ["likes", "comments"],
        likesCount: 99,
        commentsCount: 49,
      })),
    );
    const candidatePool = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        platform: "twitter",
        externalId: `coverage-${index}`,
        text: `Jokowi dan Gibran dalam agenda nasional ${index}`,
        url: `https://x.com/coverage/status/${index}`,
        postedAt: message.queuedAt,
        matchedQueries: ["Jokowi Gibran"],
      }));
    internals.datasetCandidatePoolForSchedule = jest
      .fn()
      .mockResolvedValueOnce(candidatePool(50))
      .mockResolvedValueOnce(candidatePool(100))
      .mockResolvedValueOnce(candidatePool(200))
      .mockResolvedValueOnce(candidatePool(300));
    internals.enrichScheduledComments = jest.fn(async () => []);

    await internals.executeEngineJobs(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          relevanceMode: "broad",
          queryMode: "all_terms",
          query: "Jokowi Gibran",
          queries: ["Jokowi Gibran"],
          targetPerPlatform: 50,
          displayFilters: { twitter: { minLikes: 100, minComments: 50 } },
          tasks: [
            {
              type: "engine_actor",
              platform: "twitter",
              actor: "twitter_search_tweets",
              mode: "async",
              params: {
                keyword: "Jokowi Gibran",
                limit: 50,
                lookback_days: 14,
                dataset_keyword_preexisting: true,
              },
            },
          ],
        },
      },
      [],
    );

    const twitterCalls = internals.executeTask.mock.calls.filter(
      (call) => call[1].platform === "twitter",
    );
    expect(twitterCalls).toHaveLength(2);
    expect(twitterCalls.slice(1).map((call) => call[1].params.schedule_query_variant)).toEqual([
      "twitter-coverage-lane-1",
    ]);
    for (const call of twitterCalls) {
      expect(call[1].params).not.toHaveProperty("minLikes");
      expect(call[1].params).not.toHaveProperty("minComments");
    }
  });

  it("budgets recovery per platform when only Instagram has reusable keyword posts", async () => {
    const processor = new SchedulerJobProcessor(
      { findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })) } as never,
      {} as never,
      {} as never,
      {} as never,
      { currentHealth: jest.fn(async () => []) } as never,
    );
    const internals = processor as unknown as {
      executeEngineJobs(value: SchedulerQueueMessage, jobs: []): Promise<unknown>;
      executeTask: jest.Mock;
      datasetSourcesForSchedule: jest.Mock;
      datasetCandidatePoolForSchedule: jest.Mock;
      enrichScheduledComments: jest.Mock;
    };
    internals.executeTask = jest.fn(async (_value, task) => ({
      jobId: `job-${internals.executeTask.mock.calls.length}`,
      registryJobId: `registry-${internals.executeTask.mock.calls.length}`,
      platform: task.platform,
      actor: task.actor,
      query: "Gempa Bumi",
      status: "completed",
      records: 10,
    }));
    internals.datasetSourcesForSchedule = jest.fn(async () => []);
    internals.datasetCandidatePoolForSchedule = jest.fn(async () => []);
    internals.enrichScheduledComments = jest.fn(async () => []);

    await internals.executeEngineJobs(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          relevanceMode: "broad",
          queryMode: "all_terms",
          query: "Gempa Bumi",
          queries: ["Gempa Bumi"],
          targetPerPlatform: 10,
          tasks: [
            {
              type: "engine_actor",
              platform: "instagram",
              actor: "keyword_search",
              mode: "async",
              params: {
                keyword: "Gempa Bumi",
                max_posts: 10,
                dataset_keyword_preexisting: true,
              },
            },
            {
              type: "engine_actor",
              platform: "news",
              actor: "keyword_search",
              mode: "async",
              params: {
                keyword: "Gempa Bumi",
                max_articles: 10,
                dataset_keyword_preexisting: false,
              },
            },
          ],
        },
      },
      [],
    );

    const instagramRounds = internals.executeTask.mock.calls
      .filter((call) => call[1].platform === "instagram")
      .map((call) => call[1].params.asre_recovery_round ?? 0);
    const newsRounds = internals.executeTask.mock.calls
      .filter((call) => call[1].platform === "news")
      .map((call) => call[1].params.asre_recovery_round ?? 0);
    expect(instagramRounds).toEqual([0, 1]);
    expect(newsRounds).toEqual([0, 1]);
  });

  it("continues expansion for material improvement and stops for diminishing returns", () => {
    expect(
      twitterGeneralExpansionDecision({
        requested: 10,
        preferredCandidateCount: 15,
        engagementABCount: 7,
        currentCutoffScore: 74,
        bestNewCandidateScore: 91,
        currentPool: 100,
      }),
    ).toMatchObject({
      shouldStop: false,
      forceContinue: true,
      reason: "material_improvement_found",
    });
    expect(
      twitterGeneralExpansionDecision({
        requested: 10,
        preferredCandidateCount: 15,
        engagementABCount: 7,
        currentCutoffScore: 74,
        bestNewCandidateScore: 75,
        currentPool: 100,
      }),
    ).toMatchObject({
      shouldStop: true,
      forceContinue: false,
      reason: "diminishing_returns",
    });
    expect(
      twitterGeneralExpansionDecision({
        requested: 10,
        preferredCandidateCount: 15,
        engagementABCount: 3,
        currentCutoffScore: 74,
        bestNewCandidateScore: 75,
        currentPool: 100,
      }),
    ).toMatchObject({
      shouldStop: false,
      forceContinue: true,
      reason: "insufficient_engagement_coverage",
    });
  });

  it("keeps the frozen post selection while accepting late enrichment for the same URL", () => {
    const processor = new SchedulerJobProcessor(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const reconcile = (
      processor as unknown as {
        reconcileFrozenReportSources(
          selected: Array<Record<string, unknown>>,
          candidates: Array<Record<string, unknown>>,
        ): Array<Record<string, unknown>>;
      }
    ).reconcileFrozenReportSources.bind(processor);

    expect(
      reconcile(
        [
          {
            platform: "instagram",
            url: "https://www.instagram.com/p/selected/",
            caption: "snapshot",
          },
        ],
        [
          {
            platform: "instagram",
            url: "https://instagram.com/p/selected/?utm_source=test",
            caption: "enriched",
            commentsCount: 12,
          },
          {
            platform: "instagram",
            url: "https://www.instagram.com/p/late-post/",
            commentsCount: 99,
          },
        ],
      ),
    ).toEqual([
      expect.objectContaining({
        url: "https://instagram.com/p/selected/?utm_source=test",
        caption: "enriched",
        commentsCount: 12,
      }),
    ]);
  });

  it("keeps fixed Twitter rounds capped at 350 and ranks relevant posts", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const reliability = {
      currentHealth: jest.fn(async () => []),
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
      reliability as never,
    );
    const qualified = Array.from({ length: 6 }, (_, index) => ({
      platform: "twitter",
      text: `Prabowo membahas kebijakan publik substantif nomor ${index}`,
      url: `https://x.com/qualified/status/${index}`,
      authorUsername: `qualified-${index}`,
      postedAt: message.queuedAt,
      likesCount: 100 - index,
      commentsCount: 10 - index,
      viewsCount: 1_000 - index,
      sharesCount: 5,
    }));
    const pool = (size: number) => [
      ...qualified,
      ...Array.from({ length: size - qualified.length }, (_, index) => ({
        platform: "twitter",
        text: "Prabowo",
        url: `https://x.com/low-value/status/${size}-${index}`,
        authorUsername: `low-value-${size}-${index}`,
        postedAt: message.queuedAt,
        likesCount: 0,
        commentsCount: 0,
        viewsCount: 1,
        sharesCount: 0,
      })),
    ];
    const internals = processor as unknown as {
      executeEngineJobs(
        value: SchedulerQueueMessage,
        jobs: [],
      ): Promise<{ jobs: Array<Record<string, unknown>> }>;
      executeTask: jest.Mock;
      datasetSourcesForSchedule: jest.Mock;
      datasetCandidatePoolForSchedule: jest.Mock;
      enrichScheduledComments: jest.Mock;
      limitSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
        sources: Array<Record<string, unknown>>,
      ): Array<Record<string, unknown>>;
    };
    internals.executeTask = jest.fn(async (_value, task) => ({
      jobId: `job-${internals.executeTask.mock.calls.length}`,
      registryJobId: `registry-${internals.executeTask.mock.calls.length}`,
      platform: task.platform,
      actor: task.actor,
      query: "Prabowo",
      status: "completed",
      records: 6,
    }));
    internals.datasetSourcesForSchedule = jest
      .fn()
      .mockResolvedValueOnce(pool(50))
      .mockResolvedValueOnce(pool(100))
      .mockResolvedValueOnce(pool(150))
      .mockResolvedValueOnce(pool(200))
      .mockResolvedValueOnce(pool(250));
    internals.datasetCandidatePoolForSchedule = jest
      .fn()
      .mockResolvedValueOnce(pool(100))
      .mockResolvedValueOnce(pool(300));
    internals.enrichScheduledComments = jest.fn(async () => []);
    const twitterMessage: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        relevanceMode: "broad",
        query: "Prabowo",
        queries: ["Prabowo"],
        targetPerPlatform: 10,
        tasks: [
          {
            type: "engine_actor",
            platform: "twitter",
            actor: "twitter_search_tweets",
            mode: "async",
            params: { keyword: "Prabowo", limit: 10, lookback_days: 7 },
          },
        ],
      },
    };

    await internals.executeEngineJobs(twitterMessage, []);

    const twitterCalls = internals.executeTask.mock.calls.filter(
      (call) => call[1].platform === "twitter",
    );
    expect(twitterCalls.map((call) => call[1].params.limit)).toEqual([300, 350, 350]);
    const selected = internals.limitSourcesForSchedule(twitterMessage, ["Prabowo"], pool(250));
    expect(selected).toHaveLength(10);
    expect(selected.slice(0, 6).map((source) => source.url)).toEqual(
      qualified.map((source) => source.url),
    );
  });

  it("caps Dataset Center sources to the configured posting target per platform", async () => {
    const makePost = (platform: "instagram" | "news", index: number) => ({
      id: `${platform}-${index}`,
      platform,
      text: `TNI posting ${index}`,
      sourceUrl: `https://example.com/${platform}/${index}`,
      authorDisplayName: "Media Resmi",
      authorUsername: "mediaresmi",
      thumbnailUrl: null,
      postedAt: new Date(),
      likeCount: BigInt(100 - index),
      viewCount: BigInt(0),
      commentCount: BigInt(0),
      shareCount: BigInt(0),
      keyword: { keyword: "TNI" },
      comments: [],
    });
    const prisma = {
      datasetPost: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            ...Array.from({ length: 7 }, (_, index) => makePost("instagram", index)),
            ...Array.from({ length: 8 }, (_, index) => makePost("news", index)),
          ]),
      },
    };
    const processor = new SchedulerJobProcessor(
      {} as never,
      {} as never,
      {} as never,
      prisma as never,
    );
    const internals = processor as unknown as {
      datasetSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
      ): Promise<Array<Record<string, unknown>>>;
    };

    const sources = await internals.datasetSourcesForSchedule(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          query: "TNI",
          queries: ["TNI"],
          targetPerPlatform: 5,
          tasks: [],
        },
      },
      ["TNI"],
    );

    expect(sources).toHaveLength(10);
    expect(sources.filter((source) => source.platform === "instagram")).toHaveLength(5);
    expect(sources.filter((source) => source.platform === "news")).toHaveLength(5);
  });

  it("applies Natural AND before the broad Dataset Center target cap", async () => {
    const makePost = (id: string, text: string, engagement: number) => ({
      id,
      platform: "instagram",
      text,
      normalizedCaption: text.toLocaleLowerCase("id-ID"),
      aiTopic: null,
      metadata: {},
      sourceUrl: `https://www.instagram.com/p/${id}/`,
      authorDisplayName: `Media ${id}`,
      authorUsername: `media-${id}`,
      thumbnailUrl: null,
      postedAt: new Date(),
      likeCount: BigInt(engagement),
      viewCount: BigInt(engagement),
      commentCount: BigInt(engagement),
      shareCount: BigInt(0),
      keyword: { keyword: "Gempa Bumi" },
      comments: [],
    });
    const valid = Array.from({ length: 22 }, (_, index) =>
      makePost(`valid-${index}`, `Gempa Bumi terkini ${index}`, 100 - index),
    );
    const noisy = Array.from({ length: 25 }, (_, index) =>
      makePost(`noise-${index}`, `Gempa terkini ${index}`, 100_000 - index),
    );
    const prisma = {
      datasetPost: {
        findMany: jest.fn(
          async (args: { where?: { platform?: string; OR?: Array<Record<string, unknown>> } }) => {
            if (args.where?.platform !== "instagram") return [];
            const expanded = (args.where.OR ?? []).some((clause) =>
              Object.prototype.hasOwnProperty.call(clause, "authorDisplayName"),
            );
            return expanded ? [...valid, ...noisy] : valid;
          },
        ),
      },
    };
    const processor = new SchedulerJobProcessor(
      {} as never,
      {} as never,
      {} as never,
      prisma as never,
    );
    const internals = processor as unknown as {
      datasetSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
      ): Promise<Array<Record<string, unknown>>>;
    };

    const sources = await internals.datasetSourcesForSchedule(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          query: "Gempa Bumi",
          queries: ["Gempa Bumi"],
          queryMode: "all_terms",
          relevanceMode: "broad",
          targetPerPlatform: 20,
          tasks: [],
        },
      },
      ["Gempa Bumi"],
    );

    expect(sources).toHaveLength(20);
    expect(sources.every((source) => String(source.caption).includes("Gempa Bumi"))).toBe(true);
    expect(sources.some((source) => String(source.datasetPostId).startsWith("noise-"))).toBe(false);
  });

  it("queries Dataset Center with the current custom-duration date range", async () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-08-09T03:00:00.000Z"));
    try {
      const findMany = jest.fn(async (input: { where: { postedAt: { gte: Date; lte: Date } } }) => {
        void input;
        return [];
      });
      const processor = new SchedulerJobProcessor(
        {} as never,
        {} as never,
        {} as never,
        { datasetPost: { findMany } } as never,
      );
      const internals = processor as unknown as {
        datasetSourcesForSchedule(
          value: SchedulerQueueMessage,
          queries: string[],
        ): Promise<Array<Record<string, unknown>>>;
      };

      await internals.datasetSourcesForSchedule(
        {
          ...message,
          queuedAt: "2026-08-09T03:00:00.000Z",
          configuration: {
            type: "engine_actor_group",
            query: "BEM UI",
            queries: ["BEM UI"],
            dateRangeMode: "custom",
            dateFrom: "2026-08-01",
            dateTo: "2026-08-09",
            targetPerPlatform: 10,
            tasks: [],
          },
        },
        ["BEM UI"],
      );

      expect(findMany).toHaveBeenCalled();
      for (const [input] of findMany.mock.calls) {
        expect(input.where.postedAt).toEqual({
          gte: new Date("2026-08-01T00:00:00.000+07:00"),
          lte: new Date("2026-08-09T23:59:59.999+07:00"),
        });
      }
    } finally {
      jest.useRealTimers();
    }
  });

  it("applies engagement thresholds only to the Dataset Center scan and inspects 500 candidates", async () => {
    const findMany = jest.fn(async (_input: unknown) => []);
    const processor = new SchedulerJobProcessor(
      {} as never,
      {} as never,
      {} as never,
      { datasetPost: { findMany } } as never,
    );
    const internals = processor as unknown as {
      datasetSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
      ): Promise<Array<Record<string, unknown>>>;
    };

    await internals.datasetSourcesForSchedule(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          query: "Erupsi Anak Krakatau",
          queries: ["Erupsi Anak Krakatau"],
          relevanceMode: "broad",
          targetPerPlatform: 50,
          displayFilters: { twitter: { minLikes: 100, minComments: 50 } },
          tasks: [],
        },
      },
      ["Erupsi Anak Krakatau"],
    );

    const twitterCalls = findMany.mock.calls
      .map(([input]) => input as { where: Record<string, unknown>; take: number })
      .filter((input) => input.where.platform === "twitter");
    expect(twitterCalls).toHaveLength(2);
    for (const input of twitterCalls) {
      expect(input.where).toMatchObject({
        AND: [
          {
            OR: [{ likeCount: { gte: 100 } }, { commentCount: { gte: 50 } }],
          },
        ],
      });
    }
    expect(twitterCalls.some((input) => input.take === 500)).toBe(true);

    const instagramCalls = findMany.mock.calls
      .map(([input]) => input as { where: Record<string, unknown> })
      .filter((input) => input.where.platform === "instagram");
    expect(instagramCalls.every((input) => !("likeCount" in input.where))).toBe(true);
    expect(instagramCalls.every((input) => !("commentCount" in input.where))).toBe(true);
  });

  it("keeps exact phrase News candidates ahead of noisy token expansion", async () => {
    const exactNews = {
      id: "news-kopdes-exact",
      platform: "news",
      text: "Kopdes Merah Putih menambah jaringan distribusi pangan desa",
      normalizedCaption: "kopdes merah putih menambah jaringan distribusi pangan desa",
      aiTopic: "Kopdes Merah Putih",
      sourceUrl: "https://example.com/news/kopdes-merah-putih",
      authorDisplayName: "Media Nasional",
      authorUsername: "medianasional",
      thumbnailUrl: null,
      metadata: {},
      postedAt: new Date(),
      likeCount: BigInt(1),
      viewCount: BigInt(1),
      commentCount: BigInt(0),
      shareCount: BigInt(0),
      keyword: { keyword: "Kopdes Merah Putih" },
      comments: [],
    };
    const noisyNews = Array.from({ length: 20 }, (_, index) => ({
      ...exactNews,
      id: `news-noise-${index}`,
      text: `Perayaan merah putih umum ${index}`,
      normalizedCaption: `perayaan merah putih umum ${index}`,
      aiTopic: "Perayaan nasional",
      sourceUrl: `https://example.com/news/noise-${index}`,
      likeCount: BigInt(10_000 - index),
      keyword: { keyword: "merah putih" },
    }));
    const prisma = {
      datasetPost: {
        findMany: jest.fn(
          async (args: { where?: { platform?: string; OR?: Array<Record<string, unknown>> } }) => {
            if (args.where?.platform !== "news") return [];
            const expanded = (args.where.OR ?? []).some((clause) =>
              Object.prototype.hasOwnProperty.call(clause, "authorDisplayName"),
            );
            return expanded ? noisyNews : [exactNews];
          },
        ),
      },
    };
    const processor = new SchedulerJobProcessor(
      {} as never,
      {} as never,
      {} as never,
      prisma as never,
    );
    const internals = processor as unknown as {
      datasetSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
      ): Promise<Array<Record<string, unknown>>>;
    };

    const sources = await internals.datasetSourcesForSchedule(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          query: "Kopdes Merah Putih",
          queries: ["Kopdes Merah Putih"],
          relevanceMode: "broad",
          targetPerPlatform: 5,
          tasks: [],
        },
      },
      ["Kopdes Merah Putih"],
    );

    expect(sources).toContainEqual(
      expect.objectContaining({
        datasetPostId: "news-kopdes-exact",
        platform: "news",
      }),
    );
    expect(sources.filter((source) => source.platform === "news").length).toBeLessThanOrEqual(5);
  });

  it("keeps the full per-keyword target for every platform", async () => {
    const makePost = (keyword: string, index: number) => ({
      id: `${keyword}-instagram-${index}`,
      platform: "instagram",
      text: `${keyword} posting ${index}`,
      sourceUrl: `https://example.com/instagram/${keyword}/${index}`,
      authorDisplayName: "Media Resmi",
      authorUsername: "mediaresmi",
      thumbnailUrl: null,
      postedAt: new Date(),
      likeCount: BigInt(100 - index),
      viewCount: BigInt(0),
      commentCount: BigInt(0),
      shareCount: BigInt(0),
      keyword: { keyword },
      comments: [],
    });
    const prisma = {
      datasetPost: {
        findMany: jest.fn(
          async (args: { where?: { OR?: Array<{ text?: { contains?: string } }> } }) => {
            const keyword = String(args.where?.OR?.[0]?.text?.contains ?? "");
            return Array.from({ length: 12 }, (_, index) => makePost(keyword, index));
          },
        ),
      },
    };
    const processor = new SchedulerJobProcessor(
      {} as never,
      {} as never,
      {} as never,
      prisma as never,
    );
    const internals = processor as unknown as {
      datasetSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
      ): Promise<Array<Record<string, unknown>>>;
      scheduledPostLimits(
        value: SchedulerQueueMessage,
      ): Partial<Record<"instagram" | "tiktok" | "twitter", number>>;
    };
    const multiKeywordMessage: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        query: "prabowo, Gibran Rakabuming",
        queries: ["prabowo", "Gibran Rakabuming"],
        targetPerPlatform: 10,
        tasks: [
          ...["prabowo", "Gibran Rakabuming"].map((keyword) => ({
            type: "engine_actor" as const,
            platform: "instagram" as const,
            actor: "keyword_search",
            mode: "async" as const,
            params: { keyword, schedule_query: keyword, max_posts: 5 },
          })),
        ],
      },
    };

    const sources = await internals.datasetSourcesForSchedule(multiKeywordMessage, [
      "prabowo",
      "Gibran Rakabuming",
    ]);

    expect(sources).toHaveLength(20);
    expect(sources.filter((source) => source.query === "prabowo")).toHaveLength(10);
    expect(sources.filter((source) => source.query === "Gibran Rakabuming")).toHaveLength(10);
    expect(internals.scheduledPostLimits(multiKeywordMessage)).toEqual({ instagram: 20 });
  });

  it("backfills duplicate Dataset Center winners instead of treating engagement as a minimum", async () => {
    const post = (id: string, text: string, engagement: number) => ({
      id,
      platform: "instagram",
      text,
      normalizedCaption: text.toLocaleLowerCase("id-ID"),
      sourceUrl: `https://instagram.com/p/${id}`,
      authorDisplayName: id,
      authorUsername: id,
      thumbnailUrl: null,
      postedAt: new Date(),
      likeCount: BigInt(engagement),
      viewCount: BigInt(engagement),
      commentCount: BigInt(engagement),
      shareCount: BigInt(0),
      aiTopic: null,
      metadata: {},
      keyword: { keyword: text },
      comments: [],
    });
    const shared = [
      post("shared-1", "Prabowo membahas RUU Perampasan Aset", 10_000),
      post("shared-2", "Prabowo mendukung RUU Perampasan Aset", 9_000),
    ];
    const lowEngagement = [
      post("low-1", "Prabowo menyampaikan agenda pemerintahan", 0),
      post("low-2", "Prabowo menghadiri kegiatan publik", 0),
    ];
    const prisma = {
      datasetPost: {
        findMany: jest.fn(
          async (args: { where?: { platform?: string; OR?: Array<Record<string, unknown>> } }) => {
            if (args.where?.platform !== "instagram") return [];
            const serialized = JSON.stringify(args.where.OR ?? []);
            return serialized.toLocaleLowerCase("id-ID").includes("prabowo")
              ? [...shared, ...lowEngagement]
              : shared;
          },
        ),
      },
    };
    const processor = new SchedulerJobProcessor(
      {} as never,
      {} as never,
      {} as never,
      prisma as never,
    );
    const internals = processor as unknown as {
      datasetSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
      ): Promise<Array<Record<string, unknown>>>;
    };
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        relevanceMode: "broad",
        queryMode: "separate",
        queries: ["RUU Perampasan Aset", "Prabowo"],
        targetPerPlatform: 2,
        tasks: [],
      },
    };

    const sources = await internals.datasetSourcesForSchedule(value, [
      "RUU Perampasan Aset",
      "Prabowo",
    ]);

    expect(sources).toHaveLength(4);
    expect(sources.filter((source) => Number(source.likesCount) === 0)).toHaveLength(2);
  });

  it("validates the platform target once for every configured keyword", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      missionValidationTargetPerPlatform(value: SchedulerQueueMessage): number;
    };

    expect(
      internals.missionValidationTargetPerPlatform({
        ...message,
        configuration: {
          type: "engine_actor_group",
          queries: ["prabowo", "gibran"],
          targetPerPlatform: 10,
          tasks: [],
        },
      }),
    ).toBe(20);
  });

  it("caps report sources per keyword and canonicalizes X search operators", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      limitSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
        sources: Array<Record<string, unknown>>,
      ): Array<Record<string, unknown>>;
    };
    const multiKeywordMessage: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        queries: ["prabowo", "Gibran Rakabuming"],
        targetPerPlatform: 4,
        tasks: [
          {
            type: "engine_actor",
            platform: "twitter",
            actor: "twitter_search_tweets",
            mode: "async",
            params: {},
          },
        ],
      },
    };
    const sources = [
      ...Array.from({ length: 7 }, (_, index) => ({
        platform: "twitter",
        query: "prabowo -filter:retweets",
        matchedQueries: ["prabowo -filter:retweets"],
        caption: `Prabowo Subianto ${index}`,
        url: `https://x.com/media/status/p-${index}`,
        likesCount: 100 - index,
      })),
      ...Array.from({ length: 7 }, (_, index) => ({
        platform: "twitter",
        query: "Gibran Rakabuming -filter:retweets",
        matchedQueries: ["Gibran Rakabuming -filter:retweets"],
        caption: `Gibran Rakabuming ${index}`,
        url: `https://x.com/media/status/g-${index}`,
        likesCount: 100 - index,
      })),
    ];

    const limited = internals.limitSourcesForSchedule(
      multiKeywordMessage,
      ["prabowo", "Gibran Rakabuming"],
      sources,
    );

    expect(limited).toHaveLength(8);
    expect(
      limited.filter((source) => (source.matchedQueries as string[]).includes("prabowo")),
    ).toHaveLength(4);
    expect(
      limited.filter((source) => (source.matchedQueries as string[]).includes("Gibran Rakabuming")),
    ).toHaveLength(4);
    expect(limited.some((source) => String(source.query).includes("-filter:"))).toBe(false);
  });

  it("returns 40 posts for each of two keywords at a target of 10", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      limitSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
        sources: Array<Record<string, unknown>>,
      ): Array<Record<string, unknown>>;
    };
    const queries = ["prabowo", "gibran"];
    const platforms = ["instagram", "tiktok", "twitter", "news"];
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        queries,
        targetPerPlatform: 10,
        tasks: [],
      },
    };
    const sources = queries.flatMap((keyword) =>
      platforms.flatMap((platform) =>
        Array.from({ length: 12 }, (_, index) => ({
          platform,
          caption: keyword + " posting " + index,
          url: "https://example.com/" + platform + "/" + keyword + "/" + index,
          likesCount: 100 - index,
        })),
      ),
    );

    const limited = internals.limitSourcesForSchedule(value, queries, sources);

    expect(limited).toHaveLength(80);
    for (const keyword of queries) {
      expect(
        limited.filter((source) => (source.matchedQueries as string[]).includes(keyword)),
      ).toHaveLength(40);
      for (const platform of platforms) {
        expect(
          limited.filter(
            (source) =>
              source.platform === platform && (source.matchedQueries as string[]).includes(keyword),
          ),
        ).toHaveLength(10);
      }
    }
  });

  it("counts shared URLs once per matched keyword for platform coverage", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      limitSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
        sources: Array<Record<string, unknown>>,
      ): Array<Record<string, unknown>>;
      keywordPlatformCoverage(
        value: SchedulerQueueMessage,
        sources: Array<Record<string, unknown>>,
      ): Record<string, number>;
    };
    const queries = ["prabowo", "gibran"];
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        queries,
        targetPerPlatform: 10,
        tasks: [],
      },
    };
    const sources = [
      ...Array.from({ length: 9 }, (_, index) => ({
        platform: "instagram",
        caption: `Prabowo posting ${index}`,
        url: `https://instagram.com/p/prabowo-${index}`,
      })),
      ...Array.from({ length: 9 }, (_, index) => ({
        platform: "instagram",
        caption: `Gibran posting ${index}`,
        url: `https://instagram.com/p/gibran-${index}`,
      })),
      {
        platform: "instagram",
        caption: "Prabowo dan Gibran menghadiri agenda bersama",
        url: "https://instagram.com/p/shared",
      },
    ];

    const limited = internals.limitSourcesForSchedule(value, queries, sources);
    const coverage = internals.keywordPlatformCoverage(value, limited);

    expect(limited).toHaveLength(19);
    expect(
      limited.filter((source) => (source.matchedQueries as string[]).includes("prabowo")),
    ).toHaveLength(10);
    expect(
      limited.filter((source) => (source.matchedQueries as string[]).includes("gibran")),
    ).toHaveLength(10);
    expect(coverage).toEqual({ instagram: 20 });
  });

  it("rejects a source whose crawler label matches but content is unrelated", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      limitSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
        sources: Array<Record<string, unknown>>,
      ): Array<Record<string, unknown>>;
    };
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        relevanceMode: "strict",
        targetPerPlatform: 5,
        tasks: [],
      },
    };

    const limited = internals.limitSourcesForSchedule(
      value,
      ["RUU Perampasan Aset"],
      [
        {
          platform: "tiktok",
          query: "RUU Perampasan Aset",
          matchedQueries: ["RUU Perampasan Aset"],
          caption: "Polisi menangkap pelaku pencurian brankas di kampus.",
          url: "https://www.tiktok.com/@media/video/1",
        },
        {
          platform: "tiktok",
          query: "RUU Perampasan Aset",
          matchedQueries: ["RUU Perampasan Aset"],
          caption: "DPR kembali membahas RUU Perampasan Aset.",
          url: "https://www.tiktok.com/@media/video/2",
        },
      ],
    );

    expect(limited).toEqual([
      expect.objectContaining({ url: "https://www.tiktok.com/@media/video/2" }),
    ]);
  });

  it("excludes fresh engine records outside the scheduler date range", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-08-09T03:00:00.000Z"));
    try {
      const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
      const internals = processor as unknown as {
        limitSourcesForSchedule(
          value: SchedulerQueueMessage,
          queries: string[],
          sources: Array<Record<string, unknown>>,
        ): Array<Record<string, unknown>>;
      };
      const value: SchedulerQueueMessage = {
        ...message,
        queuedAt: "2026-08-09T03:00:00.000Z",
        configuration: {
          type: "engine_actor_group",
          queries: ["BEM UI"],
          dateRangeMode: "custom",
          lookbackDays: 9,
          dateFrom: "2026-08-01",
          dateTo: "2026-08-09",
          targetPerPlatform: 10,
          tasks: [],
        },
      };

      const limited = internals.limitSourcesForSchedule(
        value,
        ["BEM UI"],
        [
          {
            platform: "instagram",
            caption: "BEM UI menyampaikan aspirasi mahasiswa",
            postedAt: "2026-08-09T10:00:00.000+07:00",
            url: "https://www.instagram.com/p/in-range/",
          },
          {
            platform: "instagram",
            caption: "BEM UI menyampaikan aspirasi mahasiswa",
            postedAt: "2026-07-31T23:59:59.000+07:00",
            url: "https://www.instagram.com/p/out-of-range/",
          },
          {
            platform: "news",
            caption: "BEM UI menyampaikan aspirasi mahasiswa",
            postedAt: "",
            url: "https://news.example.com/missing-date",
          },
        ],
      );

      expect(limited).toEqual([
        expect.objectContaining({ url: "https://www.instagram.com/p/in-range/" }),
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("selects Instagram display results by likes, comments, and shares with views as tie-breaker", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      limitSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
        sources: Array<Record<string, unknown>>,
      ): Array<Record<string, unknown>>;
    };
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        queries: ["prabowo"],
        targetPerPlatform: 2,
        tasks: [
          {
            type: "engine_actor",
            platform: "instagram",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "prabowo", max_posts: 2 },
          },
        ],
      },
    };
    const limited = internals.limitSourcesForSchedule(
      value,
      ["prabowo"],
      [
        {
          platform: "instagram",
          caption: "Prabowo dengan views saja",
          url: "https://instagram.com/p/views",
          viewsCount: 1_000_000,
        },
        {
          platform: "instagram",
          caption: "Prabowo dengan komentar tertinggi",
          url: "https://instagram.com/p/comments",
          commentsCount: 500,
          viewsCount: 100,
        },
        {
          platform: "instagram",
          caption: "Prabowo dengan interaksi campuran",
          url: "https://instagram.com/p/mixed",
          likesCount: 400,
          sharesCount: 100,
          viewsCount: 1_000,
        },
      ],
    );

    expect(limited.map((source) => source.url)).toEqual([
      "https://instagram.com/p/mixed",
      "https://instagram.com/p/comments",
    ]);
  });

  it("applies broad Instagram ranking after merged schedule sources without changing source shape", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      limitSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
        sources: Array<Record<string, unknown>>,
      ): Array<Record<string, unknown>>;
    };
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        relevanceMode: "broad",
        queries: ["gibran"],
        targetPerPlatform: 2,
        tasks: [],
      },
    };
    const limited = internals.limitSourcesForSchedule(
      value,
      ["gibran"],
      [
        {
          platform: "instagram",
          author: "source-a",
          caption: "Gibran membahas program pemerintah",
          url: "https://instagram.com/p/high",
          likesCount: 20_000,
          commentsCount: 2_000,
          viewsCount: 300_000,
        },
        {
          platform: "instagram",
          author: "source-b",
          caption: "Gibran menyampaikan kebijakan publik",
          url: "https://instagram.com/p/medium",
          likesCount: 10_000,
          commentsCount: 1_000,
          viewsCount: 100_000,
        },
        {
          platform: "instagram",
          author: "source-c",
          caption: "Gibran menghadiri agenda pemerintahan",
          url: "https://instagram.com/p/low",
          likesCount: 10,
          commentsCount: 1,
          viewsCount: 100,
        },
      ],
    );

    expect(limited.map((source) => source.url)).toEqual([
      "https://instagram.com/p/high",
      "https://instagram.com/p/medium",
    ]);
    expect(limited[0]).not.toHaveProperty("selection_score");
    expect(limited[0]).not.toHaveProperty("ranking_weights");
  });

  it("keeps all relevant Instagram and Twitter results for the Umum schedule filter", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      limitSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
        sources: Array<Record<string, unknown>>,
      ): Array<Record<string, unknown>>;
    };
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        relevanceMode: "broad",
        queries: ["Karhutla Riau"],
        targetPerPlatform: 50,
        tasks: [
          {
            type: "engine_actor",
            platform: "instagram",
            actor: "hashtag_search",
            mode: "async",
            params: { hashtag: "karhutlariau", max_posts: 50 },
          },
          {
            type: "engine_actor",
            platform: "twitter",
            actor: "twitter_search_tweets",
            mode: "async",
            params: { keyword: "Karhutla Riau", limit: 50 },
          },
        ],
      },
    };
    const sources = [
      ...Array.from({ length: 21 }, (_, index) => ({
        platform: "instagram",
        caption: `Update #karhutlariau ${index}`,
        authorUsername: index === 0 ? "kompascom" : `instagram-${index}`,
        url: `https://instagram.com/p/karhutla-riau-${index}`,
        likesCount: 0,
        commentsCount: 0,
        viewsCount: 0,
      })),
      ...Array.from({ length: 17 }, (_, index) => ({
        platform: "twitter",
        caption: `Karhutla Riau ${index}`,
        authorUsername: index === 0 ? "detikcom" : `twitter-${index}`,
        url: `https://x.com/twitter-${index}/status/${index}`,
        likesCount: 0,
        commentsCount: 0,
        viewsCount: 0,
      })),
      {
        platform: "twitter",
        caption: "Karhutla Kalimantan saja",
        authorUsername: "unrelated",
        url: "https://x.com/unrelated/status/999",
      },
    ];

    const limited = internals.limitSourcesForSchedule(value, ["Karhutla Riau"], sources);

    expect(limited.filter((source) => source.platform === "instagram")).toHaveLength(21);
    expect(limited.filter((source) => source.platform === "twitter")).toHaveLength(17);
    expect(limited).toHaveLength(38);
    expect(limited.some((source) => source.authorUsername === "kompascom")).toBe(true);
    expect(limited.some((source) => source.authorUsername === "detikcom")).toBe(true);
    expect(limited.some((source) => source.authorUsername === "unrelated")).toBe(false);
  });

  it("backfills duplicate broad-query winners with lower-engagement posts when no minimum is set", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      limitSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
        sources: Array<Record<string, unknown>>,
      ): Array<Record<string, unknown>>;
    };
    const queries = ["RUU Perampasan Aset", "Prabowo"];
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        relevanceMode: "broad",
        queryMode: "separate",
        queries,
        targetPerPlatform: 2,
        tasks: [],
      },
    };
    const sources = (["instagram", "twitter"] as const).flatMap((platform) => [
      ...Array.from({ length: 2 }, (_, index) => ({
        platform,
        caption: `Prabowo membahas RUU Perampasan Aset ${index}`,
        authorUsername: `${platform}-shared-${index}`,
        url:
          platform === "instagram"
            ? `https://instagram.com/p/shared-${index}`
            : `https://x.com/shared/status/${index}`,
        likesCount: 10_000 - index,
        commentsCount: 1_000 - index,
        metricAvailability: ["likes", "comments"],
      })),
      ...Array.from({ length: 2 }, (_, index) => ({
        platform,
        caption: `Prabowo menyampaikan agenda pemerintahan ${index}`,
        authorUsername: `${platform}-low-${index}`,
        url:
          platform === "instagram"
            ? `https://instagram.com/p/low-${index}`
            : `https://x.com/low/status/${index + 10}`,
        likesCount: 0,
        commentsCount: 0,
        metricAvailability: ["likes", "comments"],
      })),
    ]);

    const limited = internals.limitSourcesForSchedule(value, queries, sources);

    for (const platform of ["instagram", "twitter"]) {
      const platformSources = limited.filter((source) => source.platform === platform);
      expect(platformSources).toHaveLength(4);
      expect(platformSources.filter((source) => Number(source.likesCount) === 0)).toHaveLength(2);
    }
  });

  it("uses Dataset Center first and still refreshes a platform whose stored target is met", async () => {
    const repository = {
      updateMissionProgress: jest.fn(async () => undefined),
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, {} as never);
    const executeTask = jest.fn(
      async (_message: SchedulerQueueMessage, task: { platform: string }) => ({
        jobId: `${task.platform}-job`,
        registryJobId: `${task.platform}-registry`,
        platform: task.platform,
        actor: "keyword_search",
        query: "TNI",
        status: "completed",
        records: 3,
      }),
    );
    const internals = processor as unknown as {
      executeEngineJobs(
        value: SchedulerQueueMessage,
        existing: [],
        datasetCounts: Record<string, number>,
      ): Promise<{ jobs: unknown[] }>;
      executeTask: typeof executeTask;
    };
    internals.executeTask = executeTask;

    const result = await internals.executeEngineJobs(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          query: "TNI",
          queries: ["TNI"],
          targetPerPlatform: 5,
          tasks: [
            {
              type: "engine_actor",
              platform: "tiktok",
              actor: "keyword_search",
              mode: "async",
              params: { keyword: "TNI", max_posts: 5 },
            },
          ],
        },
      },
      [],
      { tiktok: 5, news: 5 },
    );

    expect(result.jobs).toEqual([
      expect.objectContaining({ platform: "news", records: 3 }),
      expect.objectContaining({ platform: "tiktok", records: 3 }),
    ]);
    expect(executeTask).toHaveBeenCalledTimes(2);
    expect(repository.updateMissionProgress).toHaveBeenCalledWith(
      "workspace-1",
      "execution-1",
      expect.objectContaining({
        currentPlatform: "tiktok",
        currentTask: expect.stringContaining("tiktok untuk TNI"),
        datasets: { tiktok: 5, news: 5 },
      }),
      undefined,
    );
    expect(repository.updateMissionProgress).toHaveBeenCalledWith(
      "workspace-1",
      "execution-1",
      expect.objectContaining({
        scrapedDatasets: { tiktok: 3 },
      }),
      undefined,
    );
  });

  it("runs Instagram with News first, then TikTok with Twitter", async () => {
    const repository = {
      updateMissionProgress: jest.fn(async () => undefined),
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, {} as never);
    const started: string[] = [];
    const retryLimits = new Map<string, number>();
    let releaseFirstWave!: () => void;
    const firstWaveGate = new Promise<void>((resolve) => {
      releaseFirstWave = resolve;
    });
    const executeTask = jest.fn(
      async (taskMessage: SchedulerQueueMessage, task: { platform: string }) => {
        started.push(task.platform);
        retryLimits.set(task.platform, taskMessage.maxRetries);
        if (task.platform === "instagram" || task.platform === "news") {
          await firstWaveGate;
        }
        return {
          jobId: `${task.platform}-job`,
          registryJobId: `${task.platform}-registry`,
          platform: task.platform,
          actor: "keyword_search",
          query: "KKB Papua",
          status: "completed",
          records: 1,
        };
      },
    );
    const internals = processor as unknown as {
      executeEngineJobs(value: SchedulerQueueMessage, existing: []): Promise<{ jobs: unknown[] }>;
      executeTask: typeof executeTask;
    };
    internals.executeTask = executeTask;
    const platforms = ["instagram", "tiktok", "twitter", "news"] as const;
    const running = internals.executeEngineJobs(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          relevanceMode: "broad",
          query: "KKB Papua",
          queries: ["KKB Papua"],
          targetPerPlatform: 10,
          tasks: platforms.map((platform) => ({
            type: "engine_actor" as const,
            platform,
            actor: platform === "twitter" ? "twitter_search_tweets" : "keyword_search",
            mode: "async" as const,
            params: { keyword: "KKB Papua", max_posts: 10 },
          })),
        },
      },
      [],
    );

    for (let attempt = 0; attempt < 10 && started.length < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(started).toEqual(["instagram", "news"]);
    releaseFirstWave();
    await running;
    expect(started).toEqual(["instagram", "news", "tiktok", "twitter"]);
    expect(retryLimits.get("tiktok")).toBe(0);
    expect(retryLimits.get("twitter")).toBe(message.maxRetries);
    const progressCalls = repository.updateMissionProgress.mock.calls as unknown as Array<
      [string, string, { scrapedDatasets?: Record<string, number> }]
    >;
    const scrapeSnapshots = progressCalls
      .map((call) => call[2])
      .filter((state) => state.scrapedDatasets)
      .map((state) => state.scrapedDatasets);
    expect(scrapeSnapshots.at(-1)).toEqual({
      instagram: 1,
      tiktok: 1,
      twitter: 1,
      news: 1,
    });
  });

  it("continues the paired acquisition waves when one platform lane throws", async () => {
    const repository = {
      updateMissionProgress: jest.fn(async () => undefined),
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, {} as never);
    const executeTask = jest.fn(
      async (_message: SchedulerQueueMessage, task: { platform: string }) => {
        if (task.platform === "news") throw new Error("provider sementara tidak tersedia");
        return {
          jobId: `${task.platform}-job`,
          registryJobId: `${task.platform}-registry`,
          platform: task.platform,
          actor: "keyword_search",
          query: "KKB Papua",
          status: "completed",
          records: 1,
        };
      },
    );
    const internals = processor as unknown as {
      executeEngineJobs(
        value: SchedulerQueueMessage,
        existing: [],
      ): Promise<{ jobs: Array<{ platform: string; status: string }> }>;
      executeTask: typeof executeTask;
    };
    internals.executeTask = executeTask;
    const platforms = ["instagram", "tiktok", "twitter", "news"] as const;

    const result = await internals.executeEngineJobs(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          relevanceMode: "broad",
          query: "KKB Papua",
          queries: ["KKB Papua"],
          targetPerPlatform: 10,
          tasks: platforms.map((platform) => ({
            type: "engine_actor" as const,
            platform,
            actor: platform === "twitter" ? "twitter_search_tweets" : "keyword_search",
            mode: "async" as const,
            params: { keyword: "KKB Papua", max_posts: 10 },
          })),
        },
      },
      [],
    );

    expect(executeTask).toHaveBeenCalledTimes(4);
    expect(result.jobs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ platform: "news", status: "failed" }),
        expect.objectContaining({ platform: "twitter", status: "completed" }),
      ]),
    );
  });

  it("does not use aggregate cache counts as proof of Natural AND coverage", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      preloadedCoverageForQuery(
        sources: Array<Record<string, unknown>>,
        counts: Record<string, number>,
        platform: string,
        query: string,
        queryCount: number,
        mode: "single" | "all_terms" | "separate",
      ): number;
    };

    expect(
      internals.preloadedCoverageForQuery(
        [],
        { instagram: 50 },
        "instagram",
        "Karhutla Sumsel",
        1,
        "all_terms",
      ),
    ).toBe(0);
    expect(
      internals.preloadedCoverageForQuery(
        [{ platform: "instagram", caption: "Pantauan #KarhutlaSumsel hari ini" }],
        { instagram: 50 },
        "instagram",
        "Karhutla Sumsel",
        1,
        "all_terms",
      ),
    ).toBe(1);
  });

  it("refreshes every platform once even when only one Dataset Center pool is incomplete", async () => {
    const repository = {
      updateMissionProgress: jest.fn(async () => undefined),
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
    );
    const executeTask = jest.fn(
      async (_message: SchedulerQueueMessage, task: { platform: string }) => ({
        jobId: `${task.platform}-job`,
        registryJobId: `${task.platform}-registry`,
        platform: task.platform,
        actor: "twitter_search_tweets",
        query: "BEM UI",
        status: "completed",
        records: 1,
      }),
    );
    const internals = processor as unknown as {
      executeEngineJobs(
        value: SchedulerQueueMessage,
        existing: [],
        datasetCounts: Record<string, number>,
        datasetSources: Array<Record<string, unknown>>,
      ): Promise<{ jobs: unknown[] }>;
      executeTask: typeof executeTask;
    };
    internals.executeTask = executeTask;
    const platforms = ["instagram", "tiktok", "twitter", "news"] as const;
    const sources = platforms.flatMap((platform) =>
      Array.from({ length: platform === "twitter" ? 9 : 10 }, (_, index) => ({
        platform,
        query: "BEM UI",
        matchedQueries: ["BEM UI"],
        caption: `BEM UI ${platform} ${index}`,
        url: `https://example.com/${platform}/${index}`,
      })),
    );

    const result = await internals.executeEngineJobs(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          relevanceMode: "broad",
          query: "BEM UI",
          queries: ["BEM UI"],
          targetPerPlatform: 10,
          tasks: platforms.map((platform) => ({
            type: "engine_actor" as const,
            platform,
            actor: platform === "twitter" ? "twitter_search_tweets" : "keyword_search",
            mode: "async" as const,
            params: {
              keyword: "BEM UI",
              ...(platform === "news" ? { max_articles: 10 } : { max_posts: 10 }),
            },
          })),
        },
      },
      [],
      { instagram: 10, tiktok: 10, twitter: 9, news: 10 },
      sources,
    );

    expect(executeTask).toHaveBeenCalledTimes(4);
    expect(executeTask.mock.calls.map((call) => call[1].platform)).toEqual([
      "instagram",
      "news",
      "tiktok",
      "twitter",
    ]);
    expect(result.jobs).toHaveLength(4);
  });

  it("runs one Natural AND refresh for every platform despite a complete prior snapshot", async () => {
    const repository = {
      updateMissionProgress: jest.fn(async () => undefined),
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, {} as never);
    const executeTask = jest.fn(
      async (_message: SchedulerQueueMessage, task: { platform: string }) => ({
        jobId: `${task.platform}-job`,
        registryJobId: `${task.platform}-registry`,
        platform: task.platform,
        actor: "keyword_search",
        query: "Demo Mahasiswa",
        status: "completed",
        records: 7,
      }),
    );
    const internals = processor as unknown as {
      executeEngineJobs(
        value: SchedulerQueueMessage,
        existing: [],
        datasetCounts: Record<string, number>,
        datasetSources: Array<Record<string, unknown>>,
      ): Promise<{ jobs: unknown[] }>;
      executeTask: typeof executeTask;
    };
    internals.executeTask = executeTask;
    const platforms = ["instagram", "tiktok", "twitter", "news"] as const;
    const result = await internals.executeEngineJobs(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          queryMode: "all_terms",
          query: "Demo Mahasiswa",
          queries: ["Demo Mahasiswa"],
          targetPerPlatform: 50,
          tasks: platforms.map((platform) => ({
            type: "engine_actor" as const,
            platform,
            actor: platform === "twitter" ? "twitter_search_tweets" : "keyword_search",
            mode: "async" as const,
            params: {
              keyword: "Demo Mahasiswa",
              ...(platform === "news" ? { max_articles: 50 } : { max_posts: 50 }),
            },
          })),
        },
      },
      [],
      { instagram: 50, tiktok: 50, twitter: 50, news: 50 },
      platforms.flatMap((platform) =>
        Array.from({ length: 50 }, (_, index) => ({
          platform,
          query: "Demo Mahasiswa",
          matchedQueries: ["Demo Mahasiswa"],
          caption: `Demo Mahasiswa ${platform}`,
          url: `https://example.com/${platform}/${index}`,
        })),
      ),
    );

    expect(executeTask).toHaveBeenCalledTimes(4);
    expect(result.jobs).toHaveLength(4);
    expect(executeTask.mock.calls.map((call) => call[1].platform)).toEqual([
      "instagram",
      "news",
      "tiktok",
      "twitter",
    ]);
  });

  it("runs one refresh per keyword and platform in Separate mode despite complete snapshots", async () => {
    const repository = {
      updateMissionProgress: jest.fn(async () => undefined),
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, {} as never);
    const executeTask = jest.fn(
      async (
        _message: SchedulerQueueMessage,
        task: { platform: string; params: Record<string, unknown> },
      ) => ({
        jobId: `${task.platform}-${String(task.params.schedule_query)}-job`,
        registryJobId: `${task.platform}-${String(task.params.schedule_query)}-registry`,
        platform: task.platform,
        actor: "keyword_search",
        query: String(task.params.schedule_query),
        status: "completed",
        records: 5,
      }),
    );
    const internals = processor as unknown as {
      executeEngineJobs(
        value: SchedulerQueueMessage,
        existing: [],
        datasetCounts: Record<string, number>,
        datasetSources: Array<Record<string, unknown>>,
      ): Promise<{ jobs: Array<{ platform: string; query: string }> }>;
      executeTask: typeof executeTask;
    };
    internals.executeTask = executeTask;
    const platforms = ["instagram", "tiktok", "twitter", "news"] as const;
    const queries = ["Polemik Data Desil", "Bansos Tidak Tepat Sasaran"];
    const sources = queries.flatMap((query) =>
      platforms.flatMap((platform) =>
        Array.from({ length: 5 }, (_, index) => ({
          platform,
          query,
          matchedQueries: [query],
          caption: `${query} ${platform} ${index}`,
          url: `https://example.com/${platform}/${encodeURIComponent(query)}/${index}`,
        })),
      ),
    );

    const result = await internals.executeEngineJobs(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          queryMode: "separate",
          query: queries.join(", "),
          queries,
          targetPerPlatform: 5,
          tasks: queries.flatMap((query) =>
            platforms.map((platform) => ({
              type: "engine_actor" as const,
              platform,
              actor: platform === "twitter" ? "twitter_search_tweets" : "keyword_search",
              mode: "async" as const,
              params: { schedule_query: query, keyword: query, max_posts: 5 },
            })),
          ),
        },
      },
      [],
      { instagram: 10, tiktok: 10, twitter: 10, news: 10 },
      sources,
    );

    expect(executeTask).toHaveBeenCalledTimes(8);
    expect(result.jobs).toHaveLength(8);
    expect(result.jobs.map((job) => `${job.query}:${job.platform}`)).toEqual(
      queries.flatMap((query) =>
        (["instagram", "news", "tiktok", "twitter"] as const).map(
          (platform) => `${query}:${platform}`,
        ),
      ),
    );
  });

  it("reuses complete Dataset Center coverage and backfills every incomplete platform", async () => {
    const repository = {
      updateMissionProgress: jest.fn(async () => undefined),
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, {} as never);
    const executeTask = jest.fn(
      async (_message: SchedulerQueueMessage, task: { platform: string }) => ({
        jobId: `${task.platform}-job`,
        registryJobId: `${task.platform}-registry`,
        platform: task.platform,
        actor: "keyword_search",
        query: "Demo Mahasiswa",
        status: "completed",
        records: 1,
      }),
    );
    const internals = processor as unknown as {
      executeEngineJobs(
        value: SchedulerQueueMessage,
        existing: [],
        datasetCounts: Record<string, number>,
        datasetSources: Array<Record<string, unknown>>,
      ): Promise<{ jobs: Array<{ platform: string }> }>;
      executeTask: typeof executeTask;
    };
    internals.executeTask = executeTask;
    const platforms = ["instagram", "tiktok", "twitter", "news"] as const;

    const result = await internals.executeEngineJobs(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          query: "Demo Mahasiswa",
          queries: ["Demo Mahasiswa"],
          targetPerPlatform: 50,
          tasks: platforms.map((platform) => ({
            type: "engine_actor" as const,
            platform,
            actor: platform === "twitter" ? "twitter_search_tweets" : "keyword_search",
            mode: "async" as const,
            params: { keyword: "Demo Mahasiswa", max_posts: 50 },
          })),
        },
      },
      [],
      { instagram: 1, tiktok: 0, twitter: 0, news: 0 },
      [
        {
          platform: "instagram",
          query: "Demo Mahasiswa",
          matchedQueries: ["Demo Mahasiswa"],
          caption: "Demo Mahasiswa Instagram",
          url: "https://example.com/instagram/1",
        },
      ],
    );

    expect(executeTask).toHaveBeenCalledTimes(4);
    expect(executeTask.mock.calls.map((call) => call[1].platform)).toEqual([
      "instagram",
      "news",
      "tiktok",
      "twitter",
    ]);
    expect(executeTask.mock.calls.map((call) => call[0].maxRetries)).toEqual([1, 1, 0, 1]);
    expect(result.jobs.map((job) => job.platform)).toEqual([
      "instagram",
      "news",
      "tiktok",
      "twitter",
    ]);
  });

  it("selects comment targets only from schedule platforms, query, date range, and exclusions", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-08-10T03:00:00.000Z"));
    try {
      const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
      const internals = processor as unknown as {
        eligibleScheduledCommentSources(
          value: SchedulerQueueMessage,
          sources: Array<Record<string, unknown>>,
        ): Array<Record<string, unknown>>;
      };
      const value: SchedulerQueueMessage = {
        ...message,
        queuedAt: "2026-08-10T03:00:00.000Z",
        configuration: {
          type: "engine_actor_group",
          query: "Demo Mahasiswa",
          queries: ["Demo Mahasiswa"],
          dateRangeMode: "custom",
          lookbackDays: 7,
          dateFrom: "2026-08-04",
          dateTo: "2026-08-10",
          excludedTerms: ["spam"],
          displayFilters: { tiktok: { minLikes: 100 } },
          targetPerPlatform: 50,
          tasks: ["instagram", "tiktok"].map((platform) => ({
            type: "engine_actor" as const,
            platform: platform as "instagram" | "tiktok",
            actor: "keyword_search",
            mode: "async" as const,
            params: { keyword: "Demo Mahasiswa", max_posts: 50 },
          })),
        },
      };
      const selected = internals.eligibleScheduledCommentSources(value, [
        {
          platform: "instagram",
          query: "Demo Mahasiswa",
          caption: "Demo Mahasiswa berlangsung tertib",
          postedAt: "2026-08-09T03:00:00.000Z",
          commentsCount: 12,
          url: "https://www.instagram.com/p/valid/",
        },
        {
          platform: "tiktok",
          query: "Demo Mahasiswa",
          caption: "Demo Mahasiswa terbaru",
          postedAt: "2026-08-08T03:00:00.000Z",
          likesCount: 150,
          commentsCount: 8,
          url: "https://www.tiktok.com/@media/video/valid",
        },
        {
          platform: "tiktok",
          query: "Demo Mahasiswa",
          caption: "Demo Mahasiswa ramai ditonton tanpa komentar",
          postedAt: "2026-08-08T03:00:00.000Z",
          likesCount: 500,
          commentsCount: 0,
          url: "https://www.tiktok.com/@media/video/no-comments",
        },
        {
          platform: "tiktok",
          query: "Demo Mahasiswa",
          caption: "Demo Mahasiswa di bawah ambang engagement",
          postedAt: "2026-08-08T03:00:00.000Z",
          likesCount: 99,
          url: "https://www.tiktok.com/@media/video/below-threshold",
        },
        {
          platform: "tiktok",
          query: "Demo Mahasiswa",
          caption: "Demo Mahasiswa tanpa metrik dari provider",
          postedAt: "2026-08-08T03:00:00.000Z",
          metricAvailability: [],
          url: "https://www.tiktok.com/@media/video/metrics-unknown",
        },
        {
          platform: "tiktok",
          query: "Demo Mahasiswa",
          caption: "Demo Mahasiswa lama",
          postedAt: "2026-08-03T03:00:00.000Z",
          url: "https://www.tiktok.com/@media/video/old",
        },
        {
          platform: "tiktok",
          query: "Demo Mahasiswa",
          caption: "Demo Mahasiswa spam promosi",
          postedAt: "2026-08-08T03:00:00.000Z",
          url: "https://www.tiktok.com/@media/video/spam",
        },
        {
          platform: "twitter",
          query: "Demo Mahasiswa",
          caption: "Demo Mahasiswa",
          postedAt: "2026-08-08T03:00:00.000Z",
          url: "https://x.com/media/status/not-selected",
        },
      ]);

      expect(selected.map((source) => source.url)).toEqual([
        "https://www.instagram.com/p/valid/",
        "https://www.tiktok.com/@media/video/valid",
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("hydrates unknown social metrics before applying the hard engagement filter", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
      updateMissionProgress: jest.fn(async () => undefined),
    };
    const reports = {
      scrapingResults: jest.fn(async () => ({
        pending: 0,
        items: [
          {
            kind: "search",
            platform: "tiktok",
            query: "Jokowi Gibran",
            result: {
              result: [
                {
                  url: "https://www.tiktok.com/@media/video/metric-unknown",
                  caption: "Jokowi bersama Gibran",
                  create_time_iso: "2026-08-30T03:00:00.000Z",
                  digg_count: 150,
                  comment_count: 75,
                },
              ],
            },
          },
        ],
      })),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, reports as never);
    const executeTask = jest.fn(async (_value, task: { platform: string; actor: string }) => ({
      jobId: "metric-job",
      registryJobId: "metric-registry",
      platform: task.platform,
      actor: task.actor,
      query: "Jokowi Gibran",
      status: "completed",
      records: 1,
    }));
    const internals = processor as unknown as {
      executeTask: typeof executeTask;
      hydrateScheduledMetrics(
        value: SchedulerQueueMessage,
        queries: string[],
        sources: Array<Record<string, unknown>>,
        existing: [],
      ): Promise<{
        sources: Array<Record<string, unknown>>;
        jobs: Array<{ purpose?: string }>;
        attempted: Record<string, number>;
        succeeded: Record<string, number>;
      }>;
      passesScheduledDisplayFilter(
        value: SchedulerQueueMessage,
        source: Record<string, unknown>,
      ): boolean;
    };
    internals.executeTask = executeTask;
    const value: SchedulerQueueMessage = {
      ...message,
      queuedAt: "2026-09-02T12:00:00.000Z",
      configuration: {
        type: "engine_actor_group",
        query: "Jokowi Gibran",
        queries: ["Jokowi Gibran"],
        queryMode: "all_terms",
        relevanceMode: "broad",
        dateFrom: "2026-08-20",
        dateTo: "2026-09-02",
        targetPerPlatform: 1,
        displayFilters: { tiktok: { minLikes: 100, minComments: 50 } },
        tasks: [
          {
            type: "engine_actor",
            platform: "tiktok",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "Jokowi Gibran" },
          },
        ],
      },
    };
    const hydrated = await internals.hydrateScheduledMetrics(
      value,
      ["Jokowi Gibran"],
      [
        {
          platform: "tiktok",
          caption: "Jokowi bersama Gibran",
          postedAt: "2026-08-30T03:00:00.000Z",
          metricAvailability: [],
          url: "https://www.tiktok.com/@media/video/metric-unknown",
        },
      ],
      [],
    );

    expect(executeTask).toHaveBeenCalledTimes(1);
    expect(executeTask.mock.calls[0]?.[1]).toMatchObject({
      actor: "video_detail",
      params: expect.objectContaining({ scheduler_metric_hydration: true }),
    });
    expect(hydrated.jobs[0]).toMatchObject({ purpose: "metric_hydration" });
    expect(hydrated.attempted.tiktok).toBe(1);
    expect(hydrated.succeeded.tiktok).toBe(1);
    expect(
      hydrated.sources.some((source) => internals.passesScheduledDisplayFilter(value, source)),
    ).toBe(true);
  });

  it("treats observed zero metrics as known but never as engagement-qualified", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      scheduledDisplayMetricsComplete(
        value: SchedulerQueueMessage,
        source: Record<string, unknown>,
      ): boolean;
      passesScheduledDisplayFilter(
        value: SchedulerQueueMessage,
        source: Record<string, unknown>,
      ): boolean;
    };
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        displayFilters: { twitter: { minLikes: 100, minComments: 50 } },
        tasks: [],
      },
    };
    const source = {
      platform: "twitter",
      likesCount: 0,
      commentsCount: 0,
      metricAvailability: ["likes", "comments"],
    };

    expect(internals.scheduledDisplayMetricsComplete(value, source)).toBe(true);
    expect(internals.passesScheduledDisplayFilter(value, source)).toBe(false);
  });

  it("accepts a post when either configured engagement threshold passes", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      scheduledDisplayMetricsComplete(
        value: SchedulerQueueMessage,
        source: Record<string, unknown>,
      ): boolean;
      passesScheduledDisplayFilter(
        value: SchedulerQueueMessage,
        source: Record<string, unknown>,
      ): boolean;
    };
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        displayFilters: { twitter: { minLikes: 100, minComments: 50 } },
        tasks: [],
      },
    };
    const likesOnly = {
      platform: "twitter",
      likesCount: 120,
      metricAvailability: ["likes"],
    };
    const commentsOnly = {
      platform: "twitter",
      commentsCount: 60,
      metricAvailability: ["comments"],
    };

    expect(internals.passesScheduledDisplayFilter(value, likesOnly)).toBe(true);
    expect(internals.scheduledDisplayMetricsComplete(value, likesOnly)).toBe(true);
    expect(internals.passesScheduledDisplayFilter(value, commentsOnly)).toBe(true);
    expect(internals.scheduledDisplayMetricsComplete(value, commentsOnly)).toBe(true);
  });

  it("rejects display engagement thresholds at the engine dispatch boundary", async () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const executeTask = (
      processor as unknown as {
        executeTask(
          value: SchedulerQueueMessage,
          task: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>[number],
          existing: [],
        ): Promise<unknown>;
      }
    ).executeTask.bind(processor);

    await expect(
      executeTask(
        message,
        {
          type: "engine_actor",
          platform: "twitter",
          actor: "twitter_search_tweets",
          mode: "async",
          params: { keyword: "Jokowi Gibran", minLikes: 100 },
        },
        [],
      ),
    ).rejects.toThrow("Display engagement filter tidak boleh dikirim ke engine");
  });

  it("rejects nested Schedule date filters at the engine dispatch boundary", async () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const executeTask = (
      processor as unknown as {
        executeTask(
          value: SchedulerQueueMessage,
          task: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>[number],
          existing: [],
        ): Promise<unknown>;
      }
    ).executeTask.bind(processor);

    await expect(
      executeTask(
        message,
        {
          type: "engine_actor",
          platform: "twitter",
          actor: "twitter_search_tweets",
          mode: "async",
          params: {
            keyword: "Jokowi Gibran",
            continuation: { round: 1, date_from: "2026-08-01" },
          },
        },
        [],
      ),
    ).rejects.toThrow("Filter tanggal Schedule tidak boleh dikirim ke engine");
  });

  it("reports raw, date, relevance, hydration, and final counts in one selection funnel", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const funnelForSchedule = (
      processor as unknown as {
        selectionFunnelForSchedule(
          value: SchedulerQueueMessage,
          queries: string[],
          candidates: Array<Record<string, unknown>>,
          finalSources: Array<Record<string, unknown>>,
          jobs: Array<Record<string, unknown>>,
          cached: Array<Record<string, unknown>>,
          hydration: Record<string, unknown>,
        ): Record<string, Record<string, unknown>>;
      }
    ).selectionFunnelForSchedule.bind(processor);
    const value: SchedulerQueueMessage = {
      ...message,
      queuedAt: "2026-09-02T12:00:00.000Z",
      configuration: {
        type: "engine_actor_group",
        query: "Jokowi Gibran",
        queries: ["Jokowi Gibran"],
        queryMode: "all_terms",
        dateFrom: "2026-08-20",
        dateTo: "2026-09-02",
        targetPerPlatform: 50,
        displayFilters: { tiktok: { minLikes: 100, minComments: 50 } },
        tasks: [
          {
            type: "engine_actor",
            platform: "tiktok",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "Jokowi Gibran" },
          },
        ],
      },
    };
    const funnel = funnelForSchedule(
      value,
      ["Jokowi Gibran"],
      [
        {
          platform: "tiktok",
          caption: "Jokowi Gibran di luar periode",
          postedAt: "2026-08-03T03:00:00.000Z",
          metricAvailability: ["likes", "comments"],
          likesCount: 200,
          commentsCount: 80,
          url: "https://tiktok.com/@media/video/old",
        },
        {
          platform: "tiktok",
          caption: "Jokowi tanpa konsep kedua",
          postedAt: "2026-08-30T03:00:00.000Z",
          metricAvailability: ["likes", "comments"],
          likesCount: 200,
          commentsCount: 80,
          url: "https://tiktok.com/@media/video/irrelevant",
        },
        {
          platform: "tiktok",
          caption: "Jokowi bersama Gibran",
          postedAt: "2026-08-30T03:00:00.000Z",
          metricAvailability: [],
          url: "https://tiktok.com/@media/video/unknown",
        },
      ],
      [],
      [
        {
          platform: "tiktok",
          status: "completed",
          records: 3,
          purpose: "acquisition",
        },
        {
          platform: "tiktok",
          status: "failed",
          records: 0,
          purpose: "metric_hydration",
        },
      ],
      [],
      {
        attempted: { tiktok: 1 },
        succeeded: { tiktok: 0 },
        failed: { tiktok: 1 },
      },
    );

    expect(funnel.tiktok).toMatchObject({
      raw: 3,
      cached: 0,
      unique: 3,
      inDate: 2,
      relevant: 1,
      hydrationAttempted: 1,
      hydrationSucceeded: 0,
      metricsComplete: 0,
      engagementQualified: 0,
      final: 0,
      exhausted: false,
      shortfallReason: "metric_hydration_unavailable",
    });
  });

  it("marks a qualified shortfall exhausted only after all four acquisition lanes terminate", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const funnelForSchedule = (
      processor as unknown as {
        selectionFunnelForSchedule(
          value: SchedulerQueueMessage,
          queries: string[],
          candidates: Array<Record<string, unknown>>,
          finalSources: Array<Record<string, unknown>>,
          jobs: Array<Record<string, unknown>>,
        ): Record<string, Record<string, unknown>>;
      }
    ).selectionFunnelForSchedule.bind(processor);
    const value: SchedulerQueueMessage = {
      ...message,
      queuedAt: "2026-09-02T03:00:00.000Z",
      configuration: {
        type: "engine_actor_group",
        query: "Jokowi Gibran",
        queries: ["Jokowi Gibran"],
        queryMode: "all_terms",
        dateFrom: "2026-08-20",
        dateTo: "2026-09-02",
        targetPerPlatform: 50,
        displayFilters: { twitter: { minLikes: 100, minComments: 50 } },
        tasks: [
          {
            type: "engine_actor",
            platform: "twitter",
            actor: "twitter_search_tweets",
            mode: "async",
            params: { keyword: "Jokowi Gibran" },
          },
        ],
      },
    };
    const candidates = [
      {
        platform: "twitter",
        text: "Jokowi dan Gibran menghadiri agenda nasional",
        postedAt: "2026-09-01T03:00:00.000Z",
        url: "https://x.com/media/status/1",
        metricAvailability: ["likes", "comments"],
        likesCount: 99,
        commentsCount: 49,
      },
    ];
    const lane = (index: number) => ({
      platform: "twitter",
      actor: "twitter_search_tweets",
      query: "Jokowi Gibran",
      status: "completed",
      records: index === 0 ? 50 : 10,
    });

    const pending = funnelForSchedule(
      value,
      ["Jokowi Gibran"],
      candidates,
      [],
      [0, 1, 2].map(lane),
    );
    const exhausted = funnelForSchedule(
      value,
      ["Jokowi Gibran"],
      candidates,
      [],
      [0, 1, 2, 3].map(lane),
    );
    const failedLane = funnelForSchedule(
      value,
      ["Jokowi Gibran"],
      candidates,
      [],
      [0, 1, 2, 3].map((index) =>
        index === 3 ? { ...lane(index), status: "failed" } : lane(index),
      ),
    );

    expect(pending.twitter).toMatchObject({ attemptedLanes: 3, exhausted: false });
    expect(exhausted.twitter).toMatchObject({
      raw: 80,
      engagementQualified: 0,
      attemptedLanes: 4,
      exhausted: true,
      shortfallReason: "below_engagement_threshold",
    });
    expect(failedLane.twitter).toMatchObject({
      attemptedLanes: 4,
      exhausted: false,
      shortfallReason: "source_lane_failed",
    });
  });

  it("treats an editorially spaced acronym as the scheduled query for comment coverage", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const matches = (
      processor as unknown as {
        sourceMatchesScheduledQuery(source: Record<string, unknown>, query: string): boolean;
      }
    ).sourceMatchesScheduledQuery(
      {
        platform: "tiktok",
        caption: "Momen negosiasi mahasiswa BEM UI dengan pihak kepolisian di Bundaran HI.",
        url: "https://www.tiktok.com/@jawaposofficial/video/7675558368827804936",
      },
      "BEMUI",
    );

    expect(matches).toBe(true);
  });

  it("requires every concept and accepts compact hashtags for a natural AND query", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const matches = (
      processor as unknown as {
        sourceMatchesScheduledQuery(
          source: Record<string, unknown>,
          query: string,
          mode: "all_terms",
        ): boolean;
      }
    ).sourceMatchesScheduledQuery.bind(processor);

    expect(
      matches(
        { caption: "Demonstrasi berlangsung di Jakarta hari ini" },
        "demonstrasi jakarta",
        "all_terms",
      ),
    ).toBe(true);
    expect(
      matches({ caption: "Demonstrasi berlangsung tertib" }, "demonstrasi jakarta", "all_terms"),
    ).toBe(false);
    expect(
      matches(
        { caption: "Aksi #demojakarta berlangsung tertib" },
        "demonstrasi jakarta",
        "all_terms",
      ),
    ).toBe(true);
    expect(matches({ caption: "Program #prabowombg" }, "prabowo mbg", "all_terms")).toBe(true);
  });

  it("does not let broad social alias expansion bypass Natural AND", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      limitSourcesForSchedule(
        value: SchedulerQueueMessage,
        queries: string[],
        sources: Array<Record<string, unknown>>,
      ): Array<Record<string, unknown>>;
    };
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        queryMode: "all_terms",
        relevanceMode: "broad",
        queries: ["Jokowi Gibran"],
        targetPerPlatform: 30,
        tasks: [],
      },
    };

    const selected = internals.limitSourcesForSchedule(
      value,
      ["Jokowi Gibran"],
      [
        {
          platform: "instagram",
          caption: "Jokowi menghadiri acara nasional",
          url: "https://www.instagram.com/p/only-jokowi/",
        },
        {
          platform: "instagram",
          caption: "Jokowi dan Gibran menghadiri acara nasional",
          url: "https://www.instagram.com/p/jokowi-gibran/",
        },
        {
          platform: "twitter",
          caption: "Gibran menyampaikan pidato",
          url: "https://x.com/example/status/only-gibran",
        },
        {
          platform: "twitter",
          caption: "Pidato Jokowi bersama Gibran",
          url: "https://x.com/example/status/jokowi-gibran",
        },
      ],
    );

    expect(selected.map((source) => source.url)).toEqual([
      "https://www.instagram.com/p/jokowi-gibran/",
      "https://x.com/example/status/jokowi-gibran",
    ]);
  });

  it("does not retry a healthy source that explicitly reports NO_MATCH", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const engines = {
      crawl: jest.fn(async () => ({ jobId: "instagram-job-1" })),
      status: jest.fn(async () => ({
        jobId: "instagram-job-1",
        registryJobId: "instagram-registry-1",
        platform: "instagram",
        status: "completed",
        records: 0,
        matchStatus: "NO_MATCH",
      })),
    };
    const processor = new SchedulerJobProcessor(repository as never, engines as never, {} as never);
    const internals = processor as unknown as {
      delay(milliseconds: number): Promise<void>;
      executeTask(
        value: SchedulerQueueMessage,
        task: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>[number],
        existing: [],
      ): Promise<{ records: number; matchStatus?: string | null }>;
    };
    internals.delay = jest.fn(async () => undefined);

    const result = await internals.executeTask(
      {
        ...message,
        maxRetries: 3,
        configuration: {
          type: "engine_actor_group",
          targetPerPlatform: 30,
          tasks: [],
        },
      },
      {
        type: "engine_actor",
        platform: "instagram",
        actor: "keyword_search",
        mode: "async",
        params: { keyword: "Mahfud MD", max_posts: 30 },
      },
      [],
    );

    expect(result).toMatchObject({ records: 0, matchStatus: "NO_MATCH" });
    expect(engines.crawl).toHaveBeenCalledTimes(1);
    expect(internals.delay).not.toHaveBeenCalled();
  });

  it("does not retry a completed empty source merely to force the configured target", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const engines = {
      crawl: jest.fn(async () => ({ jobId: "twitter-empty-job" })),
      status: jest.fn(async () => ({
        jobId: "twitter-empty-job",
        registryJobId: "twitter-empty-registry",
        platform: "twitter",
        status: "completed",
        records: 0,
      })),
    };
    const processor = new SchedulerJobProcessor(repository as never, engines as never, {} as never);
    const internals = processor as unknown as {
      delay(milliseconds: number): Promise<void>;
      executeTask(
        value: SchedulerQueueMessage,
        task: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>[number],
        existing: [],
      ): Promise<{ records: number; status: string }>;
    };
    internals.delay = jest.fn(async () => undefined);

    const result = await internals.executeTask(
      {
        ...message,
        maxRetries: 3,
        configuration: {
          type: "engine_actor_group",
          targetPerPlatform: 10,
          tasks: [],
        },
      },
      {
        type: "engine_actor",
        platform: "twitter",
        actor: "twitter_search_tweets",
        mode: "async",
        params: { keyword: "BEM UI", limit: 50, asre_requested_output: 10 },
      },
      [],
    );

    expect(result).toMatchObject({ status: "completed", records: 0 });
    expect(engines.crawl).toHaveBeenCalledTimes(1);
    expect(engines.status).toHaveBeenCalledTimes(1);
    expect(internals.delay).not.toHaveBeenCalled();
  });

  it("accepts valid partial coverage without blocking the queue with a retry", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const engines = {
      crawl: jest.fn().mockResolvedValueOnce({ jobId: "news-job-1" }),
      status: jest.fn().mockResolvedValueOnce({
        jobId: "news-job-1",
        registryJobId: "news-registry-1",
        platform: "news",
        status: "completed",
        records: 1,
      }),
    };
    const processor = new SchedulerJobProcessor(repository as never, engines as never, {} as never);
    const internals = processor as unknown as {
      delay(milliseconds: number): Promise<void>;
      executeTask(
        value: SchedulerQueueMessage,
        task: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>[number],
        existing: [],
      ): Promise<{ records: number; errorMessage?: string | null }>;
    };
    internals.delay = jest.fn(async () => undefined);

    const result = await internals.executeTask(
      {
        ...message,
        maxRetries: 3,
        configuration: {
          type: "engine_actor_group",
          targetPerPlatform: 5,
          tasks: [],
        },
      },
      {
        type: "engine_actor",
        platform: "news",
        actor: "keyword_search",
        mode: "async",
        params: { keyword: "Teddy Indra Wijaya", max_articles: 5 },
      },
      [],
    );

    expect(engines.crawl).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      records: 1,
    });
    expect(internals.delay).not.toHaveBeenCalled();
  });

  it("accepts records returned with a failed terminal status instead of retrying them", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const engines = {
      crawl: jest.fn(async () => ({ jobId: "twitter-job-with-records" })),
      status: jest.fn(async () => ({
        jobId: "twitter-job-with-records",
        registryJobId: "twitter-registry-with-records",
        platform: "twitter",
        status: "failed",
        records: 9,
        errorMessage: "temporary upstream timeout after partial response",
      })),
    };
    const processor = new SchedulerJobProcessor(repository as never, engines as never, {} as never);
    const internals = processor as unknown as {
      delay(milliseconds: number): Promise<void>;
      executeTask(
        value: SchedulerQueueMessage,
        task: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>[number],
        existing: [],
      ): Promise<{ records: number; status: string; errorMessage?: string | null }>;
    };
    internals.delay = jest.fn(async () => undefined);

    const result = await internals.executeTask(
      {
        ...message,
        maxRetries: 3,
        configuration: {
          type: "engine_actor_group",
          targetPerPlatform: 10,
          tasks: [],
        },
      },
      {
        type: "engine_actor",
        platform: "twitter",
        actor: "twitter_search_tweets",
        mode: "async",
        params: { keyword: "BEM UI", limit: 50, asre_requested_output: 10 },
      },
      [],
    );

    expect(result).toMatchObject({ status: "completed", records: 9 });
    expect(engines.crawl).toHaveBeenCalledTimes(1);
    expect(engines.status).toHaveBeenCalledTimes(1);
    expect(internals.delay).not.toHaveBeenCalled();
  });

  it("treats partial_success as terminal and does not keep polling or retrying", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const engines = {
      crawl: jest.fn(async () => ({ jobId: "twitter-partial-job" })),
      status: jest.fn(async () => ({
        jobId: "twitter-partial-job",
        registryJobId: "twitter-partial-registry",
        platform: "twitter",
        status: "partial_success",
        records: 9,
      })),
    };
    const processor = new SchedulerJobProcessor(repository as never, engines as never, {} as never);
    const internals = processor as unknown as {
      delay(milliseconds: number): Promise<void>;
      executeTask(
        value: SchedulerQueueMessage,
        task: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>[number],
        existing: [],
      ): Promise<{ records: number; status: string }>;
    };
    internals.delay = jest.fn(async () => undefined);

    const result = await internals.executeTask(
      {
        ...message,
        maxRetries: 3,
        configuration: {
          type: "engine_actor_group",
          targetPerPlatform: 10,
          tasks: [],
        },
      },
      {
        type: "engine_actor",
        platform: "twitter",
        actor: "twitter_search_tweets",
        mode: "async",
        params: { keyword: "BEM UI", limit: 50, asre_requested_output: 10 },
      },
      [],
    );

    expect(result).toMatchObject({ status: "completed", records: 9 });
    expect(engines.crawl).toHaveBeenCalledTimes(1);
    expect(engines.status).toHaveBeenCalledTimes(1);
    expect(internals.delay).not.toHaveBeenCalled();
  });

  it("accepts a resumed partial result without dispatching or entering retry backoff", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const engines = {
      crawl: jest.fn(),
      status: jest.fn(),
    };
    const processor = new SchedulerJobProcessor(repository as never, engines as never, {} as never);
    const internals = processor as unknown as {
      delay(milliseconds: number): Promise<void>;
      executeTask(
        value: SchedulerQueueMessage,
        task: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>[number],
        existing: Array<Record<string, unknown>>,
      ): Promise<{ records: number; status: string }>;
    };
    internals.delay = jest.fn(async () => undefined);

    const task = {
      type: "engine_actor" as const,
      platform: "twitter" as const,
      actor: "twitter_search_tweets",
      mode: "async" as const,
      params: {
        keyword: "BEM UI",
        limit: 50,
        asre_requested_output: 10,
        relevance_mode: "broad",
      },
    };
    const schedulerTaskKey = (
      processor as unknown as {
        schedulerTaskKey(value: typeof task): string;
      }
    ).schedulerTaskKey(task);

    const result = await internals.executeTask(
      {
        ...message,
        maxRetries: 3,
        configuration: {
          type: "engine_actor_group",
          targetPerPlatform: 10,
          tasks: [],
        },
      },
      task,
      [
        {
          id: "twitter-registry-partial",
          externalJobId: "twitter-job-partial",
          status: JobStatus.COMPLETED,
          input: {
            actor: "twitter_search_tweets",
            schedulerTaskKey,
            params: task.params,
          },
          output: {
            items: Array.from({ length: 4 }, (_, index) => ({
              id: `tweet-${index}`,
              text: `BEM UI membahas kebijakan publik ${index}`,
            })),
          },
          errorMessage: null,
          engine: { platform: "twitter" },
        },
      ],
    );

    expect(result).toMatchObject({ status: "completed", records: 4 });
    expect(engines.crawl).not.toHaveBeenCalled();
    expect(engines.status).not.toHaveBeenCalled();
    expect(internals.delay).not.toHaveBeenCalled();
  });

  it("matches persisted scheduler jobs after engine search normalization", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const matchesTask = (
      processor as unknown as {
        matchesTask(
          job: {
            input: unknown;
            engine: { platform: string };
          },
          task: {
            platform: "twitter";
            actor: string;
            params: Record<string, unknown>;
          },
        ): boolean;
      }
    ).matchesTask.bind(processor);

    expect(
      matchesTask(
        {
          input: {
            actor: "twitter_search_tweets",
            params: {
              keyword: "Teddy Indra Wijaya -filter:retweets (from:detikcom OR from:kompascom)",
              media_only: true,
              relevance_mode: "strict",
            },
          },
          engine: { platform: "twitter" },
        },
        {
          platform: "twitter",
          actor: "twitter_search_tweets",
          params: { keyword: "Teddy Indra Wijaya", relevance_mode: "strict" },
        },
      ),
    ).toBe(true);
  });

  it("keeps a scheduled multiword issue as one authoritative query", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      withNewsCoverage(
        value: SchedulerQueueMessage,
        tasks: SchedulerQueueMessage["configuration"]["tasks"],
      ): NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>;
    };
    const tasks = internals.withNewsCoverage(
      {
        ...message,
        configuration: {
          type: "engine_actor_group",
          searchType: "keyword",
          query: "lembah anai longsor",
          queries: ["lembah anai longsor"],
          tasks: [],
        },
      },
      [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "keyword_search",
          mode: "async",
          params: { keyword: "lembah anai longsor", max_posts: 30 },
        },
      ],
    );

    expect(tasks.map((task) => task.params.keyword)).toEqual([
      "lembah anai longsor",
      "lembah anai longsor",
    ]);
    expect(tasks[0]?.params).toEqual(
      expect.objectContaining({
        max_posts: 30,
      }),
    );
    expect(tasks[1]).toEqual(
      expect.objectContaining({
        platform: "news",
        actor: "keyword_search",
        params: expect.objectContaining({ keyword: "lembah anai longsor" }),
      }),
    );
  });

  it("collects every platform before starting the comment phase", async () => {
    const serialMessage: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        includeTopComments: true,
        tasks: [
          {
            type: "engine_actor",
            platform: "instagram",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "Amran", max_posts: 10 },
          },
          {
            type: "engine_actor",
            platform: "tiktok",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "Amran", max_posts: 10 },
          },
        ],
      },
    };
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, {} as never);
    type SerialTask = {
      type: "engine_actor";
      platform: "instagram" | "tiktok";
      actor: string;
      mode: "sync" | "async";
      params: Record<string, unknown>;
      priority?: number;
    };
    const executeTask = jest.fn(async (_message: SchedulerQueueMessage, task: SerialTask) => ({
      jobId: `${task.platform}-external`,
      registryJobId: `${task.platform}-registry`,
      platform: task.platform,
      actor: task.actor,
      query: String(task.params.keyword),
      status: "completed",
      records: 10,
    }));
    const enrichScheduledComments = jest.fn(async () => []);
    const internals = processor as unknown as {
      executeTask: typeof executeTask;
      enrichScheduledComments: typeof enrichScheduledComments;
      executeEngineJobs(value: SchedulerQueueMessage, existing: []): Promise<unknown>;
    };
    internals.executeTask = executeTask;
    internals.enrichScheduledComments = enrichScheduledComments;

    await internals.executeEngineJobs(serialMessage, []);
    expect(executeTask).toHaveBeenCalledTimes(2);
    expect(executeTask.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ platform: "instagram" }),
    );
    expect(executeTask.mock.calls[1]?.[1]).toEqual(expect.objectContaining({ platform: "tiktok" }));
    expect(enrichScheduledComments).toHaveBeenCalledTimes(1);
    expect(executeTask.mock.invocationCallOrder[1]).toBeLessThan(
      enrichScheduledComments.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
  });

  it("removes the rolling Schedule date window from engine collection tasks", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-08-04T03:00:00.000Z"));
    try {
      const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
      const tasks = (
        processor as unknown as {
          withDynamicDateWindow(
            value: SchedulerQueueMessage,
            input: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>,
          ): NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>;
        }
      ).withDynamicDateWindow(message, [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "keyword_search",
          mode: "async",
          params: { keyword: "TNI" },
        },
        {
          type: "engine_actor",
          platform: "tiktok",
          actor: "keyword_search",
          mode: "async",
          params: {
            keyword: "TNI",
            date_from: "2026-08-01",
            date_to: "2026-08-07",
            lookback_days: 7,
            continuation: {
              round: 1,
              since: "2026-08-01",
              nested: { endDate: "2026-08-07", keep: true },
            },
          },
        },
        {
          type: "engine_actor",
          platform: "twitter",
          actor: "twitter_search_tweets",
          mode: "async",
          params: { keyword: "TNI" },
        },
      ]);

      expect(tasks[0]?.params).toEqual({
        keyword: "TNI",
        collection_window: "all_available",
      });
      expect(tasks[1]?.params).toEqual({
        keyword: "TNI",
        continuation: { round: 1, nested: { keep: true } },
        collection_window: "all_available",
      });
      expect(tasks[2]?.params).toEqual({
        keyword: "TNI",
        collection_window: "all_available",
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it.each(["daily", "weekly", "monthly"] as const)(
    "recalculates a 7-day rolling filter on every %s execution",
    (recurrenceMode) => {
      jest.useFakeTimers().setSystemTime(new Date("2026-09-05T03:00:00.000Z"));
      try {
        const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
        const rollingMessage: SchedulerQueueMessage = {
          ...message,
          queuedAt: "2026-09-05T03:00:00.000Z",
          configuration: {
            type: "engine_actor_group",
            recurrenceMode,
            dateRangeMode: "rolling",
            lookbackDays: 7,
            dateFrom: "2026-08-01",
            dateTo: "2026-08-07",
            tasks: [],
          },
        };
        const internals = processor as unknown as {
          scheduledSourceDateBounds(value: SchedulerQueueMessage): { from: Date; to: Date };
        };
        const bounds = internals.scheduledSourceDateBounds(rollingMessage);

        expect(bounds.from.toISOString()).toBe("2026-08-29T17:00:00.000Z");
        expect(bounds.to.toISOString()).toBe("2026-09-05T16:59:59.999Z");

        jest.setSystemTime(new Date("2026-09-06T03:00:00.000Z"));
        // The same execution keeps its original window even when recovery
        // crosses midnight. A newly queued execution receives the new day.
        const sameExecutionBounds = internals.scheduledSourceDateBounds(rollingMessage);
        expect(sameExecutionBounds).toEqual(bounds);
        const nextDayBounds = internals.scheduledSourceDateBounds({
          ...rollingMessage,
          executionId: "execution-2",
          queuedAt: "2026-09-06T03:00:00.000Z",
        });
        expect(nextDayBounds.from.toISOString()).toBe("2026-08-30T17:00:00.000Z");
        expect(nextDayBounds.to.toISOString()).toBe("2026-09-06T16:59:59.999Z");
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it.each([
    [14, "2026-08-22T17:00:00.000Z"],
    [30, "2026-08-06T17:00:00.000Z"],
  ] as const)("uses an inclusive %i-day WIB rolling filter", (lookbackDays, expectedFrom) => {
    jest.useFakeTimers().setSystemTime(new Date("2026-09-05T03:00:00.000Z"));
    try {
      const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
      const bounds = (
        processor as unknown as {
          scheduledSourceDateBounds(value: SchedulerQueueMessage): { from: Date; to: Date };
        }
      ).scheduledSourceDateBounds({
        ...message,
        queuedAt: "2026-09-05T03:00:00.000Z",
        configuration: {
          type: "engine_actor_group",
          dateRangeMode: "rolling",
          lookbackDays,
          dateFrom: "2026-08-01",
          dateTo: "2026-08-07",
          tasks: [],
        },
      });

      expect(bounds.from.toISOString()).toBe(expectedFrom);
      expect(bounds.to.toISOString()).toBe("2026-09-05T16:59:59.999Z");
    } finally {
      jest.useRealTimers();
    }
  });

  it("turns a custom date selection into a dynamic inclusive duration", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-09-08T03:00:00.000Z"));
    try {
      const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
      const bounds = (
        processor as unknown as {
          scheduledSourceDateBounds(value: SchedulerQueueMessage): { from: Date; to: Date };
        }
      ).scheduledSourceDateBounds({
        ...message,
        queuedAt: "2026-09-08T03:00:00.000Z",
        configuration: {
          type: "engine_actor_group",
          dateRangeMode: "custom",
          lookbackDays: 7,
          dateFrom: "2026-09-04",
          dateTo: "2026-09-07",
          tasks: [],
        },
      });

      expect(bounds.from.toISOString()).toBe("2026-09-04T17:00:00.000Z");
      expect(bounds.to.toISOString()).toBe("2026-09-08T16:59:59.999Z");
    } finally {
      jest.useRealTimers();
    }
  });

  it("keeps a custom source window only in final Dataset Center selection", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-08-09T03:00:00.000Z"));
    try {
      const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
      const customMessage: SchedulerQueueMessage = {
        ...message,
        queuedAt: "2026-08-09T03:00:00.000Z",
        configuration: {
          type: "engine_actor_group",
          dateRangeMode: "custom",
          lookbackDays: 9,
          dateFrom: "2026-08-01",
          dateTo: "2026-08-09",
          tasks: [],
        },
      };
      const internals = processor as unknown as {
        withDynamicDateWindow(
          value: SchedulerQueueMessage,
          input: NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>,
        ): NonNullable<SchedulerQueueMessage["configuration"]["tasks"]>;
        limitSourcesForSchedule(
          value: SchedulerQueueMessage,
          queries: string[],
          sources: Array<Record<string, unknown>>,
        ): Array<Record<string, unknown>>;
      };
      const tasks = internals.withDynamicDateWindow(customMessage, [
        {
          type: "engine_actor",
          platform: "twitter",
          actor: "twitter_search_tweets",
          mode: "async",
          params: {
            keyword: "prabowo",
            date_from: "2026-08-01",
            date_to: "2026-08-09",
            lookback_days: 9,
            days: 9,
            since: "2026-08-01",
            until: "2026-08-10",
            watermark_from: "2026-07-31T00:00:00.000Z",
            watermarkFrom: "2026-07-31T00:00:00.000Z",
            start_date: "2026-08-01",
            end_date: "2026-08-09",
            startDate: "2026-08-01",
            endDate: "2026-08-09",
          },
        },
      ]);

      expect(tasks[0]?.params).toEqual({
        keyword: "prabowo",
        collection_window: "all_available",
      });
      const selected = internals.limitSourcesForSchedule(
        customMessage,
        ["prabowo"],
        [
          {
            platform: "twitter",
            text: "Prabowo membahas kebijakan",
            url: "https://x.com/a/status/1",
            postedAt: "2026-08-05T03:00:00.000Z",
          },
          {
            platform: "twitter",
            text: "Prabowo membahas kebijakan lama",
            url: "https://x.com/a/status/2",
            postedAt: "2026-07-31T03:00:00.000Z",
          },
        ],
      );
      expect(selected.map((source) => source.url)).toEqual(["https://x.com/a/status/1"]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("retrieves at least 50 comment candidates and scales to the custom display limit", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const threeQueryMessage: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        includeTopComments: true,
        commentLimits: { instagram: 10, tiktok: 70, twitter: 100 },
        tasks: ["prabowo", "gibran", "jampidsus"].flatMap((query) =>
          (["instagram", "tiktok", "twitter"] as const).map((platform) => ({
            type: "engine_actor" as const,
            platform,
            actor: platform === "twitter" ? "twitter_search_tweets" : "keyword_search",
            mode: "async" as const,
            params: {
              keyword: query,
              ...(platform === "twitter" ? { limit: 20 } : { max_posts: 20 }),
            },
          })),
        ),
      },
    };

    const limits = (
      processor as unknown as {
        scheduledCommentLimits(
          value: SchedulerQueueMessage,
        ): Partial<Record<"instagram" | "tiktok" | "twitter", number>>;
      }
    ).scheduledCommentLimits(threeQueryMessage);

    expect(limits).toEqual({ instagram: 50, tiktok: 70, twitter: 100 });
    const displayLimit = (
      processor as unknown as {
        scheduledTopCommentsLimit(value: SchedulerQueueMessage, platform: string): number;
      }
    ).scheduledTopCommentsLimit.bind(processor);
    expect(displayLimit(threeQueryMessage, "instagram")).toBe(10);
    expect(displayLimit(threeQueryMessage, "tiktok")).toBe(70);
    expect(displayLimit(threeQueryMessage, "twitter")).toBe(100);
  });

  it("continues a scheduled report when a comment job cannot be queued", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const reports = {
      enrichComments: jest.fn(async () => ({
        requestedPosts: 1,
        queuedJobs: 0,
        jobs: [],
        errors: [{ platform: "tiktok", message: "session unavailable" }],
      })),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, reports as never);
    const internals = processor as unknown as {
      enrichScheduledComments(
        value: SchedulerQueueMessage,
        references: Array<{
          platform: "tiktok";
          registryJobId: string;
          query: string;
          kind: "search";
        }>,
      ): Promise<unknown>;
    };
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        ...message.configuration,
        includeTopComments: true,
        commentLimits: { tiktok: 50 },
      },
    };

    await expect(
      internals.enrichScheduledComments(value, [
        {
          platform: "tiktok",
          registryJobId: "search-job",
          query: "prabowo",
          kind: "search",
        },
      ]),
    ).resolves.toEqual([]);
  });

  it("keeps successful comment jobs when another comment job fails", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const reports = {
      enrichComments: jest.fn(async () => ({
        requestedPosts: 2,
        queuedJobs: 2,
        jobs: [
          {
            platform: "tiktok",
            registryJobId: "comment-ok",
            query: "https://www.tiktok.com/@example/video/1",
          },
          {
            platform: "tiktok",
            registryJobId: "comment-failed",
            query: "https://www.tiktok.com/@example/video/2",
          },
        ],
        errors: [],
      })),
      scrapingResults: jest.fn(async () => ({
        pending: 0,
        items: [
          {
            platform: "tiktok",
            registryJobId: "comment-ok",
            query: "https://www.tiktok.com/@example/video/1",
            status: "completed",
          },
          {
            platform: "tiktok",
            registryJobId: "comment-failed",
            query: "https://www.tiktok.com/@example/video/2",
            status: "failed",
          },
        ],
      })),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, reports as never);
    const internals = processor as unknown as {
      enrichScheduledComments(
        value: SchedulerQueueMessage,
        references: Array<{
          platform: "tiktok";
          registryJobId: string;
          query: string;
          kind: "search";
        }>,
      ): Promise<Array<{ registryJobId: string }>>;
    };
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        ...message.configuration,
        includeTopComments: true,
        commentLimits: { tiktok: 50 },
      },
    };

    await expect(
      internals.enrichScheduledComments(value, [
        {
          platform: "tiktok",
          registryJobId: "search-job",
          query: "gibran",
          kind: "search",
        },
      ]),
    ).resolves.toEqual([expect.objectContaining({ registryJobId: "comment-ok" })]);
  });

  it("opens a platform circuit and cancels queued comments after provider cooldown", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
      updateMissionProgress: jest.fn(async () => undefined),
      cancelExecutionEngineJobs: jest.fn(async () => undefined),
    };
    const engines = { cancel: jest.fn(async () => undefined) };
    const reports = {
      enrichComments: jest.fn(async () => ({
        requestedPosts: 2,
        queuedJobs: 2,
        jobs: [
          { platform: "twitter", registryJobId: "twitter-cooldown", query: "Prabowo" },
          { platform: "twitter", registryJobId: "twitter-queued", query: "Prabowo" },
        ],
        errors: [],
      })),
      scrapingResults: jest
        .fn()
        .mockResolvedValueOnce({
          pending: 1,
          items: [
            {
              platform: "twitter",
              registryJobId: "twitter-cooldown",
              query: "Prabowo",
              status: "failed",
              errorMessage: "PROVIDER_COOLDOWN: Twitter reply queue is locked",
            },
            {
              platform: "twitter",
              registryJobId: "twitter-queued",
              query: "Prabowo",
              status: "queued",
            },
          ],
        })
        .mockResolvedValueOnce({
          pending: 0,
          items: [
            {
              platform: "twitter",
              registryJobId: "twitter-cooldown",
              query: "Prabowo",
              status: "failed",
              errorMessage: "PROVIDER_COOLDOWN: Twitter reply queue is locked",
            },
            {
              platform: "twitter",
              registryJobId: "twitter-queued",
              query: "Prabowo",
              status: "cancelled",
            },
          ],
        }),
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      engines as never,
      reports as never,
    );
    const internals = processor as unknown as {
      delay(milliseconds: number): Promise<void>;
      enrichScheduledComments(
        value: SchedulerQueueMessage,
        references: Array<{
          platform: "twitter";
          registryJobId: string;
          query: string;
          kind: "search";
        }>,
      ): Promise<unknown>;
    };
    internals.delay = jest.fn(async () => undefined);

    await expect(
      internals.enrichScheduledComments(
        {
          ...message,
          configuration: {
            ...message.configuration,
            includeTopComments: true,
            commentLimits: { twitter: 100 },
          },
        },
        [{ platform: "twitter", registryJobId: "search-job", query: "Prabowo", kind: "search" }],
      ),
    ).resolves.toEqual([]);

    expect(engines.cancel).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      "twitter",
      "twitter-queued",
      undefined,
      { force: true },
    );
    expect(repository.cancelExecutionEngineJobs).not.toHaveBeenCalled();
    expect(repository.updateMissionProgress).toHaveBeenCalledWith(
      "workspace-1",
      "execution-1",
      expect.objectContaining({ worker: "Comment Circuit Breaker" }),
      undefined,
    );
  });

  it("keeps other TikTok comment jobs queued after one false-empty post", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
      updateMissionProgress: jest.fn(async () => undefined),
    };
    const engines = { cancel: jest.fn(async () => undefined) };
    const failed = {
      platform: "tiktok",
      registryJobId: "tiktok-empty",
      query: "Prabowo",
      status: "failed",
      errorMessage:
        "Pengambilan komentar TikTok kosong meski posting memiliki 100 komentar (EMPTY_DEADLINE_REACHED); hasil harus dicoba ulang",
    };
    const queued = {
      platform: "tiktok",
      registryJobId: "tiktok-next",
      query: "Prabowo",
      status: "queued",
    };
    const reports = {
      enrichComments: jest.fn(async () => ({
        requestedPosts: 2,
        queuedJobs: 2,
        jobs: [failed, queued],
        errors: [],
      })),
      scrapingResults: jest
        .fn()
        .mockResolvedValueOnce({ pending: 1, items: [failed, queued] })
        .mockResolvedValueOnce({
          pending: 0,
          items: [failed, { ...queued, status: "completed" }],
        }),
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      engines as never,
      reports as never,
    );
    const internals = processor as unknown as {
      delay(milliseconds: number): Promise<void>;
      enrichScheduledComments(
        value: SchedulerQueueMessage,
        references: Array<{
          platform: "tiktok";
          registryJobId: string;
          query: string;
          kind: "search";
        }>,
      ): Promise<Array<{ registryJobId: string }>>;
    };
    internals.delay = jest.fn(async () => undefined);

    await expect(
      internals.enrichScheduledComments(
        {
          ...message,
          configuration: { ...message.configuration, includeTopComments: true },
        },
        [{ platform: "tiktok", registryJobId: "search-job", query: "Prabowo", kind: "search" }],
      ),
    ).resolves.toEqual([expect.objectContaining({ registryJobId: "tiktok-next" })]);
    expect(engines.cancel).not.toHaveBeenCalled();
  });

  it("does not multiply scheduler retries after a terminal comment failure", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
      updateMissionProgress: jest.fn(async () => undefined),
    };
    const enrichDatasetComments = jest
      .fn()
      .mockResolvedValueOnce({
        requestedPosts: 1,
        queuedJobs: 1,
        jobs: [
          {
            platform: "instagram",
            registryJobId: "instagram-comment-1",
            query: "BEM UI",
            parentPostUrl: "https://www.instagram.com/p/bem-ui/",
          },
        ],
        errors: [],
      })
      .mockResolvedValueOnce({
        requestedPosts: 1,
        queuedJobs: 1,
        jobs: [
          {
            platform: "instagram",
            registryJobId: "instagram-comment-2",
            query: "BEM UI",
            parentPostUrl: "https://www.instagram.com/p/bem-ui/",
          },
        ],
        errors: [],
      });
    const reports = {
      enrichDatasetComments,
      scrapingResults: jest
        .fn()
        .mockResolvedValueOnce({
          pending: 0,
          items: [
            {
              platform: "instagram",
              registryJobId: "instagram-comment-1",
              status: "failed",
              parentPostUrl: "https://www.instagram.com/p/bem-ui/",
              errorMessage: "session temporarily unavailable",
            },
          ],
        })
        .mockResolvedValueOnce({
          pending: 0,
          items: [
            {
              platform: "instagram",
              registryJobId: "instagram-comment-2",
              status: "completed",
              parentPostUrl: "https://www.instagram.com/p/bem-ui/",
            },
          ],
        }),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, reports as never);
    const internals = processor as unknown as {
      delay(milliseconds: number): Promise<void>;
      enrichScheduledComments(
        value: SchedulerQueueMessage,
        references: [],
        storedSources: Array<Record<string, unknown>>,
      ): Promise<Array<{ registryJobId: string }>>;
    };
    internals.delay = jest.fn(async () => undefined);
    const value: SchedulerQueueMessage = {
      ...message,
      maxRetries: 1,
      retryDelaySeconds: 1,
      configuration: {
        type: "engine_actor_group",
        query: "BEM UI",
        queries: ["BEM UI"],
        dateFrom: "2026-08-01",
        dateTo: "2026-08-31",
        targetPerPlatform: 1,
        includeTopComments: true,
        commentLimits: { instagram: 100 },
        tasks: [
          {
            type: "engine_actor",
            platform: "instagram",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "BEM UI", max_posts: 1 },
          },
        ],
      },
    };

    await expect(
      internals.enrichScheduledComments(
        value,
        [],
        [
          {
            datasetPostId: "instagram-post-1",
            platform: "instagram",
            query: "BEM UI",
            matchedQueries: ["BEM UI"],
            caption: "BEM UI menyampaikan aspirasi mahasiswa",
            url: "https://www.instagram.com/p/bem-ui/",
            postedAt: new Date().toISOString(),
            likesCount: 1_000,
            commentsCount: 100,
          },
        ],
      ),
    ).resolves.toEqual([]);
    expect(enrichDatasetComments).toHaveBeenCalledTimes(1);
  });

  it("reports comment progress with the active platform total instead of the cross-platform total", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
      updateMissionProgress: jest.fn(async () => undefined),
    };
    const reports = {
      enrichComments: jest.fn(async () => ({
        requestedPosts: 3,
        queuedJobs: 3,
        jobs: [
          { platform: "instagram", registryJobId: "ig-1", query: "Demo Mahasiswa" },
          { platform: "tiktok", registryJobId: "tt-1", query: "Demo Mahasiswa" },
          { platform: "tiktok", registryJobId: "tt-2", query: "Demo Mahasiswa" },
        ],
        errors: [],
      })),
      scrapingResults: jest
        .fn()
        .mockResolvedValueOnce({
          pending: 1,
          items: [
            { platform: "instagram", registryJobId: "ig-1", status: "completed" },
            { platform: "tiktok", registryJobId: "tt-1", status: "completed" },
            { platform: "tiktok", registryJobId: "tt-2", status: "running", records: 37 },
          ],
        })
        .mockResolvedValueOnce({
          pending: 0,
          items: [
            { platform: "instagram", registryJobId: "ig-1", status: "completed" },
            { platform: "tiktok", registryJobId: "tt-1", status: "completed" },
            { platform: "tiktok", registryJobId: "tt-2", status: "completed" },
          ],
        }),
    };
    const processor = new SchedulerJobProcessor(repository as never, {} as never, reports as never);
    const internals = processor as unknown as {
      delay(milliseconds: number): Promise<void>;
      enrichScheduledComments(
        value: SchedulerQueueMessage,
        references: Array<{
          platform: "instagram" | "tiktok";
          registryJobId: string;
          query: string;
          kind: "search";
        }>,
      ): Promise<unknown>;
    };
    internals.delay = jest.fn(async () => undefined);
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        includeTopComments: true,
        commentLimits: { instagram: 50, tiktok: 50 },
        tasks: ["instagram", "tiktok"].map((platform) => ({
          type: "engine_actor" as const,
          platform: platform as "instagram" | "tiktok",
          actor: "keyword_search",
          mode: "async" as const,
          params: { keyword: "Demo Mahasiswa", max_posts: 50 },
        })),
      },
    };

    await internals.enrichScheduledComments(value, [
      {
        platform: "tiktok",
        registryJobId: "search-1",
        query: "Demo Mahasiswa",
        kind: "search",
      },
    ]);

    expect(repository.updateMissionProgress).toHaveBeenCalledWith(
      "workspace-1",
      "execution-1",
      expect.objectContaining({
        currentPlatform: "tiktok",
        currentTask: "Mengambil komentar TikTok - Post 2/2",
        commentProgress: {
          instagram: { completed: 1, total: 1 },
          tiktok: { completed: 1, total: 2 },
        },
      }),
      undefined,
    );
  });

  it("queues comments for persisted and fresh Instagram posts in one reconciled sample", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
    };
    const cachedSource = {
      datasetPostId: "instagram-cached",
      platform: "instagram",
      author: "Media Lama",
      caption: "Prabowo dalam agenda nasional",
      url: "https://www.instagram.com/p/CachedPost/",
      postedAt: new Date().toISOString(),
      likesCount: 500,
      commentsCount: 50,
      viewsCount: 1_000,
      sharesCount: 5,
      query: "Prabowo",
      matchedQueries: ["Prabowo"],
    };
    const freshSource = {
      datasetPostId: "instagram-fresh",
      platform: "instagram",
      author: "Media Baru",
      caption: "Prabowo menghadiri acara publik",
      url: "https://www.instagram.com/p/FreshPost/",
      postedAt: new Date().toISOString(),
      likesCount: 400,
      commentsCount: 40,
      viewsCount: 900,
      sharesCount: 4,
      query: "Prabowo",
      matchedQueries: ["Prabowo"],
    };
    const reports = {
      enrichDatasetComments: jest.fn(async (_workspaceId, _userId, input) => ({
        requestedPosts: input.sources.length,
        queuedJobs: input.sources.length,
        requestedByPlatform: { instagram: input.sources.length },
        queuedByPlatform: { instagram: input.sources.length },
        jobs: input.sources.map((source: Record<string, unknown>, index: number) => ({
          platform: "instagram",
          registryJobId: `comment-${index + 1}`,
          query: "Prabowo",
          parentPostUrl: source.url,
        })),
        errors: [],
      })),
      scrapingResults: jest
        .fn()
        .mockResolvedValueOnce({ pending: 0, items: [{ kind: "search" }] })
        .mockResolvedValueOnce({
          pending: 0,
          items: [
            { platform: "instagram", registryJobId: "comment-1", status: "completed" },
            { platform: "instagram", registryJobId: "comment-2", status: "completed" },
          ],
        }),
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      {} as never,
      reports as never,
      {} as never,
    );
    const internals = processor as unknown as {
      datasetSourcesForSchedule: jest.Mock;
      extractSources: jest.Mock;
      enrichScheduledComments(
        value: SchedulerQueueMessage,
        references: Array<{
          platform: "instagram";
          registryJobId: string;
          query: string;
          kind: "search";
        }>,
      ): Promise<Array<{ registryJobId: string }>>;
    };
    internals.datasetSourcesForSchedule = jest.fn(async () => [cachedSource]);
    internals.extractSources = jest.fn(() => [freshSource]);
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        queries: ["Prabowo"],
        targetPerPlatform: 2,
        includeTopComments: true,
        commentLimits: { instagram: 100 },
        tasks: [
          {
            type: "engine_actor",
            platform: "instagram",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "Prabowo", max_posts: 2 },
          },
        ],
      },
    };

    await expect(
      internals.enrichScheduledComments(value, [
        {
          platform: "instagram",
          registryJobId: "instagram-search",
          query: "Prabowo",
          kind: "search",
        },
      ]),
    ).resolves.toHaveLength(2);

    expect(reports.enrichDatasetComments).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      expect.objectContaining({
        sources: expect.arrayContaining([
          expect.objectContaining({ datasetPostId: "instagram-cached" }),
          expect.objectContaining({ datasetPostId: "instagram-fresh" }),
        ]),
      }),
      expect.any(Object),
    );
  });

  it("keeps comment targets on the execution snapshot instead of admitting late Dataset Center rows", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
      updateMissionProgress: jest.fn(async () => undefined),
    };
    const executionSource = {
      datasetPostId: "tiktok-visible",
      platform: "tiktok",
      caption: "Erupsi Anak Krakatau terbaru",
      url: "https://www.tiktok.com/@omega/video/1",
      postedAt: new Date().toISOString(),
      likesCount: 1_000,
      commentsCount: 80,
      query: "Erupsi Anak Krakatau",
      matchedQueries: ["Erupsi Anak Krakatau"],
    };
    const reports = {
      enrichDatasetComments: jest.fn(async (_workspaceId, _userId, input) => ({
        requestedPosts: input.sources.length,
        queuedJobs: input.sources.length,
        requestedByPlatform: { tiktok: input.sources.length },
        queuedByPlatform: { tiktok: input.sources.length },
        jobs: input.sources.map((source: Record<string, unknown>) => ({
          platform: "tiktok",
          registryJobId: "comment-visible",
          query: "Erupsi Anak Krakatau",
          parentPostUrl: source.url,
        })),
        errors: [],
      })),
      scrapingResults: jest.fn(async () => ({
        pending: 0,
        items: [{ platform: "tiktok", registryJobId: "comment-visible", status: "completed" }],
      })),
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      {} as never,
      reports as never,
      {} as never,
    );
    const internals = processor as unknown as {
      datasetSourcesForSchedule: jest.Mock;
      enrichScheduledComments(
        value: SchedulerQueueMessage,
        references: [],
        storedSources: Array<Record<string, unknown>>,
      ): Promise<Array<{ registryJobId: string }>>;
    };
    internals.datasetSourcesForSchedule = jest.fn(async () => [
      executionSource,
      {
        ...executionSource,
        datasetPostId: "tiktok-late",
        url: "https://www.tiktok.com/@omega/video/2",
      },
    ]);
    const value: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        query: "Erupsi Anak Krakatau",
        queries: ["Erupsi Anak Krakatau"],
        queryMode: "all_terms",
        targetPerPlatform: 50,
        includeTopComments: true,
        commentLimits: { tiktok: 50 },
        tasks: [
          {
            type: "engine_actor",
            platform: "tiktok",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "Erupsi Anak Krakatau", max_posts: 50 },
          },
        ],
      },
    };

    await expect(internals.enrichScheduledComments(value, [], [executionSource])).resolves.toEqual([
      expect.objectContaining({ registryJobId: "comment-visible" }),
    ]);

    expect(internals.datasetSourcesForSchedule).not.toHaveBeenCalled();
    expect(reports.enrichDatasetComments).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      expect.objectContaining({
        sources: [expect.objectContaining({ datasetPostId: "tiktok-visible" })],
      }),
      expect.any(Object),
    );
    expect(repository.updateMissionProgress).toHaveBeenCalledWith(
      "workspace-1",
      "execution-1",
      expect.objectContaining({
        datasets: expect.objectContaining({ tiktok: 1 }),
        selectedSources: [
          expect.objectContaining({
            datasetPostId: "tiktok-visible",
            platform: "tiktok",
            url: "https://www.tiktok.com/@omega/video/1",
          }),
        ],
      }),
      undefined,
    );
  });

  it("resumes a queued engine job and completes AI during a manual execution", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({
        id: message.executionId,
        status: JobStatus.RUNNING,
        startedAt: new Date(),
        engineJobs: [
          {
            id: "engine-job-1",
            externalJobId: null,
            status: JobStatus.QUEUED,
            input: {
              actor: "hashtag_search",
              mode: "async",
              params: {
                max_posts: 5,
                hashtag: "prabowo",
                media_only: true,
                relevance_mode: "strict",
              },
            },
            output: null,
            errorMessage: null,
            engine: { platform: "tiktok" },
          },
        ],
      })),
      markRunning: jest.fn(),
      markCompleted: jest.fn(async () => undefined),
      markExecutionFailed: jest.fn(async () => undefined),
    };
    const engines = {
      crawl: jest.fn(),
      status: jest.fn(async () => ({
        jobId: "engine-job-1",
        platform: "tiktok",
        status: "completed",
        records: 5,
      })),
      cancel: jest.fn(),
    };
    const reports = {
      summarizeScraping: jest.fn(async () => ({
        summary: "Ringkasan harian",
        issues: [],
        findings: [],
        sentiment: "netral",
        recommendations: [],
        model: "test",
        generatedAt: new Date().toISOString(),
        sourceCount: 5,
        completedJobs: 1,
        failedJobs: 0,
        pendingJobs: 0,
        partial: false,
        warnings: [],
      })),
      scrapingResults: jest.fn(async () => ({ items: [] })),
      generateIntelligence: jest.fn(async () => ({
        executiveSummary: "Brief eksekutif",
        situationOverview: "Situasi",
        impactAssessment: "Dampak",
        outlook: "Outlook",
        keyJudgments: [],
        threatAssessment: "Rendah",
        actorsAndNarratives: [],
        indicators: [],
        intelligenceGaps: [],
        recommendations: [],
        priorityActions: [],
        confidence: "sedang",
      })),
      create: jest.fn(async () => undefined),
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      engines as never,
      reports as never,
    );

    await processor.process({ ...message, manualRun: true });

    expect(repository.markRunning).not.toHaveBeenCalled();
    expect(engines.status).toHaveBeenCalledWith("workspace-1", "tiktok", "engine-job-1");
    expect(engines.crawl).not.toHaveBeenCalled();
    expect(repository.markCompleted).toHaveBeenCalledTimes(1);
    expect(reports.create).toHaveBeenCalledTimes(1);
  });

  it("publishes the mission plan before collector preemption and fails cleanly", async () => {
    const execution = {
      id: message.executionId,
      status: JobStatus.RUNNING,
      startedAt: new Date(),
      engineJobs: [],
    };
    const repository = {
      findExecution: jest.fn(async () => execution),
      markRunning: jest.fn(async () => undefined),
      updateMissionProgress: jest.fn(async () => undefined),
      markExecutionFailed: jest.fn(async () => undefined),
    };
    const prisma = {
      engineJob: {
        findMany: jest.fn(async () => {
          throw new Error("Collector preemption unavailable");
        }),
      },
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      {} as never,
      {} as never,
      prisma as never,
    );

    await processor.process(message);

    expect(repository.updateMissionProgress).toHaveBeenCalledWith(
      message.workspaceId,
      message.executionId,
      expect.objectContaining({
        progress: 0,
        currentTask: "Sinkronisasi Dataset Center",
        worker: "Dataset Center",
      }),
      { desired: { tiktok: 1 } },
    );
    expect(repository.updateMissionProgress.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.engineJob.findMany.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
    expect(repository.markExecutionFailed).toHaveBeenCalledWith(
      message.workspaceId,
      message.schedulerId,
      message.executionId,
      message.queueId,
      "Collector preemption unavailable",
      expect.any(Number),
      message.recurring,
    );
  });

  it("includes completed News jobs in the scheduled AI daily report", async () => {
    const newsMessage: SchedulerQueueMessage = {
      ...message,
      schedulerName: "Pantauan berita nasional",
      configuration: {
        type: "engine_actor_group",
        searchType: "keyword",
        query: "prabowo",
        queries: ["prabowo"],
        context: "Analisis isu utama pemberitaan nasional.",
        tasks: [
          {
            type: "engine_actor",
            platform: "news",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "prabowo", max_articles: 5 },
          },
        ],
      },
    };
    const repository = {
      findExecution: jest.fn(async () => ({
        id: newsMessage.executionId,
        status: JobStatus.QUEUED,
        startedAt: null,
        engineJobs: [],
      })),
      markRunning: jest.fn(async () => undefined),
      markCompleted: jest.fn(async () => undefined),
      markExecutionFailed: jest.fn(async () => undefined),
      updateMissionProgress: jest.fn(async () => undefined),
    };
    const engines = {
      crawl: jest.fn(async () => ({ jobId: "news-job-1" })),
      status: jest.fn(async () => ({
        jobId: "news-job-1",
        registryJobId: "news-job-1",
        platform: "news",
        status: "completed",
        records: 5,
      })),
      cancel: jest.fn(),
    };
    const reports = {
      summarizeScraping: jest.fn(async () => ({
        summary: "Ringkasan berita harian",
        issues: ["Isu nasional"],
        findings: [],
        sentiment: "netral",
        recommendations: [],
        model: "test",
        generatedAt: new Date().toISOString(),
        sourceCount: 5,
        completedJobs: 1,
        failedJobs: 0,
        pendingJobs: 0,
        partial: false,
        warnings: [],
      })),
      scrapingResults: jest.fn(async () => ({
        items: [
          {
            platform: "news",
            query: "prabowo",
            result: {
              result: {
                articles: [
                  {
                    title: "Berita nasional tentang Prabowo",
                    link: "https://example.test/berita",
                  },
                ],
              },
            },
          },
        ],
      })),
      analyzeDatabaseSources: jest.fn(async (_context, _title, sources) => ({
        analysis: {
          summary: "Ringkasan berita harian",
          issues: ["Isu nasional"],
          findings: [],
          sentiment: "netral",
          recommendations: [],
          sourceCount: sources.length,
        },
        intelligence: {
          executiveSummary: "Brief eksekutif berita",
          situationOverview: "Situasi berita",
          impactAssessment: "Dampak berita",
          outlook: "Outlook berita",
          keyJudgments: ["Judgment berita"],
          threatAssessment: "Rendah",
          actorsAndNarratives: [],
          indicators: [],
          intelligenceGaps: [],
          recommendations: [],
          priorityActions: ["Pantau"],
          confidence: "sedang",
        },
        whatsapp: { text: "Ringkasan WhatsApp berita" },
      })),
      generateIntelligence: jest.fn(async () => ({
        executiveSummary: "Brief eksekutif berita",
        situationOverview: "Situasi berita",
        impactAssessment: "Dampak berita",
        outlook: "Outlook berita",
        keyJudgments: ["Judgment berita"],
        threatAssessment: "Rendah",
        actorsAndNarratives: [],
        indicators: [],
        intelligenceGaps: [],
        recommendations: [],
        priorityActions: ["Pantau"],
        confidence: "sedang",
      })),
      create: jest.fn(async () => undefined),
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      engines as never,
      reports as never,
    );

    await processor.process(newsMessage);

    expect(reports.analyzeDatabaseSources).toHaveBeenCalledWith(
      "Isu: prabowo. Analisis isu utama pemberitaan nasional.",
      expect.stringContaining("Pantau Issue Harian"),
      expect.arrayContaining([
        expect.objectContaining({
          platform: "news",
          query: "prabowo",
          matchedQueries: ["prabowo"],
          url: "https://example.test/berita",
        }),
      ]),
      expect.objectContaining({
        requireLiveAi: true,
        analysisJobId: "execution-1",
        signal: expect.any(AbortSignal),
        onProgress: expect.any(Function),
      }),
    );
    expect(reports.create).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      expect.objectContaining({
        content: expect.objectContaining({
          scraping: expect.objectContaining({ source: "scheduler" }),
          aiAnalysis: expect.objectContaining({
            summary: "Ringkasan berita harian",
          }),
          intelligenceAnalysis: expect.objectContaining({
            executiveSummary: "Brief eksekutif berita",
          }),
          whatsappSummary: "Ringkasan WhatsApp berita",
          sources: expect.arrayContaining([
            expect.objectContaining({
              platform: "news",
              matchedQueries: ["prabowo"],
            }),
          ]),
        }),
      }),
    );
  });

  it("enriches scheduled social results with comments before both AI reports", async () => {
    const commentMessage: SchedulerQueueMessage = {
      ...message,
      configuration: {
        ...message.configuration,
        searchType: "keyword",
        queries: ["prabowo"],
        context: "Analisis percakapan dan komentar publik.",
        includeTopComments: true,
        commentLimits: { tiktok: 50 },
        commentSelectionStrategy: "latest_activity",
      },
    };
    const completedCommentEngineJob = {
      id: "comment-engine-job-1",
      externalJobId: "comment-job-1",
      status: JobStatus.COMPLETED,
      input: {
        actor: "post_comments_only",
        schedulerTaskKey: "scheduler-comment:execution-1:tiktok:video-1",
        params: { post_url: "https://tiktok.test/video/1" },
      },
      output: { records: 1 },
      errorMessage: null,
      engine: { platform: "tiktok", name: "tiktok-engine" },
    };
    const repository = {
      findExecution: jest.fn(async () => ({
        id: commentMessage.executionId,
        status: JobStatus.QUEUED,
        startedAt: null,
        engineJobs: [completedCommentEngineJob],
      })),
      markRunning: jest.fn(async () => undefined),
      markCompleted: jest.fn(async () => undefined),
      markExecutionFailed: jest.fn(async () => undefined),
      updateMissionProgress: jest.fn(async () => undefined),
    };
    const engines = {
      crawl: jest.fn(async () => ({ jobId: "search-job-1" })),
      status: jest.fn(async () => ({
        jobId: "search-job-1",
        registryJobId: "search-job-1",
        platform: "tiktok",
        status: "completed",
        records: 1,
      })),
      cancel: jest.fn(),
    };
    const batch = {
      total: 2,
      completed: 2,
      failed: 0,
      pending: 0,
      items: [
        {
          platform: "tiktok",
          query: "prabowo",
          kind: "search",
          result: {
            result: {
              videos: [
                {
                  caption: "Posting Prabowo",
                  url: "https://tiktok.test/video/1",
                  video: {
                    cover: {
                      url: "https://cdn.tiktok.test/video-1.jpg",
                    },
                  },
                },
              ],
            },
          },
        },
        {
          platform: "tiktok",
          query: "prabowo",
          kind: "comments",
          parentPostUrl: "https://tiktok.test/video/1",
          result: {
            result: {
              parentPostUrl: "https://tiktok.test/video/1",
              topComments: [{ author: "viewer", text: "Komentar publik", likes: 25 }],
            },
          },
        },
      ],
    };
    const reports = {
      enrichComments: jest.fn(async () => ({
        jobs: [
          {
            platform: "tiktok",
            registryJobId: "comment-job-1",
            query: "prabowo",
            parentPostUrl: "https://tiktok.test/video/1",
          },
        ],
      })),
      scrapingResults: jest.fn(async () => batch),
      summarizeScraping: jest.fn(async () => ({
        summary: "Analisis sumber",
      })),
      generateIntelligence: jest.fn(async () => ({
        executiveSummary: "Brief eksekutif",
      })),
      create: jest.fn(async () => undefined),
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      engines as never,
      reports as never,
    );

    await processor.process(commentMessage);

    expect(reports.enrichComments).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      expect.objectContaining({
        investigationId: "investigation-1",
        commentLimits: { tiktok: 50 },
      }),
      expect.objectContaining({
        schedulerExecutionId: "execution-1",
        maxPostsPerPlatform: { tiktok: 5 },
        commentBudgetsPerPost: { tiktok: 50 },
        commentSelectionStrategy: "latest_activity",
      }),
    );
    expect(reports.summarizeScraping).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      expect.objectContaining({
        jobs: expect.arrayContaining([
          expect.objectContaining({
            registryJobId: "comment-job-1",
            kind: "comments",
          }),
        ]),
      }),
    );
    expect(reports.generateIntelligence).toHaveBeenCalled();
    expect(reports.create).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      expect.objectContaining({
        content: expect.objectContaining({
          aiAnalysis: expect.objectContaining({
            summary: "Analisis sumber",
            failedJobs: 0,
            pendingJobs: 0,
          }),
          intelligenceAnalysis: expect.objectContaining({
            executiveSummary: "Brief eksekutif",
            failedJobs: 0,
            pendingJobs: 0,
          }),
          sources: [
            expect.objectContaining({
              platform: "tiktok",
              imageUrl: "https://cdn.tiktok.test/video-1.jpg",
              topComments: [
                expect.objectContaining({
                  text: "Komentar publik",
                  likes: 25,
                }),
              ],
            }),
          ],
        }),
      }),
    );
    expect(reports.create.mock.invocationCallOrder[0]).toBeLessThan(
      repository.markCompleted.mock.invocationCallOrder[0]!,
    );
    expect(repository.updateMissionProgress).toHaveBeenCalledWith(
      "workspace-1",
      "execution-1",
      expect.objectContaining({ datasets: { tiktok: 1 } }),
      {
        desired: { tiktok: 1 },
        actual: { tiktok: 1 },
      },
    );
  });

  it("keeps a completed comment group when its social search record cannot be extracted", async () => {
    const commentMessage: SchedulerQueueMessage = {
      ...message,
      configuration: {
        ...message.configuration,
        searchType: "keyword",
        queries: ["prabowo"],
        context: "Analisis percakapan publik lintas platform.",
        includeTopComments: true,
        commentLimits: { instagram: 10 },
      },
    };
    const repository = {
      findExecution: jest.fn(async () => ({
        id: commentMessage.executionId,
        status: JobStatus.QUEUED,
        startedAt: null,
        engineJobs: [],
      })),
      markRunning: jest.fn(async () => undefined),
      markCompleted: jest.fn(async () => undefined),
      markExecutionFailed: jest.fn(async () => undefined),
    };
    const engines = {
      crawl: jest.fn(async () => ({ jobId: "search-job-1" })),
      status: jest.fn(async () => ({
        jobId: "search-job-1",
        registryJobId: "search-job-1",
        platform: "instagram",
        status: "completed",
        records: 1,
      })),
      cancel: jest.fn(),
    };
    const reports = {
      enrichComments: jest.fn(async () => ({
        jobs: [
          {
            platform: "instagram",
            registryJobId: "comment-job-1",
            query: "prabowo",
            parentPostUrl: "https://www.instagram.com/p/post-1/",
          },
        ],
      })),
      scrapingResults: jest.fn(async () => ({
        total: 2,
        completed: 2,
        failed: 0,
        pending: 0,
        items: [
          {
            platform: "instagram",
            query: "prabowo",
            kind: "search",
            result: { result: { unrecognized: true } },
          },
          {
            platform: "instagram",
            query: "prabowo",
            kind: "comments",
            parentPostUrl: "https://www.instagram.com/p/post-1/",
            result: {
              result: {
                parentPostUrl: "https://www.instagram.com/p/post-1/",
                parentPostAuthor: "metrotv",
                parentPostCaption: "Prabowo hadir dalam agenda nasional",
                parentPostImageUrl: "https://cdn.instagram.test/post-1.jpg",
                topComments: [{ author: "publik", text: "Komentar Instagram", likes: 41 }],
              },
            },
          },
        ],
      })),
      summarizeScraping: jest.fn(async () => ({ summary: "Analisis sumber" })),
      generateIntelligence: jest.fn(async () => ({ executiveSummary: "Brief eksekutif" })),
      create: jest.fn(async () => undefined),
    };
    const processor = new SchedulerJobProcessor(
      repository as never,
      engines as never,
      reports as never,
    );

    await processor.process(commentMessage);

    expect(reports.create).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      expect.objectContaining({
        content: expect.objectContaining({
          sources: [
            expect.objectContaining({
              platform: "instagram",
              author: "metrotv",
              caption: "Prabowo hadir dalam agenda nasional",
              url: "https://www.instagram.com/p/post-1/",
              imageUrl: "https://cdn.instagram.test/post-1.jpg",
              topComments: [
                expect.objectContaining({
                  author: "publik",
                  text: "Komentar Instagram",
                  likes: 41,
                }),
              ],
            }),
          ],
        }),
      }),
    );
  });

  it("allows enough time for serialized TikTok and Twitter comment queues", () => {
    const configuredTimeout = process.env.SCHEDULER_COMMENT_ENRICHMENT_TIMEOUT_MS;
    delete process.env.SCHEDULER_COMMENT_ENRICHMENT_TIMEOUT_MS;
    try {
      const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
      const references = [
        ...Array.from({ length: 15 }, (_, index) => ({
          platform: "tiktok",
          registryJobId: `tiktok-${index}`,
          query: "prabowo",
          kind: "comments" as const,
        })),
        ...Array.from({ length: 15 }, (_, index) => ({
          platform: "twitter",
          registryJobId: `twitter-${index}`,
          query: "prabowo",
          kind: "comments" as const,
        })),
      ];
      const timeout = (
        processor as unknown as {
          commentEnrichmentTimeout(items: typeof references): number;
        }
      ).commentEnrichmentTimeout(references);

      expect(timeout).toBe(3_000_000);
    } finally {
      if (configuredTimeout === undefined) {
        delete process.env.SCHEDULER_COMMENT_ENRICHMENT_TIMEOUT_MS;
      } else {
        process.env.SCHEDULER_COMMENT_ENRICHMENT_TIMEOUT_MS = configuredTimeout;
      }
    }
  });

  it("does not truncate 50 serialized TikTok comment jobs at a shorter configured timeout", () => {
    const configuredTimeout = process.env.SCHEDULER_COMMENT_ENRICHMENT_TIMEOUT_MS;
    process.env.SCHEDULER_COMMENT_ENRICHMENT_TIMEOUT_MS = "7200000";
    try {
      const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
      const references = Array.from({ length: 50 }, (_, index) => ({
        platform: "tiktok",
        registryJobId: `tiktok-${index}`,
        query: "prabowo",
        kind: "comments" as const,
      }));
      const timeout = (
        processor as unknown as {
          commentEnrichmentTimeout(items: typeof references): number;
        }
      ).commentEnrichmentTimeout(references);

      expect(timeout).toBe(9_300_000);
    } finally {
      if (configuredTimeout === undefined)
        delete process.env.SCHEDULER_COMMENT_ENRICHMENT_TIMEOUT_MS;
      else process.env.SCHEDULER_COMMENT_ENRICHMENT_TIMEOUT_MS = configuredTimeout;
    }
  });

  it("falls back to database-only analysis when live AI exceeds the scheduler deadline", async () => {
    const configuredAttempts = process.env.SCHEDULER_AI_ANALYSIS_ATTEMPTS;
    const configuredTimeout = process.env.SCHEDULER_AI_ANALYSIS_TIMEOUT_MS;
    process.env.SCHEDULER_AI_ANALYSIS_ATTEMPTS = "2";
    process.env.SCHEDULER_AI_ANALYSIS_TIMEOUT_MS = "5000";
    jest.useFakeTimers();
    try {
      const reports = {};
      const repository = {
        findExecution: jest.fn(async () => ({ status: JobStatus.RUNNING })),
      };
      const processor = new SchedulerJobProcessor(
        repository as never,
        {} as never,
        reports as never,
      );
      const fallback = {
        analysis: { summary: "Fallback database" },
        intelligence: { executiveSummary: "Fallback database" },
        whatsapp: { message: "Fallback database" },
        commentStance: null,
      };
      const databaseAnalyzer = jest.fn(
        async (
          _context: string,
          _title: string,
          _sources: Array<Record<string, unknown>>,
          options: { requireLiveAi?: boolean; skipLiveAi?: boolean },
        ) => {
          if (options.requireLiveAi) return new Promise<never>(() => undefined);
          return fallback;
        },
      );

      const resultPromise = (
        processor as unknown as {
          generateScheduledAnalysis(
            analyzer: typeof databaseAnalyzer,
            context: string,
            title: string,
            sources: Array<Record<string, unknown>>,
            value: SchedulerQueueMessage,
          ): Promise<typeof fallback>;
        }
      ).generateScheduledAnalysis(
        databaseAnalyzer,
        "context",
        "title",
        [{ platform: "news" }],
        message,
      );

      await jest.advanceTimersByTimeAsync(5_000);
      await expect(resultPromise).resolves.toEqual({
        ...fallback,
        analysis: {
          ...fallback.analysis,
          providerWarning: expect.stringContaining("melewati batas waktu provider"),
        },
        intelligence: {
          ...fallback.intelligence,
          providerWarning: expect.stringContaining("melewati batas waktu provider"),
        },
        whatsapp: {
          ...fallback.whatsapp,
          providerWarning: expect.stringContaining("melewati batas waktu provider"),
        },
      });
      expect(databaseAnalyzer).toHaveBeenCalledTimes(2);
      expect(databaseAnalyzer).toHaveBeenNthCalledWith(
        2,
        "context",
        "title",
        [{ platform: "news" }],
        { requireLiveAi: false, skipLiveAi: true },
      );
    } finally {
      jest.useRealTimers();
      if (configuredAttempts === undefined) delete process.env.SCHEDULER_AI_ANALYSIS_ATTEMPTS;
      else process.env.SCHEDULER_AI_ANALYSIS_ATTEMPTS = configuredAttempts;
      if (configuredTimeout === undefined) delete process.env.SCHEDULER_AI_ANALYSIS_TIMEOUT_MS;
      else process.env.SCHEDULER_AI_ANALYSIS_TIMEOUT_MS = configuredTimeout;
    }
  });

  it("keeps every keyword result when report sources share the same platform", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const items = ["prabowo", "Gibran Rakabuming"].map((query) => ({
      platform: "tiktok",
      query,
      kind: "search",
      result: {
        result: {
          posts: Array.from({ length: 5 }, (_, index) => ({
            url: `https://www.tiktok.com/@media/video/${encodeURIComponent(query)}-${index}`,
            caption: `${query} posting ${index}`,
            username: "media",
            like_count: 100 - index,
          })),
        },
      },
    }));
    const sources = (
      processor as unknown as {
        extractSources(values: Array<Record<string, unknown>>): Array<Record<string, unknown>>;
      }
    ).extractSources(items);

    expect(sources).toHaveLength(10);
    expect(
      sources.filter((source) => (source.matchedQueries as string[]).includes("Gibran Rakabuming")),
    ).toHaveLength(5);
    expect(
      sources.filter((source) => (source.matchedQueries as string[]).includes("prabowo")),
    ).toHaveLength(5);
  });

  it("moves embedded social metrics out of the caption into engagement fields", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const sources = (
      processor as unknown as {
        extractSources(values: Array<Record<string, unknown>>): Array<Record<string, unknown>>;
      }
    ).extractSources([
      {
        platform: "instagram",
        query: "prabowo",
        kind: "search",
        result: {
          result: {
            posts: [
              {
                url: "https://www.instagram.com/p/post-1/",
                username: "detikpop",
                caption:
                  '16K likes, 708 comments - detikpop on August 2, 2026: "Innalillahi wainnailaihi rojiun..."',
              },
            ],
          },
        },
      },
    ]);

    expect(sources).toEqual([
      expect.objectContaining({
        caption: "Innalillahi wainnailaihi rojiun...",
        likesCount: 16_000,
        commentsCount: 708,
      }),
    ]);
  });

  it("extracts Instagram posts wrapped by result.item.posts", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const sources = (
      processor as unknown as {
        extractSources(values: Array<Record<string, unknown>>): Array<Record<string, unknown>>;
      }
    ).extractSources([
      {
        platform: "instagram",
        query: "Gibran Rakabuming",
        kind: "search",
        result: {
          result: {
            item: {
              posts: [
                {
                  url: "https://www.instagram.com/p/gibran-1/",
                  username: "warganet",
                  caption: "Gibran Rakabuming menghadiri kegiatan publik.",
                  like_count: 42,
                },
              ],
            },
          },
        },
      },
    ]);

    expect(sources).toEqual([
      expect.objectContaining({
        platform: "instagram",
        url: "https://www.instagram.com/p/gibran-1/",
        likesCount: 42,
      }),
    ]);
  });

  it("extracts every Instagram post from the normalized array result envelope", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const extractor = processor as unknown as {
      extractSources(values: Array<Record<string, unknown>>): Array<Record<string, unknown>>;
    };
    const posts = Array.from({ length: 14 }, (_, index) => ({
      url: `https://www.instagram.com/p/bemui-${index}/`,
      username: `media-${index}`,
      caption: `BEM UI menyampaikan aspirasi publik ${index}`,
    }));

    const sources = extractor.extractSources([
      {
        platform: "instagram",
        query: "BEMUI",
        kind: "search",
        result: {
          result: [{ item: { posts } }],
        },
      },
    ]);

    expect(sources).toHaveLength(14);
    expect(sources.map((source) => source.url)).toEqual(posts.map((post) => post.url));
  });

  it("keeps the complete bounded schedule comment corpus before configured display slicing", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const extractSources = (
      processor as unknown as {
        extractSources(values: Array<Record<string, unknown>>): Array<Record<string, unknown>>;
      }
    ).extractSources.bind(processor);
    const comments = Array.from({ length: 18 }, (_, index) => ({
      id: `schedule-comment-${index}`,
      author: `user-${index}`,
      text: `Komentar schedule ${index}`,
      likes: index,
    }));

    const [source] = extractSources([
      {
        platform: "tiktok",
        query: "MBG",
        kind: "comments",
        result: {
          result: {
            parentPostUrl: "https://www.tiktok.com/@media/video/mbg-1",
            parentPostAuthor: "media",
            topComments: comments,
          },
        },
      },
    ]);

    expect(source?.analysisComments).toHaveLength(18);
    expect(source?.topComments).toHaveLength(18);
    expect(
      (source?.topComments as Array<{ likes: number }>).map((comment) => comment.likes),
    ).toEqual([17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  });

  it("does not replace the schedule comment snapshot with Dataset Center comments", async () => {
    const prisma = {
      datasetPost: {
        findMany: jest.fn(async () => [
          {
            id: "dataset-post-1",
            platform: "tiktok",
            sourceUrl: "https://www.tiktok.com/@media/video/mbg-1",
            authorDisplayName: "Media",
            authorUsername: "media",
            text: "Posting MBG",
            thumbnailUrl: null,
            postedAt: new Date("2026-09-10T05:00:00.000Z"),
            likeCount: 100n,
            commentCount: 322_909n,
            viewCount: 1_000n,
            shareCount: 10n,
            keyword: { keyword: "MBG" },
            comments: Array.from({ length: 200 }, (_, index) => ({
              text: `Komentar historis ${index}`,
            })),
          },
        ]),
      },
    };
    const processor = new SchedulerJobProcessor(
      {} as never,
      {} as never,
      {} as never,
      prisma as never,
    );
    const withDatasetPostIds = (
      processor as unknown as {
        withDatasetPostIds(
          workspaceId: string,
          sources: Array<Record<string, unknown>>,
        ): Promise<Array<Record<string, unknown>>>;
      }
    ).withDatasetPostIds.bind(processor);
    const scheduleComments = [
      { id: "schedule-1", author: "warga", text: "Komentar dari schedule", likes: 9 },
    ];

    const [source] = await withDatasetPostIds("workspace-1", [
      {
        platform: "tiktok",
        url: "https://www.tiktok.com/@media/video/mbg-1",
        topComments: scheduleComments,
        analysisComments: scheduleComments,
      },
    ]);

    expect(source?.analysisComments).toEqual(scheduleComments);
    expect(source?.topComments).toEqual(scheduleComments);
    expect(JSON.stringify(source)).not.toContain("Komentar historis");
  });

  it("uses a proven editorial acronym variant for recovery without changing the logical query", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const internals = processor as unknown as {
      withEquivalentRecoveryQuery(
        params: Record<string, unknown>,
        query: string,
        sources: Array<Record<string, unknown>>,
      ): Record<string, unknown>;
      queryFromParams(params: Record<string, unknown>): string;
    };

    const params = internals.withEquivalentRecoveryQuery(
      {
        keyword: "BEMUI",
        max_articles: 10,
        date_from: "2026-08-15",
        date_to: "2026-08-21",
        official_media_domains: ["kontan.co.id", "kompas.com"],
      },
      "BEMUI",
      [
        {
          platform: "news",
          title: "BEM UI Demo di Bundaran HI dan Membawa Delapan Tuntutan",
          url: "https://www.kontan.co.id/news/bem-ui-demo",
        },
      ],
    );

    expect(params).toEqual(
      expect.objectContaining({
        keyword: "bem ui",
        schedule_query: "BEMUI",
        retrieval_query_variant: "bem ui",
        date_from: "2026-08-15",
        date_to: "2026-08-21",
        official_media_domains: ["kontan.co.id", "kompas.com"],
      }),
    );
    expect(internals.queryFromParams(params)).toBe("BEMUI");

    const resolverParams = internals.withEquivalentRecoveryQuery(
      { keyword: "Mayor Teddy", max_posts: 10 },
      "Mayor Teddy",
      ["media-a", "media-b", "media-c"].map((authorUsername, index) => ({
        platform: "twitter",
        authorUsername,
        text: `Seskab Teddy menjelaskan agenda kabinet ${index}`,
      })),
    );
    expect(resolverParams).toMatchObject({
      keyword: "seskab teddy",
      schedule_query: "Mayor Teddy",
      retrieval_query_variant: "seskab teddy",
    });
  });

  it("rotates official TikTok media accounts across recovery rounds", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const rotate = (
      processor as unknown as {
        withRecoverySourceCoverage(
          platform: "tiktok",
          params: Record<string, unknown>,
          round: number,
        ): Record<string, unknown>;
      }
    ).withRecoverySourceCoverage.bind(processor);
    const accounts = Array.from({ length: 12 }, (_, index) => `media-${index + 1}`);

    expect(rotate("tiktok", { official_media_accounts: accounts }, 1)).toMatchObject({
      asre_official_media_offset: 4,
      official_media_accounts: [
        "media-5",
        "media-6",
        "media-7",
        "media-8",
        "media-9",
        "media-10",
        "media-11",
        "media-12",
        "media-1",
        "media-2",
        "media-3",
        "media-4",
      ],
    });
    expect(rotate("tiktok", { official_media_accounts: accounts }, 2)).toMatchObject({
      asre_official_media_offset: 8,
      official_media_accounts: expect.arrayContaining(["media-1", "media-9"]),
    });
  });

  it("over-fetches recovery candidates but keeps every request inside engine limits", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const recoveryLimit = (
      processor as unknown as {
        adaptiveRecoveryRequestLimit(
          platform: "twitter" | "news",
          currentLimit: number,
          addition: number,
          round: number,
        ): number;
      }
    ).adaptiveRecoveryRequestLimit.bind(processor);

    expect(recoveryLimit("twitter", 8, 7, 1)).toBe(78);
    expect(recoveryLimit("news", 8, 4, 1)).toBe(20);
    expect(recoveryLimit("twitter", 50, 50, 3)).toBe(500);
  });

  it("keeps public and media Twitter accounts in broad mode but only media in strict mode", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const items = [
      {
        platform: "twitter",
        query: "Gibran Rakabuming",
        kind: "search",
        result: {
          result: {
            tweets: [
              {
                url: "https://x.com/warganet/status/1",
                username: "warganet",
                text: "Pembahasan Gibran Rakabuming dari akun publik.",
              },
              {
                url: "https://x.com/kompascom/status/2",
                username: "kompascom",
                text: "Berita Gibran Rakabuming.",
              },
            ],
          },
        },
      },
    ];
    const extractor = processor as unknown as {
      extractSources(
        values: Array<Record<string, unknown>>,
        relevanceMode?: "strict" | "broad",
      ): Array<Record<string, unknown>>;
    };

    expect(extractor.extractSources(items, "broad")).toEqual([
      expect.objectContaining({ url: "https://x.com/warganet/status/1" }),
      expect.objectContaining({ url: "https://x.com/kompascom/status/2" }),
    ]);
    expect(extractor.extractSources(items, "strict")).toEqual([
      expect.objectContaining({ url: "https://x.com/kompascom/status/2" }),
    ]);
  });

  it("keeps the full bounded acquisition pool before scheduler filtering", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const extractor = processor as unknown as {
      extractSources(
        values: Array<Record<string, unknown>>,
        relevanceMode?: "strict" | "broad",
      ): Array<Record<string, unknown>>;
    };
    const tweets = Array.from({ length: 300 }, (_, index) => ({
      url: `https://x.com/source/status/${index}`,
      username: `source-${index}`,
      text: `KKB Papua laporan ${index}`,
    }));

    expect(
      extractor.extractSources(
        [
          {
            platform: "twitter",
            query: "KKB Papua",
            kind: "search",
            result: { result: { tweets } },
          },
        ],
        "broad",
      ),
    ).toHaveLength(300);
  });

  it("normalizes fresh source timestamps and thumbnails before final date filtering", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const extractor = processor as unknown as {
      extractSources(values: Array<Record<string, unknown>>): Array<Record<string, unknown>>;
    };

    const sources = extractor.extractSources([
      {
        platform: "instagram",
        query: "RUU Perampasan Aset",
        kind: "search",
        result: {
          result: {
            posts: [
              {
                url: "https://www.instagram.com/p/example/",
                caption: "DPR membahas RUU Perampasan Aset",
                timestamp: "2026-08-14T09:00:00.000Z",
                displayUrl: "https://cdninstagram.com/example.jpg",
              },
            ],
          },
        },
      },
      {
        platform: "tiktok",
        query: "RUU Perampasan Aset",
        kind: "search",
        result: {
          result: {
            posts: [
              {
                url: "https://www.tiktok.com/@media/video/1",
                caption: "Pembahasan RUU Perampasan Aset",
                create_time_iso: "2026-08-14T10:00:00.000Z",
                thumbnail_url: "https://tiktokcdn.com/example.jpg",
              },
            ],
          },
        },
      },
      {
        platform: "news",
        query: "RUU Perampasan Aset",
        kind: "search",
        result: {
          result: {
            articles: [
              {
                url: "https://news.example.com/ruu-perampasan-aset",
                title: "Pembahasan RUU Perampasan Aset berlanjut",
                publish_date: "2026-08-14T11:00:00.000Z",
              },
            ],
          },
        },
      },
    ]);

    expect(sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          platform: "instagram",
          postedAt: "2026-08-14T09:00:00.000Z",
          imageUrl: "https://cdninstagram.com/example.jpg",
        }),
        expect.objectContaining({
          platform: "tiktok",
          postedAt: "2026-08-14T10:00:00.000Z",
          imageUrl: "https://tiktokcdn.com/example.jpg",
        }),
        expect.objectContaining({
          platform: "news",
          postedAt: "2026-08-14T11:00:00.000Z",
          url: "https://news.example.com/ruu-perampasan-aset",
        }),
      ]),
    );
  });

  it("normalizes provider aliases and epoch timestamps without losing the source", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const extractor = processor as unknown as {
      extractSources(values: Array<Record<string, unknown>>): Array<Record<string, unknown>>;
    };

    const [source] = extractor.extractSources([
      {
        platform: "twitter",
        query: "RUU Perampasan Aset",
        kind: "search",
        result: {
          result: {
            tweets: [
              {
                tweet_url: "https://x.com/kompascom/status/42",
                screen_name: "kompascom",
                full_text: "Pembahasan RUU Perampasan Aset berlanjut.",
                create_time: 1_786_694_400,
                favoriteCount: 12,
                replyCount: 4,
                retweetCount: 3,
              },
            ],
          },
        },
      },
    ]);

    expect(source).toEqual(
      expect.objectContaining({
        author: "kompascom",
        caption: "Pembahasan RUU Perampasan Aset berlanjut.",
        postedAt: new Date(1_786_694_400_000).toISOString(),
        likesCount: 12,
        commentsCount: 4,
        sharesCount: 3,
      }),
    );
  });

  it("uses comment-eligible posts for coverage and counts only latest failed attempts", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const commentJob = (platform: string, index: number, status: JobStatus) => ({
      status,
      input: {
        actor: platform === "twitter" ? "twitter_tweet_replies" : "post_comments_only",
        schedulerTaskKey: `scheduler-comment:execution-1:${platform}:${index}`,
        params: { post_url: `https://example.test/${platform}/${index}` },
      },
      engine: { platform },
    });
    const jobs = [
      ...Array.from({ length: 20 }, (_, index) =>
        commentJob("instagram", index, JobStatus.COMPLETED),
      ),
      commentJob("instagram", 20, JobStatus.FAILED),
      ...Array.from({ length: 49 }, (_, index) => commentJob("tiktok", index, JobStatus.COMPLETED)),
      ...Array.from({ length: 2 }, (_, index) => commentJob("twitter", index, JobStatus.COMPLETED)),
    ];
    const internals = processor as unknown as {
      scheduledCommentCoverage(
        engineJobs: typeof jobs,
        progressState: unknown,
        actualCounts: Record<string, number>,
        enabled: boolean,
      ): { expected: number; completed: number; incomplete: number };
      scheduledCommentFailureCount(engineJobs: typeof jobs): number;
    };

    expect(
      internals.scheduledCommentCoverage(
        jobs,
        {
          commentCoverage: {
            expectedByPlatform: { instagram: 20, tiktok: 49, twitter: 2 },
          },
        },
        { instagram: 21, tiktok: 49, twitter: 2 },
        true,
      ),
    ).toEqual({ expected: 71, completed: 71, incomplete: 0 });
    expect(internals.scheduledCommentFailureCount(jobs)).toBe(1);
  });
});
