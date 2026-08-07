import { Module } from "@nestjs/common";
import { EngineModule } from "../engine/engine.module";
import { ReportModule } from "../report/report.module";
import { DatasetCollectorService } from "./dataset-collector.service";
import { DatasetController } from "./dataset.controller";
import { DatasetService } from "./dataset.service";

@Module({
  imports: [EngineModule, ReportModule],
  controllers: [DatasetController],
  providers: [DatasetService, DatasetCollectorService],
  exports: [DatasetService],
})
export class DatasetModule {}
