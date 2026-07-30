import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { EngineModule } from "../engine/engine.module";
import { ReportModule } from "../report/report.module";
import { QueueInfrastructureService } from "./queue-infrastructure.service";
import { IpoleksosbudhankamScheduleService } from "./ipoleksosbudhankam-schedule.service";
import { SchedulerClockService } from "./scheduler-clock.service";
import { SchedulerController } from "./scheduler.controller";
import { SchedulerJobProcessor } from "./scheduler-job.processor";
import { SchedulerRepository } from "./scheduler.repository";
import { SchedulerService } from "./scheduler.service";

@Module({
  imports: [AuditModule, EngineModule, ReportModule],
  controllers: [SchedulerController],
  providers: [
    SchedulerRepository,
    SchedulerService,
    SchedulerJobProcessor,
    SchedulerClockService,
    QueueInfrastructureService,
    IpoleksosbudhankamScheduleService,
  ],
})
export class SchedulerModule {}
