import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, Matches, Max, Min } from "class-validator";

const SCRAPING_PLATFORMS = ["instagram", "tiktok", "twitter", "youtube", "news"] as const;

const SCRAPING_STATUSES = [
  "created",
  "queued",
  "running",
  "retrying",
  "completed",
  "failed",
  "cancelled",
] as const;

export class ScrapingRunsQueryDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;

  @IsOptional()
  @IsIn(SCRAPING_PLATFORMS)
  platform?: (typeof SCRAPING_PLATFORMS)[number];

  @IsOptional()
  @IsIn(SCRAPING_STATUSES)
  status?: (typeof SCRAPING_STATUSES)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(4)
  @Max(200)
  pageSize: number = 8;
}

export class ScrapingAnalysisQueryDto {
  @IsIn(["keyword", "hashtag"])
  mode!: "keyword" | "hashtag";

  @IsOptional()
  @IsIn(["report", "scheduler"])
  source?: "report" | "scheduler";

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(23)
  hour?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(4)
  @Max(24)
  pageSize: number = 8;
}
