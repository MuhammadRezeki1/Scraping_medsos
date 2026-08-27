import { Body, Controller, Get, Param, Post } from "@nestjs/common";
import { ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import type { EngineSessionClearRequest, EngineSessionUpdateRequest } from "@sios/engine-contracts";
import { EngineOrchestratorService } from "../../application/services/engine-orchestrator.service";
import { CrawlEngineDto } from "./dto/crawl-engine.dto";

@ApiTags("engines")
@Controller("engines")
export class EngineController {
  constructor(private readonly orchestrator: EngineOrchestratorService) {}

  @Get()
  @ApiOperation({ summary: "List registered engine integrations" })
  list() {
    return this.orchestrator.list();
  }

  @Post(":platform/crawl")
  @ApiOperation({ summary: "Start a crawl using the canonical SIOS contract" })
  @ApiParam({
    name: "platform",
    enum: ["twitter", "instagram", "tiktok", "news"],
  })
  crawl(@Param("platform") platform: string, @Body() request: CrawlEngineDto) {
    return this.orchestrator.crawl(platform, request);
  }

  @Get(":platform/actors")
  @ApiOperation({ summary: "List supported actors and their input parameters" })
  listActors(@Param("platform") platform: string) {
    return this.orchestrator.listActors(platform);
  }

  @Get(":platform/status/:jobId")
  @ApiOperation({ summary: "Read a crawl job status" })
  getStatus(@Param("platform") platform: string, @Param("jobId") jobId: string) {
    return this.orchestrator.getStatus(platform, jobId);
  }

  @Get(":platform/result/:jobId")
  @ApiOperation({ summary: "Read a completed crawl job result" })
  getResult(@Param("platform") platform: string, @Param("jobId") jobId: string) {
    return this.orchestrator.getResult(platform, jobId);
  }

  @Get(":platform/health")
  @ApiOperation({ summary: "Check an engine health endpoint" })
  getHealth(@Param("platform") platform: string) {
    return this.orchestrator.getHealth(platform);
  }

  @Get(":platform/session")
  @ApiOperation({ summary: "Check platform session readiness" })
  getSessionStatus(@Param("platform") platform: string) {
    return this.orchestrator.getSessionStatus(platform);
  }

  @Post(":platform/session")
  @ApiOperation({ summary: "Update platform session material" })
  updateSession(@Param("platform") platform: string, @Body() request: EngineSessionUpdateRequest) {
    return this.orchestrator.updateSession(platform, request);
  }

  @Post(":platform/session/clear")
  @ApiOperation({ summary: "Clear platform session material" })
  clearSession(@Param("platform") platform: string, @Body() request?: EngineSessionClearRequest) {
    return this.orchestrator.clearSession(platform, request);
  }

  @Post(":platform/cancel/:jobId")
  @ApiOperation({ summary: "Cancel a crawl job when supported by the engine" })
  cancel(@Param("platform") platform: string, @Param("jobId") jobId: string) {
    return this.orchestrator.cancel(platform, jobId);
  }
}
