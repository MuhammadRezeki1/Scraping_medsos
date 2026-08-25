import { Body, Controller, Delete, Get, Param, Post, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/request-context";
import {
  CreatePermissionDto,
  CreateRoleDto,
  CreateUserDto,
  UpdatePermissionDto,
  UpdateRoleDto,
  UpdateRolePermissionsDto,
  UpdateSystemSettingsDto,
  UpdateUserDto,
  CreateAiRouteDto,
  ActivateAiRouteComboDto,
  UpdateAiRouteDto,
} from "./dto/settings.dto";
import { SettingsService } from "./settings.service";
import { AiRoutingService } from "./ai-routing.service";

@ApiTags("settings")
@ApiBearerAuth()
@Controller()
export class SettingsController {
  constructor(
    private readonly service: SettingsService,
    private readonly aiRouting: AiRoutingService,
  ) {}

  @Get("ai-routing")
  @RequirePermissions("system.manage", "settings.full")
  aiRoutes() {
    return this.aiRouting.list();
  }

  @Post("ai-routing")
  @RequirePermissions("system.manage", "settings.full")
  createAiRoute(@Body() input: CreateAiRouteDto) {
    return this.aiRouting.create(input);
  }

  @Put("ai-routing/:id")
  @RequirePermissions("system.manage", "settings.full")
  updateAiRoute(@Param("id") id: string, @Body() input: UpdateAiRouteDto) {
    return this.aiRouting.update(id, input);
  }

  @Delete("ai-routing/:id")
  @RequirePermissions("system.manage", "settings.full")
  deleteAiRoute(@Param("id") id: string) {
    return this.aiRouting.remove(id);
  }

  @Post("ai-routing/:id/test")
  @RequirePermissions("system.manage", "settings.full")
  testAiRoute(@Param("id") id: string) {
    return this.aiRouting.test(id);
  }

  @Post("ai-routing/:id/activate")
  @RequirePermissions("system.manage", "settings.full")
  activateAiRouteCombo(@Param("id") id: string, @Body() input: ActivateAiRouteComboDto) {
    return this.aiRouting.activate(id, input.combo);
  }

  @Post("ai-routing/:id/test-all")
  @RequirePermissions("system.manage", "settings.full")
  testAllAiRouteCombos(@Param("id") id: string) {
    return this.aiRouting.testAll(id);
  }

  @Post("ai-routing/:id/discover")
  @RequirePermissions("system.manage", "settings.full")
  discoverAiRouteCombos(@Param("id") id: string) {
    return this.aiRouting.discover(id);
  }

  @Get("settings")
  @RequirePermissions(
    "settings.full",
    "settings.personal",
    "settings.organization.view",
    "profile.view",
  )
  overview(@CurrentWorkspace() workspaceId: string) {
    return this.service.overview(workspaceId);
  }

  @Get("users")
  @RequirePermissions("user.manage")
  users(@CurrentWorkspace() workspaceId: string) {
    return this.service.listUsers(workspaceId);
  }

  @Post("users")
  @RequirePermissions("user.manage")
  createUser(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() input: CreateUserDto,
  ) {
    return this.service.createUser(workspaceId, actor.id, input);
  }

  @Put("users/:id")
  @RequirePermissions("user.manage")
  updateUser(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: UpdateUserDto,
  ) {
    return this.service.updateUser(workspaceId, actor.id, id, input);
  }

  @Delete("users/:id")
  @RequirePermissions("user.manage")
  deleteUser(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.deleteUser(workspaceId, actor.id, id);
  }

  @Get("roles")
  @RequirePermissions("role.manage", "workspace.read")
  roles() {
    return this.service.listRoles();
  }

  @Post("roles")
  @RequirePermissions("role.manage")
  createRole(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() input: CreateRoleDto,
  ) {
    return this.service.createRole(workspaceId, actor.id, input);
  }

  @Put("roles/:id")
  @RequirePermissions("role.manage")
  updateRoleDefinition(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: UpdateRoleDto,
  ) {
    return this.service.updateRole(workspaceId, actor.id, id, input);
  }

  @Delete("roles/:id")
  @RequirePermissions("role.manage")
  deleteRole(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.deleteRole(workspaceId, actor.id, id);
  }

  @Put("roles/:id/permissions")
  @RequirePermissions("role.manage")
  updateRole(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: UpdateRolePermissionsDto,
  ) {
    return this.service.updateRolePermissions(workspaceId, actor.id, id, input);
  }

  @Get("permissions")
  @RequirePermissions("permission.manage", "role.manage")
  permissions() {
    return this.service.listPermissions();
  }

  @Post("permissions")
  @RequirePermissions("permission.manage")
  createPermission(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() input: CreatePermissionDto,
  ) {
    return this.service.createPermission(workspaceId, actor.id, input);
  }

  @Put("permissions/:id")
  @RequirePermissions("permission.manage")
  updatePermission(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: UpdatePermissionDto,
  ) {
    return this.service.updatePermission(workspaceId, actor.id, id, input);
  }

  @Delete("permissions/:id")
  @RequirePermissions("permission.manage")
  deletePermission(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.deletePermission(workspaceId, actor.id, id);
  }

  @Get("system/settings")
  @RequirePermissions("system.manage", "settings.full")
  systemSettings(@CurrentWorkspace() workspaceId: string) {
    return this.service.systemSettings(workspaceId);
  }

  @Put("system/settings")
  @RequirePermissions("system.manage", "settings.full")
  updateSystemSettings(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() input: UpdateSystemSettingsDto,
  ) {
    return this.service.updateSystemSettings(workspaceId, actor.id, input);
  }
}
