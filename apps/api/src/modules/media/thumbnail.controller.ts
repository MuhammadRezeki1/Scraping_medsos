import { Controller, Get, NotFoundException, Param, Res, StreamableFile } from "@nestjs/common";
import type { Response } from "express";
import { createReadStream, existsSync } from "node:fs";
import { join } from "node:path";
import { Public } from "../../common/decorators/public.decorator";
import { ThumbnailCacheService } from "./thumbnail-cache.service";

const CONTENT_TYPES: Record<string, string> = {
  avif: "image/avif",
  gif: "image/gif",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

@Public()
@Controller("media/thumbnails")
export class ThumbnailController {
  constructor(private readonly thumbnails: ThumbnailCacheService) {}

  @Get(":filename")
  image(@Param("filename") filename: string, @Res({ passthrough: true }) response: Response) {
    const match = /^([a-f0-9]{64})\.(avif|gif|jpg|png|webp)$/.exec(filename);
    if (!match) throw new NotFoundException("Thumbnail not found");
    const path = join(this.thumbnails.directory, filename);
    if (!existsSync(path)) throw new NotFoundException("Thumbnail not found");
    response.setHeader("Content-Type", CONTENT_TYPES[match[2]!]!);
    response.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    return new StreamableFile(createReadStream(path));
  }
}
