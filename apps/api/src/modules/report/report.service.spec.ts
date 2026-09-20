import { BadRequestException } from "@nestjs/common";
import type { StartReportScrapingDto } from "./dto/report.dto";
import { ReportService } from "./report.service";

describe("ReportService scraping", () => {
  const audit = {
    record: jest.fn(async () => undefined),
  };
  const engines = {
    crawl: jest.fn(),
    status: jest.fn(),
  };
  const ai = {
    summarize: jest.fn(async () => ({
      summary: "Ringkasan parsial",
      issues: [],
      findings: [],
      sentiment: "netral",
      recommendations: [],
      model: "test-model",
      generatedAt: new Date().toISOString(),
    })),
  };
  const service = new ReportService({} as never, audit as never, engines as never, ai as never);

  beforeEach(() => {
    jest.clearAllMocks();
    engines.crawl.mockImplementation(
      async (_workspaceId: string, _userId: string, platform: string) => ({
        jobId: `job-${platform}`,
        status: "queued",
      }),
    );
  });

  it("does not poll terminal scraping jobs again", async () => {
    const completedJob = {
      id: "completed-job",
      externalJobId: "external-completed",
      status: "COMPLETED",
      input: { actor: "twitter_tweet_replies" },
      output: { result: [] },
      errorMessage: null,
      target: "tweet-1",
      investigationId: "investigation-1",
      createdAt: new Date("2026-08-23T00:00:00.000Z"),
      startedAt: new Date("2026-08-23T00:00:01.000Z"),
      finishedAt: new Date("2026-08-23T00:00:02.000Z"),
      engine: { platform: "twitter" },
    };
    const repository = {
      findScrapingJobs: jest.fn(async () => [completedJob]),
    };
    const terminalService = new ReportService(
      repository as never,
      audit as never,
      engines as never,
      ai as never,
    );

    const result = await terminalService.scrapingResults("workspace-1", {
      jobs: [
        {
          platform: "twitter",
          registryJobId: "completed-job",
          query: "Haji Isam",
          kind: "comments",
        },
      ],
    });

    expect(engines.status).not.toHaveBeenCalled();
    expect(repository.findScrapingJobs).toHaveBeenCalledTimes(1);
    expect(result.completed).toBe(1);
  });

  it("treats partial-success comment jobs as terminal usable results", async () => {
    const partialJob = {
      id: "partial-comment-job",
      externalJobId: "external-partial",
      status: "PARTIAL_SUCCESS",
      input: { actor: "post_comments_only" },
      output: { result: { comments: [{ id: "comment-1", text: "Komentar tersedia" }] } },
      errorMessage: null,
      target: "https://www.instagram.com/p/Example/",
      investigationId: "investigation-1",
      createdAt: new Date("2026-09-03T00:00:00.000Z"),
      startedAt: new Date("2026-09-03T00:00:01.000Z"),
      finishedAt: new Date("2026-09-03T00:00:02.000Z"),
      engine: { platform: "instagram" },
    };
    const repository = { findScrapingJobs: jest.fn(async () => [partialJob]) };
    const partialService = new ReportService(
      repository as never,
      audit as never,
      engines as never,
      ai as never,
    );

    const result = await partialService.scrapingResults("workspace-1", {
      jobs: [
        {
          platform: "instagram",
          registryJobId: "partial-comment-job",
          query: "Prabowo",
          kind: "comments",
          parentPostUrl: "https://www.instagram.com/p/Example/",
        },
      ],
    });

    expect(engines.status).not.toHaveBeenCalled();
    expect(result).toEqual(expect.objectContaining({ completed: 1, failed: 0, pending: 0 }));
    expect(result.items[0]).toEqual(expect.objectContaining({ status: "partial_success" }));
  });

  it("polls active scraping jobs and reloads their persisted state", async () => {
    const runningJob = {
      id: "running-job",
      externalJobId: "external-running",
      status: "RUNNING",
      input: { actor: "video_comments" },
      output: null,
      errorMessage: null,
      target: "video-1",
      investigationId: "investigation-1",
      createdAt: new Date("2026-08-23T00:00:00.000Z"),
      startedAt: new Date("2026-08-23T00:00:01.000Z"),
      finishedAt: null,
      engine: { platform: "tiktok" },
    };
    const completedJob = {
      ...runningJob,
      status: "COMPLETED",
      output: { result: [] },
      finishedAt: new Date("2026-08-23T00:00:02.000Z"),
    };
    const repository = {
      findScrapingJobs: jest
        .fn()
        .mockResolvedValueOnce([runningJob])
        .mockResolvedValueOnce([completedJob]),
    };
    engines.status.mockResolvedValueOnce({ status: "completed" });
    const activeService = new ReportService(
      repository as never,
      audit as never,
      engines as never,
      ai as never,
    );

    const result = await activeService.scrapingResults("workspace-1", {
      jobs: [
        {
          platform: "tiktok",
          registryJobId: "running-job",
          query: "Karhutla",
          kind: "comments",
        },
      ],
    });

    expect(engines.status).toHaveBeenCalledTimes(1);
    expect(repository.findScrapingJobs).toHaveBeenCalledTimes(2);
    expect(result.completed).toBe(1);
  });

  it("rejects a degraded AI result during explicit reanalysis instead of saving a fallback version", async () => {
    const strictAi = {
      summarize: jest.fn(async () => ({
        summary: "Fallback lokal",
        issues: [],
        findings: [],
        sentiment: "netral",
        recommendations: [],
        model: "local-extractive-fallback",
        generatedAt: new Date().toISOString(),
        degraded: true,
        providerWarning: "Kuota/token AI sedang habis.",
      })),
      generateIntelligence: jest.fn(),
      summarizeWhatsapp: jest.fn(),
    };
    const strictService = new ReportService(
      {} as never,
      audit as never,
      engines as never,
      strictAi as never,
    );

    await expect(
      strictService.analyzeDatabaseSources(
        "Analisis kebijakan",
        "Laporan kebijakan",
        [{ platform: "news", url: "https://example.test/news", caption: "Sumber" }],
        { requireLiveAi: true },
      ),
    ).rejects.toThrow(
      "Analisis ulang dihentikan pada rangkuman dan isu utama: Kuota/token AI sedang habis.",
    );
    expect(strictAi.generateIntelligence).not.toHaveBeenCalled();
    expect(strictAi.summarizeWhatsapp).not.toHaveBeenCalled();
  });

  it("runs comment stance before summary, intelligence, and WhatsApp generation", async () => {
    const pipelineAi = {
      analyzeCommentStance: jest.fn(async () => ({
        overview: "2 komentar telah diklasifikasikan",
        proAnalysis: "Satu komentar mendukung",
        kontraAnalysis: "Satu komentar menolak",
        neutralAnalysis: "Tidak ada komentar netral",
        keyDifferences: ["Dukungan dan penolakan berbeda"],
        pro: [{ commentId: "c-1", text: "setuju", author: "a", reason: "dukungan" }],
        kontra: [{ commentId: "c-2", text: "tolak", author: "b", reason: "penolakan" }],
        netral: [],
        model: "analyst-test",
        generatedAt: new Date().toISOString(),
        degraded: false,
        providerWarning: null,
      })),
      summarize: jest.fn(async () => ({
        summary: "Ringkasan AI",
        sourceOverview: [],
        controversialCommentInsights: [],
        issues: [],
        findings: [],
        sentiment: "campuran",
        recommendations: [],
        model: "analyst-test",
        generatedAt: new Date().toISOString(),
        degraded: false,
        providerWarning: null,
      })),
      generateIntelligence: jest.fn(async () => ({
        executiveSummary: "Eksekutif",
        recommendations: [],
        priorityActions: [],
        model: "analyst-test",
        generatedAt: new Date().toISOString(),
        degraded: false,
        providerWarning: null,
      })),
      summarizeWhatsapp: jest.fn(async () => ({
        text: "Brief WA",
        model: "analyst-test",
        degraded: false,
        providerWarning: null,
      })),
    };
    const pipelineService = new ReportService(
      {} as never,
      audit as never,
      engines as never,
      pipelineAi as never,
    );

    const result = await pipelineService.analyzeDatabaseSources(
      "Kebijakan fiskal",
      "Laporan harian",
      [
        {
          platform: "twitter",
          caption: "Pembahasan kebijakan",
          topComments: [
            { id: "c-1", author: "a", text: "setuju", likes: 20 },
            { id: "c-2", author: "b", text: "tolak", likes: 10 },
          ],
        },
      ],
      { requireLiveAi: true },
    );

    expect(pipelineAi.analyzeCommentStance).toHaveBeenCalledTimes(1);
    expect(pipelineAi.summarize).toHaveBeenCalledWith(
      expect.objectContaining({ sourceText: expect.stringContaining("HASIL_PRO_KONTRA") }),
    );
    expect(pipelineAi.analyzeCommentStance.mock.invocationCallOrder[0]!).toBeLessThan(
      pipelineAi.summarize.mock.invocationCallOrder[0]!,
    );
    expect(pipelineAi.summarize.mock.invocationCallOrder[0]!).toBeLessThan(
      pipelineAi.generateIntelligence.mock.invocationCallOrder[0]!,
    );
    expect(pipelineAi.generateIntelligence).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceText: expect.stringContaining('RANGKUMAN_SEBELUMNYA\n\n{"summary":"Ringkasan AI"'),
      }),
    );
    expect(pipelineAi.generateIntelligence.mock.invocationCallOrder[0]!).toBeLessThan(
      pipelineAi.summarizeWhatsapp.mock.invocationCallOrder[0]!,
    );
    expect(result.commentStance?.pro).toHaveLength(1);
    expect(result.whatsapp.text).toBe("Brief WA");
  });

  it("uses platform-aware hierarchical synthesis for a medium dataset", async () => {
    const hierarchicalAi = {
      analyzeCommentStance: jest.fn(async () => ({
        overview: "Komentar diklasifikasikan",
        proAnalysis: "Pro",
        kontraAnalysis: "Kontra",
        neutralAnalysis: "Netral",
        keyDifferences: [],
        pro: [],
        kontra: [],
        netral: [],
        model: "analyst-test",
        generatedAt: new Date().toISOString(),
        degraded: false,
        providerWarning: null,
      })),
      analyzeCommentStanceLocally: jest.fn(() => ({
        overview: "Komentar diklasifikasikan lokal",
        proAnalysis: "Pro",
        kontraAnalysis: "Kontra",
        neutralAnalysis: "Netral",
        keyDifferences: [],
        pro: [],
        kontra: [],
        netral: [],
        model: "local-keyword-fallback",
        generatedAt: new Date().toISOString(),
        degraded: true,
        providerWarning: "Pra-klasifikasi lokal",
      })),
      summarize: jest.fn(async (input: { sourceText: string; sourceCount: number }) => ({
        summary: input.sourceText.includes("ANALISIS PLATFORM")
          ? "Sintesis global"
          : "Analisis chunk",
        sourceOverview: [],
        controversialCommentInsights: [],
        issues: [],
        findings: [],
        sentiment: "campuran",
        recommendations: [],
        model: "analyst-test",
        generatedAt: new Date().toISOString(),
        degraded: false,
        providerWarning: null,
      })),
      generateIntelligence: jest.fn(async () => ({
        executiveSummary: "Eksekutif",
        recommendations: [],
        priorityActions: [],
        model: "analyst-test",
        generatedAt: new Date().toISOString(),
        degraded: false,
        providerWarning: null,
      })),
      summarizeWhatsapp: jest.fn(async () => ({
        text: "Brief WA",
        model: "analyst-test",
        degraded: false,
        providerWarning: null,
      })),
    };
    const hierarchicalService = new ReportService(
      {} as never,
      audit as never,
      engines as never,
      hierarchicalAi as never,
    );
    const comments = (prefix: string) =>
      Array.from({ length: 20 }, (_, index) => ({
        id: `${prefix}-${index}`,
        author: `author-${index}`,
        text: `${prefix} komentar ${index}`,
        likes: index,
      }));
    const progress = jest.fn(async () => undefined);

    const result = await hierarchicalService.analyzeDatabaseSources(
      "Analisis lintas platform",
      "Laporan lintas platform",
      [
        { platform: "instagram", caption: "Instagram", topComments: comments("ig") },
        { platform: "twitter", caption: "Twitter", topComments: comments("x") },
      ],
      { requireLiveAi: true, analysisJobId: "analysis-1", onProgress: progress },
    );

    const summarizeInputs = hierarchicalAi.summarize.mock.calls.map((call) => call[0].sourceText);
    expect(summarizeInputs).toHaveLength(3);
    expect(summarizeInputs[0]).toContain("[INSTAGRAM]");
    expect(summarizeInputs[0]).not.toContain("[TWITTER]");
    expect(summarizeInputs[1]).toContain("[TWITTER]");
    expect(summarizeInputs[1]).not.toContain("[INSTAGRAM]");
    expect(summarizeInputs[2]).toContain("ANALISIS PLATFORM 1");
    expect(summarizeInputs[2]).toContain("ANALISIS PLATFORM 2");
    expect(summarizeInputs[2]).toContain(
      "[SOURCE_COVERAGE platform=instagram | posts=1 | articles=0 | commentGroups=1 | comments=20 | capturedComments=20]",
    );
    expect(summarizeInputs[2]).not.toMatch(/batchId=|status=success|\{\s*"summary"/);
    expect(hierarchicalAi.summarize.mock.calls.map((call) => call[0].sourceCount)).toEqual([
      1, 1, 2,
    ]);
    expect(result.analysis.summary).toBe("Sintesis global");
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({ stage: "cross_platform_synthesis", status: "completed" }),
    );
  });

  it("rejects a degraded intermediate chunk during strict hierarchical reanalysis", async () => {
    const hierarchicalAi = {
      analyzeCommentStance: jest.fn(async () => ({
        pro: [],
        kontra: [],
        netral: [],
        model: "analyst-test",
        generatedAt: new Date().toISOString(),
        degraded: false,
        providerWarning: null,
      })),
      analyzeCommentStanceLocally: jest.fn(() => ({
        overview: "Komentar diklasifikasikan lokal",
        proAnalysis: "Pro",
        kontraAnalysis: "Kontra",
        neutralAnalysis: "Netral",
        keyDifferences: [],
        pro: [],
        kontra: [],
        netral: [],
        model: "local-keyword-fallback",
        generatedAt: new Date().toISOString(),
        degraded: true,
        providerWarning: "Pra-klasifikasi lokal",
      })),
      summarize: jest.fn(async (input: { sourceText: string }) => ({
        summary: input.sourceText.includes("INTERMEDIATE") ? "Sintesis" : "Fallback chunk",
        sourceOverview: [],
        controversialCommentInsights: [],
        issues: [],
        findings: [],
        sentiment: "campuran",
        recommendations: [],
        model: input.sourceText.includes("INTERMEDIATE")
          ? "analyst-test"
          : "local-extractive-fallback",
        generatedAt: new Date().toISOString(),
        degraded: !input.sourceText.includes("INTERMEDIATE"),
        providerWarning: input.sourceText.includes("INTERMEDIATE")
          ? null
          : "Respons chunk tidak lengkap.",
      })),
      generateIntelligence: jest.fn(async () => ({
        executiveSummary: "Eksekutif",
        recommendations: [],
        priorityActions: [],
        model: "analyst-test",
        generatedAt: new Date().toISOString(),
        degraded: false,
        providerWarning: null,
      })),
      summarizeWhatsapp: jest.fn(async () => ({
        text: "Brief WA",
        model: "analyst-test",
        degraded: false,
        providerWarning: null,
      })),
    };
    const hierarchicalService = new ReportService(
      {} as never,
      audit as never,
      engines as never,
      hierarchicalAi as never,
    );
    const comments = (prefix: string) =>
      Array.from({ length: 20 }, (_, index) => ({
        id: `${prefix}-comment-${index}`,
        text: `${prefix} komentar ${index}`,
        likes: index,
      }));

    await expect(
      hierarchicalService.analyzeDatabaseSources(
        "Analisis lintas platform",
        "Laporan lintas platform",
        [
          { platform: "instagram", caption: "Instagram", topComments: comments("instagram") },
          { platform: "twitter", caption: "Twitter", topComments: comments("twitter") },
        ],
        { requireLiveAi: true },
      ),
    ).rejects.toThrow("Analisis ulang dihentikan pada analisis platform instagram");
  });

  it("retains the complete unique stance corpus across every available platform", () => {
    const manyComments = (platform: string) =>
      Array.from({ length: 30 }, (_, index) => ({
        id: `${platform}-${index}`,
        author: `${platform}-author-${index}`,
        text: `${platform} komentar ${index}`,
        likes: 100 - index,
      }));
    const scheduledStanceComments = (
      service as unknown as {
        scheduledStanceComments: (
          sources: Array<Record<string, unknown>>,
        ) => Array<Record<string, unknown>>;
      }
    ).scheduledStanceComments.bind(service);

    const selected = scheduledStanceComments(
      ["instagram", "tiktok", "twitter", "news"].flatMap((platform) =>
        [1, 2].map((source) => ({
          platform,
          topComments: manyComments(`${platform}-${source}`),
        })),
      ),
    );

    expect(selected).toHaveLength(240);
    expect(new Set(selected.map((comment) => comment.platform))).toEqual(
      new Set(["instagram", "tiktok", "twitter", "news"]),
    );
  });

  it("retains the full unique AI analysis corpus while keeping every post", () => {
    const bounded = (
      service as unknown as {
        analysisSourcesWithinCommentBudget: (
          sources: Array<Record<string, unknown>>,
        ) => Array<Record<string, unknown>>;
      }
    ).analysisSourcesWithinCommentBudget(
      Array.from({ length: 50 }, (_, sourceIndex) => ({
        id: `post-${sourceIndex}`,
        platform: ["instagram", "tiktok", "twitter", "news"][sourceIndex % 4],
        topComments: Array.from({ length: 10 }, (_, commentIndex) => ({
          id: `comment-${sourceIndex}-${commentIndex}`,
          text: `Komentar ${sourceIndex}-${commentIndex}`,
        })),
      })),
    );

    expect(bounded).toHaveLength(50);
    expect(
      bounded.reduce(
        (total, source) =>
          total + (Array.isArray(source.topComments) ? source.topComments.length : 0),
        0,
      ),
    ).toBe(500);
    expect(bounded.every((source) => Array.isArray(source.topComments))).toBe(true);
    expect(bounded.every((source) => (source.topComments as unknown[]).length === 10)).toBe(true);
  });

  it("scales the AI deadline from 17 to 23 minutes for 20 through 50 posts per platform", () => {
    const sources = (postsPerPlatform: number) =>
      ["instagram", "tiktok", "twitter", "news"].flatMap((platform) =>
        Array.from({ length: postsPerPlatform }, (_, index) => ({
          id: `${platform}-${index}`,
          platform,
        })),
      );

    expect(service.analysisTimeoutMs(sources(20))).toBe(17 * 60_000);
    expect(service.analysisTimeoutMs(sources(30))).toBe(19 * 60_000);
    expect(service.analysisTimeoutMs(sources(40))).toBe(21 * 60_000);
    expect(service.analysisTimeoutMs(sources(50))).toBe(23 * 60_000);
  });

  it("uses the Instagram reel comment actor for reel URLs", async () => {
    await service.enrichDatasetComments("workspace-1", "user-1", {
      investigationId: "investigation-1",
      sources: [
        {
          platform: "instagram",
          url: "https://www.instagram.com/reel/Example123/",
          query: "Prabowo Subianto",
          likesCount: 100,
        },
      ],
      commentBudgetsPerPost: { instagram: 50 },
    });

    expect(engines.crawl).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      "instagram",
      expect.objectContaining({
        actor: "reels_comments",
        params: {
          reel_url: "https://www.instagram.com/reel/Example123/",
          max_comments: 50,
          adaptive: false,
          allow_partial_results: true,
          batch_size: 20,
          confidence_threshold: 0.92,
        },
      }),
      expect.objectContaining({
        commentSelection: {
          strategy: "representative",
          keyword: "Prabowo Subianto",
          maxCandidates: 50,
        },
      }),
    );
  });

  it("uses the comments-only actor for regular Instagram posts", async () => {
    await service.enrichDatasetComments("workspace-1", "user-1", {
      investigationId: "investigation-1",
      sources: [
        {
          platform: "instagram",
          url: "https://www.instagram.com/p/ExamplePost/",
          query: "Demo Mahasiswa",
          likesCount: 50,
          commentsCount: 436,
        },
      ],
      commentBudgetsPerPost: { instagram: 50 },
    });

    expect(engines.crawl).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      "instagram",
      expect.objectContaining({
        actor: "post_comments_only",
        params: expect.objectContaining({
          post_url: "https://www.instagram.com/p/ExamplePost/",
          max_comments: 50,
          allow_partial_results: true,
          expected_comment_count: 436,
        }),
      }),
      expect.any(Object),
    );
  });

  it("prioritizes posts with declared comments over higher-view empty posts", async () => {
    await service.enrichDatasetComments("workspace-1", "user-1", {
      investigationId: "investigation-1",
      maxPostsPerPlatform: 1,
      sources: [
        {
          platform: "twitter",
          url: "https://x.com/omega/status/100",
          query: "Demo Mahasiswa",
          viewsCount: 1_000_000,
          reply_count: 0,
        },
        {
          platform: "twitter",
          url: "https://x.com/omega/status/200",
          query: "Demo Mahasiswa",
          viewsCount: 100,
          stats: { reply_count: 25 },
        },
      ],
    });

    expect(engines.crawl).toHaveBeenCalledTimes(1);
    expect(engines.crawl).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      "twitter",
      expect.objectContaining({
        params: expect.objectContaining({
          tweet_id: "200",
        }),
      }),
      expect.any(Object),
    );
  });

  it("enables exhaustive partial-safe Instagram fallback only on the final recovery", async () => {
    await service.enrichDatasetComments(
      "workspace-1",
      "user-1",
      {
        investigationId: "investigation-1",
        sources: [
          {
            platform: "instagram",
            url: "https://www.instagram.com/p/FinalRecovery/",
            query: "Demo Mahasiswa",
            commentsCount: 305,
          },
        ],
        commentBudgetsPerPost: { instagram: 50 },
      },
      { retryCount: 3, finalRecovery: true },
    );

    expect(engines.crawl).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      "instagram",
      expect.objectContaining({
        params: expect.objectContaining({
          adaptive: false,
          allow_partial_results: true,
          exhaustive_fallback: true,
          expected_comment_count: 305,
        }),
      }),
      expect.objectContaining({ retryCount: 3, finalRecovery: true }),
    );
  });

  it("uses the scheduler candidate limit without weakening comment ranking", async () => {
    await service.enrichDatasetComments("workspace-1", "user-1", {
      investigationId: "investigation-1",
      sources: [
        {
          platform: "tiktok",
          url: "https://www.tiktok.com/@omega/video/123",
          query: "Bahlil",
          likesCount: 100,
          commentsCount: 275,
        },
      ],
      commentBudgetsPerPost: { tiktok: 50 },
    });

    expect(engines.crawl).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      "tiktok",
      expect.objectContaining({
        actor: "video_comments",
        params: expect.objectContaining({
          max_comments: 50,
          adaptive_maximum: 50,
          adaptive: false,
          expected_comment_count: 275,
        }),
      }),
      expect.objectContaining({
        commentSelection: {
          strategy: "representative",
          keyword: "Bahlil",
          maxCandidates: 50,
        },
      }),
    );
  });

  it("forwards a custom 100-comment pool to every social engine", async () => {
    await service.enrichDatasetComments("workspace-1", "user-1", {
      investigationId: "investigation-1",
      sources: [
        {
          platform: "instagram",
          url: "https://www.instagram.com/p/FullPool/",
          query: "Bahlil",
        },
        {
          platform: "tiktok",
          url: "https://www.tiktok.com/@omega/video/456",
          query: "Bahlil",
        },
        {
          platform: "twitter",
          url: "https://x.com/omega/status/456",
          query: "Bahlil",
        },
      ],
      commentBudgetsPerPost: { instagram: 100, tiktok: 100, twitter: 100 },
    });

    expect(engines.crawl).toHaveBeenCalledTimes(3);
    for (const call of engines.crawl.mock.calls) {
      expect(call[3].params).toEqual(expect.objectContaining({ adaptive: false }));
      expect(call[4].commentSelection).toEqual(expect.objectContaining({ maxCandidates: 100 }));
    }
    expect(engines.crawl.mock.calls[0]?.[3].params.max_comments).toBe(100);
    expect(engines.crawl.mock.calls[1]?.[3].params.adaptive_maximum).toBe(100);
    expect(engines.crawl.mock.calls[2]?.[3].params.limit).toBe(100);
  });

  it("carries the Dataset post identity and canonical tweet URL into comment jobs", async () => {
    await service.enrichDatasetComments("workspace-1", "user-1", {
      investigationId: "investigation-1",
      sources: [
        {
          id: "dataset-tweet-1",
          platform: "twitter",
          url: "https://x.com/omega/status/123456789",
          query: "Prabowo Subianto",
        },
      ],
      commentBudgetsPerPost: { twitter: 50 },
    });

    expect(engines.crawl).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      "twitter",
      expect.objectContaining({
        actor: "twitter_tweet_replies",
        params: expect.objectContaining({
          dataset_post_id: "dataset-tweet-1",
          tweet_id: "123456789",
          tweet_url: "https://x.com/omega/status/123456789",
          adaptive: false,
        }),
      }),
      expect.objectContaining({
        commentSelection: {
          strategy: "representative",
          keyword: "Prabowo Subianto",
          maxCandidates: 50,
        },
      }),
    );
  });

  it("queues comment enrichment for every stored social post within the requested coverage", async () => {
    (
      service as unknown as {
        commentQueueDelay: (platform: string, queuedCount: number) => Promise<void>;
      }
    ).commentQueueDelay = jest.fn(async () => undefined);
    const sources = Array.from({ length: 55 }, (_, index) => ({
      platform: "twitter",
      url: `https://x.com/omega/status/${index + 1}`,
      query: "TNI",
      likesCount: 55 - index,
    }));

    const result = await service.enrichDatasetComments("workspace-1", "user-1", {
      investigationId: "investigation-1",
      sources,
      maxPostsPerPlatform: sources.length,
    });

    expect(result.requestedPosts).toBe(55);
    expect(result.queuedJobs).toBe(55);
    expect(engines.crawl).toHaveBeenCalledTimes(55);
  });

  it("maps keyword scraping to each platform actor and parameter contract", async () => {
    const input: StartReportScrapingDto = {
      investigationId: "investigation-1",
      mode: "keyword",
      queries: ["prabowo"],
      lookbackDays: 7,
      platforms: ["instagram", "tiktok", "twitter"],
      limits: {
        instagram: 5,
        tiktok: 15,
        twitter: 20,
      },
    };

    const result = await service.startScraping("workspace-1", "user-1", input);

    expect(result.queuedJobs).toBe(3);
    expect(engines.crawl).toHaveBeenNthCalledWith(
      1,
      "workspace-1",
      "user-1",
      "instagram",
      expect.objectContaining({
        actor: "keyword_search",
        params: expect.objectContaining({
          keyword: "prabowo",
          max_posts: 5,
        }),
      }),
    );
    expect(engines.crawl).toHaveBeenNthCalledWith(
      2,
      "workspace-1",
      "user-1",
      "tiktok",
      expect.objectContaining({
        actor: "keyword_search",
        params: expect.objectContaining({
          keyword: "prabowo",
          max_posts: 15,
          lookback_days: 7,
        }),
      }),
    );
    expect(engines.crawl).toHaveBeenNthCalledWith(
      3,
      "workspace-1",
      "user-1",
      "twitter",
      expect.objectContaining({
        actor: "twitter_search_tweets",
        params: expect.objectContaining({
          keyword: "prabowo",
          lang: "id",
          limit: 20,
          product: "Top",
          lookback_days: 7,
          since: expect.any(String),
          until: expect.any(String),
        }),
      }),
    );
  });

  it("uses hashtag actors and preserves the hashtag in Twitter search", async () => {
    const input: StartReportScrapingDto = {
      investigationId: "investigation-1",
      mode: "hashtag",
      queries: ["#prabowo"],
      lookbackDays: 14,
      platforms: ["instagram", "tiktok", "twitter"],
      limits: {
        instagram: 5,
        tiktok: 5,
        twitter: 5,
      },
    };

    await service.startScraping("workspace-1", "user-1", input);

    expect(engines.crawl).toHaveBeenNthCalledWith(
      1,
      "workspace-1",
      "user-1",
      "instagram",
      expect.objectContaining({
        actor: "hashtag_search",
        params: expect.objectContaining({
          hashtag: "prabowo",
          max_posts: 5,
          sort: "recent",
          days: 14,
        }),
      }),
    );
    expect(engines.crawl).toHaveBeenNthCalledWith(
      2,
      "workspace-1",
      "user-1",
      "tiktok",
      expect.objectContaining({
        actor: "hashtag_search",
        params: expect.objectContaining({
          hashtag: "prabowo",
          max_posts: 5,
          days: 14,
        }),
      }),
    );
    expect(engines.crawl).toHaveBeenNthCalledWith(
      3,
      "workspace-1",
      "user-1",
      "twitter",
      expect.objectContaining({
        actor: "twitter_search_tweets",
        params: expect.objectContaining({
          keyword: "#prabowo",
          limit: 5,
          lookback_days: 14,
          since: expect.any(String),
          until: expect.any(String),
        }),
      }),
    );
  });

  it("maps News keyword reports and rejects unsupported News hashtag reports", async () => {
    await service.startScraping("workspace-1", "user-1", {
      investigationId: "investigation-1",
      mode: "keyword",
      queries: ["prabowo"],
      platforms: ["news"],
      limits: { news: 5 },
    });

    expect(engines.crawl).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      "news",
      expect.objectContaining({
        actor: "keyword_search",
        params: expect.objectContaining({
          keyword: "prabowo",
          max_articles: 5,
          fetch_full_text: false,
          use_playwright: false,
          lookback_days: 30,
        }),
      }),
    );

    await expect(
      service.startScraping("workspace-1", "user-1", {
        investigationId: "investigation-1",
        mode: "hashtag",
        queries: ["#prabowo"],
        platforms: ["news"],
        limits: { news: 5 },
      }),
    ).rejects.toThrow("News Engine only supports keyword search");
  });

  it("queues every platform for more than two normalized queries", async () => {
    const result = await service.startScraping("workspace-1", "user-1", {
      investigationId: "investigation-1",
      mode: "keyword",
      queries: ["prabowo", "gibran", "makan gratis"],
      platforms: ["instagram", "tiktok", "twitter"],
      limits: {
        instagram: 5,
        tiktok: 5,
        twitter: 5,
      },
    });

    expect(result.requestedJobs).toBe(9);
    expect(result.queuedJobs).toBe(9);
    expect(engines.crawl).toHaveBeenCalledTimes(9);
    expect(result.queries).toEqual(["prabowo", "gibran", "makan gratis"]);
  });

  it("uses AI platform-specific queries instead of sending one generic query to every engine", async () => {
    const result = await service.startScraping("workspace-1", "user-1", {
      investigationId: "investigation-1",
      mode: "keyword",
      queries: ["query sosial ringkas"],
      platforms: ["instagram", "twitter", "news"],
      limits: { instagram: 5, twitter: 5, news: 5 },
      platformQueries: {
        instagram: ["Amran", "pabrik gula"],
        twitter: ['"Amran Sulaiman" "pabrik gula" -filter:retweets'],
        news: ['"Amran Sulaiman" "pabrik gula" "kebun tebu"'],
      },
    });

    expect(result.requestedJobs).toBe(4);
    expect(engines.crawl.mock.calls.map((call) => [call[2], call[3].params.keyword])).toEqual([
      ["instagram", "Amran"],
      ["instagram", "pabrik gula"],
      ["twitter", '"Amran Sulaiman" "pabrik gula" -filter:retweets'],
      ["news", '"Amran Sulaiman" "pabrik gula" "kebun tebu"'],
    ]);
  });

  it("queues one post for every ten requested comments and reserves ten comments per post", async () => {
    jest.spyOn(service, "scrapingResults").mockResolvedValueOnce({
      total: 3,
      completed: 3,
      failed: 0,
      pending: 0,
      items: [30, 20, 10].map((engagement, index) => ({
        platform: "instagram",
        registryJobId: `search-${index}`,
        query: "prabowo",
        jobId: `external-${index}`,
        actor: "keyword_search",
        status: "completed",
        startedAt: "2026-07-28T00:00:00.000Z",
        finishedAt: "2026-07-28T00:00:30.000Z",
        records: 1,
        errorMessage: null,
        failureCode: null,
        requiresSessionUpdate: false,
        result: {
          platform: "instagram",
          jobId: `external-${index}`,
          actor: "keyword_search",
          status: "completed",
          startedAt: "2026-07-28T00:00:00.000Z",
          finishedAt: "2026-07-28T00:00:30.000Z",
          records: 1,
          result: {
            items: [
              {
                url: `https://www.instagram.com/p/post-${index}/`,
                like_count: engagement,
              },
            ],
          },
          retrievedAt: new Date().toISOString(),
        },
      })),
    });

    const result = await service.enrichComments(
      "workspace-1",
      "user-1",
      {
        investigationId: "investigation-1",
        jobs: [
          { platform: "instagram", registryJobId: "search-0", query: "prabowo" },
          { platform: "instagram", registryJobId: "search-1", query: "prabowo" },
          { platform: "instagram", registryJobId: "search-2", query: "prabowo" },
        ],
        commentLimits: { instagram: 20 },
      },
      { schedulerExecutionId: "execution-1" },
    );

    expect(result.queuedJobs).toBe(3);
    expect(engines.crawl.mock.calls.map((call) => call[3].actor)).toEqual([
      "post_comments_only",
      "post_comments_only",
      "post_comments_only",
    ]);
    expect(engines.crawl.mock.calls.map((call) => call[3].params.max_comments)).toEqual([
      20, 20, 20,
    ]);
    expect(engines.crawl.mock.calls.map((call) => call[4])).toEqual([
      {
        schedulerExecutionId: "execution-1",
        commentSelection: {
          strategy: "representative",
          keyword: "prabowo",
          maxCandidates: 20,
        },
        schedulerTaskKey:
          "scheduler-comment:execution-1:instagram:https://www.instagram.com/p/post-0/",
      },
      {
        schedulerExecutionId: "execution-1",
        commentSelection: {
          strategy: "representative",
          keyword: "prabowo",
          maxCandidates: 20,
        },
        schedulerTaskKey:
          "scheduler-comment:execution-1:instagram:https://www.instagram.com/p/post-1/",
      },
      {
        schedulerExecutionId: "execution-1",
        commentSelection: {
          strategy: "representative",
          keyword: "prabowo",
          maxCandidates: 20,
        },
        schedulerTaskKey:
          "scheduler-comment:execution-1:instagram:https://www.instagram.com/p/post-2/",
      },
    ]);
  });

  it("uses a scheduler-specific post count and per-post comment budget", async () => {
    jest.spyOn(service, "scrapingResults").mockResolvedValueOnce({
      total: 3,
      completed: 3,
      failed: 0,
      pending: 0,
      items: [1, 2, 3].map((index) => ({
        platform: "instagram",
        registryJobId: `search-${index}`,
        query: "bahlil",
        kind: "search" as const,
        jobId: `external-${index}`,
        actor: "keyword_search",
        status: "completed",
        startedAt: null,
        finishedAt: null,
        records: 1,
        errorMessage: null,
        failureCode: null,
        requiresSessionUpdate: false,
        result: {
          platform: "instagram",
          jobId: `external-${index}`,
          actor: "keyword_search",
          status: "completed",
          records: 1,
          result: {
            items: [
              {
                url: `https://www.instagram.com/p/bahlil-${index}/`,
                like_count: 100 - index,
              },
            ],
          },
          retrievedAt: new Date().toISOString(),
        },
      })),
    });

    const result = await service.enrichComments(
      "workspace-1",
      "user-1",
      {
        investigationId: "investigation-1",
        jobs: [1, 2, 3].map((index) => ({
          platform: "instagram",
          registryJobId: `search-${index}`,
          query: "bahlil",
        })),
        commentLimits: { instagram: 50 },
      },
      {
        schedulerExecutionId: "execution-bahlil",
        maxPostsPerPlatform: { instagram: 2 },
        commentBudgetsPerPost: { instagram: 50 },
      },
    );

    expect(result.queuedJobs).toBe(2);
    expect(engines.crawl.mock.calls.map((call) => call[3].params.max_comments)).toEqual([50, 50]);
  });

  it("retries comment job publication instead of skipping an Instagram post", async () => {
    jest
      .spyOn(service as unknown as { delay(milliseconds: number): Promise<void> }, "delay")
      .mockResolvedValue(undefined);
    engines.crawl
      .mockRejectedValueOnce(new Error("queue temporarily unavailable"))
      .mockResolvedValueOnce({ jobId: "instagram-comment-retry", status: "queued" });

    const result = await service.enrichDatasetComments(
      "workspace-1",
      "user-1",
      {
        investigationId: "investigation-1",
        sources: [
          {
            datasetPostId: "instagram-post-1",
            platform: "instagram",
            query: "BEM UI",
            url: "https://www.instagram.com/p/bem-ui/",
            commentsCount: 100,
          },
        ],
        maxPostsPerPlatform: 1,
        commentBudgetsPerPost: { instagram: 100 },
      },
      {
        schedulerExecutionId: "execution-1",
        maxRetries: 1,
        retryDelaySeconds: 1,
      },
    );

    expect(result).toMatchObject({ requestedPosts: 1, queuedJobs: 1, errors: [] });
    expect(engines.crawl).toHaveBeenCalledTimes(2);
    expect(engines.crawl.mock.calls[1]?.[4]).toEqual(expect.objectContaining({ retryCount: 1 }));
  });

  it("groups comment jobs by platform to avoid repeated browser engine cold starts", async () => {
    jest
      .spyOn(
        service as unknown as {
          commentQueueDelay(platform: string, queuedCount: number): Promise<void>;
        },
        "commentQueueDelay",
      )
      .mockResolvedValue(undefined);
    jest.spyOn(service, "scrapingResults").mockResolvedValueOnce({
      total: 6,
      completed: 6,
      failed: 0,
      pending: 0,
      items: (["instagram", "tiktok", "twitter"] as const).flatMap((platform) =>
        [1, 2].map((index) => ({
          platform,
          registryJobId: `${platform}-search`,
          query: "prabowo",
          kind: "search" as const,
          jobId: `${platform}-external`,
          actor: "keyword_search",
          status: "completed",
          startedAt: "2026-07-28T00:00:00.000Z",
          finishedAt: "2026-07-28T00:00:30.000Z",
          records: 2,
          errorMessage: null,
          failureCode: null,
          requiresSessionUpdate: false,
          result: {
            platform,
            jobId: `${platform}-external`,
            actor: "keyword_search",
            status: "completed",
            records: 2,
            result: {
              items: [
                {
                  url:
                    platform === "instagram"
                      ? `https://www.instagram.com/p/post-${index}/`
                      : platform === "tiktok"
                        ? `https://www.tiktok.com/@source/video/${index}`
                        : `https://x.com/source/status/${index}`,
                  comment_count: 100 - index,
                },
              ],
            },
            retrievedAt: new Date().toISOString(),
          },
        })),
      ),
    });

    const result = await service.enrichComments("workspace-1", "user-1", {
      investigationId: "investigation-1",
      jobs: (["instagram", "tiktok", "twitter"] as const).map((platform) => ({
        platform,
        registryJobId: `${platform}-search`,
        query: "prabowo",
      })),
      commentLimits: { instagram: 20, tiktok: 20, twitter: 20 },
    });

    expect(result.queuedJobs).toBe(6);
    expect(engines.crawl.mock.calls.map((call) => call[2])).toEqual([
      "instagram",
      "instagram",
      "tiktok",
      "tiktok",
      "twitter",
      "twitter",
    ]);
  });

  it("extracts and ranks nested social comments without treating the post caption as a comment", () => {
    const comments = (
      service as unknown as {
        topComments(value: unknown): Array<{ author: string; text: string; likes: number }>;
      }
    ).topComments({
      description: "caption posting",
      comments: [
        {
          text: "komentar pertama",
          like_count: 3,
          author: { username: "account-one" },
        },
        {
          text: "komentar teratas",
          stats: { like_count: 17 },
          author: { username: "account-two" },
        },
      ],
    });

    expect(comments).toEqual([
      { author: "account-two", text: "komentar teratas", likes: 17 },
      { author: "account-one", text: "komentar pertama", likes: 3 },
    ]);
  });

  it("preserves Instagram post metadata from a completed comment actor result", () => {
    const metadata = (
      service as unknown as {
        commentPostMetadata(
          value: unknown,
          parentPostUrl: string,
        ): { author: string; caption: string; imageUrl: string } | null;
      }
    ).commentPostMetadata(
      {
        item: {
          post: {
            url: "https://www.instagram.com/p/source-post/",
            owner: { username: "metrotv" },
            caption: "Caption posting Instagram",
            image_versions2: {
              candidates: [{ url: "https://cdn.instagram.test/source-post.jpg" }],
            },
          },
          comments: [{ text: "Komentar publik", like_count: 8 }],
        },
      },
      "https://www.instagram.com/p/source-post/",
    );

    expect(metadata).toEqual({
      author: "metrotv",
      caption: "Caption posting Instagram",
      imageUrl: "https://cdn.instagram.test/source-post.jpg",
    });
  });

  it("puts social comments before posts and News in the AI source payload", () => {
    const sources = (
      service as unknown as {
        balancedAnalysisPosts(
          items: Array<{
            platform: string;
            query: string;
            result: unknown;
            kind?: "search" | "comments";
            parentPostUrl?: string;
          }>,
        ): string[];
      }
    ).balancedAnalysisPosts([
      {
        platform: "news",
        query: "prabowo",
        result: { articles: [{ title: "Berita kebijakan", url: "https://news.test/1" }] },
      },
      {
        platform: "instagram",
        query: "prabowo",
        result: { posts: [{ caption: "Caption media sosial" }] },
      },
      {
        platform: "instagram",
        query: "prabowo",
        kind: "comments",
        parentPostUrl: "https://www.instagram.com/p/source-post/",
        result: {
          topComments: [{ author: "publik", text: "Komentar publik", likes: 25 }],
        },
      },
    ]);

    expect(sources.join("\n")).toContain("SOCIAL_COMMENT");
    expect(sources.join("\n")).toContain("sourceUrl=https://www.instagram.com/p/source-post/");
    expect(sources.join("\n")).toContain("Caption media sosial");
    expect(sources.join("\n")).toContain("Berita kebijakan");
    expect(sources.findIndex((source) => source.includes("SOCIAL_COMMENT"))).toBeLessThan(
      sources.findIndex((source) => source.includes("Caption media sosial")),
    );
  });

  it("keeps every available platform in the authoritative AI coverage manifest", () => {
    const sources = (
      service as unknown as {
        balancedAnalysisPosts(
          items: Array<{
            platform: string;
            query: string;
            result: unknown;
            kind?: "search" | "comments";
            parentPostUrl?: string;
          }>,
        ): string[];
      }
    ).balancedAnalysisPosts([
      {
        platform: "instagram",
        query: "isu",
        result: {
          posts: [{ caption: "Instagram source", url: "https://instagram.com/p/one" }],
        },
      },
      {
        platform: "tiktok",
        query: "isu",
        result: {
          posts: [{ description: "TikTok source", url: "https://tiktok.com/@one/video/1" }],
        },
      },
      {
        platform: "twitter",
        query: "isu",
        result: {
          posts: [{ text: "Twitter source", url: "https://x.com/one/status/1" }],
        },
      },
      {
        platform: "news",
        query: "isu",
        result: {
          articles: [{ title: "News source", url: "https://news.test/one" }],
        },
      },
      {
        platform: "tiktok",
        query: "isu",
        kind: "comments",
        parentPostUrl: "https://tiktok.com/@one/video/1",
        result: {
          comments: Array.from({ length: 15 }, (_, index) => ({
            author: `viewer-${index}`,
            text: `Komentar ${index}`,
            like_count: 100 - index,
          })),
        },
      },
    ]);

    const manifest = sources.filter((source) => source.startsWith("[SOURCE_COVERAGE"));
    expect(manifest).toHaveLength(4);
    expect(manifest.join("\n")).toContain("platform=instagram");
    expect(manifest.join("\n")).toContain("platform=tiktok");
    expect(manifest.join("\n")).toContain("platform=twitter");
    expect(manifest.join("\n")).toContain("platform=news");
    expect(
      sources
        .flatMap((source) => source.split("\n"))
        .filter((source) => source.startsWith("[SOCIAL_COMMENT |")),
    ).toHaveLength(10);
  });

  it("includes top comments from Instagram, TikTok, and Twitter in one AI payload", () => {
    const sources = (
      service as unknown as {
        balancedAnalysisPosts(
          items: Array<{
            platform: string;
            query: string;
            result: unknown;
            kind?: "search" | "comments";
            parentPostUrl?: string;
          }>,
        ): string[];
      }
    ).balancedAnalysisPosts(
      (["instagram", "tiktok", "twitter"] as const).flatMap((platform) => {
        const sourceUrl =
          platform === "instagram"
            ? "https://www.instagram.com/p/one/"
            : platform === "tiktok"
              ? "https://www.tiktok.com/@one/video/1"
              : "https://x.com/one/status/1";
        return [
          {
            platform,
            query: "isu",
            result: {
              posts: [{ caption: `${platform} post`, url: sourceUrl }],
            },
          },
          {
            platform,
            query: "isu",
            kind: "comments" as const,
            parentPostUrl: sourceUrl,
            result: {
              comments: Array.from({ length: 12 }, (_, index) => ({
                author: `${platform}-${index}`,
                text: `${platform} komentar ${index}`,
                like_count: 100 - index,
              })),
            },
          },
        ];
      }),
    );

    const payload = sources.join("\n");
    for (const platform of ["instagram", "tiktok", "twitter"]) {
      expect(payload).toContain(`SOCIAL_POST_COMMENT_GROUP | platform=${platform}`);
      expect(payload).toContain(`${platform} komentar 0`);
      expect(
        payload
          .split("\n")
          .filter(
            (line) =>
              line.startsWith(`[SOCIAL_COMMENT | platform=${platform}`) &&
              line.includes(`${platform} komentar`),
          ),
      ).toHaveLength(10);
    }
  });

  it("excludes MBG entertainment homonyms from food-program AI sources and comments", () => {
    const sources = (
      service as unknown as {
        balancedAnalysisPosts(
          items: Array<{
            platform: string;
            query: string;
            result: unknown;
            kind?: "search" | "comments";
            parentPostUrl?: string;
          }>,
          context?: string,
        ): string[];
      }
    ).balancedAnalysisPosts(
      [
        {
          platform: "tiktok",
          query: "MBG",
          result: {
            posts: [
              {
                description: "Program Makan Bergizi Gratis untuk siswa sekolah",
                url: "https://tiktok.com/@valid/video/1",
              },
              {
                description: "MBG boyband comeback dengan album dan konser baru",
                url: "https://tiktok.com/@music/video/2",
              },
            ],
          },
        },
        {
          platform: "tiktok",
          query: "MBG",
          kind: "comments",
          parentPostUrl: "https://tiktok.com/@music/video/2",
          result: { comments: [{ author: "fan", text: "Albumnya bagus", likes: 999 }] },
        },
      ],
      "Analisis MBG Makan Bergizi Gratis untuk gizi siswa sekolah",
    );

    expect(sources.join("\n")).toContain("Makan Bergizi Gratis");
    expect(sources.join("\n")).not.toContain("boyband");
    expect(sources.join("\n")).not.toContain("Albumnya bagus");
  });

  it("deduplicates normalized and raw copies of the same social post", () => {
    const sources = (
      service as unknown as {
        balancedAnalysisPosts(
          items: Array<{
            platform: string;
            query: string;
            result: unknown;
            kind?: "search" | "comments";
          }>,
        ): string[];
      }
    ).balancedAnalysisPosts([
      {
        platform: "twitter",
        query: "prabowo",
        kind: "search",
        result: {
          url: "https://x.com/example/status/1",
          content: "Caption yang sama",
          raw: {
            url: "https://x.com/example/status/1?ref=raw",
            rawContent: "Caption yang sama",
          },
        },
      },
    ]);

    expect(sources.filter((source) => source.includes("[SOCIAL_POST"))).toHaveLength(1);
  });

  it("rejects too many queries and limits outside 5 to 40", async () => {
    await expect(
      service.startScraping("workspace-1", "user-1", {
        investigationId: "investigation-1",
        mode: "keyword",
        queries: Array.from({ length: 11 }, (_, index) => `query-${index}`),
        platforms: ["instagram"],
        limits: { instagram: 5 },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.startScraping("workspace-1", "user-1", {
        investigationId: "investigation-1",
        mode: "keyword",
        queries: ["prabowo"],
        platforms: ["instagram"],
        limits: { instagram: 41 },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("waits for every scraping job to become terminal before starting AI summary", async () => {
    jest.spyOn(service, "scrapingResults").mockResolvedValueOnce({
      total: 3,
      completed: 1,
      failed: 1,
      pending: 1,
      items: [
        {
          platform: "instagram",
          registryJobId: "completed-job",
          query: "prabowo",
          jobId: "external-completed",
          actor: "keyword_search",
          status: "completed",
          startedAt: "2026-07-28T00:00:00.000Z",
          finishedAt: "2026-07-28T00:00:30.000Z",
          records: 1,
          errorMessage: null,
          failureCode: null,
          requiresSessionUpdate: false,
          result: {
            platform: "instagram",
            jobId: "external-completed",
            actor: "keyword_search",
            status: "completed",
            records: 1,
            result: [{ caption: "Posting hasil yang dapat dianalisis" }],
            retrievedAt: new Date().toISOString(),
          },
        },
        {
          platform: "twitter",
          registryJobId: "failed-job",
          query: "prabowo",
          jobId: "external-failed",
          actor: "twitter_search_tweets",
          status: "failed",
          startedAt: "2026-07-28T00:00:00.000Z",
          finishedAt: "2026-07-28T00:00:10.000Z",
          records: 0,
          errorMessage: "rate limit",
          failureCode: "rate_limited",
          requiresSessionUpdate: true,
          result: null,
        },
        {
          platform: "tiktok",
          registryJobId: "pending-job",
          query: "prabowo",
          jobId: "external-pending",
          actor: "keyword_search",
          status: "running",
          startedAt: "2026-07-28T00:00:00.000Z",
          finishedAt: null,
          records: 0,
          errorMessage: null,
          failureCode: null,
          requiresSessionUpdate: false,
          result: null,
        },
      ],
    });

    await expect(
      service.summarizeScraping("workspace-1", "user-1", {
        context: "Analisis isu politik",
        jobs: [
          {
            platform: "instagram",
            registryJobId: "completed-job",
            query: "prabowo",
          },
          {
            platform: "twitter",
            registryJobId: "failed-job",
            query: "prabowo",
          },
          {
            platform: "tiktok",
            registryJobId: "pending-job",
            query: "prabowo",
          },
        ],
      }),
    ).rejects.toThrow("1 job scraping masih berjalan");
    expect(ai.summarize).not.toHaveBeenCalled();
  });

  it("counts every source line inside grouped comment blocks", () => {
    const sourceCount = (
      service as unknown as {
        analysisSourceCount(entries: string[]): number;
      }
    ).analysisSourceCount([
      [
        "[SOCIAL_POST_COMMENT_GROUP | platform=tiktok | commentCount=2]",
        "[SOCIAL_COMMENT | platform=tiktok | postRank=1] author=a | text=one",
        "[SOCIAL_COMMENT | platform=tiktok | postRank=2] author=b | text=two",
      ].join("\n"),
      "[NEWS_ARTICLE | platform=news] | article=headline",
    ]);

    expect(sourceCount).toBe(3);
  });
});
