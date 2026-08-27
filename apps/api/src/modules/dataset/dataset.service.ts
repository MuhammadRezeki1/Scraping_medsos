import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  DatasetAnalysisStatus,
  DatasetKeywordStatus,
  InvestigationStatus,
  JobStatus,
  Prisma,
} from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { AuditService } from "../audit/audit.service";
import { EngineService } from "../engine/engine.service";
import { ThumbnailCacheService } from "../media/thumbnail-cache.service";
import { ReportAiService } from "../report/report-ai.service";
import { ReportService } from "../report/report.service";
import { FINAL_TOP_COMMENT_LIMIT, selectComments } from "../report/comment-selection";
import type {
  CreateDatasetAnalysisDto,
  CreateDatasetKeywordDto,
  DatasetPostsQueryDto,
  ScrapeDatasetCommentsDto,
  UpdateDatasetKeywordDto,
} from "./dto/dataset.dto";
import {
  DAILY_PRIORITY_KEYWORDS,
  DAILY_PRIORITY_TOPICS,
  deterministicExpansions,
  MASTER_TOPICS,
  slugifyTopic,
} from "./master-topics";
import { OFFICIAL_MEDIA_SOURCES, type OfficialMediaSource } from "./media-sources";
import { fallbackMasterTopicName, matchMasterTopic } from "./topic-classifier";
import { classifyEngineFailure } from "../engine/engine-failure";
import { engineResultRecords } from "../engine/engine-result-normalizer";
import {
  adaptiveHarvestDecision,
  crawlOperationKey,
  datasetKeywordCooldownRemaining,
  DATASET_MANUAL_COLLECTION_POOL,
  effectivePriority,
  harvestRequestForRound,
  incrementalWatermark,
  initialBackfillDateKeys,
  jakartaDateKey,
  shiftDateKey,
  type DatasetCrawlMode,
  type DatasetCrawlStopReason,
  type DatasetHarvestRound,
} from "./dataset-crawl-policy";
import {
  DATASET_KEYWORD_PLATFORMS,
  DATASET_KEYWORD_FETCH_LIMIT,
  DATASET_KEYWORD_TARGET_PER_PLATFORM,
  datasetKeywordId,
  datasetCycleDay,
  datasetKeywordProgress,
  type DatasetKeywordPlatform,
  type DatasetKeywordPlatformProgress,
  emptyKeywordProgress,
  isKeywordCycleComplete,
  keywordProgressTotal,
  nextDatasetCycleAt,
} from "./dataset-keyword-progress";
import { latestUniqueDatasetPosts } from "./dataset-post-deduplication";

const PLATFORMS = DATASET_KEYWORD_PLATFORMS;
const COLLECTOR_SETTING_KEY = "dataset-collector";
const COLLECTOR_SCOPE_SETTING_KEY = "dataset-collector-scope";
const PRIORITY_KEYWORDS_SETTING_KEY = "dataset-priority-keywords";
const SESSION_RECOVERY_SETTING_PREFIX = "dataset-session-recovery:";
const AUTOMATIC_COLLECTOR_PRIORITY_MAX = 3;
const TRANSIENT_CRAWL_RETRY_COOLDOWN_MS = 30 * 60 * 1000;
const RATE_LIMIT_COOLDOWN_MS = 60 * 60 * 1000;
const SESSION_PROBE_INTERVAL_MS = 60 * 1000;
const DATASET_SOCIAL_SESSION_CONCURRENCY = 5;
const DATASET_CONCEPT_ALIASES = new Map<string, string[]>([
  ["demonstrasi", ["demonstrasi", "demo"]],
  ["demo", ["demo", "demonstrasi"]],
  ["karhutla", ["karhutla", "kebakaran hutan dan lahan", "kebakaran hutan", "kebakaran lahan"]],
  [
    "riau",
    [
      "riau",
      "pekanbaru",
      "kampar",
      "pelalawan",
      "dumai",
      "siak",
      "bengkalis",
      "rokan hilir",
      "rokan hulu",
      "indragiri hilir",
      "indragiri hulu",
      "kuantan singingi",
      "kepulauan meranti",
    ],
  ],
]);
const RIAU_CONFLICTING_CONTEXTS = [
  "kalimantan",
  "sumatera selatan",
  "sumatra selatan",
  "sumsel",
  "jambi",
  "aceh",
  "papua",
  "lampung",
  "kalsel",
  "kalbar",
  "kalteng",
  "kaltim",
  "sulawesi",
  "kepulauan riau",
  "kepri",
  "batam",
];
const ACTIVE_ENGINE_JOB_STATUSES: JobStatus[] = [
  JobStatus.CREATED,
  JobStatus.QUEUED,
  JobStatus.RUNNING,
  JobStatus.RETRYING,
];
type DatasetPlatform = DatasetKeywordPlatform;
type AnalysisStep = "summary" | "entity" | "sentiment" | "trend" | "network" | "final";
type EngagementMetric = "likes" | "comments" | "views" | "shares";

interface AnalysisDatasetStep {
  total?: number;
  availableTotal?: number;
  postIds?: string[];
  platforms?: Array<{ platform: string; count: number }>;
  sourceStatus?: "ready" | "collecting" | "partial" | "empty" | "failed";
  targetPosts?: number;
  commentJobIds?: string[];
  commentPostIds?: string[];
  commentsStatus?: "idle" | "collecting" | "ready" | "failed";
  generatedAt?: string;
}

interface AnalysisStepJob {
  id: string;
  workspaceId: string;
  analysisId: string;
  step: AnalysisStep;
  status: "PROCESSING" | "COMPLETED" | "FAILED";
  startedAt: string;
  finishedAt: string | null;
  errorMessage: string | null;
}

interface DatasetCrawlTask {
  platform: DatasetPlatform;
  mode: DatasetCrawlMode;
  dateFrom: string;
  dateTo: string;
  cycle: string;
  operationKey: string;
  round: number;
  requested: number;
  priority: number;
  watermark: Date | null;
}

interface DatasetCrawlLifecycleState {
  lifecycle: "BOOTSTRAPPING" | "ACTIVE";
  scheduleUrgent: boolean;
  requestedAt: string | null;
  bootstrapCompletedAt: string | null;
  manualCycle?: string | null;
  manualDateFrom?: string | null;
  manualDateTo?: string | null;
}

type DatasetTaskResolution =
  | { status: "READY"; task: DatasetCrawlTask }
  | { status: "COMPLETE"; stopReason: DatasetCrawlStopReason }
  | { status: "BUSY" };

interface DatasetPlatformIssue {
  platform: DatasetPlatform;
  code: "SESSION_REQUIRED" | "RATE_LIMIT";
  message: string;
  blockedAt: string;
  retryAt: string | null;
  dateFrom: string | null;
  dateTo: string | null;
}

@Injectable()
export class DatasetService {
  private readonly logger = new Logger(DatasetService.name);
  private readonly seedPromises = new Map<string, Promise<void>>();
  private readonly analysisStepJobs = new Map<string, AnalysisStepJob>();
  private readonly sessionProbeAt = new Map<string, number>();
  private readonly sessionRecoveryScanAt = new Map<string, number>();
  private readonly keywordAliasReconciliationAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly engines: EngineService,
    private readonly ai: ReportAiService,
    private readonly reports: ReportService,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly thumbnails?: ThumbnailCacheService,
  ) {}

  async seedWorkspace(workspaceId: string): Promise<void> {
    const existing = this.seedPromises.get(workspaceId);
    if (existing) return existing;
    const seed = this.seedWorkspaceRecords(workspaceId);
    this.seedPromises.set(workspaceId, seed);
    try {
      await seed;
    } catch (error) {
      this.seedPromises.delete(workspaceId);
      throw error;
    }
  }

  private async seedWorkspaceRecords(workspaceId: string): Promise<void> {
    for (const definition of MASTER_TOPICS) {
      const normalized = definition.name.toLowerCase();
      const trending = DAILY_PRIORITY_TOPICS.has(normalized);
      const topic = await this.prisma.masterTopic.upsert({
        where: {
          workspaceId_slug: { workspaceId, slug: slugifyTopic(definition.name) },
        },
        create: {
          workspaceId,
          category: definition.category,
          name: definition.name,
          slug: slugifyTopic(definition.name),
          priority: trending ? 5 : 3,
          trending,
        },
        update: {
          category: definition.category,
          priority: trending ? 5 : 3,
          trending,
        },
      });
      for (const keyword of deterministicExpansions(definition.name)) {
        const dailyPriority = DAILY_PRIORITY_KEYWORDS.some(
          (item) =>
            item.masterTopic.toLowerCase() === normalized &&
            item.keyword.toLowerCase() === keyword.toLowerCase(),
        );
        await this.prisma.datasetKeyword.upsert({
          where: {
            workspaceId_masterTopicId_normalizedKeyword: {
              workspaceId,
              masterTopicId: topic.id,
              normalizedKeyword: keyword.toLowerCase(),
            },
          },
          create: {
            workspaceId,
            masterTopicId: topic.id,
            keyword,
            normalizedKeyword: keyword.toLowerCase(),
            priority: dailyPriority ? 5 : 3,
            nextCrawlAt: new Date(),
          },
          // Taxonomy synchronization must never override an operator pause or
          // revive a soft-deleted keyword.
          update: { keyword, priority: dailyPriority ? 5 : 3 },
        });
      }
    }
  }

  async overview(workspaceId: string) {
    await this.archiveExpired(workspaceId);
    const [posts, snapshots, comments, keywords, platformCounts, recent] =
      await this.prisma.$transaction([
        this.prisma.datasetPost.count({
          where: { workspaceId, archivedAt: null },
        }),
        this.prisma.datasetSnapshot.count({
          where: { post: { workspaceId, archivedAt: null } },
        }),
        this.prisma.datasetComment.count({
          where: { post: { workspaceId, archivedAt: null } },
        }),
        this.prisma.datasetKeyword.count({
          where: { workspaceId, deletedAt: null, active: true },
        }),
        this.prisma.datasetPost.groupBy({
          by: ["platform"],
          where: { workspaceId, archivedAt: null },
          orderBy: { platform: "asc" },
          _count: { _all: true },
        }),
        this.prisma.datasetPost.findMany({
          where: { workspaceId, archivedAt: null },
          orderBy: [{ postedAt: "desc" }, { createdAt: "desc" }],
          take: 8,
          include: { masterTopic: { select: { id: true, name: true, category: true } } },
        }),
      ]);
    const [collectorState, collectorScope, activeCollectorJobs] = await Promise.all([
      this.collectorState(workspaceId),
      this.collectorScope(workspaceId),
      this.activeCollectorJobs(workspaceId),
    ]);
    const running = activeCollectorJobs.length;
    return this.serializable({
      totals: { posts, snapshots, comments, keywords, running },
      platforms: PLATFORMS.map((platform) => ({
        platform,
        count:
          (
            platformCounts.find((item) => item.platform === platform)?._count as
              { _all: number } | undefined
          )?._all ?? 0,
      })),
      recent,
      collector: {
        enabled: process.env.DATASET_COLLECTOR_ENABLED !== "false",
        paused: collectorState.paused,
        scope: collectorScope,
        priorityActive: !collectorState.paused && collectorScope === "priority",
        draining: collectorState.paused && running > 0,
        batchSize: DATASET_KEYWORD_TARGET_PER_PLATFORM,
        mode: "rotating",
      },
    });
  }

  async savedPostsOverview(workspaceId: string) {
    const platformCounts = await this.prisma.datasetPost.groupBy({
      by: ["platform"],
      where: { workspaceId, archivedAt: null, permanent: true },
      orderBy: { platform: "asc" },
      _count: { _all: true },
    });
    const platforms = PLATFORMS.map((platform) => ({
      platform,
      count:
        (
          platformCounts.find((item) => item.platform === platform)?._count as
            { _all: number } | undefined
        )?._all ?? 0,
    }));
    return {
      total: platforms.reduce((sum, item) => sum + item.count, 0),
      platforms,
    };
  }

  async topics(workspaceId: string) {
    await this.seedWorkspace(workspaceId);
    const items = await this.prisma.masterTopic.findMany({
      where: { workspaceId },
      include: { _count: { select: { keywords: true, posts: true } } },
      orderBy: [{ trending: "desc" }, { priority: "desc" }, { category: "asc" }, { name: "asc" }],
    });
    return { items };
  }

  async backfillMasterTopics(workspaceId: string, limit = 500) {
    const [topics, posts] = await Promise.all([
      this.prisma.masterTopic.findMany({
        where: { workspaceId, active: true },
        select: {
          id: true,
          name: true,
          category: true,
          priority: true,
          trending: true,
        },
      }),
      this.prisma.datasetPost.findMany({
        where: {
          workspaceId,
          archivedAt: null,
          masterTopicId: null,
        },
        select: { id: true, text: true },
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
    ]);
    let mapped = 0;
    for (const post of posts) {
      const match = matchMasterTopic(post.text, topics);
      if (!match) continue;
      await this.prisma.datasetPost.update({
        where: { id: post.id },
        data: {
          masterTopicId: match.topic.id,
          aiTopic: `${match.topic.category} / ${match.topic.name}`,
          aiConfidence: 0.72,
        },
      });
      mapped += 1;
    }
    return { checked: posts.length, mapped };
  }

  async keywords(
    workspaceId: string,
    query: { page?: number; limit?: number; scope?: "priority" | "all" } = {},
  ) {
    await this.seedWorkspace(workspaceId);
    await this.reconcileKeywordAliases(workspaceId);
    const operationalPriority =
      query.scope === "priority" ? await this.ensureOperationalPriorityKeywords(workspaceId) : [];
    const priorityIds = operationalPriority.map((item) => item.id);
    const priorityRank = new Map(
      operationalPriority.map((item, index) => [
        canonicalDatasetKeywordIdentity(item.keyword),
        index,
      ]),
    );
    const page = this.positiveInteger(query.page, 1, 10_000);
    const limit = this.positiveInteger(query.limit, 20, 100);
    const where: Prisma.DatasetKeywordWhereInput = {
      workspaceId,
      deletedAt: null,
      ...(query.scope === "priority" ? { id: { in: priorityIds } } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.datasetKeyword.findMany({
        where,
        include: { masterTopic: { select: { name: true, category: true, trending: true } } },
        orderBy: [{ status: "asc" }, { priority: "desc" }, { nextCrawlAt: "asc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.datasetKeyword.count({ where }),
    ]);
    const jobs = await this.keywordProgressJobs(
      workspaceId,
      [JobStatus.COMPLETED, ...ACTIVE_ENGINE_JOB_STATUSES],
      items.map((item) => item.id),
    );
    const latestCycleByKeyword = new Map<string, { cycle: string; relevanceMode: string | null }>();
    const configuredModeByKeyword = new Map(
      items.flatMap((item) =>
        item.relevanceMode === "strict" || item.relevanceMode === "broad"
          ? [[item.id, item.relevanceMode] as const]
          : [],
      ),
    );
    for (const job of jobs) {
      const keywordId = datasetKeywordId(job.input);
      if (!keywordId || latestCycleByKeyword.has(keywordId)) continue;
      const params = this.record(this.record(job.input).params);
      latestCycleByKeyword.set(keywordId, {
        cycle: typeof params.dataset_cycle_day === "string" ? params.dataset_cycle_day : "legacy",
        relevanceMode:
          params.relevance_mode === "strict" || params.relevance_mode === "broad"
            ? params.relevance_mode
            : null,
      });
    }
    const latestCycleJobs = jobs.filter((job) => {
      const keywordId = datasetKeywordId(job.input);
      if (!keywordId) return false;
      const params = this.record(this.record(job.input).params);
      const cycle =
        typeof params.dataset_cycle_day === "string" ? params.dataset_cycle_day : "legacy";
      const latest = latestCycleByKeyword.get(keywordId);
      const relevanceMode =
        params.relevance_mode === "strict" || params.relevance_mode === "broad"
          ? params.relevance_mode
          : null;
      const configuredMode = configuredModeByKeyword.get(keywordId);
      if (configuredMode && relevanceMode !== configuredMode) return false;
      return latest?.cycle === cycle && latest.relevanceMode === relevanceMode;
    });
    const cycleProgressByKeyword = this.progressByKeyword(latestCycleJobs);
    const storedProgressByKeyword = new Map<string, DatasetKeywordPlatformProgress>();
    const datasetPostCompatibility = this.prisma as unknown as {
      datasetPost?: {
        findMany?: PrismaService["datasetPost"]["findMany"];
      };
    };
    const storedPosts =
      items.length > 0 && datasetPostCompatibility.datasetPost?.findMany
        ? await this.prisma.datasetPost.findMany({
            where: {
              workspaceId,
              archivedAt: null,
              keywordId: { in: items.map((item) => item.id) },
            },
            select: {
              keywordId: true,
              platform: true,
              externalId: true,
              sourceUrl: true,
              normalizedUrl: true,
              duplicateOfId: true,
              updatedAt: true,
              likeCount: true,
              commentCount: true,
              viewCount: true,
              shareCount: true,
            },
          })
        : [];
    const storedByKeyword = new Map<string, typeof storedPosts>();
    for (const post of storedPosts) {
      if (!post.keywordId) continue;
      const current = storedByKeyword.get(post.keywordId) ?? [];
      current.push(post);
      storedByKeyword.set(post.keywordId, current);
    }
    for (const [keywordId, posts] of storedByKeyword) {
      const progress = emptyKeywordProgress();
      for (const post of latestUniqueDatasetPosts(posts)) {
        if (PLATFORMS.includes(post.platform as DatasetPlatform)) {
          progress[post.platform as DatasetPlatform] += 1;
        }
      }
      storedProgressByKeyword.set(keywordId, progress);
    }
    const completedKeywordIds = this.completedKeywordIds(latestCycleJobs);
    const activeJobByKeyword = new Map<
      string,
      { status: JobStatus; platform: DatasetKeywordPlatform }
    >();
    for (const job of jobs) {
      if (!ACTIVE_ENGINE_JOB_STATUSES.includes(job.status)) continue;
      const keywordId = datasetKeywordId(job.input);
      if (!keywordId || activeJobByKeyword.has(keywordId)) continue;
      activeJobByKeyword.set(keywordId, {
        status: job.status,
        platform: job.engine.platform as DatasetKeywordPlatform,
      });
    }
    const platformIssuesByKeyword = await this.keywordPlatformIssues(
      workspaceId,
      items.map((item) => item.id),
    );
    const orderedItems =
      query.scope === "priority"
        ? [...items].sort(
            (left, right) =>
              (priorityRank.get(canonicalDatasetKeywordIdentity(left.keyword)) ??
                Number.MAX_SAFE_INTEGER) -
              (priorityRank.get(canonicalDatasetKeywordIdentity(right.keyword)) ??
                Number.MAX_SAFE_INTEGER),
          )
        : items;
    return {
      items: orderedItems.map((item) => {
        const cycleProgress = cycleProgressByKeyword.get(item.id) ?? emptyKeywordProgress();
        const platformProgress = storedProgressByKeyword.get(item.id) ?? cycleProgress;
        const complete = completedKeywordIds.has(item.id);
        const activeJob = activeJobByKeyword.get(item.id) ?? null;
        const status = !item.active
          ? DatasetKeywordStatus.PAUSED
          : activeJob?.status === JobStatus.RUNNING
            ? DatasetKeywordStatus.RUNNING
            : activeJob?.status === JobStatus.RETRYING
              ? DatasetKeywordStatus.RETRY
              : activeJob
                ? DatasetKeywordStatus.WAITING
                : complete
                  ? DatasetKeywordStatus.COMPLETED
                  : item.status === DatasetKeywordStatus.RUNNING ||
                      item.status === DatasetKeywordStatus.COMPLETED
                    ? DatasetKeywordStatus.WAITING
                    : item.status;
        return {
          ...item,
          relevanceMode:
            item.relevanceMode === "strict" || item.relevanceMode === "broad"
              ? item.relevanceMode
              : latestCycleByKeyword.get(item.id)?.relevanceMode === "strict"
                ? "strict"
                : "broad",
          status,
          activeJob,
          resultCount: keywordProgressTotal(platformProgress),
          platformProgress,
          cycleProgress,
          platformIssues: platformIssuesByKeyword.get(item.id) ?? [],
          targetPerPlatform: DATASET_KEYWORD_TARGET_PER_PLATFORM,
          totalTarget: DATASET_KEYWORD_TARGET_PER_PLATFORM * DATASET_KEYWORD_PLATFORMS.length,
        };
      }),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async posts(workspaceId: string, query: DatasetPostsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 24;
    const where = this.datasetPostWhere(workspaceId, query);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.datasetPost.findMany({
        where,
        include: {
          masterTopic: { select: { id: true, name: true, category: true } },
          keyword: { select: { id: true, keyword: true } },
          _count: { select: { snapshots: true, comments: true } },
        },
        orderBy: this.postOrderBy(query.sortBy),
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.datasetPost.count({ where }),
    ]);
    const hydratedItems = await Promise.all(
      items.map(async (item) => ({
        ...item,
        thumbnailUrl: await this.resolveStoredThumbnail(workspaceId, item),
      })),
    );
    return this.serializable({ items: hydratedItems, total, page, limit });
  }

  async commentsList(workspaceId: string, query: DatasetPostsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 24;
    const postQuery = { ...query };
    delete postQuery.search;
    const postWhere = this.datasetPostWhere(workspaceId, postQuery);
    const where: Prisma.DatasetCommentWhereInput = {
      post: postWhere,
      ...(query.search
        ? {
            OR: [
              { text: { contains: query.search, mode: "insensitive" } },
              { authorUsername: { contains: query.search, mode: "insensitive" } },
              { authorDisplayName: { contains: query.search, mode: "insensitive" } },
              { post: { ...postWhere, text: { contains: query.search, mode: "insensitive" } } },
            ],
          }
        : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.datasetComment.findMany({
        where,
        include: {
          post: {
            select: {
              id: true,
              platform: true,
              text: true,
              sourceUrl: true,
              thumbnailUrl: true,
              authorUsername: true,
              authorDisplayName: true,
              postedAt: true,
            },
          },
        },
        orderBy: [{ postedAt: "desc" }, { likeCount: "desc" }, { createdAt: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.datasetComment.count({ where }),
    ]);
    return this.serializable({ items, total, page, limit });
  }

  async exportDataset(workspaceId: string, query: DatasetPostsQueryDto) {
    const keyword =
      query.keywordId && query.keywordId.trim()
        ? await this.prisma.datasetKeyword.findFirst({
            where: { id: query.keywordId, workspaceId, deletedAt: null },
            include: { masterTopic: { select: { id: true, name: true, category: true } } },
          })
        : null;
    if (query.keywordId && !keyword) throw new NotFoundException("Keyword tidak ditemukan");

    const where = this.datasetPostWhere(workspaceId, query);
    const posts = await this.prisma.datasetPost.findMany({
      where,
      include: {
        masterTopic: { select: { id: true, name: true, category: true } },
        keyword: { select: { id: true, keyword: true } },
        snapshots: { orderBy: { capturedAt: "desc" } },
        comments: {
          orderBy: [
            { likeCount: "desc" },
            { replyCount: "desc" },
            { postedAt: "desc" },
            { externalId: "asc" },
          ],
        },
      },
      orderBy: this.postOrderBy(query.sortBy),
    });
    const hydratedPosts = await Promise.all(
      posts.map(async (item) => ({
        ...item,
        thumbnailUrl: await this.resolveStoredThumbnail(workspaceId, item),
      })),
    );
    const comments = hydratedPosts.flatMap((post) =>
      post.comments.map((comment) => ({
        ...comment,
        post: {
          id: post.id,
          platform: post.platform,
          sourceUrl: post.sourceUrl,
          text: post.text,
          authorUsername: post.authorUsername,
          authorDisplayName: post.authorDisplayName,
          postedAt: post.postedAt,
        },
      })),
    );
    const snapshots = hydratedPosts.flatMap((post) =>
      post.snapshots.map((snapshot) => ({ ...snapshot, datasetPostId: post.id })),
    );

    return this.serializable({
      schemaVersion: 1,
      source: "dataset_center",
      exportedAt: new Date().toISOString(),
      filter: {
        keywordId: query.keywordId ?? null,
        keyword: keyword?.keyword ?? query.search?.trim() ?? null,
        platform: query.platform ?? null,
        topicId: query.topicId ?? null,
        category: query.category ?? null,
        permanent: query.permanent ?? null,
        search: query.search?.trim() ?? null,
        range: query.range ?? "30d",
        from: query.from ?? null,
        to: query.to ?? null,
        sortBy: query.sortBy ?? null,
      },
      keyword,
      totals: {
        posts: hydratedPosts.length,
        comments: comments.length,
        snapshots: snapshots.length,
        platforms: this.countPlatforms(hydratedPosts),
      },
      posts: hydratedPosts,
      comments,
      snapshots,
    });
  }

  async post(workspaceId: string, id: string) {
    const item = await this.prisma.datasetPost.findFirst({
      where: { id, workspaceId },
      include: {
        masterTopic: true,
        keyword: true,
        snapshots: { orderBy: { capturedAt: "desc" }, take: 100 },
        comments: {
          where: { likeCount: { gt: 0 } },
          orderBy: [
            { likeCount: "desc" },
            { replyCount: "desc" },
            { postedAt: "desc" },
            { externalId: "asc" },
          ],
          take: FINAL_TOP_COMMENT_LIMIT,
        },
      },
    });
    if (!item) throw new NotFoundException("Dataset post tidak ditemukan");
    return this.serializable({
      ...item,
      thumbnailUrl: await this.resolveStoredThumbnail(workspaceId, item),
    });
  }

  async setPermanent(workspaceId: string, id: string, permanent: boolean) {
    const result = await this.prisma.datasetPost.updateMany({
      where: { id, workspaceId },
      data: { permanent, ...(permanent ? { archivedAt: null } : {}) },
    });
    if (result.count === 0) throw new NotFoundException("Dataset post tidak ditemukan");
    return { id, permanent };
  }

  async archivePost(workspaceId: string, id: string) {
    const result = await this.prisma.datasetPost.updateMany({
      where: { id, workspaceId, archivedAt: null },
      data: { archivedAt: new Date(), permanent: false },
    });
    if (result.count === 0) throw new NotFoundException("Dataset post tidak ditemukan");
    return { id, archived: true };
  }

  async postAnalysis(workspaceId: string, postId: string) {
    await this.post(workspaceId, postId);
    const analyses = await this.prisma.datasetAnalysis.findMany({
      where: {
        workspaceId,
        datasetFilter: { path: ["postId"], equals: postId },
      },
      include: { masterTopic: { select: { name: true, category: true } } },
      orderBy: { updatedAt: "desc" },
      take: 20,
    });
    const analysis = analyses[0];
    if (!analysis) return null;

    const step = this.record(analysis.datasetStep) as AnalysisDatasetStep;
    const commentJobs = await this.engineJobs(step.commentJobIds ?? []);
    const comments = await this.prisma.datasetComment.count({
      where: { datasetPostId: postId },
    });
    const terminal =
      commentJobs.length > 0 &&
      commentJobs.every((job) =>
        ([JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED] as JobStatus[]).includes(
          job.status,
        ),
      );
    let nextStep = step;
    if (terminal) {
      nextStep = {
        ...step,
        commentsStatus:
          comments > 0 || commentJobs.some((job) => job.status === JobStatus.COMPLETED)
            ? "ready"
            : "failed",
      };
      await this.prisma.datasetAnalysis.update({
        where: { id: analysis.id },
        data: { datasetStep: this.json(nextStep) },
      });
    }

    return this.serializable({
      ...analysis,
      datasetStep: nextStep,
      history: analyses.map((item) =>
        item.id === analysis.id ? { ...item, datasetStep: nextStep } : item,
      ),
      commentJobs: commentJobs.map((job) => ({
        id: job.id,
        status: job.status.toLowerCase(),
        errorMessage: job.errorMessage,
      })),
    });
  }

  async createPostAnalysis(workspaceId: string, userId: string, postId: string, restart = false) {
    const existing = await this.postAnalysis(workspaceId, postId);
    if (existing && !restart) return existing;
    const post = await this.prisma.datasetPost.findFirst({
      where: { id: postId, workspaceId, archivedAt: null },
      select: {
        id: true,
        platform: true,
        sourceUrl: true,
        authorUsername: true,
        authorDisplayName: true,
        masterTopicId: true,
      },
    });
    if (!post) throw new NotFoundException("Dataset post tidak ditemukan");
    const title = `Analisis postingan ${
      post.authorDisplayName || post.authorUsername || post.platform
    }`;
    await this.prisma.datasetAnalysis.create({
      data: {
        workspaceId,
        createdBy: userId,
        masterTopicId: post.masterTopicId,
        title,
        datasetFilter: this.json({
          kind: "post",
          postId: post.id,
          platform: post.platform,
          sourceUrl: post.sourceUrl,
        }),
        datasetStep: this.json({
          total: 1,
          postIds: [post.id],
          platforms: [{ platform: post.platform, count: 1 }],
          sourceStatus: "ready",
          targetPosts: 1,
          commentsStatus: "idle",
          generatedAt: new Date().toISOString(),
        } satisfies AnalysisDatasetStep),
      },
    });
    return this.postAnalysis(workspaceId, postId);
  }

  async createKeyword(workspaceId: string, userId: string, input: CreateDatasetKeywordDto) {
    await this.reconcileKeywordAliases(workspaceId);
    const keyword = displayDatasetKeyword(input.keyword);
    if (keyword.length < 2) throw new BadRequestException("Keyword minimal 2 karakter");
    const topic = await this.prisma.masterTopic.findFirst({
      where: { id: input.masterTopicId, workspaceId, active: true },
      select: { id: true },
    });
    if (!topic) throw new NotFoundException("Master topic aktif tidak ditemukan");
    const setting = await this.priorityKeywordIds(workspaceId);
    const normalizedKeyword = canonicalDatasetKeywordIdentity(keyword);
    const created = await this.prisma.datasetKeyword.upsert({
      where: {
        workspaceId_masterTopicId_normalizedKeyword: {
          workspaceId,
          masterTopicId: topic.id,
          normalizedKeyword,
        },
      },
      create: {
        workspaceId,
        masterTopicId: topic.id,
        keyword,
        normalizedKeyword,
        relevanceMode: input.relevanceMode,
        priority: input.priority ?? 5,
        active: true,
        status: DatasetKeywordStatus.WAITING,
        nextCrawlAt: new Date(),
      },
      update: {
        keyword,
        relevanceMode: input.relevanceMode,
        priority: input.priority ?? 5,
        active: true,
        status: DatasetKeywordStatus.WAITING,
        pausedAt: null,
        pausedBy: null,
        pauseReason: null,
        deletedAt: null,
        deletedBy: null,
        nextCrawlAt: new Date(),
        errorMessage: null,
      },
      include: { masterTopic: { select: { name: true, category: true, trending: true } } },
    });
    await this.savePriorityKeywordIds(workspaceId, [...setting, created.id]);
    await this.audit?.record({
      workspaceId,
      userId,
      action: "dataset.keyword.create",
      resource: "dataset-keyword",
      resourceId: created.id,
      metadata: {
        keyword: created.keyword,
        priority: created.priority,
        relevanceMode: created.relevanceMode,
      },
    });
    return { ...created, queued: true };
  }

  async updateKeyword(
    workspaceId: string,
    id: string,
    input: UpdateDatasetKeywordDto,
    userId: string,
  ) {
    await this.reconcileKeywordAliases(workspaceId);
    const current = await this.prisma.datasetKeyword.findFirst({
      where: { id, workspaceId, deletedAt: null },
    });
    if (!current) throw new NotFoundException("Keyword tidak ditemukan");
    const keyword = input.keyword ? displayDatasetKeyword(input.keyword) : undefined;
    if (input.keyword !== undefined && (!keyword || keyword.length < 2)) {
      throw new BadRequestException("Keyword minimal 2 karakter");
    }
    if (input.masterTopicId) {
      const topic = await this.prisma.masterTopic.findFirst({
        where: { id: input.masterTopicId, workspaceId, active: true },
      });
      if (!topic) throw new NotFoundException("Master topic aktif tidak ditemukan");
    }
    const nextMasterTopicId = input.masterTopicId ?? current.masterTopicId;
    const nextNormalizedKeyword = keyword
      ? canonicalDatasetKeywordIdentity(keyword)
      : current.normalizedKeyword;
    const duplicate = await this.prisma.datasetKeyword.findFirst({
      where: {
        workspaceId,
        masterTopicId: nextMasterTopicId,
        normalizedKeyword: nextNormalizedKeyword,
        deletedAt: null,
        NOT: { id },
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException("Keyword sudah ada pada master topic tersebut");
    }
    if (keyword || input.masterTopicId || input.relevanceMode !== undefined) {
      const activeJob = await this.prisma.engineJob.findFirst({
        where: {
          workspaceId,
          status: { in: ACTIVE_ENGINE_JOB_STATUSES },
          input: { path: ["params", "dataset_keyword_id"], equals: id },
        },
        select: { id: true },
      });
      if (activeJob) {
        throw new ConflictException(
          "Jeda keyword sebelum mengubah nama, master topic, atau filter sumber",
        );
      }
    }
    const data: Prisma.DatasetKeywordUpdateInput = {
      ...(keyword ? { keyword, normalizedKeyword: canonicalDatasetKeywordIdentity(keyword) } : {}),
      ...(input.masterTopicId ? { masterTopicId: input.masterTopicId } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.relevanceMode !== undefined ? { relevanceMode: input.relevanceMode } : {}),
    };
    let updated = current;
    if (Object.keys(data).length > 0) {
      try {
        updated = await this.prisma.datasetKeyword.update({ where: { id }, data });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw new ConflictException("Keyword sudah ada pada master topic tersebut");
        }
        throw error;
      }
      await this.audit?.record({
        workspaceId,
        userId,
        action: "dataset.keyword.update",
        resource: "dataset-keyword",
        resourceId: id,
        metadata: {
          before: {
            keyword: current.keyword,
            priority: current.priority,
            active: current.active,
            relevanceMode: current.relevanceMode,
          },
          after: {
            keyword: updated.keyword,
            priority: updated.priority,
            active: updated.active,
            relevanceMode: updated.relevanceMode,
          },
        },
      });
    }
    if (input.active === false) return this.pauseKeyword(workspaceId, userId, id);
    if (input.active === true) return this.resumeKeyword(workspaceId, userId, id);
    return updated;
  }

  async pauseKeyword(workspaceId: string, userId: string, id: string) {
    const keyword = await this.prisma.datasetKeyword.findFirst({
      where: { id, workspaceId, deletedAt: null },
    });
    if (!keyword) throw new NotFoundException("Keyword tidak ditemukan");
    const pausedAt = new Date();
    const paused = await this.prisma.datasetKeyword.update({
      where: { id },
      data: {
        active: false,
        status: DatasetKeywordStatus.PAUSED,
        pausedAt,
        pausedBy: userId,
        pauseReason: "operator",
        nextCrawlAt: null,
      },
    });
    // Read active jobs after persisting the pause so a concurrent dispatcher
    // observes inactive state before we cancel anything it already created.
    const activeJobs = await this.keywordActiveJobs(workspaceId, id);
    await Promise.allSettled(
      activeJobs.map((job) =>
        this.engines.cancel(workspaceId, userId, job.engine.platform, job.id, undefined, {
          force: true,
        }),
      ),
    );
    await this.audit?.record({
      workspaceId,
      userId,
      action: "dataset.keyword.pause",
      resource: "dataset-keyword",
      resourceId: id,
      metadata: { keyword: keyword.keyword, cancelledJobs: activeJobs.length },
    });
    return { ...paused, cancelledJobs: activeJobs.length };
  }

  async resumeKeyword(workspaceId: string, userId: string, id: string) {
    const keyword = await this.prisma.datasetKeyword.findFirst({
      where: { id, workspaceId, deletedAt: null },
    });
    if (!keyword) throw new NotFoundException("Keyword tidak ditemukan");
    if ((await this.keywordActiveJobs(workspaceId, id)).length > 0) {
      throw new ConflictException("Keyword masih memiliki job aktif dan belum dapat dilanjutkan");
    }
    const resumed = await this.prisma.datasetKeyword.update({
      where: { id },
      data: {
        active: true,
        status: DatasetKeywordStatus.WAITING,
        pausedAt: null,
        pausedBy: null,
        pauseReason: null,
        retryCount: 0,
        errorMessage: null,
        nextCrawlAt: new Date(),
      },
    });
    await this.audit?.record({
      workspaceId,
      userId,
      action: "dataset.keyword.resume",
      resource: "dataset-keyword",
      resourceId: id,
      metadata: { keyword: keyword.keyword },
    });
    return resumed;
  }

  async startKeyword(workspaceId: string, userId: string, id: string) {
    const keyword = await this.prisma.datasetKeyword.findFirst({
      where: { id, workspaceId, deletedAt: null },
    });
    if (!keyword) throw new NotFoundException("Keyword tidak ditemukan");
    if ((await this.keywordActiveJobs(workspaceId, id)).length > 0) {
      throw new ConflictException("Keyword masih memiliki job aktif");
    }
    const state = await this.keywordCrawlLifecycleState(workspaceId, id);
    const today = jakartaDateKey();
    await this.saveKeywordCrawlLifecycleState(workspaceId, id, {
      ...state,
      scheduleUrgent: true,
      requestedAt: new Date().toISOString(),
      manualCycle: `manual-${today}-${Date.now().toString(36)}`,
      manualDateFrom: shiftDateKey(today, -1),
      manualDateTo: today,
    });
    await this.prisma.datasetKeyword.update({
      where: { id },
      data: {
        active: true,
        status: DatasetKeywordStatus.WAITING,
        pausedAt: null,
        pausedBy: null,
        pauseReason: null,
        retryCount: 0,
        errorMessage: null,
        nextCrawlAt: new Date(),
      },
    });
    const dispatched: Array<Awaited<ReturnType<DatasetService["runKeyword"]>>> = [];
    const failures: Array<{ platform: DatasetKeywordPlatform; message: string }> = [];
    for (const platform of DATASET_KEYWORD_PLATFORMS) {
      try {
        dispatched.push(
          await this.runKeyword(workspaceId, userId, id, {
            forceNewCycle: true,
            platform,
            allowConcurrent: true,
          }),
        );
      } catch (error) {
        failures.push({
          platform,
          message: error instanceof Error ? error.message : "Collector dispatch gagal",
        });
      }
    }
    if (dispatched.length === 0) {
      throw new ServiceUnavailableException(
        failures.map((failure) => `${failure.platform}: ${failure.message}`).join("; "),
      );
    }
    await this.audit?.record({
      workspaceId,
      userId,
      action: "dataset.keyword.start",
      resource: "dataset-keyword",
      resourceId: id,
      metadata: {
        keyword: keyword.keyword,
        restartedCycle: true,
        parallelPlatforms: dispatched.map((item) => item.platform),
        failures,
      },
    });
    return {
      keywordId: id,
      parallel: true,
      sessionConcurrency: DATASET_SOCIAL_SESSION_CONCURRENCY,
      dispatched,
      failures,
    };
  }

  async deleteKeyword(workspaceId: string, userId: string, id: string) {
    const keyword = await this.prisma.datasetKeyword.findFirst({
      where: { id, workspaceId, deletedAt: null },
    });
    if (!keyword) throw new NotFoundException("Keyword tidak ditemukan");
    await this.prisma.datasetKeyword.update({
      where: { id },
      data: {
        active: false,
        status: DatasetKeywordStatus.CANCELLED,
        deletedAt: new Date(),
        deletedBy: userId,
        pausedAt: null,
        pausedBy: null,
        pauseReason: null,
        nextCrawlAt: null,
      },
    });
    const activeJobs = await this.keywordActiveJobs(workspaceId, id);
    await Promise.allSettled(
      activeJobs.map((job) =>
        this.engines.cancel(workspaceId, userId, job.engine.platform, job.id, undefined, {
          force: true,
        }),
      ),
    );
    await this.savePriorityKeywordIds(
      workspaceId,
      (await this.priorityKeywordIds(workspaceId)).filter((keywordId) => keywordId !== id),
    );
    await this.audit?.record({
      workspaceId,
      userId,
      action: "dataset.keyword.delete",
      resource: "dataset-keyword",
      resourceId: id,
      metadata: { keyword: keyword.keyword, cancelledJobs: activeJobs.length },
    });
    return { id, deleted: true, cancelledJobs: activeJobs.length };
  }

  async expandTopic(workspaceId: string, topicId: string) {
    const topic = await this.prisma.masterTopic.findFirst({ where: { id: topicId, workspaceId } });
    if (!topic) throw new NotFoundException("Master topic tidak ditemukan");
    const recommendation = await this.ai.recommendSearchTerms({
      url: `sios://master-topic/${topic.slug}`,
      title: topic.name,
      description: `Master topic ${topic.category}: ${topic.name}`,
      content: `Kembangkan istilah pencarian OSINT Indonesia untuk topik ${topic.name}.`,
    });
    const candidates = [
      ...deterministicExpansions(topic.name),
      ...recommendation.queries,
      ...Object.values(recommendation.platformQueries).flat(),
    ]
      .map((value) => value.replace(/\s+-filter:retweets.*$/i, "").trim())
      .filter((value) => value.length >= 2 && value.length <= 160);
    let created = 0;
    for (const keyword of [...new Set(candidates)]) {
      const result = await this.prisma.datasetKeyword.upsert({
        where: {
          workspaceId_masterTopicId_normalizedKeyword: {
            workspaceId,
            masterTopicId: topic.id,
            normalizedKeyword: keyword.toLowerCase(),
          },
        },
        create: {
          workspaceId,
          masterTopicId: topic.id,
          keyword,
          normalizedKeyword: keyword.toLowerCase(),
          priority: topic.priority,
          nextCrawlAt: new Date(),
        },
        update: {},
      });
      if (result.createdAt.getTime() === result.updatedAt.getTime()) created += 1;
    }
    return { topic, created, totalCandidates: candidates.length, recommendation };
  }

  async prioritizeScheduleDemand(
    workspaceId: string,
    userId: string,
    configuration: unknown,
  ): Promise<{ keywordIds: string[]; dispatched: boolean }> {
    const requested = this.scheduleKeywordValues(configuration);
    if (requested.length === 0) return { keywordIds: [], dispatched: false };

    const operational = await this.ensureOperationalPriorityKeywords(workspaceId);
    const requestedSet = new Set(requested.map(canonicalDatasetKeywordIdentity));
    const keywords = operational.filter((keyword) =>
      requestedSet.has(canonicalDatasetKeywordIdentity(keyword.keyword)),
    );
    const now = new Date();
    for (const keyword of keywords) {
      const state = await this.keywordCrawlLifecycleState(workspaceId, keyword.id);
      await this.saveKeywordCrawlLifecycleState(workspaceId, keyword.id, {
        ...state,
        scheduleUrgent: true,
        requestedAt: now.toISOString(),
      });
      await this.prisma.datasetKeyword.updateMany({
        where: {
          id: keyword.id,
          workspaceId,
          active: true,
          pausedAt: null,
          deletedAt: null,
        },
        data: {
          priority: 5,
          status: DatasetKeywordStatus.WAITING,
          nextCrawlAt: now,
          errorMessage: null,
        },
      });
    }

    if ((await this.activeCollectorJobCount(workspaceId)) > 0) {
      return { keywordIds: keywords.map((keyword) => keyword.id), dispatched: false };
    }
    for (const keyword of keywords) {
      const task = await this.planKeywordCrawlTask(workspaceId, keyword);
      if (!task) continue;
      await this.runKeyword(workspaceId, userId, keyword.id, { task });
      return { keywordIds: keywords.map((item) => item.id), dispatched: true };
    }
    return { keywordIds: keywords.map((keyword) => keyword.id), dispatched: false };
  }

  async prepareScheduleDataset(
    workspaceId: string,
    userId: string,
    configuration: unknown,
    maximumWaitMs = 8 * 60 * 1000,
  ): Promise<void> {
    const demand = await this.prioritizeScheduleDemand(workspaceId, userId, configuration);
    if (demand.keywordIds.length === 0) return;
    const deadline = Date.now() + Math.max(1_000, maximumWaitMs);
    const keywords = await this.prisma.datasetKeyword.findMany({
      where: { workspaceId, id: { in: demand.keywordIds }, active: true, deletedAt: null },
      include: { masterTopic: true },
      orderBy: { createdAt: "asc" },
    });

    for (const keyword of keywords) {
      let dispatchFailures = 0;
      while (Date.now() < deadline) {
        const active = await this.prisma.engineJob.findFirst({
          where: {
            workspaceId,
            status: { in: ACTIVE_ENGINE_JOB_STATUSES },
            input: { path: ["params", "dataset_keyword_id"], equals: keyword.id },
          },
          select: { id: true },
        });
        if (active) {
          await this.delay(1_000);
          continue;
        }
        const task = await this.planKeywordCrawlTask(workspaceId, keyword);
        if (
          !task ||
          !["TODAY_INITIAL", "TODAY_INCREMENTAL", "SCHEDULE_REFRESH"].includes(task.mode)
        ) {
          break;
        }
        try {
          await this.runKeyword(workspaceId, userId, keyword.id, { task });
          dispatchFailures = 0;
        } catch (error) {
          dispatchFailures += 1;
          this.logger.warn(
            `Schedule Dataset refresh ${keyword.keyword}/${task.platform} belum dapat didispatch: ${
              error instanceof Error ? error.message : "unknown error"
            }`,
          );
          if (dispatchFailures >= PLATFORMS.length) break;
          await this.delay(1_000);
        }
      }
    }
  }

  async runKeyword(
    workspaceId: string,
    userId: string,
    keywordId: string,
    options: {
      forceNewCycle?: boolean;
      platform?: DatasetPlatform;
      task?: DatasetCrawlTask;
      allowConcurrent?: boolean;
    } = {},
  ) {
    const keyword = await this.prisma.datasetKeyword.findFirst({
      where: {
        id: keywordId,
        workspaceId,
        active: true,
        pausedAt: null,
        deletedAt: null,
      },
      include: { masterTopic: true },
    });
    if (!keyword) throw new NotFoundException("Keyword aktif tidak ditemukan");
    const collectionSpec = await this.operationalKeywordCollectionSpec(
      workspaceId,
      keyword.normalizedKeyword,
      keyword.relevanceMode,
    );
    const activeJob = await this.prisma.engineJob.findFirst({
      where: {
        workspaceId,
        status: { in: ACTIVE_ENGINE_JOB_STATUSES },
        input: { path: ["params", "dataset_keyword_id"], equals: keyword.id },
      },
      select: { id: true },
    });
    if (activeJob && options.allowConcurrent !== true) {
      throw new ConflictException("Keyword masih memiliki job aktif");
    }
    const manualPlatform =
      options.platform ?? this.rotatedDatasetPlatforms(keyword.platformCursor)[0]!;
    const plannedTask =
      options.task ??
      (options.forceNewCycle === true || options.platform
        ? await this.defaultKeywordCrawlTask(workspaceId, keyword, manualPlatform, {
            forceNewCycle: options.forceNewCycle === true,
          })
        : await this.planKeywordCrawlTask(workspaceId, keyword));
    if (!plannedTask) throw new ConflictException("Keyword sudah mutakhir untuk siklus ini");
    const platform = plannedTask.platform;
    const cycleDay = plannedTask.cycle;
    const investigation = await this.collectorInvestigation(workspaceId, userId);
    const nextCrawlAt = new Date(Date.now() + 15_000);
    const claimed = await this.prisma.datasetKeyword.updateMany({
      where: {
        id: keyword.id,
        workspaceId,
        active: true,
        pausedAt: null,
        deletedAt: null,
        status: {
          in: [
            DatasetKeywordStatus.WAITING,
            DatasetKeywordStatus.RETRY,
            DatasetKeywordStatus.COMPLETED,
            ...(options.allowConcurrent === true ? [DatasetKeywordStatus.RUNNING] : []),
          ],
        },
      },
      data: {
        status: DatasetKeywordStatus.RUNNING,
        platformCursor: { increment: 1 },
        crawlCount: { increment: 1 },
        lastCrawlAt: new Date(),
        nextCrawlAt,
        errorMessage: null,
      },
    });
    if (claimed.count === 0) {
      throw new ConflictException("Keyword sudah diklaim worker lain, dijeda, atau dihapus");
    }
    try {
      const compactHashtag = this.collectorCompactHashtag(keyword.keyword);
      const useCompactHashtag =
        collectionSpec.relevanceMode === "strict" &&
        Boolean(compactHashtag) &&
        (platform === "instagram" || platform === "tiktok");
      const actor =
        platform === "twitter"
          ? "twitter_search_tweets"
          : useCompactHashtag
            ? "hashtag_search"
            : "keyword_search";
      const searchTerms = this.collectorSearchTerms(keyword.keyword);
      const params: Record<string, unknown> = {
        keyword: keyword.keyword,
        search_scope: collectionSpec.relevanceMode,
        relevance_mode: collectionSpec.relevanceMode,
        preserve_unfiltered: true,
        lookback_days: Math.max(
          1,
          Math.round(
            (new Date(`${plannedTask.dateTo}T00:00:00.000Z`).getTime() -
              new Date(`${plannedTask.dateFrom}T00:00:00.000Z`).getTime()) /
              86_400_000,
          ) + 1,
        ),
        days: Math.max(
          1,
          Math.round(
            (new Date(`${plannedTask.dateTo}T00:00:00.000Z`).getTime() -
              new Date(`${plannedTask.dateFrom}T00:00:00.000Z`).getTime()) /
              86_400_000,
          ) + 1,
        ),
        date_from: plannedTask.dateFrom,
        date_to: plannedTask.dateTo,
        dataset_cycle_day: cycleDay,
        dataset_operation_key: plannedTask.operationKey,
        dataset_keyword: keyword.keyword,
        dataset_platform: platform,
        crawl_mode: plannedTask.mode,
        harvest_round: plannedTask.round,
        harvest_budget: plannedTask.requested,
        ...(plannedTask.watermark ? { watermark_from: plannedTask.watermark.toISOString() } : {}),
        required_term_groups: this.collectorRequiredTermGroups(keyword.keyword),
        excluded_terms: this.collectorExcludedTerms(keyword.keyword),
        dataset_context_terms: this.collectorContextTerms(keyword.keyword),
        dataset_conflicting_context_terms: this.collectorConflictingContextTerms(keyword.keyword),
        dataset_require_all_terms: collectionSpec.relevanceMode === "strict",
        expanded_terms: searchTerms,
        ...(platform === "news"
          ? {}
          : {
              session_concurrency: DATASET_SOCIAL_SESSION_CONCURRENCY,
              use_all_sessions: true,
            }),
        // Relevance and source ownership are separate concerns. Strict social
        // searches still collect public creators; the required term groups
        // enforce topic precision after discovery.
        media_only: platform === "news",
        dataset_keyword_id: keyword.id,
        master_topic_id: keyword.masterTopicId,
        master_topic: keyword.masterTopic.name,
        asre_requested_output: plannedTask.requested,
        asre_initial_pool_size: plannedTask.requested,
        asre_candidate_pool_limit: plannedTask.requested,
        asre_candidate_pool_round: plannedTask.round,
        ...(collectionSpec.relevanceMode === "strict" && platform === "news"
          ? {
              official_media_domains: OFFICIAL_MEDIA_SOURCES.map((source) => source.newsDomain),
            }
          : {}),
      };
      if (platform === "twitter") {
        params.required_term_groups = this.twitterCollectorRequiredTermGroups(keyword.keyword);
        params.keyword = keyword.keyword;
        params.limit = plannedTask.requested;
        params.lang = "id";
        params.product = "Latest";
        params.since = plannedTask.dateFrom;
        params.until = shiftDateKey(plannedTask.dateTo, 1);
      } else if (platform === "news") {
        params.keyword = `"${keyword.keyword.replace(/"/g, " ").trim()}"`;
        params.max_articles = plannedTask.requested;
        params.fetch_full_text = false;
        params.use_playwright = false;
      } else {
        params.max_posts = plannedTask.requested;
        if (useCompactHashtag) {
          params.hashtag = compactHashtag;
          params.include_top = true;
          params.include_recent = true;
          params.recent_pages = Math.min(8, Math.max(2, Math.ceil(plannedTask.requested / 25)));
        }
        // Keep strict TikTok discovery bounded. Date and required-concept
        // validation still happen in the shared result normalizer.
        if (platform === "tiktok") {
          params.discovery_candidate_limit = plannedTask.requested;
        }
      }
      const job = await this.engines.crawl(workspaceId, userId, platform, {
        investigationId: investigation.id,
        actor,
        mode: "async",
        params,
        priority: plannedTask.priority,
      });
      this.logger.log(
        JSON.stringify({
          event: "dataset_crawl_dispatched",
          keywordId,
          keyword: keyword.keyword,
          platform,
          crawlMode: plannedTask.mode,
          dateFrom: plannedTask.dateFrom,
          dateTo: plannedTask.dateTo,
          priority: plannedTask.priority,
          batch: plannedTask.round,
          fetchedCount: 0,
          normalizedCount: 0,
          newUniqueCount: 0,
          duplicateCount: 0,
          storedCount: 0,
          lastWatermark: plannedTask.watermark?.toISOString() ?? null,
          newWatermark: null,
          durationMs: 0,
          stopReason: null,
        }),
      );
      return {
        keywordId,
        platform,
        maxPosts: plannedTask.requested,
        platformProgress: emptyKeywordProgress(),
        job,
      };
    } catch (error) {
      await this.prisma.datasetKeyword.updateMany({
        where: {
          id: keyword.id,
          workspaceId,
          active: true,
          pausedAt: null,
          deletedAt: null,
        },
        data: {
          status: DatasetKeywordStatus.RETRY,
          retryCount: { increment: 1 },
          errorMessage: error instanceof Error ? error.message : "Collector dispatch gagal",
          nextCrawlAt: new Date(Date.now() + 30 * 60 * 1000),
        },
      });
      throw error;
    }
  }

  async runAllKeywords(workspaceId: string, userId: string) {
    await this.setCollectorPaused(workspaceId, false);
    await this.setCollectorScope(workspaceId, "all");
    await this.seedWorkspace(workspaceId);
    const [keywords, jobs, activeJob] = await Promise.all([
      this.prisma.datasetKeyword.findMany({
        where: { workspaceId, active: true, pausedAt: null, deletedAt: null },
        select: { id: true },
      }),
      this.keywordProgressJobs(workspaceId, [JobStatus.COMPLETED], undefined, datasetCycleDay()),
      this.activeCollectorJobs(workspaceId),
    ]);
    const completedKeywordIds = this.completedKeywordIds(jobs);
    const completedIds = keywords
      .filter((keyword) => completedKeywordIds.has(keyword.id))
      .map((keyword) => keyword.id);
    const incompleteIds = keywords
      .filter((keyword) => !completedIds.includes(keyword.id))
      .map((keyword) => keyword.id);

    if (incompleteIds.length > 0) {
      await this.prisma.datasetKeyword.updateMany({
        where: { workspaceId, id: { in: incompleteIds } },
        data: {
          status: DatasetKeywordStatus.WAITING,
          nextCrawlAt: new Date(),
          errorMessage: null,
        },
      });
    }
    if (completedIds.length > 0) {
      await this.prisma.datasetKeyword.updateMany({
        where: { workspaceId, id: { in: completedIds } },
        data: {
          status: DatasetKeywordStatus.COMPLETED,
          nextCrawlAt: nextDatasetCycleAt(),
          errorMessage: null,
        },
      });
    }

    const dispatched = activeJob.length > 0 ? null : await this.runNextKeyword(workspaceId, userId);
    return {
      queued: incompleteIds.length,
      completed: completedIds.length,
      targetPerPlatform: DATASET_KEYWORD_TARGET_PER_PLATFORM,
      totalTarget: DATASET_KEYWORD_TARGET_PER_PLATFORM * DATASET_KEYWORD_PLATFORMS.length,
      dispatched,
    };
  }

  async runPriorityKeywords(workspaceId: string, userId: string) {
    await this.setCollectorPaused(workspaceId, false);
    await this.setCollectorScope(workspaceId, "priority");
    await this.seedWorkspace(workspaceId);
    const operationalPriority = await this.ensureOperationalPriorityKeywords(workspaceId);
    const priorityKeywordIds = operationalPriority.map((item) => item.id);
    const [keywords, jobs, activeJob] = await Promise.all([
      this.prisma.datasetKeyword.findMany({
        where: {
          workspaceId,
          active: true,
          pausedAt: null,
          deletedAt: null,
          id: { in: priorityKeywordIds },
        },
        select: { id: true },
      }),
      this.keywordProgressJobs(workspaceId, [JobStatus.COMPLETED], undefined, datasetCycleDay()),
      this.activeCollectorJobs(workspaceId),
    ]);
    const completedKeywordIds = this.completedKeywordIds(jobs);
    const completedIds = keywords
      .filter((keyword) => completedKeywordIds.has(keyword.id))
      .map((keyword) => keyword.id);
    const completedSet = new Set(completedIds);
    const incompleteIds = keywords
      .filter((keyword) => !completedSet.has(keyword.id))
      .map((keyword) => keyword.id);

    if (incompleteIds.length > 0) {
      await this.prisma.datasetKeyword.updateMany({
        where: { workspaceId, id: { in: incompleteIds } },
        data: {
          active: true,
          priority: 5,
          status: DatasetKeywordStatus.WAITING,
          nextCrawlAt: new Date(),
          errorMessage: null,
        },
      });
    }
    if (completedIds.length > 0) {
      await this.prisma.datasetKeyword.updateMany({
        where: { workspaceId, id: { in: completedIds } },
        data: {
          priority: 5,
          status: DatasetKeywordStatus.COMPLETED,
          nextCrawlAt: nextDatasetCycleAt(),
          errorMessage: null,
        },
      });
    }

    const dispatched = activeJob.length > 0 ? null : await this.runNextKeyword(workspaceId, userId);
    return {
      priorityKeywords: operationalPriority.map((item) => item.keyword),
      priorityMasterTopics: [...new Set(operationalPriority.map((item) => item.masterTopic.name))],
      queued: incompleteIds.length,
      completed: completedIds.length,
      targetPerPlatform: DATASET_KEYWORD_TARGET_PER_PLATFORM,
      fetchLimit: DATASET_KEYWORD_FETCH_LIMIT,
      totalTarget: DATASET_KEYWORD_TARGET_PER_PLATFORM * DATASET_KEYWORD_PLATFORMS.length,
      dispatched,
    };
  }

  async stopCollector(workspaceId: string) {
    await this.setCollectorPaused(workspaceId, true);
    const drainingJobs = await this.activeCollectorJobs(workspaceId);
    return {
      paused: true,
      draining: drainingJobs.length > 0,
      activeJobs: drainingJobs.map((job) => ({
        id: job.id,
        target: job.target,
        status: job.status,
      })),
      message:
        drainingJobs.length > 0
          ? "Collector berhenti setelah job aktif selesai dan hasilnya tersimpan"
          : "Collector sudah berhenti",
    };
  }

  private async activeCollectorJobs(workspaceId: string) {
    const activeJobs = await this.prisma.engineJob.findMany({
      where: {
        workspaceId,
        status: { in: ACTIVE_ENGINE_JOB_STATUSES },
      },
      select: {
        id: true,
        target: true,
        input: true,
        status: true,
        engine: { select: { platform: true } },
      },
    });
    return activeJobs.filter((job) => {
      const params = this.record(this.record(job.input).params);
      return (
        params.dataset_corpus === true ||
        (typeof params.dataset_keyword_id === "string" &&
          typeof params.dataset_analysis_id !== "string")
      );
    });
  }

  private keywordActiveJobs(workspaceId: string, keywordId: string) {
    return this.prisma.engineJob
      .findMany({
        where: {
          workspaceId,
          status: { in: ACTIVE_ENGINE_JOB_STATUSES },
          input: { path: ["params", "dataset_keyword_id"], equals: keywordId },
        },
        select: {
          id: true,
          input: true,
          engine: { select: { platform: true } },
        },
      })
      .then((jobs) =>
        jobs.filter((job) => {
          const params = this.record(this.record(job.input).params);
          return typeof params.dataset_analysis_id !== "string";
        }),
      );
  }

  async activeCollectorJobCount(workspaceId: string): Promise<number> {
    return (await this.activeCollectorJobs(workspaceId)).length;
  }

  async recoverStaleKeywordStatuses(workspaceId: string): Promise<number> {
    const configuredStaleMs = Number(process.env.DATASET_KEYWORD_STALE_MS ?? 15 * 60 * 1000);
    const staleMs =
      Number.isFinite(configuredStaleMs) && configuredStaleMs >= 60_000
        ? configuredStaleMs
        : 15 * 60 * 1000;
    const staleKeywords = await this.prisma.datasetKeyword.findMany({
      where: {
        workspaceId,
        active: true,
        pausedAt: null,
        deletedAt: null,
        OR: [
          {
            status: DatasetKeywordStatus.RUNNING,
            updatedAt: { lte: new Date(Date.now() - staleMs) },
          },
          {
            status: DatasetKeywordStatus.RETRY,
            nextCrawlAt: { lte: new Date() },
          },
        ],
      },
      select: { id: true, normalizedKeyword: true, relevanceMode: true },
    });
    if (staleKeywords.length === 0) return 0;

    const activeJobs = await this.prisma.engineJob.findMany({
      where: {
        workspaceId,
        status: {
          in: [JobStatus.CREATED, JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.RETRYING],
        },
      },
      select: { input: true },
    });
    const activeKeywordIds = new Set(
      activeJobs
        .map((job) => datasetKeywordId(job.input))
        .filter((id): id is string => Boolean(id)),
    );

    let recovered = 0;
    for (const keyword of staleKeywords) {
      if (activeKeywordIds.has(keyword.id)) continue;
      const collectionSpec = await this.operationalKeywordCollectionSpec(
        workspaceId,
        keyword.normalizedKeyword,
        keyword.relevanceMode,
      );
      const cycleDay = await this.keywordCycleKey(
        workspaceId,
        keyword.id,
        collectionSpec.relevanceMode,
      );
      const cycleState = await this.keywordCycleState(
        workspaceId,
        keyword.id,
        cycleDay,
        collectionSpec.relevanceMode,
      );
      const { progress, complete } = cycleState;
      const updated = await this.prisma.datasetKeyword.updateMany({
        where: {
          id: keyword.id,
          workspaceId,
          active: true,
          pausedAt: null,
          deletedAt: null,
          status: { in: [DatasetKeywordStatus.RUNNING, DatasetKeywordStatus.RETRY] },
        },
        data: {
          status: complete ? DatasetKeywordStatus.COMPLETED : DatasetKeywordStatus.WAITING,
          resultCount: keywordProgressTotal(progress),
          nextCrawlAt: complete ? nextDatasetCycleAt() : new Date(),
          errorMessage: null,
        },
      });
      recovered += updated.count;
    }
    return recovered;
  }

  private async preemptAutomaticCollectorJobs(workspaceId: string, userId: string) {
    const jobs = await this.activeCollectorJobs(workspaceId);
    for (const job of jobs) {
      await this.engines
        .cancel(workspaceId, userId, job.engine.platform, job.id)
        .catch(() => undefined);
    }
  }

  async collectorState(workspaceId: string): Promise<{ paused: boolean }> {
    const setting = await this.prisma.systemSetting.findUnique({
      where: {
        workspaceId_key: {
          workspaceId,
          key: COLLECTOR_SETTING_KEY,
        },
      },
      select: { value: true },
    });
    return {
      paused: this.record(setting?.value).paused === true,
    };
  }

  async collectorScope(workspaceId: string): Promise<"priority" | "all"> {
    const setting = await this.prisma.systemSetting.findUnique({
      where: {
        workspaceId_key: { workspaceId, key: COLLECTOR_SCOPE_SETTING_KEY },
      },
      select: { value: true },
    });
    // Master-topic derivatives stay stored for reference, but automatic work
    // is restricted to live Schedule Report keywords.
    void setting;
    return "priority";
  }

  async runNextKeyword(workspaceId: string, userId: string) {
    if ((await this.collectorState(workspaceId)).paused) return null;
    const operationalPriority = await this.ensureOperationalPriorityKeywords(workspaceId);
    const priorityKeywordIds = operationalPriority.map((item) => item.id);
    const candidates = await this.prisma.datasetKeyword.findMany({
      where: {
        workspaceId,
        active: true,
        pausedAt: null,
        deletedAt: null,
        id: { in: priorityKeywordIds },
        status: {
          in: [
            DatasetKeywordStatus.WAITING,
            DatasetKeywordStatus.RETRY,
            DatasetKeywordStatus.COMPLETED,
          ],
        },
        AND: [{ OR: [{ nextCrawlAt: null }, { nextCrawlAt: { lte: new Date() } }] }],
      },
      orderBy: [{ priority: "desc" }, { nextCrawlAt: "asc" }, { updatedAt: "asc" }],
    });
    const scored = await Promise.all(
      candidates.map(async (keyword) => {
        const state = await this.keywordCrawlLifecycleState(workspaceId, keyword.id);
        return {
          keyword,
          score: effectivePriority({
            basePriority: keyword.priority,
            lifecycle: state.lifecycle,
            scheduleUrgent: state.scheduleUrgent,
            dueAt: keyword.nextCrawlAt,
          }),
        };
      }),
    );
    scored.sort(
      (left, right) =>
        right.score - left.score ||
        (left.keyword.nextCrawlAt?.getTime() ?? 0) - (right.keyword.nextCrawlAt?.getTime() ?? 0) ||
        left.keyword.updatedAt.getTime() - right.keyword.updatedAt.getTime(),
    );
    for (const { keyword } of scored) {
      const task = await this.planKeywordCrawlTask(workspaceId, keyword);
      if (!task) continue;
      const cooldownRemaining = await this.interKeywordCooldownRemaining(
        workspaceId,
        keyword.id,
        priorityKeywordIds,
      );
      if (cooldownRemaining > 0) {
        this.logger.debug(
          `Dataset keyword cooldown ${Math.ceil(cooldownRemaining / 1000)}s sebelum ${keyword.keyword}`,
        );
        return null;
      }
      const dispatched = await this.runKeyword(workspaceId, userId, keyword.id, { task });
      return { keyword: keyword.keyword, ...dispatched };
    }
    return null;
  }

  private async interKeywordCooldownRemaining(
    workspaceId: string,
    nextKeywordId: string,
    keywordIds: string[],
  ): Promise<number> {
    const latest = await this.prisma.engineJob.findFirst({
      where: {
        workspaceId,
        finishedAt: { not: null },
        status: {
          in: [
            JobStatus.COMPLETED,
            JobStatus.PARTIAL_SUCCESS,
            JobStatus.FAILED,
            JobStatus.CANCELLED,
          ],
        },
        OR: keywordIds.map((keywordId) => ({
          input: { path: ["params", "dataset_keyword_id"], equals: keywordId },
        })),
      },
      select: { input: true, finishedAt: true },
      orderBy: { finishedAt: "desc" },
    });
    const configured = Number(process.env.DATASET_INTER_KEYWORD_COOLDOWN_MS ?? 30_000);
    const cooldownMs = Number.isFinite(configured)
      ? Math.min(5 * 60_000, Math.max(5_000, Math.trunc(configured)))
      : 30_000;
    return datasetKeywordCooldownRemaining({
      previousKeywordId: datasetKeywordId(latest?.input) ?? null,
      nextKeywordId,
      previousFinishedAt: latest?.finishedAt ?? null,
      cooldownMs,
    });
  }

  async reconcileKeywordAliases(workspaceId: string): Promise<number> {
    const compatibility = this.prisma as unknown as {
      $transaction?: PrismaService["$transaction"];
      datasetKeyword?: {
        findMany?: PrismaService["datasetKeyword"]["findMany"];
        update?: PrismaService["datasetKeyword"]["update"];
      };
      datasetPost?: {
        updateMany?: PrismaService["datasetPost"]["updateMany"];
        count?: PrismaService["datasetPost"]["count"];
      };
      engineJob?: { findMany?: PrismaService["engineJob"]["findMany"] };
    };
    if (
      !compatibility.$transaction ||
      !compatibility.datasetKeyword?.findMany ||
      !compatibility.datasetKeyword.update ||
      !compatibility.datasetPost?.updateMany ||
      !compatibility.datasetPost.count ||
      !compatibility.engineJob?.findMany
    ) {
      return 0;
    }
    const lastRunAt = this.keywordAliasReconciliationAt.get(workspaceId) ?? 0;
    if (Date.now() - lastRunAt < SESSION_PROBE_INTERVAL_MS) return 0;
    this.keywordAliasReconciliationAt.set(workspaceId, Date.now());

    const keywords = await this.prisma.datasetKeyword.findMany({
      where: { workspaceId, deletedAt: null },
      select: {
        id: true,
        masterTopicId: true,
        keyword: true,
        normalizedKeyword: true,
        relevanceMode: true,
        priority: true,
        platformCursor: true,
        crawlCount: true,
        createdAt: true,
      },
    });
    const groups = new Map<string, typeof keywords>();
    for (const keyword of keywords) {
      const identity = canonicalDatasetKeywordIdentity(keyword.keyword);
      if (!identity) continue;
      const current = groups.get(identity) ?? [];
      current.push(keyword);
      groups.set(identity, current);
    }
    const aliases = [...groups.entries()].filter(([, items]) => items.length > 1);
    if (aliases.length === 0) {
      this.keywordAliasReconciliationAt.set(workspaceId, Date.now());
      return 0;
    }

    const activeJobs = await this.prisma.engineJob.findMany({
      where: { workspaceId, status: { in: ACTIVE_ENGINE_JOB_STATUSES } },
      select: { input: true },
    });
    const activeKeywordIds = new Set(
      activeJobs
        .map((job) => datasetKeywordId(job.input))
        .filter((id): id is string => Boolean(id)),
    );
    const priorityIds = await this.priorityKeywordIds(workspaceId);
    const priorityReplacement = new Map<string, string>();
    let merged = 0;

    for (const [identity, items] of aliases) {
      if (items.some((item) => activeKeywordIds.has(item.id))) continue;
      const preferredLabel = preferredDatasetKeywordLabel(items.map((item) => item.keyword));
      const ordered = [...items].sort(
        (left, right) =>
          datasetKeywordLabelScore(right.keyword) - datasetKeywordLabelScore(left.keyword) ||
          left.createdAt.getTime() - right.createdAt.getTime(),
      );
      const canonical = ordered[0]!;
      const duplicates = ordered.slice(1);
      const duplicateIds = duplicates.map((item) => item.id);
      const totalStored = await this.prisma.$transaction(async (transaction) => {
        for (const duplicate of duplicates) {
          await transaction.datasetPost.updateMany({
            where: { workspaceId, keywordId: duplicate.id },
            data: { keywordId: canonical.id },
          });
          await transaction.datasetKeyword.update({
            where: { id: duplicate.id },
            data: {
              normalizedKeyword: `merged:${identity}:${duplicate.id}`,
              active: false,
              status: DatasetKeywordStatus.CANCELLED,
              deletedAt: new Date(),
              deletedBy: null,
              nextCrawlAt: null,
              errorMessage: `Digabung otomatis ke ${preferredLabel}`,
            },
          });
        }
        const stored = await transaction.datasetPost.count({
          where: { workspaceId, keywordId: canonical.id, archivedAt: null },
        });
        await transaction.datasetKeyword.update({
          where: { id: canonical.id },
          data: {
            keyword: preferredLabel,
            normalizedKeyword: identity,
            relevanceMode: items.some((item) => item.relevanceMode === "broad")
              ? "broad"
              : "strict",
            priority: Math.max(...items.map((item) => item.priority)),
            platformCursor: Math.max(...items.map((item) => item.platformCursor)),
            crawlCount: Math.max(...items.map((item) => item.crawlCount)),
            resultCount: stored,
            status: DatasetKeywordStatus.WAITING,
            active: true,
            nextCrawlAt: new Date(),
            errorMessage: null,
          },
        });
        return stored;
      });
      duplicateIds.forEach((id) => priorityReplacement.set(id, canonical.id));
      merged += duplicates.length;
      this.logger.log(
        JSON.stringify({
          event: "dataset_keyword_aliases_merged",
          workspaceId,
          canonicalKeywordId: canonical.id,
          mergedKeywordIds: duplicateIds,
          keyword: preferredLabel,
          storedPosts: totalStored,
        }),
      );
    }

    if (priorityReplacement.size > 0) {
      await this.savePriorityKeywordIds(
        workspaceId,
        priorityIds.map((id) => priorityReplacement.get(id) ?? id),
      );
    }
    return merged;
  }

  private async ensureOperationalPriorityKeywords(workspaceId: string) {
    const pinnedIds = await this.priorityKeywordIds(workspaceId);
    const schedulers = await this.prisma.scheduler.findMany({
      where: { workspaceId, deletedAt: null },
      select: { name: true, configuration: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
    });
    const pinned =
      pinnedIds.length > 0
        ? await this.prisma.datasetKeyword.findMany({
            where: { workspaceId, deletedAt: null, id: { in: pinnedIds } },
            include: { masterTopic: { select: { name: true } } },
          })
        : [];
    const pinnedById = new Map(pinned.map((item) => [item.id, item]));
    const orderedPinned = pinnedIds.flatMap((id) => {
      const item = pinnedById.get(id);
      return item ? [item] : [];
    });
    const requestedModeByKeyword = new Map<string, "strict" | "broad">();
    for (const scheduler of schedulers) {
      const configuration = this.record(scheduler.configuration);
      const queries = Array.isArray(configuration.queries)
        ? configuration.queries.filter((value): value is string => typeof value === "string")
        : [];
      const values =
        queries.length > 0
          ? queries
          : [typeof configuration.query === "string" ? configuration.query : scheduler.name];
      for (const value of values.flatMap((query) => query.split(","))) {
        const normalizedKeyword = canonicalDatasetKeywordIdentity(value);
        if (normalizedKeyword) {
          requestedModeByKeyword.set(
            normalizedKeyword,
            configuration.relevanceMode === "strict" ? "strict" : "broad",
          );
        }
      }
    }
    const requestedValues = [
      // Prisma/SQL does not preserve the order of an `id IN (...)` query. Rebuild
      // the persisted order explicitly so older keywords always stay ahead of
      // newly discovered Schedule Report keywords.
      ...orderedPinned.map((item) => item.keyword),
      ...schedulers.flatMap((scheduler) => {
        const configuration = this.record(scheduler.configuration);
        const queries = Array.isArray(configuration.queries)
          ? configuration.queries.filter((value): value is string => typeof value === "string")
          : [];
        const query =
          typeof configuration.query === "string" ? configuration.query : scheduler.name;
        return queries.length > 0 ? queries : [query];
      }),
    ]
      .flatMap((value) => value.split(","))
      .map(displayDatasetKeyword)
      .filter((value) => value.length >= 2);
    const requestedByIdentity = new Map<string, string[]>();
    for (const value of requestedValues) {
      const identity = canonicalDatasetKeywordIdentity(value);
      if (!identity) continue;
      const current = requestedByIdentity.get(identity) ?? [];
      current.push(value);
      requestedByIdentity.set(identity, current);
    }
    const requested = [...requestedByIdentity.values()].map(preferredDatasetKeywordLabel);
    if (requested.length === 0) return [];

    const existing = await this.prisma.datasetKeyword.findMany({
      where: { workspaceId, deletedAt: null },
      include: { masterTopic: { select: { name: true } } },
    });
    const byNormalized = new Map<string, (typeof existing)[number]>();
    for (const item of existing) {
      const identity = canonicalDatasetKeywordIdentity(item.keyword);
      const current = byNormalized.get(identity);
      if (
        !current ||
        datasetKeywordLabelScore(item.keyword) > datasetKeywordLabelScore(current.keyword)
      ) {
        byNormalized.set(identity, item);
      }
    }
    for (const keyword of requested) {
      const normalizedKeyword = canonicalDatasetKeywordIdentity(keyword);
      const current = byNormalized.get(normalizedKeyword);
      const requestedMode = requestedModeByKeyword.get(normalizedKeyword) ?? "broad";
      if (current) {
        if (!current.deletedAt && (current.priority < 5 || current.relevanceMode === null)) {
          const updated = await this.prisma.datasetKeyword.update({
            where: { id: current.id },
            data: {
              ...(current.priority < 5 ? { priority: 5 } : {}),
              ...(current.relevanceMode === null ? { relevanceMode: requestedMode } : {}),
            },
            include: { masterTopic: { select: { name: true } } },
          });
          byNormalized.set(normalizedKeyword, updated);
        }
        continue;
      }
      const topic = await this.selectMasterTopic(workspaceId, keyword, []);
      const created = await this.prisma.datasetKeyword.upsert({
        where: {
          workspaceId_masterTopicId_normalizedKeyword: {
            workspaceId,
            masterTopicId: topic.id,
            normalizedKeyword,
          },
        },
        create: {
          workspaceId,
          masterTopicId: topic.id,
          keyword,
          normalizedKeyword,
          relevanceMode: requestedMode,
          priority: 5,
          status: DatasetKeywordStatus.WAITING,
          active: true,
          nextCrawlAt: new Date(),
        },
        update: {
          keyword,
          relevanceMode: requestedMode,
          priority: 5,
          status: DatasetKeywordStatus.WAITING,
          active: true,
          deletedAt: null,
          deletedBy: null,
          errorMessage: null,
          nextCrawlAt: new Date(),
        },
        include: { masterTopic: { select: { name: true } } },
      });
      byNormalized.set(normalizedKeyword, created);
    }
    const result = requested.flatMap((keyword) => {
      const item = byNormalized.get(canonicalDatasetKeywordIdentity(keyword));
      return item && !item.deletedAt ? [item] : [];
    });
    await this.savePriorityKeywordIds(
      workspaceId,
      result.map((item) => item.id),
    );
    return result;
  }

  private async priorityKeywordIds(workspaceId: string): Promise<string[]> {
    const setting = await this.prisma.systemSetting.findUnique({
      where: { workspaceId_key: { workspaceId, key: PRIORITY_KEYWORDS_SETTING_KEY } },
      select: { value: true },
    });
    if (!setting) {
      // One-time migration for installations that predate persistent priorities.
      // Only recently collected, active priority keywords are adopted so stale
      // seed keywords do not enter the operational queue.
      const recent = await this.prisma.datasetKeyword.findMany({
        where: {
          workspaceId,
          active: true,
          pausedAt: null,
          deletedAt: null,
          priority: 5,
          lastCrawlAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
        },
        select: { id: true },
        orderBy: { updatedAt: "desc" },
      });
      const migratedIds = recent.map((item) => item.id);
      if (migratedIds.length > 0) await this.savePriorityKeywordIds(workspaceId, migratedIds);
      return migratedIds;
    }
    const ids = this.record(setting?.value).ids;
    return Array.isArray(ids)
      ? [...new Set(ids.filter((value): value is string => typeof value === "string"))]
      : [];
  }

  private async savePriorityKeywordIds(workspaceId: string, ids: string[]): Promise<void> {
    const unique = [...new Set(ids)];
    await this.prisma.systemSetting.upsert({
      where: { workspaceId_key: { workspaceId, key: PRIORITY_KEYWORDS_SETTING_KEY } },
      create: { workspaceId, key: PRIORITY_KEYWORDS_SETTING_KEY, value: { ids: unique } },
      update: { value: { ids: unique } },
    });
  }

  private scheduleKeywordValues(configuration: unknown): string[] {
    const record = this.record(configuration);
    const configured = Array.isArray(record.queries)
      ? record.queries.filter((value): value is string => typeof value === "string")
      : [];
    const values = configured.length > 0 ? configured : [String(record.query ?? "")];
    const byIdentity = new Map<string, string[]>();
    for (const value of values.flatMap((item) => item.split(",")).map(displayDatasetKeyword)) {
      const identity = canonicalDatasetKeywordIdentity(value);
      if (!identity || value.length < 2) continue;
      const current = byIdentity.get(identity) ?? [];
      current.push(value);
      byIdentity.set(identity, current);
    }
    return [...byIdentity.values()].map(preferredDatasetKeywordLabel);
  }

  private crawlStateKey(keywordId: string): string {
    return `dataset-crawl-state:${keywordId}`;
  }

  private async keywordCrawlLifecycleState(
    workspaceId: string,
    keywordId: string,
  ): Promise<DatasetCrawlLifecycleState> {
    const compatibility = this.prisma as unknown as {
      systemSetting?: { findUnique?: PrismaService["systemSetting"]["findUnique"] };
      datasetPost?: { count?: PrismaService["datasetPost"]["count"] };
    };
    if (!compatibility.systemSetting?.findUnique || !compatibility.datasetPost?.count) {
      return {
        lifecycle: "BOOTSTRAPPING",
        scheduleUrgent: false,
        requestedAt: null,
        bootstrapCompletedAt: null,
      };
    }
    const setting = await this.prisma.systemSetting.findUnique({
      where: { workspaceId_key: { workspaceId, key: this.crawlStateKey(keywordId) } },
      select: { value: true },
    });
    const stored = this.record(setting?.value);
    if (stored.lifecycle === "BOOTSTRAPPING" || stored.lifecycle === "ACTIVE") {
      return {
        lifecycle: stored.lifecycle,
        scheduleUrgent: stored.scheduleUrgent === true,
        requestedAt: typeof stored.requestedAt === "string" ? stored.requestedAt : null,
        bootstrapCompletedAt:
          typeof stored.bootstrapCompletedAt === "string" ? stored.bootstrapCompletedAt : null,
        manualCycle: typeof stored.manualCycle === "string" ? stored.manualCycle : null,
        manualDateFrom: typeof stored.manualDateFrom === "string" ? stored.manualDateFrom : null,
        manualDateTo: typeof stored.manualDateTo === "string" ? stored.manualDateTo : null,
      };
    }
    const hasPersistedHistory =
      (await this.prisma.datasetPost.count({
        where: { workspaceId, keywordId, archivedAt: null },
      })) > 0;
    const initial: DatasetCrawlLifecycleState = {
      lifecycle: hasPersistedHistory ? "ACTIVE" : "BOOTSTRAPPING",
      scheduleUrgent: false,
      requestedAt: null,
      bootstrapCompletedAt: hasPersistedHistory ? new Date().toISOString() : null,
    };
    await this.saveKeywordCrawlLifecycleState(workspaceId, keywordId, initial);
    return initial;
  }

  private async saveKeywordCrawlLifecycleState(
    workspaceId: string,
    keywordId: string,
    state: DatasetCrawlLifecycleState,
  ): Promise<void> {
    const compatibility = this.prisma as unknown as {
      systemSetting?: { upsert?: PrismaService["systemSetting"]["upsert"] };
    };
    if (!compatibility.systemSetting?.upsert) return;
    const value = this.json(state);
    await this.prisma.systemSetting.upsert({
      where: { workspaceId_key: { workspaceId, key: this.crawlStateKey(keywordId) } },
      create: { workspaceId, key: this.crawlStateKey(keywordId), value },
      update: { value },
    });
  }

  private async defaultKeywordCrawlTask(
    workspaceId: string,
    keyword: {
      id: string;
      crawlCount: number;
      platformCursor: number;
    },
    platform: DatasetPlatform,
    options: { forceNewCycle?: boolean } = {},
  ): Promise<DatasetCrawlTask> {
    const state = await this.keywordCrawlLifecycleState(workspaceId, keyword.id);
    const today = jakartaDateKey();
    const dateFrom = options.forceNewCycle
      ? (state.manualDateFrom ?? shiftDateKey(today, -1))
      : today;
    const dateTo = options.forceNewCycle ? (state.manualDateTo ?? today) : today;
    const mode: DatasetCrawlMode =
      state.lifecycle === "BOOTSTRAPPING"
        ? "TODAY_INITIAL"
        : state.scheduleUrgent
          ? "SCHEDULE_REFRESH"
          : "TODAY_INCREMENTAL";
    const cycle = options.forceNewCycle
      ? (state.manualCycle ?? `manual-${today}`)
      : state.lifecycle === "BOOTSTRAPPING"
        ? `bootstrap-today-${today}`
        : datasetCycleDay();
    const latest = await this.latestKeywordPlatformPost(workspaceId, keyword.id, platform);
    const operationKey = crawlOperationKey({
      mode,
      platform,
      dateFrom,
      dateTo,
      cycle,
    });
    return {
      platform,
      mode,
      dateFrom,
      dateTo,
      cycle,
      operationKey,
      round: 1,
      requested: options.forceNewCycle
        ? DATASET_MANUAL_COLLECTION_POOL[platform]
        : harvestRequestForRound(platform, 1),
      priority: mode === "TODAY_INITIAL" || mode === "SCHEDULE_REFRESH" ? 5 : 3,
      watermark: mode === "TODAY_INITIAL" ? null : incrementalWatermark(latest?.postedAt ?? null),
    };
  }

  private async planKeywordCrawlTask(
    workspaceId: string,
    keyword: {
      id: string;
      priority: number;
      platformCursor: number;
      nextCrawlAt: Date | null;
    },
  ): Promise<DatasetCrawlTask | null> {
    let state = await this.keywordCrawlLifecycleState(workspaceId, keyword.id);
    let hasPendingRecovery = false;
    const today = jakartaDateKey();
    const manualRun =
      state.scheduleUrgent && state.manualCycle && state.manualDateFrom && state.manualDateTo
        ? {
            cycle: state.manualCycle,
            dateFrom: state.manualDateFrom,
            dateTo: state.manualDateTo,
          }
        : null;
    if (state.scheduleUrgent) {
      const requestedAt = state.requestedAt ? new Date(state.requestedAt) : null;
      const completedAfter =
        requestedAt && Number.isFinite(requestedAt.getTime())
          ? requestedAt
          : new Date(Date.now() - 60 * 60 * 1000);
      const freshByPlatform = await Promise.all(
        PLATFORMS.map((platform) =>
          this.prisma.engineJob.findFirst({
            where: {
              workspaceId,
              status: JobStatus.COMPLETED,
              finishedAt: { gte: completedAfter },
              AND: [
                { input: { path: ["params", "dataset_keyword_id"], equals: keyword.id } },
                { input: { path: ["params", "dataset_platform"], equals: platform } },
                {
                  input: {
                    path: ["params", "date_to"],
                    equals: manualRun?.dateTo ?? today,
                  },
                },
                ...(manualRun
                  ? [
                      {
                        input: {
                          path: ["params", "dataset_cycle_day"],
                          equals: manualRun.cycle,
                        },
                      },
                    ]
                  : []),
              ],
            },
            select: { id: true },
          }),
        ),
      );
      if (freshByPlatform.every(Boolean)) {
        state = {
          ...state,
          lifecycle: "ACTIVE",
          scheduleUrgent: false,
          requestedAt: null,
          bootstrapCompletedAt: state.bootstrapCompletedAt ?? new Date().toISOString(),
          manualCycle: null,
          manualDateFrom: null,
          manualDateTo: null,
        };
        await this.saveKeywordCrawlLifecycleState(workspaceId, keyword.id, state);
        await this.prisma.datasetKeyword.updateMany({
          where: { id: keyword.id, workspaceId },
          data: {
            status: DatasetKeywordStatus.COMPLETED,
            nextCrawlAt: nextDatasetCycleAt(),
            errorMessage: null,
          },
        });
        return null;
      }
    }

    const platforms = this.rotatedDatasetPlatforms(keyword.platformCursor);
    const todayMode: DatasetCrawlMode =
      state.lifecycle === "BOOTSTRAPPING"
        ? "TODAY_INITIAL"
        : state.scheduleUrgent
          ? "SCHEDULE_REFRESH"
          : "TODAY_INCREMENTAL";
    const todayCycle = manualRun
      ? manualRun.cycle
      : state.lifecycle === "BOOTSTRAPPING"
        ? `bootstrap-today-${today}`
        : datasetCycleDay();
    for (const platform of platforms) {
      const task = await this.resolveDatasetCrawlTask(workspaceId, keyword.id, {
        platform,
        mode: todayMode,
        dateFrom: manualRun?.dateFrom ?? today,
        dateTo: manualRun?.dateTo ?? today,
        cycle: todayCycle,
        priority: todayMode === "TODAY_INCREMENTAL" ? 3 : 5,
      });
      if (task.status === "READY") return task.task;
      if (task.status === "BUSY") hasPendingRecovery = true;
    }

    if (manualRun) {
      await this.deferKeywordForTransientRecovery(workspaceId, keyword.id);
      return null;
    }

    if (state.lifecycle === "BOOTSTRAPPING") {
      for (const date of initialBackfillDateKeys(today)) {
        for (const platform of platforms) {
          const task = await this.resolveDatasetCrawlTask(workspaceId, keyword.id, {
            platform,
            mode: "BOOTSTRAP_BACKFILL",
            dateFrom: date,
            dateTo: date,
            cycle: `bootstrap-${date}`,
            priority: 1,
          });
          if (task.status === "READY") return task.task;
          if (task.status === "BUSY") hasPendingRecovery = true;
        }
      }
      if (hasPendingRecovery) {
        await this.deferKeywordForTransientRecovery(workspaceId, keyword.id);
        return null;
      }
      state = {
        lifecycle: "ACTIVE",
        scheduleUrgent: false,
        requestedAt: null,
        bootstrapCompletedAt: new Date().toISOString(),
      };
      await this.saveKeywordCrawlLifecycleState(workspaceId, keyword.id, state);
    } else {
      const gap = await this.knownHistoricalGap(workspaceId, keyword.id, platforms, today);
      if (gap) {
        const task = await this.resolveDatasetCrawlTask(workspaceId, keyword.id, {
          platform: gap.platform,
          mode: "GAP_RECOVERY",
          dateFrom: gap.date,
          dateTo: gap.date,
          cycle: `gap-${gap.date}`,
          priority: 2,
        });
        if (task.status === "READY") return task.task;
        if (task.status === "BUSY") hasPendingRecovery = true;
      }
      if (state.scheduleUrgent) {
        await this.saveKeywordCrawlLifecycleState(workspaceId, keyword.id, {
          ...state,
          scheduleUrgent: false,
          requestedAt: null,
          manualCycle: null,
          manualDateFrom: null,
          manualDateTo: null,
        });
      }
    }

    if (hasPendingRecovery) {
      await this.deferKeywordForTransientRecovery(workspaceId, keyword.id);
      return null;
    }

    await this.prisma.datasetKeyword.updateMany({
      where: { id: keyword.id, workspaceId, active: true, deletedAt: null },
      data: {
        status: DatasetKeywordStatus.COMPLETED,
        nextCrawlAt: nextDatasetCycleAt(),
        errorMessage: null,
      },
    });
    return null;
  }

  private async resolveDatasetCrawlTask(
    workspaceId: string,
    keywordId: string,
    input: {
      platform: DatasetPlatform;
      mode: DatasetCrawlMode;
      dateFrom: string;
      dateTo: string;
      cycle: string;
      priority: number;
    },
  ): Promise<DatasetTaskResolution> {
    const operationKey = crawlOperationKey(input);
    const latestPlatformJob = await this.prisma.engineJob.findFirst({
      where: {
        workspaceId,
        status: { in: [JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED] },
        AND: [
          { input: { path: ["params", "dataset_keyword_id"], equals: keywordId } },
          { input: { path: ["params", "dataset_platform"], equals: input.platform } },
        ],
      },
      select: { status: true, errorMessage: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
    if (
      latestPlatformJob &&
      (latestPlatformJob.status === JobStatus.FAILED ||
        latestPlatformJob.status === JobStatus.CANCELLED)
    ) {
      const issueCode = this.datasetPlatformIssueCode(latestPlatformJob.errorMessage);
      const sessionRecovered =
        issueCode === "SESSION_REQUIRED" &&
        (await this.sessionRecoveredAfter(
          workspaceId,
          input.platform,
          latestPlatformJob.createdAt,
        ));
      const isRateLimitCooldown =
        issueCode === "RATE_LIMIT" &&
        latestPlatformJob.createdAt.getTime() > Date.now() - RATE_LIMIT_COOLDOWN_MS;
      if ((issueCode === "SESSION_REQUIRED" && !sessionRecovered) || isRateLimitCooldown) {
        return {
          status: "COMPLETE",
          stopReason: issueCode === "SESSION_REQUIRED" ? "SESSION_REQUIRED" : "RATE_LIMIT",
        };
      }
    }
    const jobs = await this.prisma.engineJob.findMany({
      where: {
        workspaceId,
        AND: [
          { input: { path: ["params", "dataset_keyword_id"], equals: keywordId } },
          { input: { path: ["params", "dataset_operation_key"], equals: operationKey } },
        ],
      },
      select: {
        status: true,
        input: true,
        output: true,
        errorMessage: true,
        createdAt: true,
        finishedAt: true,
      },
      orderBy: { createdAt: "asc" },
    });
    if (jobs.some((job) => ACTIVE_ENGINE_JOB_STATUSES.includes(job.status))) {
      return { status: "BUSY" };
    }
    const failed = jobs.at(-1);
    if (failed && (failed.status === JobStatus.FAILED || failed.status === JobStatus.CANCELLED)) {
      const failure = classifyEngineFailure(failed.errorMessage);
      if (failure?.code === "session_required" || failure?.code === "rate_limited") {
        return {
          status: "COMPLETE",
          stopReason: failure.code === "session_required" ? "SESSION_REQUIRED" : "RATE_LIMIT",
        };
      }
      if (failed.createdAt.getTime() > Date.now() - TRANSIENT_CRAWL_RETRY_COOLDOWN_MS) {
        return { status: "BUSY" };
      }
    }

    const latestCompleted = [...jobs].reverse().find((job) => job.status === JobStatus.COMPLETED);
    const transientDiscovery =
      latestCompleted &&
      /\b(?:SEARCH_TIMEOUT|PROVIDER_COOLDOWN|TIME_BUDGET_EXCEEDED|RATE_LIMITED|SESSION_REQUIRED)\b/i.test(
        latestCompleted.errorMessage ?? "",
      )
        ? latestCompleted
        : undefined;
    if (transientDiscovery) {
      const reason = transientDiscovery.errorMessage ?? "";
      const issueCode = this.datasetPlatformIssueCode(reason);
      const ageMs = Date.now() - transientDiscovery.createdAt.getTime();
      if (
        issueCode === "SESSION_REQUIRED" &&
        !(await this.sessionRecoveredAfter(
          workspaceId,
          input.platform,
          transientDiscovery.createdAt,
        ))
      ) {
        return { status: "COMPLETE", stopReason: "SESSION_REQUIRED" };
      }
      if (issueCode === "RATE_LIMIT" && ageMs < RATE_LIMIT_COOLDOWN_MS) {
        return { status: "COMPLETE", stopReason: "RATE_LIMIT" };
      }
      if (!issueCode && ageMs < TRANSIENT_CRAWL_RETRY_COOLDOWN_MS) {
        return { status: "BUSY" };
      }
    }
    const completed = jobs.filter(
      (job) =>
        job.status === JobStatus.COMPLETED &&
        !/\b(?:SEARCH_TIMEOUT|PROVIDER_COOLDOWN|TIME_BUDGET_EXCEEDED|RATE_LIMITED|SESSION_REQUIRED)\b/i.test(
          job.errorMessage ?? "",
        ),
    );
    const rounds: DatasetHarvestRound[] = [];
    for (const job of completed) {
      const params = this.record(this.record(job.input).params);
      const requested = Math.max(
        1,
        Number(
          params.harvest_budget ?? params.limit ?? params.max_posts ?? params.max_articles ?? 1,
        ),
      );
      const finishedAt = job.finishedAt ?? new Date();
      const newUnique = await this.prisma.datasetPost.count({
        where: {
          workspaceId,
          keywordId,
          platform: input.platform,
          createdAt: {
            gte: job.createdAt,
            lte: new Date(finishedAt.getTime() + 5 * 60 * 1000),
          },
        },
      });
      rounds.push({ requested, fetched: engineResultRecords(job.output), newUnique });
    }
    const decision = adaptiveHarvestDecision(input.platform, rounds);
    if (decision.stop) {
      this.logger.log(
        JSON.stringify({
          event: "dataset_crawl_stopped",
          keywordId,
          platform: input.platform,
          crawlMode: input.mode,
          dateFrom: input.dateFrom,
          dateTo: input.dateTo,
          priority: input.priority,
          batch: rounds.length,
          fetchedCount: rounds.at(-1)?.fetched ?? 0,
          normalizedCount: rounds.at(-1)?.fetched ?? 0,
          newUniqueCount: rounds.at(-1)?.newUnique ?? 0,
          duplicateCount: Math.max(
            0,
            (rounds.at(-1)?.fetched ?? 0) - (rounds.at(-1)?.newUnique ?? 0),
          ),
          storedCount: rounds.at(-1)?.newUnique ?? 0,
          lastWatermark: null,
          newWatermark: null,
          durationMs: 0,
          stopReason: decision.stopReason,
        }),
      );
      return { status: "COMPLETE", stopReason: decision.stopReason ?? "COMPLETED" };
    }
    const latest = await this.latestKeywordPlatformPost(workspaceId, keywordId, input.platform);
    return {
      status: "READY",
      task: {
        ...input,
        operationKey,
        round: rounds.length + 1,
        requested: decision.nextRequest,
        watermark:
          input.mode === "TODAY_INCREMENTAL" || input.mode === "SCHEDULE_REFRESH"
            ? incrementalWatermark(latest?.postedAt ?? null)
            : null,
      },
    };
  }

  private latestKeywordPlatformPost(
    workspaceId: string,
    keywordId: string,
    platform: DatasetPlatform,
  ) {
    const compatibility = this.prisma as unknown as {
      datasetPost?: { findFirst?: PrismaService["datasetPost"]["findFirst"] };
    };
    if (!compatibility.datasetPost?.findFirst) return Promise.resolve(null);
    return this.prisma.datasetPost.findFirst({
      where: { workspaceId, keywordId, platform, archivedAt: null },
      select: { postedAt: true },
      orderBy: { postedAt: "desc" },
    });
  }

  private deferKeywordForTransientRecovery(workspaceId: string, keywordId: string) {
    return this.prisma.datasetKeyword.updateMany({
      where: { id: keywordId, workspaceId, active: true, deletedAt: null },
      data: {
        status: DatasetKeywordStatus.WAITING,
        nextCrawlAt: new Date(Date.now() + TRANSIENT_CRAWL_RETRY_COOLDOWN_MS),
        errorMessage: null,
      },
    });
  }

  async recoverSessionBlockedKeywords(workspaceId: string): Promise<number> {
    const lastScanAt = this.sessionRecoveryScanAt.get(workspaceId) ?? 0;
    if (Date.now() - lastScanAt < SESSION_PROBE_INTERVAL_MS) return 0;
    this.sessionRecoveryScanAt.set(workspaceId, Date.now());

    const jobs = await this.prisma.engineJob.findMany({
      where: {
        workspaceId,
        status: { in: [JobStatus.FAILED, JobStatus.COMPLETED] },
        errorMessage: { not: null },
      },
      select: {
        input: true,
        errorMessage: true,
        createdAt: true,
        engine: { select: { platform: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 20_000,
    });
    const latestByKeywordPlatform = new Map<
      string,
      { keywordId: string; platform: DatasetPlatform; createdAt: Date }
    >();
    for (const job of jobs) {
      if (this.datasetPlatformIssueCode(job.errorMessage) !== "SESSION_REQUIRED") continue;
      const keywordId = datasetKeywordId(job.input);
      const platform = this.datasetJobPlatform(job.input, job.engine.platform);
      if (!keywordId || !platform) continue;
      const key = `${keywordId}:${platform}`;
      if (!latestByKeywordPlatform.has(key)) {
        latestByKeywordPlatform.set(key, { keywordId, platform, createdAt: job.createdAt });
      }
    }

    const blockedByPlatform = new Map<
      DatasetPlatform,
      Array<{ keywordId: string; createdAt: Date }>
    >();
    for (const blocked of latestByKeywordPlatform.values()) {
      if (await this.sessionRecoveredAfter(workspaceId, blocked.platform, blocked.createdAt)) {
        continue;
      }
      const current = blockedByPlatform.get(blocked.platform) ?? [];
      current.push({ keywordId: blocked.keywordId, createdAt: blocked.createdAt });
      blockedByPlatform.set(blocked.platform, current);
    }

    const recoveredKeywordIds = new Set<string>();
    for (const [platform, blocked] of blockedByPlatform) {
      const probeKey = `${workspaceId}:${platform}`;
      const lastProbeAt = this.sessionProbeAt.get(probeKey) ?? 0;
      if (Date.now() - lastProbeAt < SESSION_PROBE_INTERVAL_MS) continue;
      this.sessionProbeAt.set(probeKey, Date.now());

      const status = await this.engines.sessionStatus(workspaceId, platform).catch(() => null);
      if (!status) continue;
      const latestFailureAt = Math.max(...blocked.map((item) => item.createdAt.getTime()));
      const details = this.record(status.details);
      const statusUpdatedAt = status.updatedAt ? Date.parse(status.updatedAt) : Number.NaN;
      const validatedNow = status.status === "ready" && status.configured;
      const cachedReadyAfterFailure =
        status.status === "configured" &&
        status.configured &&
        details.lastKnownStatus === "ready" &&
        Number.isFinite(statusUpdatedAt) &&
        statusUpdatedAt > latestFailureAt;
      if (!validatedNow && !cachedReadyAfterFailure) continue;

      const recoveredAt = new Date();
      await this.prisma.systemSetting.upsert({
        where: {
          workspaceId_key: {
            workspaceId,
            key: this.sessionRecoverySettingKey(platform),
          },
        },
        create: {
          workspaceId,
          key: this.sessionRecoverySettingKey(platform),
          value: {
            platform,
            recoveredAt: recoveredAt.toISOString(),
            sessionUpdatedAt: status.updatedAt ?? recoveredAt.toISOString(),
          },
        },
        update: {
          value: {
            platform,
            recoveredAt: recoveredAt.toISOString(),
            sessionUpdatedAt: status.updatedAt ?? recoveredAt.toISOString(),
          },
        },
      });
      blocked.forEach((item) => recoveredKeywordIds.add(item.keywordId));
      this.logger.log(
        JSON.stringify({
          event: "dataset_session_recovered",
          workspaceId,
          platform,
          keywordCount: blocked.length,
          recoveredAt: recoveredAt.toISOString(),
        }),
      );
    }

    if (recoveredKeywordIds.size > 0) {
      await this.prisma.datasetKeyword.updateMany({
        where: {
          workspaceId,
          id: { in: [...recoveredKeywordIds] },
          active: true,
          pausedAt: null,
          deletedAt: null,
        },
        data: {
          status: DatasetKeywordStatus.WAITING,
          nextCrawlAt: new Date(),
          retryCount: 0,
          errorMessage: null,
        },
      });
    }
    return recoveredKeywordIds.size;
  }

  private async keywordPlatformIssues(
    workspaceId: string,
    keywordIds: string[],
  ): Promise<Map<string, DatasetPlatformIssue[]>> {
    if (keywordIds.length === 0) return new Map();
    const jobs = await this.prisma.engineJob.findMany({
      where: {
        workspaceId,
        status: { in: [JobStatus.FAILED, JobStatus.COMPLETED] },
        errorMessage: { not: null },
        OR: keywordIds.map((keywordId) => ({
          input: { path: ["params", "dataset_keyword_id"], equals: keywordId },
        })),
      },
      select: {
        input: true,
        errorMessage: true,
        createdAt: true,
        engine: { select: { platform: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 20_000,
    });
    const grouped = new Map<string, DatasetPlatformIssue[]>();
    const seen = new Set<string>();
    const recoveryByPlatform = new Map<DatasetPlatform, Date | null>();
    for (const job of jobs) {
      const code = this.datasetPlatformIssueCode(job.errorMessage);
      const keywordId = datasetKeywordId(job.input);
      const platform = this.datasetJobPlatform(job.input, job.engine.platform);
      if (!code || !keywordId || !platform) continue;
      const identity = `${keywordId}:${platform}`;
      if (seen.has(identity)) continue;
      seen.add(identity);

      if (code === "SESSION_REQUIRED") {
        if (!recoveryByPlatform.has(platform)) {
          recoveryByPlatform.set(platform, await this.sessionRecoveryTime(workspaceId, platform));
        }
        const recoveredAt = recoveryByPlatform.get(platform);
        if (recoveredAt && recoveredAt.getTime() > job.createdAt.getTime()) continue;
      } else if (job.createdAt.getTime() <= Date.now() - RATE_LIMIT_COOLDOWN_MS) {
        continue;
      }

      const params = this.record(this.record(job.input).params);
      const issue: DatasetPlatformIssue = {
        platform,
        code,
        message:
          code === "SESSION_REQUIRED"
            ? "Session perlu diperbarui; backfill otomatis dilanjutkan setelah validasi berhasil."
            : "Provider sedang membatasi akses; platform akan dicoba lagi setelah cooldown.",
        blockedAt: job.createdAt.toISOString(),
        retryAt:
          code === "RATE_LIMIT"
            ? new Date(job.createdAt.getTime() + RATE_LIMIT_COOLDOWN_MS).toISOString()
            : null,
        dateFrom: typeof params.date_from === "string" ? params.date_from : null,
        dateTo: typeof params.date_to === "string" ? params.date_to : null,
      };
      const current = grouped.get(keywordId) ?? [];
      current.push(issue);
      grouped.set(keywordId, current);
    }
    return grouped;
  }

  private datasetPlatformIssueCode(
    errorMessage?: string | null,
  ): DatasetPlatformIssue["code"] | null {
    if (!errorMessage) return null;
    if (/\bSESSION_REQUIRED\b/i.test(errorMessage)) return "SESSION_REQUIRED";
    if (/\b(?:RATE_LIMITED|PROVIDER_COOLDOWN)\b/i.test(errorMessage)) return "RATE_LIMIT";
    const failure = classifyEngineFailure(errorMessage);
    if (failure?.code === "session_required") return "SESSION_REQUIRED";
    if (failure?.code === "rate_limited") return "RATE_LIMIT";
    return null;
  }

  private datasetJobPlatform(input: unknown, enginePlatform: string): DatasetPlatform | null {
    const params = this.record(this.record(input).params);
    const candidate =
      typeof params.dataset_platform === "string" ? params.dataset_platform : enginePlatform;
    return PLATFORMS.includes(candidate as DatasetPlatform) ? (candidate as DatasetPlatform) : null;
  }

  private sessionRecoverySettingKey(platform: DatasetPlatform): string {
    return `${SESSION_RECOVERY_SETTING_PREFIX}${platform}`;
  }

  private async sessionRecoveryTime(
    workspaceId: string,
    platform: DatasetPlatform,
  ): Promise<Date | null> {
    const setting = await this.prisma.systemSetting.findUnique({
      where: {
        workspaceId_key: {
          workspaceId,
          key: this.sessionRecoverySettingKey(platform),
        },
      },
      select: { value: true },
    });
    const recoveredAt = this.record(setting?.value).recoveredAt;
    if (typeof recoveredAt !== "string") return null;
    const timestamp = Date.parse(recoveredAt);
    return Number.isFinite(timestamp) ? new Date(timestamp) : null;
  }

  private async sessionRecoveredAfter(
    workspaceId: string,
    platform: DatasetPlatform,
    failedAt: Date,
  ): Promise<boolean> {
    const recoveredAt = await this.sessionRecoveryTime(workspaceId, platform);
    return Boolean(recoveredAt && recoveredAt.getTime() > failedAt.getTime());
  }

  private rotatedDatasetPlatforms(cursor: number): DatasetPlatform[] {
    const start = Math.abs(Math.trunc(cursor || 0)) % PLATFORMS.length;
    return Array.from(
      { length: PLATFORMS.length },
      (_, index) => PLATFORMS[(start + index) % PLATFORMS.length],
    ) as DatasetPlatform[];
  }

  private async knownHistoricalGap(
    workspaceId: string,
    keywordId: string,
    platforms: DatasetPlatform[],
    today: string,
  ): Promise<{ platform: DatasetPlatform; date: string } | null> {
    const posts = await this.prisma.datasetPost.findMany({
      where: {
        workspaceId,
        keywordId,
        archivedAt: null,
        postedAt: { gte: new Date(`${shiftDateKey(today, -6)}T00:00:00.000+07:00`) },
      },
      select: { platform: true, postedAt: true },
      orderBy: { postedAt: "desc" },
      take: 5_000,
    });
    const dates = new Map<string, Set<string>>();
    for (const post of posts) {
      if (!post.postedAt) continue;
      const current = dates.get(post.platform) ?? new Set<string>();
      current.add(jakartaDateKey(post.postedAt));
      dates.set(post.platform, current);
    }
    for (const platform of platforms) {
      const available = dates.get(platform) ?? new Set<string>();
      for (const date of initialBackfillDateKeys(today).slice(0, -1)) {
        if (
          !available.has(date) &&
          available.has(shiftDateKey(date, -1)) &&
          available.has(shiftDateKey(date, 1))
        ) {
          return { platform, date };
        }
      }
    }
    return null;
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  private async operationalKeywordCollectionSpec(
    workspaceId: string,
    normalizedKeyword: string,
    keywordRelevanceMode: string | null,
  ): Promise<{
    targetPerPlatform: number;
    lookbackDays: number;
    relevanceMode: "broad" | "strict";
  }> {
    const schedulers = await this.prisma.scheduler.findMany({
      where: { workspaceId, deletedAt: null },
      select: { name: true, configuration: true },
      orderBy: { updatedAt: "desc" },
    });
    const matched = schedulers.find((scheduler) => {
      const configuration = this.record(scheduler.configuration);
      const queries = Array.isArray(configuration.queries)
        ? configuration.queries.filter((value): value is string => typeof value === "string")
        : [];
      const values =
        queries.length > 0
          ? queries
          : [typeof configuration.query === "string" ? configuration.query : scheduler.name];
      return values
        .flatMap((value) => value.split(","))
        .some(
          (value) =>
            canonicalDatasetKeywordIdentity(value) ===
            canonicalDatasetKeywordIdentity(normalizedKeyword),
        );
    });
    if (!matched) {
      if (keywordRelevanceMode === "strict" || keywordRelevanceMode === "broad") {
        return {
          targetPerPlatform: DATASET_KEYWORD_TARGET_PER_PLATFORM,
          lookbackDays: 30,
          relevanceMode: keywordRelevanceMode,
        };
      }
      return {
        targetPerPlatform: DATASET_KEYWORD_TARGET_PER_PLATFORM,
        lookbackDays: 30,
        relevanceMode: "broad",
      };
    }
    const configuration = this.record(matched.configuration);
    const target = Number(configuration.targetPerPlatform);
    const lookback = Number(configuration.lookbackDays);
    return {
      targetPerPlatform:
        Number.isFinite(target) && target > 0 ? Math.min(100, Math.trunc(target)) : 5,
      lookbackDays:
        Number.isFinite(lookback) && lookback > 0 ? Math.min(30, Math.trunc(lookback)) : 7,
      relevanceMode:
        keywordRelevanceMode === "strict" || keywordRelevanceMode === "broad"
          ? keywordRelevanceMode
          : configuration.relevanceMode === "strict"
            ? "strict"
            : "broad",
    };
  }

  private async setCollectorPaused(workspaceId: string, paused: boolean): Promise<void> {
    await this.prisma.systemSetting.upsert({
      where: {
        workspaceId_key: {
          workspaceId,
          key: COLLECTOR_SETTING_KEY,
        },
      },
      create: {
        workspaceId,
        key: COLLECTOR_SETTING_KEY,
        value: this.json({
          paused,
          changedAt: new Date().toISOString(),
        }),
      },
      update: {
        value: this.json({
          paused,
          changedAt: new Date().toISOString(),
        }),
      },
    });
  }

  private async setCollectorScope(workspaceId: string, scope: "priority" | "all"): Promise<void> {
    await this.prisma.systemSetting.upsert({
      where: {
        workspaceId_key: { workspaceId, key: COLLECTOR_SCOPE_SETTING_KEY },
      },
      create: {
        workspaceId,
        key: COLLECTOR_SCOPE_SETTING_KEY,
        value: this.json({ scope, changedAt: new Date().toISOString() }),
      },
      update: {
        value: this.json({ scope, changedAt: new Date().toISOString() }),
      },
    });
  }

  async runNextCorpusSource(workspaceId: string, userId: string) {
    const settingKey = `dataset-corpus-cursor:${workspaceId}`;
    const setting = await this.prisma.applicationSetting.findUnique({
      where: { key: settingKey },
    });
    const current =
      setting && typeof setting.value === "object" && !Array.isArray(setting.value)
        ? Number((setting.value as Record<string, unknown>).cursor ?? 0)
        : 0;
    const sourceIndex = Math.abs(current) % OFFICIAL_MEDIA_SOURCES.length;
    const source = OFFICIAL_MEDIA_SOURCES[sourceIndex]!;
    const platform =
      PLATFORMS[Math.floor(Math.abs(current) / OFFICIAL_MEDIA_SOURCES.length) % PLATFORMS.length]!;
    const job = await this.runCorpusSource(workspaceId, userId, platform, source);
    await this.prisma.applicationSetting.upsert({
      where: { key: settingKey },
      create: { key: settingKey, value: this.json({ cursor: current + 1 }) },
      update: { value: this.json({ cursor: current + 1 }) },
    });
    return {
      platform,
      source: source.name,
      username: platform === "news" ? source.newsDomain : source[platform],
      maxPosts: 20,
      job,
    };
  }

  async runCorpusSource(
    workspaceId: string,
    userId: string,
    platform: DatasetPlatform,
    source: OfficialMediaSource,
  ) {
    const investigation = await this.collectorInvestigation(workspaceId, userId);
    const actor =
      platform === "twitter"
        ? "twitter_user_tweets"
        : platform === "news"
          ? "keyword_search"
          : "hashtag_search";
    const sourceUsername = platform === "news" ? source.newsDomain : source[platform];
    const socialTopic =
      platform === "instagram" || platform === "tiktok"
        ? source[platform].replace(/[^a-z0-9]/gi, "")
        : null;
    const params: Record<string, unknown> = {
      username: sourceUsername,
      dataset_corpus: true,
      preserve_unfiltered: true,
      media_only: true,
      lookback_days: 30,
      official_media_name: source.name,
      official_media_domain: source.newsDomain,
      ...(platform === "instagram"
        ? {
            hashtag: socialTopic,
            max_posts: 20,
            include_top: true,
            include_recent: true,
            recent_pages: 1,
          }
        : platform === "tiktok"
          ? {
              hashtag: socialTopic,
              max_posts: 20,
              search_scope: "broad",
            }
          : platform === "news"
            ? {
                keyword: source.name,
                max_articles: 20,
                fetch_full_text: false,
                use_playwright: false,
              }
            : { limit: 20 }),
    };
    return this.engines.crawl(workspaceId, userId, platform, {
      investigationId: investigation.id,
      actor,
      mode: "async",
      params,
      priority: 1,
    });
  }

  async createAnalysis(workspaceId: string, userId: string, input: CreateDatasetAnalysisDto) {
    const filter = {
      ...input.filter,
      ...(input.masterTopicId ? { topicId: input.masterTopicId } : {}),
      limit: 100,
      page: 1,
    };
    const dataset = await this.posts(workspaceId, filter as DatasetPostsQueryDto);
    return this.prisma.datasetAnalysis.create({
      data: {
        workspaceId,
        createdBy: userId,
        title: input.title,
        ...(input.masterTopicId ? { masterTopicId: input.masterTopicId } : {}),
        datasetFilter: this.json(filter),
        datasetStep: this.json({
          total: dataset.items.length,
          availableTotal: dataset.total,
          platforms: this.countPlatforms(dataset.items),
          postIds: dataset.items.map((item: { id: string }) => item.id),
          sourceStatus: "ready",
          commentsStatus: "idle",
          targetPosts: dataset.items.length,
          generatedAt: new Date().toISOString(),
        }),
      },
    });
  }

  async analyses(workspaceId: string) {
    const items = await this.prisma.datasetAnalysis.findMany({
      where: { workspaceId },
      include: { masterTopic: { select: { name: true, category: true } } },
      orderBy: { updatedAt: "desc" },
      take: 100,
    });
    return {
      items: items.filter((item) => this.record(item.datasetFilter).kind !== "issue"),
    };
  }

  async analysis(workspaceId: string, id: string) {
    const item = await this.prisma.datasetAnalysis.findFirst({
      where: { id, workspaceId },
      include: { masterTopic: true },
    });
    if (!item) throw new NotFoundException("Analisis tidak ditemukan");
    if (this.record(item.datasetFilter).kind === "issue") {
      throw new NotFoundException("Analisis tidak ditemukan");
    }
    return item;
  }

  async runAnalysisStep(
    workspaceId: string,
    id: string,
    step: AnalysisStep,
    userContext?: string,
    requireLiveAi = false,
  ) {
    const analysis = await this.analysis(workspaceId, id);
    await this.prisma.datasetAnalysis.update({
      where: { id },
      data: { status: DatasetAnalysisStatus.PROCESSING, errorMessage: null },
    });
    try {
      const filter = analysis.datasetFilter as Record<string, unknown>;
      const scopedWorkflow = filter.kind === "post" || filter.kind === "period";
      const savedContext = [filter.summaryContext, filter.sentimentContext, filter.analysisContext]
        .find((value): value is string => typeof value === "string" && value.trim().length > 0)
        ?.trim();
      const effectiveUserContext = userContext?.trim() || savedContext || "";
      const datasetStep = this.record(analysis.datasetStep) as AnalysisDatasetStep;
      const selectedIds = scopedWorkflow ? (datasetStep.postIds ?? []) : [];
      const dataset = scopedWorkflow
        ? { items: selectedIds.map((postId) => ({ id: postId })), total: selectedIds.length }
        : await this.posts(workspaceId, {
            ...(filter as DatasetPostsQueryDto),
            limit: 100,
            page: 1,
          });
      if (dataset.total === 0) throw new BadRequestException("Dataset untuk analisis masih kosong");
      const candidateItems = this.serializable(
        await this.prisma.datasetPost.findMany({
          where: { workspaceId, id: { in: dataset.items.map((item) => item.id) } },
          include: {
            comments: {
              orderBy: [
                { likeCount: "desc" },
                { replyCount: "desc" },
                { postedAt: "desc" },
                { externalId: "asc" },
              ],
              take: 200,
            },
            masterTopic: { select: { name: true, category: true } },
          },
        }),
      ) as unknown as Array<Record<string, unknown>>;
      const enrichedItems: Array<Record<string, unknown>> = candidateItems.map((post) => {
        const candidates = Array.isArray(post.comments)
          ? post.comments
              .map((comment) => this.record(comment))
              .filter((comment) => Object.keys(comment).length > 0)
          : [];
        const comments = selectComments(candidates, {
          strategy: "top_engagement",
          maxCandidates: 200,
          selectedLimit: FINAL_TOP_COMMENT_LIMIT,
        }).selected.map((comment) => ({
          ...comment.raw,
          id: comment.externalId,
          text: comment.text,
          authorUsername: comment.author,
          likeCount: comment.likes,
          replyCount: comment.replies,
          postedAt: comment.postedAt,
        }));
        return { ...post, comments } as Record<string, unknown>;
      });
      const sourceText = this.analysisSource(enrichedItems);
      const context = [
        `${analysis.title}. Analisis ${step} untuk dataset OSINT Indonesia.`,
        step === "final" && typeof filter.sentimentContext === "string"
          ? `Konteks Pro & Kontra: ${filter.sentimentContext}`
          : "",
        step === "final" && typeof filter.summaryContext === "string"
          ? `Konteks Rangkuman: ${filter.summaryContext}`
          : "",
        step !== "final" && effectiveUserContext ? `Konteks pengguna: ${effectiveUserContext}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      let result: unknown;
      let whatsappResult: Awaited<ReturnType<ReportAiService["summarizeWhatsapp"]>> | null = null;
      if (step === "final") {
        if (scopedWorkflow && !analysis.summaryStep) {
          throw new BadRequestException("Jalankan rangkuman AI sebelum laporan eksekutif");
        }
        const intelligence = await this.ai.generateIntelligence({
          context,
          sourceText: `${sourceText}\n\nRANGKUMAN_SEBELUMNYA\n${JSON.stringify(analysis.summaryStep ?? {})}`,
          sourceCount: enrichedItems.length,
        });
        if (requireLiveAi) this.assertLiveAiResult("laporan eksekutif", intelligence);
        whatsappResult = await this.ai.summarizeWhatsapp({
          title: analysis.title,
          report: {
            ...this.record(analysis.summaryStep),
            ...intelligence,
            sourceCount: enrichedItems.length,
          },
        });
        if (requireLiveAi) this.assertLiveAiResult("brief Copy WA", whatsappResult);
        result = {
          ...intelligence,
          whatsappSummary: whatsappResult.text,
          whatsappModel: whatsappResult.model,
          whatsappDegraded: whatsappResult.degraded,
          whatsappProviderWarning: whatsappResult.providerWarning,
          degraded: intelligence.degraded || whatsappResult.degraded,
          aiModels: [...new Set([intelligence.model, whatsappResult.model].filter(Boolean))],
        };
      } else if (step === "sentiment" && scopedWorkflow) {
        const comments = enrichedItems.flatMap((post) => {
          const postComments = Array.isArray(post.comments) ? post.comments : [];
          return postComments.map((comment) => ({
            ...(comment as Record<string, unknown>),
            postId: String(post.id),
            sourceUrl: String(post.sourceUrl ?? ""),
          }));
        });
        if (comments.length === 0) {
          throw new BadRequestException(
            "Scrape komentar terlebih dahulu sebelum analisis sentimen",
          );
        }
        if (!userContext?.trim()) {
          throw new BadRequestException("Masukkan konteks pro dan kontra terlebih dahulu");
        }
        const stance = await this.ai.analyzeCommentStance({
          context: userContext.trim(),
          comments,
        });
        result = { ...stance, context: userContext.trim() };
      } else {
        if (step === "summary" && scopedWorkflow && !analysis.sentimentStep) {
          throw new BadRequestException("Jalankan analisis sentimen sebelum rangkuman AI");
        }
        if (step === "summary" && scopedWorkflow && !userContext?.trim()) {
          throw new BadRequestException("Masukkan konteks rangkuman AI terlebih dahulu");
        }
        const summaryContext =
          step === "summary" && scopedWorkflow
            ? [
                context,
                "Jelaskan hasil sesuai konteks pengguna dengan membandingkan pola opini kelompok pro, kontra, dan netral dari HASIL_PRO_KONTRA. Jangan hanya menyebut jumlah.",
              ].join("\n")
            : context;
        const summary = await this.ai.summarize({
          context: summaryContext,
          sourceText:
            step === "summary" && analysis.sentimentStep
              ? `${sourceText}\n\nHASIL_PRO_KONTRA\n${JSON.stringify(
                  this.compactStanceStep(analysis.sentimentStep),
                )}`
              : sourceText,
          sourceCount: enrichedItems.length,
        });
        if (requireLiveAi && step === "summary") {
          this.assertLiveAiResult("rangkuman dan isu utama", summary);
        }
        result = {
          ...summary,
          step,
          ...(step === "summary" && scopedWorkflow
            ? { context: userContext?.trim() ?? effectiveUserContext }
            : {}),
          ...(step === "entity" ? { entities: this.entities(enrichedItems) } : {}),
          ...(step === "trend" ? { timeline: this.timeline(enrichedItems) } : {}),
          ...(step === "network" ? { sources: this.sourceNetwork(enrichedItems) } : {}),
          ...(step === "sentiment"
            ? {
                proContra: {
                  pro: summary.findings.filter((item) => /\b(pro|dukung|positif)\b/i.test(item)),
                  kontra: summary.findings.filter((item) =>
                    /\b(kontra|tolak|negatif|kritik)\b/i.test(item),
                  ),
                },
              }
            : {}),
        };
      }
      const field = `${step}Step` as
        "summaryStep" | "entityStep" | "sentimentStep" | "trendStep" | "networkStep" | "finalStep";
      const previousResult = this.record(analysis[field]);
      const previousHistory = Array.isArray(filter.analysisHistory)
        ? filter.analysisHistory.filter(
            (entry): entry is Record<string, unknown> =>
              entry !== null && typeof entry === "object" && !Array.isArray(entry),
          )
        : [];
      const historyEntry = (historyStep: AnalysisStep, historyResult: Record<string, unknown>) => ({
        id: `${historyStep}-${analysis.updatedAt.getTime()}`,
        step: historyStep,
        result: historyResult,
        context:
          historyStep === "sentiment"
            ? String(filter.sentimentContext ?? "")
            : historyStep === "summary"
              ? String(filter.summaryContext ?? "")
              : String(filter.analysisContext ?? ""),
        model: typeof historyResult.model === "string" ? historyResult.model : null,
        degraded: typeof historyResult.degraded === "boolean" ? historyResult.degraded : null,
        providerWarning:
          typeof historyResult.providerWarning === "string" ? historyResult.providerWarning : null,
        createdAt:
          typeof historyResult.generatedAt === "string"
            ? historyResult.generatedAt
            : analysis.updatedAt.toISOString(),
      });
      const invalidatedFinalResult =
        step === "summary" && scopedWorkflow ? this.record(analysis.finalStep) : {};
      const nextHistoryEntries = [
        ...(Object.keys(previousResult).length > 0 ? [historyEntry(step, previousResult)] : []),
        ...(Object.keys(invalidatedFinalResult).length > 0
          ? [historyEntry("final", invalidatedFinalResult)]
          : []),
      ];
      const analysisHistory = [...nextHistoryEntries, ...previousHistory].slice(0, 20);
      const nextFilter: Record<string, unknown> = {
        ...filter,
        ...(analysisHistory.length > 0 ? { analysisHistory } : {}),
        ...(scopedWorkflow && userContext?.trim()
          ? {
              analysisContext: userContext.trim(),
              ...(step === "sentiment" ? { sentimentContext: userContext.trim() } : {}),
              ...(step === "summary" ? { summaryContext: userContext.trim() } : {}),
            }
          : {}),
      };
      let updated = await this.prisma.datasetAnalysis.update({
        where: { id },
        data: {
          [field]: this.json(result),
          // A new summary makes every downstream artifact stale. Clearing the
          // old executive report prevents the analysis page from displaying or
          // copying a WA brief that belongs to a previous summary version.
          ...(step === "summary" && scopedWorkflow ? { finalStep: Prisma.DbNull } : {}),
          datasetFilter: this.json(nextFilter),
          status: step === "final" ? DatasetAnalysisStatus.COMPLETED : DatasetAnalysisStatus.DRAFT,
        },
      });
      if (step === "final") {
        const investigation = await this.collectorInvestigation(workspaceId, analysis.createdBy);
        const analysisLabel = analysis.title.replace(/^Analisis\s*/i, "").trim() || analysis.title;
        const reportQueries = this.collectorSearchTerms(
          typeof nextFilter.search === "string" && nextFilter.search.trim()
            ? nextFilter.search
            : analysisLabel,
        );
        const report = await this.reports.create(workspaceId, analysis.createdBy, {
          investigationId: investigation.id,
          title: `Executive Alert - ${analysisLabel}`,
          content: {
            aiAnalysis: analysis.summaryStep ?? {},
            intelligenceAnalysis: result,
            whatsappSummary: whatsappResult?.text ?? "",
            aiStatus: {
              degraded:
                this.record(analysis.summaryStep).degraded === true ||
                this.record(result).degraded === true,
              models: [
                ...new Set(
                  [
                    this.record(analysis.summaryStep).model,
                    this.record(result).model,
                    whatsappResult?.model,
                  ].filter((value): value is string => typeof value === "string" && Boolean(value)),
                ),
              ],
              providerWarnings: [
                ...new Set(
                  [
                    this.record(analysis.summaryStep).providerWarning,
                    this.record(result).providerWarning,
                    whatsappResult?.providerWarning,
                  ].filter((value): value is string => typeof value === "string" && Boolean(value)),
                ),
              ],
            },
            scraping: {
              mode: "keyword",
              queries: reportQueries,
              context: effectiveUserContext,
              sourceCount: enrichedItems.length,
              generatedAt: new Date().toISOString(),
              source: "analysis_workflow",
              analysisId: analysis.id,
            },
            sources: enrichedItems.map((post) => ({
              platform: String(post.platform ?? "news").toLocaleLowerCase(),
              query: reportQueries[0] ?? analysisLabel,
              url: String(post.sourceUrl ?? ""),
              author: String(post.authorDisplayName ?? post.authorUsername ?? "").trim() || null,
              caption: String(post.caption ?? post.title ?? post.rawContent ?? "").trim() || null,
              imageUrl: String(post.thumbnailUrl ?? "").trim() || null,
              topComments: (Array.isArray(post.comments) ? post.comments : [])
                .slice(0, 10)
                .map((comment) => {
                  const item = this.record(comment);
                  return {
                    author: String(item.authorUsername ?? "anonim"),
                    text: String(item.text ?? ""),
                    likes: Number(item.likeCount ?? 0),
                  };
                })
                .filter((comment) => comment.text.trim().length > 0),
            })),
          },
        });
        updated = await this.prisma.datasetAnalysis.update({
          where: { id },
          data: {
            datasetFilter: this.json({ ...nextFilter, executiveReportId: report.id }),
          },
        });
      }
      return updated;
    } catch (error) {
      await this.prisma.datasetAnalysis.update({
        where: { id },
        data: {
          status: DatasetAnalysisStatus.FAILED,
          errorMessage: error instanceof Error ? error.message : "Analisis AI gagal",
        },
      });
      throw error;
    }
  }

  async startAnalysisStepJob(
    workspaceId: string,
    id: string,
    step: AnalysisStep,
    userContext?: string,
  ) {
    await this.analysis(workspaceId, id);
    const active = [...this.analysisStepJobs.values()].find(
      (job) =>
        job.workspaceId === workspaceId &&
        job.analysisId === id &&
        job.step === step &&
        job.status === "PROCESSING",
    );
    if (active) return this.serializeAnalysisStepJob(active);

    const job: AnalysisStepJob = {
      id: randomUUID(),
      workspaceId,
      analysisId: id,
      step,
      status: "PROCESSING",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      errorMessage: null,
    };
    this.analysisStepJobs.set(job.id, job);
    void this.runAnalysisStep(workspaceId, id, step, userContext)
      .then(() => {
        const current = this.analysisStepJobs.get(job.id);
        if (!current) return;
        current.status = "COMPLETED";
        current.finishedAt = new Date().toISOString();
      })
      .catch((error: unknown) => {
        const current = this.analysisStepJobs.get(job.id);
        if (!current) return;
        const message = error instanceof Error ? error.message : "Analisis AI gagal";
        current.status = "FAILED";
        current.finishedAt = new Date().toISOString();
        current.errorMessage = message;
        this.logger.error(
          `Dataset analysis step job ${job.id} failed for analysis ${id}/${step}: ${message}`,
        );
      });
    return this.serializeAnalysisStepJob(job);
  }

  async analysisStepJobStatus(workspaceId: string, id: string, jobId: string) {
    await this.analysis(workspaceId, id);
    const job = this.analysisStepJobs.get(jobId);
    if (!job || job.workspaceId !== workspaceId || job.analysisId !== id) {
      throw new NotFoundException("Job analisis tidak ditemukan atau API baru dimulai ulang");
    }
    return {
      ...this.serializeAnalysisStepJob(job),
      ...(job.status === "COMPLETED" ? { analysis: await this.analysis(workspaceId, id) } : {}),
    };
  }

  private serializeAnalysisStepJob(job: AnalysisStepJob) {
    return {
      id: job.id,
      step: job.step,
      status: job.status,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      errorMessage: job.errorMessage,
    };
  }

  private assertLiveAiResult(
    stage: string,
    result: { degraded: boolean; providerWarning: string | null },
  ) {
    if (!result.degraded) return;
    const detail = result.providerWarning?.trim() || "provider AI tidak memberikan respons valid";
    throw new ServiceUnavailableException(
      `Analisis ulang dihentikan pada ${stage}: ${detail} Hasil fallback lokal tidak disimpan sebagai versi baru. Periksa AI Routing dan kuota combo aktif.`,
    );
  }

  async scrapeComments(
    workspaceId: string,
    userId: string,
    analysisId: string,
    input: ScrapeDatasetCommentsDto = {},
  ) {
    await this.preemptAutomaticCollectorJobs(workspaceId, userId);
    const analysis = await this.analysis(workspaceId, analysisId);
    const filter = this.record(analysis.datasetFilter);
    const scopedStep = this.record(analysis.datasetStep) as AnalysisDatasetStep;
    const scopedWorkflow = filter.kind === "post" || filter.kind === "period";
    const selectedPostIds = Array.isArray(input.postIds)
      ? [...new Set(input.postIds.filter((value) => typeof value === "string" && value.trim()))]
      : [];
    const scopedPostIds = selectedPostIds.length > 0 ? selectedPostIds : (scopedStep.postIds ?? []);
    const requestedPostIds = scopedPostIds.slice(0, 100);
    const dataset = scopedWorkflow
      ? await (async () => {
          const items = await this.prisma.datasetPost.findMany({
            where: { workspaceId, id: { in: requestedPostIds } },
            include: { _count: { select: { comments: true } } },
          });
          const postsById = new Map(items.map((post) => [post.id, post]));
          return {
            items: requestedPostIds.flatMap((postId) => {
              const post = postsById.get(postId);
              return post ? [post] : [];
            }),
          };
        })()
      : await this.posts(workspaceId, {
          ...(analysis.datasetFilter as DatasetPostsQueryDto),
          limit: 12,
          page: 1,
        });
    const investigation = await this.collectorInvestigation(workspaceId, userId);
    const jobs: unknown[] = [];
    for (const post of dataset.items) {
      if (!post.sourceUrl || post.platform === "news") continue;
      if (filter.kind !== "post" && "_count" in post && post._count && post._count.comments >= 10) {
        continue;
      }
      const instagramReel =
        post.platform === "instagram" && /instagram\.com\/reel(?:s)?\//i.test(post.sourceUrl);
      const actor =
        post.platform === "instagram"
          ? instagramReel
            ? "reels_comments"
            : "post_comments"
          : post.platform === "tiktok"
            ? "video_comments"
            : "twitter_tweet_replies";
      const params: Record<string, unknown> = {
        dataset_post_id: post.id,
        max_comments: 100,
        limit: 100,
        adaptive: true,
        batch_size: 20,
        confidence_threshold: 0.92,
      };
      if (post.platform === "tiktok") params.adaptive_maximum = 100;
      if (post.platform === "twitter") {
        const tweetId = post.externalId || post.sourceUrl.match(/status\/(\d+)/)?.[1];
        if (!tweetId) continue;
        params.tweet_id = tweetId;
      } else if (post.platform === "instagram" && instagramReel) {
        params.reel_url = post.sourceUrl;
      } else {
        params.post_url = post.sourceUrl;
      }
      jobs.push(
        await this.engines.crawl(workspaceId, userId, post.platform, {
          investigationId: investigation.id,
          actor,
          mode: "async",
          params,
          priority: 5,
        }),
      );
    }
    if (scopedWorkflow) {
      const registryJobIds = jobs
        .map((job) =>
          typeof job === "object" && job !== null && "registryJobId" in job
            ? String(job.registryJobId)
            : null,
        )
        .filter((value): value is string => Boolean(value));
      await this.prisma.datasetAnalysis.update({
        where: { id: analysisId },
        data: {
          datasetStep: this.json({
            ...scopedStep,
            commentJobIds: registryJobIds,
            commentPostIds:
              selectedPostIds.length > 0 ? requestedPostIds : scopedStep.commentPostIds,
            commentsStatus: registryJobIds.length > 0 ? "collecting" : "ready",
          }),
        },
      });
    }
    return { queued: jobs.length, jobs };
  }

  private async queueCommentJobs(
    workspaceId: string,
    userId: string,
    posts: Array<{
      id: string;
      platform: string;
      sourceUrl: string | null;
      externalId: string;
    }>,
  ): Promise<unknown[]> {
    const investigation = await this.collectorInvestigation(workspaceId, userId);
    const jobs: unknown[] = [];
    for (const post of posts) {
      if (!post.sourceUrl || post.platform === "news") continue;
      const instagramReel =
        post.platform === "instagram" && /instagram\.com\/reel(?:s)?\//i.test(post.sourceUrl);
      const actor =
        post.platform === "instagram"
          ? instagramReel
            ? "reels_comments"
            : "post_comments"
          : post.platform === "tiktok"
            ? "video_comments"
            : "twitter_tweet_replies";
      const params: Record<string, unknown> = {
        dataset_post_id: post.id,
        max_comments: 100,
        limit: 100,
        adaptive: true,
        batch_size: 20,
        confidence_threshold: 0.92,
      };
      if (post.platform === "tiktok") params.adaptive_maximum = 100;
      if (post.platform === "twitter") {
        const tweetId = post.externalId || post.sourceUrl.match(/status\/(\d+)/)?.[1];
        if (!tweetId) continue;
        params.tweet_id = tweetId;
      } else if (post.platform === "instagram" && instagramReel) {
        params.reel_url = post.sourceUrl;
      } else {
        params.post_url = post.sourceUrl;
      }
      jobs.push(
        await this.engines.crawl(workspaceId, userId, post.platform, {
          investigationId: investigation.id,
          actor,
          mode: "async",
          params,
          priority: 5,
        }),
      );
    }
    return jobs;
  }

  private isCommentJobTerminal(status: JobStatus): boolean {
    return (
      [
        JobStatus.COMPLETED,
        JobStatus.PARTIAL_SUCCESS,
        JobStatus.FAILED,
        JobStatus.CANCELLED,
      ] as JobStatus[]
    ).includes(status);
  }

  async whatsappSummary(workspaceId: string, id: string) {
    const analysis = await this.analysis(workspaceId, id);
    const final = analysis.finalStep as Record<string, unknown> | null;
    if (!final) throw new BadRequestException("Jalankan Final Report terlebih dahulu");
    const stored = typeof final.whatsappSummary === "string" ? final.whatsappSummary.trim() : "";
    if (stored) {
      return {
        text: stored,
        model: typeof final.whatsappModel === "string" ? final.whatsappModel : final.model,
        degraded:
          typeof final.whatsappDegraded === "boolean"
            ? final.whatsappDegraded
            : final.degraded === true,
        providerWarning:
          typeof final.whatsappProviderWarning === "string" ? final.whatsappProviderWarning : null,
      };
    }
    const result = await this.ai.summarizeWhatsapp({
      title: analysis.title,
      report: final,
    });
    await this.prisma.datasetAnalysis.update({
      where: { id },
      data: {
        finalStep: this.json({
          ...final,
          whatsappSummary: result.text,
          whatsappModel: result.model,
          whatsappDegraded: result.degraded,
          whatsappProviderWarning: result.providerWarning,
        }),
      },
    });
    return result;
  }

  private async selectMasterTopic(
    workspaceId: string,
    keyword: string,
    recommendedQueries: string[],
  ) {
    const topics = await this.prisma.masterTopic.findMany({
      where: { workspaceId, active: true },
      orderBy: [{ trending: "desc" }, { priority: "desc" }],
    });
    const directMatch = matchMasterTopic(keyword, topics);
    if (directMatch) return directMatch.topic;

    const normalizedKeyword = this.normalizeText(keyword);
    const keywordTokens = new Set(
      normalizedKeyword.split(" ").filter((token) => token.length >= 3),
    );
    const recommendationText = this.normalizeText(recommendedQueries.join(" "));
    const scored = topics.map((topic) => {
      const topicText = this.normalizeText(topic.name);
      const expansions = deterministicExpansions(topic.name).map((item) =>
        this.normalizeText(item),
      );
      let score = normalizedKeyword === topicText ? 100 : 0;
      if (normalizedKeyword.includes(topicText) || topicText.includes(normalizedKeyword))
        score += 35;
      for (const token of keywordTokens) {
        if (topicText.includes(token)) score += 18;
        if (expansions.some((item) => item.includes(token))) score += 10;
      }
      if (recommendationText.includes(topicText)) score += 12;
      score += expansions.filter((item) => recommendationText.includes(item)).length * 3;
      return { topic, score };
    });
    scored.sort((left, right) => right.score - left.score);
    const best = scored[0];
    if (best && best.score > 0) return best.topic;

    const fallbackName = fallbackMasterTopicName([keyword, ...recommendedQueries].join(" "));
    return (
      topics.find((topic) => this.normalizeText(topic.name) === this.normalizeText(fallbackName)) ??
      topics.find((topic) => this.normalizeText(topic.name) === "sosial") ??
      topics[0]!
    );
  }

  private compactStanceStep(value: unknown) {
    const record = this.record(value);
    const sample = (items: unknown) =>
      (Array.isArray(items) ? items : []).slice(0, 12).map((item) => {
        const entry = this.record(item);
        return {
          author: String(entry.author ?? ""),
          text: String(entry.text ?? "").slice(0, 280),
          reason: String(entry.reason ?? "").slice(0, 220),
        };
      });
    return {
      overview: String(record.overview ?? ""),
      proAnalysis: String(record.proAnalysis ?? ""),
      kontraAnalysis: String(record.kontraAnalysis ?? ""),
      neutralAnalysis: String(record.neutralAnalysis ?? ""),
      keyDifferences: this.stringArray(record.keyDifferences).slice(0, 8),
      counts: {
        pro: Array.isArray(record.pro) ? record.pro.length : 0,
        kontra: Array.isArray(record.kontra) ? record.kontra.length : 0,
        netral: Array.isArray(record.netral) ? record.netral.length : 0,
      },
      pro: sample(record.pro),
      kontra: sample(record.kontra),
      netral: sample(record.netral),
    };
  }

  private sortMetrics(value: unknown): EngagementMetric[] {
    const values = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
    return [
      ...new Set(
        values
          .map((item) => String(item).trim().toLowerCase())
          .filter(
            (item): item is EngagementMetric =>
              item === "likes" || item === "comments" || item === "views" || item === "shares",
          ),
      ),
    ];
  }

  private postOrderBy(sortBy?: unknown): Prisma.DatasetPostOrderByWithRelationInput[] {
    const fields: Record<EngagementMetric, keyof Prisma.DatasetPostOrderByWithRelationInput> = {
      likes: "likeCount",
      comments: "commentCount",
      views: "viewCount",
      shares: "shareCount",
    };
    return [
      ...this.sortMetrics(sortBy).map(
        (metric) => ({ [fields[metric]]: "desc" }) as Prisma.DatasetPostOrderByWithRelationInput,
      ),
      { postedAt: "desc" },
      { createdAt: "desc" },
    ];
  }

  private datasetPostWhere(
    workspaceId: string,
    query: DatasetPostsQueryDto,
  ): Prisma.DatasetPostWhereInput {
    const permanent = query.permanent as unknown;
    const postedAt = this.postedAtFilter(query);
    const categories = query.category ? this.categoryAliases(query.category) : [];
    return {
      workspaceId,
      archivedAt: null,
      ...(query.keywordId ? { keywordId: query.keywordId } : {}),
      ...(permanent !== undefined ? { permanent: permanent === "true" || permanent === true } : {}),
      ...(query.topicId ? { masterTopicId: query.topicId } : {}),
      ...(categories.length > 0
        ? { masterTopic: { category: { in: categories, mode: "insensitive" } } }
        : {}),
      ...(query.platform ? { platform: query.platform } : {}),
      ...(postedAt ? { postedAt } : {}),
      ...(query.search
        ? {
            OR: [
              { text: { contains: query.search, mode: "insensitive" } },
              { authorUsername: { contains: query.search, mode: "insensitive" } },
              { authorDisplayName: { contains: query.search, mode: "insensitive" } },
              { masterTopic: { name: { contains: query.search, mode: "insensitive" } } },
              { keyword: { keyword: { contains: query.search, mode: "insensitive" } } },
            ],
          }
        : {}),
    };
  }

  private positiveInteger(value: unknown, fallback: number, maximum: number): number {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback;
  }

  private engineDate(value: string): string {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException("Filter tanggal engine tidak valid");
    }
    return parsed.toISOString().slice(0, 10);
  }

  private engineJobs(ids: string[]) {
    if (ids.length === 0) return Promise.resolve([]);
    return this.prisma.engineJob.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        status: true,
        errorMessage: true,
        engine: { select: { platform: true } },
      },
    });
  }

  private keywordProgressJobs(
    workspaceId: string,
    statuses: JobStatus[],
    keywordIds?: string[],
    cycleDay?: string,
  ) {
    if (keywordIds && keywordIds.length === 0) return Promise.resolve([]);
    return this.prisma.engineJob.findMany({
      where: {
        workspaceId,
        status: { in: statuses },
        ...(cycleDay ? { input: { path: ["params", "dataset_cycle_day"], equals: cycleDay } } : {}),
        ...(keywordIds
          ? {
              OR: keywordIds.map((keywordId) => ({
                input: {
                  path: ["params", "dataset_keyword_id"],
                  equals: keywordId,
                },
              })),
            }
          : {}),
      },
      select: {
        status: true,
        input: true,
        output: true,
        engine: { select: { platform: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 20_000,
    });
  }

  private progressByKeyword(
    jobs: Array<{
      status: JobStatus;
      input: Prisma.JsonValue;
      output: Prisma.JsonValue | null;
      engine: { platform: string };
    }>,
  ): Map<string, DatasetKeywordPlatformProgress> {
    const grouped = new Map<string, Array<{ platform: string; output: unknown }>>();
    for (const job of jobs) {
      if (job.status !== JobStatus.COMPLETED) continue;
      const keywordId = datasetKeywordId(job.input);
      if (!keywordId) continue;
      const current = grouped.get(keywordId) ?? [];
      current.push({ platform: job.engine.platform, output: job.output });
      grouped.set(keywordId, current);
    }
    return new Map(
      [...grouped.entries()].map(([keywordId, results]) => [
        keywordId,
        datasetKeywordProgress(results),
      ]),
    );
  }

  private completedKeywordIds(
    jobs: Array<{
      status: JobStatus;
      input: Prisma.JsonValue;
      output: Prisma.JsonValue | null;
      engine: { platform: string };
    }>,
  ): Set<string> {
    const grouped = new Map<string, Array<{ platform: string; output: unknown }>>();
    for (const job of jobs) {
      if (job.status !== JobStatus.COMPLETED) continue;
      const keywordId = datasetKeywordId(job.input);
      if (!keywordId) continue;
      const current = grouped.get(keywordId) ?? [];
      current.push({ platform: job.engine.platform, output: job.output });
      grouped.set(keywordId, current);
    }
    return new Set(
      [...grouped.entries()]
        .filter(([, results]) => isKeywordCycleComplete(results))
        .map(([keywordId]) => keywordId),
    );
  }

  private async keywordCycleState(
    workspaceId: string,
    keywordId: string,
    cycleDay = datasetCycleDay(),
    relevanceMode?: "strict" | "broad",
  ): Promise<{
    progress: DatasetKeywordPlatformProgress;
    complete: boolean;
    jobCount: number;
  }> {
    const jobs = await this.prisma.engineJob.findMany({
      where: {
        workspaceId,
        AND: [
          { input: { path: ["params", "dataset_keyword_id"], equals: keywordId } },
          { input: { path: ["params", "dataset_cycle_day"], equals: cycleDay } },
          ...(relevanceMode
            ? [{ input: { path: ["params", "relevance_mode"], equals: relevanceMode } }]
            : []),
        ],
      },
      select: {
        status: true,
        output: true,
        engine: { select: { platform: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    const completed = jobs
      .filter((job) => job.status === JobStatus.COMPLETED)
      .map((job) => ({ platform: job.engine.platform, output: job.output }));
    return {
      progress: datasetKeywordProgress(completed),
      complete: isKeywordCycleComplete(completed),
      jobCount: jobs.length,
    };
  }

  private async keywordCycleKey(
    workspaceId: string,
    keywordId: string,
    relevanceMode: "strict" | "broad",
  ): Promise<string> {
    const currentCycle = datasetCycleDay();
    const latest = await this.prisma.engineJob.findFirst({
      where: {
        workspaceId,
        AND: [
          { input: { path: ["params", "dataset_keyword_id"], equals: keywordId } },
          { input: { path: ["params", "relevance_mode"], equals: relevanceMode } },
        ],
      },
      select: { input: true },
      orderBy: { createdAt: "desc" },
    });
    const params = this.record(this.record(latest?.input).params);
    const latestCycle =
      typeof params.dataset_cycle_day === "string" ? params.dataset_cycle_day : null;
    if (!latestCycle || latestCycle === currentCycle) return currentCycle;
    const state = await this.keywordCycleState(workspaceId, keywordId, latestCycle, relevanceMode);
    // Never abandon an hourly cycle halfway through its platform rotation. Once
    // all four sources are terminal, the next due dispatch starts the new hour.
    return state.jobCount > 0 && !state.complete ? latestCycle : currentCycle;
  }

  private normalizeText(value: string): string {
    return value
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  private normalizedOfficialSourceSelection(value: unknown[]): string[] {
    return [
      ...new Set(
        value
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim().toLocaleLowerCase())
          .filter((item) => /^[a-z0-9._-]{2,80}$/.test(item)),
      ),
    ].slice(0, OFFICIAL_MEDIA_SOURCES.length);
  }

  private selectedOfficialMedia(value: unknown): OfficialMediaSource[] {
    const selected = this.normalizedOfficialSourceSelection(Array.isArray(value) ? value : []);
    if (selected.length === 0) return OFFICIAL_MEDIA_SOURCES;
    return OFFICIAL_MEDIA_SOURCES.filter((source) => {
      const aliases = [
        source.name,
        source.instagram,
        source.tiktok,
        source.twitter,
        source.newsDomain,
      ].map((item) => item.toLocaleLowerCase().replace(/[^a-z0-9._-]/g, ""));
      return selected.some((item) => aliases.includes(item.replace(/[^a-z0-9._-]/g, "")));
    });
  }

  private collectorSearchTerms(keyword: string): string[] {
    const normalizedKeyword = this.normalizeText(keyword);
    const tokens = normalizedKeyword.split(" ").filter((token) => token.length >= 3);
    return [
      ...new Set(
        [keyword.trim(), ...tokens]
          .map((term) => term.replace(/\s+/g, " ").trim())
          .filter((term) => term.length >= 3),
      ),
    ].slice(0, 12);
  }

  private collectorRequiredTermGroups(keyword: string): string[][] {
    const tokens = this.normalizeText(keyword)
      .split(" ")
      .filter((token) => token.length >= 2);
    return [...new Set(tokens)]
      .slice(0, 8)
      .map((token) => DATASET_CONCEPT_ALIASES.get(token) ?? [token]);
  }

  private collectorExcludedTerms(keyword: string): string[] {
    const tokens = new Set(this.normalizeText(keyword).split(" ").filter(Boolean));
    return tokens.has("riau") ? ["kepulauan riau", "kepri", "batam"] : [];
  }

  private collectorContextTerms(keyword: string): string[] {
    const tokens = new Set(this.normalizeText(keyword).split(" ").filter(Boolean));
    return tokens.has("riau") ? (DATASET_CONCEPT_ALIASES.get("riau") ?? ["riau"]) : [];
  }

  private collectorConflictingContextTerms(keyword: string): string[] {
    const tokens = new Set(this.normalizeText(keyword).split(" ").filter(Boolean));
    return tokens.has("riau") ? RIAU_CONFLICTING_CONTEXTS : [];
  }

  private collectorCompactHashtag(keyword: string): string {
    return this.normalizeText(keyword).replace(/[^a-z0-9]+/g, "");
  }

  private twitterCollectorRequiredTermGroups(keyword: string): string[][] {
    return this.collectorRequiredTermGroups(keyword).map((group) => {
      const term = group[0];
      return term ? (DATASET_CONCEPT_ALIASES.get(term) ?? group) : group;
    });
  }

  private postedAtFilter(
    query: Pick<DatasetPostsQueryDto, "from" | "to" | "range">,
  ): Prisma.DateTimeNullableFilter<"DatasetPost"> | undefined {
    if (query.range === "all" && !query.from && !query.to) return undefined;
    const from = query.from
      ? this.dateBoundary(query.from, false)
      : new Date(Date.now() - this.rangeDays(query.range) * 86_400_000);
    const to = query.to ? this.dateBoundary(query.to, true) : new Date();
    if (from.getTime() > to.getTime()) {
      throw new BadRequestException("Tanggal mulai tidak boleh melewati tanggal selesai");
    }
    return { gte: from, lte: to };
  }

  private rangeDays(range: DatasetPostsQueryDto["range"]): number {
    if (range === "7d") return 7;
    if (range === "14d") return 14;
    return 30;
  }

  private dateBoundary(value: string, endOfDay: boolean): Date {
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
    const parsed = new Date(
      dateOnly ? `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z` : value,
    );
    if (Number.isNaN(parsed.getTime())) throw new BadRequestException("Filter tanggal tidak valid");
    return parsed;
  }

  private categoryAliases(category: string): string[] {
    const normalized = category.trim().toLowerCase();
    if (normalized === "pertahanan" || normalized === "keamanan") return ["Hankam"];
    return [category.trim()];
  }

  private stringArray(value: unknown): string[] {
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
  }

  private thumbnailFromStoredMetadata(value: unknown, depth = 0): string | null {
    if (depth > 6) return null;
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = this.thumbnailFromStoredMetadata(item, depth + 1);
        if (found) return found;
      }
      return null;
    }
    const record = this.record(value);
    const directKeys = [
      "thumbnail_url",
      "thumbnailUrl",
      "thumbnail_src",
      "display_url",
      "displayUrl",
      "image_url",
      "imageUrl",
      "urlToImage",
      "preview_image_url",
      "previewImageUrl",
      "media_url_https",
      "mediaUrl",
      "cover_url",
      "coverUrl",
      "image",
      ...(depth > 0 ? ["url", "src", "uri"] : []),
    ];
    for (const key of directKeys) {
      const candidate = record[key];
      if (typeof candidate === "string" && /^https?:\/\//i.test(candidate.trim())) {
        return candidate.trim();
      }
      if (candidate === null || candidate === undefined || typeof candidate === "string") continue;
      const found = this.thumbnailFromStoredMetadata(candidate, depth + 1);
      if (found) return found;
    }
    for (const key of [
      "raw",
      "media",
      "card",
      "binding_values",
      "unified_card",
      "extended_entities",
      "attachments",
      "image_versions2",
      "candidates",
      "carousel_media",
      "display_resources",
      "photos",
      "images",
      "videos",
      "video",
      "photo",
      "cover",
      "preview_image",
      "quotedTweet",
      "retweetedTweet",
    ]) {
      const nested = record[key];
      if (nested === null || nested === undefined) continue;
      const found = this.thumbnailFromStoredMetadata(nested, key === "raw" ? 0 : depth + 1);
      if (found) return found;
    }
    return null;
  }

  private async resolveStoredThumbnail(
    workspaceId: string,
    item: {
      id: string;
      platform: string;
      sourceUrl: string | null;
      thumbnailUrl: string | null;
      metadata: unknown;
    },
  ): Promise<string | null> {
    const metadataUrl = this.thumbnailFromStoredMetadata(this.record(item.metadata));
    const platform = item.platform.toLowerCase();
    if (!this.thumbnails || !["instagram", "tiktok", "twitter"].includes(platform)) {
      return item.thumbnailUrl ?? metadataUrl;
    }

    const resolved = await this.thumbnails.resolveForPost(
      platform,
      item.thumbnailUrl,
      item.sourceUrl,
      metadataUrl,
    );
    if (resolved !== item.thumbnailUrl) {
      try {
        await this.prisma.datasetPost.updateMany({
          where: { id: item.id, workspaceId, thumbnailUrl: item.thumbnailUrl },
          data: { thumbnailUrl: resolved },
        });
      } catch (error) {
        this.logger.warn(
          `Thumbnail post ${item.id} berhasil dipulihkan tetapi gagal disimpan: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    }
    return resolved;
  }

  private record(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private async collectorInvestigation(workspaceId: string, userId: string) {
    const existing = await this.prisma.investigation.findFirst({
      where: {
        workspaceId,
        target: "dataset-collector",
        status: { in: [InvestigationStatus.READY, InvestigationStatus.RUNNING] },
        deletedAt: null,
      },
      orderBy: { createdAt: "desc" },
    });
    if (existing) return existing;
    return this.prisma.investigation.create({
      data: {
        workspaceId,
        createdBy: userId,
        title: "SIOS Automatic Dataset Collector",
        description: "Investigation teknis untuk rotasi dataset IPOLEKSOSBUDHANKAM.",
        platform: "multi-platform",
        target: "dataset-collector",
        status: InvestigationStatus.READY,
      },
    });
  }

  private intervalForPriority(priority: number): number {
    if (priority >= 5) return 10 * 60 * 1000;
    if (priority === 4) return 15 * 60 * 1000;
    if (priority === 3) return 30 * 60 * 1000;
    if (priority === 2) return 60 * 60 * 1000;
    return 24 * 60 * 60 * 1000;
  }

  private async archiveExpired(workspaceId: string): Promise<void> {
    const retentionDays = Math.max(1, Number(process.env.DATASET_RETENTION_DAYS ?? 30));
    await this.prisma.datasetPost.updateMany({
      where: {
        workspaceId,
        permanent: false,
        archivedAt: null,
        createdAt: { lt: new Date(Date.now() - retentionDays * 86_400_000) },
      },
      data: { archivedAt: new Date() },
    });
  }

  private analysisSource(items: Array<Record<string, unknown>>): string {
    const coverage = new Map<
      string,
      { posts: number; articles: number; commentGroups: number; comments: number }
    >();
    for (const item of items) {
      const platform = String(item.platform ?? "unknown").replace(/[|\]\r\n]/g, " ");
      const comments = Array.isArray(item.comments) ? item.comments : [];
      const current = coverage.get(platform) ?? {
        posts: 0,
        articles: 0,
        commentGroups: 0,
        comments: 0,
      };
      if (platform.toLowerCase() === "news") {
        current.articles += 1;
      } else {
        current.posts += 1;
      }
      if (comments.length > 0) current.commentGroups += 1;
      current.comments += comments.length;
      coverage.set(platform, current);
    }
    const coverageText = [...coverage.entries()]
      .map(
        ([platform, value]) =>
          `[SOURCE_COVERAGE platform=${platform} | posts=${value.posts} | articles=${value.articles} | commentGroups=${value.commentGroups} | comments=${value.comments}]`,
      )
      .join("\n");
    const sourceText = items
      .map((item, index) => {
        const comments = Array.isArray(item.comments) ? item.comments : [];
        const platform = String(item.platform ?? "unknown").replace(/[|\]\r\n]/g, " ");
        const source = String(item.authorUsername ?? "unknown").replace(/[|\]\r\n]/g, " ");
        const sourceUrl = String(item.sourceUrl ?? "-").replace(/[|\]\r\n]/g, "");
        const postText = String(item.text ?? "")
          .replace(/\s+/g, " ")
          .replace(/[|\]]/g, " ")
          .trim()
          .slice(0, 900);
        return [
          `SOURCE ${index + 1} [${platform.toUpperCase()}]`,
          `URL: ${sourceUrl}`,
          `Author: ${source}`,
          `Content: ${postText}`,
          `[SOCIAL_POST platform=${platform} | source=${source} | url=${sourceUrl}]`,
          ...comments.slice(0, FINAL_TOP_COMMENT_LIMIT).map((comment) => {
            const record = this.record(comment);
            const author = String(record.authorUsername ?? record.authorDisplayName ?? "publik")
              .replace(/[|\]\r\n]/g, " ")
              .slice(0, 80);
            const text = String(record.text ?? "")
              .replace(/\s+/g, " ")
              .replace(/[|\]]/g, " ")
              .trim()
              .slice(0, 320);
            const likes =
              typeof record.likeCount === "bigint"
                ? record.likeCount.toString()
                : String(record.likeCount ?? 0).replace(/\D/g, "") || "0";
            return `[SOCIAL_COMMENT platform=${platform} | author=${author} | likes=${likes} | sourceUrl=${sourceUrl} | text=${text}]`;
          }),
        ].join("\n");
      })
      .join("\n\n");
    return [coverageText, sourceText].filter(Boolean).join("\n\n").slice(0, 60_000);
  }

  private entities(items: Array<Record<string, unknown>>) {
    const counts = new Map<string, number>();
    for (const item of items) {
      const tokens =
        String(item.text ?? "").match(/\b[A-Z][A-Za-z0-9]{2,}(?:\s+[A-Z][A-Za-z0-9]{2,})?\b/g) ??
        [];
      for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([name, count]) => ({ name, count }));
  }

  private timeline(items: Array<Record<string, unknown>>) {
    const counts = new Map<string, number>();
    for (const item of items) {
      const date = String(item.postedAt ?? item.createdAt ?? "").slice(0, 10) || "unknown";
      counts.set(date, (counts.get(date) ?? 0) + 1);
    }
    return [...counts.entries()].sort().map(([date, count]) => ({ date, count }));
  }

  private sourceNetwork(items: Array<Record<string, unknown>>) {
    const counts = new Map<string, number>();
    for (const item of items) {
      const source = String(item.authorUsername ?? item.authorDisplayName ?? item.platform);
      counts.set(source, (counts.get(source) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([source, posts]) => ({ source, posts }));
  }

  private countPlatforms(items: Array<{ platform: string }>) {
    return PLATFORMS.map((platform) => ({
      platform,
      count: items.filter((item) => item.platform === platform).length,
    }));
  }

  private serializable<T>(value: T): T {
    return JSON.parse(
      JSON.stringify(value, (_, item) => (typeof item === "bigint" ? Number(item) : item)),
    ) as T;
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}

export function automaticCollectorPriority(priority: number): number {
  if (!Number.isFinite(priority)) return AUTOMATIC_COLLECTOR_PRIORITY_MAX;
  return Math.min(AUTOMATIC_COLLECTOR_PRIORITY_MAX, Math.max(1, Math.trunc(priority)));
}

export function displayDatasetKeyword(value: string): string {
  return value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/\s+/g, " ");
}

export function canonicalDatasetKeywordIdentity(value: string): string {
  return displayDatasetKeyword(value)
    .normalize("NFKD")
    .toLocaleLowerCase("id-ID")
    .replace(/[^a-z0-9]+/g, "");
}

function datasetKeywordLabelScore(value: string): number {
  const displayed = displayDatasetKeyword(value);
  return (
    (/\s/.test(value.trim()) ? 1_000 : 0) + displayed.split(" ").length * 100 + displayed.length
  );
}

function preferredDatasetKeywordLabel(values: string[]): string {
  return (
    values
      .map(displayDatasetKeyword)
      .filter(Boolean)
      .sort(
        (left, right) =>
          datasetKeywordLabelScore(right) - datasetKeywordLabelScore(left) ||
          left.localeCompare(right, "id-ID"),
      )[0] ?? ""
  );
}
