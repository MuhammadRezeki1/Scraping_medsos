import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { HealthStatus, JobStatus, type Prisma } from "@prisma/client";
import { connect } from "amqplib";
import Redis from "ioredis";
import { engineResultRecords } from "../engine/engine-result-normalizer";
import { EngineService } from "../engine/engine.service";
import type { ScrapingAnalysisQueryDto, ScrapingRunsQueryDto } from "./dto/scraping-monitoring.dto";
import { MonitoringRepository } from "./monitoring.repository";

@Injectable()
export class MonitoringService {
  constructor(
    private readonly repository: MonitoringRepository,
    private readonly engineService: EngineService,
  ) {}

  async dashboard(workspaceId: string) {
    await this.collectInfrastructure();
    const data = await this.repository.dashboard(workspaceId);
    const unhealthy = data.services.filter(
      ({ status }) => status === HealthStatus.UNHEALTHY || status === HealthStatus.OFFLINE,
    ).length;
    return {
      systemHealth:
        unhealthy === 0
          ? HealthStatus.HEALTHY
          : unhealthy < data.services.length
            ? HealthStatus.DEGRADED
            : HealthStatus.UNHEALTHY,
      ...data,
    };
  }

  health(workspaceId: string) {
    return this.repository.health(workspaceId);
  }

  metrics(workspaceId: string) {
    return this.repository.metrics(workspaceId);
  }

  incidents(workspaceId: string) {
    return this.repository.incidents(workspaceId);
  }

  services(workspaceId: string) {
    return this.repository.services(workspaceId);
  }

  runtimes(workspaceId: string) {
    return this.repository.runtimes(workspaceId);
  }

  browsers(workspaceId: string) {
    return this.repository.browsers(workspaceId);
  }

  engines(workspaceId: string) {
    return this.repository.engines(workspaceId);
  }

  async scrapingRuns(workspaceId: string, query: ScrapingRunsQueryDto) {
    await this.engineService.listJobs(workspaceId, { limit: 50 }).catch(() => []);
    const date = query.date ?? this.jakartaDate();
    const start = new Date(`${date}T00:00:00+07:00`);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    if (Number.isNaN(start.getTime())) {
      throw new NotFoundException("Invalid scraping date");
    }
    const data = await this.repository.scrapingRuns(workspaceId, {
      start,
      end,
      page: query.page,
      pageSize: query.pageSize,
      ...(query.platform ? { platform: query.platform } : {}),
      ...(query.status ? { status: query.status.toUpperCase() as JobStatus } : {}),
    });
    return {
      date,
      page: query.page,
      pageSize: query.pageSize,
      total: data.total,
      totalPages: Math.max(1, Math.ceil(data.total / query.pageSize)),
      counts: {
        completed: data.statusCounts.completed,
        running: data.statusCounts.running,
        failed: data.statusCounts.failed,
      },
      items: data.items.map((job) => this.scrapingRunSummary(job)),
    };
  }

  async scrapingRun(workspaceId: string, id: string) {
    const job = await this.repository.findScrapingRun(workspaceId, id);
    if (!job) throw new NotFoundException("Scraping run not found");
    if (job.status !== JobStatus.COMPLETED) {
      throw new ConflictException("Scraping result is available after the job completes");
    }

    let output = job.output;
    if (!this.hasResultPayload(output)) {
      output = (await this.engineService.result(
        workspaceId,
        job.engine.platform,
        job.id,
      )) as unknown as Prisma.JsonValue;
    }
    const outputRecord = this.jsonRecord(output);
    return {
      registryJobId: job.id,
      platform: job.engine.platform,
      actor: this.inputActor(job.input),
      jobId: job.externalJobId ?? job.id,
      status: job.status.toLowerCase(),
      records: this.outputRecords(output),
      result: outputRecord?.result ?? output,
      retrievedAt:
        typeof outputRecord?.retrievedAt === "string"
          ? outputRecord.retrievedAt
          : new Date().toISOString(),
      investigation: job.investigation,
      createdAt: job.createdAt.toISOString(),
      finishedAt: job.finishedAt?.toISOString() ?? null,
    };
  }

  async scrapingAnalysis(workspaceId: string, query: ScrapingAnalysisQueryDto) {
    const date = query.date ?? this.jakartaDate();
    const dayStart = new Date(`${date}T00:00:00+07:00`);
    if (Number.isNaN(dayStart.getTime())) {
      throw new NotFoundException("Invalid analysis date");
    }
    const start =
      query.hour === undefined
        ? dayStart
        : new Date(dayStart.getTime() + query.hour * 60 * 60 * 1000);
    const end = new Date(start.getTime() + (query.hour === undefined ? 24 : 1) * 60 * 60 * 1000);
    const reports = await this.repository.analysisReports(workspaceId);
    const source = query.source ?? "report";
    const analyses = reports
      .map((report) => this.analysisSummary(report))
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .filter(
        (item) =>
          item.source === source &&
          item.mode === query.mode &&
          new Date(item.generatedAt) >= start &&
          new Date(item.generatedAt) < end,
      );
    const total = analyses.length;
    const startIndex = (query.page - 1) * query.pageSize;
    return {
      mode: query.mode,
      date,
      hour: query.hour ?? null,
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      items: analyses.slice(startIndex, startIndex + query.pageSize),
    };
  }

  async database() {
    const started = Date.now();
    try {
      const result = await this.repository.databaseStatus();
      return {
        status: HealthStatus.HEALTHY,
        latencyMs: Date.now() - started,
        timestamp: result[0]?.now,
      };
    } catch (error) {
      return {
        status: HealthStatus.UNHEALTHY,
        latencyMs: Date.now() - started,
        error: error instanceof Error ? error.message : "Database unavailable",
      };
    }
  }

  private async collectInfrastructure(): Promise<void> {
    await Promise.all([this.checkDatabase(), this.checkRedis(), this.checkRabbit()]);
  }

  private scrapingRunSummary(job: {
    id: string;
    externalJobId: string | null;
    status: JobStatus;
    target: string;
    input: Prisma.JsonValue;
    output: Prisma.JsonValue | null;
    errorMessage: string | null;
    createdAt: Date;
    startedAt: Date | null;
    finishedAt: Date | null;
    engine: { platform: string; name: string };
    investigation: { id: string; title: string };
  }) {
    const input = this.jsonRecord(job.input);
    const params = this.jsonRecord(input?.params);
    const actor = this.inputActor(job.input);
    const requestedPosts =
      this.numberValue(params?.max_posts) ??
      this.numberValue(params?.max_articles) ??
      this.numberValue(params?.limit);
    const records = this.outputRecords(job.output);
    return {
      id: job.id,
      jobId: job.externalJobId ?? job.id,
      platform: job.engine.platform,
      engineName: job.engine.name,
      actor,
      mode:
        actor.includes("hashtag") ||
        (typeof params?.keyword === "string" && params.keyword.startsWith("#"))
          ? "hashtag"
          : "keyword",
      query: job.target.replace(/^#/, ""),
      requestedPosts,
      records,
      status: job.status.toLowerCase(),
      errorMessage: job.errorMessage,
      investigation: job.investigation,
      resultAvailable: records > 0 && this.hasResultPayload(job.output),
      createdAt: job.createdAt.toISOString(),
      startedAt: job.startedAt?.toISOString() ?? null,
      finishedAt: job.finishedAt?.toISOString() ?? null,
    };
  }

  private analysisSummary(report: {
    id: string;
    title: string;
    content: Prisma.JsonValue;
    createdAt: Date;
    updatedAt: Date;
    investigation: { id: string; title: string } | null;
  }) {
    const content = this.jsonRecord(report.content);
    const scraping = this.jsonRecord(content?.scraping);
    const analysis = this.jsonRecord(content?.aiAnalysis);
    const intelligence = this.jsonRecord(content?.intelligenceAnalysis);
    if (!scraping || !analysis) return null;
    const mode = scraping.mode;
    const summary = analysis.summary;
    if (
      (mode !== "keyword" && mode !== "hashtag") ||
      typeof summary !== "string" ||
      !summary.trim()
    ) {
      return null;
    }
    const generatedAt =
      typeof analysis.generatedAt === "string"
        ? analysis.generatedAt
        : report.updatedAt.toISOString();
    return {
      id: report.id,
      title: report.title,
      mode,
      source:
        typeof scraping.source === "string" && scraping.source === "scheduler"
          ? "scheduler"
          : "report",
      context: typeof scraping.context === "string" ? scraping.context : "",
      queries: this.stringArray(scraping.queries),
      platforms: this.jobPlatforms(scraping.jobs),
      summary: summary.trim(),
      sourceOverview: this.stringArray(analysis.sourceOverview),
      controversialCommentInsights: this.stringArray(analysis.controversialCommentInsights),
      issues: this.stringArray(analysis.issues),
      findings: this.stringArray(analysis.findings),
      sentiment: typeof analysis.sentiment === "string" ? analysis.sentiment : "Tidak ditentukan",
      recommendations: this.stringArray(analysis.recommendations),
      model: typeof analysis.model === "string" ? analysis.model : "unknown",
      sourceCount: this.numberValue(analysis.sourceCount) ?? 0,
      completedJobs: this.numberValue(analysis.completedJobs) ?? 0,
      failedJobs: this.numberValue(analysis.failedJobs) ?? 0,
      executiveSummary:
        typeof intelligence?.executiveSummary === "string" ? intelligence.executiveSummary : "",
      situationOverview:
        typeof intelligence?.situationOverview === "string" ? intelligence.situationOverview : "",
      impactAssessment:
        typeof intelligence?.impactAssessment === "string" ? intelligence.impactAssessment : "",
      outlook: typeof intelligence?.outlook === "string" ? intelligence.outlook : "",
      keyJudgments: this.stringArray(intelligence?.keyJudgments),
      threatAssessment:
        typeof intelligence?.threatAssessment === "string" ? intelligence.threatAssessment : "",
      indicators: this.stringArray(intelligence?.indicators),
      intelligenceGaps: this.stringArray(intelligence?.intelligenceGaps),
      priorityActions: this.stringArray(intelligence?.priorityActions),
      confidence:
        typeof intelligence?.confidence === "string" ? intelligence.confidence : "tidak ditentukan",
      topCommentsByPlatform: this.topCommentsByPlatform(content?.sources),
      generatedAt,
      createdAt: report.createdAt.toISOString(),
      investigation: report.investigation,
    };
  }

  private stringArray(value: unknown): string[] {
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  }

  private jobPlatforms(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return [
      ...new Set(
        value
          .map((item) => this.jsonRecord(item)?.platform)
          .filter((item): item is string => typeof item === "string"),
      ),
    ];
  }

  private topCommentsByPlatform(value: unknown) {
    if (!Array.isArray(value)) return [];
    const grouped = new Map<
      string,
      Array<{
        postUrl: string;
        postAuthor: string;
        postCaption: string;
        postImageUrl: string;
        likesCount: number;
        viewsCount: number;
        commentsCount: number;
        sharesCount: number;
        comments: Array<{ author: string; text: string; likes: number }>;
      }>
    >();
    for (const item of value) {
      const source = this.jsonRecord(item);
      if (
        !source ||
        typeof source.platform !== "string" ||
        source.platform.toLocaleLowerCase() === "news"
      ) {
        continue;
      }
      const comments = Array.isArray(source.topComments) ? source.topComments : [];
      const postComments: Array<{ author: string; text: string; likes: number }> = [];
      for (const itemComment of comments) {
        const comment = this.jsonRecord(itemComment);
        if (!comment || typeof comment.text !== "string") continue;
        postComments.push({
          author: typeof comment.author === "string" ? comment.author : "unknown",
          text: comment.text,
          likes:
            this.numberValue(comment.likes) ??
            (Number.isFinite(Number(comment.likes)) ? Number(comment.likes) : 0),
        });
      }
      const platform = source.platform.toLocaleLowerCase();
      const posts = grouped.get(platform) ?? [];
      posts.push({
        postUrl: typeof source.url === "string" ? source.url : "",
        postAuthor: typeof source.author === "string" ? source.author : "unknown",
        postCaption: typeof source.caption === "string" ? source.caption : "",
        postImageUrl: typeof source.imageUrl === "string" ? source.imageUrl : "",
        likesCount: this.numberValue(source.likesCount) ?? 0,
        viewsCount: this.numberValue(source.viewsCount) ?? 0,
        commentsCount: this.numberValue(source.commentsCount) ?? 0,
        sharesCount: this.numberValue(source.sharesCount) ?? 0,
        comments: [
          ...new Map(
            postComments
              .sort((left, right) => right.likes - left.likes)
              .map((comment) => [
                `${comment.author.toLocaleLowerCase()}|${comment.text.toLocaleLowerCase()}`,
                comment,
              ]),
          ).values(),
        ].slice(0, 10),
      });
      grouped.set(platform, posts);
    }
    return [...grouped.entries()].map(([platform, posts]) => ({
      platform,
      posts,
    }));
  }

  private inputActor(input: Prisma.JsonValue): string {
    const record = this.jsonRecord(input);
    return typeof record?.actor === "string" ? record.actor : "unknown";
  }

  private outputRecords(output: Prisma.JsonValue | null): number {
    return engineResultRecords(output);
  }

  private hasResultPayload(output: Prisma.JsonValue | null): boolean {
    const record = this.jsonRecord(output);
    return Boolean(
      record && ("retrievedAt" in record || ("result" in record && record.status === "completed")),
    );
  }

  private jsonRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  private numberValue(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }

  private jakartaDate(): string {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  }

  private async checkDatabase(): Promise<void> {
    const started = Date.now();
    try {
      await this.repository.databaseStatus();
      await this.repository.recordHealth("database", HealthStatus.HEALTHY, Date.now() - started);
    } catch (error) {
      await this.repository.recordHealth(
        "database",
        HealthStatus.UNHEALTHY,
        Date.now() - started,
        error instanceof Error ? error.message : "Database unavailable",
      );
    }
  }

  private async checkRedis(): Promise<void> {
    const started = Date.now();
    const redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6380", {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    try {
      await redis.connect();
      await redis.ping();
      await this.repository.recordHealth("redis", HealthStatus.HEALTHY, Date.now() - started);
    } catch (error) {
      await this.repository.recordHealth(
        "redis",
        HealthStatus.UNHEALTHY,
        Date.now() - started,
        error instanceof Error ? error.message : "Redis unavailable",
      );
    } finally {
      redis.disconnect();
    }
  }

  private async checkRabbit(): Promise<void> {
    const started = Date.now();
    try {
      const connection = await connect(
        process.env.RABBITMQ_URL ?? "amqp://sios:sios@127.0.0.1:5673",
      );
      await connection.close();
      await this.repository.recordHealth("rabbitmq", HealthStatus.HEALTHY, Date.now() - started);
    } catch (error) {
      await this.repository.recordHealth(
        "rabbitmq",
        HealthStatus.UNHEALTHY,
        Date.now() - started,
        error instanceof Error ? error.message : "RabbitMQ unavailable",
      );
    }
  }
}
