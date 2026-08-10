import { Module } from "@nestjs/common";
import { EngineModule } from "../engine/engine.module";
import { SchedulerModule } from "../scheduler/scheduler.module";
import { MonitoringController } from "./monitoring.controller";
import { MonitoringRepository } from "./monitoring.repository";
import { MonitoringService } from "./monitoring.service";
import { SystemWorkloadController } from "./system-workload.controller";
import { SystemWorkloadService } from "./system-workload.service";

@Module({
  imports: [EngineModule, SchedulerModule],
  controllers: [MonitoringController, SystemWorkloadController],
  providers: [MonitoringRepository, MonitoringService, SystemWorkloadService],
  exports: [MonitoringService],
})
export class MonitoringModule {}
