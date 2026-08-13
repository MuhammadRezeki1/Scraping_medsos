import { DatasetService } from "./dataset.service";
import { JobStatus } from "@prisma/client";

describe("DatasetService Search Issue lifecycle", () => {
  function internals(service: DatasetService) {
    return service as unknown as {
      findIssuePosts(
        workspaceId: string,
        terms: string[],
        query: { range: "7d"; relevanceMode: "broad" },
        requiredTermGroups: string[][],
        targetPosts: number,
      ): Promise<Array<{ id: string; platform: string }>>;
      issuePlatformDeficitTotal(
        posts: Array<{ platform: string }>,
        targetPosts: number,
        requestedPlatform?: string,
      ): number;
      issueTargetDeficit(posts: unknown[], targetPosts: number): number;
      issueSourceLimits(
        posts: Array<{ platform: string }>,
        targetPosts: number,
        requestedPlatform: string | undefined,
      ): Partial<Record<"instagram" | "tiktok" | "twitter" | "news", number>>;
      issueMissingPlatforms(
        posts: Array<{ platform: string }>,
        targetPosts: number,
        requestedPlatform?: string,
      ): Array<"instagram" | "tiktok" | "twitter" | "news">;
      pendingIssueRefreshPlatforms(
        jobs: Array<{
          status: JobStatus;
          createdAt: Date;
          engine: { platform: string };
        }>,
        value: Array<"instagram" | "tiktok" | "twitter" | "news">,
        requestedPlatform?: string,
        refreshStartedAt?: string,
      ): Array<"instagram" | "tiktok" | "twitter" | "news">;
      canRefillIssueSources(
        sourceAttempts: number,
        stalledAttempts: number,
        refreshPendingPlatforms: number,
      ): boolean;
      issueSourceCycleJobs<T extends { createdAt: Date }>(
        jobs: T[],
        refreshStartedAt?: string,
      ): T[];
      uniqueIssuesByKeyword<T extends { id: string; title: string; datasetFilter: unknown }>(
        items: T[],
      ): T[];
    };
  }

  it("loads News acronym candidates before evidence ranking", async () => {
    const findMany = jest.fn().mockResolvedValue(
      ["detikhealth", "kompas", "tempo"].map((authorDisplayName, index) => ({
        id: `news-${index}`,
        externalId: `article-${index}`,
        platform: "news",
        text: `MBG tetap berjalan menurut ${authorDisplayName}`,
        authorDisplayName,
        official: true,
        postedAt: new Date("2026-08-12T03:00:00.000Z"),
        metadata: { source: authorDisplayName },
      })),
    );
    const service = new DatasetService(
      { datasetPost: { findMany } } as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const posts = await internals(service).findIssuePosts(
      "workspace-1",
      ["Makanan Bergizi Gratis"],
      { range: "7d", relevanceMode: "broad" },
      [],
      20,
    );

    expect(posts).toHaveLength(3);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            expect.objectContaining({
              OR: expect.arrayContaining([
                {
                  platform: "news",
                  text: { contains: "mbg", mode: "insensitive" },
                },
              ]),
            }),
          ]),
        }),
      }),
    );
  });

  it("keeps platform balancing deficits separate from the terminal target", () => {
    const service = Object.create(DatasetService.prototype) as DatasetService;
    const posts = [
      ...Array.from({ length: 13 }, () => ({ platform: "instagram" })),
      ...Array.from({ length: 8 }, () => ({ platform: "tiktok" })),
      ...Array.from({ length: 18 }, () => ({ platform: "twitter" })),
      { platform: "news" },
    ];

    expect(internals(service).issuePlatformDeficitTotal(posts, 40)).toBe(11);
    expect(internals(service).issueTargetDeficit(posts, 40)).toBe(0);
  });

  it("does not crawl platforms whose reliable Dataset Center quota is already filled", () => {
    const service = Object.create(DatasetService.prototype) as DatasetService;
    const posts = [
      ...Array.from({ length: 10 }, () => ({ platform: "instagram" })),
      ...Array.from({ length: 10 }, () => ({ platform: "tiktok" })),
      ...Array.from({ length: 10 }, () => ({ platform: "twitter" })),
      ...Array.from({ length: 10 }, () => ({ platform: "news" })),
    ];

    expect(internals(service).issueSourceLimits(posts, 40, undefined)).toEqual({
      instagram: 0,
      tiktok: 0,
      twitter: 0,
      news: 0,
    });
    expect(internals(service).issueMissingPlatforms(posts, 40)).toEqual([]);
  });

  it("scrapes only platforms below their balanced Dataset Center quota", () => {
    const service = Object.create(DatasetService.prototype) as DatasetService;
    const posts = [{ platform: "instagram" }, { platform: "tiktok" }, { platform: "news" }];

    expect(internals(service).issueMissingPlatforms(posts, 4)).toEqual(["twitter"]);
    expect(internals(service).issueSourceLimits(posts, 4, undefined)).toEqual({
      instagram: 0,
      tiktok: 0,
      twitter: 1,
      news: 0,
    });
  });

  it("does not count a completed job from before the current refresh cycle", () => {
    const service = Object.create(DatasetService.prototype) as DatasetService;
    const refreshStartedAt = "2026-08-10T03:00:00.000Z";
    const pending = internals(service).pendingIssueRefreshPlatforms(
      [
        {
          status: JobStatus.COMPLETED,
          createdAt: new Date("2026-08-10T02:59:59.000Z"),
          engine: { platform: "news" },
        },
        {
          status: JobStatus.COMPLETED,
          createdAt: new Date("2026-08-10T03:00:01.000Z"),
          engine: { platform: "twitter" },
        },
      ],
      ["twitter", "news"],
      undefined,
      refreshStartedAt,
    );

    expect(pending).toEqual(["news"]);
  });

  it("stops zero-result refills but still completes a fresh four-platform cycle", () => {
    const service = Object.create(DatasetService.prototype) as DatasetService;
    const state = internals(service);

    expect(state.canRefillIssueSources(6, 2, 0)).toBe(false);
    expect(state.canRefillIssueSources(6, 2, 2)).toBe(true);
    expect(state.canRefillIssueSources(12, 0, 2)).toBe(false);
  });

  it("excludes failed and completed jobs from an older refresh cycle", () => {
    const service = Object.create(DatasetService.prototype) as DatasetService;
    const jobs = [
      { id: "old-instagram", createdAt: new Date("2026-08-10T01:00:00.000Z") },
      { id: "new-instagram", createdAt: new Date("2026-08-10T02:00:01.000Z") },
    ];

    expect(internals(service).issueSourceCycleJobs(jobs, "2026-08-10T02:00:00.000Z")).toEqual([
      jobs[1],
    ]);
  });

  it("shows only the newest persisted analysis for a repeated Search Issue keyword", () => {
    const service = Object.create(DatasetService.prototype) as DatasetService;
    const items = [
      {
        id: "mbg-new",
        title: "Issue: MBG",
        datasetFilter: { kind: "issue", issueKeyword: "MBG" },
      },
      {
        id: "mbg-old",
        title: "Issue: mbg",
        datasetFilter: { kind: "issue", issueKeyword: " mbg " },
      },
      {
        id: "tni",
        title: "Issue: TNI",
        datasetFilter: { kind: "issue", issueKeyword: "TNI" },
      },
    ];

    expect(
      internals(service)
        .uniqueIssuesByKeyword(items)
        .map((item) => item.id),
    ).toEqual(["mbg-new", "tni"]);
  });

  it("waits for source dispatch and cancels active jobs before deleting the analysis", async () => {
    let releaseDispatch!: () => void;
    const pendingDispatch = new Promise<void>((resolve) => {
      releaseDispatch = resolve;
    });
    const prisma = {
      datasetAnalysis: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const engines = { cancel: jest.fn().mockResolvedValue({ cancelled: true }) };
    const service = new DatasetService(prisma as never, engines as never, {} as never, {} as never);
    const issue = jest.spyOn(service, "issue").mockResolvedValue({
      sourceJobs: [
        { id: "source-job", platform: "instagram", status: "running", errorMessage: null },
      ],
      commentJobs: [
        { id: "comment-job", platform: "tiktok", status: "queued", errorMessage: null },
      ],
    } as never);
    const internals = service as unknown as {
      issueSourceDispatches: Map<string, Promise<void>>;
    };
    internals.issueSourceDispatches.set("analysis-1", pendingDispatch);

    const removal = service.removeIssue("workspace-1", "user-1", "analysis-1");
    await Promise.resolve();

    expect(issue).not.toHaveBeenCalled();
    expect(prisma.datasetAnalysis.deleteMany).not.toHaveBeenCalled();

    releaseDispatch();
    await expect(removal).resolves.toEqual({
      id: "analysis-1",
      deleted: true,
      cancelledJobs: 2,
    });
    expect(engines.cancel).toHaveBeenCalledTimes(2);
    expect(prisma.datasetAnalysis.deleteMany).toHaveBeenCalledWith({
      where: { id: "analysis-1", workspaceId: "workspace-1" },
    });
  });
});
