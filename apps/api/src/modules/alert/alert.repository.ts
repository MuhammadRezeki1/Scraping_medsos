import { Injectable } from "@nestjs/common";
import {
  AlertSeverity,
  AlertStatus,
  IncidentStatus,
  NotificationStatus,
  type Prisma,
} from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

@Injectable()
export class AlertRepository {
  constructor(private readonly prisma: PrismaService) {}

  list(workspaceId: string) {
    return this.prisma.alert.findMany({
      where: {
        deletedAt: null,
        OR: [{ workspaceId: null }, { workspaceId }],
      },
      include: {
        acknowledgedBy: { select: { id: true, name: true } },
        resolvedBy: { select: { id: true, name: true } },
        notifications: { orderBy: { createdAt: "desc" } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  }

  findById(workspaceId: string, id: string) {
    return this.prisma.alert.findFirst({
      where: {
        id,
        deletedAt: null,
        OR: [{ workspaceId: null }, { workspaceId }],
      },
      include: {
        history: { orderBy: { createdAt: "asc" } },
        notifications: { orderBy: { createdAt: "asc" } },
        escalations: { orderBy: { level: "asc" } },
        incident: true,
        rule: true,
      },
    });
  }

  async syncVerifiedIncidents(workspaceId: string) {
    const incidents = await this.prisma.incident.findMany({
      where: {
        status: { in: [IncidentStatus.OPEN, IncidentStatus.INVESTIGATING] },
        OR: [{ workspaceId: null }, { workspaceId }],
        alerts: { none: {} },
      },
      take: 100,
    });
    for (const incident of incidents) {
      await this.prisma.alert.create({
        data: {
          workspaceId: incident.workspaceId,
          incidentId: incident.id,
          source: incident.source,
          title: incident.title,
          message: incident.description ?? incident.title,
          severity: incident.severity,
          history: {
            create: {
              workspaceId: incident.workspaceId,
              status: AlertStatus.ACTIVE,
              event: "Alert created from verified monitoring incident",
            },
          },
          notifications: {
            create: {
              workspaceId: incident.workspaceId,
              destination: "dashboard",
              status: NotificationStatus.SENT,
              attempts: 1,
              sentAt: new Date(),
            },
          },
        },
      });
    }
  }

  async createEngineActionAlert(input: {
    workspaceId: string;
    investigationId?: string;
    platform: string;
    title: string;
    message: string;
    severity: AlertSeverity;
  }) {
    const source = `engine:${input.platform}`;
    const existing = await this.prisma.alert.findFirst({
      where: {
        workspaceId: input.workspaceId,
        source,
        status: {
          in: [AlertStatus.ACTIVE, AlertStatus.ACKNOWLEDGED, AlertStatus.ESCALATED],
        },
        deletedAt: null,
      },
      orderBy: { createdAt: "desc" },
    });
    if (existing) {
      return this.prisma.alert.update({
        where: { id: existing.id },
        data: {
          title: input.title,
          message: input.message,
          severity: input.severity,
          status: AlertStatus.ACTIVE,
          acknowledgedById: null,
          acknowledgedAt: null,
        },
      });
    }

    return this.prisma.alert.create({
      data: {
        workspaceId: input.workspaceId,
        ...(input.investigationId ? { investigationId: input.investigationId } : {}),
        source,
        title: input.title,
        message: input.message,
        severity: input.severity,
        history: {
          create: {
            workspaceId: input.workspaceId,
            status: AlertStatus.ACTIVE,
            event: "Engine requested a session or rate-limit review",
          },
        },
        notifications: {
          create: {
            workspaceId: input.workspaceId,
            destination: "dashboard",
            status: NotificationStatus.SENT,
            attempts: 1,
            sentAt: new Date(),
          },
        },
      },
    });
  }

  async resolveEngineSessionAlerts(
    workspaceId: string,
    platform: string,
    actorId?: string,
  ): Promise<number> {
    const source = `engine:${platform}`;
    return this.prisma.$transaction(async (transaction) => {
      const alerts = await transaction.alert.findMany({
        where: {
          workspaceId,
          source,
          status: {
            in: [AlertStatus.ACTIVE, AlertStatus.ACKNOWLEDGED, AlertStatus.ESCALATED],
          },
          deletedAt: null,
        },
        select: { id: true },
      });
      const resolvedAt = new Date();
      for (const alert of alerts) {
        await transaction.alert.update({
          where: { id: alert.id },
          data: {
            status: AlertStatus.RESOLVED,
            resolvedAt,
            ...(actorId ? { resolvedById: actorId } : {}),
          },
        });
        await transaction.alertHistory.create({
          data: {
            workspaceId,
            alertId: alert.id,
            status: AlertStatus.RESOLVED,
            event: "Engine session verified; alert resolved automatically",
            ...(actorId ? { actorId } : {}),
          },
        });
      }
      return alerts.length;
    });
  }

  createEngineRecoveryAlert(input: {
    workspaceId: string;
    platform: string;
    message: string;
    actorId?: string;
  }) {
    const resolvedAt = new Date();
    return this.prisma.alert.create({
      data: {
        workspaceId: input.workspaceId,
        source: `engine:${input.platform}:recovery`,
        title: `Session ${input.platform} aman`,
        message: input.message,
        severity: AlertSeverity.INFO,
        status: AlertStatus.RESOLVED,
        resolvedAt,
        ...(input.actorId ? { resolvedById: input.actorId } : {}),
        history: {
          create: {
            workspaceId: input.workspaceId,
            status: AlertStatus.RESOLVED,
            event: "All engine sessions passed live verification",
            ...(input.actorId ? { actorId: input.actorId } : {}),
          },
        },
        notifications: {
          create: {
            workspaceId: input.workspaceId,
            destination: "dashboard",
            status: NotificationStatus.SENT,
            attempts: 1,
            sentAt: resolvedAt,
          },
        },
      },
    });
  }

  acknowledge(workspaceId: string | null, id: string, userId: string, detail?: string) {
    return this.prisma.$transaction(async (transaction) => {
      const alert = await transaction.alert.update({
        where: { id },
        data: {
          status: AlertStatus.ACKNOWLEDGED,
          acknowledgedById: userId,
          acknowledgedAt: new Date(),
        },
      });
      await transaction.alertHistory.create({
        data: {
          workspaceId,
          alertId: id,
          status: AlertStatus.ACKNOWLEDGED,
          event: "Alert acknowledged",
          actorId: userId,
          ...(detail ? { detail } : {}),
        },
      });
      return alert;
    });
  }

  resolve(workspaceId: string | null, id: string, userId: string, detail?: string) {
    return this.prisma.$transaction(async (transaction) => {
      const alert = await transaction.alert.update({
        where: { id },
        data: {
          status: AlertStatus.RESOLVED,
          resolvedById: userId,
          resolvedAt: new Date(),
        },
      });
      await transaction.alertHistory.create({
        data: {
          workspaceId,
          alertId: id,
          status: AlertStatus.RESOLVED,
          event: "Alert resolved",
          actorId: userId,
          ...(detail ? { detail } : {}),
        },
      });
      if (alert.incidentId) {
        await transaction.incident.update({
          where: { id: alert.incidentId },
          data: { status: IncidentStatus.RESOLVED, resolvedAt: new Date() },
        });
      }
      return alert;
    });
  }

  rules(workspaceId: string) {
    return this.prisma.alertRule.findMany({
      where: { OR: [{ workspaceId: null }, { workspaceId }] },
      orderBy: { name: "asc" },
    });
  }

  createRule(data: Prisma.AlertRuleUncheckedCreateInput) {
    return this.prisma.alertRule.create({ data });
  }

  updateRule(workspaceId: string, id: string, data: Prisma.AlertRuleUpdateInput) {
    return this.prisma.alertRule.update({
      where: { id, workspaceId },
      data,
    });
  }

  findWorkspaceRule(workspaceId: string, id: string) {
    return this.prisma.alertRule.findFirst({ where: { id, workspaceId } });
  }

  deleteRule(workspaceId: string, id: string) {
    return this.prisma.alertRule.delete({ where: { id, workspaceId } });
  }
}
