import { Injectable, NotFoundException } from "@nestjs/common";
import { InvestigationStatus, type Prisma } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

@Injectable()
export class InvestigationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async overview(workspaceId: string, completedOnly: boolean) {
    const where: Prisma.InvestigationWhereInput = {
      workspaceId,
      deletedAt: null,
      ...(completedOnly ? { status: InvestigationStatus.COMPLETED } : {}),
    };
    const [items, total, active, completed, evidenceCount] =
      await this.prisma.$transaction([
        this.prisma.investigation.findMany({
          where,
          include: {
            _count: { select: { evidence: true, reports: true } },
          },
          orderBy: { updatedAt: "desc" },
          take: 100,
        }),
        this.prisma.investigation.count({ where }),
        this.prisma.investigation.count({
          where: { ...where, status: InvestigationStatus.RUNNING },
        }),
        this.prisma.investigation.count({
          where: { ...where, status: InvestigationStatus.COMPLETED },
        }),
        this.prisma.evidence.count({
          where: {
            workspaceId,
            investigation: {
              deletedAt: null,
              ...(completedOnly ? { status: InvestigationStatus.COMPLETED } : {}),
            },
          },
        }),
      ]);
    return { items, total, active, completed, evidenceCount };
  }

  findById(workspaceId: string, id: string) {
    return this.prisma.investigation.findFirst({
      where: { id, workspaceId, deletedAt: null },
      include: {
        timeline: { orderBy: { createdAt: "desc" } },
        evidence: { orderBy: { createdAt: "desc" } },
        assignments: true,
        notes: { orderBy: { createdAt: "desc" } },
        attachments: { orderBy: { createdAt: "desc" } },
        reports: { where: { deletedAt: null }, orderBy: { updatedAt: "desc" } },
        creator: { select: { id: true, name: true, email: true } },
      },
    });
  }

  create(
    data: Prisma.InvestigationUncheckedCreateInput,
    timelineEvent: string,
  ) {
    return this.prisma.investigation.create({
      data: {
        ...data,
        timeline: {
          create: {
            workspaceId: data.workspaceId,
            event: timelineEvent,
          },
        },
      },
    });
  }

  update(workspaceId: string, id: string, data: Prisma.InvestigationUpdateInput) {
    return this.prisma.investigation.update({ where: { id, workspaceId }, data });
  }

  async transition(
    workspaceId: string,
    id: string,
    status: InvestigationStatus,
    event: string,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.investigation.findFirst({
        where: { id, workspaceId, deletedAt: null },
      });
      if (!existing) throw new NotFoundException("Investigation not found");
      const investigation = await transaction.investigation.update({
        where: { id, workspaceId },
        data: { status },
      });
      await transaction.investigationTimeline.create({
        data: { workspaceId, investigationId: id, event },
      });
      return investigation;
    });
  }

  softDelete(workspaceId: string, id: string) {
    return this.prisma.investigation.update({
      where: { id, workspaceId },
      data: { deletedAt: new Date() },
    });
  }

  timeline(workspaceId: string, investigationId: string) {
    return this.prisma.investigationTimeline.findMany({
      where: { workspaceId, investigationId },
      orderBy: { createdAt: "desc" },
    });
  }

  evidence(workspaceId: string, investigationId: string) {
    return this.prisma.evidence.findMany({
      where: { workspaceId, investigationId },
      orderBy: { createdAt: "desc" },
    });
  }

  reports(workspaceId: string, investigationId: string) {
    return this.prisma.report.findMany({
      where: { workspaceId, investigationId, deletedAt: null },
      orderBy: { updatedAt: "desc" },
    });
  }

  addEvidence(data: Prisma.EvidenceUncheckedCreateInput) {
    return this.prisma.$transaction(async (transaction) => {
      const evidence = await transaction.evidence.create({ data });
      await transaction.investigationTimeline.create({
        data: {
          workspaceId: data.workspaceId,
          investigationId: data.investigationId,
          event: "Evidence added",
          metadata: { evidenceId: evidence.id, type: evidence.type },
        },
      });
      return evidence;
    });
  }
}
