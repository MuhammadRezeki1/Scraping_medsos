import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { AlertModule } from "../alert/alert.module";
import { EngineAccessController } from "./engine-access.controller";
import { EngineAccessService } from "./engine-access.service";
import { EngineController } from "./engine.controller";
import { EngineDatasetIngestionService } from "./engine-dataset-ingestion.service";
import { EngineJobProcessor } from "./engine-job.processor";
import { EngineOrchestratorClient } from "./engine-orchestrator.client";
import { EngineQueueService } from "./engine-queue.service";
import { EngineRepository } from "./engine.repository";
import { EngineRuntimeService } from "./engine-runtime.service";
import { EngineService } from "./engine.service";

@Module({
  imports: [AuditModule, AlertModule],
  controllers: [EngineController, EngineAccessController],
  providers: [
    EngineRepository,
    EngineRuntimeService,
    EngineService,
    EngineAccessService,
    EngineOrchestratorClient,
    EngineJobProcessor,
    EngineQueueService,
    EngineDatasetIngestionService,
  ],
  exports: [EngineService],
})
export class EngineModule {}
