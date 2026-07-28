import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { JobStatus, ReportExportFormat, ReportStatus, type Prisma } from "@prisma/client";
import type { AuthenticatedUser } from "../../common/types/request-context";
import { AuditService } from "../audit/audit.service";
import { engineResultRecords, normalizeEngineResult } from "../engine/engine-result-normalizer";
import { classifyEngineFailure } from "../engine/engine-failure";
import { EngineService } from "../engine/engine.service";
import type {
  CreateReportDto,
  EnrichReportCommentsDto,
  ReportScrapingResultsDto,
  ReportDecisionDto,
  StartReportScrapingDto,
  SummarizeReportScrapingDto,
  UpdateReportDto,
} from "./dto/report.dto";
import { ReportAiService } from "./report-ai.service";
import { ReportRepository } from "./report.repository";

@Injectable()
export class ReportService {
  constructor(
    private readonly repository: ReportRepository,
    private readonly audit: AuditService,
    private readonly engines: EngineService,
    private readonly ai: ReportAiService,
  ) {}

  async overview(workspaceId: string, user: AuthenticatedUser) {
    const approvedOnly =
      (user.permissions.includes("report.view.approved") ||
        user.permissions.includes("report.read.approved")) &&
      !user.permissions.includes("report.view") &&
      !user.permissions.includes("report.read");
    const data = await this.repository.overview(workspaceId, approvedOnly);
    return {
      total: data.total,
      drafts: data.drafts,
      approved: data.approved,
      reports: data.reports.map((report) => ({
        id: report.id,
        investigationId: report.investigationId,
        investigation: report.investigation?.title ?? null,
        title: report.title,
        status: report.status.toLowerCase(),
        author: report.author.name,
        version: report.currentVersion,
        updatedAt: report.updatedAt.toISOString(),
      })),
    };
  }

  async startScraping(workspaceId: string, userId: string, input: StartReportScrapingDto) {
    const queries = this.normalizedQueries(input.queries);
    const lookbackDays = this.lookbackDays(input.lookbackDays);
    if (input.mode === "hashtag" && input.platforms.includes("news")) {
      throw new BadRequestException("News Engine only supports keyword search");
    }
    const requests = queries.flatMap((query) =>
      input.platforms.map((platform) => {
        const limit = input.limits[platform];
        if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 5 || limit > 40) {
          throw new BadRequestException(`Post limit for ${platform} must be between 5 and 40`);
        }
        return {
          platform,
          query,
          request: {
            investigationId: input.investigationId,
            actor: this.scrapingActor(platform, input.mode),
            mode: "async" as const,
            params: this.scrapingParameters(platform, input.mode, query, limit, lookbackDays),
            priority: 3,
          },
        };
      }),
    );

    const jobs: Array<Record<string, unknown>> = [];
    const errors: Array<{
      platform: StartReportScrapingDto["platforms"][number];
      query: string;
      message: string;
    }> = [];
    for (const item of requests) {
      try {
        const job = await this.engines.crawl(workspaceId, userId, item.platform, item.request);
        jobs.push({ ...job, platform: item.platform, query: item.query });
      } catch (error) {
        errors.push({
          platform: item.platform,
          query: item.query,
          message: error instanceof Error ? error.message : "Unable to queue scraping job",
        });
      }
    }

    return {
      investigationId: input.investigationId,
      mode: input.mode,
      queries,
      context: input.context?.trim() ?? "",
      lookbackDays,
      includeTopComments: input.includeTopComments === true,
      commentLimits: input.commentLimits ?? {},
      requestedPlatforms: input.platforms.length,
      requestedJobs: requests.length,
      queuedJobs: jobs.length,
      jobs,
      errors,
      createdAt: new Date().toISOString(),
    };
  }

  async scrapingResults(workspaceId: string, input: ReportScrapingResultsDto) {
    const references = this.uniqueJobReferences(input.jobs);
    const statusConcurrency = this.statusPollConcurrency();
    for (let index = 0; index < references.length; index += statusConcurrency) {
      await Promise.allSettled(
        references
          .slice(index, index + statusConcurrency)
          .map((job) => this.engines.status(workspaceId, job.platform, job.registryJobId)),
      );
    }

    const jobs = await this.repository.findScrapingJobs(
      workspaceId,
      references.map((job) => job.registryJobId),
    );
    const byId = new Map(jobs.map((job) => [job.id, job]));
    const items = references.map((reference) => {
      const job = byId.get(reference.registryJobId);
      if (!job) {
        return {
          ...reference,
          jobId: reference.registryJobId,
          status: "failed",
          startedAt: null,
          finishedAt: null,
          records: 0,
          errorMessage: "Scraping job tidak ditemukan",
          result: null,
        };
      }
      try {
        const normalizedOutput =
          reference.kind === "comments" ? job.output : normalizeEngineResult(job.output, job.input);
        const output = this.jsonRecord(normalizedOutput);
        const failure = classifyEngineFailure(job.errorMessage);
        const rawResult = output?.result ?? normalizedOutput;
        const topComments = reference.kind === "comments" ? this.topComments(rawResult) : [];
        const parentPost =
          reference.kind === "comments"
            ? this.commentPostMetadata(rawResult, reference.parentPostUrl)
            : null;
        const normalizedResult =
          reference.kind === "comments"
            ? {
                parentPostUrl: reference.parentPostUrl ?? null,
                parentPostAuthor: parentPost?.author ?? "",
                parentPostCaption: parentPost?.caption ?? "",
                parentPostImageUrl: parentPost?.imageUrl ?? "",
                topComments,
              }
            : rawResult;
        return {
          ...reference,
          jobId: job.externalJobId ?? job.id,
          actor: this.jobActor(job.input),
          status: job.status.toLowerCase(),
          startedAt: job.startedAt?.toISOString() ?? null,
          finishedAt: job.finishedAt?.toISOString() ?? null,
          records:
            reference.kind === "comments"
              ? topComments.length
              : engineResultRecords(normalizedOutput),
          errorMessage: job.errorMessage,
          failureCode: failure?.code ?? null,
          requiresSessionUpdate: failure?.requiresSessionUpdate ?? false,
          result:
            job.status === JobStatus.COMPLETED && output
              ? {
                  platform: job.engine.platform,
                  jobId: job.externalJobId ?? job.id,
                  actor: this.jobActor(job.input),
                  status: "completed",
                  records:
                    reference.kind === "comments"
                      ? topComments.length
                      : engineResultRecords(normalizedOutput),
                  result: normalizedResult,
                  retrievedAt:
                    typeof output.retrievedAt === "string"
                      ? output.retrievedAt
                      : (job.finishedAt?.toISOString() ?? new Date().toISOString()),
                }
              : null,
        };
      } catch (error) {
        return {
          ...reference,
          jobId: job.externalJobId ?? job.id,
          actor: this.jobActor(job.input),
          status: "failed",
          startedAt: job.startedAt?.toISOString() ?? null,
          finishedAt: job.finishedAt?.toISOString() ?? null,
          records: 0,
          errorMessage: `Output job tidak dapat dinormalisasi: ${this.errorMessage(error)}`,
          failureCode: "engine_error",
          requiresSessionUpdate: false,
          result: null,
        };
      }
    });
    return {
      total: items.length,
      completed: items.filter((item) => item.status === "completed").length,
      failed: items.filter((item) => ["failed", "cancelled"].includes(item.status)).length,
      pending: items.filter((item) => !["completed", "failed", "cancelled"].includes(item.status))
        .length,
      items,
    };
  }

  async summarizeScraping(workspaceId: string, userId: string, input: SummarizeReportScrapingDto) {
    const batch = await this.scrapingResults(workspaceId, input);
    const completed = batch.items.filter((item) => item.status === "completed" && item.result);
    if (completed.length === 0) {
      throw new ConflictException("Tidak ada hasil scraping yang dapat dianalisis");
    }
    const posts = this.balancedAnalysisPosts(batch.items);
    if (posts.length === 0) {
      throw new ConflictException("Hasil scraping tidak memiliki caption yang dapat dianalisis");
    }
    const sourceCount = posts.filter((post) =>
      /^\[(?:SOCIAL_COMMENT|SOCIAL_POST|NEWS_ARTICLE)\b/.test(post),
    ).length;
    const analysis = await this.ai.summarize({
      context: input.context.trim(),
      sourceCount,
      sourceText: posts.join("\n\n").slice(0, 90_000),
    });
    await this.record(
      workspaceId,
      userId,
      "report.ai.summarize",
      completed
        .map((item) => item.registryJobId)
        .join(",")
        .slice(0, 500),
    );
    return {
      ...analysis,
      sourceCount,
      completedJobs: completed.length,
      failedJobs: batch.failed,
      pendingJobs: batch.pending,
      partial: batch.failed > 0 || batch.pending > 0,
      warnings: [
        ...(batch.failed > 0
          ? [`${batch.failed} job gagal dan tidak disertakan dalam analisis`]
          : []),
        ...(batch.pending > 0
          ? [`${batch.pending} job masih diproses; analisis memakai hasil yang sudah tersedia`]
          : []),
      ],
    };
  }

  async enrichComments(
    workspaceId: string,
    userId: string,
    input: EnrichReportCommentsDto,
    context?: { schedulerExecutionId?: string },
  ) {
    const batch = await this.scrapingResults(workspaceId, input);
    const supported = new Set(["instagram", "tiktok", "twitter"]);
    const targets = batch.items
      .filter(
        (item) =>
          item.status === "completed" &&
          item.result &&
          item.kind !== "comments" &&
          supported.has(item.platform),
      )
      .flatMap((item) =>
        this.postTargets(item.result?.result)
          .filter((target) => this.isSocialPostUrl(item.platform, target.url))
          .map((target) => ({
            ...target,
            platform: item.platform as "instagram" | "tiktok" | "twitter",
            query: item.query,
          })),
      );

    const selectedByPlatform = [...new Set(targets.map((target) => target.platform))].map(
      (platform) => {
        const requestedComments = input.commentLimits[platform] ?? 0;
        if (
          !Number.isInteger(requestedComments) ||
          requestedComments < 10 ||
          requestedComments > 4_000
        ) {
          return [];
        }

        // Every selected post contributes exactly its ten most-liked comments.
        const maxPosts = Math.max(1, Math.floor(requestedComments / 10));
        return targets
          .filter((target) => target.platform === platform)
          .sort(
            (left, right) =>
              right.commentCount - left.commentCount || right.engagement - left.engagement,
          )
          .filter(
            (target, index, values) =>
              values.findIndex((candidate) => candidate.url === target.url) === index,
          )
          .slice(0, maxPosts)
          .map((target) => ({
            ...target,
            maxComments: 10,
          }));
      },
    );
    const selected = Array.from(
      { length: Math.max(0, ...selectedByPlatform.map((group) => group.length)) },
      (_, index) => selectedByPlatform.flatMap((group) => (group[index] ? [group[index]] : [])),
    ).flat();

    const jobs: Array<Record<string, unknown>> = [];
    const errors: Array<Record<string, unknown>> = [];
    const queuedByPlatform = new Map<string, number>();
    for (const [targetIndex, target] of selected.entries()) {
      try {
        const actor = this.commentActor(target.platform, target.url);
        const job = await this.engines.crawl(
          workspaceId,
          userId,
          target.platform,
          {
            investigationId: input.investigationId,
            actor,
            mode: "async",
            params: this.commentParameters(target.platform, target.url, target.maxComments),
            priority: 2,
          },
          context,
        );
        jobs.push({
          ...job,
          platform: target.platform,
          query: target.query,
          kind: "comments",
          parentPostUrl: target.url,
        });
        const queuedCount = (queuedByPlatform.get(target.platform) ?? 0) + 1;
        queuedByPlatform.set(target.platform, queuedCount);
        if (targetIndex < selected.length - 1) {
          await this.commentQueueDelay(target.platform, queuedCount);
        }
      } catch (error) {
        errors.push({
          platform: target.platform,
          query: target.query,
          parentPostUrl: target.url,
          message: error instanceof Error ? error.message : "Unable to queue comment actor",
        });
      }
    }

    await this.record(
      workspaceId,
      userId,
      "report.comments.enrich",
      jobs
        .map((job) => String(job.registryJobId ?? ""))
        .join(",")
        .slice(0, 500),
    );
    return {
      requestedPosts: selected.length,
      queuedJobs: jobs.length,
      jobs,
      errors,
      createdAt: new Date().toISOString(),
    };
  }

  async generateIntelligence(
    workspaceId: string,
    userId: string,
    input: SummarizeReportScrapingDto,
  ) {
    const batch = await this.scrapingResults(workspaceId, input);
    const completed = batch.items.filter((item) => item.status === "completed" && item.result);
    if (completed.length === 0) {
      throw new ConflictException("Tidak ada hasil scraping yang dapat menjadi sumber intelijen");
    }
    const posts = this.balancedAnalysisPosts(batch.items);
    if (posts.length === 0) {
      throw new ConflictException("Hasil scraping tidak memiliki konten yang dapat dianalisis");
    }
    const sourceCount = posts.filter((post) =>
      /^\[(?:SOCIAL_COMMENT|SOCIAL_POST|NEWS_ARTICLE)\b/.test(post),
    ).length;
    const intelligence = await this.ai.generateIntelligence({
      context: input.context.trim(),
      sourceCount,
      sourceText: posts.join("\n\n").slice(0, 100_000),
    });
    await this.record(
      workspaceId,
      userId,
      "report.ai.intelligence",
      completed
        .map((item) => item.registryJobId)
        .join(",")
        .slice(0, 500),
    );
    return {
      ...intelligence,
      sourceCount,
      completedJobs: completed.length,
      failedJobs: batch.failed,
      pendingJobs: batch.pending,
      partial: batch.failed > 0 || batch.pending > 0,
    };
  }

  async detail(workspaceId: string, id: string, user: AuthenticatedUser) {
    const report = await this.requireExisting(workspaceId, id);
    if (
      (user.permissions.includes("report.view.approved") ||
        user.permissions.includes("report.read.approved")) &&
      !user.permissions.includes("report.view") &&
      !user.permissions.includes("report.read") &&
      report.status !== ReportStatus.APPROVED &&
      report.status !== ReportStatus.PUBLISHED
    ) {
      throw new NotFoundException("Report not found");
    }
    return report;
  }

  async create(workspaceId: string, userId: string, input: CreateReportDto) {
    const investigation = await this.repository.findInvestigation(
      workspaceId,
      input.investigationId,
    );
    if (!investigation) throw new NotFoundException("Investigation not found");
    const report = await this.repository.create({
      workspaceId,
      investigationId: input.investigationId,
      createdBy: userId,
      title: input.title,
      content: input.content as Prisma.InputJsonValue,
      ...(this.jsonRecord(input.content)?.aiAnalysis
        ? {
            status: ReportStatus.REVIEW,
            changeSummary: "Saved from AI scraping analysis",
          }
        : {}),
    });
    await this.record(workspaceId, userId, "report.create", report.id);
    return report;
  }

  async update(workspaceId: string, userId: string, id: string, input: UpdateReportDto) {
    const existing = await this.requireExisting(workspaceId, id);
    this.assertMutable(existing.status);
    const report = await this.repository.updateVersion(workspaceId, id, userId, {
      ...(input.title ? { title: input.title } : {}),
      ...(input.content ? { content: input.content as Prisma.InputJsonValue } : {}),
      ...(input.changeSummary ? { changeSummary: input.changeSummary } : {}),
    });
    await this.record(workspaceId, userId, "report.update", id);
    return report;
  }

  async generate(workspaceId: string, userId: string, id: string) {
    const existing = await this.requireExisting(workspaceId, id);
    this.assertMutable(existing.status);
    if (!existing.investigation) {
      throw new ConflictException("Report must reference an investigation");
    }
    const content = {
      executiveSummary: existing.content,
      investigation: {
        id: existing.investigation.id,
        title: existing.investigation.title,
        description: existing.investigation.description,
        platform: existing.investigation.platform,
        target: existing.investigation.target,
        status: existing.investigation.status,
      },
      timeline: existing.investigation.timeline,
      evidence: existing.investigation.evidence,
      generatedAt: new Date().toISOString(),
    };
    const report = await this.repository.updateVersion(workspaceId, id, userId, {
      content: content as unknown as Prisma.InputJsonValue,
      status: ReportStatus.REVIEW,
      changeSummary: "Generated from latest investigation data",
    });
    await this.record(workspaceId, userId, "report.generate", id);
    return report;
  }

  async approve(workspaceId: string, userId: string, id: string, input: ReportDecisionDto) {
    const report = await this.requireExisting(workspaceId, id);
    if (report.status !== ReportStatus.REVIEW) {
      throw new ConflictException("Only reports in review may be approved");
    }
    const approved = await this.repository.approve(workspaceId, id, userId, input.comment);
    await this.record(workspaceId, userId, "report.approve", id);
    return approved;
  }

  async publish(workspaceId: string, userId: string, id: string) {
    const report = await this.requireExisting(workspaceId, id);
    if (report.status !== ReportStatus.APPROVED) {
      throw new ConflictException("Only approved reports may be published");
    }
    const published = await this.repository.setStatus(
      workspaceId,
      id,
      ReportStatus.PUBLISHED,
      new Date(),
    );
    await this.record(workspaceId, userId, "report.publish", id);
    return published;
  }

  async archive(workspaceId: string, userId: string, id: string) {
    await this.requireExisting(workspaceId, id);
    const archived = await this.repository.setStatus(workspaceId, id, ReportStatus.ARCHIVED);
    await this.record(workspaceId, userId, "report.archive", id);
    return archived;
  }

  async remove(workspaceId: string, userId: string, id: string) {
    const report = await this.requireExisting(workspaceId, id);
    if (report.status === ReportStatus.PUBLISHED) {
      throw new ConflictException("Published reports are immutable");
    }
    const deleted = await this.repository.softDelete(workspaceId, id);
    await this.record(workspaceId, userId, "report.delete", id);
    return deleted;
  }

  async versions(workspaceId: string, id: string) {
    await this.requireExisting(workspaceId, id);
    return this.repository.versions(workspaceId, id);
  }

  async export(workspaceId: string, userId: string, id: string, format: ReportExportFormat) {
    const report = await this.requireExisting(workspaceId, id);
    await this.repository.recordExport(workspaceId, id, userId, format);
    await this.record(workspaceId, userId, "report.export", id);
    return {
      format: format.toLowerCase(),
      filename: `${report.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.${format.toLowerCase()}`,
      generatedAt: new Date().toISOString(),
      report: {
        id: report.id,
        title: report.title,
        status: report.status,
        version: report.currentVersion,
        content: report.content,
      },
    };
  }

  private scrapingActor(
    platform: StartReportScrapingDto["platforms"][number],
    mode: StartReportScrapingDto["mode"],
  ): string {
    if (platform === "twitter") return "twitter_search_tweets";
    if (platform === "news") return "keyword_search";
    return mode === "keyword" ? "keyword_search" : "hashtag_search";
  }

  private scrapingParameters(
    platform: StartReportScrapingDto["platforms"][number],
    mode: StartReportScrapingDto["mode"],
    query: string,
    limit: number,
    lookbackDays: 7 | 14 | 30,
  ): Record<string, unknown> {
    const dateWindow = this.dateWindow(lookbackDays);
    if (platform === "twitter") {
      return {
        keyword: mode === "hashtag" ? `#${query}` : query,
        lang: "id",
        limit,
        product: "Top",
        lookback_days: lookbackDays,
        since: dateWindow.from,
        until: dateWindow.untilExclusive,
      };
    }
    if (platform === "instagram") {
      return mode === "keyword"
        ? {
            keyword: query,
            max_posts: limit,
            max_hashtags: 3,
            per_hashtag_pages: 1,
            include_recent: true,
            days: lookbackDays,
            sort: "recent",
            lookback_days: lookbackDays,
            date_from: dateWindow.from,
            date_to: dateWindow.to,
          }
        : {
            hashtag: query,
            max_posts: limit,
            days: lookbackDays,
            sort: "recent",
            lookback_days: lookbackDays,
            date_from: dateWindow.from,
            date_to: dateWindow.to,
          };
    }
    if (platform === "news") {
      return {
        keyword: query,
        max_articles: limit,
        fetch_full_text: false,
        use_playwright: false,
        lookback_days: lookbackDays,
        date_from: dateWindow.from,
        date_to: dateWindow.to,
      };
    }
    return mode === "keyword"
      ? {
          keyword: query,
          max_posts: limit,
          max_hashtags: 3,
          days: lookbackDays,
          lookback_days: lookbackDays,
          date_from: dateWindow.from,
          date_to: dateWindow.to,
        }
      : {
          hashtag: query,
          max_posts: limit,
          days: lookbackDays,
          lookback_days: lookbackDays,
          date_from: dateWindow.from,
          date_to: dateWindow.to,
        };
  }

  private lookbackDays(value: number | undefined): 7 | 14 | 30 {
    return value === 14 || value === 30 ? value : 7;
  }

  private dateWindow(days: 7 | 14 | 30): {
    from: string;
    to: string;
    untilExclusive: string;
  } {
    const now = new Date();
    const from = new Date(now);
    from.setUTCDate(from.getUTCDate() - days);
    const untilExclusive = new Date(now);
    untilExclusive.setUTCDate(untilExclusive.getUTCDate() + 1);
    const date = (value: Date) => value.toISOString().slice(0, 10);
    return { from: date(from), to: date(now), untilExclusive: date(untilExclusive) };
  }

  private commentActor(platform: "instagram" | "tiktok" | "twitter", url: string): string {
    if (platform === "instagram") {
      return /\/reel(?:s)?\//i.test(url) ? "reels_comments" : "post_comments_only";
    }
    if (platform === "tiktok") return "video_comments";
    return "twitter_tweet_replies";
  }

  private commentParameters(
    platform: "instagram" | "tiktok" | "twitter",
    url: string,
    maxComments: number,
  ): Record<string, unknown> {
    if (platform === "instagram") {
      return /\/reel(?:s)?\//i.test(url)
        ? { reel_url: url, max_comments: maxComments }
        : { post_url: url, max_comments: maxComments };
    }
    if (platform === "tiktok") {
      return { post_url: url, max_comments: maxComments };
    }
    const tweetId = url.match(/\/status\/(\d+)/)?.[1];
    if (!tweetId) throw new BadRequestException(`Invalid Twitter post URL: ${url}`);
    return { tweet_id: tweetId, limit: maxComments };
  }

  private normalizedQueries(values: string[]): string[] {
    const queries = values
      .flatMap((value) => value.split(/[,\n;]/))
      .map((value) => value.trim().replace(/^#+/, ""))
      .filter(Boolean);
    const unique = [
      ...new Map(queries.map((query) => [query.toLocaleLowerCase(), query])).values(),
    ];
    if (unique.length === 0) {
      throw new BadRequestException("At least one keyword or hashtag is required");
    }
    if (unique.length > 10) {
      throw new BadRequestException("A maximum of 10 keywords or hashtags is allowed");
    }
    if (unique.some((query) => query.length < 2 || query.length > 100)) {
      throw new BadRequestException(
        "Each keyword or hashtag must contain between 2 and 100 characters",
      );
    }
    return unique;
  }

  private uniqueJobReferences(
    jobs: ReportScrapingResultsDto["jobs"],
  ): ReportScrapingResultsDto["jobs"] {
    return [
      ...new Map(
        jobs.map((job) => [
          job.registryJobId,
          { ...job, query: job.query.trim().replace(/^#+/, "") },
        ]),
      ).values(),
    ];
  }

  private jobActor(input: Prisma.JsonValue): string {
    const value = this.jsonRecord(input);
    return typeof value?.actor === "string" ? value.actor : "unknown";
  }

  private analysisPosts(
    platform: string,
    query: string,
    value: unknown,
    kind: "search" | "comments" = "search",
  ): string[] {
    const posts: string[] = [];
    const seen = new Set<unknown>();
    const seenContent = new Set<string>();
    const captions = [
      "caption",
      "description",
      "text",
      "full_text",
      "rawContent",
      "title",
      "content",
    ];
    const authors = [
      "username",
      "author",
      "owner_username",
      "screen_name",
      "channelTitle",
      "display_name",
    ];
    const metricFields = [
      "like_count",
      "likes",
      "likes_count",
      "comment_count",
      "comments_count",
      "view_count",
      "views",
      "play_count",
      "share_count",
      "retweet_count",
    ];

    const visit = (candidate: unknown, depth: number) => {
      if (depth > 9 || candidate === null || seen.has(candidate)) return;
      if (Array.isArray(candidate)) {
        seen.add(candidate);
        candidate.forEach((item) => visit(item, depth + 1));
        return;
      }
      const record = this.jsonRecord(candidate);
      if (!record) return;
      seen.add(candidate);
      const captionField = captions.find(
        (field) => typeof record[field] === "string" && (record[field] as string).trim().length > 0,
      );
      if (captionField) {
        const sourceUrl = ["url", "post_url", "video_url", "tweet_url", "permalink", "source_url"]
          .map((field) => record[field])
          .find((field): field is string => typeof field === "string" && field.trim().length > 0);
        const normalizedCaption = String(record[captionField]).trim().toLocaleLowerCase();
        const contentKey = sourceUrl
          ? sourceUrl
              .trim()
              .replace(/[?#].*$/, "")
              .replace(/\/+$/, "")
              .toLocaleLowerCase()
          : `${platform}|${normalizedCaption}`;
        if (seenContent.has(contentKey)) {
          Object.values(record).forEach((nested) => {
            if (typeof nested === "object" && nested !== null) {
              visit(nested, depth + 1);
            }
          });
          return;
        }
        seenContent.add(contentKey);
        const authorField = authors.find(
          (field) =>
            typeof record[field] === "string" && (record[field] as string).trim().length > 0,
        );
        const metrics = metricFields
          .filter((field) => typeof record[field] === "number" || typeof record[field] === "string")
          .map((field) => `${field}=${String(record[field])}`)
          .join(", ");
        posts.push(
          [
            `[${
              kind === "comments"
                ? "SOCIAL_COMMENT"
                : platform === "news"
                  ? "NEWS_ARTICLE"
                  : "SOCIAL_POST"
            } | platform=${platform} | query=${query}]`,
            authorField ? `author=${String(record[authorField])}` : "",
            `${platform === "news" ? "article" : kind === "comments" ? "text" : "caption"}=${String(
              record[captionField],
            ).slice(0, 1200)}`,
            metrics,
          ]
            .filter(Boolean)
            .join(" | "),
        );
      }
      Object.values(record).forEach((nested) => {
        if (typeof nested === "object" && nested !== null) {
          visit(nested, depth + 1);
        }
      });
    };

    visit(value, 0);
    return [...new Set(posts)];
  }

  private postTargets(
    value: unknown,
  ): Array<{ url: string; engagement: number; commentCount: number }> {
    const targets: Array<{ url: string; engagement: number; commentCount: number }> = [];
    const seen = new Set<unknown>();
    const linkFields = ["url", "post_url", "video_url", "tweet_url", "permalink", "webVideoUrl"];
    const metricFields = [
      "like_count",
      "likes",
      "likes_count",
      "comment_count",
      "comments_count",
      "reply_count",
      "replyCount",
      "view_count",
      "views",
      "play_count",
      "retweet_count",
    ];
    const visit = (candidate: unknown, depth: number) => {
      if (depth > 9 || candidate === null || seen.has(candidate)) return;
      if (Array.isArray(candidate)) {
        seen.add(candidate);
        candidate.forEach((item) => visit(item, depth + 1));
        return;
      }
      const record = this.jsonRecord(candidate);
      if (!record) return;
      seen.add(candidate);
      const url = linkFields
        .map((field) => record[field])
        .find((field): field is string => typeof field === "string" && /^https?:\/\//i.test(field));
      if (url) {
        const stats = this.jsonRecord(record.stats);
        const metricValue = (field: string) => record[field] ?? stats?.[field];
        const engagement = metricFields.reduce((total, field) => {
          const numeric = Number(metricValue(field));
          return total + (Number.isFinite(numeric) ? numeric : 0);
        }, 0);
        const commentCount = ["comment_count", "comments_count", "reply_count", "replyCount"]
          .map((field) => Number(metricValue(field)))
          .find((numeric) => Number.isFinite(numeric));
        targets.push({ url, engagement, commentCount: commentCount ?? 0 });
      }
      Object.values(record).forEach((nested) => visit(nested, depth + 1));
    };
    visit(value, 0);
    return targets;
  }

  private commentPostMetadata(
    value: unknown,
    parentPostUrl?: string,
  ): { author: string; caption: string; imageUrl: string } | null {
    const targetUrl = this.normalizedSourceUrl(parentPostUrl ?? "");
    if (!targetUrl) return null;

    let match: Record<string, unknown> | null = null;
    const seen = new Set<unknown>();
    const linkFields = [
      "url",
      "postUrl",
      "post_url",
      "video_url",
      "tweet_url",
      "permalink",
      "webVideoUrl",
    ];
    const visit = (candidate: unknown, depth: number) => {
      if (match || depth > 10 || candidate === null || seen.has(candidate)) return;
      if (Array.isArray(candidate)) {
        seen.add(candidate);
        candidate.forEach((item) => visit(item, depth + 1));
        return;
      }
      const record = this.jsonRecord(candidate);
      if (!record) return;
      seen.add(candidate);
      const url = linkFields
        .map((field) => record[field])
        .find((field): field is string => typeof field === "string" && field.trim().length > 0);
      if (url && this.normalizedSourceUrl(url) === targetUrl) {
        match = record;
        return;
      }
      Object.values(record).forEach((nested) => {
        if (typeof nested === "object" && nested !== null) visit(nested, depth + 1);
      });
    };
    visit(value, 0);
    if (!match) return null;

    return {
      author: this.recordString(match, ["owner", "author", "user", "username", "account", "name"]),
      caption: this.recordString(match, ["caption", "description", "text", "content", "title"]),
      imageUrl: this.recordImage(match),
    };
  }

  private isSocialPostUrl(platform: string, value: string): boolean {
    try {
      const url = new URL(value);
      const hostname = url.hostname.toLocaleLowerCase();
      const pathname = url.pathname.toLocaleLowerCase();
      if (platform === "instagram") {
        return hostname.includes("instagram") && /^\/(?:p|reel|tv)\//.test(pathname);
      }
      if (platform === "tiktok") {
        return (
          hostname.includes("tiktok") &&
          (pathname.includes("/video/") || hostname.startsWith("vm."))
        );
      }
      if (platform === "twitter") {
        return (
          (hostname.includes("twitter") || hostname === "x.com" || hostname.endsWith(".x.com")) &&
          pathname.includes("/status/")
        );
      }
      return false;
    } catch {
      return false;
    }
  }

  private recordString(record: Record<string, unknown>, fields: string[]): string {
    for (const field of fields) {
      const value = record[field];
      if (typeof value === "string" && value.trim()) return value.trim();
      const nested = this.jsonRecord(value);
      if (!nested) continue;
      for (const nestedField of ["username", "screen_name", "display_name", "name"]) {
        const nestedValue = nested[nestedField];
        if (typeof nestedValue === "string" && nestedValue.trim()) return nestedValue.trim();
      }
    }
    return "";
  }

  private recordImage(record: Record<string, unknown>, depth = 0): string {
    if (depth > 6) return "";
    for (const field of [
      "thumbnail_url",
      "thumbnailUrl",
      "display_url",
      "image_url",
      "imageUrl",
      "cover",
      "cover_url",
      "origin_cover",
      "dynamic_cover",
      "media_url",
      "media_url_https",
      "preview_image_url",
      "photo_url",
    ]) {
      const value = record[field];
      if (typeof value === "string" && /^https?:\/\//i.test(value)) return value;
    }
    for (const field of [
      "media",
      "image",
      "images",
      "photos",
      "video",
      "videos",
      "image_versions2",
      "candidates",
      "thumbnail",
    ]) {
      const value = record[field];
      if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === "string" && /^https?:\/\//i.test(item)) return item;
          const nested = this.jsonRecord(item);
          if (!nested) continue;
          const image = this.recordImage(nested, depth + 1);
          if (image) return image;
        }
        continue;
      }
      const nested = this.jsonRecord(value);
      if (!nested) continue;
      const image = this.recordImage(nested, depth + 1);
      if (image) return image;
    }
    if (depth > 0) {
      const url = record.url;
      if (typeof url === "string" && /^https?:\/\//i.test(url)) return url;
    }
    return "";
  }

  private normalizedSourceUrl(value: string): string {
    return value
      .trim()
      .replace(/[?#].*$/, "")
      .replace(/\/+$/, "")
      .toLocaleLowerCase();
  }

  private topComments(value: unknown): Array<Record<string, unknown>> {
    const comments: Array<Record<string, unknown>> = [];
    const seenObjects = new Set<unknown>();
    const seenComments = new Set<string>();
    const textFields = ["text", "comment", "content", "body", "full_text"];
    const likeFields = ["like_count", "likes", "likes_count", "digg_count", "favorite_count"];
    const authorFields = ["username", "author", "screen_name", "display_name", "nickname"];
    const commentCollectionFields = new Set([
      "comments",
      "replies",
      "top_liked_comments",
      "top_5_liked_comments",
      "top_comments",
    ]);

    const commentAuthor = (record: Record<string, unknown>): string => {
      for (const field of authorFields) {
        const value = record[field];
        if (typeof value === "string" && value.trim()) return value.trim();
        const nested = this.jsonRecord(value);
        if (!nested) continue;
        for (const nestedField of ["username", "screen_name", "display_name", "nickname", "name"]) {
          const nestedValue = nested[nestedField];
          if (typeof nestedValue === "string" && nestedValue.trim()) return nestedValue.trim();
        }
      }
      return "unknown";
    };

    const collectComment = (record: Record<string, unknown>) => {
      const comment = textFields
        .map((field) => record[field])
        .find((field): field is string => typeof field === "string" && field.trim().length > 0);
      if (!comment) return;
      const likes =
        likeFields
          .map((field) => Number(record[field] ?? this.jsonRecord(record.stats)?.[field]))
          .find((field) => Number.isFinite(field)) ?? 0;
      const author = commentAuthor(record);
      const key = `${author.toLocaleLowerCase()}|${comment.trim().toLocaleLowerCase()}`;
      if (seenComments.has(key)) return;
      seenComments.add(key);
      comments.push({
        author,
        text: comment.trim(),
        likes,
        ...(typeof record.created_at === "string" ? { createdAt: record.created_at } : {}),
      });
    };

    let foundCollection = false;
    const visit = (candidate: unknown, depth: number, insideCollection = false) => {
      if (depth > 10 || candidate === null || seenObjects.has(candidate)) return;
      if (Array.isArray(candidate)) {
        seenObjects.add(candidate);
        candidate.forEach((item) => visit(item, depth + 1, insideCollection));
        return;
      }
      const record = this.jsonRecord(candidate);
      if (!record) return;
      seenObjects.add(candidate);
      if (insideCollection) collectComment(record);
      Object.entries(record).forEach(([field, nested]) => {
        const isCommentCollection = commentCollectionFields.has(field);
        if (isCommentCollection) foundCollection = true;
        if (typeof nested === "object" && nested !== null) {
          visit(nested, depth + 1, insideCollection || isCommentCollection);
        }
      });
    };
    visit(value, 0);
    if (!foundCollection && comments.length === 0) {
      seenObjects.clear();
      visit(value, 0, true);
    }
    return comments
      .sort((left, right) => Number(right.likes ?? 0) - Number(left.likes ?? 0))
      .slice(0, 10);
  }

  private balancedAnalysisPosts(
    items: Array<{
      platform: string;
      query: string;
      result: unknown;
      kind?: "search" | "comments";
      parentPostUrl?: string;
    }>,
  ): string[] {
    const commentsByPost = new Map<
      string,
      { platform: string; sourceUrl: string; comments: Array<Record<string, unknown>> }
    >();
    const socialGroups: string[][] = [];
    const newsGroups: string[][] = [];
    const coverage = new Map<
      string,
      { posts: number; articles: number; commentGroups: number; comments: number }
    >();
    const platformCoverage = (platform: string) => {
      const current = coverage.get(platform) ?? {
        posts: 0,
        articles: 0,
        commentGroups: 0,
        comments: 0,
      };
      coverage.set(platform, current);
      return current;
    };

    // Keep the authoritative coverage manifest aligned with every requested platform,
    // including a platform that returned no usable records in this execution.
    for (const item of items) platformCoverage(item.platform);

    for (const item of items) {
      try {
        if (item.kind === "comments") {
          const sourceUrl = item.parentPostUrl ?? "";
          const key = `${item.platform}|${sourceUrl}`;
          const current = commentsByPost.get(key)?.comments ?? [];
          const comments = this.topComments(item.result).map((comment) => ({
            ...comment,
            sourceUrl,
          }));
          commentsByPost.set(key, {
            platform: item.platform,
            sourceUrl,
            comments: [...current, ...comments],
          });
          continue;
        }
        const entries = this.analysisPosts(item.platform, item.query, item.result, "search");
        const platform = platformCoverage(item.platform);
        if (item.platform === "news") {
          platform.articles += entries.length;
          newsGroups.push(entries);
        } else {
          platform.posts += entries.length;
          socialGroups.push(entries);
        }
      } catch {
        // A malformed completed job must not invalidate other usable sources.
      }
    }

    const commentGroups = [...commentsByPost.values()]
      .map(({ platform, sourceUrl, comments: values }) => {
        const unique = [
          ...new Map(
            values.map((comment) => [
              `${String(comment.author).toLocaleLowerCase()}|${String(comment.text).toLocaleLowerCase()}`,
              comment,
            ]),
          ).values(),
        ]
          .sort((left, right) => Number(right.likes ?? 0) - Number(left.likes ?? 0))
          .slice(0, 10);
        if (unique.length === 0) return null;
        const platformStats = platformCoverage(platform);
        platformStats.commentGroups += 1;
        platformStats.comments += unique.length;
        return {
          platform,
          lines: [
            `[SOCIAL_POST_COMMENT_GROUP | platform=${platform} | sourceUrl=${sourceUrl} | commentCount=${unique.length}]`,
            ...unique.map(
              (comment, index) =>
                `[SOCIAL_COMMENT | platform=${platform} | postRank=${index + 1} | likes=${Number(comment.likes ?? 0)} | sourceUrl=${String(comment.sourceUrl ?? "")}] author=${String(comment.author ?? "unknown")} | text=${String(comment.text ?? "").slice(0, 1200)}`,
            ),
          ],
        };
      })
      .filter(
        (
          group,
        ): group is {
          platform: string;
          lines: string[];
        } => Boolean(group),
      );

    const balancedCommentBlocks: string[] = [];
    const commentPlatforms = [...new Set(commentGroups.map((group) => group.platform))].sort();
    const groupsByPlatform = new Map(
      commentPlatforms.map((platform) => [
        platform,
        commentGroups.filter((group) => group.platform === platform),
      ]),
    );
    const longestCommentPlatform = Math.max(
      ...[...groupsByPlatform.values()].map((groups) => groups.length),
      0,
    );
    for (let index = 0; index < longestCommentPlatform; index += 1) {
      for (const platform of commentPlatforms) {
        const group = groupsByPlatform.get(platform)?.[index];
        if (group) balancedCommentBlocks.push(group.lines.join("\n"));
      }
    }

    const interleave = (groups: string[][], limit: number): string[] => {
      const balanced: string[] = [];
      const longest = Math.max(...groups.map((group) => group.length), 0);
      for (let index = 0; index < longest && balanced.length < limit; index += 1) {
        for (const group of groups) {
          const entry = group[index];
          if (entry) balanced.push(entry);
          if (balanced.length >= limit) break;
        }
      }
      return balanced;
    };

    const platformOrder = ["instagram", "tiktok", "twitter", "news"];
    const coverageManifest = [...coverage.entries()]
      .sort(
        ([left], [right]) =>
          (platformOrder.indexOf(left) < 0 ? platformOrder.length : platformOrder.indexOf(left)) -
          (platformOrder.indexOf(right) < 0 ? platformOrder.length : platformOrder.indexOf(right)),
      )
      .map(
        ([platform, counts]) =>
          `[SOURCE_COVERAGE | platform=${platform} | posts=${counts.posts} | articles=${counts.articles} | commentGroups=${counts.commentGroups} | comments=${counts.comments}]`,
      );

    return [
      "=== SOURCE COVERAGE MANIFEST (AUTHORITATIVE) ===",
      ...coverageManifest,
      "=== SOURCE MATERIAL BY PLATFORM (COMMENTS ARE MAX 10 PER POST) ===",
      ...interleave(
        [balancedCommentBlocks, interleave(socialGroups, 80), interleave(newsGroups, 40)],
        240,
      ),
    ].filter((entry, index, all) => all.indexOf(entry) === index);
  }

  private jsonRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  private errorMessage(error: unknown): string {
    if (error instanceof Error && error.message.trim()) return error.message.trim();
    if (typeof error === "string" && error.trim()) return error.trim();
    return "format output engine tidak dikenal";
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  private commentQueueDelay(platform: string, queuedCount: number): Promise<void> {
    const numberFromEnv = (name: string, fallback: number) => {
      const value = Number(process.env[name] ?? fallback);
      return Number.isFinite(value) ? Math.max(0, value) : fallback;
    };
    const batchSize = Math.max(1, Math.trunc(numberFromEnv("COMMENT_QUEUE_BATCH_SIZE", 4)));
    const baseGap =
      platform === "twitter"
        ? numberFromEnv("COMMENT_QUEUE_TWITTER_GAP_MS", 250)
        : numberFromEnv("COMMENT_QUEUE_SOCIAL_GAP_MS", 450);
    const cooldown =
      queuedCount % batchSize === 0
        ? numberFromEnv(
            platform === "twitter"
              ? "COMMENT_QUEUE_TWITTER_COOLDOWN_MS"
              : "COMMENT_QUEUE_SOCIAL_COOLDOWN_MS",
            platform === "twitter" ? 900 : 1_800,
          )
        : 0;
    return this.delay(baseGap + cooldown);
  }

  private statusPollConcurrency(): number {
    const configured = Number(process.env.REPORT_STATUS_POLL_CONCURRENCY ?? 12);
    return Number.isInteger(configured) && configured > 0 ? Math.min(configured, 32) : 12;
  }

  private assertMutable(status: ReportStatus) {
    if (status === ReportStatus.PUBLISHED || status === ReportStatus.ARCHIVED) {
      throw new ConflictException("Published or archived reports are immutable");
    }
  }

  private async requireExisting(workspaceId: string, id: string) {
    const report = await this.repository.findById(workspaceId, id);
    if (!report) throw new NotFoundException("Report not found");
    return report;
  }

  private record(workspaceId: string, userId: string, action: string, resourceId: string) {
    return this.audit.record({
      workspaceId,
      userId,
      action,
      resource: "report",
      resourceId,
    });
  }
}
