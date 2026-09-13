import { Body, Controller, Delete, Get, Param, Post, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/request-context";
import { CreateSchedulerDto, UpdateSchedulerDto } from "./dto/scheduler.dto";
import { SchedulerService } from "./scheduler.service";

@ApiTags("schedulers")
@ApiBearerAuth()
@Controller("schedulers")
export class SchedulerController {
  constructor(private readonly service: SchedulerService) {}

  @Get()
  @RequirePermissions("scheduler.read")
  list(@CurrentWorkspace() workspaceId: string) {
    return this.service.list(workspaceId);
  }

  @Get(":id")
  @RequirePermissions("scheduler.read")
  detail(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.detail(workspaceId, id, { includeDeleted: true });
  }

  @Post()
  @RequirePermissions("scheduler.create", "scheduler.manage")
  create(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateSchedulerDto,
  ) {
    return this.service.create(workspaceId, user.id, input);
  }

  @Put(":id")
  @RequirePermissions("scheduler.update", "scheduler.manage")
  update(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: UpdateSchedulerDto,
  ) {
    return this.service.update(workspaceId, user.id, id, input);
  }

  @Delete(":id")
  @RequirePermissions("scheduler.delete", "scheduler.manage")
  remove(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.remove(workspaceId, user.id, id);
  }

  @Post(":id/pause")
  @RequirePermissions("scheduler.pause", "scheduler.manage")
  pause(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.pause(workspaceId, user.id, id);
  }

  @Post(":id/resume")
  @RequirePermissions("scheduler.resume", "scheduler.manage")
  resume(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.resume(workspaceId, user.id, id);
  }

  @Post(":id/run")
  @RequirePermissions("scheduler.run")
  run(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.run(workspaceId, user.id, id, true);
  }

  @Post(":id/refresh")
  @RequirePermissions("scheduler.run")
  refresh(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.refresh(workspaceId, user.id, id);
  }

  @Post(":id/stop")
  @RequirePermissions("scheduler.pause", "scheduler.manage")
  stop(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.stop(workspaceId, user.id, id);
  }

  @Get(":id/history")
  @RequirePermissions("scheduler.read")
  history(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.history(workspaceId, id);
  }

  @Get(":id/executions")
  @RequirePermissions("scheduler.read")
  executions(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.executions(workspaceId, id);
  }

  @Get(":id/executions/:executionId")
  @RequirePermissions("scheduler.read")
  executionDetail(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
    @Param("executionId") executionId: string,
  ) {
    return this.service.executionDetail(workspaceId, id, executionId);
  }

  @Get(":id/executions/:executionId/status")
  @RequirePermissions("scheduler.read")
  executionStatus(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
    @Param("executionId") executionId: string,
  ) {
    return this.service.executionStatus(workspaceId, id, executionId);
  }

  @Delete(":id/executions/:executionId")
  @RequirePermissions("scheduler.delete", "scheduler.manage")
  removeExecution(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Param("executionId") executionId: string,
  ) {
    return this.service.removeExecution(workspaceId, user.id, id, executionId);
  }

  @Post(":id/executions/:executionId/reanalyze")
  @RequirePermissions("scheduler.run")
  reanalyzeExecution(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Param("executionId") executionId: string,
  ) {
    return this.service.reanalyzeExecution(workspaceId, user.id, id, executionId);
  }

  @Post(":id/executions/:executionId/reanalysis-jobs")
  @RequirePermissions("scheduler.run")
  startReanalysis(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Param("executionId") executionId: string,
  ) {
    return this.service.startReanalysis(workspaceId, user.id, id, executionId);
  }

  @Get(":id/executions/:executionId/reanalysis-jobs/:jobId")
  @RequirePermissions("scheduler.read", "scheduler.run")
  reanalysisStatus(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
    @Param("executionId") executionId: string,
    @Param("jobId") jobId: string,
  ) {
    return this.service.reanalysisStatus(workspaceId, id, executionId, jobId);
  }

  @Get(":id/queue")
  @RequirePermissions("scheduler.read")
  queue(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.queue(workspaceId, id);
  }

  @Get(":id/metrics")
  @RequirePermissions("scheduler.read")
  metrics(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.metrics(workspaceId, id);
  }
}
