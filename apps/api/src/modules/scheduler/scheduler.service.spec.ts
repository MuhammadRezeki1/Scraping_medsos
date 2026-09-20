import {
  JobStatus,
  QueuePriority,
  ReportStatus,
  SchedulerStatus,
  SchedulerTriggerType,
} from "@prisma/client";
import { OFFICIAL_MEDIA_SOURCES } from "../dataset/media-sources";
import { SchedulerService } from "./scheduler.service";

describe("SchedulerService", () => {
  it("calculates future daily, weekly, and monthly slots in WIB", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const nextRun = (
      service as unknown as {
        nextRun(input: {
          triggerType: SchedulerTriggerType;
          cronExpression: string;
          timezone: string;
          scheduleTimes?: Array<{ hour: number; minute: number }>;
          currentDate: Date;
        }): Date | null;
      }
    ).nextRun.bind(service);

    expect(
      nextRun({
        triggerType: SchedulerTriggerType.CRON,
        cronExpression: "0 8 * * *",
        timezone: "Asia/Jakarta",
        scheduleTimes: [
          { hour: 8, minute: 0 },
          { hour: 20, minute: 0 },
        ],
        currentDate: new Date("2026-09-11T02:00:00.000Z"),
      })?.toISOString(),
    ).toBe("2026-09-11T13:00:00.000Z");
    expect(
      nextRun({
        triggerType: SchedulerTriggerType.CRON,
        cronExpression: "0 8 * * 1,3",
        timezone: "Asia/Jakarta",
        currentDate: new Date("2026-09-11T02:00:00.000Z"),
      })?.toISOString(),
    ).toBe("2026-09-14T01:00:00.000Z");
    expect(
      nextRun({
        triggerType: SchedulerTriggerType.CRON,
        cronExpression: "0 8 9,15,31 * *",
        timezone: "Asia/Jakarta",
        currentDate: new Date("2026-09-11T02:00:00.000Z"),
      })?.toISOString(),
    ).toBe("2026-09-15T01:00:00.000Z");
  });

  it("repairs scheduler thumbnails through the durable media cache before returning the report", async () => {
    const cachedUrl = `/api/v1/media/thumbnails/${"c".repeat(64)}.jpg`;
    const repository = {
      dailySourceDatasetPosts: jest.fn(async () => [
        {
          id: "instagram-post-1",
          platform: "instagram",
          sourceUrl: "https://www.instagram.com/p/Example123/",
          thumbnailUrl: "https://scontent.cdninstagram.com/expired.jpg",
          metadata: {
            image_versions2: {
              candidates: [{ url: "https://scontent.cdninstagram.com/fresh.jpg" }],
            },
          },
          authorDisplayName: "Kompas.com",
          authorUsername: "kompascom",
          text: "Laporan demonstrasi mahasiswa",
          postedAt: new Date("2026-08-18T03:00:00.000Z"),
          likeCount: 100n,
          commentCount: 120n,
          viewCount: 1_000n,
          shareCount: 5n,
          keyword: { keyword: "Keyword Dataset Lama" },
          masterTopic: { name: "Politik" },
          comments: [],
        },
      ]),
      updateDailySourceThumbnail: jest.fn(async () => ({ count: 1 })),
    };
    const thumbnails = {
      resolveForPost: jest.fn(async () => cachedUrl),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      thumbnails as never,
    );
    const hydrate = (
      service as unknown as {
        hydrateDailyReportSources<T extends { sources: unknown[] }>(
          workspaceId: string,
          report: T,
        ): Promise<T>;
      }
    ).hydrateDailyReportSources.bind(service);

    const report = await hydrate("workspace-1", {
      sources: [
        {
          datasetPostId: "instagram-post-1",
          platform: "instagram",
          url: "https://www.instagram.com/p/Example123/",
          imageUrl: "https://scontent.cdninstagram.com/expired-report.jpg",
          matchedQueries: ["Demo Mahasiswa"],
        },
      ],
    });

    expect(report.sources[0]).toEqual(
      expect.objectContaining({
        imageUrl: cachedUrl,
        query: "Demo Mahasiswa",
        matchedQueries: ["Demo Mahasiswa"],
      }),
    );
    expect(thumbnails.resolveForPost).toHaveBeenCalledWith(
      "instagram",
      "https://scontent.cdninstagram.com/expired.jpg",
      "https://www.instagram.com/p/Example123/",
      "https://scontent.cdninstagram.com/fresh.jpg",
    );
    expect(repository.updateDailySourceThumbnail).toHaveBeenCalledWith(
      "workspace-1",
      "instagram-post-1",
      "https://scontent.cdninstagram.com/expired.jpg",
      cachedUrl,
    );
  });

  it("exposes all curated report sources regardless of platform comment count", async () => {
    const repository = {
      dailySourceDatasetPosts: jest.fn(async () => []),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const hydrate = (
      service as unknown as {
        hydrateDailyReportSources<T extends { sources: unknown[] }>(
          workspaceId: string,
          report: T,
        ): Promise<T>;
      }
    ).hydrateDailyReportSources.bind(service);

    const report = await hydrate("workspace-1", {
      sources: [
        { platform: "instagram", url: "https://instagram.com/p/low", commentsCount: 79 },
        { platform: "instagram", url: "https://instagram.com/p/qualified", commentsCount: 80 },
        { platform: "twitter", url: "https://x.com/public/status/1", commentsCount: 0 },
      ],
    });

    expect(report.sources).toEqual([
      expect.objectContaining({ url: "https://instagram.com/p/low" }),
      expect.objectContaining({ url: "https://instagram.com/p/qualified" }),
      expect.objectContaining({ url: "https://x.com/public/status/1" }),
    ]);
  });

  it("does not replace fresh selected engagement with stale Dataset Center metrics", async () => {
    const repository = {
      dailySourceDatasetPosts: jest.fn(async () => [
        {
          id: "twitter-post-fresh",
          platform: "twitter",
          sourceUrl: "https://x.com/media/status/1",
          thumbnailUrl: null,
          metadata: {},
          authorDisplayName: "Media",
          authorUsername: "media",
          text: "Jokowi dan Gibran",
          postedAt: new Date("2026-08-24T03:00:00.000Z"),
          likeCount: 9n,
          commentCount: 1n,
          viewCount: 100n,
          shareCount: 2n,
          keyword: { keyword: "Jokowi Gibran" },
          masterTopic: { name: "Politik" },
          comments: [],
        },
      ]),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const hydrate = (
      service as unknown as {
        hydrateDailyReportSources<T extends { sources: unknown[] }>(
          workspaceId: string,
          report: T,
        ): Promise<T>;
      }
    ).hydrateDailyReportSources.bind(service);

    const report = await hydrate("workspace-1", {
      sources: [
        {
          datasetPostId: "twitter-post-fresh",
          platform: "twitter",
          url: "https://x.com/media/status/1",
          likesCount: 320,
          commentsCount: 75,
          viewsCount: 5_000,
          sharesCount: 40,
          metricAvailability: ["likes", "comments"],
          metadata: {
            source: {
              raw: { likeCount: 1_930, replyCount: 132, viewCount: 74_286, retweetCount: 810 },
            },
          },
        },
      ],
    });

    expect(report.sources[0]).toEqual(
      expect.objectContaining({
        likesCount: 1_930,
        commentsCount: 132,
        viewsCount: 74_286,
        sharesCount: 810,
        metricAvailability: ["likes", "comments", "views", "shares"],
      }),
    );
  });

  it("shows real zero-like comments after liked comments in the scheduler report", async () => {
    const repository = {
      dailySourceDatasetPosts: jest.fn(async () => [
        {
          id: "twitter-post-1",
          platform: "twitter",
          sourceUrl: "https://x.com/public/status/1",
          thumbnailUrl: null,
          metadata: {},
          authorDisplayName: "Public",
          authorUsername: "public",
          text: "Pembahasan Karhutla",
          postedAt: new Date("2026-08-23T03:00:00.000Z"),
          likeCount: 100n,
          commentCount: 2n,
          viewCount: 1_000n,
          shareCount: 5n,
          keyword: { keyword: "Karhutla" },
          masterTopic: { name: "Karhutla" },
          comments: [
            {
              authorDisplayName: "Komentator Satu",
              authorUsername: "komentator1",
              text: "Komentar disukai",
              likeCount: 7n,
            },
            {
              authorDisplayName: "Komentator Dua",
              authorUsername: "komentator2",
              text: "Komentar tanpa like",
              likeCount: 0n,
            },
          ],
        },
      ]),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const hydrate = (
      service as unknown as {
        hydrateDailyReportSources<T extends { sources: unknown[] }>(
          workspaceId: string,
          report: T,
        ): Promise<T>;
      }
    ).hydrateDailyReportSources.bind(service);

    const report = await hydrate("workspace-1", {
      sources: [
        {
          platform: "twitter",
          url: "https://x.com/public/status/1",
          topComments: [],
        },
      ],
    });

    expect(report.sources[0]).toEqual(
      expect.objectContaining({
        topComments: [
          expect.objectContaining({
            author: "Komentator Satu",
            text: "Komentar disukai",
            likes: 7,
          }),
          expect.objectContaining({
            author: "Komentator Dua",
            text: "Komentar tanpa like",
            likes: 0,
          }),
        ],
      }),
    );
  });

  it("removes internal pipeline notes from the public scheduler analysis", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const serialize = (
      service as unknown as {
        serializeDailyReport(report: {
          id: string;
          title: string;
          status: ReportStatus;
          content: Record<string, unknown>;
          updatedAt: Date;
        }): {
          summary: string;
          sourceOverview: string[];
          issues: string[];
          recommendations: string[];
          whatsappSummary: string;
        };
      }
    ).serializeDailyReport.bind(service);

    const report = serialize({
      id: "report-1",
      title: "Haji Isam Karhutla",
      status: ReportStatus.PUBLISHED,
      updatedAt: new Date("2026-08-23T16:24:00.000Z"),
      content: {
        aiAnalysis: {
          summary: [
            "Narasi publik terbagi antara klaim penugasan dan bantahan resmi.",
            "Sintesis lintas platform hanya dari intermediate analysis yang tersedia.",
          ],
          issues: [
            "Isu tata kelola dan konflik kepentingan.",
            "Jangan menganggap batch degraded sebagai hasil AI yang sukses.",
            "batchId=instagram-1 status=success",
          ],
          sourceOverview: [
            "Instagram memuat pembahasan karhutla.",
            '{"summary":"raw internal payload"}',
          ],
          recommendations: [
            "Pemerintah perlu memperjelas pembagian peran.",
            "Periksa endpoint pipeline sebelum melanjutkan.",
          ],
        },
        whatsappSummary:
          "Temuan utama tetap tersedia.\nData Diproses\n• 89 Postingan Media Sosial\n• 17 Artikel Berita\nbatchId=twitter-1 status=success",
        sources: [],
      },
    });

    expect(report.summary).toBe("Narasi publik terbagi antara klaim penugasan dan bantahan resmi.");
    expect(report.issues).toEqual(["Isu tata kelola dan konflik kepentingan."]);
    expect(report.sourceOverview).toEqual(["Instagram memuat pembahasan karhutla."]);
    expect(report.recommendations).toEqual(["Pemerintah perlu memperjelas pembagian peran."]);
    expect(report.whatsappSummary).toBe("Temuan utama tetap tersedia.");
  });

  it("adds an evidence-based stance contract to every report source", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const serialize = (
      service as unknown as {
        serializeDailyReport(report: {
          id: string;
          title: string;
          status: ReportStatus;
          content: Record<string, unknown>;
          updatedAt: Date;
        }): {
          sources: Array<{ stance: string; stanceBasis: string }>;
        };
      }
    ).serializeDailyReport.bind(service);

    const report = serialize({
      id: "report-source-stance",
      title: "Laporan dengan lampiran",
      status: ReportStatus.PUBLISHED,
      updatedAt: new Date("2026-09-06T12:00:00.000Z"),
      content: {
        commentStanceAnalysis: {
          pro: [{ commentId: "comment-pro", author: "warga", text: "Saya mendukung" }],
          kontra: [],
          netral: [],
        },
        sources: [
          {
            platform: "instagram",
            url: "https://instagram.com/p/pro",
            topComments: [{ id: "comment-pro", author: "warga", text: "Saya mendukung" }],
          },
          {
            platform: "twitter",
            url: "https://x.com/media/status/1",
            metadata: { sentiment: "negative" },
          },
          {
            platform: "news",
            url: "https://example.com/berita",
          },
        ],
      },
    });

    expect(report.sources).toEqual([
      expect.objectContaining({ stance: "PRO", stanceBasis: "classified_comments" }),
      expect.objectContaining({ stance: "KONTRA", stanceBasis: "source_metadata" }),
      expect.objectContaining({ stance: "BELUM DINILAI", stanceBasis: "unavailable" }),
    ]);
  });

  it("reports schedule-only comment totals and preserves the top 10 display limit", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const serialize = (
      service as unknown as {
        serializeDailyReport(report: {
          id: string;
          title: string;
          status: ReportStatus;
          content: Record<string, unknown>;
          updatedAt: Date;
        }): {
          commentCorpus: {
            capturedCount: number;
            uniqueCount: number;
            displayedLimitPerPost: number;
          };
          sources: Array<{ topComments: unknown[] }>;
        };
      }
    ).serializeDailyReport.bind(service);
    const comments = Array.from({ length: 12 }, (_, index) => ({
      id: `comment-${index}`,
      author: `user-${index}`,
      text: `Komentar schedule ${index}`,
      likes: index,
    }));

    const report = serialize({
      id: "report-schedule-corpus",
      title: "Pantau MBG",
      status: ReportStatus.PUBLISHED,
      updatedAt: new Date("2026-09-10T05:30:00.000Z"),
      content: {
        scheduleCommentCorpus: [
          {
            datasetPostId: "post-1",
            platform: "tiktok",
            url: "https://www.tiktok.com/@media/video/mbg-1",
            comments,
          },
        ],
        sources: [
          {
            datasetPostId: "post-1",
            platform: "tiktok",
            url: "https://www.tiktok.com/@media/video/mbg-1",
            topComments: comments,
          },
        ],
      },
    });

    expect(report.commentCorpus).toEqual(
      expect.objectContaining({ capturedCount: 12, uniqueCount: 12, displayedLimitPerPost: 10 }),
    );
    expect(report.sources[0]?.topComments).toHaveLength(10);
  });

  it("preserves a custom per-platform comment display limit above 10", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const serialize = (
      service as unknown as {
        serializeDailyReport(report: {
          id: string;
          title: string;
          status: ReportStatus;
          content: Record<string, unknown>;
          updatedAt: Date;
        }): {
          commentCorpus: { displayedLimitPerPost: number };
          sources: Array<{ topComments: unknown[] }>;
        };
      }
    ).serializeDailyReport.bind(service);
    const comments = Array.from({ length: 80 }, (_, index) => ({
      id: `custom-comment-${index}`,
      author: `user-${index}`,
      text: `Komentar ${index}`,
      likes: 80 - index,
    }));

    const report = serialize({
      id: "report-custom-limit",
      title: "Custom comments",
      status: ReportStatus.PUBLISHED,
      updatedAt: new Date("2026-09-15T05:30:00.000Z"),
      content: {
        scraping: { commentLimits: { tiktok: 70 }, topCommentsLimit: 10 },
        sources: [
          {
            platform: "tiktok",
            url: "https://www.tiktok.com/@media/video/custom",
            topComments: comments,
          },
        ],
      },
    });

    expect(report.commentCorpus.displayedLimitPerPost).toBe(70);
    expect(report.sources[0]?.topComments).toHaveLength(70);
  });

  it("validates the end-date boundary using the WIB calendar day", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-08-20T18:30:00.000Z"));
    try {
      const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
      const validate = (
        service as unknown as {
          optionalDateRange(from: unknown, to: unknown): { from: string; to: string } | null;
        }
      ).optionalDateRange.bind(service);

      expect(validate("2026-08-15", "2026-08-21")).toEqual({
        from: "2026-08-15",
        to: "2026-08-21",
      });
      expect(() => validate("2026-08-15", "2026-08-22")).toThrow(
        "Tanggal selesai tidak boleh melewati hari ini",
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it("rolls preset and custom-duration scheduler windows on every execution", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-08-21T03:00:00.000Z"));
    try {
      const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
      const resolve = (
        service as unknown as {
          resolveExecutionDateConfiguration(
            configuration: Record<string, unknown>,
            createdAt?: Date,
          ): {
            dateRangeMode: "rolling" | "custom";
            dateFrom: string;
            dateTo: string;
            lookbackDays: number;
            tasks: Array<{ params: Record<string, unknown> }>;
          };
        }
      ).resolveExecutionDateConfiguration.bind(service);
      const task = {
        type: "engine_actor",
        platform: "news",
        actor: "keyword_search",
        mode: "async",
        params: {
          keyword: "prabowo",
          max_articles: 10,
          date_from: "2026-08-01",
          date_to: "2026-08-07",
        },
        timezone: "Asia/Jakarta",
      };
      const base = {
        type: "engine_actor_group",
        query: "prabowo",
        queries: ["prabowo"],
        lookbackDays: 7,
        dateFrom: "2026-08-01",
        dateTo: "2026-08-07",
        tasks: [task],
        timezone: "Asia/Jakarta",
        targetPerPlatform: 10,
      };

      const legacyCustom = resolve(base, new Date("2026-08-10T03:00:00.000Z"));
      expect(legacyCustom).toMatchObject({
        dateRangeMode: "custom",
        lookbackDays: 7,
        dateFrom: "2026-08-15",
        dateTo: "2026-08-21",
      });
      expect(legacyCustom.tasks[0]?.params).toMatchObject({
        date_from: "2026-08-15",
        date_to: "2026-08-21",
      });

      const customDuration = resolve({
        ...base,
        dateRangeMode: "custom",
        lookbackDays: 7,
        dateFrom: "2026-08-04",
        dateTo: "2026-08-07",
      });
      expect(customDuration).toMatchObject({
        dateRangeMode: "custom",
        lookbackDays: 4,
        dateFrom: "2026-08-18",
        dateTo: "2026-08-21",
      });

      const rolling = resolve({ ...base, dateRangeMode: "rolling", lookbackDays: 14 });
      expect(rolling).toMatchObject({
        dateRangeMode: "rolling",
        lookbackDays: 14,
        dateFrom: "2026-08-08",
        dateTo: "2026-08-21",
      });
      expect(rolling.tasks[0]?.params).toMatchObject({
        date_from: "2026-08-08",
        date_to: "2026-08-21",
        lookback_days: 14,
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it("replaces raw provider timeout HTML with an informative status", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const message = (
      service as unknown as { aiProviderStatusMessage: (value: string) => string | null }
    ).aiProviderStatusMessage(
      'AI provider gagal (524): <!DOCTYPE html><html class="no-js"><body>Cloudflare</body></html>',
    );

    expect(message).toBe(
      "Layanan AI 9Router merespons terlalu lama. Laporan tetap dibuat dari data valid menggunakan analisis lokal terstruktur.",
    );
    expect(message).not.toContain("<html");
    expect(message).not.toContain("524");
  });

  it("derives the immutable date window from execution job input", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const window = (
      service as unknown as {
        executionSelectionWindow(
          jobs: Array<{ input: unknown }>,
          progressState?: unknown,
        ): {
          dateFrom: string;
          dateTo: string;
          lookbackDays: number;
          dateRangeMode: string;
        } | null;
      }
    ).executionSelectionWindow([], {
      selectionWindow: {
        dateFrom: "2026-08-19",
        dateTo: "2026-09-01",
        lookbackDays: 14,
        dateRangeMode: "rolling",
      },
    });

    expect(window).toEqual({
      dateFrom: "2026-08-19",
      dateTo: "2026-09-01",
      lookbackDays: 14,
      dateRangeMode: "rolling",
    });
  });

  it("clamps scheduled post targets to the supported 1-50 range", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const configuration = (
      service as unknown as {
        engineConfiguration: (input: unknown) => {
          targetPerPlatform: number;
          tasks: Array<{ params: Record<string, unknown> }>;
          scheduleTimes?: Array<{ hour: number; minute: number }>;
        };
      }
    ).engineConfiguration({
      type: "engine_actor_group",
      tasks: [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "keyword_search",
          mode: "async",
          params: { keyword: "gibran", max_posts: 1 },
        },
        {
          type: "engine_actor",
          platform: "tiktok",
          actor: "keyword_search",
          mode: "async",
          params: { keyword: "gibran", max_posts: 500 },
        },
      ],
      scheduleTimes: [
        { hour: 1, minute: 0 },
        { hour: 2, minute: 0 },
        { hour: 3, minute: 0 },
      ],
    });

    expect(configuration.tasks[0]?.params.max_posts).toBe(1);
    expect(configuration.tasks[1]?.params.max_posts).toBe(50);
    expect(configuration.targetPerPlatform).toBe(50);
    expect(configuration.scheduleTimes).toEqual([
      { hour: 1, minute: 0 },
      { hour: 3, minute: 0 },
    ]);

    const fourPostConfiguration = (
      service as unknown as {
        engineConfiguration: (input: unknown) => {
          targetPerPlatform: number;
          tasks: Array<{ params: Record<string, unknown> }>;
        };
      }
    ).engineConfiguration({
      type: "engine_actor_group",
      targetPerPlatform: 4,
      queries: ["prabowo", "gibran"],
      tasks: ["prabowo", "gibran"].map((keyword) => ({
        type: "engine_actor",
        platform: "instagram",
        actor: "keyword_search",
        mode: "async",
        params: { keyword, schedule_query: keyword, max_posts: 2 },
      })),
    });

    expect(fourPostConfiguration.targetPerPlatform).toBe(4);
    expect(fourPostConfiguration.tasks.map((task) => task.params.max_posts)).toEqual([4, 4]);
  });

  it("rejects invalid schedule slots and comment limits at the API boundary", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const engineConfiguration = (
      service as unknown as { engineConfiguration: (input: unknown) => unknown }
    ).engineConfiguration.bind(service);
    const base = {
      type: "engine_actor_group",
      tasks: [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "keyword_search",
          mode: "async",
          params: { keyword: "gibran", max_posts: 5 },
        },
      ],
    };

    expect(() =>
      engineConfiguration({ ...base, scheduleTimes: [{ hour: 25, minute: 0 }] }),
    ).toThrow("Waktu jadwal harian tidak valid");
    expect(() => engineConfiguration({ ...base, commentLimits: { instagram: 0 } })).toThrow(
      "Jumlah komentar per platform harus bilangan 1-100",
    );
    expect(() =>
      engineConfiguration({
        ...base,
        scheduleMonthlyDays: Array.from({ length: 11 }, (_, i) => i + 1),
      }),
    ).toThrow("Maksimal 10 tanggal bulanan");
    expect(() =>
      engineConfiguration({ ...base, displayFilters: { instagram: { minLikes: -1 } } }),
    ).toThrow("Nilai filter engagement");
    expect(
      engineConfiguration({
        ...base,
        displayFilters: {
          instagram: { minLikes: 0, minComments: 0 },
          tiktok: {},
        },
      }),
    ).not.toHaveProperty("displayFilters");
    expect(
      engineConfiguration({
        ...base,
        displayFilters: { instagram: { minLikes: 10, minComments: 0 } },
      }),
    ).toMatchObject({ displayFilters: { instagram: { minLikes: 10 } } });
    expect(
      engineConfiguration({
        ...base,
        recurrenceMode: "monthly",
        scheduleMonthlyDays: [1, 10, 31],
      }),
    ).toMatchObject({ scheduleMonthlyDays: [1, 10, 31], scheduleMonthlyDay: 1 });
  });

  it("validates and persists the three scheduler keyword modes", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const engineConfiguration = (
      service as unknown as {
        engineConfiguration: (input: unknown) => {
          queryMode?: string;
          queries?: string[];
          tasks: Array<{ actor: string; params: Record<string, unknown> }>;
        };
      }
    ).engineConfiguration.bind(service);
    const task = (keyword: string) => ({
      type: "engine_actor",
      platform: "twitter",
      actor: "twitter_search_tweets",
      mode: "async",
      params: { keyword, limit: 30 },
    });
    const instagramTask = (keyword: string) => ({
      type: "engine_actor",
      platform: "instagram",
      actor: "keyword_search",
      mode: "async",
      params: { keyword, max_posts: 30 },
    });

    expect(() =>
      engineConfiguration({
        type: "engine_actor_group",
        queryMode: "single",
        queries: ["Jokowi Presiden"],
        tasks: [task("Jokowi Presiden")],
      }),
    ).toThrow("Mode Single hanya menerima satu keyword tanpa spasi");

    expect(() =>
      engineConfiguration({
        type: "engine_actor_group",
        queryMode: "all_terms",
        queries: ["Prabowo"],
        tasks: [task("Prabowo")],
      }),
    ).toThrow("Mode AND membutuhkan minimal dua keyword tanpa koma");

    const andMode = engineConfiguration({
      type: "engine_actor_group",
      queryMode: "all_terms",
      targetPerPlatform: 30,
      queries: ["Prabowo Keracunan Program MBG"],
      tasks: [
        instagramTask("Prabowo Keracunan Program MBG"),
        task("Prabowo Keracunan Program MBG"),
      ],
    });
    expect(andMode).toMatchObject({
      queryMode: "all_terms",
      queries: ["Prabowo Keracunan Program MBG"],
    });
    expect(andMode.tasks[0]).toMatchObject({
      actor: "keyword_search",
      params: {
        keyword: "Prabowo Keracunan Program MBG",
        schedule_query: "Prabowo Keracunan Program MBG",
        dataset_keyword: "Prabowo Keracunan Program MBG",
        session_concurrency: 2,
        use_all_sessions: false,
      },
    });
    expect(andMode.tasks[0]?.params).not.toHaveProperty("hashtag");
    expect(andMode.tasks[0]?.params).not.toHaveProperty("expanded_terms");
    expect(andMode.tasks[1]?.params).toMatchObject({
      query_mode: "all_terms",
      required_term_groups: [
        ["prabowo", "presiden prabowo", "prabowo subianto"],
        ["keracunan"],
        ["program"],
        ["mbg", "makan bergizi gratis"],
      ],
      dataset_require_all_terms: true,
      session_concurrency: 3,
      use_all_sessions: true,
    });

    const tiktokMode = engineConfiguration({
      type: "engine_actor_group",
      queryMode: "all_terms",
      targetPerPlatform: 50,
      queries: ["Prabowo Keracunan Program MBG"],
      tasks: [
        {
          type: "engine_actor",
          platform: "tiktok",
          actor: "hashtag_search",
          mode: "async",
          params: { hashtag: "prabowokeracunanprogrammbg", max_posts: 50 },
        },
      ],
    });
    expect(tiktokMode.tasks[0]?.params).toMatchObject({
      session_concurrency: 1,
      use_all_sessions: true,
      tiktok_tiered_keyword_variants: true,
      tiktok_tiered_keyword_variant_round: 0,
      keyword: "Prabowo Keracunan Program MBG",
    });
    expect(tiktokMode.tasks[0]?.actor).toBe("keyword_search");
    expect(tiktokMode.tasks[0]?.params).not.toHaveProperty("expanded_terms");
    expect(tiktokMode.tasks[0]?.params).not.toHaveProperty("hashtag");

    const separateMode = engineConfiguration({
      type: "engine_actor_group",
      queryMode: "separate",
      targetPerPlatform: 30,
      queries: ["Polemik Data Desil", "Bansos Tidak Tepat Sasaran"],
      tasks: [task("Polemik Data Desil"), task("Bansos Tidak Tepat Sasaran")],
    });
    expect(separateMode).toMatchObject({
      queryMode: "separate",
      queries: ["Polemik Data Desil", "Bansos Tidak Tepat Sasaran"],
    });
    const singleMode = engineConfiguration({
      type: "engine_actor_group",
      queryMode: "single",
      targetPerPlatform: 30,
      queries: ["Jokowi"],
      tasks: [task("Jokowi")],
    });
    expect(singleMode).toMatchObject({
      queryMode: "single",
      queries: ["Jokowi"],
      targetPerPlatform: 30,
    });
    expect(singleMode.tasks[0]?.params.limit).toBe(30);
  });

  it("builds cron recurrence from the selected weekly and monthly dates", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const engineConfiguration = (
      service as unknown as { engineConfiguration: (input: unknown) => unknown }
    ).engineConfiguration.bind(service);
    const cronExpression = (
      service as unknown as {
        scheduleCronExpression: (
          trigger: SchedulerTriggerType,
          cron: string,
          config: unknown,
        ) => string;
      }
    ).scheduleCronExpression.bind(service);
    const common = {
      type: "engine_actor_group",
      scheduleTimes: [{ hour: 8, minute: 0 }],
      tasks: [
        {
          type: "engine_actor",
          platform: "twitter",
          actor: "twitter_search_tweets",
          mode: "async",
          params: { keyword: "Jokowi", limit: 30 },
        },
      ],
    };
    const weekly = engineConfiguration({
      ...common,
      recurrenceMode: "weekly",
      scheduleWeekdays: [1, 3],
    });
    const monthly = engineConfiguration({
      ...common,
      recurrenceMode: "monthly",
      scheduleMonthlyDays: [1, 10, 31],
    });
    expect(cronExpression(SchedulerTriggerType.CRON, "0 8 * * *", weekly)).toBe("0 8 * * 1,3");
    expect(cronExpression(SchedulerTriggerType.CRON, "0 8 * * *", monthly)).toBe("0 8 1,10,31 * *");
  });

  it("rejects more than two automatic executions per day", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const cronExpression = (
      service as unknown as {
        scheduleCronExpression: (
          trigger: SchedulerTriggerType,
          cron: string,
          config: unknown,
        ) => string;
      }
    ).scheduleCronExpression.bind(service);

    expect(() =>
      cronExpression(SchedulerTriggerType.CRON, "0 8 * * *", {
        type: "engine_actor_group",
        scheduleTimes: [
          { hour: 8, minute: 0 },
          { hour: 13, minute: 0 },
          { hour: 20, minute: 0 },
        ],
      }),
    ).toThrow("maksimal 2 kali sehari");
  });

  it("respects the scheduler comment enrichment toggle", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const engineConfiguration = (
      service as unknown as {
        engineConfiguration: (input: unknown) => { includeTopComments?: boolean };
      }
    ).engineConfiguration.bind(service);
    const base = {
      type: "engine_actor_group",
      queryMode: "single",
      queries: ["prabowo"],
      tasks: [
        {
          type: "engine_actor",
          platform: "twitter",
          actor: "twitter_search_tweets",
          mode: "async",
          params: { keyword: "prabowo", limit: 5 },
        },
      ],
    };

    expect(engineConfiguration({ ...base, includeTopComments: false }).includeTopComments).toBe(
      false,
    );
    expect(engineConfiguration({ ...base, includeTopComments: true }).includeTopComments).toBe(
      true,
    );
  });

  it("defaults scheduler comments to engagement and preserves the latest-comments option", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const engineConfiguration = (
      service as unknown as {
        engineConfiguration: (input: unknown) => { commentSelectionStrategy?: string };
      }
    ).engineConfiguration.bind(service);
    const base = {
      type: "engine_actor_group",
      tasks: [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "keyword_search",
          mode: "async",
          params: { keyword: "gibran", max_posts: 5 },
        },
      ],
    };

    expect(engineConfiguration(base).commentSelectionStrategy).toBe("top_engagement");
    expect(
      engineConfiguration({ ...base, commentSelectionStrategy: "latest_activity" })
        .commentSelectionStrategy,
    ).toBe("latest_activity");
  });

  it("accepts up to 100 displayed comments per post and caps larger values", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const engineConfiguration = (
      service as unknown as {
        engineConfiguration: (input: unknown) => { topCommentsLimit?: number };
      }
    ).engineConfiguration.bind(service);
    const base = {
      type: "engine_actor_group",
      tasks: [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "keyword_search",
          mode: "async",
          params: { keyword: "gibran", max_posts: 5 },
        },
      ],
    };

    expect(engineConfiguration({ ...base, topCommentsLimit: 37 }).topCommentsLimit).toBe(37);
    expect(engineConfiguration({ ...base, topCommentsLimit: 50 }).topCommentsLimit).toBe(50);
    expect(engineConfiguration({ ...base, topCommentsLimit: 100 }).topCommentsLimit).toBe(100);
    expect(engineConfiguration({ ...base, topCommentsLimit: 999 }).topCommentsLimit).toBe(100);
  });

  it("preserves custom comment amounts independently for each social platform", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const engineConfiguration = (
      service as unknown as {
        engineConfiguration: (input: unknown) => {
          commentLimits?: Record<string, number>;
        };
      }
    ).engineConfiguration.bind(service);
    const configuration = engineConfiguration({
      type: "engine_actor_group",
      tasks: [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "keyword_search",
          mode: "async",
          params: { keyword: "gibran", max_posts: 5 },
        },
      ],
      commentLimits: { instagram: 25, tiktok: 60, twitter: 100 },
    });

    expect(configuration.commentLimits).toEqual({ instagram: 25, tiktok: 60, twitter: 100 });
  });

  it("keeps every platform including News broad in general mode", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const configuration = (
      service as unknown as {
        engineConfiguration: (input: unknown) => {
          relevanceMode?: string;
          officialSources?: string[];
          tasks: Array<{ actor: string; params: Record<string, unknown> }>;
        };
      }
    ).engineConfiguration({
      type: "engine_actor_group",
      relevanceMode: "broad",
      officialSources: ["detik", "kompas"],
      tasks: [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "keyword_search",
          mode: "async",
          params: {
            keyword: "gibran",
            max_posts: 10,
            media_only: true,
            official_media_accounts: ["detikcom"],
          },
        },
        {
          type: "engine_actor",
          platform: "tiktok",
          actor: "keyword_search",
          mode: "async",
          params: {
            keyword: "gibran",
            max_posts: 10,
            media_only: true,
            official_media_source_ids: ["detik"],
            official_media_accounts: ["detikcom"],
            official_media_domains: ["detik.com"],
            official_media_account: "detikcom",
            official_accounts: ["detikcom"],
            official_domains: ["detik.com"],
          },
        },
        {
          type: "engine_actor",
          platform: "twitter",
          actor: "twitter_search_tweets",
          mode: "async",
          params: {
            keyword: "gibran",
            max_posts: 10,
            media_only: true,
            official_media_accounts: ["detikcom"],
          },
        },
        {
          type: "engine_actor",
          platform: "news",
          actor: "keyword_search",
          mode: "async",
          params: {
            keyword: "gibran",
            max_articles: 10,
            official_media_domains: ["detik.com", "kompas.com"],
          },
        },
      ],
    });

    expect(configuration.relevanceMode).toBe("broad");
    expect(configuration.officialSources).toBeUndefined();
    expect(configuration.tasks).toHaveLength(4);
    expect(configuration.tasks[0]).toMatchObject({
      actor: "hashtag_search",
      params: {
        schedule_query: "gibran",
        hashtag: "gibran",
        sort: "top",
        include_top: true,
        include_recent: true,
      },
    });
    expect(configuration.tasks[0]?.params).not.toHaveProperty("keyword");
    for (const task of configuration.tasks.slice(0, 3)) {
      expect(task.params).toMatchObject({
        relevance_mode: "broad",
        media_only: false,
      });
      expect(task.params).not.toHaveProperty("exclude_official_media");
      expect(task.params).not.toHaveProperty("official_media_source_ids");
      expect(task.params).not.toHaveProperty("official_media_accounts");
      expect(task.params).not.toHaveProperty("official_media_domains");
      expect(task.params).not.toHaveProperty("official_media_account");
      expect(task.params).not.toHaveProperty("official_accounts");
      expect(task.params).not.toHaveProperty("official_domains");
    }
    expect(configuration.tasks[3]?.params).toMatchObject({
      keyword: "gibran",
      relevance_mode: "broad",
      media_only: false,
    });
    expect(configuration.tasks[3]?.params).not.toHaveProperty("official_media_source_ids");
    expect(configuration.tasks[3]?.params).not.toHaveProperty("official_media_domains");
  });

  it("keeps an explicit Instagram keyword phrase on keyword search", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const configuration = (
      service as unknown as {
        engineConfiguration: (input: unknown) => {
          tasks: Array<{ actor: string; params: Record<string, unknown> }>;
        };
      }
    ).engineConfiguration({
      type: "engine_actor_group",
      searchType: "keyword",
      queryMode: "separate",
      relevanceMode: "broad",
      queries: ["Habib Bahar", "Hercules"],
      tasks: [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "hashtag_search",
          mode: "async",
          params: { hashtag: "habibbahar", schedule_query: "Habib Bahar", max_posts: 31 },
        },
      ],
    });

    expect(configuration.tasks[0]).toMatchObject({
      actor: "keyword_search",
      params: {
        keyword: "Habib Bahar",
        schedule_query: "Habib Bahar",
        dataset_keyword: "Habib Bahar",
        media_only: false,
      },
    });
    expect(configuration.tasks[0]?.params).not.toHaveProperty("hashtag");
  });

  it("enforces every verified publisher for strict schedules at the API boundary", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const configuration = (
      service as unknown as {
        engineConfiguration: (input: unknown) => {
          relevanceMode?: string;
          officialSources?: string[];
          commentSelectionStrategy?: string;
          tasks: Array<{ platform: string; params: Record<string, unknown> }>;
        };
      }
    ).engineConfiguration({
      type: "engine_actor_group",
      relevanceMode: "strict",
      officialSources: ["detik"],
      tasks: [
        {
          type: "engine_actor",
          platform: "instagram",
          actor: "keyword_search",
          mode: "async",
          params: {
            keyword: "gibran",
            max_posts: 10,
            official_media_accounts: ["detikcom"],
          },
        },
      ],
    });

    expect(configuration.relevanceMode).toBe("strict");
    expect(configuration.officialSources).toEqual(
      OFFICIAL_MEDIA_SOURCES.map((source) => source.id),
    );
    expect(configuration.commentSelectionStrategy).toBe("top_engagement");
    expect(configuration.tasks[0]?.params).toMatchObject({
      relevance_mode: "strict",
      media_only: true,
      official_media_source_ids: OFFICIAL_MEDIA_SOURCES.map((source) => source.id),
      official_media_accounts: OFFICIAL_MEDIA_SOURCES.map((source) => source.instagram),
      official_media_domains: OFFICIAL_MEDIA_SOURCES.map((source) => source.newsDomain),
    });
  });

  it("uses grounded intelligence fields when the legacy daily-report arrays are empty", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const serialized = (
      service as unknown as {
        serializeDailyReport: (report: Record<string, unknown>) => Record<string, unknown>;
      }
    ).serializeDailyReport({
      id: "report-1",
      title: "Mahfud MD",
      status: ReportStatus.PUBLISHED,
      updatedAt: new Date("2026-08-05T08:47:51.080Z"),
      content: {
        aiAnalysis: { issues: [], findings: [], recommendations: [] },
        intelligenceAnalysis: {
          actorsAndNarratives: ["NARASI DOMINAN: pembahasan penegakan hukum."],
          keyJudgments: ["PENILAIAN: diskursus meningkat berdasarkan sumber terpilih."],
          intelligenceGaps: ["Belum tersedia respons resmi pemerintah."],
          priorityActions: ["Pantau respons resmi."],
        },
      },
    });

    expect(serialized).toMatchObject({
      issues: ["NARASI DOMINAN: pembahasan penegakan hukum."],
      findings: ["PENILAIAN: diskursus meningkat berdasarkan sumber terpilih."],
      recommendations: ["Belum tersedia respons resmi pemerintah."],
    });
  });

  it("returns matching Dataset Center posts before a scheduler execution finishes", async () => {
    const repository = {
      findById: jest.fn(async () => ({
        id: "scheduler-tni",
        workspaceId: "workspace-1",
        name: "TNI",
        configuration: {
          type: "engine_actor_group",
          query: "TNI",
          queries: ["TNI"],
          lookbackDays: 30,
          dateFrom: "2026-07-05",
          dateTo: "2026-08-03",
          tasks: [
            {
              type: "engine_actor",
              platform: "tiktok",
              actor: "keyword_search",
              mode: "async",
              params: { keyword: "TNI", max_posts: 5 },
              timezone: "Asia/Jakarta",
            },
          ],
          timezone: "Asia/Jakarta",
        },
      })),
      datasetPreviewForSchedule: jest.fn(async () => ({
        total: 1,
        counts: { tiktok: 1 },
        queryCounts: { TNI: { tiktok: 1 } },
        items: [
          {
            datasetPostId: "post-tni-1",
            platform: "tiktok",
            caption: "Perwira TNI dilantik",
          },
        ],
      })),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    const detail = await service.detail("workspace-1", "scheduler-tni");
    const nowWib = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const expectedTo = nowWib.toISOString().slice(0, 10);
    nowWib.setUTCDate(nowWib.getUTCDate() - 29);
    const expectedFrom = nowWib.toISOString().slice(0, 10);

    expect(repository.datasetPreviewForSchedule).toHaveBeenCalledWith("workspace-1", {
      queries: ["TNI"],
      platforms: ["tiktok"],
      dateFrom: expectedFrom,
      dateTo: expectedTo,
      limitPerPlatform: 5,
      relevanceMode: "strict",
    });
    expect(detail.configuration).toMatchObject({
      lookbackDays: 30,
      dateFrom: expectedFrom,
      dateTo: expectedTo,
    });
    expect(detail.dataFilter).toEqual({
      mode: "official",
      label: "Media Resmi",
      platforms: {
        tiktok: { mode: "official", label: "Media Resmi" },
      },
    });
    expect(detail.datasetPreview).toMatchObject({
      source: "dataset_center",
      status: "READY",
      total: 1,
      counts: { tiktok: 1 },
      queryCounts: { TNI: { tiktok: 1 } },
      items: [expect.objectContaining({ datasetPostId: "post-tni-1" })],
    });
  });

  it("keeps archived scheduler reports readable without relaxing the active lookup", async () => {
    const archived = {
      id: "scheduler-archived",
      workspaceId: "workspace-1",
      name: "Karhutla Riau [dihapus:scheduler-archived]",
      deletedAt: new Date("2026-08-25T01:00:00.000Z"),
      configuration: {},
    };
    const repository = {
      findById: jest.fn(async () => null),
      findByIdIncludingDeleted: jest.fn(async () => archived),
      findIdentityIncludingDeleted: jest.fn(async () => archived),
      executions: jest.fn(async () => []),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    const detail = await service.detail("workspace-1", archived.id, { includeDeleted: true });
    const executions = await service.executions("workspace-1", archived.id);

    expect(detail).toMatchObject({
      id: archived.id,
      name: "Karhutla Riau",
      deletedAt: archived.deletedAt,
      datasetPreview: null,
    });
    expect(executions).toEqual([]);
    expect(repository.findById).not.toHaveBeenCalled();
    expect(repository.findIdentityIncludingDeleted).toHaveBeenCalledWith(
      "workspace-1",
      archived.id,
    );

    await expect(service.detail("workspace-1", archived.id)).rejects.toThrow(
      "Pantauan harian tidak ditemukan",
    );
    expect(repository.findById).toHaveBeenCalledWith("workspace-1", archived.id);
  });

  it("serializes execution history from persisted progress without normalizing raw job output", async () => {
    const createdAt = new Date("2026-09-02T11:30:00.000Z");
    const repository = {
      findIdentityIncludingDeleted: jest.fn(async () => ({ id: "scheduler-1" })),
      executions: jest.fn(async () => [
        {
          id: "execution-1",
          status: JobStatus.RUNNING,
          attempt: 1,
          startedAt: createdAt,
          finishedAt: null,
          durationMs: null,
          errorMessage: null,
          plannedTargets: { desired: { instagram: 34 }, actual: { instagram: 12 } },
          progressState: { datasets: { instagram: 12 } },
          createdAt,
          engineJobs: [
            {
              id: "job-1",
              externalJobId: "upstream-1",
              status: JobStatus.COMPLETED,
              target: "RUU perampasan aset",
              input: { actor: "keyword_search", params: { keyword: "RUU perampasan aset" } },
              output: null,
              errorMessage: null,
              startedAt: createdAt,
              finishedAt: createdAt,
              createdAt,
              updatedAt: createdAt,
              engine: { platform: "instagram", name: "Instagram" },
            },
          ],
        },
      ]),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    const executions = await service.executions("workspace-1", "scheduler-1");

    expect(executions[0]?.mission.platforms).toEqual(
      expect.arrayContaining([expect.objectContaining({ platform: "instagram", records: 12 })]),
    );
    expect(executions[0]?.jobs[0]).toMatchObject({ records: 0, resultAvailable: false });
  });

  it("maps broad collection including News into the detail API", async () => {
    const repository = {
      findById: jest.fn(async () => ({
        id: "scheduler-filter",
        createdAt: new Date("2026-08-20T00:00:00.000Z"),
        configuration: {
          type: "engine_actor_group",
          query: "Karhutla",
          queries: ["Karhutla"],
          relevanceMode: "broad",
          lookbackDays: 7,
          targetPerPlatform: 10,
          timezone: "Asia/Jakarta",
          tasks: [
            {
              type: "engine_actor",
              platform: "tiktok",
              actor: "keyword_search",
              mode: "async",
              params: {
                keyword: "Karhutla",
                media_only: false,
                exclude_official_media: true,
              },
              timezone: "Asia/Jakarta",
            },
            {
              type: "engine_actor",
              platform: "news",
              actor: "keyword_search",
              mode: "async",
              params: { keyword: "Karhutla", media_only: true },
              timezone: "Asia/Jakarta",
            },
          ],
        },
      })),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    const detail = await service.detail("workspace-1", "scheduler-filter");

    expect(detail.dataFilter).toEqual({
      mode: "general",
      label: "Umum",
      platforms: {
        tiktok: { mode: "general", label: "Umum" },
        news: { mode: "general", label: "Umum" },
      },
    });
  });

  it("creates daily monitoring with an internal workspace context when no investigation is supplied", async () => {
    const repository = {
      findOrCreateDailyMonitoringInvestigation: jest.fn(async () => ({ id: "system-context-1" })),
      findByName: jest.fn(async () => null),
      create: jest.fn(async (data: Record<string, unknown>) => ({ id: "scheduler-1", ...data })),
    };
    const audit = { record: jest.fn(async () => undefined) };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      audit as never,
      {} as never,
    );

    await service.create("workspace-1", "user-1", {
      name: "Pantau Tukin",
      triggerType: SchedulerTriggerType.MANUAL,
      priority: QueuePriority.NORMAL,
      configuration: {
        type: "engine_actor_group",
        searchType: "keyword",
        query: "tukin",
        queries: ["tukin"],
        lookbackDays: 30,
        includeTopComments: true,
        tasks: [
          {
            type: "engine_actor",
            platform: "news",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "tukin", max_posts: 1 },
            timezone: "Asia/Jakarta",
          },
        ],
        timezone: "Asia/Jakarta",
      },
    });

    expect(repository.findOrCreateDailyMonitoringInvestigation).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
    );
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ investigationId: "system-context-1" }),
    );
  });

  it("does not start a scheduled report immediately when its dataset is still empty", async () => {
    const repository = {
      findOrCreateDailyMonitoringInvestigation: jest.fn(async () => ({ id: "system-context-1" })),
      findByName: jest.fn(async () => null),
      create: jest.fn(async (data: Record<string, unknown>) => ({ id: "scheduler-1", ...data })),
      hasDatasetForMission: jest.fn(async () => false),
    };
    const queueInfrastructure = {
      withLock: jest.fn(),
      publish: jest.fn(),
    };
    const service = new SchedulerService(
      repository as never,
      queueInfrastructure as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );
    const run = jest.spyOn(service, "run");

    await service.create("workspace-1", "user-1", {
      name: "MBG",
      triggerType: SchedulerTriggerType.CRON,
      cronExpression: "55 17 * * *",
      configuration: {
        type: "engine_actor_group",
        query: "MBG",
        queries: ["MBG"],
        lookbackDays: 7,
        scheduleTimes: [{ hour: 17, minute: 55 }],
        tasks: [
          {
            type: "engine_actor",
            platform: "news",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "MBG", max_articles: 5 },
            timezone: "Asia/Jakarta",
          },
        ],
        timezone: "Asia/Jakarta",
      },
    });

    expect(repository.hasDatasetForMission).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(queueInfrastructure.publish).not.toHaveBeenCalled();
  });

  it("immediately sends a newly scheduled keyword to Dataset Center priority bootstrap", async () => {
    const repository = {
      findOrCreateDailyMonitoringInvestigation: jest.fn(async () => ({ id: "system-context-1" })),
      findByName: jest.fn(async () => null),
      create: jest.fn(async (data: Record<string, unknown>) => ({ id: "scheduler-1", ...data })),
    };
    const datasets = {
      prioritizeScheduleDemand: jest.fn(async () => ({
        keywordIds: ["keyword-haji-isam"],
        dispatched: true,
      })),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
      undefined,
      undefined,
      datasets as never,
    );

    const created = await service.create("workspace-1", "user-1", {
      name: "Haji Isam",
      triggerType: SchedulerTriggerType.CRON,
      cronExpression: "0 20 * * *",
      configuration: {
        type: "engine_actor_group",
        query: "Haji Isam",
        queries: ["Haji Isam"],
        lookbackDays: 7,
        tasks: [
          {
            type: "engine_actor",
            platform: "twitter",
            actor: "twitter_search_tweets",
            mode: "async",
            params: { keyword: "Haji Isam", limit: 5 },
            timezone: "Asia/Jakarta",
          },
        ],
        timezone: "Asia/Jakarta",
      },
    });

    expect(datasets.prioritizeScheduleDemand).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      created.configuration,
    );
  });

  it("returns an actionable conflict when a concurrent schedule uses the same name", async () => {
    const repository = {
      findOrCreateDailyMonitoringInvestigation: jest.fn(async () => ({ id: "system-context-1" })),
      findByName: jest.fn(async () => null),
      create: jest.fn(async () => {
        throw { code: "P2002" };
      }),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    await expect(
      service.create("workspace-1", "user-1", {
        name: "Mayor Teddy",
        triggerType: SchedulerTriggerType.MANUAL,
        configuration: {
          type: "engine_actor_group",
          searchType: "keyword",
          query: "Teddy Indra Wijaya",
          queries: ["Teddy Indra Wijaya"],
          lookbackDays: 7,
          tasks: [
            {
              type: "engine_actor",
              platform: "news",
              actor: "keyword_search",
              mode: "async",
              params: { keyword: "Teddy Indra Wijaya", max_posts: 5 },
              timezone: "Asia/Jakarta",
            },
          ],
          timezone: "Asia/Jakarta",
        },
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        message: expect.stringContaining('Nama jadwal "Mayor Teddy"'),
      },
    });
  });

  it("creates a fresh execution for every due slot after the previous execution is finished", async () => {
    const scheduler = {
      id: "scheduler-1",
      workspaceId: "workspace-1",
      investigationId: "investigation-1",
      name: "Pantauan harian",
      status: SchedulerStatus.SCHEDULED,
      triggerType: SchedulerTriggerType.CRON,
      cronExpression: "0 1 * * *",
      intervalSeconds: null,
      priority: QueuePriority.NORMAL,
      maxRetries: 1,
      retryDelaySeconds: 30,
      configuration: {
        type: "engine_actor_group",
        searchType: "keyword",
        query: "prabowo",
        queries: ["prabowo"],
        lookbackDays: 7,
        context: "Analisis harian",
        includeTopComments: true,
        commentLimits: { instagram: 50 },
        scheduleTimes: [
          { hour: 1, minute: 0 },
          { hour: 2, minute: 0 },
        ],
        tasks: [
          {
            type: "engine_actor",
            platform: "instagram",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "prabowo", max_posts: 5 },
            timezone: "Asia/Jakarta",
          },
        ],
        timezone: "Asia/Jakarta",
      },
    };
    const repository = {
      findById: jest.fn(async () => scheduler),
      findActiveExecution: jest.fn(async () => null),
      enqueue: jest
        .fn()
        .mockResolvedValueOnce({
          execution: { id: "execution-1", status: JobStatus.QUEUED },
          queue: { id: "queue-1", status: JobStatus.QUEUED },
        })
        .mockResolvedValueOnce({
          execution: { id: "execution-2", status: JobStatus.QUEUED },
          queue: { id: "queue-2", status: JobStatus.QUEUED },
        }),
      markDispatched: jest.fn(async () => undefined),
      markDispatchFailed: jest.fn(async () => undefined),
    };
    const queueInfrastructure = {
      withLock: jest.fn(async (_key: string, operation: () => Promise<unknown>) => operation()),
      publish: jest.fn(async (message: unknown, priority: number) => {
        void message;
        void priority;
      }),
    };
    const audit = { record: jest.fn(async () => undefined) };
    const service = new SchedulerService(
      repository as never,
      queueInfrastructure as never,
      audit as never,
      {} as never,
    );

    const first = await service.run("workspace-1", "user-1", "scheduler-1");
    const second = await service.run("workspace-1", "user-1", "scheduler-1");

    expect(first.execution.id).toBe("execution-1");
    expect(second.execution.id).toBe("execution-2");
    expect(repository.findActiveExecution).toHaveBeenCalledTimes(2);
    expect(repository.enqueue).toHaveBeenCalledTimes(2);
    expect(queueInfrastructure.publish).toHaveBeenCalledTimes(2);
    expect(queueInfrastructure.publish.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        executionId: "execution-1",
        queueId: "queue-1",
      }),
    );
    expect(queueInfrastructure.publish.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({
        executionId: "execution-2",
        queueId: "queue-2",
      }),
    );
    expect(repository.markDispatched).toHaveBeenNthCalledWith(
      1,
      "workspace-1",
      "scheduler-1",
      SchedulerStatus.QUEUED,
      expect.any(Date),
    );
  });

  it("keeps a recurring scheduler recoverable when queue publication fails", async () => {
    const scheduler = {
      id: "scheduler-retry",
      workspaceId: "workspace-1",
      investigationId: "investigation-1",
      name: "Pantauan berulang",
      status: SchedulerStatus.SCHEDULED,
      triggerType: SchedulerTriggerType.CRON,
      cronExpression: "0 12 * * *",
      intervalSeconds: null,
      priority: QueuePriority.NORMAL,
      maxRetries: 1,
      retryDelaySeconds: 30,
      configuration: {
        type: "engine_actor_group",
        query: "hercules",
        queries: ["hercules"],
        lookbackDays: 7,
        scheduleTimes: [{ hour: 12, minute: 0 }],
        tasks: [
          {
            type: "engine_actor",
            platform: "news",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "hercules", max_articles: 5 },
            timezone: "Asia/Jakarta",
          },
        ],
        timezone: "Asia/Jakarta",
      },
    };
    const repository = {
      findById: jest.fn(async () => scheduler),
      findActiveExecution: jest.fn(async () => null),
      enqueue: jest.fn(async () => ({
        execution: { id: "execution-retry", status: JobStatus.QUEUED },
        queue: { id: "queue-retry", status: JobStatus.QUEUED },
      })),
      markDispatched: jest.fn(async () => undefined),
      markDispatchFailed: jest.fn(async () => undefined),
    };
    const queueInfrastructure = {
      withLock: jest.fn(async (_key: string, operation: () => Promise<unknown>) => operation()),
      publish: jest.fn(async () => {
        throw new Error("broker unavailable");
      }),
    };
    const service = new SchedulerService(
      repository as never,
      queueInfrastructure as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    await expect(service.run("workspace-1", "user-1", scheduler.id)).rejects.toThrow(
      "broker unavailable",
    );

    expect(repository.markDispatchFailed).toHaveBeenCalledWith(
      "workspace-1",
      scheduler.id,
      "execution-retry",
      "queue-retry",
      "broker unavailable",
      SchedulerStatus.SCHEDULED,
      expect.any(Date),
    );
  });

  it("clears the clock while paused and calculates a fresh date when resumed", async () => {
    const scheduler = {
      id: "scheduler-transition",
      workspaceId: "workspace-1",
      triggerType: SchedulerTriggerType.CRON,
      cronExpression: "0 12 * * 1,3",
      intervalSeconds: null,
      configuration: {
        type: "engine_actor_group",
        query: "hercules",
        queries: ["hercules"],
        lookbackDays: 7,
        recurrenceMode: "weekly",
        scheduleWeekdays: [1, 3],
        scheduleTimes: [{ hour: 12, minute: 0 }],
        tasks: [
          {
            type: "engine_actor",
            platform: "news",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "hercules", max_articles: 5 },
            timezone: "Asia/Jakarta",
          },
        ],
        timezone: "Asia/Jakarta",
      },
    };
    const repository = {
      findById: jest.fn(async () => scheduler),
      transition: jest.fn(async () => scheduler),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    await service.pause("workspace-1", "user-1", scheduler.id);
    await service.resume("workspace-1", "user-1", scheduler.id);

    expect(repository.transition).toHaveBeenNthCalledWith(
      1,
      "workspace-1",
      scheduler.id,
      SchedulerStatus.PAUSED,
      "Scheduler paused",
      null,
    );
    expect(repository.transition).toHaveBeenNthCalledWith(
      2,
      "workspace-1",
      scheduler.id,
      SchedulerStatus.SCHEDULED,
      "Scheduler resumed",
      expect.any(Date),
    );
  });

  it("preserves configured scheduler priority while reserving priority five for interactive work", async () => {
    const scheduler = {
      id: "scheduler-low",
      workspaceId: "workspace-1",
      investigationId: "investigation-1",
      name: "Pantauan prioritas rendah",
      status: SchedulerStatus.SCHEDULED,
      triggerType: SchedulerTriggerType.MANUAL,
      cronExpression: null,
      intervalSeconds: null,
      priority: QueuePriority.LOW,
      maxRetries: 1,
      retryDelaySeconds: 30,
      configuration: {
        type: "engine_actor_group",
        query: "prabowo",
        queries: ["prabowo"],
        lookbackDays: 7,
        tasks: [
          {
            type: "engine_actor",
            platform: "news",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "prabowo", max_articles: 5 },
            timezone: "Asia/Jakarta",
          },
        ],
        timezone: "Asia/Jakarta",
      },
    };
    const repository = {
      findById: jest.fn(async () => scheduler),
      findActiveExecution: jest.fn(async () => null),
      hasPriorExecution: jest.fn(async () => false),
      enqueue: jest.fn(async () => ({
        execution: { id: "execution-low", status: JobStatus.QUEUED },
        queue: { id: "queue-low", status: JobStatus.QUEUED },
      })),
      markDispatched: jest.fn(async () => undefined),
      markDispatchFailed: jest.fn(async () => undefined),
    };
    const queueInfrastructure = {
      withLock: jest.fn(async (_key: string, operation: () => Promise<unknown>) => operation()),
      publish: jest.fn(async () => undefined),
    };
    const service = new SchedulerService(
      repository as never,
      queueInfrastructure as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    await service.run("workspace-1", "user-1", scheduler.id);

    expect(repository.enqueue).toHaveBeenCalledWith(
      "workspace-1",
      scheduler.id,
      scheduler.investigationId,
      QueuePriority.LOW,
      expect.objectContaining({ missionPriority: "LOW", queuePriority: 2 }),
      expect.stringMatching(/^mission-/),
      null,
    );
    expect(queueInfrastructure.publish).toHaveBeenCalledWith(
      expect.objectContaining({ missionPriority: "LOW", queuePriority: 2 }),
      2,
    );
  });

  it("queues different schedulers independently when their schedule times are different", async () => {
    const schedulerFor = (id: string, hour: number) => ({
      id,
      workspaceId: "workspace-1",
      investigationId: "investigation-1",
      name: `Pantauan ${hour}`,
      status: SchedulerStatus.SCHEDULED,
      triggerType: SchedulerTriggerType.CRON,
      cronExpression: `0 ${hour} * * *`,
      intervalSeconds: null,
      priority: QueuePriority.NORMAL,
      maxRetries: 1,
      retryDelaySeconds: 30,
      configuration: {
        type: "engine_actor_group",
        searchType: "keyword",
        query: "prabowo",
        queries: ["prabowo"],
        lookbackDays: 7,
        context: "Analisis harian",
        includeTopComments: true,
        commentLimits: { instagram: 50 },
        scheduleTimes: [{ hour, minute: 0 }],
        tasks: [
          {
            type: "engine_actor",
            platform: "instagram",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "prabowo", max_posts: 5 },
            timezone: "Asia/Jakarta",
          },
        ],
        timezone: "Asia/Jakarta",
      },
    });
    const repository = {
      findById: jest.fn(async (_workspaceId: string, id: string) =>
        schedulerFor(id, id === "scheduler-1" ? 1 : 2),
      ),
      findActiveExecution: jest.fn(async () => null),
      enqueue: jest.fn(async (_workspaceId: string, id: string) => ({
        execution: { id: `execution-${id}`, status: JobStatus.QUEUED },
        queue: { id: `queue-${id}`, status: JobStatus.QUEUED },
      })),
      markDispatched: jest.fn(async () => undefined),
      markDispatchFailed: jest.fn(async () => undefined),
    };
    const lockKeys: string[] = [];
    const queueInfrastructure = {
      withLock: jest.fn(async (key: string, operation: () => Promise<unknown>) => {
        lockKeys.push(key);
        return operation();
      }),
      publish: jest.fn(async (message: unknown, priority: number) => {
        void message;
        void priority;
      }),
    };
    const service = new SchedulerService(
      repository as never,
      queueInfrastructure as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    await Promise.all([
      service.run("workspace-1", "user-1", "scheduler-1"),
      service.run("workspace-1", "user-1", "scheduler-2"),
    ]);

    expect(new Set(lockKeys)).toEqual(
      new Set(["sios:scheduler:workspace-1:scheduler-1", "sios:scheduler:workspace-1:scheduler-2"]),
    );
    expect(repository.enqueue).toHaveBeenCalledTimes(2);
    expect(queueInfrastructure.publish).toHaveBeenCalledTimes(2);
  });

  it("stops an active execution before deleting its scheduler", async () => {
    const scheduler = {
      id: "scheduler-1",
      workspaceId: "workspace-1",
      investigationId: "investigation-1",
      name: "Pantauan aktif",
    };
    const activeExecution = {
      id: "execution-1",
      startedAt: new Date(),
      createdAt: new Date(),
      engineJobs: [],
    };
    const repository = {
      findById: jest.fn(async () => scheduler),
      findActiveExecution: jest.fn(async () => activeExecution),
      cancelActiveExecution: jest.fn(async () => undefined),
      softDelete: jest.fn(async () => ({ ...scheduler, status: SchedulerStatus.CANCELLED })),
    };
    const audit = { record: jest.fn(async () => undefined) };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      audit as never,
      { cancel: jest.fn(async () => undefined) } as never,
    );

    await service.remove("workspace-1", "user-1", "scheduler-1");

    expect(repository.cancelActiveExecution).toHaveBeenCalledWith(
      "workspace-1",
      "scheduler-1",
      "execution-1",
      expect.any(Number),
      SchedulerStatus.SCHEDULED,
      null,
    );
    expect(repository.softDelete).toHaveBeenCalledWith("workspace-1", "scheduler-1");
    expect(repository.cancelActiveExecution.mock.invocationCallOrder[0]).toBeLessThan(
      repository.softDelete.mock.invocationCallOrder[0]!,
    );
  });

  it("clears a stale running scheduler when no active execution remains", async () => {
    const repository = {
      findById: jest.fn(async () => ({
        id: "scheduler-1",
        workspaceId: "workspace-1",
        status: SchedulerStatus.RUNNING,
      })),
      findActiveExecution: jest.fn(async () => null),
      resetStaleActiveStatus: jest.fn(async () => true),
    };
    const audit = { record: jest.fn(async () => undefined) };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      audit as never,
      {} as never,
    );

    await expect(service.stop("workspace-1", "user-1", "scheduler-1")).resolves.toEqual({
      stopped: true,
      cancelledJobs: 0,
      staleStateRecovered: true,
    });
    expect(repository.resetStaleActiveStatus).toHaveBeenCalledWith(
      "workspace-1",
      "scheduler-1",
      null,
    );
    expect(audit.record).toHaveBeenCalled();
  });

  it("reports live progress and the active platform worker before all platforms finish", async () => {
    const startedAt = new Date(Date.now() - 120_000);
    const updatedAt = new Date();
    const repository = {
      findById: jest.fn(async () => ({ id: "scheduler-1", workspaceId: "workspace-1" })),
      executionDetail: jest.fn(async () => ({
        id: "execution-1",
        status: JobStatus.RUNNING,
        attempt: 1,
        startedAt,
        finishedAt: null,
        durationMs: null,
        errorMessage: null,
        plannedTargets: { instagram: 5, tiktok: 5, twitter: 5, news: 5 },
        progressState: {
          progress: 0,
          currentPlatform: "instagram",
          currentTask: "keyword_search: Teddy Indra Wijaya",
          worker: "instagram-engine",
          updatedAt: startedAt.toISOString(),
        },
        createdAt: startedAt,
        engineJobs: [
          {
            id: "job-instagram",
            externalJobId: "upstream-instagram",
            status: JobStatus.RUNNING,
            target: "Teddy Indra Wijaya",
            input: {
              actor: "keyword_search",
              params: { keyword: "Teddy Indra Wijaya", max_posts: 5 },
            },
            output: { status: "running", records: 2 },
            errorMessage: null,
            startedAt,
            finishedAt: null,
            createdAt: startedAt,
            updatedAt,
            engine: { platform: "instagram", name: "Instagram Engine" },
          },
        ],
      })),
      dailyReportForExecution: jest.fn(async () => null),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    const detail = await service.executionDetail("workspace-1", "scheduler-1", "execution-1");

    expect(detail.mission).toMatchObject({
      currentPlatform: "instagram",
      currentTask: "Instagram keyword_search",
      worker: "Instagram Engine",
      updatedAt: updatedAt.toISOString(),
    });
    expect(detail.mission.progress).toBeGreaterThan(0);
    expect(detail.mission.progress).toBeLessThan(23);
    expect(detail.mission.platforms).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ platform: "instagram", status: "running", records: 2 }),
        expect.objectContaining({ platform: "tiktok", status: "queued" }),
      ]),
    );
  });

  it("serves a lightweight execution status through the read cache without job output", async () => {
    const startedAt = new Date("2026-09-13T10:00:00.000Z");
    const updatedAt = new Date("2026-09-13T10:01:00.000Z");
    const repository = {
      findIdentityIncludingDeleted: jest.fn(async () => ({ id: "scheduler-1" })),
      executionDetail: jest.fn(async () => ({
        id: "execution-1",
        status: JobStatus.RUNNING,
        attempt: 1,
        startedAt,
        finishedAt: null,
        durationMs: null,
        errorMessage: null,
        validationStatus: "PENDING",
        plannedTargets: { desired: { instagram: 5 }, actual: { instagram: 2 } },
        progressState: { progress: 20, datasets: { instagram: 2 } },
        createdAt: startedAt,
        updatedAt,
        engineJobs: [
          {
            id: "job-1",
            externalJobId: "upstream-1",
            status: JobStatus.RUNNING,
            target: "query",
            input: { actor: "keyword_search", params: { keyword: "query" } },
            output: null,
            errorMessage: null,
            startedAt,
            finishedAt: null,
            createdAt: startedAt,
            updatedAt,
            engine: { platform: "instagram", name: "Instagram Engine" },
          },
        ],
      })),
    };
    const readCache = {
      remember: jest.fn(async (_key: string, _ttl: number, loader: () => Promise<unknown>) =>
        loader(),
      ),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
      undefined,
      readCache as never,
    );

    const status = await service.executionStatus("workspace-1", "scheduler-1", "execution-1");

    expect(repository.executionDetail).toHaveBeenCalledWith(
      "workspace-1",
      "scheduler-1",
      "execution-1",
      false,
    );
    expect(readCache.remember).toHaveBeenCalledWith(
      "status:workspace-1:scheduler-1:execution-1",
      2,
      expect.any(Function),
    );
    expect(status).toMatchObject({
      id: "execution-1",
      status: "running",
      dataVersion: `RUNNING:${updatedAt.getTime()}`,
      mission: { progress: expect.any(Number), currentPlatform: "instagram" },
    });
    expect(status).not.toHaveProperty("jobs");
  });

  it("does not show the AI report stage while configured platforms are still queued", async () => {
    const completedAt = new Date();
    const startedAt = new Date(completedAt.getTime() - 60_000);
    const repository = {
      findById: jest.fn(async () => ({ id: "scheduler-1", workspaceId: "workspace-1" })),
      executionDetail: jest.fn(async () => ({
        id: "execution-1",
        status: JobStatus.RUNNING,
        attempt: 1,
        startedAt,
        finishedAt: null,
        durationMs: null,
        errorMessage: null,
        plannedTargets: { instagram: 5, tiktok: 5, twitter: 5, news: 5 },
        progressState: {
          progress: 0,
          currentPlatform: "instagram",
          currentTask: "keyword_search: Teddy Indra Wijaya",
          worker: "instagram-engine",
          updatedAt: completedAt.toISOString(),
        },
        createdAt: startedAt,
        engineJobs: [
          {
            id: "job-instagram",
            externalJobId: "upstream-instagram",
            status: JobStatus.COMPLETED,
            target: "Teddy Indra Wijaya",
            input: { actor: "keyword_search", params: { keyword: "Teddy Indra Wijaya" } },
            output: { status: "completed", records: 5 },
            errorMessage: null,
            startedAt,
            finishedAt: completedAt,
            createdAt: startedAt,
            updatedAt: completedAt,
            engine: { platform: "instagram", name: "Instagram Engine" },
          },
        ],
      })),
      dailyReportForExecution: jest.fn(async () => null),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    const detail = await service.executionDetail("workspace-1", "scheduler-1", "execution-1");

    expect(detail.mission.progress).toBe(23);
    expect(detail.mission.currentPlatform).toBe("instagram");
    expect(detail.mission.currentTask).not.toContain("Analisis AI");
    expect(detail.mission.worker).not.toBe("AI Report Worker");
  });

  it("includes planned per-platform comment work in ETA before comment jobs are created", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const now = new Date();
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          etaSeconds: number;
          platforms: Array<{
            platform: string;
            records: number;
            target: number;
            stage: string;
            etaSeconds: number;
            comments: { completed: number; total: number; limitPerPost: number };
          }>;
        };
      }
    ).missionProgress({
      id: "execution-planned-comments",
      status: JobStatus.RUNNING,
      startedAt: now,
      finishedAt: null,
      createdAt: now,
      plannedTargets: { instagram: 10, tiktok: 10, twitter: 10, news: 10 },
      progressState: {
        progress: 5,
        datasets: { instagram: 10, tiktok: 8, twitter: 10, news: 10 },
        commentPlan: {
          enabled: true,
          limits: { instagram: 100, tiktok: 100, twitter: 100 },
        },
      },
      engineJobs: [],
    });

    expect(mission.platforms).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          platform: "instagram",
          records: 10,
          target: 10,
          stage: "comments",
          comments: { completed: 0, total: 10, limitPerPost: 100 },
        }),
        expect.objectContaining({
          platform: "tiktok",
          records: 8,
          target: 10,
          comments: { completed: 0, total: 8, limitPerPost: 100 },
        }),
      ]),
    );
    expect(mission.etaSeconds).toBeGreaterThanOrEqual(1_200);
  });

  it("does not report a running mission as completed or invent 0/1 platform targets", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const createdAt = new Date("2026-08-25T01:00:00.000Z");
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          status: string;
          progress: number;
          currentTask: string;
          currentPlatform: string | null;
          worker: string | null;
          platforms: Array<{ platform: string; records: number; target: number }>;
        };
      }
    ).missionProgress({
      id: "execution-before-checkpoint",
      status: JobStatus.RUNNING,
      startedAt: createdAt,
      finishedAt: null,
      createdAt,
      plannedTargets: null,
      progressState: null,
      engineJobs: [],
    });

    expect(mission).toMatchObject({
      status: "running",
      progress: 0,
      currentTask: "Menyiapkan mission",
      currentPlatform: null,
      worker: null,
      platforms: [],
    });
  });

  it("masks a terminal checkpoint while the execution is still running", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const createdAt = new Date("2026-08-25T01:00:00.000Z");
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          currentTask: string;
          currentPlatform: string | null;
          worker: string | null;
          timeline: Array<{ event: string }>;
        };
      }
    ).missionProgress({
      id: "execution-finalizing",
      status: JobStatus.RUNNING,
      startedAt: createdAt,
      finishedAt: null,
      createdAt,
      plannedTargets: { desired: { instagram: 20 } },
      progressState: {
        progress: 100,
        currentTask: "Misi selesai",
        currentPlatform: "completed",
        worker: "Completed",
      },
      engineJobs: [],
    });

    expect(mission).toMatchObject({
      currentTask: "Finalisasi mission",
      currentPlatform: null,
      worker: null,
    });
    expect(mission.timeline).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ event: "Misi selesai" })]),
    );
  });

  it("reports terminal Instagram comment coverage gaps as partial instead of completed", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const startedAt = new Date("2026-08-21T15:35:00.000Z");
    const finishedAt = new Date("2026-08-21T15:43:00.000Z");
    const searchJob = (platform: "instagram" | "tiktok") => ({
      status: JobStatus.COMPLETED,
      input: { actor: "keyword_search", params: { keyword: "Prabowo" } },
      output: { status: "completed", records: 10 },
      startedAt,
      finishedAt,
      createdAt: startedAt,
      updatedAt: finishedAt,
      engine: { platform, name: `${platform}-engine` },
    });
    const instagramCommentJobs = Array.from({ length: 5 }, (_, index) => ({
      status: JobStatus.COMPLETED,
      input: {
        actor: "post_comments_only",
        schedulerTaskKey: `scheduler-comment:execution-partial:instagram:${index}`,
      },
      output: { status: "completed", records: 10 },
      startedAt,
      finishedAt,
      createdAt: startedAt,
      updatedAt: finishedAt,
      engine: { platform: "instagram", name: "instagram-comment-worker" },
    }));
    const tiktokCommentJob = {
      status: JobStatus.RUNNING,
      input: {
        actor: "video_comments",
        schedulerTaskKey: "scheduler-comment:execution-partial:tiktok:1",
      },
      output: null,
      startedAt,
      finishedAt: null,
      createdAt: startedAt,
      updatedAt: startedAt,
      engine: { platform: "tiktok", name: "tiktok-comment-worker" },
    };
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          platforms: Array<{
            platform: string;
            status: string;
            stage: string;
            comments: { completed: number; total: number };
          }>;
          timeline: Array<{ event: string }>;
        };
      }
    ).missionProgress({
      id: "execution-partial",
      status: JobStatus.RUNNING,
      startedAt,
      finishedAt: null,
      createdAt: startedAt,
      plannedTargets: { instagram: 10, tiktok: 10 },
      progressState: {
        progress: 93,
        currentPlatform: "tiktok",
        currentTask: "Mengambil komentar X / Twitter",
        commentPlan: { enabled: true, limits: { instagram: 100, tiktok: 100 } },
        datasets: { instagram: 10, tiktok: 10 },
      },
      engineJobs: [
        searchJob("instagram"),
        searchJob("tiktok"),
        ...instagramCommentJobs,
        tiktokCommentJob,
      ],
    });

    expect(mission.platforms.find((platform) => platform.platform === "instagram")).toMatchObject({
      status: "partial",
      stage: "completed",
      comments: { completed: 5, total: 10 },
    });
    expect(mission.timeline).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: "Instagram Comments Partial (5/10)" }),
      ]),
    );
  });

  it("estimates comment ETA from parallel platform queues and keeps the progress platform aligned", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const startedAt = new Date("2026-08-10T09:00:00.000Z");
    const completedJob = (
      platform: "instagram" | "tiktok",
      index: number,
      durationSeconds: number,
    ) => ({
      status: JobStatus.COMPLETED,
      input: { actor: `${platform}_comments` },
      output: { records: 10 },
      startedAt,
      finishedAt: new Date(startedAt.getTime() + durationSeconds * 1000),
      createdAt: startedAt,
      updatedAt: new Date(startedAt.getTime() + durationSeconds * 1000),
      engine: { platform, name: `${platform}-comment-worker-${index}` },
    });
    const pendingJobs = (platform: "instagram" | "tiktok" | "twitter", count: number) =>
      Array.from({ length: count }, (_, index) => ({
        status: JobStatus.QUEUED,
        input: { actor: `${platform}_comments` },
        output: null,
        startedAt: null,
        finishedAt: null,
        createdAt: new Date(startedAt.getTime() + index),
        updatedAt: new Date(startedAt.getTime() + index),
        engine: { platform, name: `${platform}-comment-worker` },
      }));
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          etaSeconds: number;
          currentPlatform: string | null;
          currentTask: string;
          platforms: Array<{
            platform: string;
            status: string;
            stage: string;
            target: number;
            records: number;
            etaSeconds: number;
            comments: { completed: number; total: number };
          }>;
        };
      }
    ).missionProgress({
      id: "execution-comments",
      status: JobStatus.RUNNING,
      startedAt,
      finishedAt: null,
      createdAt: startedAt,
      plannedTargets: { instagram: 50, tiktok: 50, twitter: 50, news: 50 },
      progressState: {
        progress: 91,
        currentPlatform: "tiktok",
        currentTask: "Mengambil komentar TikTok (2/38 selesai)",
        worker: "tiktok-comment-worker",
        datasets: { instagram: 26, tiktok: 38, twitter: 31, news: 3 },
        updatedAt: startedAt.toISOString(),
      },
      engineJobs: [
        completedJob("instagram", 1, 68),
        completedJob("tiktok", 1, 105),
        completedJob("tiktok", 2, 125),
        ...pendingJobs("instagram", 25),
        ...pendingJobs("tiktok", 36),
        ...pendingJobs("twitter", 31),
      ],
    });

    expect(mission.currentPlatform).toBe("tiktok");
    expect(mission.currentTask).toBe("Mengambil komentar TikTok (2/38 selesai)");
    expect(mission.platforms.find((platform) => platform.platform === "tiktok")).toMatchObject({
      status: "waiting",
      stage: "comments",
      records: 38,
      target: 50,
      comments: { completed: 2, total: 38 },
    });
    expect(
      mission.platforms.find((platform) => platform.platform === "tiktok")?.etaSeconds,
    ).toBeGreaterThanOrEqual(4_000);
    expect(mission.etaSeconds).toBeGreaterThanOrEqual(4_000);
    expect(mission.etaSeconds).toBeLessThanOrEqual(5_000);
  });

  it("caps mission platform records at the planned target across recovery jobs", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const createdAt = new Date("2026-08-20T10:00:00.000Z");
    const job = (records: number, suffix: string) => ({
      status: JobStatus.COMPLETED,
      input: { actor: "keyword_search", params: { keyword: "BEMUI", max_posts: records } },
      output: { records },
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      engine: { platform: "instagram", name: `instagram-${suffix}` },
    });
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          platforms: Array<{ platform: string; records: number }>;
        };
      }
    ).missionProgress({
      id: "execution-recovery",
      status: JobStatus.RUNNING,
      startedAt: createdAt,
      finishedAt: null,
      createdAt,
      plannedTargets: { instagram: 10 },
      progressState: null,
      engineJobs: [job(10, "initial"), job(10, "recovery")],
    });

    expect(mission.platforms).toEqual([
      expect.objectContaining({ platform: "instagram", records: 10 }),
    ]);
  });

  it("does not count metric hydration detail jobs as acquisition coverage", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const createdAt = new Date("2026-08-20T10:00:00.000Z");
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          platforms: Array<{ platform: string; records: number; target: number }>;
        };
      }
    ).missionProgress({
      id: "execution-hydration",
      status: JobStatus.RUNNING,
      startedAt: createdAt,
      finishedAt: null,
      createdAt,
      plannedTargets: { instagram: 50 },
      progressState: { datasets: { instagram: 11 } },
      engineJobs: [
        {
          status: JobStatus.COMPLETED,
          input: {
            actor: "keyword_search",
            params: { schedule_query: "Jokowi Gibran", keyword: "Jokowi Gibran" },
          },
          output: { records: 30 },
          startedAt: createdAt,
          finishedAt: createdAt,
          createdAt,
          updatedAt: createdAt,
          engine: { platform: "instagram", name: "instagram-search" },
        },
        ...Array.from({ length: 19 }, (_, index) => ({
          status: JobStatus.COMPLETED,
          input: {
            actor: "post_stats",
            params: {
              schedule_query: "Jokowi Gibran",
              scheduler_metric_hydration: true,
              post_url: `https://instagram.com/p/${index}`,
            },
          },
          output: { records: 1 },
          startedAt: createdAt,
          finishedAt: createdAt,
          createdAt,
          updatedAt: createdAt,
          engine: { platform: "instagram", name: "instagram-detail" },
        })),
      ],
    });

    expect(mission.platforms).toEqual([
      expect.objectContaining({ platform: "instagram", records: 11, target: 50 }),
    ]);
  });

  it("adds distinct keyword job coverage when validated URLs overlap", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const createdAt = new Date("2026-08-20T10:00:00.000Z");
    const job = (query: string) => ({
      status: JobStatus.COMPLETED,
      input: {
        actor: "keyword_search",
        params: { schedule_query: query, keyword: query, max_posts: 10 },
      },
      output: { records: 10 },
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      engine: { platform: "instagram", name: "instagram-engine" },
    });
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          platforms: Array<{ platform: string; records: number; target: number }>;
        };
      }
    ).missionProgress({
      id: "execution-overlap",
      status: JobStatus.COMPLETED,
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      plannedTargets: {
        desired: { instagram: 20 },
        actual: { instagram: 15 },
      },
      progressState: { datasets: { instagram: 15 } },
      engineJobs: [job("Prabowo"), job("Gibran")],
    });

    expect(mission.platforms).toEqual([
      expect.objectContaining({ platform: "instagram", records: 15, target: 20 }),
    ]);
  });

  it("shows Twitter 5/6 when final validation keeps five posts from six raw records", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const createdAt = new Date("2026-08-20T10:00:00.000Z");
    const searchJob = {
      status: JobStatus.COMPLETED,
      input: {
        actor: "twitter_search_tweets",
        params: { schedule_query: "BEM UI", keyword: "BEM UI", limit: 6 },
      },
      output: { records: 6 },
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      engine: { platform: "twitter", name: "twitter-engine" },
    };
    const commentJobs = Array.from({ length: 5 }, (_, index) => ({
      status: JobStatus.COMPLETED,
      input: {
        actor: "twitter_tweet_replies",
        schedulerTaskKey: `scheduler-comment:execution-twitter:twitter:${index}`,
        params: {},
      },
      output: { records: 10 },
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      engine: { platform: "twitter", name: "twitter-comment-engine" },
    }));
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          platforms: Array<{
            platform: string;
            records: number;
            target: number;
            comments: { completed: number; total: number };
          }>;
        };
      }
    ).missionProgress({
      id: "execution-twitter",
      status: JobStatus.COMPLETED,
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      plannedTargets: {
        desired: { twitter: 6 },
        actual: { twitter: 5 },
      },
      progressState: {
        datasets: { twitter: 5 },
        commentPlan: { enabled: true, limits: { twitter: 100 } },
      },
      engineJobs: [searchJob, ...commentJobs],
    });

    expect(mission.platforms).toEqual([
      expect.objectContaining({
        platform: "twitter",
        records: 5,
        target: 6,
        comments: expect.objectContaining({ completed: 5, total: 5 }),
      }),
    ]);
  });

  it("shows selected coverage on the scheduler card and keeps raw scrape counts diagnostic", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const createdAt = new Date("2026-08-20T10:00:00.000Z");
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          datasets: Record<string, number>;
          platforms: Array<{ platform: string; records: number; target: number }>;
        };
      }
    ).missionProgress({
      id: "execution-twitter-scraped",
      status: JobStatus.COMPLETED,
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      plannedTargets: {
        desired: { twitter: 30 },
        actual: { twitter: 9 },
      },
      progressState: {
        datasets: { twitter: 9 },
        scrapedDatasets: { twitter: 30 },
      },
      engineJobs: [],
    });

    expect(mission.datasets).toEqual({ twitter: 9 });
    expect(mission.platforms).toEqual([
      expect.objectContaining({ platform: "twitter", records: 9, target: 30 }),
    ]);
  });

  it("corrects legacy shortfall reasons when a provider acquisition lane failed", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const createdAt = new Date("2026-09-01T20:00:00.000Z");
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          selectionFunnel: Record<string, { exhausted: boolean; shortfallReason: string }>;
        };
      }
    ).missionProgress({
      id: "execution-provider-failure",
      status: JobStatus.PARTIAL_SUCCESS,
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      plannedTargets: { desired: { tiktok: 50 }, actual: { tiktok: 11 } },
      progressState: {
        datasets: { tiktok: 11 },
        selectionFunnel: {
          tiktok: {
            raw: 22,
            final: 11,
            desired: 50,
            exhausted: false,
            shortfallReason: "qualified_supply_exhausted",
          },
        },
      },
      engineJobs: [
        {
          status: JobStatus.FAILED,
          input: {
            actor: "keyword_search",
            params: { schedule_query: "Jokowi Gibran" },
          },
          output: null,
          startedAt: createdAt,
          finishedAt: createdAt,
          createdAt,
          updatedAt: createdAt,
          engine: { platform: "tiktok", name: "tiktok-engine" },
        },
      ],
    });

    expect(mission.selectionFunnel.tiktok).toMatchObject({
      exhausted: false,
      shortfallReason: "source_lane_failed",
    });
  });

  it("uses the terminal persisted dataset count for legacy flat target plans", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const createdAt = new Date("2026-08-23T03:12:42.000Z");
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          platforms: Array<{ platform: string; records: number; target: number }>;
        };
      }
    ).missionProgress({
      id: "execution-twitter-legacy",
      status: JobStatus.COMPLETED,
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      plannedTargets: { twitter: 6 },
      progressState: { datasets: { twitter: 5 } },
      engineJobs: [
        {
          status: JobStatus.COMPLETED,
          input: {
            actor: "twitter_search_tweets",
            params: { schedule_query: "BEM UI", keyword: "BEM UI", limit: 6 },
          },
          output: { records: 6 },
          startedAt: createdAt,
          finishedAt: createdAt,
          createdAt,
          updatedAt: createdAt,
          engine: { platform: "twitter", name: "twitter-engine" },
        },
      ],
    });

    expect(mission.platforms).toEqual([
      expect.objectContaining({ platform: "twitter", records: 5, target: 6 }),
    ]);
  });

  it("counts a failed comment attempt and its successful retry as one completed post", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const createdAt = new Date("2026-08-23T03:12:42.000Z");
    const schedulerTaskKey =
      "scheduler-comment:execution-instagram:instagram:https://www.instagram.com/p/example";
    const commentAttempt = (status: JobStatus, minute: number) => ({
      status,
      input: {
        actor: "post_comments_only",
        schedulerTaskKey,
        params: { post_url: "https://www.instagram.com/p/example/" },
      },
      output: status === JobStatus.COMPLETED ? { records: 4 } : null,
      startedAt: new Date(createdAt.getTime() + minute * 60_000),
      finishedAt: new Date(createdAt.getTime() + (minute + 1) * 60_000),
      createdAt: new Date(createdAt.getTime() + minute * 60_000),
      updatedAt: new Date(createdAt.getTime() + (minute + 1) * 60_000),
      engine: { platform: "instagram", name: "instagram-engine" },
    });
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          platforms: Array<{
            platform: string;
            comments: { completed: number; total: number };
          }>;
          timeline: Array<{ event: string }>;
        };
      }
    ).missionProgress({
      id: "execution-instagram",
      status: JobStatus.COMPLETED,
      startedAt: createdAt,
      finishedAt: new Date(createdAt.getTime() + 5 * 60_000),
      createdAt,
      plannedTargets: {
        desired: { instagram: 1 },
        actual: { instagram: 1 },
      },
      progressState: {
        datasets: { instagram: 1 },
        commentPlan: { enabled: true, limits: { instagram: 100 } },
        commentCoverage: { expectedByPlatform: { instagram: 1 } },
      },
      engineJobs: [commentAttempt(JobStatus.FAILED, 1), commentAttempt(JobStatus.COMPLETED, 3)],
    });

    expect(mission.platforms).toEqual([
      expect.objectContaining({
        platform: "instagram",
        comments: { completed: 1, total: 1, limitPerPost: 100 },
      }),
    ]);
    expect(mission.timeline).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: "Instagram Comments Completed (1/1)" }),
      ]),
    );
  });

  it("uses the persisted comment-eligible count instead of every final post", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const createdAt = new Date("2026-08-25T01:00:00.000Z");
    const commentJobs = Array.from({ length: 20 }, (_, index) => ({
      status: JobStatus.COMPLETED,
      input: {
        actor: "post_comments_only",
        schedulerTaskKey: `scheduler-comment:execution-final:instagram:${index}`,
        params: { post_url: `https://www.instagram.com/p/${index}/` },
      },
      output: { records: 4 },
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      engine: { platform: "instagram", name: "instagram-engine" },
    }));
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          platforms: Array<{ comments: { completed: number; total: number } }>;
        };
      }
    ).missionProgress({
      id: "execution-final",
      status: JobStatus.PARTIAL_SUCCESS,
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      plannedTargets: {
        desired: { instagram: 50 },
        actual: { instagram: 21 },
      },
      progressState: {
        datasets: { instagram: 21 },
        commentPlan: { enabled: true, limits: { instagram: 100 } },
        commentCoverage: { expectedByPlatform: { instagram: 20 } },
      },
      engineJobs: commentJobs,
    });

    expect(mission.platforms[0]?.comments).toEqual({ completed: 20, total: 20, limitPerPost: 100 });
  });

  it("uses validated targets after completion and retains platforms fulfilled from cache", () => {
    const service = new SchedulerService({} as never, {} as never, {} as never, {} as never);
    const createdAt = new Date("2026-08-20T10:00:00.000Z");
    const mission = (
      service as unknown as {
        missionProgress(value: unknown): {
          datasets: Record<string, number>;
          etaSeconds: number;
          platforms: Array<{
            platform: string;
            records: number;
            status: string;
            stage: string;
          }>;
        };
      }
    ).missionProgress({
      id: "execution-completed",
      status: JobStatus.COMPLETED,
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      plannedTargets: {
        desired: { instagram: 10, tiktok: 10, twitter: 10, news: 10 },
        actual: { instagram: 6, tiktok: 10, twitter: 10, news: 1 },
      },
      progressState: { datasets: { instagram: 14, tiktok: 19, news: 2 } },
      engineJobs: [],
    });

    expect(mission.datasets).toEqual({ instagram: 6, tiktok: 10, twitter: 10, news: 1 });
    expect(mission.platforms).toEqual([
      expect.objectContaining({
        platform: "instagram",
        records: 6,
        status: "partial",
        stage: "completed",
      }),
      expect.objectContaining({
        platform: "tiktok",
        records: 10,
        status: "completed",
        stage: "completed",
      }),
      expect.objectContaining({
        platform: "twitter",
        records: 10,
        status: "completed",
        stage: "completed",
      }),
      expect.objectContaining({
        platform: "news",
        records: 1,
        status: "partial",
        stage: "completed",
      }),
    ]);
    expect(mission.etaSeconds).toBe(0);
  });

  it("caps scheduler execution detail records to the configured per-query limit", async () => {
    const posts = Array.from({ length: 25 }, (_, index) => ({
      post_id: `post-${index}`,
      caption: `Post prabowo ${index}`,
      url: `https://example.test/post-${index}`,
    }));
    const repository = {
      findById: jest.fn(async () => ({
        id: "scheduler-1",
        workspaceId: "workspace-1",
      })),
      executionDetail: jest.fn(async () => ({
        id: "execution-1",
        status: JobStatus.COMPLETED,
        attempt: 1,
        startedAt: new Date("2026-07-28T06:00:00.000Z"),
        finishedAt: new Date("2026-07-28T06:01:00.000Z"),
        durationMs: 60_000,
        errorMessage: null,
        createdAt: new Date("2026-07-28T06:00:00.000Z"),
        engineJobs: [
          {
            id: "job-1",
            externalJobId: "external-1",
            status: JobStatus.COMPLETED,
            target: "prabowo",
            input: {
              actor: "keyword_search",
              params: { keyword: "prabowo", max_posts: 20 },
            },
            output: {
              result: { posts },
              records: 25,
              retrievedAt: "2026-07-28T06:01:00.000Z",
            },
            errorMessage: null,
            engine: { platform: "instagram", name: "Instagram Engine" },
            updatedAt: new Date("2026-07-28T06:01:00.000Z"),
          },
        ],
      })),
      dailyReportForExecution: jest.fn(async () => null),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    const detail = await service.executionDetail("workspace-1", "scheduler-1", "execution-1");

    expect(detail.jobs[0]?.records).toBe(20);
    expect((detail.jobs[0]?.result as { posts: unknown[] }).posts).toHaveLength(20);
  });

  it("keeps large active execution details responsive by omitting raw job payloads", async () => {
    const createdAt = new Date("2026-09-02T11:30:00.000Z");
    const engineJobs = Array.from({ length: 41 }, (_, index) => ({
      id: `job-${index}`,
      externalJobId: `upstream-${index}`,
      status: JobStatus.COMPLETED,
      target: "RUU perampasan aset",
      input: { actor: "keyword_search", params: { keyword: "RUU perampasan aset" } },
      output: { result: { posts: Array.from({ length: 100 }, () => ({ caption: "large" })) } },
      errorMessage: null,
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      engine: { platform: "instagram", name: "Instagram" },
    }));
    const repository = {
      findById: jest.fn(async () => ({ id: "scheduler-1", workspaceId: "workspace-1" })),
      executionDetail: jest.fn(async () => ({
        id: "execution-large",
        status: JobStatus.RUNNING,
        attempt: 1,
        startedAt: createdAt,
        finishedAt: null,
        durationMs: null,
        errorMessage: null,
        plannedTargets: { desired: { instagram: 50 }, actual: { instagram: 34 } },
        progressState: {
          datasets: { instagram: 34 },
          selectedSources: [
            {
              datasetPostId: "dataset-post-without-comments",
              platform: "instagram",
              query: "RUU perampasan aset",
              matchedQueries: ["RUU perampasan aset"],
              url: "https://www.instagram.com/p/without-comments/",
            },
          ],
        },
        createdAt,
        engineJobs,
      })),
      dailyReportForExecution: jest.fn(async () => null),
      dailySourceDatasetPosts: jest.fn(async () => [
        {
          id: "dataset-post-without-comments",
          platform: "instagram",
          sourceUrl: "https://www.instagram.com/p/without-comments/",
          thumbnailUrl: null,
          metadata: null,
          postedAt: createdAt,
          authorDisplayName: "Sumber tanpa komentar",
          authorUsername: "sumber",
          text: "RUU perampasan aset",
          likeCount: 1n,
          commentCount: 0n,
          viewCount: 10n,
          shareCount: 0n,
          keyword: { keyword: "RUU perampasan aset" },
          masterTopic: null,
          comments: [],
        },
      ]),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    const detail = await service.executionDetail("workspace-1", "scheduler-1", "execution-large");

    expect(repository.executionDetail).toHaveBeenCalledTimes(1);
    expect(repository.executionDetail).toHaveBeenCalledWith(
      "workspace-1",
      "scheduler-1",
      "execution-large",
      false,
    );
    expect(detail.mission.platforms).toEqual(
      expect.arrayContaining([expect.objectContaining({ platform: "instagram", records: 34 })]),
    );
    expect(detail.jobs.every((job) => job.result === null && job.records === 0)).toBe(true);
    expect(detail.liveSources).toEqual([
      expect.objectContaining({
        datasetPostId: "dataset-post-without-comments",
        commentsCount: 0,
      }),
    ]);
  });

  it("exposes cached social posts and comments while a schedule is still in comment stage", async () => {
    const repository = {
      findById: jest.fn(async () => ({ id: "scheduler-1", workspaceId: "workspace-1" })),
      executionDetail: jest.fn(async () => ({
        id: "execution-comments",
        status: JobStatus.RUNNING,
        attempt: 1,
        startedAt: new Date("2026-07-28T06:00:00.000Z"),
        finishedAt: null,
        durationMs: null,
        errorMessage: null,
        createdAt: new Date("2026-07-28T06:00:00.000Z"),
        engineJobs: [
          {
            id: "comment-job-1",
            externalJobId: "comment-upstream-1",
            status: JobStatus.COMPLETED,
            target: "https://www.tiktok.com/@demo/video/1",
            input: {
              actor: "video_comments",
              schedulerTaskKey: "scheduler-comment:execution-comments:tiktok:1",
              params: {
                post_url: "https://www.tiktok.com/@demo/video/1",
                dataset_post_id: "dataset-post-1",
              },
              commentSelection: { keyword: "demo" },
            },
            output: { records: 1 },
            errorMessage: null,
            engine: { platform: "tiktok", name: "TikTok Engine" },
            startedAt: new Date("2026-07-28T06:01:00.000Z"),
            finishedAt: new Date("2026-07-28T06:02:00.000Z"),
            createdAt: new Date("2026-07-28T06:01:00.000Z"),
            updatedAt: new Date("2026-07-28T06:02:00.000Z"),
          },
        ],
      })),
      dailyReportForExecution: jest.fn(async () => null),
      dailySourceDatasetPosts: jest.fn(async () => [
        {
          id: "dataset-post-1",
          platform: "tiktok",
          sourceUrl: "https://www.tiktok.com/@demo/video/1",
          thumbnailUrl: null,
          metadata: null,
          postedAt: new Date("2026-07-28T05:00:00.000Z"),
          authorDisplayName: "Demo",
          authorUsername: "demo",
          text: "Posting demo",
          likeCount: 5n,
          commentCount: 1n,
          viewCount: 20n,
          shareCount: 1n,
          keyword: { keyword: "demo" },
          masterTopic: null,
          comments: [
            {
              authorDisplayName: "Komentator",
              authorUsername: "commentator",
              text: "Komentar live",
              likeCount: 0n,
              replyCount: 0n,
              postedAt: new Date("2026-07-28T05:30:00.000Z"),
            },
          ],
        },
      ]),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    const detail = await service.executionDetail(
      "workspace-1",
      "scheduler-1",
      "execution-comments",
    );

    expect(detail.liveSources).toEqual([
      expect.objectContaining({
        datasetPostId: "dataset-post-1",
        platform: "tiktok",
        caption: "Posting demo",
        topComments: [
          expect.objectContaining({ author: "Komentator", text: "Komentar live", likes: 0 }),
        ],
      }),
    ]);
  });

  it("deletes only a canceled execution history without deleting its dataset", async () => {
    const repository = {
      findById: jest.fn(async () => ({
        id: "scheduler-1",
        workspaceId: "workspace-1",
        configuration: {},
      })),
      executionDetail: jest.fn(async () => ({
        id: "execution-canceled",
        status: JobStatus.CANCELLED,
      })),
      deleteExecution: jest.fn(async () => ({ count: 1 })),
    };
    const audit = { record: jest.fn(async () => undefined) };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      audit as never,
      {} as never,
    );

    await expect(
      service.removeExecution("workspace-1", "user-1", "scheduler-1", "execution-canceled"),
    ).resolves.toEqual({ deleted: true, id: "execution-canceled" });
    expect(repository.deleteExecution).toHaveBeenCalledWith(
      "workspace-1",
      "scheduler-1",
      "execution-canceled",
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "scheduler.execution.delete",
        resourceId: "execution-canceled",
      }),
    );
  });

  it("refuses to delete completed execution history", async () => {
    const repository = {
      findById: jest.fn(async () => ({
        id: "scheduler-1",
        workspaceId: "workspace-1",
        configuration: {},
      })),
      executionDetail: jest.fn(async () => ({
        id: "execution-completed",
        status: JobStatus.COMPLETED,
      })),
      deleteExecution: jest.fn(async () => ({ count: 1 })),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    await expect(
      service.removeExecution("workspace-1", "user-1", "scheduler-1", "execution-completed"),
    ).rejects.toThrow("Hanya riwayat eksekusi berstatus canceled yang dapat dihapus.");
    expect(repository.deleteExecution).not.toHaveBeenCalled();
  });

  it("runs reanalysis in the background and returns a compact completed ticket when polled", async () => {
    const service = new SchedulerService(
      {} as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );
    const nextDetail = {
      id: "execution-1",
      dailyReport: { id: "report-new" },
    };
    jest.spyOn(service, "detail").mockResolvedValue({ id: "scheduler-1" } as never);
    jest.spyOn(service, "reanalyzeExecution").mockResolvedValue(nextDetail as never);
    const executionDetail = jest
      .spyOn(service, "executionDetail")
      .mockResolvedValue(nextDetail as never);

    const ticket = await service.startReanalysis(
      "workspace-1",
      "user-1",
      "scheduler-1",
      "execution-1",
    );
    expect(ticket).toMatchObject({ status: "PROCESSING", reportId: null });

    await new Promise<void>((resolve) => setImmediate(resolve));
    const completed = await service.reanalysisStatus(
      "workspace-1",
      "scheduler-1",
      "execution-1",
      ticket.id,
    );

    expect(completed).toMatchObject({
      status: "COMPLETED",
      reportId: "report-new",
    });
    expect(completed).not.toHaveProperty("detail");
    expect(executionDetail).not.toHaveBeenCalled();
  });

  it("returns a terminal failed ticket for a browser job lost during an API restart", async () => {
    const service = new SchedulerService(
      {} as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );
    jest.spyOn(service, "detail").mockResolvedValue({ id: "scheduler-1" } as never);

    await expect(
      service.reanalysisStatus("workspace-1", "scheduler-1", "execution-1", "lost-browser-job"),
    ).resolves.toMatchObject({
      id: "lost-browser-job",
      status: "FAILED",
      reportId: null,
      errorMessage: expect.stringContaining("API dimulai ulang"),
    });
  });
});
