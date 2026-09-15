import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";

export const SCRAPING_PLATFORMS = ["instagram", "tiktok", "twitter", "news"] as const;

export class RecommendSearchTermsDto {
  @ApiProperty({
    example:
      "https://finance.detik.com/berita-ekonomi-bisnis/d-8595065/mentan-presiden-minta-produksi-gula-digenjot-pabrik-wajib-punya-kebun-tebu",
  })
  @IsString()
  @IsUrl({ protocols: ["http", "https"], require_protocol: true })
  @MaxLength(2048)
  url!: string;
}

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

  @ApiPropertyOptional({
    enum: ["strict", "broad"],
    default: "strict",
    description:
      "strict mewajibkan konteks lengkap; broad mengambil semua hasil yang cocok dengan aktor/topik utama lalu mengurutkan engagement.",
  })
  @IsOptional()
  @IsIn(["strict", "broad"])
  relevanceMode?: "strict" | "broad";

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

  @ApiPropertyOptional({ example: "2026-07-01" })
  @IsOptional()
  @IsDateString({ strict: true })
  dateFrom?: string;

  @ApiPropertyOptional({ example: "2026-07-15" })
  @IsOptional()
  @IsDateString({ strict: true })
  dateTo?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  includeTopComments?: boolean;

  @ApiPropertyOptional({
    type: "object",
    description:
      "Jumlah komentar teratas yang diambil, disimpan, dan ditampilkan per posting untuk setiap platform sosial.",
    additionalProperties: { type: "integer", minimum: 1, maximum: 100 },
  })
  @IsOptional()
  @IsObject()
  commentLimits?: Record<string, number>;

  @ApiPropertyOptional({
    type: "array",
    description:
      "Kelompok sinonim wajib. Setiap hasil harus cocok dengan minimal satu istilah dari setiap kelompok.",
    example: [
      ["mentan amran", "andi amran sulaiman", "amran sulaiman"],
      ["pabrik tebu", "pabrik gula", "kebun tebu"],
    ],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  requiredTermGroups?: string[][];

  @ApiPropertyOptional({
    type: [String],
    description: "Istilah noise yang membuat hasil ditolak.",
    example: ["gula darah", "gula aren", "resep", "kuliner"],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  excludedTerms?: string[];

  @ApiPropertyOptional({
    type: "object",
    description: "Query hasil AI yang disesuaikan untuk setiap platform.",
    additionalProperties: { type: "array", items: { type: "string" } },
  })
  @IsOptional()
  @IsObject()
  platformQueries?: Record<string, string[]>;

  @ApiPropertyOptional({ maxLength: 2048 })
  @IsOptional()
  @IsString()
  @IsUrl({ protocols: ["http", "https"], require_protocol: true })
  @MaxLength(2048)
  recommendationSourceUrl?: string;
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
    additionalProperties: { type: "integer", minimum: 1, maximum: 100 },
  })
  @IsObject()
  commentLimits!: Record<string, number>;
}
