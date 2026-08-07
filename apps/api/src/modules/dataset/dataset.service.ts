import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import {
  DatasetAnalysisStatus,
  DatasetKeywordStatus,
  InvestigationStatus,
  JobStatus,
  type Prisma,
} from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { EngineService } from "../engine/engine.service";
import { ReportAiService } from "../report/report-ai.service";
import { ReportService } from "../report/report.service";
import type {
  CreateDatasetAnalysisDto,
  CreateDatasetIssueDto,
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
  issueSearchQueryVariant,
  issueSearchQueryVariants,
  issueSourceFetchLimit,
} from "./dataset-issue-relevance";
import { latestUniqueDatasetPosts } from "./dataset-post-deduplication";
import { rankGeneralSearchCandidates } from "../engine/engine-result-normalizer";

const PLATFORMS = DATASET_KEYWORD_PLATFORMS;
const COLLECTOR_SETTING_KEY = "dataset-collector";
const COLLECTOR_SCOPE_SETTING_KEY = "dataset-collector-scope";
const ISSUE_MAX_SOURCE_ATTEMPTS = 4;
const ISSUE_MAX_STALLED_ATTEMPTS = 2;
const AUTOMATIC_COLLECTOR_PRIORITY_MAX = 3;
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
  sourceLastTotal?: number;
  sourceStalledAttempts?: number;
  sourceEvaluatedAttempts?: number;
  sourceLastDeficit?: number;
  targetPosts?: number;
  commentJobIds?: string[];
  commentPostIds?: string[];
  commentsStatus?: "idle" | "collecting" | "ready" | "failed";
  generatedAt?: string;
}

@Injectable()
export class DatasetService {
  private readonly logger = new Logger(DatasetService.name);
  private readonly seedPromises = new Map<string, Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly engines: EngineService,
    private readonly ai: ReportAiService,
    private readonly reports: ReportService,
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
          update: {
            active: true,
          },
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
        this.prisma.datasetKeyword.count({ where: { workspaceId, active: true } }),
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
      [JobStatus.COMPLETED, JobStatus.QUEUED, JobStatus.RUNNING],
      items.map((item) => item.id),
      datasetCycleDay(),
    );
    const progressByKeyword = this.progressByKeyword(jobs);
    const completedKeywordIds = this.completedKeywordIds(jobs);
    const activeKeywordIds = new Set(
      jobs
        .filter((job) => job.status === JobStatus.QUEUED || job.status === JobStatus.RUNNING)
        .map((job) => datasetKeywordId(job.input))
        .filter((id): id is string => Boolean(id)),
    );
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
        const running = activeKeywordIds.has(item.id);
        const status = !item.active
          ? DatasetKeywordStatus.PAUSED
          : running
            ? DatasetKeywordStatus.RUNNING
            : complete
              ? DatasetKeywordStatus.COMPLETED
              : item.status === DatasetKeywordStatus.RUNNING ||
                  item.status === DatasetKeywordStatus.COMPLETED
                ? DatasetKeywordStatus.WAITING
                : item.status;
        return {
          ...item,
          status,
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
    return this.serializable({ items, total, page, limit });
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
        comments: { orderBy: [{ likeCount: "desc" }, { postedAt: "desc" }], take: 10 },
      },
    });
    if (!item) throw new NotFoundException("Dataset post tidak ditemukan");
    return this.serializable(item);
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

    const step = this.record(analysis.datasetStep) as IssueDatasetStep;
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

  async updateKeyword(workspaceId: string, id: string, input: UpdateDatasetKeywordDto) {
    const data: Prisma.DatasetKeywordUpdateManyMutationInput = {
      ...(input.active !== undefined ? { active: input.active } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.active === false ? { status: DatasetKeywordStatus.PAUSED } : {}),
      ...(input.active === true
        ? { status: DatasetKeywordStatus.WAITING, nextCrawlAt: new Date() }
        : {}),
    };
    const result = await this.prisma.datasetKeyword.updateMany({
      where: { id, workspaceId },
      data,
    });
    if (result.count === 0) throw new NotFoundException("Keyword tidak ditemukan");
    return this.prisma.datasetKeyword.findUnique({ where: { id } });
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
    options: { force?: boolean; platform?: DatasetPlatform } = {},
  ) {
    const keyword = await this.prisma.datasetKeyword.findFirst({
      where: { id: keywordId, workspaceId, active: true },
      include: { masterTopic: true },
    });
    if (!keyword) throw new NotFoundException("Keyword aktif tidak ditemukan");
    const collectionSpec = await this.operationalKeywordCollectionSpec(
      workspaceId,
      keyword.normalizedKeyword,
    );
    const activeJob = await this.prisma.engineJob.findFirst({
      where: {
        workspaceId,
        status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] },
        input: { path: ["params", "dataset_keyword_id"], equals: keyword.id },
      },
      select: { id: true },
    });
    if (activeJob && !options.force) {
      throw new ConflictException("Keyword masih memiliki job aktif");
    }
    const cycleDay = await this.keywordCycleKey(workspaceId, keyword.id);
    const cycleState = await this.keywordCycleState(workspaceId, keyword.id, cycleDay);
    const { progress, jobCount: cycleJobCount } = cycleState;
    if (cycleState.complete && !options.force) {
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
    await this.prisma.datasetKeyword.update({
      where: { id: keyword.id },
      data: {
        status: DatasetKeywordStatus.RUNNING,
        platformCursor: cycleJobCount > 0 ? { increment: 1 } : 1,
        crawlCount: { increment: 1 },
        lastCrawlAt: new Date(),
        nextCrawlAt,
        errorMessage: null,
      },
    });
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
        media_only: collectionSpec.relevanceMode === "strict" && platform !== "news",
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
      await this.prisma.datasetKeyword.update({
        where: { id: keyword.id },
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
        where: { workspaceId, active: true },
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
        status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] },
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
      select: { id: true },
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
      const cycleDay = await this.keywordCycleKey(workspaceId, keyword.id);
      const cycleState = await this.keywordCycleState(workspaceId, keyword.id, cycleDay);
      const { progress, complete } = cycleState;
      const updated = await this.prisma.datasetKeyword.updateMany({
        where: {
          id: keyword.id,
          workspaceId,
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
      take: 100,
    });
    const prioritizedCandidates = [...candidates].sort((left, right) => {
      const leftRank = priorityRank.get(left.normalizedKeyword) ?? Number.MAX_SAFE_INTEGER;
      const rightRank = priorityRank.get(right.normalizedKeyword) ?? Number.MAX_SAFE_INTEGER;
      return leftRank - rightRank;
    });
    for (const keyword of prioritizedCandidates) {
      const cycleDay = await this.keywordCycleKey(workspaceId, keyword.id);
      const cycleState = await this.keywordCycleState(workspaceId, keyword.id, cycleDay);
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
    const [issues, schedulers] = await Promise.all([
      this.prisma.datasetAnalysis.findMany({
        where: {
          workspaceId,
          datasetFilter: { path: ["kind"], equals: "issue" },
        },
        select: { datasetFilter: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
        take: 40,
      }),
      this.prisma.scheduler.findMany({
        where: { workspaceId, deletedAt: null },
        select: { name: true, configuration: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
        take: 40,
      }),
    ]);
    const requested = [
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
      )
      .slice(0, 20);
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
      if (current) {
        if (!current.active || current.priority < 5) {
          const updated = await this.prisma.datasetKeyword.update({
            where: { id: current.id },
            data: {
              active: true,
              priority: 5,
              ...(!current.active
                ? { status: DatasetKeywordStatus.WAITING, nextCrawlAt: new Date() }
                : {}),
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
          priority: 5,
          status: DatasetKeywordStatus.WAITING,
          active: true,
          nextCrawlAt: new Date(),
        },
        include: { masterTopic: { select: { name: true } } },
      });
      byNormalized.set(normalizedKeyword, created);
    }
    return requested.flatMap((keyword) => {
      const item = byNormalized.get(keyword.toLocaleLowerCase());
      return item ? [item] : [];
    });
  }

  private async operationalKeywordCollectionSpec(
    workspaceId: string,
    normalizedKeyword: string,
  ): Promise<{
    targetPerPlatform: number;
    lookbackDays: number;
    relevanceMode: "broad" | "strict";
  }> {
    const schedulers = await this.prisma.scheduler.findMany({
      where: { workspaceId, deletedAt: null },
      select: { name: true, configuration: true },
      orderBy: { updatedAt: "desc" },
      take: 40,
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
          (value) => value.replace(/\s+/g, " ").trim().toLocaleLowerCase() === normalizedKeyword,
        );
    });
    if (!matched) {
      return {
        targetPerPlatform: DATASET_KEYWORD_TARGET_PER_PLATFORM,
        lookbackDays: 7,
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
      relevanceMode: configuration.relevanceMode === "strict" ? "strict" : "broad",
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
    const [items, total] = await this.prisma.$transaction([
      this.prisma.datasetAnalysis.findMany({
        where,
        include: { masterTopic: { select: { name: true, category: true } } },
        orderBy: { updatedAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.datasetAnalysis.count({ where }),
    ]);
    return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async createIssue(workspaceId: string, userId: string, input: CreateDatasetIssueDto) {
    const keyword = input.keyword.replace(/\s+/g, " ").trim();
    if (keyword.length < 2) throw new BadRequestException("Keyword issue terlalu pendek");
    const targetPosts = input.targetPosts ?? 20;
    const sortBy = this.sortMetrics(input.sortBy);
    await this.seedWorkspace(workspaceId);
    const recommendation = await this.ai.recommendSearchTerms({
      url: `sios://issue/${encodeURIComponent(keyword)}`,
      title: keyword,
      description: `Search Issue Indonesia: ${keyword}`,
      content: `Kembangkan keyword dan singkatan "${keyword}" ke istilah kebijakan, program, lembaga, dan frasa publik yang semakna. Jangan menambahkan isu yang tidak beririsan.`,
      timeoutMs: 3_000,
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
        active: true,
        priority: 5,
        status: DatasetKeywordStatus.WAITING,
        nextCrawlAt: null,
        errorMessage: null,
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
    const needsInitialSources =
      posts.length < targetPosts || this.issueNeedsPlatformCoverage(posts, input.platform);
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
          targetPosts,
          commentsStatus: "idle",
          generatedAt: new Date().toISOString(),
        } satisfies IssueDatasetStep),
      },
    });
    if (needsInitialSources) {
      void this.dispatchInitialIssueSources({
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
      });
    }
    return this.issue(workspaceId, analysis.id, false);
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
      const limits = this.issuePlatformDeficits(
        input.posts,
        input.targetPosts,
        input.requestedPlatform,
      );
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
          comments: { orderBy: [{ likeCount: "desc" }, { postedAt: "desc" }], take: 10 },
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
    const sourceJobs = await this.issueSourceJobs(
      workspaceId,
      analysis.id,
      step.sourceJobIds ?? [],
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
    // Re-query while jobs are active so newly ingested records appear on every poll.
    const posts = await this.findIssuePosts(
      workspaceId,
      terms,
      issueQuery,
      requiredTermGroups,
      targetPosts,
      typeof filter.datasetKeywordId === "string" ? filter.datasetKeywordId : undefined,
    );
    const needsMore =
      posts.length < targetPosts || this.issueNeedsPlatformCoverage(posts, requestedPlatform);
    const sourceActive = sourceJobs.some((job) =>
      ([JobStatus.CREATED, JobStatus.QUEUED, JobStatus.RUNNING] as JobStatus[]).includes(
        job.status,
      ),
    );
    const sourceAttempts = step.sourceAttempts ?? 0;
    let replacementJobIds = step.sourceJobIds ?? [];
    let nextAttempts = sourceAttempts;
    let sourceLastTotal = step.sourceLastTotal ?? 0;
    let sourceStalledAttempts =
      step.sourceEvaluatedAttempts === undefined ? 0 : (step.sourceStalledAttempts ?? 0);
    let sourceEvaluatedAttempts = step.sourceEvaluatedAttempts ?? 0;
    let sourceLastDeficit =
      step.sourceLastDeficit ??
      this.issuePlatformDeficitTotal(posts, targetPosts, requestedPlatform);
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
    const currentDeficit = this.issuePlatformDeficitTotal(posts, targetPosts, requestedPlatform);
    // A completed dispatch is evaluated once. Repeated HTTP polling is not a failed attempt.
    if (canRefill && sourceAttempts > sourceEvaluatedAttempts) {
      const madeProgress = posts.length > sourceLastTotal || currentDeficit < sourceLastDeficit;
      sourceStalledAttempts = madeProgress ? 0 : sourceStalledAttempts + 1;
      sourceLastTotal = posts.length;
      sourceLastDeficit = currentDeficit;
      sourceEvaluatedAttempts = sourceAttempts;
    }
    if (
      allowRefill &&
      canRefill &&
      needsMore &&
      sourceAttempts < ISSUE_MAX_SOURCE_ATTEMPTS &&
      sourceStalledAttempts < ISSUE_MAX_STALLED_ATTEMPTS
    ) {
      try {
        await this.preemptAutomaticCollectorJobs(workspaceId, analysis.createdBy);
        const refillJobs = await this.dispatchIssueSources(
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
            limits: this.issuePlatformDeficits(posts, targetPosts, requestedPlatform),
            query: issueQuery,
            queryVariantIndex: sourceAttempts,
          },
        );
        replacementJobIds = refillJobs.map((job) => job.registryJobId);
        nextAttempts += refillJobs.length > 0 ? 1 : 0;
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
      sourceLastTotal,
      sourceStalledAttempts,
      sourceEvaluatedAttempts,
      sourceLastDeficit,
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
        comments: { orderBy: [{ likeCount: "desc" }, { postedAt: "desc" }], take: 10 },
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
    const responseSourceJobs =
      nextStep.sourceJobIds === step.sourceJobIds
        ? sourceJobs
        : await this.issueSourceJobs(workspaceId, analysis.id, nextStep.sourceJobIds ?? []);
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
        where: { workspaceId, id: filter.datasetKeywordId },
        data: {
          active: true,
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
          sourceStalledAttempts: 0,
          sourceEvaluatedAttempts: 0,
          sourceLastDeficit: Number.MAX_SAFE_INTEGER,
          sourceLastTotal: Math.max(0, (step.total ?? 0) - 1),
          sourceStatus: "collecting",
          generatedAt: new Date().toISOString(),
        } satisfies IssueDatasetStep),
      },
    });
    return this.issue(workspaceId, id);
  }

  async removeIssue(workspaceId: string, userId: string, id: string) {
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

  async runAnalysisStep(workspaceId: string, id: string, step: AnalysisStep, userContext?: string) {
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
      const enrichedItems = this.serializable(
        await this.prisma.datasetPost.findMany({
          where: { workspaceId, id: { in: dataset.items.map((item) => item.id) } },
          include: {
            comments: {
              orderBy: [{ likeCount: "desc" }, { postedAt: "desc" }],
              take: 10,
            },
            masterTopic: { select: { name: true, category: true } },
          },
        }),
      ) as unknown as Array<Record<string, unknown>>;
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
      if (step === "final") {
        if (scopedWorkflow && !analysis.summaryStep) {
          throw new BadRequestException("Jalankan rangkuman AI sebelum laporan eksekutif");
        }
        result = await this.ai.generateIntelligence({
          context,
          sourceText: `${sourceText}\n\nRANGKUMAN_SEBELUMNYA\n${JSON.stringify(analysis.summaryStep ?? {})}`,
          sourceCount: enrichedItems.length,
        });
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
        const rankedComments = comments
          .sort(
            (left, right) =>
              Number((right as Record<string, unknown>).likeCount ?? 0) -
              Number((left as Record<string, unknown>).likeCount ?? 0),
          )
          .slice(0, 120);
        const stance = await this.ai.analyzeCommentStance({
          context: userContext.trim(),
          comments: rankedComments,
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
      const analysisHistory =
        Object.keys(previousResult).length > 0
          ? [
              {
                id: `${step}-${analysis.updatedAt.getTime()}`,
                step,
                result: previousResult,
                context:
                  step === "sentiment"
                    ? String(filter.sentimentContext ?? "")
                    : step === "summary"
                      ? String(filter.summaryContext ?? "")
                      : String(filter.analysisContext ?? ""),
                model:
                  typeof previousResult.model === "string" ? previousResult.model : null,
                degraded:
                  typeof previousResult.degraded === "boolean" ? previousResult.degraded : null,
                providerWarning:
                  typeof previousResult.providerWarning === "string"
                    ? previousResult.providerWarning
                    : null,
                createdAt:
                  typeof previousResult.generatedAt === "string"
                    ? previousResult.generatedAt
                    : analysis.updatedAt.toISOString(),
              },
              ...previousHistory,
            ].slice(0, 20)
          : previousHistory;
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
    // Search Issue intentionally enriches comments for at most ten selected
    // posts so one analysis cannot monopolize the platform comment workers.
    const requestedPostIds = scopedPostIds.slice(0, 10);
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
      };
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

  async whatsappSummary(workspaceId: string, id: string) {
    const analysis = await this.analysis(workspaceId, id);
    const final = analysis.finalStep as Record<string, unknown> | null;
    if (!final) throw new BadRequestException("Jalankan Final Report terlebih dahulu");
    const result = await this.ai.summarizeWhatsapp({
      title: analysis.title,
      report: final,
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
        ? rankGeneralSearchCandidates(uniqueCandidates, searchableTerms[0] ?? "")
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
    const platforms: DatasetPlatform[] = PLATFORMS.includes(requestedPlatform as DatasetPlatform)
      ? [requestedPlatform as DatasetPlatform]
      : [...PLATFORMS];
    const jobs: Array<Awaited<ReturnType<EngineService["crawl"]>>> = [];
    const queryVariant = issueSearchQueryVariant(keyword, options.queryVariantIndex ?? 0);
    if (!queryVariant) return jobs;
    const relevanceMode = options.query.relevanceMode === "broad" ? "broad" : "strict";
    const officialMedia = this.selectedOfficialMedia(options.query.officialSources);
    for (const platform of platforms) {
      const requested = Math.min(40, Math.max(0, options.limits[platform] ?? 0));
      if (requested === 0) continue;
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
              keyword: queryVariant,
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
              issue_expanded_terms: expandedTerms,
              issue_query: keyword,
              issue_query_variant: queryVariant,
              ...dateParams,
            },
            priority: 5,
          }),
        );
      } catch (error) {
        this.logger.warn(
          `Dispatch ${platform} untuk variasi "${queryVariant}" gagal: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        // Platform lain tetap dijalankan; hasil parsial tetap disimpan.
      }
    }
    return jobs;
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
    const platforms = requestedPlatform
      ? [requestedPlatform as DatasetPlatform]
      : ([...PLATFORMS] as DatasetPlatform[]);
    const baseQuota = Math.floor(targetPosts / platforms.length);
    let remainder = targetPosts % platforms.length;
    return Object.fromEntries(
      platforms.map((platform) => {
        const quota = baseQuota + (remainder-- > 0 ? 1 : 0);
        const current = posts.filter((post) => post.platform === platform).length;
        return [platform, Math.max(0, quota - current)];
      }),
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

  private issueNeedsPlatformCoverage<T extends { platform: string }>(
    posts: T[],
    requestedPlatform?: string,
  ): boolean {
    const platforms = requestedPlatform ? [requestedPlatform] : PLATFORMS;
    return platforms.some((platform) => !posts.some((post) => post.platform === platform));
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

  private async keywordCycleKey(workspaceId: string, keywordId: string): Promise<string> {
    const currentCycle = datasetCycleDay();
    const latest = await this.prisma.engineJob.findFirst({
      where: {
        workspaceId,
        input: { path: ["params", "dataset_keyword_id"], equals: keywordId },
      },
      select: { input: true },
      orderBy: { createdAt: "desc" },
    });
    const params = this.record(this.record(latest?.input).params);
    const latestCycle =
      typeof params.dataset_cycle_day === "string" ? params.dataset_cycle_day : null;
    if (!latestCycle || latestCycle === currentCycle) return currentCycle;
    const state = await this.keywordCycleState(workspaceId, keywordId, latestCycle);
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
    return items
      .map((item) => {
        const comments = Array.isArray(item.comments) ? item.comments : [];
        const platform = String(item.platform ?? "unknown").replace(/[|\]\r\n]/g, " ");
        const source = String(item.authorUsername ?? "unknown").replace(/[|\]\r\n]/g, " ");
        const sourceUrl = String(item.sourceUrl ?? "-").replace(/[|\]\r\n]/g, "");
        const postText = String(item.text ?? "")
          .replace(/\s+/g, " ")
          .replace(/[|\]]/g, " ")
          .trim()
          .slice(0, 1800);
        return [
          `[SOCIAL_POST platform=${platform} | source=${source} | url=${sourceUrl}]`,
          `text=${postText}`,
          ...comments.slice(0, 20).map((comment) => {
            const record = this.record(comment);
            const author = String(record.authorUsername ?? record.authorDisplayName ?? "publik")
              .replace(/[|\]\r\n]/g, " ")
              .slice(0, 80);
            const text = String(record.text ?? "")
              .replace(/\s+/g, " ")
              .replace(/[|\]]/g, " ")
              .trim()
              .slice(0, 700);
            const likes =
              typeof record.likeCount === "bigint"
                ? record.likeCount.toString()
                : String(record.likeCount ?? 0).replace(/\D/g, "") || "0";
            return `[SOCIAL_COMMENT platform=${platform} | author=${author} | likes=${likes} | sourceUrl=${sourceUrl} | text=${text}]`;
          }),
        ].join("\n");
      })
      .join("\n\n")
      .slice(0, 60_000);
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
