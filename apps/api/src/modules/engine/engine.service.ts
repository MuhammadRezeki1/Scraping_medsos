import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { HealthStatus, InvestigationStatus, JobStatus, type Prisma } from "@prisma/client";
import { getEngineActor, getEngineActors, isSourcePlatform } from "@sios/engine-contracts";
import { randomBytes } from "node:crypto";
import { hashPassword } from "../../common/security/password";
import { AuditService } from "../audit/audit.service";
import type {
  ConfigureEngineDto,
  CreateEngineCredentialDto,
  CrawlEngineDto,
  UpsertEngineSessionDto,
} from "./dto/engine.dto";
import { EngineOrchestratorClient } from "./engine-orchestrator.client";
import { EngineQueueService } from "./engine-queue.service";
import {
  engineResultRecords,
  hasExplicitLookbackWindow,
  normalizeEngineResult,
} from "./engine-result-normalizer";
import { EngineRepository } from "./engine.repository";

@Injectable()
export class EngineService {
  constructor(
    private readonly repository: EngineRepository,
    private readonly audit: AuditService,
    private readonly orchestrator: EngineOrchestratorClient,
    private readonly queue: EngineQueueService,
  ) {}

  async list(workspaceId: string) {
    const [engines, registry] = await Promise.all([
      this.repository.list(workspaceId),
      this.orchestrator.list().catch(() => []),
    ]);
    return engines.map((engine) => {
      const registration = registry.find((item) => item.platform === engine.platform);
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
        enabled: engine.enabled && (engine.configurations[0]?.enabled ?? true),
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
      };
    });
  }

  listActors(platform: string) {
    if (!isSourcePlatform(platform)) {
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
            const updated = await this.repository.updateJob(job.id, {
              status,
              output: result as unknown as Prisma.InputJsonValue,
              ...(result.errorMessage ? { errorMessage: result.errorMessage } : {}),
              ...(this.isTerminal(status) ? { finishedAt: new Date() } : {}),
            });
            persisted = { ...persisted, ...updated };
          } catch {
            return persisted;
          }
        }
        if (
          persisted.externalJobId &&
          persisted.status === JobStatus.COMPLETED &&
          !this.hasResultPayload(persisted.output)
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
        if (
          persisted.status === JobStatus.COMPLETED &&
          this.requiresSearchResults(persisted.input) &&
          !hasExplicitLookbackWindow(persisted.input) &&
          this.hasResultPayload(persisted.output) &&
          engineResultRecords(persisted.output) === 0
        ) {
          const updated = await this.repository.updateJob(job.id, {
            status: JobStatus.FAILED,
            errorMessage: "Engine search completed without result records",
            finishedAt: persisted.finishedAt ?? new Date(),
          });
          persisted = { ...persisted, ...updated };
        }
        return persisted;
      }),
    );
    return refreshed.map((job, index) => this.serializeJob(job, jobs[index]?.engine.platform));
  }

  async detail(workspaceId: string, platform: string) {
    const engine = await this.repository.findByPlatform(workspaceId, platform);
    if (!engine) throw new NotFoundException("Engine not found");
    return engine;
  }

  async health(workspaceId: string, platform: string) {
    const engine = await this.requireEnabled(workspaceId, platform);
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
    return this.orchestrator.sessionStatus(platform);
  }

  async updateSession(
    workspaceId: string,
    userId: string,
    platform: string,
    input: UpsertEngineSessionDto,
  ) {
    await this.detail(workspaceId, platform);
    const status = await this.orchestrator.updateSession(platform, {
      ...(input.kind ? { kind: input.kind } : {}),
      ...(input.label ? { label: input.label } : {}),
      payload: input.payload,
    });
    await this.record(workspaceId, userId, "engine.session.update", platform);
    return status;
  }

  async clearSession(workspaceId: string, userId: string, platform: string) {
    await this.detail(workspaceId, platform);
    const status = await this.orchestrator.clearSession(platform);
    await this.record(workspaceId, userId, "engine.session.clear", platform);
    return status;
  }

  async crawl(
    workspaceId: string,
    userId: string,
    platform: string,
    input: CrawlEngineDto,
    context?: { schedulerExecutionId?: string },
  ) {
    const engine = await this.requireEnabled(workspaceId, platform);
    if (!isSourcePlatform(platform)) {
      throw new BadRequestException(`Engine platform ${platform} is not registered`);
    }
    const actor = getEngineActor(platform, input.actor);
    if (!actor) {
      throw new BadRequestException(`Actor ${input.actor} is not registered for ${platform}`);
    }
    const missingParameters = actor.parameters
      .filter((parameter) => parameter.required)
      .filter((parameter) => {
        const value = input.params[parameter.name];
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

    const investigation = await this.repository.findInvestigation(
      workspaceId,
      input.investigationId,
    );
    if (!investigation) throw new NotFoundException("Investigation not found");
    if (
      investigation.status !== InvestigationStatus.RUNNING &&
      investigation.status !== InvestigationStatus.READY
    ) {
      throw new ConflictException("Start or ready the investigation before running engine jobs");
    }

    const job = await this.repository.createJob({
      workspaceId,
      engineId: engine.id,
      investigationId: input.investigationId,
      ...(context?.schedulerExecutionId
        ? { schedulerExecutionId: context.schedulerExecutionId }
        : {}),
      target: this.jobTarget(input),
      input: input as unknown as Prisma.InputJsonValue,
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
            actor: input.actor,
            mode: input.mode,
            params: input.params,
          },
        },
        input.priority,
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

  async status(workspaceId: string, platform: string, jobId: string, expectedActorId?: string) {
    const engine = await this.detail(workspaceId, platform);
    const job = await this.repository.findJob(workspaceId, engine.id, jobId);
    if (!job) throw new NotFoundException("Engine job not found");
    this.assertJobActor(job.input, expectedActorId);
    if (job.status === JobStatus.CANCELLED) return this.serializeJob(job, platform);
    if (!job.externalJobId) return this.serializeJob(job, platform);

    const result = await this.orchestrator.status(platform, job.externalJobId);
    const status = this.toJobStatus(result.status);
    let updated = await this.repository.updateJob(job.id, {
      status,
      output: result as unknown as Prisma.InputJsonValue,
      ...(result.errorMessage ? { errorMessage: result.errorMessage } : {}),
      ...(this.isTerminal(status) ? { finishedAt: new Date() } : {}),
    });
    if (
      job.externalJobId &&
      status === JobStatus.COMPLETED &&
      !this.hasResultPayload(updated.output)
    ) {
      try {
        const payload = await this.orchestrator.result(platform, job.externalJobId);
        const normalized = normalizeEngineResult(payload, updated.input);
        updated = await this.repository.updateJob(job.id, {
          output: normalized as Prisma.InputJsonValue,
        });
      } catch {
        // Status remains completed; the result endpoint can retry retrieval later.
      }
    }
    if (updated.status === JobStatus.COMPLETED && updated.output) {
      const normalized = normalizeEngineResult(updated.output, updated.input) as Prisma.JsonValue;
      if (JSON.stringify(normalized) !== JSON.stringify(updated.output)) {
        updated = await this.repository.updateJob(job.id, {
          output: normalized as Prisma.InputJsonValue,
        });
      }
    }
    if (
      updated.status === JobStatus.COMPLETED &&
      this.requiresSearchResults(updated.input) &&
      !hasExplicitLookbackWindow(updated.input) &&
      this.hasResultPayload(updated.output) &&
      engineResultRecords(updated.output) === 0
    ) {
      updated = await this.repository.updateJob(job.id, {
        status: JobStatus.FAILED,
        errorMessage: "Engine search completed without result records",
        finishedAt: updated.finishedAt ?? new Date(),
      });
    }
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
    if (!job.externalJobId) {
      if (job.output !== null) return job.output;
      throw new NotFoundException("Engine result is not available");
    }

    const result = normalizeEngineResult(
      await this.orchestrator.result(platform, job.externalJobId),
      job.input,
    );
    await this.repository.updateJob(job.id, {
      output: result as Prisma.InputJsonValue,
    });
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

    if (job.externalJobId) {
      await this.orchestrator.cancel(platform, job.externalJobId);
    }
    if (this.isTerminal(job.status)) {
      await this.record(workspaceId, userId, "engine.cancel", job.id);
      return this.serializeJob(job, platform);
    }
    const cancelled = await this.repository.updateJob(job.id, {
      status: JobStatus.CANCELLED,
      finishedAt: new Date(),
    });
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
    const configuration = await this.repository.setEnabled(
      workspaceId,
      engine.id,
      platform,
      enabled,
    );
    await this.record(workspaceId, userId, enabled ? "engine.enable" : "engine.disable", engine.id);
    return configuration;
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
    return Object.values(JobStatus).includes(normalized as JobStatus)
      ? (normalized as JobStatus)
      : JobStatus.RUNNING;
  }

  private isTerminal(status: JobStatus): boolean {
    return (
      status === JobStatus.COMPLETED ||
      status === JobStatus.FAILED ||
      status === JobStatus.CANCELLED
    );
  }

  private hasResultPayload(output: Prisma.JsonValue | null): boolean {
    return (
      typeof output === "object" &&
      output !== null &&
      !Array.isArray(output) &&
      ("result" in output || "retrievedAt" in output)
    );
  }

  private requiresSearchResults(input: Prisma.JsonValue): boolean {
    if (
      typeof input !== "object" ||
      input === null ||
      Array.isArray(input) ||
      typeof input.actor !== "string"
    ) {
      return false;
    }
    return /search|trending/i.test(input.actor);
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
      errorMessage: job.errorMessage,
      createdAt: job.createdAt.toISOString(),
      startedAt: job.startedAt?.toISOString() ?? null,
      finishedAt: job.finishedAt?.toISOString() ?? null,
    };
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
