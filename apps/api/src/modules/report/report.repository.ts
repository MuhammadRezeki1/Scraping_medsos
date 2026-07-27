import { Injectable } from "@nestjs/common";
import {
  ApprovalStatus,
  ReportExportFormat,
  ReportStatus,
  type Prisma,
} from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

@Injectable()
export class ReportRepository {
  constructor(private readonly prisma: PrismaService) {}

  async overview(workspaceId: string, approvedOnly: boolean) {
    const where: Prisma.ReportWhereInput = {
      workspaceId,
      deletedAt: null,
      ...(approvedOnly
        ? { status: { in: [ReportStatus.APPROVED, ReportStatus.PUBLISHED] } }
        : {}),
    };
    const [reports, total, drafts, approved] = await this.prisma.$transaction([
      this.prisma.report.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        include: {
          author: { select: { name: true } },
          investigation: { select: { id: true, title: true } },
          _count: { select: { versions: true, approvals: true } },
        },
      }),
      this.prisma.report.count({ where }),
      this.prisma.report.count({
        where: { ...where, status: ReportStatus.DRAFT },
      }),
      this.prisma.report.count({
        where: {
          ...where,
          status: { in: [ReportStatus.APPROVED, ReportStatus.PUBLISHED] },
        },
      }),
    ]);
    return { reports, total, drafts, approved };
  }

  findById(workspaceId: string, id: string) {
    return this.prisma.report.findFirst({
      where: { id, workspaceId, deletedAt: null },
      include: {
        author: { select: { id: true, name: true, email: true } },
        investigation: {
          include: {
            timeline: { orderBy: { createdAt: "asc" } },
            evidence: { orderBy: { createdAt: "asc" } },
          },
        },
        versions: { orderBy: { version: "desc" } },
        approvals: { orderBy: { createdAt: "desc" } },
        comments: { orderBy: { createdAt: "asc" } },
        attachments: { orderBy: { createdAt: "asc" } },
      },
    });
  }

  findInvestigation(workspaceId: string, id: string) {
    return this.prisma.investigation.findFirst({
      where: { id, workspaceId, deletedAt: null },
      include: {
        timeline: { orderBy: { createdAt: "asc" } },
        evidence: { orderBy: { createdAt: "asc" } },
      },
    });
  }

  findScrapingJobs(workspaceId: string, ids: string[]) {
    return this.prisma.engineJob.findMany({
      where: {
        workspaceId,
        id: { in: ids },
        engine: {
          platform: { in: ["instagram", "facebook", "tiktok", "twitter", "news"] },
        },
      },
      include: {
        engine: { select: { platform: true } },
      },
    });
  }

  create(data: {
    workspaceId: string;
    investigationId: string;
    title: string;
    content: Prisma.InputJsonValue;
    createdBy: string;
    status?: ReportStatus;
    changeSummary?: string;
  }) {
    const { changeSummary, status, ...reportData } = data;
    return this.prisma.report.create({
      data: {
        ...reportData,
        ...(status ? { status } : {}),
        versions: {
          create: {
            workspaceId: data.workspaceId,
            version: 1,
            authorId: data.createdBy,
            content: data.content,
            changeSummary: changeSummary ?? "Initial draft",
          },
        },
      },
    });
  }

  updateVersion(
    workspaceId: string,
    id: string,
    userId: string,
    data: {
      title?: string;
      content?: Prisma.InputJsonValue;
      changeSummary?: string;
      status?: ReportStatus;
    },
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const current = await transaction.report.findFirstOrThrow({
        where: { id, workspaceId, deletedAt: null },
      });
      const nextVersion = current.currentVersion + 1;
      const content =
        data.content ?? (current.content as Prisma.InputJsonValue);
      const report = await transaction.report.update({
        where: { id, workspaceId },
        data: {
          ...(data.title ? { title: data.title } : {}),
          ...(data.content ? { content: data.content } : {}),
          ...(data.status ? { status: data.status } : {}),
          currentVersion: nextVersion,
        },
      });
      await transaction.reportVersion.create({
        data: {
          workspaceId,
          reportId: id,
          version: nextVersion,
          authorId: userId,
          content,
          ...(data.changeSummary
            ? { changeSummary: data.changeSummary }
            : {}),
        },
      });
      return report;
    });
  }

  approve(
    workspaceId: string,
    reportId: string,
    reviewerId: string,
    comment?: string,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const report = await transaction.report.update({
        where: { id: reportId, workspaceId },
        data: { status: ReportStatus.APPROVED },
      });
      await transaction.reportApproval.create({
        data: {
          workspaceId,
          reportId,
          reviewerId,
          status: ApprovalStatus.APPROVED,
          decidedAt: new Date(),
          ...(comment ? { comment } : {}),
        },
      });
      return report;
    });
  }

  setStatus(
    workspaceId: string,
    id: string,
    status: ReportStatus,
    publishedAt?: Date,
  ) {
    return this.prisma.report.update({
      where: { id, workspaceId },
      data: { status, ...(publishedAt ? { publishedAt } : {}) },
    });
  }

  softDelete(workspaceId: string, id: string) {
    return this.prisma.report.update({
      where: { id, workspaceId },
      data: { deletedAt: new Date() },
    });
  }

  versions(workspaceId: string, reportId: string) {
    return this.prisma.reportVersion.findMany({
      where: { workspaceId, reportId },
      orderBy: { version: "desc" },
    });
  }

  recordExport(
    workspaceId: string,
    reportId: string,
    exportedBy: string,
    format: ReportExportFormat,
  ) {
    return this.prisma.reportExportHistory.create({
      data: { workspaceId, reportId, exportedBy, format },
    });
  }
}
