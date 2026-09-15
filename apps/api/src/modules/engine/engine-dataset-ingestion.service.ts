import { Injectable, Logger, Optional } from "@nestjs/common";
import { DatasetKeywordStatus, JobStatus, RetrievalLayer, type Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { PrismaService } from "../../database/prisma.service";
import {
  datasetCycleDay,
  datasetKeywordProgress,
  isKeywordCycleComplete,
  keywordProgressTotal,
  nextDatasetCycleAt,
} from "../dataset/dataset-keyword-progress";
import { matchMasterTopic } from "../dataset/topic-classifier";
import { ThumbnailCacheService } from "../media/thumbnail-cache.service";
import { normalizedSimilarity } from "../adaptive-reliability/adaptive-planner";
import {
  COMMENT_CANDIDATE_LIMIT,
  normalizeStrategy,
  selectComments,
  type CommentSelectionStrategy,
} from "../report/comment-selection";
import { classifyEngineFailure } from "./engine-failure";

type JsonRecord = Record<string, unknown>;

const OFFICIAL_MEDIA = new Set([
  "detikcom",
  "kompascom",
  "cnnindonesia",
  "tempodotco",
  "liputan6",
  "liputan6dotcom",
  "kumparan",
  "kumparancom",
  "antara.news",
  "antaranews",
  "antaranewscom",
  "metrotv",
  "metro_tv",
  "tvonenews",
  "cnbcindonesia",
  "bisniscom",
  "kontannews",
  "republikaonline",
  "beritasatu",
  "sindonews",
  "idx_channel",
]);
const OFFICIAL_MEDIA_NAMES = new Map([
  ["detikcom", "Detik"],
  ["kompascom", "Kompas.com"],
  ["cnnindonesia", "CNN Indonesia"],
  ["tempodotco", "Tempo"],
  ["liputan6", "Liputan6"],
  ["liputan6dotcom", "Liputan6"],
  ["kumparan", "Kumparan"],
  ["kumparancom", "Kumparan"],
  ["antara.news", "Antara"],
  ["antaranews", "Antara"],
  ["antaranewscom", "Antara"],
  ["metrotv", "Metro TV"],
  ["metro_tv", "Metro TV"],
  ["tvonenews", "tvOneNews"],
  ["cnbcindonesia", "CNBC Indonesia"],
  ["bisniscom", "Bisnis Indonesia"],
  ["kontannews", "Kontan"],
  ["republikaonline", "Republika"],
  ["beritasatu", "BeritaSatu"],
  ["sindonews", "SINDOnews"],
  ["idx_channel", "IDX Channel"],
]);

@Injectable()
export class EngineDatasetIngestionService {
  private readonly logger = new Logger(EngineDatasetIngestionService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly thumbnails?: ThumbnailCacheService,
  ) {}

  async ingestCompleted(input: {
    workspaceId: string;
    platform: string;
    jobInput: Prisma.JsonValue;
    output: Prisma.InputJsonValue;
    discoveryStopReason?: string | null;
  }): Promise<void> {
    const startedAt = Date.now();
    const params = this.params(input.jobInput);
    const keywordId = this.text(params.dataset_keyword_id);
    const masterTopicId = this.text(params.master_topic_id);
    const datasetPostId = this.text(params.dataset_post_id);
    const actor = this.actor(input.jobInput);
    const records = this.records(input.output);
    let newUniqueCount = 0;
    let duplicateCount = 0;
    let storedCount = 0;
    const selectionRecord = this.record(this.record(input.jobInput)?.commentSelection);
    const commentSelection = {
      strategy: normalizeStrategy(selectionRecord?.strategy),
      keyword: this.text(selectionRecord?.keyword) ?? "",
      maxCandidates: Math.min(
        COMMENT_CANDIDATE_LIMIT,
        Math.max(1, Math.trunc(Number(selectionRecord?.maxCandidates ?? COMMENT_CANDIDATE_LIMIT))),
      ),
    };

    try {
      if (input.platform === "instagram" && this.isProfileActor(actor)) {
        await this.ingestInstagramProfile(
          input.workspaceId,
          input.output,
          this.text(params.username),
        );
      } else if (this.isCommentActor(actor)) {
        const parentDatasetPostId =
          datasetPostId ??
          (await this.resolveCommentDatasetPostId(input.workspaceId, input.platform, params));
        if (!parentDatasetPostId) {
          this.logger.warn(
            `Dataset mengabaikan komentar tanpa posting induk (${input.platform}:${
              this.text(params.post_url) ??
              this.text(params.reel_url) ??
              this.text(params.video_url) ??
              this.text(params.tweet_url) ??
              this.text(params.url) ??
              "unknown"
            })`,
          );
          return;
        }
        await this.ingestComments(
          parentDatasetPostId,
          records,
          commentSelection,
          input.platform,
          this.commentRetrieval(input.output, records),
        );
      } else {
        for (const record of records) {
          const outcome = await this.ingestPost({
            workspaceId: input.workspaceId,
            platform: input.platform,
            keywordId,
            masterTopicId,
            sourceUsername: this.text(params.username),
            sourceName: this.text(params.official_media_name),
            allowPublicSocial: params.media_only === false || params.relevance_mode === "broad",
            record,
          });
          if (outcome === "created") newUniqueCount += 1;
          if (outcome === "duplicate" || outcome === "updated") duplicateCount += 1;
          if (outcome === "created" || outcome === "updated") storedCount += 1;
        }
      }
      if (keywordId) {
        const crawlMode = this.text(params.crawl_mode);
        if (crawlMode) {
          const totalStored = await this.prisma.datasetPost.count({
            where: { workspaceId: input.workspaceId, keywordId, archivedAt: null },
          });
          await this.prisma.datasetKeyword.updateMany({
            where: {
              id: keywordId,
              workspaceId: input.workspaceId,
              active: true,
              pausedAt: null,
              deletedAt: null,
            },
            data: {
              status: DatasetKeywordStatus.WAITING,
              resultCount: totalStored,
              retryCount: 0,
              errorMessage: null,
              nextCrawlAt: new Date(Date.now() + 15_000),
            },
          });
          const latest = await this.prisma.datasetPost.findFirst({
            where: {
              workspaceId: input.workspaceId,
              keywordId,
              platform: input.platform,
              archivedAt: null,
            },
            select: { postedAt: true },
            orderBy: { postedAt: "desc" },
          });
          const requested = Number(
            params.limit ?? params.max_posts ?? params.max_articles ?? records.length,
          );
          this.logger.log(
            JSON.stringify({
              event: "dataset_crawl_round_completed",
              keywordId,
              keyword: this.text(params.dataset_keyword) ?? this.text(params.keyword),
              platform: input.platform,
              crawlMode,
              dateFrom: this.text(params.date_from),
              dateTo: this.text(params.date_to),
              priority: Number(this.record(input.jobInput)?.priority ?? 0),
              batch: Number(params.harvest_round ?? 1),
              fetchedCount: records.length,
              normalizedCount: records.length,
              newUniqueCount,
              duplicateCount,
              storedCount,
              lastWatermark: this.text(params.watermark_from),
              newWatermark: latest?.postedAt?.toISOString() ?? null,
              durationMs: Date.now() - startedAt,
              stopReason:
                input.discoveryStopReason ??
                (records.length < Math.max(1, requested) ? "SOURCE_EXHAUSTED" : "TIME_BUDGET"),
            }),
          );
        } else {
          const cycleDay = this.text(params.dataset_cycle_day) ?? datasetCycleDay();
          const cycleState = await this.keywordCycleState(input.workspaceId, keywordId, cycleDay);
          const { progress, complete } = cycleState;
          await this.prisma.datasetKeyword.updateMany({
            where: {
              id: keywordId,
              workspaceId: input.workspaceId,
              active: true,
              pausedAt: null,
              deletedAt: null,
            },
            data: {
              status: complete ? DatasetKeywordStatus.COMPLETED : DatasetKeywordStatus.WAITING,
              resultCount: keywordProgressTotal(progress),
              retryCount: 0,
              errorMessage: null,
              nextCrawlAt: complete ? nextDatasetCycleAt() : new Date(Date.now() + 15_000),
            },
          });
        }
      }
    } catch (error) {
      this.logger.error(
        `Dataset ingestion gagal untuk ${input.platform}: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
      await this.markFailed(input.workspaceId, input.jobInput, error);
    }
  }

  async markFailed(workspaceId: string, jobInput: Prisma.JsonValue, error: unknown): Promise<void> {
    const params = this.params(jobInput);
    const keywordId = this.text(params.dataset_keyword_id);
    if (!keywordId) return;
    const detail =
      error instanceof Error
        ? error.message
        : typeof error === "string" && error.trim()
          ? error.trim()
          : "Engine job failed";
    const failure = classifyEngineFailure(detail);
    if (this.text(params.crawl_mode)) {
      const cooldownMs =
        failure?.code === "session_required"
          ? 6 * 60 * 60 * 1000
          : failure?.code === "rate_limited"
            ? 60 * 60 * 1000
            : 30 * 60 * 1000;
      await this.prisma.datasetKeyword.updateMany({
        where: {
          id: keywordId,
          workspaceId,
          active: true,
          pausedAt: null,
          deletedAt: null,
        },
        data: {
          status: DatasetKeywordStatus.WAITING,
          retryCount: { increment: 1 },
          errorMessage: `${this.text(this.record(jobInput)?.actor) ?? "engine"}: ${detail}`.slice(
            0,
            1000,
          ),
          // The failed platform is parked by its persisted job signal. Let the
          // dispatcher give the other platforms a turn immediately.
          nextCrawlAt: new Date(Date.now() + 15_000),
        },
      });
      this.logger.warn(
        JSON.stringify({
          event: "dataset_crawl_parked",
          keywordId,
          platform: this.text(params.dataset_platform),
          crawlMode: this.text(params.crawl_mode),
          dateFrom: this.text(params.date_from),
          dateTo: this.text(params.date_to),
          stopReason:
            failure?.code === "session_required"
              ? "SESSION_REQUIRED"
              : failure?.code === "rate_limited"
                ? "RATE_LIMIT"
                : "TIME_BUDGET",
          cooldownMs,
        }),
      );
      return;
    }
    const keyword = await this.prisma.datasetKeyword.findFirst({
      where: { id: keywordId, workspaceId },
      select: { retryCount: true },
    });
    const retrySeconds = [30, 120, 300, 900, 1800, 3600][
      Math.min(Math.max(0, keyword?.retryCount ?? 0), 5)
    ]!;
    const maximumReached = (keyword?.retryCount ?? 0) >= 5;
    const input = this.record(jobInput);
    const actor = this.text(input?.actor) ?? "engine";
    await this.prisma.datasetKeyword.updateMany({
      where: {
        id: keywordId,
        workspaceId,
        active: true,
        pausedAt: null,
        deletedAt: null,
      },
      data: {
        status: maximumReached ? DatasetKeywordStatus.PAUSED : DatasetKeywordStatus.RETRY,
        ...(maximumReached
          ? {
              active: false,
              pausedAt: new Date(),
              pausedBy: null,
              pauseReason: "max-retries",
            }
          : {}),
        retryCount: { increment: 1 },
        errorMessage: `${actor}: ${detail}`.slice(0, 1000),
        nextCrawlAt: maximumReached ? null : new Date(Date.now() + retrySeconds * 1000),
      },
    });
  }

  async markCancelled(workspaceId: string, jobInput: Prisma.JsonValue): Promise<void> {
    const keywordId = this.text(this.params(jobInput).dataset_keyword_id);
    if (!keywordId) return;
    await this.prisma.datasetKeyword.updateMany({
      where: {
        id: keywordId,
        workspaceId,
        active: true,
        pausedAt: null,
        deletedAt: null,
      },
      data: {
        status: DatasetKeywordStatus.WAITING,
        errorMessage: null,
        nextCrawlAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
  }

  private async keywordCycleState(workspaceId: string, keywordId: string, cycleDay: string) {
    const jobs = await this.prisma.engineJob.findMany({
      where: {
        workspaceId,
        status: JobStatus.COMPLETED,
        AND: [
          { input: { path: ["params", "dataset_keyword_id"], equals: keywordId } },
          { input: { path: ["params", "dataset_cycle_day"], equals: cycleDay } },
        ],
      },
      select: {
        output: true,
        engine: { select: { platform: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    const results = jobs.map((job) => ({ platform: job.engine.platform, output: job.output }));
    return {
      progress: datasetKeywordProgress(results),
      complete: isKeywordCycleComplete(results),
    };
  }

  private async ingestPost(input: {
    workspaceId: string;
    platform: string;
    keywordId: string | null;
    masterTopicId: string | null;
    sourceUsername: string | null;
    sourceName: string | null;
    allowPublicSocial?: boolean;
    record: JsonRecord;
  }): Promise<"created" | "updated" | "duplicate" | "skipped"> {
    const mapped = this.mapPost(
      input.platform,
      input.record,
      input.sourceUsername,
      input.sourceName,
    );
    if (!mapped.text && !mapped.sourceUrl) return "skipped";
    if (this.thumbnails) {
      mapped.thumbnailUrl = await this.thumbnails.persistForPost(
        input.platform,
        mapped.thumbnailUrl,
        mapped.sourceUrl,
      );
    }
    if (input.platform !== "news" && !mapped.official && !input.allowPublicSocial) {
      this.logger.warn(
        `Dataset mengabaikan akun nonresmi ${mapped.authorUsername ?? "unknown"} (${input.platform})`,
      );
      return "skipped";
    }
    if (mapped.authorUsername && !mapped.authorAvatarUrl) {
      const previousProfile = await this.prisma.datasetPost.findFirst({
        where: {
          workspaceId: input.workspaceId,
          platform: input.platform,
          authorUsername: { equals: mapped.authorUsername, mode: "insensitive" },
          authorAvatarUrl: { not: null },
        },
        select: {
          authorAvatarUrl: true,
          authorProfileUrl: true,
          authorBio: true,
          followerCount: true,
          verified: true,
        },
        orderBy: { updatedAt: "desc" },
      });
      if (previousProfile) {
        mapped.authorAvatarUrl = previousProfile.authorAvatarUrl;
        mapped.authorProfileUrl ??= previousProfile.authorProfileUrl;
        mapped.authorBio ??= previousProfile.authorBio;
        mapped.followerCount ||= previousProfile.followerCount;
        mapped.verified ||= previousProfile.verified;
      }
    }
    const topicMatch = input.masterTopicId
      ? null
      : matchMasterTopic(
          mapped.text,
          await this.prisma.masterTopic.findMany({
            where: { workspaceId: input.workspaceId, active: true },
            select: {
              id: true,
              name: true,
              category: true,
              priority: true,
              trending: true,
            },
          }),
        );
    const masterTopicId = input.masterTopicId ?? topicMatch?.topic.id ?? null;
    const { externalId: mappedExternalId, ...postData } = mapped;
    const normalizedCaption = this.normalizeText(postData.text);
    const normalizedUrl = this.normalizeUrl(postData.sourceUrl);
    const normalizedAuthor = this.normalizeText(
      postData.authorUsername ?? postData.authorDisplayName ?? "",
    );
    const contentHash = createHash("sha256")
      .update(`${normalizedCaption}|${normalizedAuthor}`)
      .digest("hex");
    const duplicate = await this.findDuplicate(
      input.workspaceId,
      normalizedUrl,
      normalizedCaption,
      normalizedAuthor,
      postData.postedAt,
    );
    const duplicateOwnedByAnotherKeyword = Boolean(
      input.keywordId && duplicate && duplicate.keywordId !== input.keywordId,
    );
    if (
      duplicate &&
      duplicate.platform === input.platform &&
      duplicate.externalId !== mappedExternalId &&
      !duplicateOwnedByAnotherKeyword
    ) {
      await this.prisma.datasetPost.update({
        where: { id: duplicate.id },
        data: {
          likeCount: this.maximumBigInt(duplicate.likeCount, postData.likeCount),
          commentCount: this.maximumBigInt(duplicate.commentCount, postData.commentCount),
          viewCount: this.maximumBigInt(duplicate.viewCount, postData.viewCount),
          shareCount: this.maximumBigInt(duplicate.shareCount, postData.shareCount),
          bookmarkCount: this.maximumBigInt(duplicate.bookmarkCount, postData.bookmarkCount),
          quoteCount: this.maximumBigInt(duplicate.quoteCount, postData.quoteCount),
          metadata: this.json({
            duplicateDetection: {
              duplicatePlatform: duplicate.platform,
              duplicateUrl: postData.sourceUrl,
              detectedAt: new Date().toISOString(),
            },
            source: postData.metadata,
          }),
        },
      });
      this.logger.log(`Duplikat ${input.platform} dilewati: ${duplicate.id}`);
      return "duplicate";
    }
    let duplicateOfId =
      duplicate && (duplicate.platform !== input.platform || duplicateOwnedByAnotherKeyword)
        ? duplicate.id
        : undefined;
    if (duplicateOfId) {
      this.logger.log(
        `Konten lintas platform dipertahankan: ${input.platform} -> duplicateOf ${duplicateOfId}`,
      );
    }
    const canonicalExternalId =
      mappedExternalId ??
      createHash("sha256")
        .update(
          [
            input.platform,
            postData.sourceUrl,
            postData.authorUsername,
            postData.postedAt?.toISOString(),
            postData.text,
          ].join("|"),
        )
        .digest("hex")
        .slice(0, 40);
    const canonicalIdentity =
      typeof this.prisma.datasetPost.findUnique === "function"
        ? await this.prisma.datasetPost.findUnique({
            where: {
              workspaceId_platform_externalId: {
                workspaceId: input.workspaceId,
                platform: input.platform,
                externalId: canonicalExternalId,
              },
            },
            select: {
              id: true,
              keywordId: true,
              likeCount: true,
              commentCount: true,
              viewCount: true,
              shareCount: true,
              bookmarkCount: true,
              quoteCount: true,
              followerCount: true,
            },
          })
        : null;
    const identityOwnedByAnotherKeyword = Boolean(
      input.keywordId && canonicalIdentity && canonicalIdentity.keywordId !== input.keywordId,
    );
    if (identityOwnedByAnotherKeyword && canonicalIdentity) duplicateOfId ??= canonicalIdentity.id;
    const needsKeywordScopedIdentity =
      duplicateOwnedByAnotherKeyword || identityOwnedByAnotherKeyword;
    const externalId =
      needsKeywordScopedIdentity && input.keywordId
        ? `${canonicalExternalId}::kw:${createHash("sha256")
            .update(input.keywordId)
            .digest("hex")
            .slice(0, 12)}`
        : canonicalExternalId;
    const existingIdentity =
      needsKeywordScopedIdentity && typeof this.prisma.datasetPost.findUnique === "function"
        ? await this.prisma.datasetPost.findUnique({
            where: {
              workspaceId_platform_externalId: {
                workspaceId: input.workspaceId,
                platform: input.platform,
                externalId,
              },
            },
            select: {
              id: true,
              keywordId: true,
              likeCount: true,
              commentCount: true,
              viewCount: true,
              shareCount: true,
              bookmarkCount: true,
              quoteCount: true,
              followerCount: true,
            },
          })
        : canonicalIdentity;
    const duplicateMetrics = duplicate?.platform === input.platform ? duplicate : null;
    // Search providers sometimes return a valid existing post with a partial
    // stats envelope. Social engagement is cumulative, so a missing/zero field
    // must not erase a stronger value already persisted by an earlier crawl.
    const metrics = {
      likeCount: this.maximumBigInt(
        existingIdentity?.likeCount ??
          canonicalIdentity?.likeCount ??
          duplicateMetrics?.likeCount ??
          0n,
        postData.likeCount,
      ),
      commentCount: this.maximumBigInt(
        existingIdentity?.commentCount ??
          canonicalIdentity?.commentCount ??
          duplicateMetrics?.commentCount ??
          0n,
        postData.commentCount,
      ),
      viewCount: this.maximumBigInt(
        existingIdentity?.viewCount ??
          canonicalIdentity?.viewCount ??
          duplicateMetrics?.viewCount ??
          0n,
        postData.viewCount,
      ),
      shareCount: this.maximumBigInt(
        existingIdentity?.shareCount ??
          canonicalIdentity?.shareCount ??
          duplicateMetrics?.shareCount ??
          0n,
        postData.shareCount,
      ),
      bookmarkCount: this.maximumBigInt(
        existingIdentity?.bookmarkCount ??
          canonicalIdentity?.bookmarkCount ??
          duplicateMetrics?.bookmarkCount ??
          0n,
        postData.bookmarkCount,
      ),
      quoteCount: this.maximumBigInt(
        existingIdentity?.quoteCount ??
          canonicalIdentity?.quoteCount ??
          duplicateMetrics?.quoteCount ??
          0n,
        postData.quoteCount,
      ),
      followerCount: this.maximumBigInt(
        existingIdentity?.followerCount ??
          canonicalIdentity?.followerCount ??
          duplicateMetrics?.followerCount ??
          0n,
        postData.followerCount,
      ),
    };
    const createData: Prisma.DatasetPostUncheckedCreateInput = {
      workspaceId: input.workspaceId,
      platform: input.platform,
      externalId,
      ...(masterTopicId ? { masterTopicId } : {}),
      ...(input.keywordId ? { keywordId: input.keywordId } : {}),
      ...postData,
      ...metrics,
      normalizedCaption,
      normalizedUrl,
      normalizedAuthor,
      contentHash,
      ...(duplicateOfId ? { duplicateOfId } : {}),
      ...(topicMatch
        ? { aiTopic: `${topicMatch.topic.category} / ${topicMatch.topic.name}`, aiConfidence: 0.72 }
        : {}),
    };
    const updateData: Prisma.DatasetPostUncheckedUpdateInput = {
      ...(masterTopicId ? { masterTopicId } : {}),
      ...(input.keywordId ? { keywordId: input.keywordId } : {}),
      ...postData,
      ...metrics,
      normalizedCaption,
      normalizedUrl,
      normalizedAuthor,
      contentHash,
      ...(duplicateOfId ? { duplicateOfId } : {}),
      archivedAt: null,
      ...(topicMatch
        ? { aiTopic: `${topicMatch.topic.category} / ${topicMatch.topic.name}`, aiConfidence: 0.72 }
        : {}),
    };
    const post = await this.prisma.datasetPost.upsert({
      where: {
        workspaceId_platform_externalId: {
          workspaceId: input.workspaceId,
          platform: input.platform,
          externalId,
        },
      },
      create: createData,
      update: updateData,
    });
    const latestSnapshot = await this.prisma.datasetSnapshot.findFirst({
      where: { datasetPostId: post.id },
      select: {
        likeCount: true,
        commentCount: true,
        viewCount: true,
        shareCount: true,
        bookmarkCount: true,
        quoteCount: true,
        followerCount: true,
      },
      orderBy: { capturedAt: "desc" },
    });
    const metricsChanged =
      !latestSnapshot ||
      Object.entries(metrics).some(
        ([key, value]) =>
          (latestSnapshot[key as keyof typeof latestSnapshot] ?? BigInt(0)) !== value,
      );
    if (metricsChanged) {
      await this.prisma.datasetSnapshot.create({
        data: { datasetPostId: post.id, ...metrics },
      });
    }
    return existingIdentity ? "updated" : "created";
  }

  private async ingestComments(
    datasetPostId: string,
    records: JsonRecord[],
    selection: {
      strategy: CommentSelectionStrategy;
      keyword: string;
      maxCandidates: number;
    } = {
      strategy: "representative",
      keyword: "",
      maxCandidates: COMMENT_CANDIDATE_LIMIT,
    },
    platform = "unknown",
    retrieval: JsonRecord = {},
  ): Promise<void> {
    const result = selectComments(records, {
      strategy: selection.strategy,
      keyword: selection.keyword,
      maxCandidates: selection.maxCandidates,
      selectedLimit: 10,
    });
    const finalCutoff = result.selected.at(-1);
    const qualityRejected = this.record(retrieval.quality_rejected) ?? {};
    const loggedCandidateCount = this.safeCount(
      retrieval.candidate_count ?? retrieval.fetched_this_run,
      result.candidateCount,
    );
    const loggedValidCount = this.safeCount(retrieval.quality_count, result.validCandidateCount);
    const loggedDuplicateCount = this.safeCount(
      retrieval.duplicate_count ?? qualityRejected.duplicate,
      result.duplicateCandidateCount,
    );
    const batchSize = Math.max(1, this.safeCount(retrieval.batch_size, 20));
    const batchCount = Math.max(
      1,
      this.safeCount(
        retrieval.batch_count ?? retrieval.retrieval_stage,
        Math.max(1, Math.ceil(loggedCandidateCount / Math.max(1, batchSize))),
      ),
    );
    const stopReason =
      this.text(retrieval.stop_reason)?.toLocaleLowerCase() ??
      (loggedCandidateCount >= selection.maxCandidates
        ? "candidate_limit_reached"
        : "source_exhausted");
    this.logger.log(
      JSON.stringify({
        event: "COMMENT_COLLECTION",
        platform,
        post: datasetPostId,
        candidateLimit: selection.maxCandidates,
        batchSize,
        batchCount,
        candidateCount: loggedCandidateCount,
        validCount: loggedValidCount,
        duplicateCount: loggedDuplicateCount,
        invalidCount: this.safeCount(retrieval.invalid_count, result.invalidCandidateCount),
        top10CutoffLikes: finalCutoff?.likes ?? null,
        finalSelectedCount: result.selected.length,
        earlyStop: retrieval.early_stop === true,
        reason: stopReason,
        failureReason:
          this.text(retrieval.failure_reason) ?? this.text(retrieval.interrupted_reason) ?? null,
      }),
    );
    const rankedByRecord = new Map(result.selected.map((selected) => [selected.raw, selected]));
    const candidates = new Map<
      string,
      { record: JsonRecord; externalId: string; engagement: bigint }
    >();
    for (const record of records.slice(0, selection.maxCandidates)) {
      const text = this.pickText(record, ["text", "comment", "content", "body"]);
      if (!text) continue;
      const externalId =
        this.pickText(record, ["id", "comment_id", "commentId", "cid", "reply_tweet_id"]) ??
        createHash("sha256")
          .update(
            [
              platform,
              datasetPostId,
              this.pickText(record, ["author_id", "user_id", "uid", "username"]) ?? "",
              text.replace(/\s+/g, " ").trim().toLocaleLowerCase(),
              this.pickText(record, ["created_at", "create_time", "timestamp", "posted_at"]) ?? "",
            ].join("|"),
          )
          .digest("hex")
          .slice(0, 40);
      const engagement =
        this.commentMetric(record, ["like_count", "likes", "digg_count"]) +
        this.commentMetric(record, ["reply_count", "replies"]);
      const current = candidates.get(externalId);
      if (!current || engagement > current.engagement) {
        candidates.set(externalId, { record, externalId, engagement });
      }
    }

    // Persist the complete bounded scraper response for every social platform.
    // Ranking is report metadata, not a retention rule: selecting Top 10 (or a
    // larger display count later) must not delete the rest of the requested pool.
    for (const candidate of candidates.values()) {
      const { record, externalId } = candidate;
      const text = this.pickText(record, ["text", "comment", "content", "body"]);
      if (!text) continue;
      const selected = rankedByRecord.get(record);
      const author = this.record(record.author) ?? this.record(record.user) ?? {};
      await this.prisma.datasetComment.upsert({
        where: { datasetPostId_externalId: { datasetPostId, externalId } },
        create: {
          datasetPostId,
          externalId,
          text,
          authorUsername:
            this.pickText(record, ["username", "unique_id"]) ??
            this.pickText(author, ["username", "unique_id", "uniqueId"]),
          authorDisplayName:
            this.pickText(record, ["display_name", "nickname"]) ??
            this.pickText(author, ["display_name", "nickname", "name"]),
          authorAvatarUrl:
            this.pickText(record, ["avatar_url", "profile_pic_url"]) ??
            this.pickText(author, ["avatar_url", "avatar_thumb", "profile_pic_url"]),
          likeCount: this.commentMetric(record, ["like_count", "likes", "digg_count"]),
          replyCount: this.commentMetric(record, ["reply_count", "replies"]),
          postedAt: this.pickDate(record, ["created_at", "create_time", "timestamp"]),
          metadata: this.json({
            ...record,
            commentSelection: {
              strategy: result.strategy,
              selected: Boolean(selected),
              score: selected?.score ?? 0,
              categories: selected?.categories ?? [],
              candidateCount: result.candidateCount,
              validCandidateCount: result.validCandidateCount,
            },
          }),
        },
        update: {
          text,
          likeCount: this.commentMetric(record, ["like_count", "likes", "digg_count"]),
          replyCount: this.commentMetric(record, ["reply_count", "replies"]),
          metadata: this.json({
            ...record,
            commentSelection: {
              strategy: result.strategy,
              selected: Boolean(selected),
              score: selected?.score ?? 0,
              categories: selected?.categories ?? [],
              candidateCount: result.candidateCount,
              validCandidateCount: result.validCandidateCount,
            },
          }),
        },
      });
    }
  }

  private async resolveCommentDatasetPostId(
    workspaceId: string,
    platform: string,
    params: JsonRecord,
  ): Promise<string | null> {
    const sourceUrl =
      this.text(params.post_url) ??
      this.text(params.reel_url) ??
      this.text(params.url) ??
      this.text(params.tweet_url) ??
      this.text(params.video_url);
    const sourceIdentifier =
      this.text(params.tweet_id) ??
      this.text(params.video_id) ??
      this.text(params.media_id) ??
      this.text(params.shortcode);
    if (!sourceUrl && !sourceIdentifier) return null;
    const normalizedUrl = this.normalizeUrl(sourceUrl);
    const post = await this.prisma.datasetPost.findFirst({
      where: {
        workspaceId,
        platform,
        archivedAt: null,
        OR: [
          ...(sourceUrl ? [{ sourceUrl }] : []),
          ...(normalizedUrl ? [{ normalizedUrl }] : []),
          ...(sourceIdentifier
            ? [{ externalId: sourceIdentifier }, { sourceUrl: { contains: sourceIdentifier } }]
            : []),
        ],
      },
      select: { id: true },
    });
    return post?.id ?? null;
  }

  private commentMetric(record: JsonRecord, keys: string[]): bigint {
    return this.pickMetric(record, this.record(record.stats) ?? {}, keys);
  }

  private async ingestInstagramProfile(
    workspaceId: string,
    output: unknown,
    fallbackUsername: string | null,
  ): Promise<void> {
    const envelope = this.findProfileEnvelope(output, 0);
    if (!envelope) return;
    const profile = this.record(envelope.profile) ?? envelope;
    const statistics = this.record(envelope.statistics) ?? {};
    const username =
      this.pickText(profile, ["username", "user_name"]) ??
      this.pickText(envelope, ["username"]) ??
      fallbackUsername;
    if (!username) return;
    const avatarUrl = this.pickText(profile, [
      "profile_pic_url_hd",
      "profile_pic_url",
      "avatar_url",
    ]);
    const profileUrl = this.profileUrl("instagram", username);
    const data: Prisma.DatasetPostUpdateManyMutationInput = {
      ...(avatarUrl ? { authorAvatarUrl: avatarUrl } : {}),
      ...(profileUrl ? { authorProfileUrl: profileUrl } : {}),
      ...(this.pickText(profile, ["full_name", "display_name"])
        ? { authorDisplayName: this.pickText(profile, ["full_name", "display_name"]) }
        : {}),
      ...(this.pickText(profile, ["bio", "biography"])
        ? { authorBio: this.pickText(profile, ["bio", "biography"]) }
        : {}),
      ...(this.pickBoolean(profile, ["is_verified", "verified"]) ? { verified: true } : {}),
      ...(this.pickBigInt(statistics, ["followers_count", "followers"]) > 0n
        ? { followerCount: this.pickBigInt(statistics, ["followers_count", "followers"]) }
        : {}),
    };
    if (Object.keys(data).length === 0) return;
    await this.prisma.datasetPost.updateMany({
      where: {
        workspaceId,
        platform: "instagram",
        authorUsername: { equals: username.replace(/^@/, ""), mode: "insensitive" },
      },
      data,
    });
  }

  private mapPost(
    platform: string,
    record: JsonRecord,
    fallbackUsername: string | null,
    fallbackName: string | null,
  ) {
    const raw = this.record(record.raw) ?? {};
    const rawAuthor =
      this.record(raw.author) ??
      this.record(raw.user) ??
      this.record(raw.owner) ??
      this.record(raw.account) ??
      {};
    const author =
      this.record(record.author) ??
      this.record(record.user) ??
      this.record(record.owner) ??
      this.record(record.account) ??
      rawAuthor;
    const rawVideo = this.record(raw.video) ?? {};
    const video = this.record(record.video) ?? rawVideo;
    const media = this.record(record.media) ?? {};
    const rawMedia = this.record(raw.media) ?? {};
    const mediaVideos = [
      ...this.mediaRecords(media, ["videos", "video"]),
      ...this.mediaRecords(rawMedia, ["videos", "video"]),
    ];
    const mediaPhotos = [
      ...this.mediaRecords(media, ["photos", "images", "photo"]),
      ...this.mediaRecords(rawMedia, ["photos", "images", "photo"]),
    ];
    const stats = {
      ...(this.record(raw.stats) ?? {}),
      ...(this.record(raw.statistics) ?? {}),
      ...(this.record(raw.metrics) ?? {}),
      ...(this.record(video.stats) ?? {}),
      ...(this.record(video.statistics) ?? {}),
      ...(this.record(record.stats) ?? {}),
      ...(this.record(record.statistics) ?? {}),
      ...(this.record(record.metrics) ?? {}),
    };
    const authorUsername =
      this.pickText(record, ["username", "author_username", "owner_username", "screen_name"]) ??
      this.pickText(author, ["username", "unique_id", "uniqueId", "screen_name"]) ??
      fallbackUsername;
    const sourceUrl = this.pickText(record, [
      "url",
      "post_url",
      "webVideoUrl",
      "tweet_url",
      "article_url",
      "permalink",
      "link",
    ]);
    const text =
      this.pickText(record, ["caption", "text", "description", "title", "full_text", "content"]) ??
      "";
    const thumbnailUrl =
      this.pickMediaUrl(
        [record, raw, video, rawVideo],
        [
          "thumbnail_url",
          "thumbnailUrl",
          "thumbnail",
          "cover_url",
          "coverUrl",
          "video_thumbnail",
          "display_url",
          "image_url",
          "imageUrl",
          "image",
          "urlToImage",
          "cover",
          "origin_cover",
          "originCover",
          "dynamic_cover",
          "dynamicCover",
        ],
      ) ??
      this.pickMediaUrl(mediaVideos, [
        "thumbnail_url",
        "thumbnailUrl",
        "preview_image_url",
        "previewImageUrl",
        "media_url_https",
        "mediaUrl",
        "url",
      ]) ??
      this.pickMediaUrl(mediaPhotos, [
        "url",
        "media_url_https",
        "mediaUrl",
        "display_url",
        "image_url",
        "imageUrl",
        "src",
      ]) ??
      this.findNestedMediaUrl(record) ??
      this.findNestedMediaUrl(raw);
    const mediaType =
      this.pickText(record, ["media_type", "type", "content_type"]) ??
      (mediaVideos.length > 0 ? "video" : mediaPhotos.length > 0 ? "image" : null);
    return {
      sourceUrl,
      thumbnailUrl,
      text,
      authorUsername,
      authorDisplayName:
        this.pickText(record, ["author_name", "display_name", "nickname"]) ??
        this.pickText(author, ["display_name", "full_name", "nickname", "name"]) ??
        this.cleanMediaName(fallbackName) ??
        this.officialMediaName(authorUsername) ??
        this.cleanMediaName(this.pickText(record, ["source"])),
      authorAvatarUrl:
        this.pickText(record, [
          "author_avatar_url",
          "avatar_url",
          "profile_pic_url_hd",
          "profile_pic_url",
          "owner_profile_pic_url",
        ]) ??
        this.pickText(author, [
          "avatar_url",
          "avatar_thumb",
          "avatarThumb",
          "profile_pic_url_hd",
          "profile_pic_url",
          "profile_image_url_https",
          "profileImageUrl",
        ]) ??
        this.pickText(rawAuthor, [
          "avatar_url",
          "avatar_thumb",
          "avatarThumb",
          "profile_pic_url_hd",
          "profile_pic_url",
          "profile_image_url_https",
          "profileImageUrl",
        ]),
      authorProfileUrl:
        this.pickText(record, ["author_profile_url", "profile_url"]) ??
        this.pickText(author, ["url", "profile_url"]) ??
        this.pickText(rawAuthor, ["url", "profile_url"]) ??
        this.profileUrl(platform, authorUsername),
      authorBio:
        this.pickText(record, ["author_bio", "bio"]) ??
        this.pickText(author, ["bio", "signature", "description", "rawDescription"]) ??
        this.pickText(rawAuthor, ["bio", "signature", "description", "rawDescription"]),
      verified:
        this.pickBoolean(record, ["verified", "is_verified"]) ||
        this.pickBoolean(author, ["verified", "is_verified"]),
      official:
        platform === "news" ||
        (authorUsername
          ? OFFICIAL_MEDIA.has(authorUsername.replace(/^@/, "").toLowerCase())
          : false),
      mediaType,
      language: this.pickText(record, ["lang", "language"]),
      location: this.pickText(record, ["location", "place"]),
      postedAt: this.pickDate(record, [
        "posted_at",
        "taken_at_iso",
        "taken_at",
        "created_at",
        "create_time",
        "timestamp",
        "published_at",
        "publishedAt",
        "publish_ts",
        "publish_date",
        "publication_date",
        "pubDate",
        "date",
      ]),
      likeCount: this.pickMetric(record, stats, [
        "like_count",
        "likes",
        "diggCount",
        "favorite_count",
      ]),
      commentCount: this.pickMetric(record, stats, [
        "comment_count",
        "comments",
        "commentCount",
        "reply_count",
      ]),
      viewCount: this.pickMetric(record, stats, [
        "view_count",
        "viewCount",
        "views",
        "video_view_count",
        "videoViewCount",
        "play_count",
        "playCount",
        "playcount",
        "impression_count",
        "impressionCount",
        "impressions",
      ]),
      shareCount: this.pickMetric(record, stats, [
        "share_count",
        "shares",
        "shareCount",
        "retweet_count",
      ]),
      bookmarkCount: this.pickMetric(record, stats, [
        "bookmark_count",
        "collectCount",
        "save_count",
      ]),
      quoteCount: this.pickMetric(record, stats, ["quote_count", "quoteCount", "quotes"]),
      followerCount:
        this.pickBigInt(record, ["follower_count", "followers"]) ||
        this.pickBigInt(author, [
          "follower_count",
          "followers",
          "followerCount",
          "followersCount",
        ]) ||
        this.pickBigInt(rawAuthor, [
          "follower_count",
          "followers",
          "followerCount",
          "followersCount",
        ]),
      metadata: this.json(record),
      retrievalLayer: this.retrievalLayer(record),
      confidenceScore: this.confidenceScore(record),
      externalId: this.pickText(record, [
        "id",
        "post_id",
        "media_id",
        "video_id",
        "aweme_id",
        "tweet_id",
        "article_id",
        "shortcode",
      ]),
    };
  }

  private records(value: unknown): JsonRecord[] {
    const root = this.record(value);
    const result = root && "result" in root ? root.result : value;
    return this.findRecords(result, 0);
  }

  private commentRetrieval(value: unknown, records: JsonRecord[]): JsonRecord {
    for (const record of records) {
      const metadata = this.record(record.adaptive_retrieval);
      if (metadata) return metadata;
    }
    return this.findCommentRetrieval(value, 0, new Set<unknown>()) ?? {};
  }

  private findCommentRetrieval(
    value: unknown,
    depth: number,
    seen: Set<unknown>,
  ): JsonRecord | null {
    if (depth > 8 || value === null || seen.has(value)) return null;
    if (typeof value === "object") seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = this.findCommentRetrieval(item, depth + 1, seen);
        if (found) return found;
      }
      return null;
    }
    const record = this.record(value);
    if (!record) return null;
    const adaptive = this.record(record.adaptive_retrieval);
    if (adaptive) return adaptive;
    for (const nested of Object.values(record)) {
      if (nested === null || typeof nested !== "object") continue;
      const found = this.findCommentRetrieval(nested, depth + 1, seen);
      if (found) return found;
    }
    return null;
  }

  private safeCount(value: unknown, fallback: number): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : fallback;
  }

  private findRecords(value: unknown, depth: number): JsonRecord[] {
    if (depth > 6) return [];
    if (Array.isArray(value)) {
      const records = value.filter((item): item is JsonRecord => this.record(item) !== null);
      if (records.some((item) => this.looksLikeContent(item))) return records;
      return records.flatMap((item) => this.findRecords(item, depth + 1));
    }
    const record = this.record(value);
    if (!record) return [];
    for (const key of [
      "items",
      "item",
      "posts",
      "videos",
      "tweets",
      "articles",
      "data",
      "results",
      "comments",
      "edges",
    ]) {
      if (record[key] !== undefined) {
        const found = this.findRecords(record[key], depth + 1);
        if (found.length > 0) return found;
      }
    }
    return this.looksLikeContent(record) ? [record] : [];
  }

  private looksLikeContent(value: JsonRecord): boolean {
    return [
      "caption",
      "text",
      "description",
      "title",
      "content",
      "post_url",
      "url",
      "shortcode",
    ].some((key) => value[key] !== undefined);
  }

  private params(input: unknown): JsonRecord {
    const value = this.record(input);
    return this.record(value?.params) ?? {};
  }

  private actor(input: unknown): string {
    return this.text(this.record(input)?.actor) ?? "";
  }

  private isCommentActor(actor: string): boolean {
    return actor.includes("comment") || actor.includes("replies");
  }

  private isProfileActor(actor: string): boolean {
    return actor === "profile_summary" || actor === "profile_detail";
  }

  private findProfileEnvelope(value: unknown, depth: number): JsonRecord | null {
    if (depth > 7) return null;
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = this.findProfileEnvelope(item, depth + 1);
        if (found) return found;
      }
      return null;
    }
    const record = this.record(value);
    if (!record) return null;
    const profile = this.record(record.profile);
    if (
      profile &&
      (this.pickText(profile, ["username"]) ||
        this.pickText(profile, ["profile_pic_url", "profile_pic_url_hd"]))
    ) {
      return record;
    }
    for (const key of ["result", "data", "item", "items", "payload"]) {
      const found = this.findProfileEnvelope(record[key], depth + 1);
      if (found) return found;
    }
    return null;
  }

  private profileUrl(platform: string, username: string | null): string | null {
    if (!username) return null;
    const handle = username.replace(/^@/, "");
    if (platform === "instagram") return `https://www.instagram.com/${handle}/`;
    if (platform === "tiktok") return `https://www.tiktok.com/@${handle}`;
    if (platform === "twitter") return `https://x.com/${handle}`;
    return null;
  }

  private pickMetric(primary: JsonRecord, secondary: JsonRecord, keys: string[]): bigint {
    const direct = this.pickBigInt(primary, keys);
    return direct !== 0n ? direct : this.pickBigInt(secondary, keys);
  }

  private pickText(record: JsonRecord, keys: string[]): string | null {
    for (const key of keys) {
      const value = this.text(record[key]);
      if (value) return value;
    }
    return null;
  }

  private pickMediaUrl(records: JsonRecord[], keys: string[]): string | null {
    for (const record of records) {
      for (const key of keys) {
        const value = record[key];
        const direct = this.text(value);
        if (direct && /^https?:\/\//i.test(direct)) return direct;
        if (Array.isArray(value)) {
          const first = value.find(
            (item): item is string => typeof item === "string" && /^https?:\/\//i.test(item),
          );
          if (first) return first;
        }
        const nested = this.record(value);
        if (!nested) continue;
        const nestedDirect = this.pickText(nested, ["url", "uri", "src"]);
        if (nestedDirect && /^https?:\/\//i.test(nestedDirect)) return nestedDirect;
        for (const listKey of ["url_list", "urlList", "urls"]) {
          const list = nested[listKey];
          if (!Array.isArray(list)) continue;
          const first = list.find(
            (item): item is string => typeof item === "string" && /^https?:\/\//i.test(item),
          );
          if (first) return first;
        }
      }
    }
    return null;
  }

  private findNestedMediaUrl(value: unknown, depth = 0): string | null {
    if (depth > 6) return null;
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = this.findNestedMediaUrl(item, depth + 1);
        if (found) return found;
      }
      return null;
    }
    const record = this.record(value);
    if (!record) return null;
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
      "origin_cover",
      "originCover",
      "dynamic_cover",
      "dynamicCover",
      "image",
      ...(depth > 0 ? ["url", "src", "uri"] : []),
    ];
    const direct = this.pickMediaUrl([record], directKeys);
    if (direct) return direct;
    for (const key of [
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
      const found = this.findNestedMediaUrl(record[key], depth + 1);
      if (found) return found;
    }
    return null;
  }

  private mediaRecords(record: JsonRecord, keys: string[]): JsonRecord[] {
    for (const key of keys) {
      const value = record[key];
      if (Array.isArray(value)) {
        const items = value
          .map((item) => this.record(item))
          .filter((item): item is JsonRecord => item !== null);
        if (items.length > 0) return items;
      }
      const item = this.record(value);
      if (item) return [item];
    }
    return [];
  }

  private pickBigInt(record: JsonRecord, keys: string[]): bigint {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === "bigint") return value;
      if (typeof value === "number" && Number.isFinite(value))
        return BigInt(Math.max(0, Math.trunc(value)));
      if (typeof value === "string") {
        const normalized = value.replace(/[^\d-]/g, "");
        if (normalized) {
          try {
            return BigInt(normalized);
          } catch {
            // Ignore malformed counters.
          }
        }
      }
    }
    return 0n;
  }

  private pickBoolean(record: JsonRecord, keys: string[]): boolean {
    return keys.some((key) => record[key] === true || record[key] === 1 || record[key] === "true");
  }

  private pickDate(record: JsonRecord, keys: string[]): Date | null {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === "number" && Number.isFinite(value)) {
        const date = new Date(value < 10_000_000_000 ? value * 1000 : value);
        if (!Number.isNaN(date.getTime())) return date;
      }
      if (typeof value === "string" && value.trim()) {
        const date = new Date(value);
        if (!Number.isNaN(date.getTime())) return date;
      }
    }
    return null;
  }

  private cleanMediaName(value: string | null): string | null {
    if (!value || /^(?:priority_media_profile|search)[:_]/i.test(value.trim())) return null;
    return value.trim();
  }

  private async findDuplicate(
    workspaceId: string,
    normalizedUrl: string,
    normalizedCaption: string,
    normalizedAuthor: string,
    postedAt: Date | null,
  ) {
    if (normalizedUrl) {
      const exact = await this.prisma.datasetPost.findFirst({
        where: { workspaceId, normalizedUrl, archivedAt: null },
        orderBy: { updatedAt: "desc" },
      });
      if (exact) return exact;
    }
    if (normalizedCaption.length < 32) return null;
    // Keep compatibility with lightweight repository doubles used by older
    // integrations; the real Prisma delegate always provides findMany.
    if (typeof this.prisma.datasetPost.findMany !== "function") return null;
    const from = postedAt ? new Date(postedAt.getTime() - 48 * 60 * 60 * 1000) : undefined;
    const to = postedAt ? new Date(postedAt.getTime() + 48 * 60 * 60 * 1000) : undefined;
    const candidates = await this.prisma.datasetPost.findMany({
      where: {
        workspaceId,
        archivedAt: null,
        ...(from && to ? { postedAt: { gte: from, lte: to } } : {}),
      },
      orderBy: { updatedAt: "desc" },
      take: 60,
    });
    return (
      candidates.find((candidate) => {
        const authorSimilarity = normalizedSimilarity(
          normalizedAuthor,
          candidate.normalizedAuthor ??
            candidate.authorUsername ??
            candidate.authorDisplayName ??
            "",
        );
        const captionSimilarity = normalizedSimilarity(
          normalizedCaption,
          candidate.normalizedCaption ?? candidate.text,
        );
        return captionSimilarity >= 0.92 && (authorSimilarity >= 0.5 || captionSimilarity >= 0.97);
      }) ?? null
    );
  }

  private normalizeText(value: string): string {
    return value
      .toLocaleLowerCase("id-ID")
      .normalize("NFKD")
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  private normalizeUrl(value: string | null): string {
    if (!value) return "";
    try {
      const url = new URL(value);
      url.hash = "";
      for (const key of [...url.searchParams.keys()]) {
        if (/^(utm_|fbclid|gclid)/i.test(key)) url.searchParams.delete(key);
      }
      return url.toString().replace(/\/$/, "").toLocaleLowerCase();
    } catch {
      return value
        .trim()
        .replace(/[?#].*$/, "")
        .replace(/\/$/, "")
        .toLocaleLowerCase();
    }
  }

  private maximumBigInt(left: bigint, right: bigint): bigint {
    return left > right ? left : right;
  }

  private retrievalLayer(record: JsonRecord): RetrievalLayer | null {
    const value = this.pickText(record, ["retrieval_layer", "retrievalLayer"]);
    return value && Object.values(RetrievalLayer).includes(value as RetrievalLayer)
      ? (value as RetrievalLayer)
      : RetrievalLayer.PLATFORM_SEARCH;
  }

  private confidenceScore(record: JsonRecord): number {
    const value = Number(record.confidence_score ?? record.confidenceScore ?? 80);
    return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 80;
  }

  private officialMediaName(username: string | null): string | null {
    if (!username) return null;
    return OFFICIAL_MEDIA_NAMES.get(username.replace(/^@/, "").toLowerCase()) ?? null;
  }

  private text(value: unknown): string | null {
    return typeof value === "string" && value.trim() ? value.trim() : null;
  }

  private record(value: unknown): JsonRecord | null {
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as JsonRecord)
      : null;
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
