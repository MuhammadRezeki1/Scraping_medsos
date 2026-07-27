import { Module } from "@nestjs/common";
import { BrowserController } from "./browser.controller";
import { BrowserRepository } from "./browser.repository";
import { BrowserService } from "./browser.service";

@Module({
  controllers: [BrowserController],
  providers: [BrowserRepository, BrowserService],
})
export class BrowserModule {}
