import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import {
  BrowserStatus,
  SessionStatus,
  type Prisma,
} from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

@Injectable()
export class BrowserRepository {
  constructor(private readonly prisma: PrismaService) {}

  async overview(workspaceId: string) {
    const [browsers, total, active, available, sessions] =
      await this.prisma.$transaction([
        this.prisma.browser.findMany({
          where: { workspaceId, deletedAt: null },
          include: {
            runtime: { select: { id: true, name: true } },
            metrics: { orderBy: { createdAt: "desc" }, take: 1 },
            sessions: {
              where: { status: SessionStatus.ACTIVE },
              orderBy: { startedAt: "desc" },
            },
          },
          orderBy: { updatedAt: "desc" },
        }),
        this.prisma.browser.count({ where: { workspaceId, deletedAt: null } }),
        this.prisma.browser.count({
          where: {
            workspaceId,
            deletedAt: null,
            status: { in: [BrowserStatus.LEASED, BrowserStatus.BUSY] },
          },
        }),
        this.prisma.browser.count({
          where: { workspaceId, deletedAt: null, status: BrowserStatus.AVAILABLE },
        }),
        this.prisma.browserSession.findMany({
          where: { workspaceId },
          include: { browser: { select: { name: true, code: true } } },
          orderBy: { updatedAt: "desc" },
          take: 100,
        }),
      ]);
    return { browsers, total, active, available, sessions };
  }

  findById(workspaceId: string, id: string) {
    return this.prisma.browser.findFirst({
      where: { id, workspaceId, deletedAt: null },
      include: {
        runtime: true,
        configuration: true,
        sessions: { orderBy: { startedAt: "desc" }, take: 100 },
        heartbeats: { orderBy: { createdAt: "desc" }, take: 20 },
        metrics: { orderBy: { createdAt: "desc" }, take: 100 },
        logs: { orderBy: { createdAt: "desc" }, take: 100 },
      },
    });
  }

  create(data: Prisma.BrowserUncheckedCreateInput) {
    return this.prisma.browser.create({ data });
  }

  update(workspaceId: string, id: string, data: Prisma.BrowserUpdateInput) {
    return this.prisma.browser.update({ where: { id, workspaceId }, data });
  }

  softDelete(workspaceId: string, id: string) {
    return this.prisma.browser.update({
      where: { id, workspaceId },
      data: { deletedAt: new Date(), status: BrowserStatus.OFFLINE },
    });
  }

  async lease(data: {
    workspaceId: string;
    browserId: string;
    investigationId: string;
    owner: string;
    targetDomain?: string;
  }) {
    return this.prisma.$transaction(async (transaction) => {
      const browser = await transaction.browser.findFirst({
        where: {
          id: data.browserId,
          workspaceId: data.workspaceId,
          deletedAt: null,
        },
      });
      if (!browser) throw new NotFoundException("Browser not found");
      if (browser.status !== BrowserStatus.AVAILABLE) {
        throw new ConflictException("Browser is already leased or unavailable");
      }
      const investigation = await transaction.investigation.findFirst({
        where: {
          id: data.investigationId,
          workspaceId: data.workspaceId,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!investigation) throw new NotFoundException("Investigation not found");

      const session = await transaction.browserSession.create({
        data: {
          workspaceId: data.workspaceId,
          browserId: data.browserId,
          runtimeId: browser.runtimeId,
          investigationId: data.investigationId,
          owner: data.owner,
          ...(data.targetDomain ? { targetDomain: data.targetDomain } : {}),
          leaseExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
        },
      });
      await transaction.browser.update({
        where: { id: browser.id },
        data: { status: BrowserStatus.LEASED, currentOwner: data.owner },
      });
      return session;
    });
  }

  async release(workspaceId: string, browserId: string) {
    return this.prisma.$transaction(async (transaction) => {
      const browser = await transaction.browser.findFirst({
        where: { id: browserId, workspaceId, deletedAt: null },
      });
      if (!browser) throw new NotFoundException("Browser not found");
      await transaction.browserSession.updateMany({
        where: { workspaceId, browserId, status: SessionStatus.ACTIVE },
        data: { status: SessionStatus.RELEASED, endedAt: new Date() },
      });
      return transaction.browser.update({
        where: { id: browserId },
        data: { status: BrowserStatus.AVAILABLE, currentOwner: null },
      });
    });
  }

  sessions(workspaceId: string, browserId: string) {
    return this.prisma.browserSession.findMany({
      where: { workspaceId, browserId },
      orderBy: { startedAt: "desc" },
      take: 100,
    });
  }

  metrics(workspaceId: string, browserId: string) {
    return this.prisma.browserMetric.findMany({
      where: { workspaceId, browserId },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }
}
