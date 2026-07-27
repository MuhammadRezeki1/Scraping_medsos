import { Body, Controller, Delete, Get, Param, Post, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/request-context";
import {
  CreateRuntimeDto,
  RuntimeHeartbeatDto,
  UpdateRuntimeDto,
} from "./dto/runtime.dto";
import { RuntimeService } from "./runtime.service";

@ApiTags("runtime")
@ApiBearerAuth()
@Controller("runtime")
export class RuntimeController {
  constructor(private readonly service: RuntimeService) {}

  @Get()
  @RequirePermissions("runtime.read", "runtime.view")
  list(@CurrentWorkspace() workspaceId: string) {
    return this.service.overview(workspaceId);
  }

  @Get(":id")
  @RequirePermissions("runtime.read", "runtime.view")
  detail(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.detail(workspaceId, id);
  }

  @Post()
  @RequirePermissions("runtime.manage", "runtime.configure")
  create(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateRuntimeDto,
  ) {
    return this.service.create(workspaceId, user.id, input);
  }

  @Put(":id")
  @RequirePermissions("runtime.manage", "runtime.configure")
  update(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: UpdateRuntimeDto,
  ) {
    return this.service.update(workspaceId, user.id, id, input);
  }

  @Delete(":id")
  @RequirePermissions("runtime.manage")
  remove(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.remove(workspaceId, user.id, id);
  }

  @Post(":id/start")
  @RequirePermissions("runtime.start")
  start(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.start(workspaceId, user, id);
  }

  @Post(":id/stop")
  @RequirePermissions("runtime.stop")
  stop(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.stop(workspaceId, user, id);
  }

  @Post(":id/restart")
  @RequirePermissions("runtime.restart", "runtime.restart.own")
  restart(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.restart(workspaceId, user, id);
  }

  @Post(":id/heartbeat")
  @RequirePermissions("runtime.manage")
  heartbeat(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
    @Body() input: RuntimeHeartbeatDto,
  ) {
    return this.service.heartbeat(workspaceId, id, input);
  }

  @Get(":id/health")
  @RequirePermissions("runtime.read", "runtime.view")
  health(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.health(workspaceId, id);
  }

  @Get(":id/metrics")
  @RequirePermissions("runtime.read", "runtime.view")
  metrics(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.metrics(workspaceId, id);
  }

  @Get(":id/jobs")
  @RequirePermissions("runtime.read", "runtime.view")
  jobs(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.jobs(workspaceId, id);
  }

  @Get(":id/logs")
  @RequirePermissions("runtime.read", "runtime.view")
  logs(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.logs(workspaceId, id);
  }
}
