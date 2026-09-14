import { Injectable } from "@nestjs/common";
import { JobStatus, Prisma, RuntimeStatus } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

interface DashboardHourlyPostCount {
  platform: string;
  hour: number;
  records: number;
}

interface DashboardHourlyJobCount {
  platform: string;
  hour: number;
  jobs: number;
  failures: number;
}

@Injectable()
export class DashboardRepository {
  constructor(private readonly prisma: PrismaService) {}

  async summary(workspaceId: string) {
    const rollingWindowStart = this.startOfRollingWindowJakarta(30);
    const [
      datasetPosts,
      officialPosts,
      snapshots,
      comments,
      keywords,
      activeCollectorJobs,
      activeRuntimes,
      completedCollectorJobs,
      failedCollectorJobs,
      platformCounts,
      topicCounts,
      keywordCounts,
      sourcePosts,
      hourlyPostCounts,
      hourlyJobCounts,
      recentPosts,
      activity,
    ] = await Promise.all([
      this.prisma.datasetPost.count({ where: { workspaceId, archivedAt: null } }),
      this.prisma.datasetPost.count({ where: { workspaceId, archivedAt: null, official: true } }),
      this.prisma.datasetSnapshot.count({
        where: { post: { workspaceId, archivedAt: null } },
      }),
      this.prisma.datasetComment.count({
        where: { post: { workspaceId, archivedAt: null } },
      }),
      this.prisma.datasetKeyword.count({ where: { workspaceId, active: true } }),
      this.prisma.engineJob.count({
        where: {
          workspaceId,
          // "Collector berjalan" is runtime telemetry, not queue depth. Counting
          // QUEUED/RETRYING jobs here made a single serialized schedule look like
          // many collectors were executing at once (for example, five pending
          // comment jobs plus the current one).
          status: JobStatus.RUNNING,
        },
      }),
      this.prisma.runtime.count({
        where: {
          workspaceId,
          status: { in: [RuntimeStatus.ONLINE, RuntimeStatus.BUSY, RuntimeStatus.IDLE] },
        },
      }),
      this.prisma.engineJob.count({
        where: { workspaceId, status: JobStatus.COMPLETED },
      }),
      this.prisma.engineJob.count({
        where: { workspaceId, status: JobStatus.FAILED },
      }),
      this.prisma.datasetPost.groupBy({
        by: ["platform"],
        where: { workspaceId, archivedAt: null },
        orderBy: { platform: "asc" },
        _count: { _all: true },
      }),
      this.prisma.masterTopic.findMany({
        where: { workspaceId, active: true },
        orderBy: [{ priority: "desc" }, { name: "asc" }],
        take: 12,
        include: { _count: { select: { posts: true } } },
      }),
      this.prisma.datasetKeyword.findMany({
        where: { workspaceId, active: true },
        orderBy: [{ resultCount: "desc" }, { priority: "desc" }, { keyword: "asc" }],
        take: 16,
        include: {
          masterTopic: { select: { id: true, name: true, category: true } },
          _count: { select: { posts: true } },
        },
      }),
      this.prisma.datasetPost.findMany({
        where: { workspaceId, archivedAt: null },
        orderBy: [{ likeCount: "desc" }, { commentCount: "desc" }, { createdAt: "desc" }],
        take: 400,
        select: {
          platform: true,
          authorUsername: true,
          authorDisplayName: true,
          likeCount: true,
          commentCount: true,
          viewCount: true,
          shareCount: true,
        },
      }),
      this.hourlyPostCounts(workspaceId, rollingWindowStart),
      this.hourlyJobCounts(workspaceId, rollingWindowStart),
      this.prisma.datasetPost.findMany({
        where: { workspaceId, archivedAt: null },
        orderBy: [{ postedAt: "desc" }, { createdAt: "desc" }],
        take: 20,
        select: {
          id: true,
          platform: true,
          text: true,
          authorDisplayName: true,
          authorUsername: true,
          postedAt: true,
          createdAt: true,
          aiTopic: true,
          likeCount: true,
          commentCount: true,
          viewCount: true,
          shareCount: true,
          masterTopic: { select: { name: true, category: true } },
        },
      }),
      this.prisma.auditLog.findMany({
        where: { workspaceId },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          id: true,
          action: true,
          resource: true,
          resourceId: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      datasetPosts,
      officialPosts,
      snapshots,
      comments,
      keywords,
      activeCollectorJobs,
      activeRuntimes,
      completedCollectorJobs,
      failedCollectorJobs,
      platformCounts,
      topicCounts,
      keywordCounts,
      sourcePosts,
      hourlyPostCounts,
      hourlyJobCounts,
      recentPosts,
      activity,
    };
  }

  private hourlyPostCounts(workspaceId: string, since: Date) {
    return this.prisma.$queryRaw<DashboardHourlyPostCount[]>(Prisma.sql`
      SELECT
        "platform",
        FLOOR(
          EXTRACT(
            HOUR FROM ((COALESCE("postedAt", "createdAt") AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Jakarta')
          ) / 4
        )::int AS "hour",
        COUNT(*)::int AS "records"
      FROM "DatasetPost"
      WHERE
        "workspaceId" = ${workspaceId}
        AND "archivedAt" IS NULL
        AND (
          "postedAt" >= ${since}
          OR ("postedAt" IS NULL AND "createdAt" >= ${since})
        )
      GROUP BY "platform", "hour"
    `);
  }

  private hourlyJobCounts(workspaceId: string, since: Date) {
    return this.prisma.$queryRaw<DashboardHourlyJobCount[]>(Prisma.sql`
      SELECT
        engine."platform",
        FLOOR(
          EXTRACT(
            HOUR FROM ((job."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Jakarta')
          ) / 4
        )::int AS "hour",
        COUNT(*)::int AS "jobs",
        COUNT(*) FILTER (WHERE job."status"::text = 'FAILED')::int AS "failures"
      FROM "EngineJob" AS job
      INNER JOIN "Engine" AS engine ON engine."id" = job."engineId"
      WHERE job."workspaceId" = ${workspaceId} AND job."createdAt" >= ${since}
      GROUP BY engine."platform", "hour"
    `);
  }

  private startOfRollingWindowJakarta(days: number) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const year = Number(parts.find((part) => part.type === "year")?.value);
    const month = Number(parts.find((part) => part.type === "month")?.value);
    const day = Number(parts.find((part) => part.type === "day")?.value);
    const startOfToday = new Date(Date.UTC(year, month - 1, day, -7, 0, 0, 0));
    startOfToday.setUTCDate(startOfToday.getUTCDate() - Math.max(0, days - 1));
    return startOfToday;
  }
}
