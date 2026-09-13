import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { AdaptiveReliabilityModule } from "../adaptive-reliability/adaptive-reliability.module";
import { EngineModule } from "../engine/engine.module";
import { MediaModule } from "../media/media.module";
import { ReportModule } from "../report/report.module";
import { DatasetModule } from "../dataset/dataset.module";
import { QueueInfrastructureService } from "./queue-infrastructure.service";
import { IpoleksosbudhankamScheduleService } from "./ipoleksosbudhankam-schedule.service";
import { SchedulerClockService } from "./scheduler-clock.service";
import { SchedulerController } from "./scheduler.controller";
import { SchedulerJobProcessor } from "./scheduler-job.processor";
import { SchedulerRepository } from "./scheduler.repository";
import { SchedulerReadCacheService } from "./scheduler-read-cache.service";
import { SchedulerService } from "./scheduler.service";

@Module({
  imports: [
    AuditModule,
    AdaptiveReliabilityModule,
    DatasetModule,
    EngineModule,
    MediaModule,
    ReportModule,
  ],
  controllers: [SchedulerController],
  providers: [
    SchedulerRepository,
    SchedulerReadCacheService,
    SchedulerService,
    SchedulerJobProcessor,
    SchedulerClockService,
    QueueInfrastructureService,
    IpoleksosbudhankamScheduleService,
  ],
  exports: [QueueInfrastructureService],
})
export class SchedulerModule {}
