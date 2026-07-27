import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsArray, IsIn, IsObject, IsOptional, IsString, IsUrl, MinLength } from "class-validator";
import type { CrawlMode, CrawlRequest } from "@sios/engine-contracts";

export class CrawlEngineDto implements CrawlRequest {
  @ApiProperty({ example: "twitter_search_tweets" })
  @IsString()
  @MinLength(2)
  actor!: string;

  @ApiPropertyOptional({ enum: ["sync", "async"], default: "async" })
  @IsOptional()
  @IsIn(["sync", "async"])
  mode?: CrawlMode;

  @ApiPropertyOptional({ type: "object", additionalProperties: true })
  @IsOptional()
  @IsObject()
  params?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  fields?: string[];

  @ApiPropertyOptional({ example: "https://sios.example.com/webhooks/engine" })
  @IsOptional()
  @IsUrl({ require_tld: false })
  callbackUrl?: string;
}
