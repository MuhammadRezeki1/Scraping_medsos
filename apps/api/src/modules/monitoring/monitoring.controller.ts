import { Controller, Get, Param, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import {
  ScrapingAnalysisQueryDto,
  ScrapingRunsQueryDto,
} from "./dto/scraping-monitoring.dto";
import { MonitoringService } from "./monitoring.service";

@ApiTags("monitoring")
@ApiBearerAuth()
@Controller("monitoring")
@RequirePermissions("monitoring.read", "system.monitor")
export class MonitoringController {
  constructor(private readonly service: MonitoringService) {}

  @Get("dashboard")
  dashboard(@CurrentWorkspace() workspaceId: string) {
    return this.service.dashboard(workspaceId);
  }

  @Get("scraping-runs")
  scrapingRuns(
    @CurrentWorkspace() workspaceId: string,
    @Query() query: ScrapingRunsQueryDto,
  ) {
    return this.service.scrapingRuns(workspaceId, query);
  }

  @Get("scraping-analysis")
  scrapingAnalysis(
    @CurrentWorkspace() workspaceId: string,
    @Query() query: ScrapingAnalysisQueryDto,
  ) {
    return this.service.scrapingAnalysis(workspaceId, query);
  }

  @Get("scraping-runs/:id")
  scrapingRun(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
  ) {
    return this.service.scrapingRun(workspaceId, id);
  }

  @Get("health")
  health(@CurrentWorkspace() workspaceId: string) {
    return this.service.health(workspaceId);
  }

  @Get("metrics")
  metrics(@CurrentWorkspace() workspaceId: string) {
    return this.service.metrics(workspaceId);
  }

  @Get("incidents")
  incidents(@CurrentWorkspace() workspaceId: string) {
    return this.service.incidents(workspaceId);
  }

  @Get("services")
  services(@CurrentWorkspace() workspaceId: string) {
    return this.service.services(workspaceId);
  }

  @Get("runtime")
  runtime(@CurrentWorkspace() workspaceId: string) {
    return this.service.runtimes(workspaceId);
  }

  @Get("browser")
  browser(@CurrentWorkspace() workspaceId: string) {
    return this.service.browsers(workspaceId);
  }

  @Get("engine")
  engine(@CurrentWorkspace() workspaceId: string) {
    return this.service.engines(workspaceId);
  }

  @Get("database")
  database() {
    return this.service.database();
  }
}
