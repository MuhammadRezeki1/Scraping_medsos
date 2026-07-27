import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { AuditRepository } from "./audit.repository";

export interface AuditEntry {
  workspaceId: string;
  userId: string;
  action: string;
  resource: string;
  resourceId?: string;
  metadata?: Prisma.InputJsonValue;
  ipAddress?: string;
}

@Injectable()
export class AuditService {
  constructor(private readonly repository: AuditRepository) {}

  record(entry: AuditEntry) {
    return this.repository.create({
      workspaceId: entry.workspaceId,
      userId: entry.userId,
      action: entry.action,
      resource: entry.resource,
      ...(entry.resourceId ? { resourceId: entry.resourceId } : {}),
      ...(entry.metadata ? { metadata: entry.metadata } : {}),
      ...(entry.ipAddress ? { ipAddress: entry.ipAddress } : {}),
    });
  }

  list(workspaceId: string) {
    return this.repository.list(workspaceId);
  }
}
