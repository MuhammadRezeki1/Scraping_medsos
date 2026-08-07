import { Module } from "@nestjs/common";
import { EngineModule } from "../engine/engine.module";
import { ReportAiService } from "./report-ai.service";
import { ReportAiJobProcessor } from "./report-ai-job.processor";
import { ReportAiJobService } from "./report-ai-job.service";
import { ReportAiQueueService } from "./report-ai-queue.service";
import { ReportController } from "./report.controller";
import { ReportRepository } from "./report.repository";
import { ReportService } from "./report.service";
import { ReportKeywordRecommendationService } from "./report-keyword-recommendation.service";
import { SettingsModule } from "../settings/settings.module";

@Module({
  imports: [EngineModule, SettingsModule],
  controllers: [ReportController],
  providers: [
    ReportAiService,
    ReportAiJobProcessor,
    ReportAiJobService,
    ReportAiQueueService,
    ReportRepository,
    ReportService,
    ReportKeywordRecommendationService,
  ],
  exports: [ReportService, ReportAiService],
})
export class ReportModule {}
