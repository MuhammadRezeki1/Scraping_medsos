import { Injectable } from "@nestjs/common";
import {
  HealthStatus,
  RuntimeStatus,
  type Prisma,
} from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

@Injectable()
export class RuntimeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async overview(workspaceId: string) {
    const where = { workspaceId, deletedAt: null };
    const [nodes, total, running, failed] = await this.prisma.$transaction([
      this.prisma.runtime.findMany({
        where,
        include: {
          configuration: true,
          metrics: { orderBy: { createdAt: "desc" }, take: 1 },
        },
        orderBy: { updatedAt: "desc" },
      }),
      this.prisma.runtime.count({ where }),
      this.prisma.runtime.count({
        where: {
          ...where,
          status: { in: [RuntimeStatus.ONLINE, RuntimeStatus.BUSY, RuntimeStatus.IDLE] },
        },
      }),
      this.prisma.runtime.count({
        where: { ...where, status: RuntimeStatus.FAILED },
      }),
    ]);
    return { nodes, total, running, failed };
  }

  findById(workspaceId: string, id: string) {
    return this.prisma.runtime.findFirst({
      where: { id, workspaceId, deletedAt: null },
      include: {
        configuration: true,
        heartbeats: { orderBy: { createdAt: "desc" }, take: 20 },
        metrics: { orderBy: { createdAt: "desc" }, take: 100 },
        jobs: { orderBy: { createdAt: "desc" }, take: 100 },
        logs: { orderBy: { createdAt: "desc" }, take: 100 },
      },
    });
  }

  create(data: Prisma.RuntimeUncheckedCreateInput) {
    return this.prisma.runtime.create({ data });
  }

  update(workspaceId: string, id: string, data: Prisma.RuntimeUpdateInput) {
    return this.prisma.runtime.update({ where: { id, workspaceId }, data });
  }

  updateStatus(workspaceId: string, id: string, status: RuntimeStatus) {
    return this.prisma.runtime.update({
      where: { id, workspaceId },
      data: {
        status,
        lastHeartbeat: status === RuntimeStatus.OFFLINE ? null : new Date(),
      },
    });
  }

  softDelete(workspaceId: string, id: string) {
    return this.prisma.runtime.update({
      where: { id, workspaceId },
      data: { deletedAt: new Date(), status: RuntimeStatus.OFFLINE },
    });
  }

  recordHeartbeat(
    workspaceId: string,
    runtimeId: string,
    input: {
      status: HealthStatus;
      latencyMs?: number;
      cpuPercent?: number;
      memoryPercent?: number;
      activeJobs?: number;
    },
  ) {
    const runtimeStatus =
      input.status === HealthStatus.HEALTHY
        ? RuntimeStatus.IDLE
        : input.status === HealthStatus.DEGRADED
          ? RuntimeStatus.BUSY
          : RuntimeStatus.OFFLINE;
    return this.prisma.$transaction([
      this.prisma.runtime.update({
        where: { id: runtimeId, workspaceId },
        data: {
          status: runtimeStatus,
          lastHeartbeat: new Date(),
          ...(input.cpuPercent !== undefined
            ? { cpuPercent: input.cpuPercent }
            : {}),
          ...(input.memoryPercent !== undefined
            ? { memoryPercent: input.memoryPercent }
            : {}),
          ...(input.activeJobs !== undefined
            ? { activeJobs: input.activeJobs }
            : {}),
        },
      }),
      this.prisma.runtimeHeartbeat.create({
        data: {
          workspaceId,
          runtimeId,
          status: input.status,
          ...(input.latencyMs !== undefined ? { latencyMs: input.latencyMs } : {}),
        },
      }),
      this.prisma.runtimeMetric.create({
        data: {
          workspaceId,
          runtimeId,
          ...(input.cpuPercent !== undefined
            ? { cpuPercent: input.cpuPercent }
            : {}),
          ...(input.memoryPercent !== undefined
            ? { memoryPercent: input.memoryPercent }
            : {}),
          ...(input.activeJobs !== undefined
            ? { activeJobs: input.activeJobs }
            : {}),
        },
      }),
    ]);
  }

  metrics(workspaceId: string, runtimeId: string) {
    return this.prisma.runtimeMetric.findMany({
      where: { workspaceId, runtimeId },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }

  jobs(workspaceId: string, runtimeId: string) {
    return this.prisma.runtimeJob.findMany({
      where: { workspaceId, runtimeId },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }

  logs(workspaceId: string, runtimeId: string) {
    return this.prisma.runtimeLog.findMany({
      where: { workspaceId, runtimeId },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }
}
