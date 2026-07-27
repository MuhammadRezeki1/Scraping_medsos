import { Body, Controller, Delete, Get, Param, Post, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/request-context";
import { AlertService } from "./alert.service";
import {
  CreateAlertRuleDto,
  ResolveAlertDto,
  UpdateAlertRuleDto,
} from "./dto/alert.dto";

@ApiTags("alerts")
@ApiBearerAuth()
@Controller("alerts")
export class AlertController {
  constructor(private readonly service: AlertService) {}

  @Get()
  @RequirePermissions("alert.read")
  list(@CurrentWorkspace() workspaceId: string) {
    return this.service.list(workspaceId);
  }

  @Get("rules")
  @RequirePermissions("alert.read", "alert.rule.manage")
  rules(@CurrentWorkspace() workspaceId: string) {
    return this.service.rules(workspaceId);
  }

  @Post("rules")
  @RequirePermissions("alert.rule.manage")
  createRule(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateAlertRuleDto,
  ) {
    return this.service.createRule(workspaceId, user.id, input);
  }

  @Put("rules/:id")
  @RequirePermissions("alert.rule.manage")
  updateRule(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: UpdateAlertRuleDto,
  ) {
    return this.service.updateRule(workspaceId, user.id, id, input);
  }

  @Delete("rules/:id")
  @RequirePermissions("alert.rule.manage")
  deleteRule(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.deleteRule(workspaceId, user.id, id);
  }

  @Get(":id")
  @RequirePermissions("alert.read")
  detail(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.detail(workspaceId, id);
  }

  @Post(":id/acknowledge")
  @RequirePermissions("alert.acknowledge")
  acknowledge(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: ResolveAlertDto,
  ) {
    return this.service.acknowledge(workspaceId, user.id, id, input);
  }

  @Post(":id/resolve")
  @RequirePermissions("alert.resolve")
  resolve(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: ResolveAlertDto,
  ) {
    return this.service.resolve(workspaceId, user.id, id, input);
  }
}
