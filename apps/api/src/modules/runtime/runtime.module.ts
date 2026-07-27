import { Module } from "@nestjs/common";
import { RuntimeController } from "./runtime.controller";
import { RuntimeRepository } from "./runtime.repository";
import { RuntimeService } from "./runtime.service";

@Module({
  controllers: [RuntimeController],
  providers: [RuntimeRepository, RuntimeService],
})
export class RuntimeModule {}
