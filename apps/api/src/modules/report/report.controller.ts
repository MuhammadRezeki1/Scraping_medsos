import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { ReportExportFormat } from "@prisma/client";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/request-context";
import {
  CreateReportDto,
  EnrichReportCommentsDto,
  ReportScrapingResultsDto,
  ReportDecisionDto,
  RecommendSearchTermsDto,
  StartReportScrapingDto,
  SummarizeReportScrapingDto,
  UpdateReportDto,
} from "./dto/report.dto";
import { ReportService } from "./report.service";
import { ReportAiJobType } from "@prisma/client";
import { ReportAiJobService } from "./report-ai-job.service";
import { ReportKeywordRecommendationService } from "./report-keyword-recommendation.service";

@ApiTags("reports")
@ApiBearerAuth()
@Controller("reports")
export class ReportController {
  constructor(
    private readonly service: ReportService,
    private readonly aiJobs: ReportAiJobService,
    private readonly keywordRecommendations: ReportKeywordRecommendationService,
  ) {}

  @Post("scraping/recommend-keywords")
  @RequirePermissions("report.create", "report.generate", "engine.execute", "engine.select")
  recommendKeywords(@Body() input: RecommendSearchTermsDto) {
    return this.keywordRecommendations.recommend(input.url);
  }

  @Get()
  @RequirePermissions("report.read", "report.view", "report.read.approved", "report.view.approved")
  list(@CurrentWorkspace() workspaceId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.overview(workspaceId, user);
  }

  @Post("scraping")
  @RequirePermissions("engine.execute", "engine.select")
  startScraping(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: StartReportScrapingDto,
  ) {
    return this.service.startScraping(workspaceId, user.id, input);
  }

  @Post("scraping/results")
  @RequirePermissions("engine.result.read", "report.read", "report.view")
  scrapingResults(
    @CurrentWorkspace() workspaceId: string,
    @Body() input: ReportScrapingResultsDto,
  ) {
    return this.service.scrapingResults(workspaceId, input);
  }

  @Post("scraping/summarize")
  @RequirePermissions("report.generate")
  summarizeScraping(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: SummarizeReportScrapingDto,
  ) {
    return this.service.summarizeScraping(workspaceId, user.id, input);
  }

  @Post("scraping/ai-jobs")
  @RequirePermissions("report.generate")
  createAnalysisJob(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: SummarizeReportScrapingDto,
  ) {
    return this.aiJobs.create(workspaceId, user.id, ReportAiJobType.ANALYSIS, input);
  }

  @Post("scraping/intelligence-jobs")
  @RequirePermissions("report.intelligence.generate")
  createIntelligenceJob(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: SummarizeReportScrapingDto,
  ) {
    return this.aiJobs.create(workspaceId, user.id, ReportAiJobType.INTELLIGENCE, input);
  }

  @Get("scraping/ai-jobs/:jobId")
  @RequirePermissions("report.generate", "report.intelligence.generate")
  aiJobStatus(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("jobId") jobId: string,
  ) {
    return this.aiJobs.status(workspaceId, user.id, jobId);
  }

  @Post("scraping/comments")
  @RequirePermissions("report.comments.enrich")
  enrichComments(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: EnrichReportCommentsDto,
  ) {
    return this.service.enrichComments(workspaceId, user.id, input);
  }

  @Post("scraping/intelligence")
  @RequirePermissions("report.intelligence.generate")
  generateIntelligence(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: SummarizeReportScrapingDto,
  ) {
    return this.service.generateIntelligence(workspaceId, user.id, input);
  }

  @Get(":id")
  @RequirePermissions("report.read", "report.view", "report.read.approved", "report.view.approved")
  detail(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.detail(workspaceId, id, user);
  }

  @Post()
  @RequirePermissions("report.create", "report.draft.create")
  create(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateReportDto,
  ) {
    return this.service.create(workspaceId, user.id, input);
  }

  @Put(":id")
  @RequirePermissions("report.update", "report.edit")
  update(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: UpdateReportDto,
  ) {
    return this.service.update(workspaceId, user.id, id, input);
  }

  @Delete(":id")
  @RequirePermissions("report.delete")
  remove(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.remove(workspaceId, user.id, id);
  }

  @Post(":id/generate")
  @RequirePermissions("report.generate")
  generate(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.generate(workspaceId, user.id, id);
  }

  @Post(":id/approve")
  @RequirePermissions("report.approve")
  approve(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: ReportDecisionDto,
  ) {
    return this.service.approve(workspaceId, user.id, id, input);
  }

  @Post(":id/publish")
  @RequirePermissions("report.publish")
  publish(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.publish(workspaceId, user.id, id);
  }

  @Post(":id/archive")
  @RequirePermissions("report.archive")
  archive(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.archive(workspaceId, user.id, id);
  }

  @Get(":id/versions")
  @RequirePermissions("report.read", "report.view")
  versions(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.versions(workspaceId, id);
  }

  @Get(":id/export/:format")
  @RequirePermissions("report.export")
  export(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Param("format") format: string,
  ) {
    const normalized = format.toUpperCase() as ReportExportFormat;
    if (!Object.values(ReportExportFormat).includes(normalized)) {
      throw new NotFoundException("Unsupported report export format");
    }
    return this.service.export(workspaceId, user.id, id, normalized);
  }
}
