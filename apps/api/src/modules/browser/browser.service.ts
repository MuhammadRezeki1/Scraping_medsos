import { Injectable, NotFoundException } from "@nestjs/common";
import { BrowserStatus, type Prisma } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type {
  CreateBrowserDto,
  CreateBrowserSessionDto,
  LeaseBrowserDto,
  UpdateBrowserDto,
} from "./dto/browser.dto";
import { BrowserRepository } from "./browser.repository";

@Injectable()
export class BrowserService {
  constructor(
    private readonly repository: BrowserRepository,
    private readonly audit: AuditService,
  ) {}

  async overview(workspaceId: string) {
    const data = await this.repository.overview(workspaceId);
    return {
      total: data.total,
      active: data.active,
      available: data.available,
      browsers: data.browsers,
      sessions: data.sessions.map((session) => ({
        ...session,
        name: session.browser?.name ?? session.name ?? "Legacy browser session",
        status: session.status.toLowerCase(),
      })),
    };
  }

  async detail(workspaceId: string, id: string) {
    const browser = await this.repository.findById(workspaceId, id);
    if (!browser) throw new NotFoundException("Browser not found");
    return browser;
  }

  async register(
    workspaceId: string,
    userId: string,
    input: CreateBrowserDto,
  ) {
    const browser = await this.repository.create({
      workspaceId,
      code: input.code,
      name: input.name,
      platform: input.platform,
      ...(input.runtimeId ? { runtimeId: input.runtimeId } : {}),
      ...(input.version ? { version: input.version } : {}),
      status: BrowserStatus.AVAILABLE,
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
    await this.record(workspaceId, userId, "browser.create", browser.id);
    return browser;
  }

  async update(
    workspaceId: string,
    userId: string,
    id: string,
    input: UpdateBrowserDto,
  ) {
    await this.detail(workspaceId, id);
    const browser = await this.repository.update(workspaceId, id, {
      ...(input.code ? { code: input.code } : {}),
      ...(input.name ? { name: input.name } : {}),
      ...(input.platform ? { platform: input.platform } : {}),
      ...(input.runtimeId ? { runtime: { connect: { id: input.runtimeId } } } : {}),
      ...(input.version ? { version: input.version } : {}),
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
    await this.record(workspaceId, userId, "browser.update", id);
    return browser;
  }

  async remove(workspaceId: string, userId: string, id: string) {
    await this.detail(workspaceId, id);
    const browser = await this.repository.softDelete(workspaceId, id);
    await this.record(workspaceId, userId, "browser.delete", id);
    return browser;
  }

  async lease(
    workspaceId: string,
    userId: string,
    userName: string,
    browserId: string,
    input: LeaseBrowserDto,
  ) {
    const session = await this.repository.lease({
      workspaceId,
      browserId,
      investigationId: input.investigationId,
      owner: input.owner ?? userName,
      ...(input.targetDomain ? { targetDomain: input.targetDomain } : {}),
    });
    await this.record(workspaceId, userId, "browser.lease", browserId);
    return session;
  }

  createLegacySession(
    workspaceId: string,
    userId: string,
    userName: string,
    input: CreateBrowserSessionDto,
  ) {
    return this.lease(
      workspaceId,
      userId,
      userName,
      input.browserId,
      input,
    );
  }

  async restart(workspaceId: string, userId: string, id: string) {
    await this.detail(workspaceId, id);
    await this.repository.update(workspaceId, id, {
      status: BrowserStatus.RESTARTING,
    });
    const browser = await this.repository.update(workspaceId, id, {
      status: BrowserStatus.AVAILABLE,
      lastHeartbeat: new Date(),
    });
    await this.record(workspaceId, userId, "browser.restart", id);
    return browser;
  }

  async release(workspaceId: string, userId: string, id: string) {
    const browser = await this.repository.release(workspaceId, id);
    await this.record(workspaceId, userId, "browser.release", id);
    return browser;
  }

  async health(workspaceId: string, id: string) {
    const browser = await this.detail(workspaceId, id);
    return {
      id: browser.id,
      status: browser.health,
      lastHeartbeat: browser.lastHeartbeat,
      runtime: browser.runtime,
    };
  }

  async sessions(workspaceId: string, id: string) {
    await this.detail(workspaceId, id);
    return this.repository.sessions(workspaceId, id);
  }

  async metrics(workspaceId: string, id: string) {
    await this.detail(workspaceId, id);
    return this.repository.metrics(workspaceId, id);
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
      resource: "browser",
      resourceId,
    });
  }
}
