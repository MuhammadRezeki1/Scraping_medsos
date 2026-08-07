import { Controller, Get, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import { AdaptiveReliabilityService } from "./adaptive-reliability.service";

@ApiTags("adaptive-reliability")
@ApiBearerAuth()
@Controller("adaptive-reliability")
export class AdaptiveReliabilityController {
  constructor(private readonly service: AdaptiveReliabilityService) {}

  @Get("dashboard")
  @RequirePermissions("scheduler.read", "system.monitor")
  dashboard(@CurrentWorkspace() workspaceId: string) {
    return this.service.dashboard(workspaceId);
  }

  @Get("platform-health")
  @RequirePermissions("scheduler.read", "system.monitor")
  platformHealth(@CurrentWorkspace() workspaceId: string) {
    return this.service.currentHealth(workspaceId);
  }

  @Post("platform-health/check")
  @RequirePermissions("system.monitor")
  async checkPlatformHealth(@CurrentWorkspace() workspaceId: string) {
    await this.service.checkAllPlatforms();
    return this.service.currentHealth(workspaceId);
  }
}
