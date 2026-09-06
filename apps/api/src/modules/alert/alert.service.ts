import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { AlertSeverity, AlertStatus, type Prisma } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { CreateAlertRuleDto, ResolveAlertDto, UpdateAlertRuleDto } from "./dto/alert.dto";
import { AlertRepository } from "./alert.repository";

@Injectable()
export class AlertService {
  constructor(
    private readonly repository: AlertRepository,
    private readonly audit: AuditService,
  ) {}

  async list(workspaceId: string) {
    await this.repository.syncVerifiedIncidents(workspaceId);
    return this.repository.list(workspaceId);
  }

  notifyEngineAction(input: {
    workspaceId: string;
    investigationId?: string;
    platform: string;
    message: string;
    rateLimited: boolean;
  }) {
    return this.repository.createEngineActionAlert({
      workspaceId: input.workspaceId,
      ...(input.investigationId ? { investigationId: input.investigationId } : {}),
      platform: input.platform,
      title: input.rateLimited
        ? `Periksa rate limit ${input.platform}`
        : `Perbarui session ${input.platform}`,
      message: input.message,
      severity: input.rateLimited ? AlertSeverity.MEDIUM : AlertSeverity.HIGH,
    });
  }

  resolveEngineSessionAlerts(workspaceId: string, platform: string, actorId?: string) {
    return this.repository.resolveEngineSessionAlerts(workspaceId, platform, actorId);
  }

  notifyEngineRecovery(input: {
    workspaceId: string;
    platform: string;
    message: string;
    actorId?: string;
  }) {
    return this.repository.createEngineRecoveryAlert(input);
  }

  async detail(workspaceId: string, id: string) {
    const alert = await this.repository.findById(workspaceId, id);
    if (!alert) throw new NotFoundException("Alert not found");
    return alert;
  }

  async acknowledge(workspaceId: string, userId: string, id: string, input: ResolveAlertDto) {
    const alert = await this.detail(workspaceId, id);
    if (alert.status === AlertStatus.RESOLVED || alert.status === AlertStatus.CLOSED) {
      throw new ConflictException("Resolved alerts are immutable");
    }
    const updated = await this.repository.acknowledge(alert.workspaceId, id, userId, input.detail);
    await this.record(workspaceId, userId, "alert.acknowledge", id);
    return updated;
  }

  async resolve(workspaceId: string, userId: string, id: string, input: ResolveAlertDto) {
    const alert = await this.detail(workspaceId, id);
    if (alert.status === AlertStatus.RESOLVED || alert.status === AlertStatus.CLOSED) {
      throw new ConflictException("Alert is already resolved");
    }
    const updated = await this.repository.resolve(alert.workspaceId, id, userId, input.detail);
    await this.record(workspaceId, userId, "alert.resolve", id);
    return updated;
  }

  rules(workspaceId: string) {
    return this.repository.rules(workspaceId);
  }

  async createRule(workspaceId: string, userId: string, input: CreateAlertRuleDto) {
    const rule = await this.repository.createRule({
      workspaceId,
      name: input.name,
      source: input.source,
      metric: input.metric,
      operator: input.operator,
      severity: input.severity,
      enabled: input.enabled ?? true,
      ...(input.threshold !== undefined ? { threshold: input.threshold } : {}),
      ...(input.escalationMins ? { escalationMins: input.escalationMins } : {}),
      ...(input.configuration
        ? { configuration: input.configuration as Prisma.InputJsonValue }
        : {}),
    });
    await this.record(workspaceId, userId, "alert.rule.create", rule.id);
    return rule;
  }

  async updateRule(workspaceId: string, userId: string, id: string, input: UpdateAlertRuleDto) {
    if (!(await this.repository.findWorkspaceRule(workspaceId, id))) {
      throw new NotFoundException("Workspace alert rule not found");
    }
    const rule = await this.repository.updateRule(workspaceId, id, {
      ...(input.name ? { name: input.name } : {}),
      ...(input.source ? { source: input.source } : {}),
      ...(input.metric ? { metric: input.metric } : {}),
      ...(input.operator ? { operator: input.operator } : {}),
      ...(input.threshold !== undefined ? { threshold: input.threshold } : {}),
      ...(input.severity ? { severity: input.severity } : {}),
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      ...(input.escalationMins ? { escalationMins: input.escalationMins } : {}),
      ...(input.configuration
        ? { configuration: input.configuration as Prisma.InputJsonValue }
        : {}),
    });
    await this.record(workspaceId, userId, "alert.rule.update", id);
    return rule;
  }

  async deleteRule(workspaceId: string, userId: string, id: string) {
    if (!(await this.repository.findWorkspaceRule(workspaceId, id))) {
      throw new NotFoundException("Workspace alert rule not found");
    }
    const rule = await this.repository.deleteRule(workspaceId, id);
    await this.record(workspaceId, userId, "alert.rule.delete", id);
    return rule;
  }

  private record(workspaceId: string, userId: string, action: string, resourceId: string) {
    return this.audit.record({
      workspaceId,
      userId,
      action,
      resource: "alert",
      resourceId,
    });
  }
}
