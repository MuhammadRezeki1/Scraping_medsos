import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { join } from "node:path";
import { ENGINE_CLIENT } from "./application/ports/engine-client.port";
import { ENGINE_REGISTRY } from "./application/ports/engine-registry.port";
import { EngineOrchestratorService } from "./application/services/engine-orchestrator.service";
import { HttpEngineClient } from "./infrastructure/http/http-engine.client";
import { EnvironmentEngineRegistry } from "./infrastructure/registry/environment-engine.registry";
import { EngineController } from "./presentation/http/engine.controller";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [
        join(__dirname, "../../../.env"),
        join(__dirname, "../.env"),
        "../../.env",
        ".env",
      ],
    }),
  ],
  controllers: [EngineController],
  providers: [
    EngineOrchestratorService,
    { provide: ENGINE_CLIENT, useClass: HttpEngineClient },
    { provide: ENGINE_REGISTRY, useClass: EnvironmentEngineRegistry },
  ],
})
export class EngineModule {}
