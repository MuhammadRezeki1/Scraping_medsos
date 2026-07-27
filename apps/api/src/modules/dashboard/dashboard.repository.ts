import { Injectable } from "@nestjs/common";
import { BrowserStatus, InvestigationStatus, RuntimeStatus } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

@Injectable()
export class DashboardRepository {
  constructor(private readonly prisma: PrismaService) {}

  async summary(workspaceId: string) {
    const [
      totalInvestigations,
      completedInvestigations,
      activeRuntimes,
      activeBrowsers,
      activity,
    ] = await this.prisma.$transaction([
      this.prisma.investigation.count({ where: { workspaceId } }),
      this.prisma.investigation.count({
        where: { workspaceId, status: InvestigationStatus.COMPLETED },
      }),
      this.prisma.runtime.count({
        where: {
          workspaceId,
          status: { in: [RuntimeStatus.ONLINE, RuntimeStatus.BUSY, RuntimeStatus.IDLE] },
        },
      }),
      this.prisma.browser.count({
        where: {
          workspaceId,
          deletedAt: null,
          status: { in: [BrowserStatus.LEASED, BrowserStatus.BUSY] },
        },
      }),
      this.prisma.auditLog.findMany({
        where: { workspaceId },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
    ]);

    return {
      totalInvestigations,
      completedInvestigations,
      activeRuntimes,
      activeBrowsers,
      activity,
    };
  }
}
