import { Body, Controller, Delete, Get, Param, Post, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/request-context";
import { CreateInvestigationDto } from "./dto/create-investigation.dto";
import { CreateEvidenceDto } from "./dto/evidence.dto";
import { UpdateInvestigationDto } from "./dto/update-investigation.dto";
import { InvestigationService } from "./investigation.service";

@ApiTags("investigations")
@ApiBearerAuth()
@Controller("investigations")
export class InvestigationController {
  constructor(private readonly service: InvestigationService) {}

  @Get()
  @RequirePermissions(
    "investigation.read",
    "investigation.view",
    "investigation.read.completed",
    "investigation.view.completed",
  )
  list(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.overview(workspaceId, user);
  }

  @Get(":id")
  @RequirePermissions(
    "investigation.read",
    "investigation.view",
    "investigation.read.completed",
    "investigation.view.completed",
  )
  detail(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.detail(workspaceId, id, user);
  }

  @Post()
  @RequirePermissions("investigation.create")
  create(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateInvestigationDto,
  ) {
    return this.service.create(workspaceId, user.id, input);
  }

  @Put(":id")
  @RequirePermissions("investigation.update", "investigation.edit")
  update(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: UpdateInvestigationDto,
  ) {
    return this.service.update(workspaceId, user.id, id, input);
  }

  @Post(":id/ready")
  @RequirePermissions("investigation.update", "investigation.edit")
  ready(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.ready(workspaceId, user.id, id);
  }

  @Post(":id/start")
  @RequirePermissions("investigation.start", "investigation.run")
  start(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.start(workspaceId, user.id, id);
  }

  @Post(":id/run")
  @RequirePermissions("investigation.start", "investigation.run")
  run(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.run(workspaceId, user.id, id);
  }

  @Post(":id/pause")
  @RequirePermissions("investigation.pause")
  pause(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.pause(workspaceId, user.id, id);
  }

  @Post(":id/resume")
  @RequirePermissions("investigation.resume")
  resume(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.resume(workspaceId, user.id, id);
  }

  @Post(":id/cancel")
  @RequirePermissions("investigation.cancel", "investigation.stop")
  cancel(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.cancel(workspaceId, user.id, id);
  }

  @Post(":id/stop")
  @RequirePermissions("investigation.cancel", "investigation.stop")
  stop(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.cancel(workspaceId, user.id, id);
  }

  @Get(":id/timeline")
  @RequirePermissions("timeline.read", "investigation.read", "investigation.view")
  timeline(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.timeline(workspaceId, id);
  }

  @Get(":id/evidence")
  @RequirePermissions("evidence.read", "investigation.read", "investigation.view")
  evidence(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.evidence(workspaceId, id);
  }

  @Post(":id/evidence")
  @RequirePermissions("evidence.create")
  addEvidence(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: CreateEvidenceDto,
  ) {
    return this.service.addEvidence(workspaceId, user.id, id, input);
  }

  @Get(":id/reports")
  @RequirePermissions("report.read", "report.view")
  reports(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.reports(workspaceId, id);
  }

  @Delete(":id")
  @RequirePermissions("investigation.delete")
  remove(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.delete(workspaceId, user.id, id);
  }
}
