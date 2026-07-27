import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";

export const SCRAPING_PLATFORMS = [
  "instagram",
  "tiktok",
  "twitter",
  "news",
] as const;

export class CreateReportDto {
  @ApiProperty()
  @IsString()
  investigationId!: string;

  @ApiProperty({ minLength: 3, maxLength: 180 })
  @IsString()
  @MinLength(3)
  @MaxLength(180)
  title!: string;

  @ApiProperty({ type: "object", additionalProperties: true })
  @IsObject()
  content!: Record<string, unknown>;
}

export class UpdateReportDto extends PartialType(CreateReportDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeSummary?: string;
}

export class ReportDecisionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

export class StartReportScrapingDto {
  @ApiProperty()
  @IsString()
  investigationId!: string;

  @ApiProperty({ enum: ["keyword", "hashtag"] })
  @IsIn(["keyword", "hashtag"])
  mode!: "keyword" | "hashtag";

  @ApiProperty({
    type: [String],
    minItems: 1,
    maxItems: 10,
    example: ["prabowo", "gibran", "program makan gratis"],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(2, { each: true })
  @MaxLength(100, { each: true })
  queries!: string[];

  @ApiPropertyOptional({ maxLength: 3000 })
  @IsOptional()
  @IsString()
  @MaxLength(3000)
  context?: string;

  @ApiProperty({ enum: SCRAPING_PLATFORMS, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(SCRAPING_PLATFORMS, { each: true })
  platforms!: (typeof SCRAPING_PLATFORMS)[number][];

  @ApiProperty({
    type: "object",
    additionalProperties: { type: "integer", minimum: 5, maximum: 40 },
  })
  @IsObject()
  limits!: Record<string, number>;

  @ApiPropertyOptional({ enum: [7, 14, 30], default: 7 })
  @IsOptional()
  @IsInt()
  @IsIn([7, 14, 30])
  lookbackDays?: 7 | 14 | 30;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  includeTopComments?: boolean;

  @ApiPropertyOptional({
    type: "object",
    additionalProperties: { type: "integer", minimum: 10, maximum: 100 },
  })
  @IsOptional()
  @IsObject()
  commentLimits?: Record<string, number>;
}

export class ScrapingJobReferenceDto {
  @ApiProperty({ enum: SCRAPING_PLATFORMS })
  @IsIn(SCRAPING_PLATFORMS)
  platform!: (typeof SCRAPING_PLATFORMS)[number];

  @ApiProperty()
  @IsString()
  registryJobId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  query!: string;

  @ApiPropertyOptional({ enum: ["search", "comments"] })
  @IsOptional()
  @IsIn(["search", "comments"])
  kind?: "search" | "comments";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  parentPostUrl?: string;
}

export class ReportScrapingResultsDto {
  @ApiProperty({ type: [ScrapingJobReferenceDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ScrapingJobReferenceDto)
  jobs!: ScrapingJobReferenceDto[];
}

export class SummarizeReportScrapingDto extends ReportScrapingResultsDto {
  @ApiProperty({ minLength: 3, maxLength: 3000 })
  @IsString()
  @MinLength(3)
  @MaxLength(3000)
  context!: string;
}

export class EnrichReportCommentsDto extends ReportScrapingResultsDto {
  @ApiProperty()
  @IsString()
  investigationId!: string;

  @ApiProperty({
    type: "object",
    additionalProperties: { type: "integer", minimum: 10, maximum: 100 },
  })
  @IsObject()
  commentLimits!: Record<string, number>;
}
