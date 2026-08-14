import { Module } from "@nestjs/common";
import { ThumbnailCacheService } from "./thumbnail-cache.service";
import { ThumbnailController } from "./thumbnail.controller";

@Module({
  controllers: [ThumbnailController],
  providers: [ThumbnailCacheService],
  exports: [ThumbnailCacheService],
})
export class MediaModule {}
