import { Module } from "@nestjs/common";
import { AdaptiveReliabilityController } from "./adaptive-reliability.controller";
import { AdaptiveReliabilityService } from "./adaptive-reliability.service";

@Module({
  controllers: [AdaptiveReliabilityController],
  providers: [AdaptiveReliabilityService],
  exports: [AdaptiveReliabilityService],
})
export class AdaptiveReliabilityModule {}
