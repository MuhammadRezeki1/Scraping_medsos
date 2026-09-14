import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/request-context";
import { DatasetService } from "./dataset.service";
import {
  CreateDatasetKeywordDto,
  CreateDatasetAnalysisDto,
  DatasetPostsQueryDto,
  RunDatasetAnalysisStepDto,
  ScrapeDatasetCommentsDto,
  UpdateDatasetKeywordDto,
} from "./dto/dataset.dto";

@ApiTags("dataset")
@ApiBearerAuth()
@Controller("dataset")
@RequirePermissions("monitoring.read", "system.monitor")
export class DatasetController {
  constructor(private readonly service: DatasetService) {}

  @Get("overview")
  overview(@CurrentWorkspace() workspaceId: string) {
    return this.service.overview(workspaceId);
  }

  @Get("topics")
  topics(@CurrentWorkspace() workspaceId: string) {
    return this.service.topics(workspaceId);
  }

  @Get("keywords")
  keywords(
    @CurrentWorkspace() workspaceId: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Query("scope") scope?: string,
  ) {
    return this.service.keywords(workspaceId, {
      ...(page ? { page: Number(page) } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
      ...(scope === "priority" ? { scope } : {}),
    });
  }

  @Get("keywords/:id/export")
  @RequirePermissions("data.export", "report.export", "system.manage")
  exportKeyword(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
    @Query() query: DatasetPostsQueryDto,
  ) {
    return this.service.exportDataset(workspaceId, { ...query, keywordId: id, range: "all" });
  }

  @Post("keywords/run-all")
  @RequirePermissions("engine.execute", "system.manage")
  async runAllKeywords(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const result = await this.service.runAllKeywords(workspaceId, user.id);
    await this.service.invalidateReadCache(workspaceId);
    return result;
  }

  @Post("keywords")
  @RequirePermissions("system.manage")
  async createKeyword(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateDatasetKeywordDto,
  ) {
    const result = await this.service.createKeyword(workspaceId, user.id, input);
    await this.service.invalidateReadCache(workspaceId);
    return result;
  }

  @Post("keywords/run-priority")
  @RequirePermissions("engine.execute", "system.manage")
  async runPriorityKeywords(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const result = await this.service.runPriorityKeywords(workspaceId, user.id);
    await this.service.invalidateReadCache(workspaceId);
    return result;
  }

  @Post("keywords/stop")
  @RequirePermissions("operational.control", "system.manage")
  async stopCollector(@CurrentWorkspace() workspaceId: string) {
    const result = await this.service.stopCollector(workspaceId);
    await this.service.invalidateReadCache(workspaceId);
    return result;
  }

  @Patch("keywords/:id")
  @RequirePermissions("system.manage")
  async updateKeyword(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: UpdateDatasetKeywordDto,
  ) {
    const result = await this.service.updateKeyword(workspaceId, id, input, user.id);
    await this.service.invalidateReadCache(workspaceId);
    return result;
  }

  @Delete("keywords/:id")
  @RequirePermissions("system.manage")
  async deleteKeyword(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    const result = await this.service.deleteKeyword(workspaceId, user.id, id);
    await this.service.invalidateReadCache(workspaceId);
    return result;
  }

  @Post("keywords/:id/run")
  @RequirePermissions("engine.execute", "system.manage")
  async runKeyword(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    const result = await this.service.startKeyword(workspaceId, user.id, id);
    await this.service.invalidateReadCache(workspaceId);
    return result;
  }

  @Post("keywords/:id/pause")
  @RequirePermissions("operational.control", "system.manage")
  async pauseKeyword(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    const result = await this.service.pauseKeyword(workspaceId, user.id, id);
    await this.service.invalidateReadCache(workspaceId);
    return result;
  }

  @Post("keywords/:id/resume")
  @RequirePermissions("operational.control", "engine.execute", "system.manage")
  async resumeKeyword(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    const result = await this.service.resumeKeyword(workspaceId, user.id, id);
    await this.service.invalidateReadCache(workspaceId);
    return result;
  }

  @Post("topics/:id/expand")
  @RequirePermissions("engine.execute", "system.manage")
  expandTopic(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.expandTopic(workspaceId, id);
  }

  @Get("posts")
  posts(@CurrentWorkspace() workspaceId: string, @Query() query: DatasetPostsQueryDto) {
    return this.service.posts(workspaceId, query);
  }

  @Get("comments")
  commentsList(@CurrentWorkspace() workspaceId: string, @Query() query: DatasetPostsQueryDto) {
    return this.service.commentsList(workspaceId, query);
  }

  @Get("export")
  @RequirePermissions("data.export", "report.export", "system.manage")
  exportDataset(@CurrentWorkspace() workspaceId: string, @Query() query: DatasetPostsQueryDto) {
    return this.service.exportDataset(workspaceId, query);
  }

  @Get("saved-posts/overview")
  savedPostsOverview(@CurrentWorkspace() workspaceId: string) {
    return this.service.savedPostsOverview(workspaceId);
  }

  @Get("posts/:id")
  post(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.post(workspaceId, id);
  }

  @Post("posts/:id/permanent")
  @RequirePermissions("engine.execute", "system.manage")
  permanent(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
    @Body("permanent") permanent: boolean,
  ) {
    return this.service.setPermanent(workspaceId, id, permanent !== false);
  }

  @Delete("posts/:id")
  @RequirePermissions("system.manage")
  removePost(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.archivePost(workspaceId, id);
  }

  @Get("posts/:id/analysis")
  postAnalysis(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.postAnalysis(workspaceId, id);
  }

  @Post("posts/:id/analysis")
  @RequirePermissions("report.generate", "investigation.analyze", "system.manage")
  createPostAnalysis(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body("restart") restart?: boolean,
  ) {
    return this.service.createPostAnalysis(workspaceId, user.id, id, restart === true);
  }

  @Get("analyses")
  analyses(@CurrentWorkspace() workspaceId: string) {
    return this.service.analyses(workspaceId);
  }

  @Post("analyses")
  @RequirePermissions("report.generate", "investigation.analyze", "system.manage")
  createAnalysis(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateDatasetAnalysisDto,
  ) {
    return this.service.createAnalysis(workspaceId, user.id, input);
  }

  @Get("analyses/:id")
  analysis(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.analysis(workspaceId, id);
  }

  @Post("analyses/:id/steps")
  @RequirePermissions("report.generate", "investigation.analyze", "system.manage")
  runAnalysisStep(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
    @Body() input: RunDatasetAnalysisStepDto,
  ) {
    return this.service.runAnalysisStep(workspaceId, id, input.step, input.context);
  }

  @Post("analyses/:id/step-jobs")
  @RequirePermissions("report.generate", "investigation.analyze", "system.manage")
  startAnalysisStepJob(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
    @Body() input: RunDatasetAnalysisStepDto,
  ) {
    return this.service.startAnalysisStepJob(workspaceId, id, input.step, input.context);
  }

  @Get("analyses/:id/step-jobs/:jobId")
  analysisStepJobStatus(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
    @Param("jobId") jobId: string,
  ) {
    return this.service.analysisStepJobStatus(workspaceId, id, jobId);
  }

  @Post("analyses/:id/comments")
  @RequirePermissions("report.comments.enrich", "engine.execute", "system.manage")
  comments(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: ScrapeDatasetCommentsDto,
  ) {
    return this.service.scrapeComments(workspaceId, user.id, id, input);
  }

  @Post("analyses/:id/whatsapp")
  @RequirePermissions("report.generate", "investigation.analyze", "system.manage")
  whatsapp(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.whatsappSummary(workspaceId, id);
  }
}
