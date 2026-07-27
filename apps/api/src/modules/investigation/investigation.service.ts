import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InvestigationStatus, type Prisma } from "@prisma/client";
import type { AuthenticatedUser } from "../../common/types/request-context";
import { AuditService } from "../audit/audit.service";
import type { CreateInvestigationDto } from "./dto/create-investigation.dto";
import type { CreateEvidenceDto } from "./dto/evidence.dto";
import type { UpdateInvestigationDto } from "./dto/update-investigation.dto";
import { InvestigationRepository } from "./investigation.repository";

const transitions: Record<InvestigationStatus, InvestigationStatus[]> = {
  DRAFT: [InvestigationStatus.READY, InvestigationStatus.CANCELLED],
  READY: [InvestigationStatus.RUNNING, InvestigationStatus.CANCELLED],
  RUNNING: [
    InvestigationStatus.PAUSED,
    InvestigationStatus.COMPLETED,
    InvestigationStatus.FAILED,
    InvestigationStatus.CANCELLED,
  ],
  PAUSED: [InvestigationStatus.RUNNING, InvestigationStatus.CANCELLED],
  COMPLETED: [],
  FAILED: [InvestigationStatus.READY, InvestigationStatus.CANCELLED],
  CANCELLED: [],
};

@Injectable()
export class InvestigationService {
  constructor(
    private readonly repository: InvestigationRepository,
    private readonly audit: AuditService,
  ) {}

  async overview(workspaceId: string, user: AuthenticatedUser) {
    const completedOnly =
      (user.permissions.includes("investigation.view.completed") ||
        user.permissions.includes("investigation.read.completed")) &&
      !user.permissions.includes("investigation.view") &&
      !user.permissions.includes("investigation.read");
    const data = await this.repository.overview(workspaceId, completedOnly);
    return {
      total: data.total,
      active: data.active,
      completed: data.completed,
      evidenceCount: data.evidenceCount,
      items: data.items.map((item) => ({
        id: item.id,
        title: item.title,
        status: item.status.toLowerCase(),
        platform: item.platform,
        target: item.target,
        evidenceCount: item._count.evidence,
        reportCount: item._count.reports,
        updatedAt: item.updatedAt.toISOString(),
      })),
    };
  }

  async detail(workspaceId: string, id: string, user: AuthenticatedUser) {
    const investigation = await this.repository.findById(workspaceId, id);
    if (!investigation) throw new NotFoundException("Investigation not found");
    if (
      (user.permissions.includes("investigation.view.completed") ||
        user.permissions.includes("investigation.read.completed")) &&
      !user.permissions.includes("investigation.view") &&
      !user.permissions.includes("investigation.read") &&
      investigation.status !== InvestigationStatus.COMPLETED
    ) {
      throw new NotFoundException("Investigation not found");
    }
    return investigation;
  }

  async create(
    workspaceId: string,
    userId: string,
    input: CreateInvestigationDto,
  ) {
    const created = await this.repository.create(
      {
        workspaceId,
        createdBy: userId,
        title: input.title,
        platform: input.platform,
        target: input.target,
        ...(input.description ? { description: input.description } : {}),
      },
      "Investigation created",
    );
    await this.record(workspaceId, userId, "investigation.create", created.id);
    return created;
  }

  async update(
    workspaceId: string,
    userId: string,
    id: string,
    input: UpdateInvestigationDto,
  ) {
    const existing = await this.requireExisting(workspaceId, id);
    if (
      existing.status === InvestigationStatus.COMPLETED ||
      existing.status === InvestigationStatus.CANCELLED
    ) {
      throw new ConflictException("Closed investigations cannot be edited");
    }
    const updated = await this.repository.update(workspaceId, id, input);
    await this.record(workspaceId, userId, "investigation.update", id);
    return updated;
  }

  ready(workspaceId: string, userId: string, id: string) {
    return this.transition(
      workspaceId,
      userId,
      id,
      InvestigationStatus.READY,
      "Investigation ready",
    );
  }

  start(workspaceId: string, userId: string, id: string) {
    return this.transition(
      workspaceId,
      userId,
      id,
      InvestigationStatus.RUNNING,
      "Investigation started",
    );
  }

  async run(workspaceId: string, userId: string, id: string) {
    const existing = await this.requireExisting(workspaceId, id);

    if (
      existing.status === InvestigationStatus.COMPLETED ||
      existing.status === InvestigationStatus.CANCELLED
    ) {
      throw new ConflictException("Closed investigations cannot be run");
    }

    if (
      existing.status === InvestigationStatus.DRAFT ||
      existing.status === InvestigationStatus.FAILED
    ) {
      await this.transition(
        workspaceId,
        userId,
        id,
        InvestigationStatus.READY,
        "Investigation ready",
      );
    }

    if (existing.status === InvestigationStatus.PAUSED) {
      return this.resume(workspaceId, userId, id);
    }

    if (existing.status === InvestigationStatus.RUNNING) {
      return existing;
    }

    return this.start(workspaceId, userId, id);
  }

  pause(workspaceId: string, userId: string, id: string) {
    return this.transition(
      workspaceId,
      userId,
      id,
      InvestigationStatus.PAUSED,
      "Investigation paused",
    );
  }

  resume(workspaceId: string, userId: string, id: string) {
    return this.transition(
      workspaceId,
      userId,
      id,
      InvestigationStatus.RUNNING,
      "Investigation resumed",
    );
  }

  cancel(workspaceId: string, userId: string, id: string) {
    return this.transition(
      workspaceId,
      userId,
      id,
      InvestigationStatus.CANCELLED,
      "Investigation cancelled",
    );
  }

  async delete(workspaceId: string, userId: string, id: string) {
    await this.requireExisting(workspaceId, id);
    const deleted = await this.repository.softDelete(workspaceId, id);
    await this.record(workspaceId, userId, "investigation.delete", id);
    return deleted;
  }

  async timeline(workspaceId: string, id: string) {
    await this.requireExisting(workspaceId, id);
    return this.repository.timeline(workspaceId, id);
  }

  async evidence(workspaceId: string, id: string) {
    await this.requireExisting(workspaceId, id);
    return this.repository.evidence(workspaceId, id);
  }

  async reports(workspaceId: string, id: string) {
    await this.requireExisting(workspaceId, id);
    return this.repository.reports(workspaceId, id);
  }

  async addEvidence(
    workspaceId: string,
    userId: string,
    id: string,
    input: CreateEvidenceDto,
  ) {
    await this.requireExisting(workspaceId, id);
    const evidence = await this.repository.addEvidence({
      workspaceId,
      investigationId: id,
      type: input.type,
      content: input.content as Prisma.InputJsonValue,
      ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
      ...(input.checksum ? { checksum: input.checksum } : {}),
    });
    await this.record(workspaceId, userId, "evidence.create", evidence.id);
    return evidence;
  }

  private async transition(
    workspaceId: string,
    userId: string,
    id: string,
    status: InvestigationStatus,
    event: string,
  ) {
    const existing = await this.requireExisting(workspaceId, id);
    if (!transitions[existing.status].includes(status)) {
      throw new ConflictException(
        `Invalid investigation transition: ${existing.status} -> ${status}`,
      );
    }
    const updated = await this.repository.transition(workspaceId, id, status, event);
    await this.record(
      workspaceId,
      userId,
      `investigation.${status.toLowerCase()}`,
      id,
    );
    return updated;
  }

  private async requireExisting(workspaceId: string, id: string) {
    const investigation = await this.repository.findById(workspaceId, id);
    if (!investigation) throw new NotFoundException("Investigation not found");
    return investigation;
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
      resource: "investigation",
      resourceId,
    });
  }
}
