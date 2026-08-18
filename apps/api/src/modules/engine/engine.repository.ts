import { Injectable } from "@nestjs/common";
import { EngineStatus, HealthStatus, JobStatus, type Prisma } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

@Injectable()
export class EngineRepository {
  constructor(private readonly prisma: PrismaService) {}

  list(workspaceId: string) {
    return this.prisma.engine.findMany({
      where: { workspaceId, deletedAt: null },
      include: {
        configurations: true,
        metrics: { orderBy: { createdAt: "desc" }, take: 1 },
        _count: { select: { jobs: true, logs: true } },
      },
      orderBy: { name: "asc" },
    });
  }

  findByPlatform(workspaceId: string, platform: string) {
    return this.prisma.engine.findFirst({
      where: { workspaceId, platform, deletedAt: null },
      include: { configurations: true },
    });
  }

  configure(
    workspaceId: string,
    engineId: string,
    platform: string,
    settings: Prisma.InputJsonValue,
  ) {
    return this.prisma.engineConfiguration.upsert({
      where: { workspaceId_platform: { workspaceId, platform } },
      update: { engineId, settings },
      create: { workspaceId, engineId, platform, settings },
    });
  }

  setEnabled(workspaceId: string, engineId: string, platform: string, enabled: boolean) {
    return this.prisma.$transaction(async (transaction) => {
      await transaction.engine.update({
        where: { id: engineId, workspaceId },
        data: { enabled },
      });
      return transaction.engineConfiguration.upsert({
        where: { workspaceId_platform: { workspaceId, platform } },
        update: { engineId, enabled },
        create: { workspaceId, engineId, platform, enabled, settings: {} },
      });
    });
  }

  sessionMetadata(platform: string) {
    return this.prisma.applicationSetting.findUnique({
      where: { key: this.sessionMetadataKey(platform) },
      select: { value: true, updatedAt: true },
    });
  }

  saveSessionMetadata(platform: string, value: Prisma.InputJsonValue) {
    const key = this.sessionMetadataKey(platform);
    return this.prisma.applicationSetting.upsert({
      where: { key },
      update: { value, isSecret: false },
      create: { key, value, isSecret: false },
      select: { value: true, updatedAt: true },
    });
  }

  createCredential(data: Prisma.EngineCredentialUncheckedCreateInput) {
    return this.prisma.engineCredential.create({
      data,
      select: {
        id: true,
        clientId: true,
        name: true,
        scope: true,
        active: true,
        expiresAt: true,
        createdAt: true,
      },
    });
  }

  listCredentials(workspaceId: string) {
    return this.prisma.engineCredential.findMany({
      where: { workspaceId },
      select: {
        id: true,
        clientId: true,
        name: true,
        scope: true,
        active: true,
        expiresAt: true,
        lastUsedAt: true,
        revokedAt: true,
        createdAt: true,
        engine: { select: { platform: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  findCredentialByClientId(clientId: string) {
    return this.prisma.engineCredential.findUnique({
      where: { clientId },
      include: { engine: { select: { platform: true } } },
    });
  }

  touchCredential(id: string) {
    return this.prisma.engineCredential.update({
      where: { id },
      data: { lastUsedAt: new Date() },
    });
  }

  revokeCredential(workspaceId: string, id: string) {
    return this.prisma.engineCredential.update({
      where: { id, workspaceId },
      data: { active: false, revokedAt: new Date() },
      select: { id: true, clientId: true, name: true, active: true, revokedAt: true },
    });
  }

  findInvestigation(workspaceId: string, investigationId: string) {
    return this.prisma.investigation.findFirst({
      where: { id: investigationId, workspaceId, deletedAt: null },
      select: { id: true, status: true },
    });
  }

  async readyInvestigation(workspaceId: string, investigationId: string) {
    await this.prisma.investigation.updateMany({
      where: { id: investigationId, workspaceId, deletedAt: null },
      data: { status: "READY" },
    });
    return this.findInvestigation(workspaceId, investigationId);
  }

  createJob(data: Prisma.EngineJobUncheckedCreateInput) {
    return this.prisma.engineJob.create({ data });
  }

  getJob(id: string) {
    return this.prisma.engineJob.findUnique({
      where: { id },
      include: {
        engine: { select: { platform: true, name: true } },
        investigation: { select: { title: true } },
        schedulerExecution: { select: { status: true } },
      },
    });
  }

  /**
   * Messages in RabbitMQ are intentionally durable, but a process can still
   * stop in the small interval after the job is persisted and before the
   * broker confirms it.  Return those persisted jobs so the queue consumer
   * can safely put them back on the broker during bootstrap.
   */
  queuedJobsForRecovery() {
    return this.prisma.engineJob.findMany({
      where: {
        status: JobStatus.QUEUED,
        externalJobId: null,
        OR: [
          { schedulerExecution: null },
          {
            schedulerExecution: {
              status: { notIn: [JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED] },
            },
          },
        ],
      },
      select: {
        id: true,
        workspaceId: true,
        input: true,
        engine: { select: { platform: true } },
        investigation: { select: { createdBy: true } },
      },
      orderBy: { createdAt: "asc" },
      take: 200,
    });
  }

  listJobs(
    workspaceId: string,
    filters?: { platform?: string; investigationId?: string; limit?: number },
  ) {
    return this.prisma.engineJob.findMany({
      where: {
        workspaceId,
        ...(filters?.platform ? { engine: { platform: filters.platform } } : {}),
        ...(filters?.investigationId ? { investigationId: filters.investigationId } : {}),
      },
      include: {
        engine: { select: { platform: true, name: true } },
        investigation: { select: { title: true } },
      },
      orderBy: { createdAt: "desc" },
      take: Math.min(Math.max(filters?.limit ?? 50, 1), 200),
    });
  }

  countActiveJobs(platform: string, updatedAfter: Date) {
    return this.prisma.engineJob.count({
      where: {
        engine: { platform },
        status: { in: [JobStatus.RUNNING, JobStatus.RETRYING] },
        updatedAt: { gte: updatedAfter },
      },
    });
  }

  findJob(workspaceId: string, engineId: string, jobId: string) {
    return this.prisma.engineJob.findFirst({
      where: {
        workspaceId,
        engineId,
        OR: [{ id: jobId }, { externalJobId: jobId }],
      },
    });
  }

  findSchedulerTaskJob(
    workspaceId: string,
    engineId: string,
    schedulerExecutionId: string,
    schedulerTaskKey: string,
  ) {
    return this.prisma.engineJob.findFirst({
      where: {
        workspaceId,
        engineId,
        schedulerExecutionId,
        input: { path: ["schedulerTaskKey"], equals: schedulerTaskKey },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  updateJob(id: string, data: Prisma.EngineJobUpdateInput) {
    return this.prisma.engineJob.update({ where: { id }, data });
  }

  updateActiveJob(id: string, data: Prisma.EngineJobUpdateManyMutationInput) {
    return this.prisma.engineJob.updateMany({
      where: {
        id,
        status: {
          notIn: [
            JobStatus.COMPLETED,
            JobStatus.PARTIAL_SUCCESS,
            JobStatus.FAILED,
            JobStatus.CANCELLED,
          ],
        },
      },
      data,
    });
  }

  async recordHealth(
    workspaceId: string,
    engineId: string,
    status: HealthStatus,
    latencyMs: number,
    metadata?: Prisma.InputJsonValue,
  ) {
    const engineStatus =
      status === HealthStatus.HEALTHY
        ? EngineStatus.ONLINE
        : status === HealthStatus.DEGRADED
          ? EngineStatus.DEGRADED
          : EngineStatus.OFFLINE;
    return this.prisma.$transaction([
      this.prisma.engine.update({
        where: { id: engineId, workspaceId },
        data: { status: engineStatus, latencyMs, lastHeartbeat: new Date() },
      }),
      this.prisma.engineHeartbeat.create({
        data: {
          workspaceId,
          engineId,
          status,
          latencyMs,
          ...(metadata ? { metadata } : {}),
        },
      }),
    ]);
  }

  markJobFailed(id: string, message: string) {
    return this.updateJob(id, {
      status: JobStatus.FAILED,
      errorMessage: message,
      finishedAt: new Date(),
    });
  }

  private sessionMetadataKey(platform: string): string {
    return `engine.session.metadata.${platform.toLowerCase()}`;
  }
}
