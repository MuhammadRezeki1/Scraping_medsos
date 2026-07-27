import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { HealthStatus, RuntimeStatus, type Prisma } from "@prisma/client";
import type { AuthenticatedUser } from "../../common/types/request-context";
import { AuditService } from "../audit/audit.service";
import type {
  CreateRuntimeDto,
  RuntimeHeartbeatDto,
  UpdateRuntimeDto,
} from "./dto/runtime.dto";
import { RuntimeRepository } from "./runtime.repository";

@Injectable()
export class RuntimeService {
  constructor(
    private readonly repository: RuntimeRepository,
    private readonly audit: AuditService,
  ) {}

  async overview(workspaceId: string) {
    const data = await this.repository.overview(workspaceId);
    return {
      total: data.total,
      running: data.running,
      failed: data.failed,
      nodes: data.nodes.map((node) => ({
        ...node,
        status: node.status.toLowerCase(),
      })),
    };
  }

  async detail(workspaceId: string, id: string) {
    const runtime = await this.repository.findById(workspaceId, id);
    if (!runtime) throw new NotFoundException("Runtime not found");
    return runtime;
  }

  async create(workspaceId: string, userId: string, input: CreateRuntimeDto) {
    const runtime = await this.repository.create({
      workspaceId,
      createdBy: userId,
      code: input.code,
      name: input.name,
      ...(input.endpoint ? { endpoint: input.endpoint } : {}),
      ...(input.version ? { version: input.version } : {}),
      ...(input.cpuPercent !== undefined ? { cpuPercent: input.cpuPercent } : {}),
      ...(input.memoryPercent !== undefined
        ? { memoryPercent: input.memoryPercent }
        : {}),
      ...(input.configuration
        ? {
            configuration: {
              create: {
                workspaceId,
                settings: input.configuration as Prisma.InputJsonValue,
              },
            },
          }
        : {}),
    });
    await this.record(workspaceId, userId, "runtime.create", runtime.id);
    return runtime;
  }

  async update(
    workspaceId: string,
    userId: string,
    id: string,
    input: UpdateRuntimeDto,
  ) {
    await this.detail(workspaceId, id);
    const runtime = await this.repository.update(workspaceId, id, {
      ...(input.code ? { code: input.code } : {}),
      ...(input.name ? { name: input.name } : {}),
      ...(input.endpoint ? { endpoint: input.endpoint } : {}),
      ...(input.version ? { version: input.version } : {}),
      ...(input.cpuPercent !== undefined ? { cpuPercent: input.cpuPercent } : {}),
      ...(input.memoryPercent !== undefined
        ? { memoryPercent: input.memoryPercent }
        : {}),
      ...(input.configuration
        ? {
            configuration: {
              upsert: {
                create: {
                  workspaceId,
                  settings: input.configuration as Prisma.InputJsonValue,
                },
                update: {
                  settings: input.configuration as Prisma.InputJsonValue,
                },
              },
            },
          }
        : {}),
    });
    await this.record(workspaceId, userId, "runtime.configure", id);
    return runtime;
  }

  async remove(workspaceId: string, userId: string, id: string) {
    await this.detail(workspaceId, id);
    const runtime = await this.repository.softDelete(workspaceId, id);
    await this.record(workspaceId, userId, "runtime.delete", id);
    return runtime;
  }

  start(workspaceId: string, user: AuthenticatedUser, id: string) {
    return this.transition(workspaceId, user, id, RuntimeStatus.ONLINE, "runtime.start");
  }

  stop(workspaceId: string, user: AuthenticatedUser, id: string) {
    return this.transition(workspaceId, user, id, RuntimeStatus.OFFLINE, "runtime.stop");
  }

  restart(workspaceId: string, user: AuthenticatedUser, id: string) {
    return this.transition(
      workspaceId,
      user,
      id,
      RuntimeStatus.ONLINE,
      "runtime.restart",
    );
  }

  async heartbeat(
    workspaceId: string,
    id: string,
    input: RuntimeHeartbeatDto,
  ) {
    await this.detail(workspaceId, id);
    const [runtime] = await this.repository.recordHeartbeat(workspaceId, id, {
      status: HealthStatus[input.status],
      ...(input.latencyMs !== undefined ? { latencyMs: input.latencyMs } : {}),
      ...(input.cpuPercent !== undefined
        ? { cpuPercent: input.cpuPercent }
        : {}),
      ...(input.memoryPercent !== undefined
        ? { memoryPercent: input.memoryPercent }
        : {}),
      ...(input.activeJobs !== undefined ? { activeJobs: input.activeJobs } : {}),
    });
    return runtime;
  }

  async health(workspaceId: string, id: string) {
    const runtime = await this.detail(workspaceId, id);
    const age = runtime.lastHeartbeat
      ? Date.now() - runtime.lastHeartbeat.getTime()
      : Number.POSITIVE_INFINITY;
    return {
      status:
        runtime.status === RuntimeStatus.FAILED
          ? "UNHEALTHY"
          : age > 90_000
            ? "OFFLINE"
            : "HEALTHY",
      lastHeartbeat: runtime.lastHeartbeat,
      version: runtime.version,
      activeJobs: runtime.activeJobs,
    };
  }

  async metrics(workspaceId: string, id: string) {
    await this.detail(workspaceId, id);
    return this.repository.metrics(workspaceId, id);
  }

  async jobs(workspaceId: string, id: string) {
    await this.detail(workspaceId, id);
    return this.repository.jobs(workspaceId, id);
  }

  async logs(workspaceId: string, id: string) {
    await this.detail(workspaceId, id);
    return this.repository.logs(workspaceId, id);
  }

  private async transition(
    workspaceId: string,
    user: AuthenticatedUser,
    id: string,
    status: RuntimeStatus,
    action: string,
  ) {
    const runtime = await this.detail(workspaceId, id);
    if (
      user.permissions.includes("runtime.restart.own") &&
      !user.permissions.includes("runtime.restart") &&
      runtime.createdBy !== user.id
    ) {
      throw new ForbiddenException("You may only restart runtimes you created");
    }
    const updated = await this.repository.updateStatus(workspaceId, id, status);
    await this.record(workspaceId, user.id, action, id);
    return updated;
  }

  private record(
    workspaceId: string,
    userId: string,
    action: string,
    resourceId: string,
  ) {
    return this.audit.record({
      workspaceId,
      userId,
      action,
      resource: "runtime",
      resourceId,
    });
  }
}
