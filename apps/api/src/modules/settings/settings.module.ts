import { Module } from "@nestjs/common";
import { SettingsController } from "./settings.controller";
import { SettingsRepository } from "./settings.repository";
import { SettingsService } from "./settings.service";
import { AiRoutingService } from "./ai-routing.service";

@Module({
  controllers: [SettingsController],
  providers: [SettingsRepository, SettingsService, AiRoutingService],
  exports: [AiRoutingService],
})
export class SettingsModule {}
