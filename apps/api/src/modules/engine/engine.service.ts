import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { HealthStatus, InvestigationStatus, JobStatus, type Prisma } from "@prisma/client";
import {
  ENGINE_SESSION_SLOT_LIMIT,
  getEngineActor,
  getEngineActors,
  isSourcePlatform,
  type EngineSessionStatus,
  type SourcePlatform,
} from "@sios/engine-contracts";
import { randomBytes } from "node:crypto";
import { hashPassword } from "../../common/security/password";
import { AlertService } from "../alert/alert.service";
import { classifyScrapingFailure } from "../adaptive-reliability/failure-classifier";
import { AuditService } from "../audit/audit.service";
import { OFFICIAL_MEDIA_SOURCES } from "../dataset/media-sources";
import type {
  ConfigureEngineDto,
  CreateEngineCredentialDto,
  CrawlEngineDto,
  UpsertEngineSessionDto,
} from "./dto/engine.dto";
import { EngineOrchestratorClient } from "./engine-orchestrator.client";
import { EngineQueueService } from "./engine-queue.service";
import {
  ENGINE_RESULT_NORMALIZER_VERSION,
  engineResultRecords,
  engineResultMatchStatus,
  normalizeEngineResult,
  engineResultError,
} from "./engine-result-normalizer";
import { normalizePlatformSearchQuery, normalizeRelevanceMode } from "./engine-search-query";
import { EngineRepository } from "./engine.repository";
import { EngineRuntimeService } from "./engine-runtime.service";
import { EngineDatasetIngestionService } from "./engine-dataset-ingestion.service";

const ACTIVE_ENGINE_PLATFORMS = new Set(["twitter", "instagram", "tiktok", "news"]);
const LIMITED_SESSION_PLATFORMS = new Set(["twitter", "instagram", "tiktok"]);

export function jakartaCalendarDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const value = (type: "year" | "month" | "day") =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function jsonRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function hasEngineResultPayload(output: Prisma.JsonValue | null): boolean {
  if (typeof output !== "object" || output === null || Array.isArray(output)) return false;
  if ("retrievedAt" in output) return true;
  return "result" in output && output.result !== null;
}

@Injectable()
export class EngineService {
  private readonly logger = new Logger(EngineService.name);

  constructor(
    private readonly repository: EngineRepository,
    private readonly audit: AuditService,
    private readonly orchestrator: EngineOrchestratorClient,
    private readonly queue: EngineQueueService,
    private readonly alerts: AlertService,
    private readonly runtime: EngineRuntimeService,
    private readonly dataset?: EngineDatasetIngestionService,
  ) {}

  async list(workspaceId: string) {
    const [engines, registry, runtimes] = await Promise.all([
      this.repository.list(workspaceId),
      this.orchestrator.list().catch(() => []),
      this.runtime.statuses().catch(() => undefined),
    ]);
    return engines
      .filter((engine) => ACTIVE_ENGINE_PLATFORMS.has(engine.platform))
      .map((engine) => {
        const registration = registry.find((item) => item.platform === engine.platform);
        const runtime =
          runtimes && isSourcePlatform(engine.platform) ? runtimes[engine.platform] : undefined;
        return {
          id: engine.id,
          code: engine.code,
          platform: engine.platform,
          displayName: engine.name,
          type: engine.type.toLowerCase(),
          version: engine.version,
          endpoint: engine.endpoint,
          healthEndpoint: engine.healthEndpoint,
          status: engine.status.toLowerCase(),
          enabled:
            engine.enabled &&
            (engine.configurations[0]?.enabled ?? true) &&
            (registration?.enabled ?? true),
          configured: registration?.configured ?? Boolean(engine.endpoint),
          integrationStatus: registration?.integrationStatus ?? "api-ready",
          capabilities: registration?.capabilities ?? engine.capabilities,
          lastHeartbeat: engine.lastHeartbeat?.toISOString() ?? null,
          latencyMs: engine.latencyMs,
          metrics: engine.metrics[0] ?? null,
          jobs: engine._count.jobs,
          logs: engine._count.logs,
          actorCount:
            registration?.actorCount ??
            (isSourcePlatform(engine.platform) ? getEngineActors(engine.platform).length : 0),
          runtimeStatus: runtime?.status ?? "unavailable",
          idleTimeoutSeconds: runtime?.idleTimeoutSeconds,
        };
      });
  }

  listActors(platform: string) {
    if (!isSourcePlatform(platform) || !ACTIVE_ENGINE_PLATFORMS.has(platform)) {
      throw new NotFoundException("Engine platform not found");
    }
    return getEngineActors(platform);
  }

  async listJobs(
    workspaceId: string,
    filters?: {
      platform?: string;
      investigationId?: string;
      limit?: number;
    },
  ) {
    const jobs = await this.repository.listJobs(workspaceId, filters);
    const refreshed = await Promise.all(
      jobs.map(async (job) => {
        let persisted = job;
        if (
          job.externalJobId &&
          (job.status === JobStatus.RUNNING ||
            job.status === JobStatus.QUEUED ||
            job.status === JobStatus.RETRYING)
        ) {
          try {
            const result = await this.orchestrator.status(job.engine.platform, job.externalJobId);
            const status = this.toJobStatus(result.status);
            const latestBeforePersist = await this.repository.getJob(job.id);
            if (
              latestBeforePersist?.status === JobStatus.RETRYING ||
              latestBeforePersist?.externalJobId !== job.externalJobId
            ) {
              if (latestBeforePersist) persisted = { ...persisted, ...latestBeforePersist };
            } else {
              await this.repository.updateActiveJob(job.id, {
                status,
                output: result as unknown as Prisma.InputJsonValue,
                ...(result.errorMessage ? { errorMessage: result.errorMessage } : {}),
                ...(status === JobStatus.FAILED
                  ? { failureCode: classifyScrapingFailure(result.errorMessage).code }
                  : {}),
                ...(this.isTerminal(status) ? { finishedAt: new Date() } : {}),
              });
              const updated = await this.repository.getJob(job.id);
              if (updated) persisted = { ...persisted, ...updated };
            }
          } catch {
            return persisted;
          }
        }
        if (
          persisted.externalJobId &&
          persisted.status === JobStatus.COMPLETED &&
          (!hasEngineResultPayload(persisted.output) ||
            !this.hasCurrentNormalizerVersion(persisted.output))
        ) {
          try {
            const result = await this.orchestrator.result(
              job.engine.platform,
              persisted.externalJobId,
            );
            const normalized = normalizeEngineResult(result, persisted.input);
            const updated = await this.repository.updateJob(job.id, {
              output: normalized as Prisma.InputJsonValue,
            });
            persisted = { ...persisted, ...updated };
          } catch {
            return persisted;
          }
        }
        if (persisted.status === JobStatus.COMPLETED && persisted.output) {
          const normalized = normalizeEngineResult(
            persisted.output,
            persisted.input,
          ) as Prisma.JsonValue;
          if (JSON.stringify(normalized) !== JSON.stringify(persisted.output)) {
            const updated = await this.repository.updateJob(job.id, {
              output: normalized as Prisma.InputJsonValue,
            });
            persisted = { ...persisted, ...updated };
          }
        }
        return persisted;
      }),
    );
    return refreshed.map((job, index) => this.serializeJob(job, jobs[index]?.engine.platform));
  }

  async detail(workspaceId: string, platform: string) {
    if (!ACTIVE_ENGINE_PLATFORMS.has(platform)) {
      throw new NotFoundException("Engine platform not found");
    }
    const engine = await this.repository.findByPlatform(workspaceId, platform);
    if (!engine) throw new NotFoundException("Engine not found");
    return engine;
  }

  async health(workspaceId: string, platform: string) {
    const engine = await this.detail(workspaceId, platform);
    const startedAt = Date.now();
    try {
      const health = await this.orchestrator.health(platform);
      const healthStatus =
        health.status === "healthy"
          ? HealthStatus.HEALTHY
          : health.status === "degraded"
            ? HealthStatus.DEGRADED
            : HealthStatus.OFFLINE;
      await this.repository.recordHealth(
        workspaceId,
        engine.id,
        healthStatus,
        Date.now() - startedAt,
        health as unknown as Prisma.InputJsonValue,
      );
      return health;
    } catch (error) {
      await this.repository.recordHealth(
        workspaceId,
        engine.id,
        HealthStatus.OFFLINE,
        Date.now() - startedAt,
      );
      throw error;
    }
  }

  async sessionStatus(workspaceId: string, platform: string) {
    await this.detail(workspaceId, platform);
    if (
      this.runtime.automationEnabled() &&
      (platform === "twitter" || platform === "instagram" || platform === "tiktok")
    ) {
      const runtime = await this.runtime.statuses().catch(() => undefined);
      if (runtime?.[platform]?.status !== "running") {
        const metadata = await this.repository.sessionMetadata(platform);
        const sleeping = this.sleepingSessionStatus(platform, metadata?.value, metadata?.updatedAt);
        // A missing/invalid cache entry is not authoritative: sessions can be
        // provisioned directly in the engine volume (or by a previous deploy)
        // while the API cache is stale. Validate those states against the real
        // engine instead of showing a false "missing" status in the UI.
        if (
          sleeping.status === "missing" ||
          sleeping.status === "invalid" ||
          sleeping.status === "degraded"
        ) {
          try {
            const validated = await this.runtime.withEngine(platform, "session-status", () =>
              this.orchestrator.sessionStatus(platform),
            );
            await this.rememberSessionStatus(validated);
            if (this.allSessionsVerified(validated)) {
              await this.alerts.resolveEngineSessionAlerts(workspaceId, platform);
            } else if (validated.configured && (validated.sessions?.length ?? 0) > 0) {
              await this.notifySessionProblem(workspaceId, platform, validated);
            }
            return validated;
          } catch (error) {
            const message = error instanceof Error ? error.message : "validasi engine gagal";
            this.logger.warn(
              `Validasi session ${platform} saat runtime tidur gagal; memakai cache: ${message}`,
            );
          }
        }
        if (
          sleeping.status === "missing" ||
          sleeping.status === "invalid" ||
          sleeping.status === "degraded"
        ) {
          await this.alerts.notifyEngineAction({
            workspaceId,
            platform,
            message: sleeping.message,
            rateLimited: false,
          });
        }
        return sleeping;
      }
    }
    let status: EngineSessionStatus;
    try {
      status = await this.orchestrator.sessionStatus(platform);
    } catch (error) {
      const metadata = await this.repository.sessionMetadata(platform);
      const cached = this.sleepingSessionStatus(
        platform as SourcePlatform,
        metadata?.value,
        metadata?.updatedAt,
      );
      const message =
        error instanceof Error ? error.message : "Session engine tidak dapat divalidasi";
      await this.alerts.notifyEngineAction({
        workspaceId,
        platform,
        message: `Session ${platform} perlu diperiksa: ${message}`,
        rateLimited: false,
      });
      this.logger.warn(
        `Validasi session ${platform} gagal; menggunakan status terakhir: ${message}`,
      );
      return {
        ...cached,
        status: "invalid",
        message:
          "Engine sedang tidak dapat memvalidasi session. Status terakhir tetap ditampilkan; perbarui session bila peringatan ini berlanjut.",
        details: {
          ...(jsonRecord(cached.details) ?? {}),
          validationUnavailable: true,
        },
      };
    }
    await this.rememberSessionStatus(status);
    if (this.allSessionsVerified(status)) {
      await this.alerts.resolveEngineSessionAlerts(workspaceId, platform);
    } else if (status.configured && (status.sessions?.length ?? 0) > 0) {
      await this.notifySessionProblem(workspaceId, platform, status);
    }
    return status;
  }

  private sleepingSessionStatus(
    platform: SourcePlatform,
    value?: unknown,
    storedAt?: Date,
  ): EngineSessionStatus {
    const metadata = jsonRecord(value);
    const configured = metadata?.configured === true;
    const lastKnownStatus =
      typeof metadata?.lastKnownStatus === "string" ? metadata.lastKnownStatus : null;
    const invalid = lastKnownStatus === "invalid";
    const degraded = lastKnownStatus === "degraded";
    const updatedAt =
      typeof metadata?.updatedAt === "string"
        ? metadata.updatedAt
        : (storedAt?.toISOString() ?? null);
    const sessions = Array.isArray(metadata?.sessions)
      ? (metadata.sessions as EngineSessionStatus["sessions"])
      : undefined;
    const healthySessionCount =
      typeof metadata?.healthySessionCount === "number"
        ? metadata.healthySessionCount
        : (sessions?.filter((session) => session.verificationStatus === "verified").length ?? 0);
    const searchHealthySessionCount =
      typeof metadata?.searchHealthySessionCount === "number"
        ? metadata.searchHealthySessionCount
        : (sessions?.filter((session) => (session.searchStatus ?? "ready") === "ready").length ??
          0);
    const totalSessionCount =
      typeof metadata?.totalSessionCount === "number"
        ? metadata.totalSessionCount
        : (sessions?.length ?? 0);
    const activeSessionId =
      typeof metadata?.activeSessionId === "string" ? metadata.activeSessionId : null;
    return {
      platform,
      supported: true,
      required: true,
      kind: "cookies",
      configured,
      status: invalid ? "invalid" : degraded ? "degraded" : configured ? "configured" : "missing",
      message: invalid
        ? "Session terakhir terdeteksi tidak valid. Perbarui session sebelum engine digunakan kembali."
        : degraded
          ? "Sebagian session terakhir gagal diverifikasi. Slot cooldown akan dicoba otomatis; perbarui hanya slot invalid."
          : configured
            ? "Session tersimpan. Engine sedang tidur untuk menghemat RAM; validasi akan dilakukan otomatis saat engine dipakai."
            : "Session belum tersimpan. Menyimpan session akan menyalakan engine ini secara otomatis untuk validasi.",
      updatedAt,
      activeSessionId,
      ...(sessions ? { sessions } : {}),
      healthySessionCount,
      searchHealthySessionCount,
      totalSessionCount,
      slotLimit: ENGINE_SESSION_SLOT_LIMIT,
      details: {
        runtimeStatus: "stopped",
        deferredValidation: true,
        sessionStored: configured,
        lastKnownStatus,
      },
    };
  }

  async updateSession(
    workspaceId: string,
    userId: string,
    platform: string,
    input: UpsertEngineSessionDto,
  ) {
    await this.detail(workspaceId, platform);
    await this.assertSessionSlotAvailable(platform);
    const status = await this.orchestrator.updateSession(platform, {
      ...(input.kind ? { kind: input.kind } : {}),
      payload: input.payload,
    });
    await this.rememberSessionStatus(status);
    await this.record(workspaceId, userId, "engine.session.update", platform);
    if (this.allSessionsVerified(status)) {
      await this.alerts.resolveEngineSessionAlerts(workspaceId, platform, userId);
      await this.notifySessionRecovery(workspaceId, platform, status, userId);
    } else if (status.configured && (status.sessions?.length ?? 0) > 0) {
      await this.notifySessionProblem(workspaceId, platform, status);
    }
    return status;
  }

  private allSessionsVerified(status: EngineSessionStatus): boolean {
    if (!status.configured || status.status !== "ready") return false;
    const sessions = status.sessions ?? [];
    if (sessions.length === 0) return !status.required;
    const reportsVerification = sessions.some(
      (session) => session.verificationStatus !== undefined,
    );
    if (!reportsVerification) return sessions.every((session) => session.status === "ready");
    return sessions.every((session) => session.verificationStatus === "verified");
  }

  private async assertSessionSlotAvailable(platform: string): Promise<void> {
    if (!LIMITED_SESSION_PLATFORMS.has(platform)) return;
    const metadata = await this.repository.sessionMetadata(platform);
    const value = jsonRecord(metadata?.value);
    const sessions = Array.isArray(value?.sessions) ? value.sessions : [];
    const total =
      typeof value?.totalSessionCount === "number" ? value.totalSessionCount : sessions.length;
    if (total >= ENGINE_SESSION_SLOT_LIMIT) {
      throw new ConflictException(
        `Maksimal ${ENGINE_SESSION_SLOT_LIMIT} session ${platform}. Hapus satu slot sebelum menambahkan session baru.`,
      );
    }
  }

  private notifySessionProblem(workspaceId: string, platform: string, status: EngineSessionStatus) {
    const total = status.totalSessionCount ?? status.sessions?.length ?? 0;
    const healthy = status.healthySessionCount ?? 0;
    return this.alerts.notifyEngineAction({
      workspaceId,
      platform,
      message: `${platform} belum aman: ${healthy}/${total} sesi lolos verifikasi. Cooldown dipulihkan otomatis; perbarui sesi hanya jika berstatus invalid.`,
      rateLimited: status.sessions?.some((session) => session.status === "cooldown") ?? false,
    });
  }

  private notifySessionRecovery(
    workspaceId: string,
    platform: string,
    status: EngineSessionStatus,
    actorId?: string,
  ) {
    const total = status.totalSessionCount ?? status.sessions?.length ?? 1;
    return this.alerts.notifyEngineRecovery({
      workspaceId,
      platform,
      ...(actorId ? { actorId } : {}),
      message: `Semua ${total} sesi ${platform} aman dan terverifikasi.`,
    });
  }

  async clearSession(workspaceId: string, userId: string, platform: string, sessionId?: string) {
    await this.detail(workspaceId, platform);
    const status = await this.orchestrator.clearSession(platform, {
      ...(sessionId ? { sessionId } : {}),
    });
    await this.rememberSessionStatus(status);
    await this.record(workspaceId, userId, "engine.session.clear", platform);
    return status;
  }

  private async rememberSessionStatus(status: EngineSessionStatus): Promise<void> {
    try {
      await this.repository.saveSessionMetadata(status.platform, {
        configured: status.configured,
        kind: status.kind,
        lastKnownStatus: status.status,
        updatedAt: status.updatedAt ?? new Date().toISOString(),
        activeSessionId: status.activeSessionId ?? null,
        sessions: status.sessions ?? [],
        healthySessionCount: status.healthySessionCount ?? 0,
        searchHealthySessionCount: status.searchHealthySessionCount ?? 0,
        totalSessionCount: status.totalSessionCount ?? status.sessions?.length ?? 0,
        ...(LIMITED_SESSION_PLATFORMS.has(status.platform)
          ? { slotLimit: status.slotLimit ?? ENGINE_SESSION_SLOT_LIMIT }
          : {}),
      } as unknown as Prisma.InputJsonValue);
    } catch (error) {
      this.logger.warn(
        `Gagal menyimpan metadata session ${status.platform}: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }
  }

  async crawl(
    workspaceId: string,
    userId: string,
    platform: string,
    input: CrawlEngineDto,
    context?: {
      schedulerExecutionId?: string;
      correlationId?: string;
      retryCount?: number;
      schedulerTaskKey?: string;
      currentLayer?: Prisma.EngineJobUncheckedCreateInput["currentLayer"];
      confidenceScore?: number;
      commentSelection?: {
        strategy: "representative" | "top_engagement" | "latest_activity" | "deep_investigation";
        keyword: string;
        maxCandidates: number;
      };
    },
  ) {
    const engine = await this.requireEnabled(workspaceId, platform);
    if (!isSourcePlatform(platform)) {
      throw new BadRequestException(`Engine platform ${platform} is not registered`);
    }
    const actor = getEngineActor(platform, input.actor);
    if (!actor) {
      throw new BadRequestException(`Actor ${input.actor} is not registered for ${platform}`);
    }
    const normalizedInput = this.normalizeSearchInput(platform, input);
    const missingParameters = actor.parameters
      .filter((parameter) => parameter.required)
      .filter((parameter) => {
        const value = normalizedInput.params[parameter.name];
        return (
          value === undefined ||
          value === null ||
          (typeof value === "string" && value.trim().length === 0) ||
          (Array.isArray(value) && value.length === 0)
        );
      });
    if (missingParameters.length > 0) {
      throw new BadRequestException(
        `Missing actor parameters: ${missingParameters
          .map((parameter) => parameter.name)
          .join(", ")}`,
      );
    }
    this.validateOptionalDateRange(
      normalizedInput.params.date_from,
      normalizedInput.params.date_to,
    );

    if (context?.schedulerExecutionId && context.schedulerTaskKey) {
      const existing = await this.repository.findSchedulerTaskJob(
        workspaceId,
        engine.id,
        context.schedulerExecutionId,
        context.schedulerTaskKey,
      );
      if (existing) {
        const terminalFailure =
          existing.status === JobStatus.FAILED || existing.status === JobStatus.CANCELLED;
        const newerRetry =
          terminalFailure &&
          context.retryCount !== undefined &&
          context.retryCount > existing.retryCount;
        if (!newerRetry) return this.serializeJob(existing, platform);
      }
    }

    let investigation = await this.repository.findInvestigation(
      workspaceId,
      normalizedInput.investigationId,
    );
    if (!investigation) throw new NotFoundException("Investigation not found");
    if (investigation.status === InvestigationStatus.DRAFT) {
      const readyInvestigation = await this.repository.readyInvestigation(
        workspaceId,
        normalizedInput.investigationId,
      );
      if (!readyInvestigation) throw new NotFoundException("Investigation not found");
      investigation = readyInvestigation;
      await this.record(workspaceId, userId, "investigation.ready", investigation.id);
    }
    if (
      investigation.status !== InvestigationStatus.RUNNING &&
      investigation.status !== InvestigationStatus.READY
    ) {
      throw new ConflictException("Start or ready the investigation before running engine jobs");
    }

    const job = await this.repository.createJob({
      workspaceId,
      engineId: engine.id,
      investigationId: normalizedInput.investigationId,
      ...(context?.schedulerExecutionId
        ? { schedulerExecutionId: context.schedulerExecutionId }
        : {}),
      ...(context?.correlationId ? { correlationId: context.correlationId } : {}),
      ...(context?.retryCount !== undefined ? { retryCount: context.retryCount } : {}),
      ...(context?.currentLayer ? { currentLayer: context.currentLayer } : {}),
      ...(context?.confidenceScore !== undefined
        ? { confidenceScore: context.confidenceScore }
        : {}),
      target: this.jobTarget(normalizedInput),
      input: {
        ...normalizedInput,
        ...(context?.schedulerTaskKey ? { schedulerTaskKey: context.schedulerTaskKey } : {}),
        ...(context?.commentSelection ? { commentSelection: context.commentSelection } : {}),
      } as unknown as Prisma.InputJsonValue,
      status: JobStatus.QUEUED,
    });

    try {
      await this.queue.publish(
        {
          registryJobId: job.id,
          workspaceId,
          userId,
          platform,
          request: {
            actor: normalizedInput.actor,
            mode: normalizedInput.mode,
            params: normalizedInput.params,
          },
        },
        normalizedInput.priority,
      );
      await this.record(workspaceId, userId, "engine.queued", job.id);
      return this.serializeJob(job, platform);
    } catch (error) {
      await this.repository.markJobFailed(
        job.id,
        error instanceof Error ? error.message : "Engine queue failed",
      );
      throw error;
    }
  }

  private validateOptionalDateRange(rawFrom: unknown, rawTo: unknown): void {
    if (rawFrom === undefined && rawTo === undefined) return;
    if (typeof rawFrom !== "string" || typeof rawTo !== "string") {
      throw new BadRequestException("Tanggal mulai dan tanggal selesai wajib diisi bersamaan");
    }
    const parse = (value: string, label: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new BadRequestException(`${label} harus berformat YYYY-MM-DD`);
      }
      const parsed = new Date(`${value}T00:00:00.000Z`);
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
        throw new BadRequestException(`${label} tidak valid`);
      }
      return parsed;
    };
    const from = parse(rawFrom, "Tanggal mulai");
    const to = parse(rawTo, "Tanggal selesai");
    if (from.getTime() > to.getTime()) {
      throw new BadRequestException("Tanggal mulai tidak boleh melewati tanggal selesai");
    }
    // Input ini tanggal kalender pengguna, jadi batas "hari ini" harus mengikuti WIB.
    // Membandingkan dengan tengah malam UTC menolak tanggal hari ini pada pukul 00.00-06.59 WIB.
    if (rawTo > jakartaCalendarDate()) {
      throw new BadRequestException("Tanggal selesai tidak boleh melewati hari ini");
    }
  }

  private normalizeSearchInput(platform: string, input: CrawlEngineDto): CrawlEngineDto {
    const params = { ...input.params };
    const isCommentActor = /comment|repl(?:y|ies)/i.test(input.actor);
    const allAvailableCollection =
      String(params.collection_window ?? "")
        .trim()
        .toLocaleLowerCase() === "all_available";
    if (allAvailableCollection) {
      // Dataset harvesting is intentionally unbounded. Date windows belong to
      // downstream schedule selection and must not be reintroduced by the
      // generic 30-day defaults at this API boundary.
      for (const key of [
        "date_from",
        "date_to",
        "dateFrom",
        "dateTo",
        "lookback_days",
        "lookbackDays",
        "days",
        "since",
        "until",
        "watermark_from",
        "watermarkFrom",
        "start_date",
        "end_date",
        "startDate",
        "endDate",
      ]) {
        delete params[key];
      }
      if (platform === "twitter" && input.actor === "twitter_search_tweets") {
        params.search_scope = "broad";
      }
    } else if (!isCommentActor) {
      params.lookback_days ??= 30;
      params.days ??= 30;
    }
    params.relevance_mode = normalizeRelevanceMode(params.relevance_mode ?? params.search_scope);
    if (isSourcePlatform(platform)) {
      if (typeof params.keyword === "string") {
        params.keyword = normalizePlatformSearchQuery(platform, params.keyword, "keyword");
      }
      if (typeof params.hashtag === "string") {
        params.hashtag = normalizePlatformSearchQuery(platform, params.hashtag, "hashtag");
      }
      if (
        ["instagram", "tiktok", "twitter"].includes(platform) &&
        (input.actor === "keyword_search" || input.actor === "twitter_search_tweets")
      ) {
        params.media_only =
          typeof params.media_only === "boolean"
            ? params.media_only
            : params.relevance_mode === "strict";
      }
      if (
        platform === "twitter" &&
        input.actor === "twitter_search_tweets" &&
        typeof params.keyword === "string" &&
        !/\s-filter:retweets(?:\s|$)/i.test(params.keyword)
      ) {
        params.keyword = `${params.keyword.trim()} -filter:retweets`;
      }
      if (
        platform === "twitter" &&
        input.actor === "twitter_search_tweets" &&
        typeof params.keyword === "string"
      ) {
        params.product = params.product ?? "Top";
        if (params.media_only === true) {
          params.keyword = this.withTwitterPriorityMedia(
            params.keyword,
            Array.isArray(params.official_media_accounts)
              ? params.official_media_accounts.filter(
                  (value): value is string => typeof value === "string",
                )
              : [],
          );
        }
      }
    }
    return { ...input, params };
  }

  private withTwitterPriorityMedia(keyword: string, selectedSources: string[] = []): string {
    const allowedSources = new Set(
      OFFICIAL_MEDIA_SOURCES.map((source) => source.twitter.toLowerCase()),
    );
    const requestedSources = [...keyword.matchAll(/\bfrom:([a-z0-9_]+)\b/gi)].map((match) =>
      match[1]!.toLowerCase(),
    );
    if (
      requestedSources.length > 0 &&
      requestedSources.every((source) => allowedSources.has(source))
    ) {
      return keyword;
    }
    const topicKeyword = keyword
      .replace(/\([^)]*\bfrom:[^)]*\)/gi, " ")
      .replace(/\bfrom:[a-z0-9_]+\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    const broadTopic = this.toTwitterBroadTopic(topicKeyword);
    const selected = selectedSources
      .map((source) => source.trim().toLowerCase().replace(/^@/, ""))
      .filter((source) => allowedSources.has(source));
    const sources = selected.length > 0 ? [...new Set(selected)] : [...allowedSources];
    const mediaQuery = `(${sources.map((source) => `from:${source}`).join(" OR ")})`;
    return `${broadTopic} ${mediaQuery}`;
  }

  private toTwitterBroadTopic(keyword: string): string {
    if (/\b(?:OR|AND)\b|[()]/i.test(keyword)) return keyword.trim();
    const tokens = keyword.match(/"[^"]+"|\S+/g) ?? [];
    const operators = tokens.filter((token) => token.startsWith("-") || token.includes(":"));
    const terms = tokens.filter((token) => !operators.includes(token));
    if (terms.length <= 1) return `(${keyword.trim()})`;
    return `(${terms.join(" OR ")})${operators.length > 0 ? ` ${operators.join(" ")}` : ""}`;
  }

  async status(workspaceId: string, platform: string, jobId: string, expectedActorId?: string) {
    const engine = await this.detail(workspaceId, platform);
    const job = await this.repository.findJob(workspaceId, engine.id, jobId);
    if (!job) throw new NotFoundException("Engine job not found");
    this.assertJobActor(job.input, expectedActorId);
    if (this.isTerminal(job.status)) {
      let terminalJob = job;
      if (
        job.status === JobStatus.COMPLETED &&
        job.externalJobId &&
        !hasEngineResultPayload(job.output)
      ) {
        try {
          const payload = await this.orchestrator.result(platform, job.externalJobId);
          const normalized = normalizeEngineResult(payload, job.input) as Prisma.JsonValue;
          await this.repository.updateJob(job.id, {
            output: normalized as Prisma.InputJsonValue,
          });
          terminalJob = { ...job, output: normalized };
        } catch {
          // A later status/result request or the queue processor can retry.
        }
      }
      await this.ingestTerminalResult(workspaceId, platform, terminalJob);
      return this.serializeJob(terminalJob, platform);
    }
    if (!job.externalJobId) return this.serializeJob(job, platform);

    const result = await this.orchestrator.status(platform, job.externalJobId);
    const status = this.toJobStatus(result.status);
    const latestBeforePersist = await this.repository.getJob(job.id);
    if (!latestBeforePersist) throw new NotFoundException("Engine job not found");
    // The queue processor marks an attempt RETRYING before cancelling it. A
    // delayed status response from that old upstream ID must never overwrite
    // the replacement attempt with CANCELLED/FAILED.
    if (
      latestBeforePersist.status === JobStatus.RETRYING ||
      latestBeforePersist.externalJobId !== job.externalJobId
    ) {
      return this.serializeJob(latestBeforePersist, platform);
    }
    const discoveryDiagnostic =
      platform === "twitter" &&
      /\b(?:SOURCE_EXHAUSTED|QUERY_PLAN_EXHAUSTED|SAFETY_CAP|SEARCH_TIMEOUT|PROVIDER_COOLDOWN|TIME_BUDGET_EXCEEDED|RATE_LIMITED|SESSION_REQUIRED)\b/i.test(
        result.errorCode ?? "",
      )
        ? `Twitter discovery ${result.errorCode}`
        : null;
    const persisted = await this.repository.updateActiveJob(job.id, {
      status,
      output: result as unknown as Prisma.InputJsonValue,
      ...(result.errorMessage || discoveryDiagnostic
        ? { errorMessage: result.errorMessage ?? discoveryDiagnostic }
        : {}),
      ...(status === JobStatus.FAILED
        ? {
            failureCode: classifyScrapingFailure(
              result.errorMessage ?? discoveryDiagnostic ?? result.errorCode,
            ).code,
          }
        : {}),
      ...(this.isTerminal(status) ? { finishedAt: new Date() } : {}),
    });
    let updated = await this.repository.getJob(job.id);
    if (!updated) throw new NotFoundException("Engine job not found");
    // Cancel dapat menang saat request status masih menunggu upstream. UPDATE
    // bersyarat mencegah respons terlambat menghidupkan job terminal kembali.
    if (persisted.count === 0) {
      await this.ingestTerminalResult(workspaceId, platform, updated);
      return this.serializeJob(updated, platform);
    }
    if (
      job.externalJobId &&
      status === JobStatus.COMPLETED &&
      !hasEngineResultPayload(updated.output)
    ) {
      try {
        const payload = await this.orchestrator.result(platform, job.externalJobId);
        const normalized = normalizeEngineResult(payload, updated.input);
        await this.repository.updateJob(job.id, {
          output: normalized as Prisma.InputJsonValue,
        });
        updated = { ...updated, output: normalized as Prisma.JsonValue };
      } catch {
        // Status remains completed; the result endpoint can retry retrieval later.
      }
    }
    if (updated.status === JobStatus.COMPLETED && updated.output) {
      const normalized = normalizeEngineResult(updated.output, updated.input) as Prisma.JsonValue;
      if (JSON.stringify(normalized) !== JSON.stringify(updated.output)) {
        await this.repository.updateJob(job.id, {
          output: normalized as Prisma.InputJsonValue,
        });
        updated = { ...updated, output: normalized };
      }
    }
    await this.ingestTerminalResult(workspaceId, platform, updated);
    return this.serializeJob(updated, platform);
  }

  async result(workspaceId: string, platform: string, jobId: string, expectedActorId?: string) {
    const engine = await this.detail(workspaceId, platform);
    const job = await this.repository.findJob(workspaceId, engine.id, jobId);
    if (!job) throw new NotFoundException("Engine job not found");
    this.assertJobActor(job.input, expectedActorId);
    if (job.status !== JobStatus.COMPLETED) {
      throw new ConflictException("Engine result is available after the job completes");
    }
    if (hasEngineResultPayload(job.output)) {
      await this.ingestTerminalResult(workspaceId, platform, job);
      return normalizeEngineResult(job.output, job.input);
    }
    if (!job.externalJobId) {
      throw new NotFoundException("Engine result is not available");
    }

    const result = normalizeEngineResult(
      await this.orchestrator.result(platform, job.externalJobId),
      job.input,
    ) as Prisma.JsonValue;
    await this.repository.updateJob(job.id, {
      output: result as Prisma.InputJsonValue,
    });
    await this.ingestTerminalResult(workspaceId, platform, { ...job, output: result });
    return result;
  }

  async cancel(
    workspaceId: string,
    userId: string,
    platform: string,
    jobId: string,
    expectedActorId?: string,
    options?: { force?: boolean },
  ) {
    const engine = await this.detail(workspaceId, platform);
    const job = await this.repository.findJob(workspaceId, engine.id, jobId);
    if (!job) throw new NotFoundException("Engine job not found");
    this.assertJobActor(job.input, expectedActorId);
    if (this.isTerminal(job.status) && !options?.force) return this.serializeJob(job, platform);

    if (this.isTerminal(job.status)) {
      await this.record(workspaceId, userId, "engine.cancel", job.id);
      return this.serializeJob(job, platform);
    }
    const persisted = await this.repository.updateActiveJob(job.id, {
      status: JobStatus.CANCELLED,
      finishedAt: new Date(),
      errorMessage: null,
    });
    const cancelled = await this.repository.getJob(job.id);
    if (!cancelled) throw new NotFoundException("Engine job not found");
    if (persisted.count === 0) return this.serializeJob(cancelled, platform);
    await this.dataset?.markCancelled(workspaceId, job.input);
    if (job.externalJobId) {
      await this.orchestrator.cancel(platform, job.externalJobId).catch((error: unknown) => {
        this.logger.warn(
          `Upstream cancel ${platform}/${job.externalJobId} gagal: ${
            error instanceof Error ? error.message : "unknown error"
          }`,
        );
      });
    }
    await this.record(workspaceId, userId, "engine.cancel", cancelled.id);
    return this.serializeJob(cancelled, platform);
  }

  async configure(
    workspaceId: string,
    userId: string,
    platform: string,
    input: ConfigureEngineDto,
  ) {
    const engine = await this.detail(workspaceId, platform);
    const configuration = await this.repository.configure(
      workspaceId,
      engine.id,
      platform,
      input.settings as Prisma.InputJsonValue,
    );
    await this.record(workspaceId, userId, "engine.configure", engine.id);
    return configuration;
  }

  async setEnabled(workspaceId: string, userId: string, platform: string, enabled: boolean) {
    const engine = await this.detail(workspaceId, platform);
    if (enabled) await this.runtime.start(platform, "workspace-enable");
    const configuration = await this.repository.setEnabled(
      workspaceId,
      engine.id,
      platform,
      enabled,
    );
    if (!enabled) await this.runtime.stop(platform, "workspace-disable");
    await this.record(workspaceId, userId, enabled ? "engine.enable" : "engine.disable", engine.id);
    return { ...configuration, runtime: this.runtime.state(platform) };
  }

  async startRuntime(workspaceId: string, userId: string, platform: string) {
    await this.requireEnabled(workspaceId, platform);
    const runtime = await this.runtime.start(platform, "manual-control");
    await this.record(workspaceId, userId, "engine.runtime.start", platform);
    return runtime;
  }

  async stopRuntime(workspaceId: string, userId: string, platform: string) {
    await this.detail(workspaceId, platform);
    const runtime = await this.runtime.stop(platform, "manual-control");
    await this.record(workspaceId, userId, "engine.runtime.stop", platform);
    return runtime;
  }

  async createCredential(workspaceId: string, userId: string, input: CreateEngineCredentialDto) {
    const engine = await this.detail(workspaceId, input.platform);
    if (!isSourcePlatform(input.platform)) {
      throw new BadRequestException("Unsupported engine platform");
    }
    const platform = input.platform;
    if (input.actorIds.length === 0) {
      throw new BadRequestException("At least one actor must be selected");
    }
    const invalidActor = input.actorIds.find((actorId) => !getEngineActor(platform, actorId));
    if (invalidActor) {
      throw new BadRequestException(
        `Actor ${invalidActor} is not registered for ${input.platform}`,
      );
    }

    const secret = `sios_${randomBytes(32).toString("base64url")}`;
    const scope = [
      ...new Set([
        ...input.scope,
        ...input.actorIds.map((actorId) => `actor.execute:${platform}:${actorId}`),
      ]),
    ];
    const credential = await this.repository.createCredential({
      workspaceId,
      createdBy: userId,
      clientId: `client_${randomBytes(12).toString("hex")}`,
      name: input.name,
      scope,
      credentialHash: await hashPassword(secret),
      engineId: engine.id,
      ...(input.expiresAt ? { expiresAt: new Date(input.expiresAt) } : {}),
    });
    await this.record(workspaceId, userId, "engine.credential.create", credential.id);
    return { ...credential, secret };
  }

  listCredentials(workspaceId: string) {
    return this.repository.listCredentials(workspaceId);
  }

  async revokeCredential(workspaceId: string, userId: string, id: string) {
    const credential = await this.repository.revokeCredential(workspaceId, id);
    await this.record(workspaceId, userId, "engine.credential.revoke", id);
    return credential;
  }

  private async requireEnabled(workspaceId: string, platform: string) {
    const engine = await this.detail(workspaceId, platform);
    const configuration = engine.configurations[0];
    if (!engine.enabled || configuration?.enabled === false) {
      throw new ForbiddenException("Engine is disabled for this workspace");
    }
    return engine;
  }

  private toJobStatus(status?: string): JobStatus {
    const normalized = status?.toUpperCase();
    if (normalized === "EXPIRED" || normalized === "UNKNOWN") return JobStatus.FAILED;
    return Object.values(JobStatus).includes(normalized as JobStatus)
      ? (normalized as JobStatus)
      : JobStatus.RUNNING;
  }

  private isTerminal(status: JobStatus): boolean {
    return (
      status === JobStatus.COMPLETED ||
      status === JobStatus.PARTIAL_SUCCESS ||
      status === JobStatus.FAILED ||
      status === JobStatus.CANCELLED
    );
  }

  private hasCurrentNormalizerVersion(output: Prisma.JsonValue | null): boolean {
    return (
      typeof output === "object" &&
      output !== null &&
      !Array.isArray(output) &&
      output.normalizerVersion === ENGINE_RESULT_NORMALIZER_VERSION
    );
  }

  private jobTarget(input: CrawlEngineDto): string {
    for (const key of [
      "target",
      "keyword",
      "hashtag",
      "username",
      "url",
      "post_url",
      "reel_url",
      "tweet_id",
    ]) {
      const value = input.params[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return input.actor;
  }

  private assertJobActor(input: Prisma.JsonValue, expectedActorId?: string): void {
    if (!expectedActorId) return;
    const actorId =
      typeof input === "object" &&
      input !== null &&
      !Array.isArray(input) &&
      typeof input.actor === "string"
        ? input.actor
        : undefined;
    if (actorId !== expectedActorId) {
      throw new ForbiddenException("Credential actor scope does not match this job");
    }
  }

  private serializeJob(
    job: {
      id: string;
      externalJobId: string | null;
      status: JobStatus;
      input: Prisma.JsonValue;
      output: Prisma.JsonValue | null;
      errorMessage: string | null;
      target: string;
      investigationId: string;
      createdAt: Date;
      startedAt: Date | null;
      finishedAt: Date | null;
    },
    platform?: string,
  ) {
    const input =
      typeof job.input === "object" && job.input !== null && !Array.isArray(job.input)
        ? job.input
        : {};
    const records = engineResultRecords(job.output);

    return {
      registryJobId: job.id,
      jobId: job.externalJobId ?? job.id,
      platform: platform ?? "unknown",
      actor: typeof input.actor === "string" ? input.actor : undefined,
      status: job.status.toLowerCase(),
      records,
      target: job.target,
      investigationId: job.investigationId,
      errorMessage: job.errorMessage ?? engineResultError(job.output),
      matchStatus: engineResultMatchStatus(job.output),
      createdAt: job.createdAt.toISOString(),
      startedAt: job.startedAt?.toISOString() ?? null,
      finishedAt: job.finishedAt?.toISOString() ?? null,
    };
  }

  private async ingestTerminalResult(
    workspaceId: string,
    platform: string,
    job: {
      status: JobStatus;
      input: Prisma.JsonValue;
      output: Prisma.JsonValue | null;
    },
  ): Promise<void> {
    if (job.status !== JobStatus.COMPLETED || !hasEngineResultPayload(job.output)) return;
    await this.dataset?.ingestCompleted({
      workspaceId,
      platform,
      jobInput: job.input,
      output: job.output as Prisma.InputJsonValue,
    });
  }

  private record(workspaceId: string, userId: string, action: string, resourceId: string) {
    return this.audit.record({
      workspaceId,
      userId,
      action,
      resource: "engine",
      resourceId,
    });
  }
}
