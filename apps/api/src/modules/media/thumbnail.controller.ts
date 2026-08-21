import { Controller, Get, NotFoundException, Param, Res, StreamableFile } from "@nestjs/common";
import type { Response } from "express";
import { Public } from "../../common/decorators/public.decorator";
import { ThumbnailCacheService } from "./thumbnail-cache.service";

@Public()
@Controller("media/thumbnails")
export class ThumbnailController {
  constructor(private readonly thumbnails: ThumbnailCacheService) {}

  @Get(":filename")
  async image(@Param("filename") filename: string, @Res({ passthrough: true }) response: Response) {
    const asset = await this.thumbnails.read(filename);
    if (!asset) throw new NotFoundException("Thumbnail not found");
    response.setHeader("Content-Type", asset.contentType);
    response.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    response.setHeader("Content-Length", String(asset.body.length));
    return new StreamableFile(asset.body);
  }
}
