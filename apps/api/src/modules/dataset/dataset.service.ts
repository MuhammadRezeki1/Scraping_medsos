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
  CreateDatasetIssueDto,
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
import {
  DATASET_KEYWORD_PLATFORMS,
  DATASET_KEYWORD_FETCH_LIMIT,
  DATASET_KEYWORD_TARGET_PER_PLATFORM,
  datasetKeywordId,
  datasetCycleDay,
  datasetCyclePlatformCursor,
  datasetKeywordProgress,
  type DatasetKeywordPlatform,
  type DatasetKeywordPlatformProgress,
  emptyKeywordProgress,
  isKeywordCycleComplete,
  keywordProgressTotal,
  nextIncompleteKeywordPlatform,
  nextDatasetCycleAt,
} from "./dataset-keyword-progress";
import {
  issueNewsSearchQueryVariant,
  issueNewsSearchTerms,
  issueSearchQueryVariant,
  issueSearchQueryVariants,
  issueSourceFetchLimit,
  nextIssueSourcePlatform,
} from "./dataset-issue-relevance";
import { latestUniqueDatasetPosts } from "./dataset-post-deduplication";
import { rankGeneralSearchCandidates } from "../engine/engine-result-normalizer";
import { evidenceQueryAcronym, resolveEvidenceQuery } from "../engine/evidence-query-resolution";

const PLATFORMS = DATASET_KEYWORD_PLATFORMS;
const COLLECTOR_SETTING_KEY = "dataset-collector";
const COLLECTOR_SCOPE_SETTING_KEY = "dataset-collector-scope";
const PRIORITY_KEYWORDS_SETTING_KEY = "dataset-priority-keywords";
// Search Issue dispatches one platform per turn. Three rotations give every
// platform enough room for an original query plus a canonical fallback query.
const ISSUE_MAX_SOURCE_ATTEMPTS = PLATFORMS.length * 3;
const ISSUE_MAX_STALLED_ATTEMPTS = 2;
const AUTOMATIC_COLLECTOR_PRIORITY_MAX = 3;
const ACTIVE_ENGINE_JOB_STATUSES: JobStatus[] = [
  JobStatus.CREATED,
  JobStatus.QUEUED,
  JobStatus.RUNNING,
  JobStatus.RETRYING,
];
type DatasetPlatform = DatasetKeywordPlatform;
type AnalysisStep = "summary" | "entity" | "sentiment" | "trend" | "network" | "final";
type EngagementMetric = "likes" | "comments" | "views" | "shares";

interface IssueDatasetStep {
  total?: number;
  availableTotal?: number;
  postIds?: string[];
  platforms?: Array<{ platform: string; count: number }>;
  sourceStatus?: "ready" | "collecting" | "partial" | "empty" | "failed";
  sourceJobIds?: string[];
  sourceAttempts?: number;
  sourcePlatformAttempts?: Partial<Record<DatasetPlatform, number>>;
  sourceLastTotal?: number;
  sourceStalledAttempts?: number;
  sourceEvaluatedAttempts?: number;
  sourceLastDeficit?: number;
  sourceRefreshPlatforms?: DatasetPlatform[];
  sourceRefreshStartedAt?: string;
  targetPosts?: number;
  commentJobIds?: string[];
  commentPostIds?: string[];
  commentsStatus?: "idle" | "collecting" | "ready" | "failed";
  commentSequence?: IssueCommentSequence;
  generatedAt?: string;
}

type IssueCommentPlatform = "instagram" | "tiktok" | "twitter";

interface IssueCommentBatch {
  platform: IssueCommentPlatform;
  postIds: string[];
}

interface IssueCommentSequence {
  pending: IssueCommentBatch[];
  active?: IssueCommentBatch & { jobIds: string[] };
  completedJobIds: string[];
  failedPostIds: string[];
  startedAt: string;
}

interface IssueReanalysisJob {
  id: string;
  workspaceId: string;
  analysisId: string;
  status: "PROCESSING" | "COMPLETED" | "FAILED";
  startedAt: string;
  finishedAt: string | null;
  errorMessage: string | null;
}

interface AnalysisStepJob extends IssueReanalysisJob {
  step: AnalysisStep;
}

const ISSUE_COMMENT_PLATFORM_ORDER: IssueCommentPlatform[] = ["instagram", "tiktok", "twitter"];

@Injectable()
export class DatasetService {
  private readonly logger = new Logger(DatasetService.name);
  private readonly seedPromises = new Map<string, Promise<void>>();
  private readonly issueSourceDispatches = new Map<string, Promise<void>>();
  private readonly issueCreationPromises = new Map<
    string,
    Promise<Awaited<ReturnType<DatasetService["analysis"]>>>
  >();
  private readonly deletingIssueIds = new Set<string>();
  private readonly issueCommentSequenceLocks = new Set<string>();
  private readonly issueReanalysisJobs = new Map<string, IssueReanalysisJob>();
  private readonly analysisStepJobs = new Map<string, AnalysisStepJob>();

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
    const operationalPriority =
      query.scope === "priority" ? await this.ensureOperationalPriorityKeywords(workspaceId) : [];
    const priorityIds = operationalPriority.map((item) => item.id);
    const priorityRank = new Map(
      operationalPriority.map((item, index) => [item.normalizedKeyword, index]),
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
    const progressByKeyword = this.progressByKeyword(latestCycleJobs);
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
    const orderedItems =
      query.scope === "priority"
        ? [...items].sort(
            (left, right) =>
              (priorityRank.get(left.normalizedKeyword) ?? Number.MAX_SAFE_INTEGER) -
              (priorityRank.get(right.normalizedKeyword) ?? Number.MAX_SAFE_INTEGER),
          )
        : items;
    return {
      items: orderedItems.map((item) => {
        const platformProgress = progressByKeyword.get(item.id) ?? emptyKeywordProgress();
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
    const permanent = query.permanent as unknown;
    const postedAt = this.postedAtFilter(query);
    const categories = query.category ? this.categoryAliases(query.category) : [];
    const where: Prisma.DatasetPostWhereInput = {
      workspaceId,
      archivedAt: null,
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
            ],
          }
        : {}),
    };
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
    const postedAt = this.postedAtFilter(query);
    const categories = query.category ? this.categoryAliases(query.category) : [];
    const postWhere: Prisma.DatasetPostWhereInput = {
      workspaceId,
      archivedAt: null,
      ...(query.platform ? { platform: query.platform } : {}),
      ...(postedAt ? { postedAt } : {}),
      ...(categories.length > 0
        ? { masterTopic: { category: { in: categories, mode: "insensitive" } } }
        : {}),
    };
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

  async post(workspaceId: string, id: string) {
    const item = await this.prisma.datasetPost.findFirst({
      where: { id, workspaceId },
      include: {
        masterTopic: true,
        keyword: true,
        snapshots: { orderBy: { capturedAt: "desc" }, take: 100 },
        comments: {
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

    let step = this.record(analysis.datasetStep) as IssueDatasetStep;
    step = await this.advanceIssueCommentSequence(
      workspaceId,
      analysis.createdBy,
      analysis.id,
      step,
    );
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
        } satisfies IssueDatasetStep),
      },
    });
    return this.postAnalysis(workspaceId, postId);
  }

  async createKeyword(workspaceId: string, userId: string, input: CreateDatasetKeywordDto) {
    const keyword = input.keyword.replace(/\s+/g, " ").trim();
    if (keyword.length < 2) throw new BadRequestException("Keyword minimal 2 karakter");
    const topic = await this.prisma.masterTopic.findFirst({
      where: { id: input.masterTopicId, workspaceId, active: true },
      select: { id: true },
    });
    if (!topic) throw new NotFoundException("Master topic aktif tidak ditemukan");
    const setting = await this.priorityKeywordIds(workspaceId);
    const normalizedKeyword = keyword.toLocaleLowerCase();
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
    const current = await this.prisma.datasetKeyword.findFirst({
      where: { id, workspaceId, deletedAt: null },
    });
    if (!current) throw new NotFoundException("Keyword tidak ditemukan");
    const keyword = input.keyword?.replace(/\s+/g, " ").trim();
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
    const nextNormalizedKeyword = keyword?.toLocaleLowerCase() ?? current.normalizedKeyword;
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
      ...(keyword ? { keyword, normalizedKeyword: keyword.toLocaleLowerCase() } : {}),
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
    const result = await this.runKeyword(workspaceId, userId, id, {
      forceNewCycle: keyword.status === DatasetKeywordStatus.COMPLETED,
    });
    await this.audit?.record({
      workspaceId,
      userId,
      action: "dataset.keyword.start",
      resource: "dataset-keyword",
      resourceId: id,
      metadata: { keyword: keyword.keyword, restartedCycle: keyword.status === "COMPLETED" },
    });
    return result;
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

  async runKeyword(
    workspaceId: string,
    userId: string,
    keywordId: string,
    options: { forceNewCycle?: boolean; platform?: DatasetPlatform } = {},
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
    if (activeJob) {
      throw new ConflictException("Keyword masih memiliki job aktif");
    }
    const cycleDay = options.forceNewCycle
      ? `${datasetCycleDay()}-manual-${randomUUID()}`
      : await this.keywordCycleKey(workspaceId, keyword.id, collectionSpec.relevanceMode);
    const cycleState = await this.keywordCycleState(
      workspaceId,
      keyword.id,
      cycleDay,
      collectionSpec.relevanceMode,
    );
    const { progress, jobCount: cycleJobCount } = cycleState;
    if (cycleState.complete) {
      throw new ConflictException(
        `Keyword sudah lengkap ${collectionSpec.targetPerPlatform} posting per platform`,
      );
    }
    const platform =
      options.platform ??
      nextIncompleteKeywordPlatform(
        progress,
        datasetCyclePlatformCursor(keyword.platformCursor, cycleJobCount),
      );
    if (!platform) {
      throw new ConflictException(
        `Keyword sudah lengkap ${collectionSpec.targetPerPlatform} posting per platform`,
      );
    }
    const investigation = await this.collectorInvestigation(workspaceId, userId);
    const nextCrawlAt = new Date(Date.now() + this.intervalForPriority(keyword.priority));
    const claimed = await this.prisma.datasetKeyword.updateMany({
      where: {
        id: keyword.id,
        workspaceId,
        active: true,
        pausedAt: null,
        deletedAt: null,
      },
      data: {
        status: DatasetKeywordStatus.RUNNING,
        platformCursor: cycleJobCount > 0 ? { increment: 1 } : 1,
        crawlCount: { increment: 1 },
        lastCrawlAt: new Date(),
        nextCrawlAt,
        errorMessage: null,
      },
    });
    if (claimed.count === 0) {
      throw new ConflictException("Keyword sudah dijeda atau dihapus");
    }
    try {
      const actor = platform === "twitter" ? "twitter_search_tweets" : "keyword_search";
      const searchTerms = this.collectorSearchTerms(keyword.keyword, keyword.masterTopic.name);
      const params: Record<string, unknown> = {
        keyword: keyword.keyword,
        search_scope: "broad",
        relevance_mode: collectionSpec.relevanceMode,
        preserve_unfiltered: true,
        lookback_days: collectionSpec.lookbackDays,
        dataset_cycle_day: cycleDay,
        required_term_groups: [searchTerms],
        expanded_terms: searchTerms,
        // News remains restricted to verifiable publishers in both modes. Broad mode only
        // removes the official-account lock for social platforms.
        media_only: platform === "news" || collectionSpec.relevanceMode === "strict",
        dataset_keyword_id: keyword.id,
        master_topic_id: keyword.masterTopicId,
        master_topic: keyword.masterTopic.name,
        ...(collectionSpec.relevanceMode === "strict"
          ? platform === "news"
            ? {
                official_media_domains: OFFICIAL_MEDIA_SOURCES.map((source) => source.newsDomain),
              }
            : {
                official_media_accounts: OFFICIAL_MEDIA_SOURCES.map((source) => source[platform]),
              }
          : {}),
      };
      if (platform === "twitter") {
        const phrases = searchTerms.map((value) => `"${value.replace(/"/g, " ").trim()}"`);
        params.keyword = phrases.join(" OR ");
        params.limit = collectionSpec.targetPerPlatform;
        params.lang = "id";
        params.product = "Top";
      } else if (platform === "news") {
        params.keyword = searchTerms.map((value) => `"${value}"`).join(" OR ");
        params.max_articles = collectionSpec.targetPerPlatform;
        params.fetch_full_text = false;
        params.use_playwright = false;
      } else {
        params.max_posts = collectionSpec.targetPerPlatform;
        // The TikTok bridge otherwise expands 50 requested posts into a 200-item
        // discovery pool. In strict mode every upstream item is already restricted
        // to official accounts, so that 4x expansion only multiplies browser work
        // and can exceed the worker's safe subprocess deadline.
        if (platform === "tiktok" && collectionSpec.relevanceMode === "strict") {
          params.discovery_candidate_limit = collectionSpec.targetPerPlatform;
        }
      }
      const job = await this.engines.crawl(workspaceId, userId, platform, {
        investigationId: investigation.id,
        actor,
        mode: "async",
        params,
        // Search Issue uses priority 5 and Schedule Report uses priority 4.
        // Keep background keyword work strictly below both so it cannot jump either queue.
        priority: automaticCollectorPriority(keyword.priority),
      });
      return {
        keywordId,
        platform,
        maxPosts: collectionSpec.targetPerPlatform,
        platformProgress: progress,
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
    // is restricted to live Schedule Report and Search Issue keywords.
    void setting;
    return "priority";
  }

  async runNextKeyword(workspaceId: string, userId: string) {
    if ((await this.collectorState(workspaceId)).paused) return null;
    const operationalPriority = await this.ensureOperationalPriorityKeywords(workspaceId);
    const priorityKeywordIds = operationalPriority.map((item) => item.id);
    const priorityRank = new Map(
      operationalPriority.map((item, index) => [item.normalizedKeyword, index]),
    );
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
    const prioritizedCandidates = [...candidates].sort((left, right) => {
      const leftRank = priorityRank.get(left.normalizedKeyword) ?? Number.MAX_SAFE_INTEGER;
      const rightRank = priorityRank.get(right.normalizedKeyword) ?? Number.MAX_SAFE_INTEGER;
      return leftRank - rightRank;
    });
    for (const keyword of prioritizedCandidates) {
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
      const { progress, jobCount: cycleJobCount } = cycleState;
      if (cycleState.complete) {
        await this.prisma.datasetKeyword.update({
          where: { id: keyword.id },
          data: {
            status: DatasetKeywordStatus.COMPLETED,
            resultCount: keywordProgressTotal(progress),
            nextCrawlAt: nextDatasetCycleAt(),
            errorMessage: null,
          },
        });
        continue;
      }
      const platform = nextIncompleteKeywordPlatform(
        progress,
        datasetCyclePlatformCursor(keyword.platformCursor, cycleJobCount),
      );
      if (!platform) continue;
      const dispatched = await this.runKeyword(workspaceId, userId, keyword.id, {
        platform,
      });
      return { keyword: keyword.keyword, ...dispatched };
    }
    return null;
  }

  private async ensureOperationalPriorityKeywords(workspaceId: string) {
    const pinnedIds = await this.priorityKeywordIds(workspaceId);
    const [issues, schedulers] = await Promise.all([
      this.prisma.datasetAnalysis.findMany({
        where: {
          workspaceId,
          datasetFilter: { path: ["kind"], equals: "issue" },
        },
        select: { datasetFilter: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
      }),
      this.prisma.scheduler.findMany({
        where: { workspaceId, deletedAt: null },
        select: { name: true, configuration: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
      }),
    ]);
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
        const normalizedKeyword = value.replace(/\s+/g, " ").trim().toLocaleLowerCase();
        if (normalizedKeyword) {
          requestedModeByKeyword.set(
            normalizedKeyword,
            configuration.relevanceMode === "strict" ? "strict" : "broad",
          );
        }
      }
    }
    for (const issue of issues) {
      const filter = this.record(issue.datasetFilter);
      if (typeof filter.issueKeyword !== "string") continue;
      const normalizedKeyword = filter.issueKeyword.replace(/\s+/g, " ").trim().toLocaleLowerCase();
      if (normalizedKeyword && !requestedModeByKeyword.has(normalizedKeyword)) {
        requestedModeByKeyword.set(
          normalizedKeyword,
          filter.relevanceMode === "strict" ? "strict" : "broad",
        );
      }
    }
    const requested = [
      // Prisma/SQL does not preserve the order of an `id IN (...)` query. Rebuild
      // the persisted order explicitly so older keywords always stay ahead of
      // newly discovered Schedule Report and Search Issue keywords.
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
      ...issues.flatMap((issue) => {
        const filter = this.record(issue.datasetFilter);
        return typeof filter.issueKeyword === "string" ? [filter.issueKeyword] : [];
      }),
    ]
      .flatMap((value) => value.split(","))
      .map((value) => value.replace(/\s+/g, " ").trim())
      .filter(
        (value, index, values) =>
          value.length >= 2 &&
          values.findIndex(
            (candidate) => candidate.toLocaleLowerCase() === value.toLocaleLowerCase(),
          ) === index,
      );
    if (requested.length === 0) return [];

    const normalized = requested.map((keyword) => keyword.toLocaleLowerCase());
    const existing = await this.prisma.datasetKeyword.findMany({
      where: { workspaceId, normalizedKeyword: { in: normalized } },
      include: { masterTopic: { select: { name: true } } },
    });
    const byNormalized = new Map(existing.map((item) => [item.normalizedKeyword, item]));
    for (const keyword of requested) {
      const normalizedKeyword = keyword.toLocaleLowerCase();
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
      const created = await this.prisma.datasetKeyword.create({
        data: {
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
        include: { masterTopic: { select: { name: true } } },
      });
      byNormalized.set(normalizedKeyword, created);
    }
    const result = requested.flatMap((keyword) => {
      const item = byNormalized.get(keyword.toLocaleLowerCase());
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

  private async operationalKeywordCollectionSpec(
    workspaceId: string,
    normalizedKeyword: string,
    keywordRelevanceMode: string | null,
  ): Promise<{
    targetPerPlatform: number;
    lookbackDays: number;
    relevanceMode: "broad" | "strict";
  }> {
    const [schedulers, issueAnalyses] = await Promise.all([
      this.prisma.scheduler.findMany({
        where: { workspaceId, deletedAt: null },
        select: { name: true, configuration: true },
        orderBy: { updatedAt: "desc" },
      }),
      this.prisma.datasetAnalysis.findMany({
        where: {
          workspaceId,
          datasetFilter: { path: ["kind"], equals: "issue" },
        },
        select: { datasetFilter: true },
        orderBy: { updatedAt: "desc" },
      }),
    ]);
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
          (value) => value.replace(/\s+/g, " ").trim().toLocaleLowerCase() === normalizedKeyword,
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
      const matchedIssue = issueAnalyses
        .map((analysis) => this.record(analysis.datasetFilter))
        .find(
          (filter) =>
            typeof filter.issueKeyword === "string" &&
            filter.issueKeyword.replace(/\s+/g, " ").trim().toLocaleLowerCase() ===
              normalizedKeyword,
        );
      if (matchedIssue) {
        const targetPosts = this.positiveInteger(matchedIssue.targetPosts, 20, 100);
        const requestedPlatform =
          typeof matchedIssue.platform === "string" && matchedIssue.platform.length > 0;
        const range = typeof matchedIssue.range === "string" ? matchedIssue.range : "30d";
        return {
          targetPerPlatform: requestedPlatform
            ? targetPosts
            : Math.max(1, Math.ceil(targetPosts / 4)),
          lookbackDays: range === "7d" ? 7 : range === "14d" ? 14 : 30,
          relevanceMode: matchedIssue.relevanceMode === "strict" ? "strict" : "broad",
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

  async issues(workspaceId: string, query: { page?: number; limit?: number } = {}) {
    const requestedPage = Number.isFinite(query.page) ? Number(query.page) : 1;
    const requestedLimit = Number.isFinite(query.limit) ? Number(query.limit) : 9;
    const page = Math.max(1, Math.floor(requestedPage));
    const limit = Math.min(50, Math.max(6, Math.floor(requestedLimit)));
    const where: Prisma.DatasetAnalysisWhereInput = {
      workspaceId,
      datasetFilter: { path: ["kind"], equals: "issue" },
    };
    const allItems = await this.prisma.datasetAnalysis.findMany({
      where,
      include: { masterTopic: { select: { name: true, category: true } } },
      orderBy: { updatedAt: "desc" },
    });
    // Older deployments could create the same issue twice when the browser or
    // reverse proxy retried a long AI-assisted POST. Keep the newest canonical
    // analysis visible while preserving older rows for audit/history.
    const uniqueItems = this.uniqueIssuesByKeyword(allItems);
    const total = uniqueItems.length;
    const items = uniqueItems.slice((page - 1) * limit, page * limit);
    return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async createIssue(workspaceId: string, userId: string, input: CreateDatasetIssueDto) {
    const keyword = input.keyword.replace(/\s+/g, " ").trim();
    if (keyword.length < 2) throw new BadRequestException("Keyword issue terlalu pendek");
    const creationKey = `${workspaceId}:${this.normalizeText(keyword)}`;
    const pending = this.issueCreationPromises.get(creationKey);
    if (pending) return pending;
    const creation = this.createIssueOnce(workspaceId, userId, { ...input, keyword });
    this.issueCreationPromises.set(creationKey, creation);
    try {
      return await creation;
    } finally {
      this.issueCreationPromises.delete(creationKey);
    }
  }

  private async createIssueOnce(workspaceId: string, userId: string, input: CreateDatasetIssueDto) {
    const keyword = input.keyword;
    const existing = await this.findExistingIssue(workspaceId, keyword);
    // Creating an issue only needs to return the persisted analysis identifier.
    // Hydrating every matching post here can exceed the reverse-proxy timeout even
    // though the issue row was already saved, which made idempotent retries appear
    // as HTTP 500 responses in production.
    if (existing) return this.serializable(await this.analysis(workspaceId, existing.id));
    const targetPosts = input.targetPosts ?? 20;
    const sortBy = this.sortMetrics(input.sortBy);
    await this.seedWorkspace(workspaceId);
    const recommendation = await this.ai.recommendSearchTerms({
      url: `sios://issue/${encodeURIComponent(keyword)}`,
      title: keyword,
      description: `Search Issue Indonesia: ${keyword}`,
      content: `Kembangkan keyword dan singkatan "${keyword}" ke istilah kebijakan, program, lembaga, dan frasa publik yang semakna. Jangan menambahkan isu yang tidak beririsan.`,
      timeoutMs: this.issueAiRecommendationTimeoutMs(),
    });
    const topic = await this.selectMasterTopic(workspaceId, keyword, recommendation.queries);
    const expandedTerms = this.issueTerms(keyword, topic.name, recommendation);
    const requiredTermGroups = this.issueRequiredTermGroups(
      keyword,
      recommendation.requiredTermGroups,
    );
    const acceptedRecommendationTerms = new Set(
      expandedTerms.map((value) => this.normalizeText(value)),
    );
    const keepAcceptedRecommendation = (value: string) =>
      acceptedRecommendationTerms.has(this.normalizeText(value));
    const safeRecommendation = {
      ...recommendation,
      queries: recommendation.queries.filter(keepAcceptedRecommendation),
      hashtags: recommendation.hashtags.filter(keepAcceptedRecommendation),
      excludedTerms: [],
      platformQueries: {
        instagram: recommendation.platformQueries.instagram.filter(keepAcceptedRecommendation),
        tiktok: recommendation.platformQueries.tiktok.filter(keepAcceptedRecommendation),
        twitter: recommendation.platformQueries.twitter.filter(keepAcceptedRecommendation),
        news: recommendation.platformQueries.news.filter(keepAcceptedRecommendation),
      },
      requiredTermGroups,
    };
    const savedKeyword = await this.prisma.datasetKeyword.upsert({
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
        priority: 5,
        nextCrawlAt: null,
      },
      update: {
        priority: 5,
      },
    });
    const issueQuery: DatasetPostsQueryDto = {
      ...(input.platform ? { platform: input.platform } : {}),
      ...(input.from ? { from: input.from } : {}),
      ...(input.to ? { to: input.to } : {}),
      range: input.range ?? "30d",
      ...(sortBy.length > 0 ? { sortBy: sortBy.join(",") } : {}),
      relevanceMode: input.relevanceMode ?? "strict",
      ...(input.officialSources?.length
        ? { officialSources: this.normalizedOfficialSourceSelection(input.officialSources) }
        : {}),
    };
    const posts = await this.findIssuePosts(
      workspaceId,
      expandedTerms,
      issueQuery,
      requiredTermGroups,
      targetPosts,
      savedKeyword.id,
    );
    // Dataset Center adalah sumber pertama. Scraper hanya mengisi platform yang belum
    // mencapai kuota setelah seluruh filter, relevance ranking, dan deduplikasi diterapkan.
    const sourceRefreshPlatforms = this.issueMissingPlatforms(posts, targetPosts, input.platform);
    const sourceRefreshStartedAt = new Date().toISOString();
    const needsInitialSources = sourceRefreshPlatforms.length > 0;
    const analysis = await this.prisma.datasetAnalysis.create({
      data: {
        workspaceId,
        createdBy: userId,
        masterTopicId: topic.id,
        title: `Issue: ${keyword}`,
        datasetFilter: this.json({
          kind: "issue",
          issueKeyword: keyword,
          expandedTerms,
          requiredTermGroups,
          masterTopicId: topic.id,
          datasetKeywordId: savedKeyword.id,
          recommendation: safeRecommendation,
          platform: input.platform ?? null,
          from: input.from ?? null,
          to: input.to ?? null,
          range: input.range ?? "30d",
          targetPosts,
          sortBy,
          relevanceMode: input.relevanceMode ?? "strict",
          officialSources: this.normalizedOfficialSourceSelection(input.officialSources ?? []),
        }),
        datasetStep: this.json({
          total: posts.length,
          platforms: this.countPlatforms(posts),
          postIds: posts.map((post) => post.id),
          sourceStatus: needsInitialSources ? "collecting" : "ready",
          sourceJobIds: [],
          sourceAttempts: needsInitialSources ? 1 : 0,
          sourceLastTotal: posts.length,
          sourceStalledAttempts: 0,
          sourceEvaluatedAttempts: 0,
          sourceLastDeficit: this.issuePlatformDeficitTotal(posts, targetPosts, input.platform),
          sourceRefreshPlatforms,
          sourceRefreshStartedAt,
          targetPosts,
          commentsStatus: "idle",
          generatedAt: new Date().toISOString(),
        } satisfies IssueDatasetStep),
      },
    });
    if (needsInitialSources) {
      void this.runIssueSourceDispatch(analysis.id, () =>
        this.dispatchInitialIssueSources({
          workspaceId,
          userId,
          analysisId: analysis.id,
          datasetKeywordId: savedKeyword.id,
          masterTopicId: topic.id,
          keyword,
          expandedTerms,
          requiredTermGroups,
          posts,
          targetPosts,
          ...(input.platform ? { requestedPlatform: input.platform } : {}),
          query: issueQuery,
        }),
      );
    }
    return this.serializable(await this.analysis(workspaceId, analysis.id));
  }

  private async findExistingIssue(workspaceId: string, keyword: string) {
    const normalized = this.normalizeText(keyword);
    const candidates = await this.prisma.datasetAnalysis.findMany({
      where: {
        workspaceId,
        datasetFilter: { path: ["kind"], equals: "issue" },
      },
      select: { id: true, datasetFilter: true },
      orderBy: { updatedAt: "desc" },
    });
    return candidates.find((candidate) => {
      const filter = this.record(candidate.datasetFilter);
      return (
        typeof filter.issueKeyword === "string" &&
        this.normalizeText(filter.issueKeyword) === normalized
      );
    });
  }

  private uniqueIssuesByKeyword<T extends { id: string; title: string; datasetFilter: unknown }>(
    items: T[],
  ): T[] {
    const seen = new Set<string>();
    return items.filter((item) => {
      const filter = this.record(item.datasetFilter);
      const keyword =
        typeof filter.issueKeyword === "string"
          ? filter.issueKeyword
          : item.title.replace(/^Issue:\s*/i, "");
      const key = this.normalizeText(keyword) || item.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  private issueAiRecommendationTimeoutMs(): number {
    const configured = Number(process.env.SEARCH_ISSUE_AI_TIMEOUT_MS ?? 30_000);
    return Number.isFinite(configured)
      ? Math.min(45_000, Math.max(5_000, Math.trunc(configured)))
      : 30_000;
  }

  private async dispatchInitialIssueSources(input: {
    workspaceId: string;
    userId: string;
    analysisId: string;
    datasetKeywordId: string;
    masterTopicId: string;
    keyword: string;
    expandedTerms: string[];
    requiredTermGroups: string[][];
    posts: Array<{ id: string; platform: string }>;
    targetPosts: number;
    requestedPlatform?: string;
    query: DatasetPostsQueryDto;
  }): Promise<void> {
    try {
      await this.preemptAutomaticCollectorJobs(input.workspaceId, input.userId);
      const limits = this.issueSourceLimits(
        input.posts,
        input.targetPosts,
        input.requestedPlatform,
      );
      const dispatchPlatform = nextIssueSourcePlatform(PLATFORMS, limits);
      const jobs = await this.dispatchIssueSources(
        input.workspaceId,
        input.userId,
        input.analysisId,
        input.datasetKeywordId,
        input.masterTopicId,
        input.keyword,
        input.expandedTerms,
        input.requiredTermGroups,
        {
          ...(input.requestedPlatform ? { requestedPlatform: input.requestedPlatform } : {}),
          ...(dispatchPlatform ? { dispatchPlatform } : {}),
          limits,
          query: input.query,
          queryVariantIndex: 0,
        },
      );
      const latest = await this.prisma.datasetAnalysis.findUnique({
        where: { id: input.analysisId },
        select: { datasetStep: true },
      });
      if (!latest) return;
      await this.prisma.datasetAnalysis.update({
        where: { id: input.analysisId },
        data: {
          datasetStep: this.json({
            ...(latest.datasetStep as IssueDatasetStep),
            sourceJobIds: jobs.map((job) => job.registryJobId),
            sourceAttempts: jobs.length > 0 ? 1 : 0,
            sourcePlatformAttempts:
              dispatchPlatform && jobs.length > 0 ? { [dispatchPlatform]: 1 } : {},
            sourceStatus:
              jobs.length > 0 ? "collecting" : input.posts.length > 0 ? "partial" : "failed",
          }),
        },
      });
    } catch (error) {
      this.logger.warn(
        `Issue ${input.analysisId} tersimpan, tetapi dispatch awal gagal: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      await this.prisma.datasetAnalysis
        .update({
          where: { id: input.analysisId },
          data: {
            datasetStep: this.json({
              total: input.posts.length,
              platforms: this.countPlatforms(input.posts),
              postIds: input.posts.map((post) => post.id),
              sourceStatus: input.posts.length > 0 ? "partial" : "failed",
              sourceJobIds: [],
              sourceAttempts: 0,
              sourceLastTotal: input.posts.length,
              sourceStalledAttempts: 0,
              sourceEvaluatedAttempts: 0,
              sourceLastDeficit: this.issuePlatformDeficitTotal(
                input.posts,
                input.targetPosts,
                input.requestedPlatform,
              ),
              sourceRefreshPlatforms: this.issueMissingPlatforms(
                input.posts,
                input.targetPosts,
                input.requestedPlatform,
              ),
              sourceRefreshStartedAt: new Date().toISOString(),
              targetPosts: input.targetPosts,
              commentsStatus: "idle",
              generatedAt: new Date().toISOString(),
            } satisfies IssueDatasetStep),
          },
        })
        .catch(() => undefined);
    }
  }

  async issue(workspaceId: string, id: string, allowRefill = true) {
    const analysis = await this.analysis(workspaceId, id);
    const filter = this.record(analysis.datasetFilter);
    if (filter.kind === "period") {
      const step = this.record(analysis.datasetStep) as IssueDatasetStep;
      const commentJobs = await this.engineJobs(step.commentJobIds ?? []);
      const commentTerminal =
        commentJobs.length > 0 &&
        commentJobs.every((job) =>
          ([JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED] as JobStatus[]).includes(
            job.status,
          ),
        );
      let nextStep: IssueDatasetStep = {
        ...step,
        sourceStatus: "ready",
        targetPosts: step.total ?? step.postIds?.length ?? 0,
      };
      if (commentTerminal) {
        nextStep = {
          ...nextStep,
          commentsStatus: commentJobs.every((job) => job.status === JobStatus.FAILED)
            ? "failed"
            : "ready",
        };
      }
      if (JSON.stringify(nextStep) !== JSON.stringify(step)) {
        await this.prisma.datasetAnalysis.update({
          where: { id },
          data: { datasetStep: this.json(nextStep) },
        });
      }
      const postIds = nextStep.postIds ?? [];
      const loadedPosts = await this.prisma.datasetPost.findMany({
        where: { workspaceId, id: { in: postIds } },
        include: {
          masterTopic: { select: { id: true, name: true, category: true } },
          keyword: { select: { id: true, keyword: true } },
          comments: {
            orderBy: [
              { likeCount: "desc" },
              { replyCount: "desc" },
              { postedAt: "desc" },
              { externalId: "asc" },
            ],
            take: FINAL_TOP_COMMENT_LIMIT,
          },
          _count: { select: { snapshots: true, comments: true } },
        },
      });
      const postsById = new Map(loadedPosts.map((post) => [post.id, post]));
      return this.serializable({
        ...analysis,
        datasetStep: nextStep,
        posts: latestUniqueDatasetPosts(
          postIds.flatMap((postId) => {
            const post = postsById.get(postId);
            return post ? [post] : [];
          }),
        ),
        sourceJobs: [],
        commentJobs: commentJobs.map((job) => ({
          id: job.id,
          platform: job.engine.platform,
          status: job.status.toLowerCase(),
          errorMessage: job.errorMessage,
        })),
      });
    }
    if (filter.kind !== "issue") throw new NotFoundException("Search Issue tidak ditemukan");
    const step = this.record(analysis.datasetStep) as IssueDatasetStep;
    const sourceJobs = this.issueSourceCycleJobs(
      await this.issueSourceJobs(workspaceId, analysis.id, step.sourceJobIds ?? []),
      step.sourceRefreshStartedAt,
    );
    const commentJobs = await this.engineJobs(step.commentJobIds ?? []);
    const sourceTerminal =
      sourceJobs.length > 0 &&
      sourceJobs.every((job) =>
        ([JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED] as JobStatus[]).includes(
          job.status,
        ),
      );
    const commentTerminal =
      commentJobs.length > 0 &&
      commentJobs.every((job) =>
        ([JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED] as JobStatus[]).includes(
          job.status,
        ),
      );
    const terms = this.stringArray(filter.expandedTerms);
    const requiredTermGroups = this.termGroups(filter.requiredTermGroups);
    const targetPosts = this.positiveInteger(filter.targetPosts, 20, 100);
    const requestedPlatform = typeof filter.platform === "string" ? filter.platform : undefined;
    const issueQuery: DatasetPostsQueryDto = {
      ...(requestedPlatform ? { platform: requestedPlatform } : {}),
      ...(typeof filter.from === "string" ? { from: filter.from } : {}),
      ...(typeof filter.to === "string" ? { to: filter.to } : {}),
      range:
        filter.range === "all" ||
        filter.range === "7d" ||
        filter.range === "14d" ||
        filter.range === "30d"
          ? filter.range
          : "30d",
      ...(this.sortMetrics(filter.sortBy).length > 0
        ? { sortBy: this.sortMetrics(filter.sortBy).join(",") }
        : {}),
      relevanceMode: filter.relevanceMode === "broad" ? "broad" : "strict",
      ...(Array.isArray(filter.officialSources)
        ? { officialSources: this.normalizedOfficialSourceSelection(filter.officialSources) }
        : {}),
    };
    // Once the saved selection has reached its quota, use its persisted IDs. A broad
    // relevance re-query can take tens of seconds on a large Dataset Center and made
    // a normal browser refresh look like missing output. Active/partial issues still
    // re-query so freshly ingested records appear during polling.
    const posts =
      step.sourceStatus === "ready" && (step.postIds?.length ?? 0) > 0
        ? await this.prisma.datasetPost.findMany({
            where: { workspaceId, id: { in: step.postIds ?? [] }, archivedAt: null },
            select: { id: true, platform: true },
          })
        : await this.findIssuePosts(
            workspaceId,
            terms,
            issueQuery,
            requiredTermGroups,
            targetPosts,
            typeof filter.datasetKeywordId === "string" ? filter.datasetKeywordId : undefined,
          );
    const platformDeficits = this.issuePlatformDeficits(posts, targetPosts, requestedPlatform);
    const currentDeficit = this.issuePlatformDeficitTotal(posts, targetPosts, requestedPlatform);
    const refreshPendingPlatforms = this.pendingIssueRefreshPlatforms(
      sourceJobs,
      step.sourceRefreshPlatforms,
      requestedPlatform,
      step.sourceRefreshStartedAt,
    ).filter((platform) => (platformDeficits[platform] ?? 0) > 0);
    const currentSourceWork = currentDeficit;
    const needsMore = currentSourceWork > 0;
    const sourceActive = sourceJobs.some((job) =>
      ([JobStatus.CREATED, JobStatus.QUEUED, JobStatus.RUNNING] as JobStatus[]).includes(
        job.status,
      ),
    );
    const sourceAttempts = step.sourceAttempts ?? 0;
    const sourcePlatformAttempts = { ...(step.sourcePlatformAttempts ?? {}) };
    let replacementJobIds = step.sourceJobIds ?? [];
    let nextAttempts = sourceAttempts;
    let sourceLastTotal = step.sourceLastTotal ?? 0;
    let sourceStalledAttempts =
      step.sourceEvaluatedAttempts === undefined ? 0 : (step.sourceStalledAttempts ?? 0);
    let sourceEvaluatedAttempts = step.sourceEvaluatedAttempts ?? 0;
    let sourceLastDeficit = step.sourceLastDeficit ?? currentSourceWork;
    let sourceStatus: IssueDatasetStep["sourceStatus"];
    const dispatchAgeMs = step.generatedAt
      ? Date.now() - new Date(step.generatedAt).getTime()
      : Number.POSITIVE_INFINITY;
    const sourceDispatchPending =
      step.sourceStatus === "collecting" &&
      sourceJobs.length === 0 &&
      sourceAttempts > 0 &&
      Number.isFinite(dispatchAgeMs) &&
      dispatchAgeMs < 120_000;
    const canRefill =
      !sourceActive && !sourceDispatchPending && (sourceTerminal || sourceJobs.length === 0);
    // A completed dispatch is evaluated once. Repeated HTTP polling is not a failed attempt.
    if (canRefill && sourceAttempts > sourceEvaluatedAttempts) {
      const madeProgress = posts.length > sourceLastTotal || currentSourceWork < sourceLastDeficit;
      sourceStalledAttempts = madeProgress ? 0 : sourceStalledAttempts + 1;
      sourceLastTotal = posts.length;
      sourceLastDeficit = currentSourceWork;
      sourceEvaluatedAttempts = sourceAttempts;
    }
    if (
      allowRefill &&
      canRefill &&
      needsMore &&
      this.canRefillIssueSources(
        sourceAttempts,
        sourceStalledAttempts,
        refreshPendingPlatforms.length,
      )
    ) {
      try {
        await this.preemptAutomaticCollectorJobs(workspaceId, analysis.createdBy);
        const limits = this.issueSourceLimits(posts, targetPosts, requestedPlatform);
        const dispatchPlatform = nextIssueSourcePlatform(PLATFORMS, limits, sourcePlatformAttempts);
        const refillJobs =
          (await this.runIssueSourceDispatch(analysis.id, () =>
            this.dispatchIssueSources(
              workspaceId,
              analysis.createdBy,
              analysis.id,
              typeof filter.datasetKeywordId === "string" ? filter.datasetKeywordId : "",
              typeof filter.masterTopicId === "string" ? filter.masterTopicId : "",
              typeof filter.issueKeyword === "string" ? filter.issueKeyword : analysis.title,
              terms,
              requiredTermGroups,
              {
                ...(requestedPlatform ? { requestedPlatform } : {}),
                ...(dispatchPlatform ? { dispatchPlatform } : {}),
                limits,
                query: issueQuery,
                queryVariantIndex: dispatchPlatform
                  ? (sourcePlatformAttempts[dispatchPlatform] ?? 0)
                  : 0,
              },
            ),
          )) ?? [];
        replacementJobIds = refillJobs.map((job) => job.registryJobId);
        nextAttempts += refillJobs.length > 0 ? 1 : 0;
        if (dispatchPlatform && refillJobs.length > 0) {
          sourcePlatformAttempts[dispatchPlatform] =
            (sourcePlatformAttempts[dispatchPlatform] ?? 0) + 1;
        }
        sourceStatus =
          refillJobs.length > 0 ? "collecting" : posts.length > 0 ? "partial" : "empty";
      } catch (error) {
        this.logger.warn(
          `Refill issue ${analysis.id} gagal tanpa menggagalkan halaman: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        sourceStatus = posts.length > 0 ? "partial" : "failed";
      }
    } else {
      sourceStatus = !needsMore
        ? "ready"
        : sourceActive
          ? "collecting"
          : !allowRefill && step.sourceStatus === "collecting" && sourceJobs.length === 0
            ? "collecting"
            : posts.length > 0
              ? "partial"
              : sourceJobs.some((job) => job.status === JobStatus.FAILED)
                ? "failed"
                : "empty";
    }
    let nextStep: IssueDatasetStep = {
      ...step,
      total: posts.length,
      platforms: this.countPlatforms(posts),
      postIds: posts.map((post) => post.id),
      sourceStatus,
      sourceJobIds: replacementJobIds,
      sourceAttempts: nextAttempts,
      sourcePlatformAttempts,
      sourceLastTotal,
      sourceStalledAttempts,
      sourceEvaluatedAttempts,
      sourceLastDeficit,
      sourceRefreshPlatforms: needsMore ? refreshPendingPlatforms : [],
      targetPosts,
      generatedAt: step.generatedAt ?? new Date().toISOString(),
    };
    if (commentTerminal) {
      nextStep = {
        ...nextStep,
        commentsStatus: commentJobs.every((job) => job.status === JobStatus.FAILED)
          ? "failed"
          : "ready",
      };
    }
    if (JSON.stringify(nextStep) !== JSON.stringify(step)) {
      nextStep = { ...nextStep, generatedAt: new Date().toISOString() };
      await this.prisma.datasetAnalysis.update({
        where: { id },
        data: { datasetStep: this.json(nextStep) },
      });
    }
    const postIds = nextStep.postIds ?? [];
    const loadedPosts = await this.prisma.datasetPost.findMany({
      where: { workspaceId, id: { in: postIds } },
      include: {
        masterTopic: { select: { id: true, name: true, category: true } },
        keyword: { select: { id: true, keyword: true } },
        comments: {
          orderBy: [
            { likeCount: "desc" },
            { replyCount: "desc" },
            { postedAt: "desc" },
            { externalId: "asc" },
          ],
          take: FINAL_TOP_COMMENT_LIMIT,
        },
        _count: { select: { snapshots: true, comments: true } },
      },
    });
    const postsById = new Map(loadedPosts.map((post) => [post.id, post]));
    const responsePosts = latestUniqueDatasetPosts(
      postIds.flatMap((postId) => {
        const post = postsById.get(postId);
        return post ? [post] : [];
      }),
    );
    const responseSourceJobs = this.issueSourceCycleJobs(
      nextStep.sourceJobIds === step.sourceJobIds
        ? sourceJobs
        : await this.issueSourceJobs(workspaceId, analysis.id, nextStep.sourceJobIds ?? []),
      nextStep.sourceRefreshStartedAt,
    );
    return this.serializable({
      ...analysis,
      datasetStep: nextStep,
      posts: responsePosts,
      sourceJobs: responseSourceJobs.map((job) => ({
        id: job.id,
        platform: job.engine.platform,
        status: job.status.toLowerCase(),
        errorMessage: job.errorMessage,
      })),
      commentJobs: commentJobs.map((job) => ({
        id: job.id,
        platform: job.engine.platform,
        status: job.status.toLowerCase(),
        errorMessage: job.errorMessage,
      })),
    });
  }

  async refreshIssue(workspaceId: string, id: string) {
    const analysis = await this.analysis(workspaceId, id);
    const filter = this.record(analysis.datasetFilter);
    if (filter.kind !== "issue") {
      throw new NotFoundException("Search Issue tidak ditemukan");
    }
    const step = this.record(analysis.datasetStep) as IssueDatasetStep;
    const jobs = await this.issueSourceJobs(workspaceId, analysis.id, step.sourceJobIds ?? []);
    const hasActiveJob = jobs.some((job) =>
      ([JobStatus.CREATED, JobStatus.QUEUED, JobStatus.RUNNING] as JobStatus[]).includes(
        job.status,
      ),
    );
    if (hasActiveJob) return this.issue(workspaceId, id);

    await this.preemptAutomaticCollectorJobs(workspaceId, analysis.createdBy);

    if (typeof filter.datasetKeywordId === "string") {
      await this.prisma.datasetKeyword.updateMany({
        where: {
          workspaceId,
          id: filter.datasetKeywordId,
          active: true,
          pausedAt: null,
          deletedAt: null,
        },
        data: {
          priority: 5,
          status: DatasetKeywordStatus.WAITING,
          nextCrawlAt: null,
          errorMessage: null,
        },
      });
    }
    await this.prisma.datasetAnalysis.update({
      where: { id },
      data: {
        datasetStep: this.json({
          ...step,
          sourceJobIds: [],
          sourceAttempts: 0,
          sourcePlatformAttempts: {},
          sourceStalledAttempts: 0,
          sourceEvaluatedAttempts: 0,
          sourceLastDeficit: Number.MAX_SAFE_INTEGER,
          sourceLastTotal: Math.max(0, (step.total ?? 0) - 1),
          sourceRefreshPlatforms: this.issuePlatforms(
            typeof filter.platform === "string" ? filter.platform : undefined,
          ),
          sourceRefreshStartedAt: new Date().toISOString(),
          sourceStatus: "collecting",
          generatedAt: new Date().toISOString(),
        } satisfies IssueDatasetStep),
      },
    });
    return this.issue(workspaceId, id);
  }

  async removeIssue(workspaceId: string, userId: string, id: string) {
    this.deletingIssueIds.add(id);
    try {
      await this.issueSourceDispatches.get(id)?.catch(() => undefined);
      const issue = await this.issue(workspaceId, id, false);
      const activeJobs = [...issue.sourceJobs, ...issue.commentJobs].filter((job) =>
        ["created", "queued", "running"].includes(job.status),
      );
      await Promise.allSettled(
        activeJobs.map((job) =>
          this.engines.cancel(workspaceId, userId, job.platform, job.id, undefined, {
            force: true,
          }),
        ),
      );
      await this.prisma.datasetAnalysis.deleteMany({ where: { id, workspaceId } });
      return { id, deleted: true, cancelledJobs: activeJobs.length };
    } finally {
      this.deletingIssueIds.delete(id);
    }
  }

  private runIssueSourceDispatch<T>(
    analysisId: string,
    operation: () => Promise<T>,
  ): Promise<T | null> {
    if (this.deletingIssueIds.has(analysisId)) return Promise.resolve(null);

    const previous = this.issueSourceDispatches.get(analysisId) ?? Promise.resolve();
    const result = previous
      .catch(() => undefined)
      .then(async () => {
        if (this.deletingIssueIds.has(analysisId)) return null;
        return operation();
      });
    const tracked = result.then(
      () => undefined,
      () => undefined,
    );
    this.issueSourceDispatches.set(analysisId, tracked);
    void tracked.finally(() => {
      if (this.issueSourceDispatches.get(analysisId) === tracked) {
        this.issueSourceDispatches.delete(analysisId);
      }
    });
    return result;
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
    return {
      items: await this.prisma.datasetAnalysis.findMany({
        where: { workspaceId },
        include: { masterTopic: { select: { name: true, category: true } } },
        orderBy: { updatedAt: "desc" },
        take: 100,
      }),
    };
  }

  async analysis(workspaceId: string, id: string) {
    const item = await this.prisma.datasetAnalysis.findFirst({
      where: { id, workspaceId },
      include: { masterTopic: true },
    });
    if (!item) throw new NotFoundException("Analisis tidak ditemukan");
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
      const scopedWorkflow =
        filter.kind === "issue" || filter.kind === "post" || filter.kind === "period";
      const savedContext = [filter.summaryContext, filter.sentimentContext, filter.analysisContext]
        .find((value): value is string => typeof value === "string" && value.trim().length > 0)
        ?.trim();
      const effectiveUserContext = userContext?.trim() || savedContext || "";
      const datasetStep = this.record(analysis.datasetStep) as IssueDatasetStep;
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
          // old executive report prevents Search Issue from displaying or
          // copying a WA brief that belongs to a previous summary version.
          ...(step === "summary" && scopedWorkflow ? { finalStep: Prisma.DbNull } : {}),
          datasetFilter: this.json(nextFilter),
          status: step === "final" ? DatasetAnalysisStatus.COMPLETED : DatasetAnalysisStatus.DRAFT,
        },
      });
      if (step === "final") {
        const investigation = await this.collectorInvestigation(workspaceId, analysis.createdBy);
        const issueKeyword =
          typeof nextFilter.issueKeyword === "string"
            ? nextFilter.issueKeyword
            : analysis.title.replace(/^Issue:\s*/i, "");
        const report = await this.reports.create(workspaceId, analysis.createdBy, {
          investigationId: investigation.id,
          title: `Executive Alert - ${issueKeyword}`,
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
              queries: issueSearchQueryVariants(issueKeyword),
              context: effectiveUserContext,
              sourceCount: enrichedItems.length,
              generatedAt: new Date().toISOString(),
              source: "search_issue",
              analysisId: analysis.id,
            },
            sources: enrichedItems.map((post) => ({
              platform: String(post.platform ?? "news").toLocaleLowerCase(),
              query: issueKeyword,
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

  async reanalyzeIssueIntelligence(workspaceId: string, id: string) {
    const analysis = await this.analysis(workspaceId, id);
    const filter = this.record(analysis.datasetFilter);
    if (!["issue", "post", "period"].includes(String(filter.kind ?? ""))) {
      throw new BadRequestException(
        "Analisis ulang terpadu hanya tersedia untuk Search Issue dan analisis dataset terarah",
      );
    }
    if (!analysis.sentimentStep) {
      throw new BadRequestException(
        "Jalankan analisis Pro & Kontra sebelum analisis ulang terpadu",
      );
    }
    const summaryContext =
      typeof filter.summaryContext === "string" && filter.summaryContext.trim()
        ? filter.summaryContext.trim()
        : "Rangkum opini publik terhadap issue ini, jelaskan isu utama, pola kelompok pro, kontra, dan netral, serta implikasinya.";

    // Keep the sequence explicit: the executive report and WA brief must be
    // derived from the newly persisted summary, never from an older version.
    // If a later AI stage fails, restore both prior artifacts so the page can
    // never mix a new summary with an old executive report.
    try {
      await this.runAnalysisStep(workspaceId, id, "summary", summaryContext, true);
      return await this.runAnalysisStep(workspaceId, id, "final", undefined, true);
    } catch (error) {
      await this.prisma.datasetAnalysis.update({
        where: { id },
        data: {
          summaryStep: analysis.summaryStep ?? Prisma.DbNull,
          finalStep: analysis.finalStep ?? Prisma.DbNull,
          datasetFilter: this.json(analysis.datasetFilter),
          status: analysis.status,
          errorMessage: error instanceof Error ? error.message.slice(0, 2_000) : "AI gagal",
        },
      });
      throw error;
    }
  }

  async startIssueReanalysis(workspaceId: string, id: string) {
    await this.analysis(workspaceId, id);
    const active = [...this.issueReanalysisJobs.values()].find(
      (job) =>
        job.workspaceId === workspaceId && job.analysisId === id && job.status === "PROCESSING",
    );
    if (active) return this.serializeIssueReanalysisJob(active);

    const job: IssueReanalysisJob = {
      id: randomUUID(),
      workspaceId,
      analysisId: id,
      status: "PROCESSING",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      errorMessage: null,
    };
    this.issueReanalysisJobs.set(job.id, job);
    void this.reanalyzeIssueIntelligence(workspaceId, id)
      .then(() => {
        const current = this.issueReanalysisJobs.get(job.id);
        if (!current) return;
        current.status = "COMPLETED";
        current.finishedAt = new Date().toISOString();
      })
      .catch((error: unknown) => {
        const current = this.issueReanalysisJobs.get(job.id);
        if (!current) return;
        const message = error instanceof Error ? error.message : "Analisis ulang AI gagal";
        current.status = "FAILED";
        current.finishedAt = new Date().toISOString();
        current.errorMessage = message;
        this.logger.error(
          `Search Issue reanalysis ${job.id} failed for analysis ${id}: ${message}`,
        );
      });
    return this.serializeIssueReanalysisJob(job);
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

  async issueReanalysisStatus(workspaceId: string, id: string, jobId: string) {
    await this.analysis(workspaceId, id);
    const job = this.issueReanalysisJobs.get(jobId);
    if (!job || job.workspaceId !== workspaceId || job.analysisId !== id) {
      throw new NotFoundException("Job analisis ulang tidak ditemukan atau API baru dimulai ulang");
    }
    return {
      ...this.serializeIssueReanalysisJob(job),
      ...(job.status === "COMPLETED" ? { analysis: await this.analysis(workspaceId, id) } : {}),
    };
  }

  private serializeIssueReanalysisJob(job: IssueReanalysisJob) {
    return {
      id: job.id,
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
    const scopedStep = this.record(analysis.datasetStep) as IssueDatasetStep;
    const scopedWorkflow =
      filter.kind === "issue" || filter.kind === "post" || filter.kind === "period";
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
    if (filter.kind === "issue") {
      const missingPosts = dataset.items.filter(
        (post) =>
          post.platform !== "news" &&
          Boolean(post.sourceUrl) &&
          "_count" in post &&
          Boolean(post._count) &&
          post._count.comments < 10,
      );
      const pending = ISSUE_COMMENT_PLATFORM_ORDER.flatMap((platform) => {
        const postIds = missingPosts
          .filter((post) => post.platform === platform)
          .map((post) => post.id);
        return postIds.length > 0 ? [{ platform, postIds }] : [];
      });
      const sequence: IssueCommentSequence = {
        pending,
        completedJobIds: [],
        failedPostIds: [],
        startedAt: new Date().toISOString(),
      };
      const nextStep: IssueDatasetStep = {
        ...scopedStep,
        commentJobIds: [],
        commentPostIds: requestedPostIds,
        commentsStatus: pending.length > 0 ? "collecting" : "ready",
        commentSequence: sequence,
      };
      await this.prisma.datasetAnalysis.update({
        where: { id: analysisId },
        data: { datasetStep: this.json(nextStep) },
      });
      if (pending.length === 0) return { queued: 0, jobs: [] };
      const advancedStep = await this.advanceIssueCommentSequence(
        workspaceId,
        userId,
        analysisId,
        nextStep,
      );
      const activeJobIds = advancedStep.commentSequence?.active?.jobIds ?? [];
      return {
        queued: activeJobIds.length,
        jobs: await this.engineJobs(activeJobIds),
        sequence: advancedStep.commentSequence,
      };
    }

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

  async advancePendingIssueCommentSequences(workspaceId: string): Promise<number> {
    const analyses = await this.prisma.datasetAnalysis.findMany({
      where: {
        workspaceId,
        datasetStep: { path: ["commentsStatus"], equals: "collecting" },
      },
      select: { id: true, createdBy: true, datasetFilter: true, datasetStep: true },
      take: 25,
    });
    let advanced = 0;
    for (const analysis of analyses) {
      if (this.record(analysis.datasetFilter).kind !== "issue") continue;
      const before = this.record(analysis.datasetStep) as IssueDatasetStep;
      const after = await this.advanceIssueCommentSequence(
        workspaceId,
        analysis.createdBy,
        analysis.id,
        before,
      );
      if (JSON.stringify(before.commentSequence) !== JSON.stringify(after.commentSequence)) {
        advanced += 1;
      }
    }
    return advanced;
  }

  async startNextReadyIssueCommentSequence(workspaceId: string, userId: string): Promise<boolean> {
    const analyses = await this.prisma.datasetAnalysis.findMany({
      where: {
        workspaceId,
        datasetFilter: { path: ["kind"], equals: "issue" },
      },
      orderBy: { updatedAt: "desc" },
      select: { id: true, title: true, datasetFilter: true, datasetStep: true },
    });
    const analysis = this.uniqueIssuesByKeyword(analyses).find((candidate) => {
      const step = this.record(candidate.datasetStep);
      return step.sourceStatus === "ready" && step.commentsStatus === "idle";
    });
    if (!analysis) return false;
    await this.scrapeComments(workspaceId, userId, analysis.id);
    return true;
  }

  private async advanceIssueCommentSequence(
    workspaceId: string,
    userId: string,
    analysisId: string,
    suppliedStep: IssueDatasetStep,
  ): Promise<IssueDatasetStep> {
    if (this.issueCommentSequenceLocks.has(analysisId)) {
      const current = await this.prisma.datasetAnalysis.findFirst({
        where: { id: analysisId, workspaceId },
        select: { datasetStep: true },
      });
      return current ? (this.record(current.datasetStep) as IssueDatasetStep) : suppliedStep;
    }

    this.issueCommentSequenceLocks.add(analysisId);
    try {
      const current = await this.prisma.datasetAnalysis.findFirst({
        where: { id: analysisId, workspaceId },
        select: { datasetStep: true },
      });
      const currentStep = current
        ? (this.record(current.datasetStep) as IssueDatasetStep)
        : suppliedStep;
      return await this.advanceIssueCommentSequenceUnlocked(
        workspaceId,
        userId,
        analysisId,
        currentStep,
      );
    } finally {
      this.issueCommentSequenceLocks.delete(analysisId);
    }
  }

  private async advanceIssueCommentSequenceUnlocked(
    workspaceId: string,
    userId: string,
    analysisId: string,
    suppliedStep: IssueDatasetStep,
  ): Promise<IssueDatasetStep> {
    const sequence = suppliedStep.commentSequence;
    if (!sequence || suppliedStep.commentsStatus !== "collecting") return suppliedStep;

    const nextSequence: IssueCommentSequence = {
      ...sequence,
      pending: sequence.pending.map((batch) => ({ ...batch, postIds: [...batch.postIds] })),
      completedJobIds: [...sequence.completedJobIds],
      failedPostIds: [...sequence.failedPostIds],
      ...(sequence.active
        ? {
            active: {
              ...sequence.active,
              postIds: [...sequence.active.postIds],
              jobIds: [...sequence.active.jobIds],
            },
          }
        : {}),
    };

    if (nextSequence.active) {
      const activeJobs = await this.engineJobs(nextSequence.active.jobIds);
      const terminal =
        activeJobs.length > 0 && activeJobs.every((job) => this.isCommentJobTerminal(job.status));
      if (!terminal) return suppliedStep;
      nextSequence.completedJobIds = [
        ...new Set([...nextSequence.completedJobIds, ...nextSequence.active.jobIds]),
      ];
      const failed = activeJobs.every(
        (job) => job.status === JobStatus.FAILED || job.status === JobStatus.CANCELLED,
      );
      if (failed) {
        nextSequence.failedPostIds = [
          ...new Set([...nextSequence.failedPostIds, ...nextSequence.active.postIds]),
        ];
      }
      delete nextSequence.active;
    }

    const activeScheduledMissions = await this.prisma.schedulerExecution.count({
      where: {
        workspaceId,
        status: {
          in: [JobStatus.CREATED, JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.RETRYING],
        },
      },
    });
    if (activeScheduledMissions > 0 && !nextSequence.active) {
      const deferredStep: IssueDatasetStep = {
        ...suppliedStep,
        commentJobIds: [...new Set(nextSequence.completedJobIds)],
        commentsStatus: "collecting",
        commentSequence: nextSequence,
      };
      if (JSON.stringify(deferredStep) !== JSON.stringify(suppliedStep)) {
        await this.prisma.datasetAnalysis.update({
          where: { id: analysisId },
          data: { datasetStep: this.json(deferredStep) },
        });
      }
      return deferredStep;
    }

    while (!nextSequence.active && nextSequence.pending.length > 0) {
      const [batch, ...remaining] = nextSequence.pending;
      nextSequence.pending = remaining;
      if (!batch) continue;
      const posts = await this.prisma.datasetPost.findMany({
        where: { workspaceId, id: { in: batch.postIds }, platform: batch.platform },
        include: { _count: { select: { comments: true } } },
      });
      const missingPosts = posts.filter((post) => post.sourceUrl && post._count.comments < 10);
      if (missingPosts.length === 0) continue;
      try {
        const jobs = await this.queueCommentJobs(workspaceId, userId, missingPosts);
        const jobIds = jobs
          .map((job) =>
            typeof job === "object" && job !== null && "registryJobId" in job
              ? String(job.registryJobId)
              : null,
          )
          .filter((value): value is string => Boolean(value));
        if (jobIds.length === 0) {
          nextSequence.failedPostIds = [
            ...new Set([...nextSequence.failedPostIds, ...missingPosts.map((post) => post.id)]),
          ];
          continue;
        }
        nextSequence.active = {
          platform: batch.platform,
          postIds: missingPosts.map((post) => post.id),
          jobIds,
        };
      } catch (error) {
        this.logger.warn(
          `Antrean komentar ${batch.platform} untuk issue ${analysisId} gagal: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        nextSequence.failedPostIds = [
          ...new Set([...nextSequence.failedPostIds, ...missingPosts.map((post) => post.id)]),
        ];
      }
    }

    const currentJobIds = nextSequence.active?.jobIds ?? [];
    const allJobIds = [...new Set([...nextSequence.completedJobIds, ...currentJobIds])];
    const finished = !nextSequence.active && nextSequence.pending.length === 0;
    const nextStep: IssueDatasetStep = {
      ...suppliedStep,
      commentJobIds: allJobIds,
      commentsStatus: finished
        ? allJobIds.length === 0 && nextSequence.failedPostIds.length > 0
          ? "failed"
          : "ready"
        : "collecting",
      commentSequence: nextSequence,
    };
    await this.prisma.datasetAnalysis.update({
      where: { id: analysisId },
      data: { datasetStep: this.json(nextStep) },
    });
    return nextStep;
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

  private issueTerms(
    keyword: string,
    topicName: string,
    recommendation: Awaited<ReturnType<ReportAiService["recommendSearchTerms"]>>,
  ): string[] {
    const exactTerms = keyword
      .split(",")
      .map((value) => value.replace(/\s+/g, " ").trim())
      .filter(
        (value, index, values) =>
          value.length >= 2 &&
          value.length <= 120 &&
          values.findIndex(
            (candidate) => candidate.toLocaleLowerCase() === value.toLocaleLowerCase(),
          ) === index,
      )
      .slice(0, 10);
    const normalizedKeyword = this.normalizeText(keyword);
    const normalizedTopic = this.normalizeText(topicName);
    const topicCandidates = MASTER_TOPICS.map((topic) => ({
      ...topic,
      id: `${topic.category}:${topic.name}`,
    }));
    const recommendationTerms = [
      ...recommendation.queries,
      ...recommendation.platformQueries.instagram,
      ...recommendation.platformQueries.tiktok,
      ...recommendation.platformQueries.news,
    ].filter((value) => {
      const normalizedValue = this.normalizeText(value);
      const match = matchMasterTopic(value, topicCandidates);
      if (match && this.normalizeText(match.topic.name) !== normalizedTopic) return false;
      return (
        normalizedValue.includes(normalizedKeyword) ||
        (match && this.normalizeText(match.topic.name) === normalizedTopic)
      );
    });
    const broadTerms = [
      ...new Set(
        [keyword, topicName, ...deterministicExpansions(topicName), ...recommendationTerms]
          .map((value) =>
            value
              .replace(/\s+-filter:retweets.*$/i, "")
              .replace(/\b(?:from|intitle):[^\s]+/gi, " ")
              .replace(/[()"]/g, " ")
              .replace(/\s+/g, " ")
              .trim(),
          )
          .filter((value) => value.length >= 3 && value.length <= 120),
      ),
    ].slice(0, 20);
    void broadTerms;
    return exactTerms;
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

  private async findIssuePosts(
    workspaceId: string,
    terms: string[],
    query: DatasetPostsQueryDto = {},
    _requiredTermGroups: string[][] = [],
    targetPosts = 100,
    datasetKeywordId?: string,
  ) {
    void _requiredTermGroups;
    const searchableTerms = terms
      .map((term) => term.trim())
      .filter((term) => term.length >= 3)
      .slice(0, 20);
    if (searchableTerms.length === 0) return [];
    const newsAcronyms = [
      ...new Set(
        searchableTerms
          .map((term) => evidenceQueryAcronym(term))
          .filter((term): term is string => Boolean(term)),
      ),
    ];
    const postedAt = this.postedAtFilter(query);
    const officialMedia = this.selectedOfficialMedia(query.officialSources);
    const selectedMediaFilter: Prisma.DatasetPostWhereInput | null =
      query.relevanceMode !== "broad" && officialMedia.length > 0
        ? {
            OR: officialMedia.flatMap((source) => [
              {
                platform: "instagram",
                authorUsername: { equals: source.instagram, mode: "insensitive" as const },
              },
              {
                platform: "tiktok",
                authorUsername: { equals: source.tiktok, mode: "insensitive" as const },
              },
              {
                platform: "twitter",
                authorUsername: { equals: source.twitter, mode: "insensitive" as const },
              },
              {
                platform: "news",
                OR: [
                  {
                    sourceUrl: { contains: source.newsDomain, mode: "insensitive" as const },
                  },
                  {
                    authorDisplayName: { contains: source.name, mode: "insensitive" as const },
                  },
                  {
                    authorDisplayName: {
                      contains: source.tiktok,
                      mode: "insensitive" as const,
                    },
                  },
                ],
              },
            ]),
          }
        : null;
    const officialScope: Prisma.DatasetPostWhereInput =
      query.relevanceMode !== "broad"
        ? { official: true }
        : query.platform === "news"
          ? { official: true }
          : query.platform
            ? {}
            : {
                OR: [{ platform: { not: "news" } }, { platform: "news", official: true }],
              };
    const candidates = await this.prisma.datasetPost.findMany({
      where: {
        workspaceId,
        archivedAt: null,
        ...officialScope,
        ...(query.platform ? { platform: query.platform } : {}),
        ...(postedAt ? { postedAt } : {}),
        AND: [
          {
            OR: [
              ...(datasetKeywordId ? [{ keywordId: datasetKeywordId }] : []),
              ...searchableTerms.map((term) => ({
                text: { contains: term, mode: "insensitive" as const },
              })),
              ...newsAcronyms.map((acronym) => ({
                platform: "news",
                text: { contains: acronym, mode: "insensitive" as const },
              })),
            ],
          },
          ...(selectedMediaFilter ? [selectedMediaFilter] : []),
        ],
      },
      orderBy: this.postOrderBy(query.sortBy),
      take: Math.max(100, Math.min(800, targetPosts * 8)),
    });
    const uniqueCandidates = latestUniqueDatasetPosts(candidates);
    const rankedCandidates =
      query.relevanceMode === "broad"
        ? PLATFORMS.flatMap((platform) => {
            const platformCandidates = uniqueCandidates.filter(
              (candidate) => candidate.platform === platform,
            );
            const sourceAcceptedCandidates =
              platform === "news"
                ? platformCandidates.filter((candidate) => candidate.official !== false)
                : platformCandidates;
            const resolution = resolveEvidenceQuery(
              searchableTerms[0] ?? "",
              sourceAcceptedCandidates,
            );
            this.logger.debug(
              JSON.stringify({
                event: "issue_query_resolution",
                platform,
                analysisMode: "broad",
                rawQuery: resolution.rawQuery,
                normalizedQuery: resolution.normalizedQuery,
                state: resolution.state,
                resolvedEntity: resolution.resolvedEntity,
                activeVariants: resolution.activeVariants,
                candidates: resolution.candidates.slice(0, 5).map((candidate) => ({
                  value: candidate.value,
                  confidence: candidate.confidence,
                  supportCount: candidate.supportCount,
                })),
                ...resolution.observability,
              }),
            );
            const ranked = rankGeneralSearchCandidates(
              sourceAcceptedCandidates,
              searchableTerms[0] ?? "",
              targetPosts,
              this.sortMetrics(query.sortBy),
            );
            this.logger.debug(
              JSON.stringify({
                event: "general_search_pipeline",
                platform,
                keyword: searchableTerms[0] ?? "",
                normalizedQuery: resolution.normalizedQuery,
                activeVariants: resolution.activeVariants,
                candidateCount: platformCandidates.length,
                resolverAccepted: resolution.observability.acceptedCount,
                relevanceAccepted: ranked.length,
                qualityAccepted: ranked.length,
                qualityPreferred: ranked.filter((item) =>
                  ["STRONG", "QUALIFIED"].includes(String(item.sample_quality ?? "")),
                ).length,
                duplicateRemoved: resolution.observability.duplicateCount,
                sourceAccepted: platform === "news" ? sourceAcceptedCandidates.length : undefined,
                finalReturned: ranked.length,
              }),
            );
            return ranked;
          })
        : uniqueCandidates;
    return this.balanceIssuePosts(rankedCandidates, targetPosts, query.platform);
  }

  private async dispatchIssueSources(
    workspaceId: string,
    userId: string,
    analysisId: string,
    keywordId: string,
    masterTopicId: string,
    keyword: string,
    expandedTerms: string[],
    _requiredTermGroups: string[][],
    options: {
      requestedPlatform?: string;
      dispatchPlatform?: DatasetPlatform;
      limits: Partial<Record<DatasetPlatform, number>>;
      query: Pick<
        DatasetPostsQueryDto,
        "from" | "to" | "range" | "relevanceMode" | "officialSources"
      >;
      queryVariantIndex?: number;
    },
  ) {
    const investigation = await this.collectorInvestigation(workspaceId, userId);
    const requestedPlatform = options.requestedPlatform;
    const platforms: DatasetPlatform[] = options.dispatchPlatform
      ? [options.dispatchPlatform]
      : PLATFORMS.includes(requestedPlatform as DatasetPlatform)
        ? [requestedPlatform as DatasetPlatform]
        : [...PLATFORMS];
    const relevanceMode = options.query.relevanceMode === "broad" ? "broad" : "strict";
    const jobs: Array<Awaited<ReturnType<EngineService["crawl"]>>> = [];
    const queryVariants =
      relevanceMode === "broad"
        ? await this.issueEvidenceQueryVariants(workspaceId, keywordId, keyword)
        : issueSearchQueryVariants(keyword);
    const queryVariant =
      queryVariants[(options.queryVariantIndex ?? 0) % Math.max(1, queryVariants.length)] ??
      issueSearchQueryVariant(keyword, 0);
    if (!queryVariant) return jobs;
    const officialMedia = this.selectedOfficialMedia(options.query.officialSources);
    for (const platform of platforms) {
      const requested = Math.min(40, Math.max(0, options.limits[platform] ?? 0));
      if (requested === 0) continue;
      const platformExpandedTerms =
        platform === "news"
          ? issueNewsSearchTerms(keyword, expandedTerms)
          : relevanceMode === "broad"
            ? (options.queryVariantIndex ?? 0) === 0 && expandedTerms.length > 0
              ? expandedTerms
              : queryVariants
            : expandedTerms.length > 0
              ? expandedTerms
              : [queryVariant];
      const platformQueryVariant =
        platform === "news"
          ? issueNewsSearchQueryVariant(keyword, expandedTerms, options.queryVariantIndex ?? 0)
          : queryVariant;
      if (!platformQueryVariant) continue;
      const fetchLimit = issueSourceFetchLimit(requested);
      const dateParams = {
        ...(options.query.from
          ? {
              date_from: this.engineDate(options.query.from),
              start_date: this.engineDate(options.query.from),
            }
          : {}),
        ...(options.query.to
          ? {
              date_to: this.engineDate(options.query.to),
              end_date: this.engineDate(options.query.to),
            }
          : {}),
      };
      try {
        jobs.push(
          await this.engines.crawl(workspaceId, userId, platform, {
            investigationId: investigation.id,
            actor: platform === "twitter" ? "twitter_search_tweets" : "keyword_search",
            mode: "async",
            params: {
              keyword: platformQueryVariant,
              ...(platform === "news"
                ? {
                    max_articles: fetchLimit,
                    fetch_full_text: false,
                    use_playwright: false,
                  }
                : platform === "twitter"
                  ? { limit: fetchLimit, lang: "id", product: "Top" }
                  : { max_posts: fetchLimit }),
              lookback_days: this.rangeDays(options.query.range),
              media_only: platform === "news" || relevanceMode === "strict",
              relevance_mode: relevanceMode,
              preserve_unfiltered: true,
              ...(platform === "news"
                ? {
                    official_media_domains: officialMedia.map((source) => source.newsDomain),
                  }
                : relevanceMode === "strict"
                  ? {
                      official_media_accounts: officialMedia.map((source) =>
                        platform === "twitter"
                          ? source.twitter
                          : platform === "tiktok"
                            ? source.tiktok
                            : source.instagram,
                      ),
                    }
                  : {}),
              dataset_analysis_id: analysisId,
              issue_priority: true,
              issue_requested_results: requested,
              ...(keywordId ? { dataset_keyword_id: keywordId } : {}),
              ...(masterTopicId ? { master_topic_id: masterTopicId } : {}),
              issue_expanded_terms: platformExpandedTerms,
              issue_query: keyword,
              issue_query_variant: platformQueryVariant,
              ...dateParams,
            },
            priority: 5,
          }),
        );
      } catch (error) {
        this.logger.warn(
          `Dispatch ${platform} untuk variasi "${platformQueryVariant}" gagal: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        // Platform lain tetap dijalankan; hasil parsial tetap disimpan.
      }
    }
    return jobs;
  }

  private async issueEvidenceQueryVariants(
    workspaceId: string,
    keywordId: string,
    rawQuery: string,
  ): Promise<string[]> {
    const repository = (
      this.prisma as
        | {
            datasetPost?: {
              findMany(input: Prisma.DatasetPostFindManyArgs): Promise<Record<string, unknown>[]>;
            };
          }
        | undefined
    )?.datasetPost;
    const evidence =
      keywordId && repository
        ? await repository.findMany({
            where: { workspaceId, keywordId, archivedAt: null },
            orderBy: { postedAt: "desc" },
            take: 300,
          })
        : [];
    const resolution = resolveEvidenceQuery(rawQuery, evidence);
    (this.logger as { debug?: (message: string) => void }).debug?.(
      JSON.stringify({
        event: "issue_query_variant_selection",
        keywordId,
        state: resolution.state,
        rawQuery: resolution.rawQuery,
        normalizedQuery: resolution.normalizedQuery,
        activeVariants: resolution.activeVariants,
        candidateCount: resolution.candidates.length,
      }),
    );
    return resolution.activeVariants.length > 0 ? resolution.activeVariants : [rawQuery.trim()];
  }

  private balanceIssuePosts<T extends { id: string; platform: string }>(
    posts: T[],
    targetPosts: number,
    requestedPlatform?: string,
  ): T[] {
    if (requestedPlatform) return posts.slice(0, targetPosts);
    const selected: T[] = [];
    const selectedIds = new Set<string>();
    const baseQuota = Math.floor(targetPosts / PLATFORMS.length);
    let remainder = targetPosts % PLATFORMS.length;
    for (const platform of PLATFORMS) {
      const quota = baseQuota + (remainder-- > 0 ? 1 : 0);
      for (const post of posts.filter((item) => item.platform === platform).slice(0, quota)) {
        selected.push(post);
        selectedIds.add(post.id);
      }
    }
    for (const post of posts) {
      if (selected.length >= targetPosts) break;
      if (!selectedIds.has(post.id)) {
        selected.push(post);
        selectedIds.add(post.id);
      }
    }
    return selected;
  }

  private issuePlatformDeficits<T extends { platform: string }>(
    posts: T[],
    targetPosts: number,
    requestedPlatform?: string,
  ): Partial<Record<DatasetPlatform, number>> {
    const quotas = this.issuePlatformQuotas(targetPosts, requestedPlatform);
    return Object.fromEntries(
      Object.entries(quotas).map(([platform, quota]) => {
        const current = posts.filter((post) => post.platform === platform).length;
        return [platform, Math.max(0, (quota ?? 0) - current)];
      }),
    );
  }

  private issuePlatformQuotas(
    targetPosts: number,
    requestedPlatform?: string,
  ): Partial<Record<DatasetPlatform, number>> {
    const platforms = this.issuePlatforms(requestedPlatform);
    const baseQuota = Math.floor(targetPosts / platforms.length);
    let remainder = targetPosts % platforms.length;
    return Object.fromEntries(
      platforms.map((platform) => [platform, baseQuota + (remainder-- > 0 ? 1 : 0)]),
    );
  }

  private issueSourceLimits<T extends { platform: string }>(
    posts: T[],
    targetPosts: number,
    requestedPlatform?: string,
  ): Partial<Record<DatasetPlatform, number>> {
    return this.issuePlatformDeficits(posts, targetPosts, requestedPlatform);
  }

  private issueMissingPlatforms<T extends { platform: string }>(
    posts: T[],
    targetPosts: number,
    requestedPlatform?: string,
  ): DatasetPlatform[] {
    const deficits = this.issuePlatformDeficits(posts, targetPosts, requestedPlatform);
    return this.issuePlatforms(requestedPlatform).filter(
      (platform) => (deficits[platform] ?? 0) > 0,
    );
  }

  private issuePlatformDeficitTotal<T extends { platform: string }>(
    posts: T[],
    targetPosts: number,
    requestedPlatform?: string,
  ): number {
    return Object.values(this.issuePlatformDeficits(posts, targetPosts, requestedPlatform)).reduce(
      (total, deficit) => total + (deficit ?? 0),
      0,
    );
  }

  private issueTargetDeficit<T>(posts: T[], targetPosts: number): number {
    return Math.max(0, targetPosts - posts.length);
  }

  private canRefillIssueSources(
    sourceAttempts: number,
    stalledAttempts: number,
    refreshPendingPlatforms: number,
  ): boolean {
    return (
      sourceAttempts < ISSUE_MAX_SOURCE_ATTEMPTS &&
      (refreshPendingPlatforms > 0 || stalledAttempts < ISSUE_MAX_STALLED_ATTEMPTS)
    );
  }

  private issuePlatforms(requestedPlatform?: string): DatasetPlatform[] {
    return requestedPlatform && PLATFORMS.includes(requestedPlatform as DatasetPlatform)
      ? [requestedPlatform as DatasetPlatform]
      : [...PLATFORMS];
  }

  private issueRefreshPlatforms(
    value: DatasetPlatform[] | undefined,
    requestedPlatform?: string,
  ): DatasetPlatform[] {
    if (!Array.isArray(value)) return [];
    const allowed = new Set(this.issuePlatforms(requestedPlatform));
    return [...new Set(value)].filter(
      (platform): platform is DatasetPlatform =>
        PLATFORMS.includes(platform as DatasetPlatform) && allowed.has(platform),
    );
  }

  private pendingIssueRefreshPlatforms(
    jobs: Array<{
      status: JobStatus;
      createdAt: Date;
      engine: { platform: string };
    }>,
    value: DatasetPlatform[] | undefined,
    requestedPlatform?: string,
    refreshStartedAt?: string,
  ): DatasetPlatform[] {
    const startedAt = refreshStartedAt ? new Date(refreshStartedAt) : null;
    const completed = new Set(
      jobs
        .filter(
          (job) => job.status === JobStatus.COMPLETED && (!startedAt || job.createdAt >= startedAt),
        )
        .map((job) => job.engine.platform),
    );
    return this.issueRefreshPlatforms(value, requestedPlatform).filter(
      (platform) => !completed.has(platform),
    );
  }

  private issueSourceCycleJobs<
    T extends {
      createdAt: Date;
    },
  >(jobs: T[], refreshStartedAt?: string): T[] {
    if (!refreshStartedAt) return jobs;
    const startedAt = new Date(refreshStartedAt);
    if (!Number.isFinite(startedAt.getTime())) return jobs;
    return jobs.filter((job) => job.createdAt >= startedAt);
  }

  private issueRequiredTermGroups(_keyword: string, _suggested: string[][]): string[][] {
    void _keyword;
    void _suggested;
    // Search Issue stores the broad official-media corpus first. Precise narrowing belongs
    // to the UI/analysis stage so scraper output from official sources is never thrown away.
    return [];
  }

  private termGroups(value: unknown): string[][] {
    return Array.isArray(value)
      ? value
          .filter(Array.isArray)
          .map((group) =>
            group
              .filter((term): term is string => typeof term === "string")
              .map((term) => term.trim())
              .filter(Boolean),
          )
          .filter((group) => group.length > 0)
      : [];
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

  private issueSourceJobs(workspaceId: string, analysisId: string, ids: string[]) {
    return this.prisma.engineJob.findMany({
      where: {
        workspaceId,
        OR: [
          ...(ids.length > 0 ? [{ id: { in: ids } }] : []),
          {
            input: {
              path: ["params", "dataset_analysis_id"],
              equals: analysisId,
            },
          },
        ],
      },
      select: {
        id: true,
        createdAt: true,
        status: true,
        errorMessage: true,
        engine: { select: { platform: true } },
      },
      orderBy: { createdAt: "desc" },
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

  private collectorSearchTerms(keyword: string, topicName: string): string[] {
    const normalizedKeyword = this.normalizeText(keyword);
    const tokens = normalizedKeyword.split(" ").filter((token) => token.length >= 3);
    return [
      ...new Set(
        [keyword.trim(), ...tokens, topicName.trim()]
          .map((term) => term.replace(/\s+/g, " ").trim())
          .filter((term) => term.length >= 3),
      ),
    ].slice(0, 12);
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
