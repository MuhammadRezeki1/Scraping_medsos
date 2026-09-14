import { Injectable } from "@nestjs/common";
import { DashboardRepository } from "./dashboard.repository";

type DashboardPlatform = "instagram" | "tiktok" | "twitter" | "news";
const PLATFORM_ORDER: DashboardPlatform[] = ["instagram", "tiktok", "twitter", "news"];
const HOUR_BUCKETS = ["00:00", "04:00", "08:00", "12:00", "16:00", "20:00"] as const;
const DASHBOARD_SUMMARY_CACHE_MS = 15_000;
type DashboardSummary = Awaited<ReturnType<DashboardRepository["summary"]>>;

@Injectable()
export class DashboardService {
  private readonly summaryCache = new Map<string, { expiresAt: number; data: DashboardSummary }>();
  private readonly summaryInFlight = new Map<string, Promise<DashboardSummary>>();

  constructor(private readonly repository: DashboardRepository) {}

  async overview(workspaceId: string) {
    const data = await this.loadSummary(workspaceId);
    const totalCollectorJobs = data.completedCollectorJobs + data.failedCollectorJobs;
    const collectorSuccessRate =
      totalCollectorJobs === 0
        ? 0
        : Math.round((data.completedCollectorJobs / totalCollectorJobs) * 100);
    const officialRate =
      data.datasetPosts === 0 ? 0 : Math.round((data.officialPosts / data.datasetPosts) * 100);

    const platformCounts = new Map(
      data.platformCounts.map((item) => [
        item.platform,
        (item._count as { _all?: number } | undefined)?._all ?? 0,
      ]),
    );
    const sourceStats = this.sourceStats(data.sourcePosts);
    const recent = data.recentPosts.map((post) => ({
      id: post.id,
      platform: post.platform,
      title: post.text.slice(0, 120),
      source: post.authorDisplayName ?? post.authorUsername ?? post.platform,
      authorUsername: post.authorUsername,
      postedAt: post.postedAt?.toISOString() ?? post.createdAt.toISOString(),
      topic: post.masterTopic
        ? `${post.masterTopic.category} / ${post.masterTopic.name}`
        : post.aiTopic,
      engagement: {
        likes: Number(post.likeCount),
        comments: Number(post.commentCount),
        views: Number(post.viewCount),
        shares: Number(post.shareCount),
      },
    }));

    return {
      summary: {
        totalInvestigations: data.datasetPosts,
        investigationsChange: 0,
        activeRuntimes: data.activeCollectorJobs,
        runtimesChange: 0,
        activeBrowsers: data.comments,
        browsersChange: 0,
        successRate: officialRate,
        successRateChange: 0,
      },
      dataset: {
        totals: {
          posts: data.datasetPosts,
          officialPosts: data.officialPosts,
          snapshots: data.snapshots,
          comments: data.comments,
          keywords: data.keywords,
          activeJobs: data.activeCollectorJobs,
          officialRate,
          collectorSuccessRate,
          activeRuntimes: data.activeRuntimes,
        },
        platforms: PLATFORM_ORDER.map((platform) => ({
          platform,
          count: platformCounts.get(platform) ?? 0,
        })),
        hourly: this.hourlyTelemetry(data.hourlyPostCounts, data.hourlyJobCounts),
        topics: data.topicCounts.map((topic) => ({
          id: topic.id,
          name: topic.name,
          category: topic.category,
          priority: topic.priority,
          trending: topic.trending,
          posts: topic._count.posts,
        })),
        keywords: data.keywordCounts.map((keyword) => ({
          id: keyword.id,
          keyword: keyword.keyword,
          masterTopicId: keyword.masterTopic.id,
          masterTopicName: keyword.masterTopic.name,
          category: keyword.masterTopic.category,
          priority: keyword.priority,
          posts: keyword._count.posts,
        })),
        sources: sourceStats,
        recent,
      },
      activity: data.activity.map((event) => ({
        id: event.id,
        type: this.activityType(event.resource),
        title: event.action,
        description: `${event.resource}${event.resourceId ? ` ${event.resourceId}` : ""}`,
        timestamp: event.createdAt.toISOString(),
        status: "info" as const,
      })),
    };
  }

  private loadSummary(workspaceId: string): Promise<DashboardSummary> {
    const cached = this.summaryCache.get(workspaceId);
    if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.data);

    const activeRequest = this.summaryInFlight.get(workspaceId);
    if (activeRequest) return activeRequest;

    const request = this.repository
      .summary(workspaceId)
      .then((data) => {
        this.summaryCache.set(workspaceId, {
          expiresAt: Date.now() + DASHBOARD_SUMMARY_CACHE_MS,
          data,
        });
        return data;
      })
      .finally(() => {
        this.summaryInFlight.delete(workspaceId);
      });
    this.summaryInFlight.set(workspaceId, request);
    return request;
  }

  private activityType(resource: string) {
    const allowed = ["investigation", "runtime", "engine", "browser", "report"] as const;
    return allowed.find((type) => resource.toLowerCase().includes(type)) ?? "investigation";
  }

  private sourceStats(
    posts: Array<{
      platform: string;
      authorUsername: string | null;
      authorDisplayName: string | null;
      likeCount: bigint;
      commentCount: bigint;
      viewCount: bigint;
      shareCount: bigint;
    }>,
  ) {
    const map = new Map<
      string,
      {
        source: string;
        displayName: string;
        platform: string;
        posts: number;
        likes: number;
        comments: number;
        views: number;
        shares: number;
      }
    >();
    for (const post of posts) {
      const source = post.authorUsername ?? post.authorDisplayName ?? post.platform;
      const key = `${post.platform}:${source.toLowerCase()}`;
      const current = map.get(key) ?? {
        source,
        displayName: post.authorDisplayName ?? source,
        platform: post.platform,
        posts: 0,
        likes: 0,
        comments: 0,
        views: 0,
        shares: 0,
      };
      current.posts += 1;
      current.likes += Number(post.likeCount);
      current.comments += Number(post.commentCount);
      current.views += Number(post.viewCount);
      current.shares += Number(post.shareCount);
      map.set(key, current);
    }
    return [...map.values()]
      .sort(
        (a, b) =>
          b.posts - a.posts || b.comments - a.comments || b.likes - a.likes || b.views - a.views,
      )
      .slice(0, 16);
  }

  private hourlyTelemetry(
    posts: Array<{ platform: string; hour: number; records: number }>,
    jobs: Array<{ platform: string; hour: number; jobs: number; failures: number }>,
  ) {
    const hourly = new Map<
      DashboardPlatform,
      Map<string, { label: string; records: number; jobs: number; failures: number }>
    >();
    for (const platform of PLATFORM_ORDER) {
      hourly.set(
        platform,
        new Map(HOUR_BUCKETS.map((label) => [label, { label, records: 0, jobs: 0, failures: 0 }])),
      );
    }

    for (const post of posts) {
      const platform = this.normalizePlatform(post.platform);
      if (!platform) continue;
      const bucket = hourly.get(platform)?.get(this.hourBucketLabel(post.hour));
      if (bucket) bucket.records += this.nonNegativeInteger(post.records);
    }

    for (const job of jobs) {
      const platform = this.normalizePlatform(job.platform);
      if (!platform) continue;
      const bucket = hourly.get(platform)?.get(this.hourBucketLabel(job.hour));
      if (!bucket) continue;
      bucket.jobs += this.nonNegativeInteger(job.jobs);
      bucket.failures += this.nonNegativeInteger(job.failures);
    }

    return PLATFORM_ORDER.map((platform) => ({
      platform,
      points: [...(hourly.get(platform)?.values() ?? [])],
    }));
  }

  private hourBucketLabel(value: number) {
    const hour = Math.min(23, this.nonNegativeInteger(value));
    return `${String(Math.floor(hour / 4) * 4).padStart(2, "0")}:00`;
  }

  private nonNegativeInteger(value: number) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
  }

  private normalizePlatform(value: string): DashboardPlatform | null {
    const normalized = value.toLowerCase();
    if (normalized.includes("insta")) return "instagram";
    if (normalized.includes("tik")) return "tiktok";
    if (normalized.includes("twit") || normalized === "x") return "twitter";
    if (normalized.includes("news")) return "news";
    return PLATFORM_ORDER.includes(normalized as DashboardPlatform)
      ? (normalized as DashboardPlatform)
      : null;
  }
}
