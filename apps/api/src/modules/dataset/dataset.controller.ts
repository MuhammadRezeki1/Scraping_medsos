import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CurrentWorkspace } from "../../common/decorators/current-workspace.decorator";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/request-context";
import { DatasetService } from "./dataset.service";
import {
  CreateDatasetIssueDto,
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

  @Post("keywords/run-all")
  runAllKeywords(@CurrentWorkspace() workspaceId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.runAllKeywords(workspaceId, user.id);
  }

  @Post("keywords")
  @RequirePermissions("system.manage")
  createKeyword(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateDatasetKeywordDto,
  ) {
    return this.service.createKeyword(workspaceId, user.id, input);
  }

  @Post("keywords/run-priority")
  runPriorityKeywords(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.runPriorityKeywords(workspaceId, user.id);
  }

  @Post("keywords/stop")
  stopCollector(@CurrentWorkspace() workspaceId: string) {
    return this.service.stopCollector(workspaceId);
  }

  @Patch("keywords/:id")
  @RequirePermissions("system.manage")
  updateKeyword(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: UpdateDatasetKeywordDto,
  ) {
    return this.service.updateKeyword(workspaceId, id, input, user.id);
  }

  @Delete("keywords/:id")
  @RequirePermissions("system.manage")
  deleteKeyword(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.deleteKeyword(workspaceId, user.id, id);
  }

  @Post("keywords/:id/run")
  runKeyword(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.runKeyword(workspaceId, user.id, id);
  }

  @Post("topics/:id/expand")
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

  @Get("saved-posts/overview")
  savedPostsOverview(@CurrentWorkspace() workspaceId: string) {
    return this.service.savedPostsOverview(workspaceId);
  }

  @Get("posts/:id")
  post(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.post(workspaceId, id);
  }

  @Post("posts/:id/permanent")
  permanent(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
    @Body("permanent") permanent: boolean,
  ) {
    return this.service.setPermanent(workspaceId, id, permanent !== false);
  }

  @Delete("posts/:id")
  removePost(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.archivePost(workspaceId, id);
  }

  @Get("posts/:id/analysis")
  postAnalysis(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.postAnalysis(workspaceId, id);
  }

  @Post("posts/:id/analysis")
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

  @Get("issues")
  issues(
    @CurrentWorkspace() workspaceId: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
  ) {
    return this.service.issues(workspaceId, {
      ...(page ? { page: Number(page) } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
    });
  }

  @Post("issues")
  createIssue(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateDatasetIssueDto,
  ) {
    return this.service.createIssue(workspaceId, user.id, input);
  }

  @Get("issues/:id")
  issue(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.issue(workspaceId, id);
  }

  @Post("issues/:id/refresh")
  refreshIssue(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.refreshIssue(workspaceId, id);
  }

  @Delete("issues/:id")
  removeIssue(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.removeIssue(workspaceId, user.id, id);
  }

  @Post("analyses")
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
  runAnalysisStep(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
    @Body() input: RunDatasetAnalysisStepDto,
  ) {
    return this.service.runAnalysisStep(workspaceId, id, input.step, input.context);
  }

  @Post("analyses/:id/step-jobs")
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

  @Post("analyses/:id/reanalyze")
  reanalyzeIssueIntelligence(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.reanalyzeIssueIntelligence(workspaceId, id);
  }

  @Post("analyses/:id/reanalysis-jobs")
  startIssueReanalysis(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.startIssueReanalysis(workspaceId, id);
  }

  @Get("analyses/:id/reanalysis-jobs/:jobId")
  issueReanalysisStatus(
    @CurrentWorkspace() workspaceId: string,
    @Param("id") id: string,
    @Param("jobId") jobId: string,
  ) {
    return this.service.issueReanalysisStatus(workspaceId, id, jobId);
  }

  @Post("analyses/:id/comments")
  comments(
    @CurrentWorkspace() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() input: ScrapeDatasetCommentsDto,
  ) {
    return this.service.scrapeComments(workspaceId, user.id, id, input);
  }

  @Post("analyses/:id/whatsapp")
  whatsapp(@CurrentWorkspace() workspaceId: string, @Param("id") id: string) {
    return this.service.whatsappSummary(workspaceId, id);
  }
}
