import { Module } from "@nestjs/common";
import { EngineModule } from "../engine/engine.module";
import { MediaModule } from "../media/media.module";
import { ReportModule } from "../report/report.module";
import { DatasetCollectorService } from "./dataset-collector.service";
import { DatasetController } from "./dataset.controller";
import { DatasetReadCacheService } from "./dataset-read-cache.service";
import { DatasetService } from "./dataset.service";

@Module({
  imports: [EngineModule, MediaModule, ReportModule],
  controllers: [DatasetController],
  providers: [DatasetService, DatasetCollectorService, DatasetReadCacheService],
  exports: [DatasetService],
})
export class DatasetModule {}
