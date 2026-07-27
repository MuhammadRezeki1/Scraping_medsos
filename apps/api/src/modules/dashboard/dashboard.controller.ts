import { Controller, Get } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import { DashboardService } from "./dashboard.service";

@ApiTags("dashboard")
@ApiBearerAuth()
@Controller("dashboard")
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get()
  @RequirePermissions("dashboard.view")
  @ApiOperation({ summary: "Read the workspace dashboard overview" })
  getDashboard(@CurrentWorkspace() workspaceId: string) {
    return this.dashboardService.overview(workspaceId);
  }

  @Get("overview")
  @RequirePermissions("dashboard.view")
  @ApiOperation({ summary: "Read the workspace dashboard overview" })
  getOverview(@CurrentWorkspace() workspaceId: string) {
    return this.dashboardService.overview(workspaceId);
  }
}
