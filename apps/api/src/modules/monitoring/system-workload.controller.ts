import { Body, Controller, Get, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/request-context";
import {
  QueueControlDto,
  SystemWorkloadQueryDto,
  UpdateWorkloadPolicyDto,
} from "./dto/system-workload.dto";
import { SystemWorkloadService } from "./system-workload.service";

@ApiTags("system-workload")
@ApiBearerAuth()
@Controller("system-workload")
@RequirePermissions("system.manage")
export class SystemWorkloadController {
  constructor(private readonly service: SystemWorkloadService) {}

  @Get()
  dashboard(@CurrentWorkspace() workspaceId: string, @Query() query: SystemWorkloadQueryDto) {
    return this.service.dashboard(workspaceId, query.period ?? "1h");
  }

  @Put("policy")
  updatePolicy(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: UpdateWorkloadPolicyDto,
  ) {
    return this.service.updatePolicy(workspaceId, user.id, input);
  }

  @Post("queue/pause")
  pause(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: QueueControlDto,
  ) {
    return this.service.setPaused(workspaceId, user.id, true, input.confirm);
  }

  @Post("queue/resume")
  resume(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: QueueControlDto,
  ) {
    return this.service.setPaused(workspaceId, user.id, false, input.confirm);
  }
}
