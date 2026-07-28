import { JobStatus } from "@prisma/client";
import { SchedulerJobProcessor, type SchedulerQueueMessage } from "./scheduler-job.processor";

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
  it("requests ten comments for every configured post across all scheduler queries", () => {
    const processor = new SchedulerJobProcessor({} as never, {} as never, {} as never);
    const threeQueryMessage: SchedulerQueueMessage = {
      ...message,
      configuration: {
        type: "engine_actor_group",
        includeTopComments: true,
        commentLimits: { instagram: 400, tiktok: 400, twitter: 400 },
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

    expect(limits).toEqual({ instagram: 600, tiktok: 600, twitter: 600 });
  });

  it("resumes a running engine job after an API restart without dispatching a duplicate", async () => {
    const repository = {
      findExecution: jest.fn(async () => ({
        id: message.executionId,
        status: JobStatus.RUNNING,
        startedAt: new Date(),
        engineJobs: [
          {
            externalJobId: "external-1",
            status: JobStatus.RUNNING,
            input: {
              actor: "hashtag_search",
              mode: "async",
              params: { max_posts: 5, hashtag: "prabowo" },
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
        jobId: "external-1",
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

    await processor.process(message);

    expect(repository.markRunning).not.toHaveBeenCalled();
    expect(engines.status).toHaveBeenCalledWith("workspace-1", "tiktok", "external-1");
    expect(engines.crawl).not.toHaveBeenCalled();
    expect(repository.markCompleted).toHaveBeenCalledTimes(1);
    expect(reports.create).toHaveBeenCalledTimes(1);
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
            result: {
              result: {
                articles: [
                  {
                    title: "Berita nasional",
                    link: "https://example.test/berita",
                  },
                ],
              },
            },
          },
        ],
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

    expect(reports.summarizeScraping).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      expect.objectContaining({
        jobs: [
          expect.objectContaining({
            platform: "news",
            registryJobId: "news-job-1",
          }),
        ],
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
        commentLimits: { tiktok: 20 },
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
      { schedulerExecutionId: "execution-1" },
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
          aiAnalysis: { summary: "Analisis sumber" },
          intelligenceAnalysis: { executiveSummary: "Brief eksekutif" },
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
                parentPostCaption: "Caption Instagram",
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
              caption: "Caption Instagram",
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
});
