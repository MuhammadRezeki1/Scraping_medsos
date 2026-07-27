import { Body, Controller, Delete, Get, Param, Post, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/request-context";
import {
  CreateWorkspaceDto,
  InviteWorkspaceMemberDto,
  UpdateWorkspaceDto,
} from "./dto/workspace.dto";
import { WorkspaceService } from "./workspace.service";

@ApiTags("workspaces")
@ApiBearerAuth()
@Controller("workspaces")
export class WorkspaceController {
  constructor(private readonly service: WorkspaceService) {}

  @Get()
  @RequirePermissions("workspace.read", "workspace.manage")
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.service.list(user.id);
  }

  @Get(":id")
  @RequirePermissions("workspace.read", "workspace.manage")
  detail(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string) {
    return this.service.detail(user, id);
  }

  @Post()
  @RequirePermissions("workspace.manage")
  create(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateWorkspaceDto,
  ) {
    return this.service.create(workspaceId, user, input);
  }

  @Put(":id")
  @RequirePermissions("workspace.manage")
  update(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: UpdateWorkspaceDto,
  ) {
    return this.service.update(workspaceId, user.id, id, input);
  }

  @Delete(":id")
  @RequirePermissions("workspace.manage")
  archive(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.archive(workspaceId, user.id, id);
  }

  @Post(":id/invite")
  @RequirePermissions("workspace.member.manage", "workspace.manage")
  invite(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: InviteWorkspaceMemberDto,
  ) {
    return this.service.invite(workspaceId, user.id, id, input);
  }

  @Get(":id/members")
  @RequirePermissions("workspace.read", "workspace.member.manage")
  members(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
  ) {
    return this.service.members(workspaceId, id);
  }

  @Delete(":id/members/:memberId")
  @RequirePermissions("workspace.member.manage", "workspace.manage")
  removeMember(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Param("memberId") memberId: string,
  ) {
    return this.service.removeMember(workspaceId, user.id, id, memberId);
  }
}
