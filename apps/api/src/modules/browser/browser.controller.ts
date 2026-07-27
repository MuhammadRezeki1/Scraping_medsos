import { Body, Controller, Delete, Get, Param, Post, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/request-context";
import { BrowserService } from "./browser.service";
import {
  CreateBrowserDto,
  CreateBrowserSessionDto,
  LeaseBrowserDto,
  UpdateBrowserDto,
} from "./dto/browser.dto";

@ApiTags("browser")
@ApiBearerAuth()
@Controller("browser")
export class BrowserController {
  constructor(private readonly service: BrowserService) {}

  @Get()
  @RequirePermissions("browser.read", "browser.view")
  list(@CurrentWorkspace() workspaceId: string) {
    return this.service.overview(workspaceId);
  }

  @Get("session")
  @RequirePermissions("browser.read", "browser.view")
  sessionsOverview(@CurrentWorkspace() workspaceId: string) {
    return this.service.overview(workspaceId);
  }

  @Post()
  @RequirePermissions("browser.register", "browser.manage")
  register(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateBrowserDto,
  ) {
    return this.service.register(workspaceId, user.id, input);
  }

  @Post("session")
  @RequirePermissions("browser.lease", "browser.session.create")
  createSession(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateBrowserSessionDto,
  ) {
    return this.service.createLegacySession(
      workspaceId,
      user.id,
      user.name,
      input,
    );
  }

  @Get(":id")
  @RequirePermissions("browser.read", "browser.view")
  detail(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.detail(workspaceId, id);
  }

  @Put(":id")
  @RequirePermissions("browser.update", "browser.manage")
  update(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: UpdateBrowserDto,
  ) {
    return this.service.update(workspaceId, user.id, id, input);
  }

  @Delete(":id")
  @RequirePermissions("browser.delete", "browser.manage")
  remove(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.remove(workspaceId, user.id, id);
  }

  @Post(":id/lease")
  @RequirePermissions("browser.lease", "browser.use")
  lease(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: LeaseBrowserDto,
  ) {
    return this.service.lease(workspaceId, user.id, user.name, id, input);
  }

  @Post(":id/restart")
  @RequirePermissions("browser.restart", "browser.manage")
  restart(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.restart(workspaceId, user.id, id);
  }

  @Post(":id/release")
  @RequirePermissions("browser.release", "browser.manage")
  release(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.release(workspaceId, user.id, id);
  }

  @Get(":id/health")
  @RequirePermissions("browser.read", "browser.view")
  health(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.health(workspaceId, id);
  }

  @Get(":id/metrics")
  @RequirePermissions("browser.read", "browser.view")
  metrics(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.metrics(workspaceId, id);
  }

  @Get(":id/sessions")
  @RequirePermissions("browser.read", "browser.view")
  sessions(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.sessions(workspaceId, id);
  }
}
