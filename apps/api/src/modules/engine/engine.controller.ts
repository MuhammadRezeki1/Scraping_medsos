import { Body, Controller, Get, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/request-context";
import {
  ConfigureEngineDto,
  ClearEngineSessionDto,
  CreateEngineCredentialDto,
  CrawlEngineDto,
  UpsertEngineSessionDto,
} from "./dto/engine.dto";
import { EngineService } from "./engine.service";

@ApiTags("engines")
@ApiBearerAuth()
@Controller("engines")
export class EngineController {
  constructor(private readonly service: EngineService) {}

  @Get()
  @RequirePermissions("engine.read", "engine.view")
  list(@CurrentWorkspace() workspaceId: string) {
    return this.service.list(workspaceId);
  }

  @Get("jobs")
  @RequirePermissions("engine.status", "engine.view")
  listJobs(
    @CurrentWorkspace() workspaceId: string,
    @Query("platform") platform?: string,
    @Query("investigationId") investigationId?: string,
    @Query("limit") limit?: string,
  ) {
    return this.service.listJobs(workspaceId, {
      ...(platform ? { platform } : {}),
      ...(investigationId ? { investigationId } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
    });
  }

  @Get(":platform/actors")
  @RequirePermissions("engine.read", "engine.view")
  listActors(@Param("platform") platform: string) {
    return this.service.listActors(platform);
  }

  @Get("integrations/credentials")
  @RequirePermissions("engine.integration.manage")
  listCredentials(@CurrentWorkspace() workspaceId: string) {
    return this.service.listCredentials(workspaceId);
  }

  @Get(":platform/session")
  @RequirePermissions("engine.integration.manage")
  sessionStatus(@CurrentWorkspace() workspaceId: string, @Param("platform") platform: string) {
    return this.service.sessionStatus(workspaceId, platform);
  }

  @Post(":platform/session")
  @RequirePermissions("engine.integration.manage")
  updateSession(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("platform") platform: string,
    @Body() input: UpsertEngineSessionDto,
  ) {
    return this.service.updateSession(workspaceId, user.id, platform, input);
  }

  @Post(":platform/session/clear")
  @RequirePermissions("engine.integration.manage")
  clearSession(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("platform") platform: string,
    @Body() input: ClearEngineSessionDto,
  ) {
    return this.service.clearSession(workspaceId, user.id, platform, input.sessionId);
  }

  @Post("integrations/credentials")
  @RequirePermissions("engine.credential.create", "engine.integration.manage")
  createCredential(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateEngineCredentialDto,
  ) {
    return this.service.createCredential(workspaceId, user.id, input);
  }

  @Post("integrations/credentials/:id/revoke")
  @RequirePermissions("engine.credential.revoke", "engine.integration.manage")
  revokeCredential(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.revokeCredential(workspaceId, user.id, id);
  }

  @Get(":platform")
  @RequirePermissions("engine.read", "engine.view")
  detail(@CurrentWorkspace() workspaceId: string, @Param("platform") platform: string) {
    return this.service.detail(workspaceId, platform);
  }

  @Get(":platform/health")
  @RequirePermissions("engine.health.view", "engine.view")
  health(@CurrentWorkspace() workspaceId: string, @Param("platform") platform: string) {
    return this.service.health(workspaceId, platform);
  }

  @Post(":platform/crawl")
  @RequirePermissions("engine.execute", "engine.select")
  crawl(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("platform") platform: string,
    @Body() input: CrawlEngineDto,
  ) {
    return this.service.crawl(workspaceId, user.id, platform, input);
  }

  @Get(":platform/status/:jobId")
  @RequirePermissions("engine.status", "engine.view")
  status(
    @CurrentWorkspace() workspaceId: string,
    @Param("platform") platform: string,
    @Param("jobId") jobId: string,
  ) {
    return this.service.status(workspaceId, platform, jobId);
  }

  @Get(":platform/result/:jobId")
  @RequirePermissions("engine.result.read")
  result(
    @CurrentWorkspace() workspaceId: string,
    @Param("platform") platform: string,
    @Param("jobId") jobId: string,
  ) {
    return this.service.result(workspaceId, platform, jobId);
  }

  @Post(":platform/cancel/:jobId")
  @RequirePermissions("engine.execute", "engine.select")
  cancel(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("platform") platform: string,
    @Param("jobId") jobId: string,
  ) {
    return this.service.cancel(workspaceId, user.id, platform, jobId);
  }

  @Post(":platform/configure")
  @RequirePermissions("engine.configure", "engine.integration.manage")
  configure(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("platform") platform: string,
    @Body() input: ConfigureEngineDto,
  ) {
    return this.service.configure(workspaceId, user.id, platform, input);
  }

  @Post(":platform/enable")
  @RequirePermissions("engine.enable")
  enable(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("platform") platform: string,
  ) {
    return this.service.setEnabled(workspaceId, user.id, platform, true);
  }

  @Post(":platform/disable")
  @RequirePermissions("engine.disable")
  disable(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("platform") platform: string,
  ) {
    return this.service.setEnabled(workspaceId, user.id, platform, false);
  }

  @Post(":platform/runtime/start")
  @RequirePermissions("engine.enable")
  startRuntime(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("platform") platform: string,
  ) {
    return this.service.startRuntime(workspaceId, user.id, platform);
  }

  @Post(":platform/runtime/stop")
  @RequirePermissions("engine.disable")
  stopRuntime(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("platform") platform: string,
  ) {
    return this.service.stopRuntime(workspaceId, user.id, platform);
  }
}
