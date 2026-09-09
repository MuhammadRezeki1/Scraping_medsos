import { Injectable } from "@nestjs/common";
import { AlertSeverity, HealthStatus, IncidentStatus, JobStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

@Injectable()
export class MonitoringRepository {
  constructor(private readonly prisma: PrismaService) {}

  async dashboard(workspaceId: string) {
    const [services, incidents, runtimes, browsers, engines, schedulers, investigations, alerts] =
      await this.prisma.$transaction([
        this.prisma.serviceStatus.findMany({
          where: { OR: [{ workspaceId: null }, { workspaceId }] },
          orderBy: { service: "asc" },
        }),
        this.prisma.incident.findMany({
          where: {
            OR: [{ workspaceId: null }, { workspaceId }],
            status: { in: [IncidentStatus.OPEN, IncidentStatus.INVESTIGATING] },
          },
          orderBy: { detectedAt: "desc" },
          take: 50,
        }),
        this.prisma.runtime.count({ where: { workspaceId, deletedAt: null } }),
        this.prisma.browser.count({ where: { workspaceId, deletedAt: null } }),
        this.prisma.engine.count({ where: { workspaceId, deletedAt: null } }),
        this.prisma.scheduler.count({ where: { workspaceId, deletedAt: null } }),
        this.prisma.investigation.count({ where: { workspaceId, deletedAt: null } }),
        this.prisma.alert.count({
          where: { workspaceId, status: { not: "RESOLVED" }, deletedAt: null },
        }),
      ]);
    return {
      services,
      incidents,
      counts: { runtimes, browsers, engines, schedulers, investigations, alerts },
    };
  }

  health(workspaceId: string) {
    return this.prisma.healthCheck.findMany({
      where: { OR: [{ workspaceId: null }, { workspaceId }] },
      orderBy: { createdAt: "desc" },
      distinct: ["service"],
      take: 100,
    });
  }

  metrics(workspaceId: string) {
    return this.prisma.systemMetric.findMany({
      where: { OR: [{ workspaceId: null }, { workspaceId }] },
      orderBy: { createdAt: "desc" },
      take: 500,
    });
  }

  incidents(workspaceId: string) {
    return this.prisma.incident.findMany({
      where: { OR: [{ workspaceId: null }, { workspaceId }] },
      orderBy: { detectedAt: "desc" },
      take: 100,
    });
  }

  services(workspaceId: string) {
    return this.prisma.serviceStatus.findMany({
      where: { OR: [{ workspaceId: null }, { workspaceId }] },
      orderBy: { service: "asc" },
    });
  }

  runtimes(workspaceId: string) {
    return this.prisma.runtime.findMany({
      where: { workspaceId, deletedAt: null },
      include: { metrics: { orderBy: { createdAt: "desc" }, take: 1 } },
      orderBy: { name: "asc" },
    });
  }

  browsers(workspaceId: string) {
    return this.prisma.browser.findMany({
      where: { workspaceId, deletedAt: null },
      include: { metrics: { orderBy: { createdAt: "desc" }, take: 1 } },
      orderBy: { name: "asc" },
    });
  }

  engines(workspaceId: string) {
    return this.prisma.engine.findMany({
      where: { workspaceId, deletedAt: null },
      include: { metrics: { orderBy: { createdAt: "desc" }, take: 1 } },
      orderBy: { name: "asc" },
    });
  }

  async scrapingRuns(
    workspaceId: string,
    filters: {
      start: Date;
      end: Date;
      page: number;
      pageSize: number;
      platform?: string;
      status?: JobStatus;
    },
  ) {
    const where: Prisma.EngineJobWhereInput = {
      workspaceId,
      createdAt: { gte: filters.start, lt: filters.end },
      engine: {
        platform: filters.platform
          ? filters.platform
          : { in: ["instagram", "tiktok", "twitter", "news"] },
      },
      ...(filters.status ? { status: filters.status } : {}),
    };
    const [items, total, completed, running, queued, retrying, failed] =
      await this.prisma.$transaction([
        this.prisma.engineJob.findMany({
          where,
          include: {
            engine: { select: { platform: true, name: true } },
            investigation: { select: { id: true, title: true } },
          },
          orderBy: { createdAt: "desc" },
          skip: (filters.page - 1) * filters.pageSize,
          take: filters.pageSize,
        }),
        this.prisma.engineJob.count({ where }),
        this.prisma.engineJob.count({
          where: { ...where, status: JobStatus.COMPLETED },
        }),
        this.prisma.engineJob.count({
          where: { ...where, status: JobStatus.RUNNING },
        }),
        this.prisma.engineJob.count({
          where: { ...where, status: JobStatus.QUEUED },
        }),
        this.prisma.engineJob.count({
          where: { ...where, status: JobStatus.RETRYING },
        }),
        this.prisma.engineJob.count({
          where: { ...where, status: JobStatus.FAILED },
        }),
      ]);
    return {
      items,
      total,
      statusCounts: {
        completed,
        running: running + queued + retrying,
        failed,
      },
    };
  }

  findScrapingRun(workspaceId: string, id: string) {
    return this.prisma.engineJob.findFirst({
      where: {
        id,
        workspaceId,
        engine: {
          platform: { in: ["instagram", "tiktok", "twitter", "news"] },
        },
      },
      include: {
        engine: { select: { platform: true, name: true } },
        investigation: { select: { id: true, title: true } },
      },
    });
  }

  analysisReports(workspaceId: string) {
    return this.prisma.report.findMany({
      where: { workspaceId, deletedAt: null },
      include: {
        investigation: { select: { id: true, title: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 1000,
    });
  }

  async recordHealth(service: string, status: HealthStatus, latencyMs: number, message?: string) {
    return this.prisma.$transaction(
      async (transaction) => {
        await transaction.healthCheck.create({
          data: {
            service,
            status,
            latencyMs,
            ...(message ? { message } : {}),
          },
        });
        const existing = await transaction.serviceStatus.findFirst({
          where: { workspaceId: null, service },
        });
        if (existing) {
          await transaction.serviceStatus.update({
            where: { id: existing.id },
            data: {
              status,
              lastHeartbeat: new Date(),
              metadata: { latencyMs, message },
            },
          });
        } else {
          await transaction.serviceStatus.create({
            data: {
              service,
              status,
              lastHeartbeat: new Date(),
              metadata: { latencyMs, message },
            },
          });
        }
        if (status === HealthStatus.UNHEALTHY || status === HealthStatus.OFFLINE) {
          const open = await transaction.incident.findFirst({
            where: {
              workspaceId: null,
              source: service,
              status: { in: [IncidentStatus.OPEN, IncidentStatus.INVESTIGATING] },
            },
          });
          if (!open) {
            await transaction.incident.create({
              data: {
                source: service,
                title: `${service} is ${status.toLowerCase()}`,
                ...(message ? { description: message } : {}),
                severity: AlertSeverity.CRITICAL,
              },
            });
          }
        }
      },
      { maxWait: 15_000, timeout: 60_000 },
    );
  }

  databaseStatus() {
    return this.prisma.$queryRaw<Array<{ now: Date }>>(Prisma.sql`SELECT NOW() as now`);
  }
}
