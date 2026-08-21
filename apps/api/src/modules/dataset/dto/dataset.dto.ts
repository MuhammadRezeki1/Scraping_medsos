import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from "class-validator";

export class DatasetPostsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  topicId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;

  @ApiPropertyOptional({ enum: ["instagram", "tiktok", "twitter", "news"] })
  @IsOptional()
  @IsIn(["instagram", "tiktok", "twitter", "news"])
  platform?: string;

  @ApiPropertyOptional({ enum: ["true", "false"] })
  @IsOptional()
  @IsIn(["true", "false"])
  permanent?: "true" | "false";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({
    description: "Urutan engagement menurun, dipisahkan koma",
    example: "likes,comments,views",
  })
  @IsOptional()
  @IsString()
  @Matches(/^(likes|comments|views|shares)(,(likes|comments|views|shares))*$/)
  sortBy?: string;

  @IsOptional()
  @IsIn(["strict", "broad"])
  relevanceMode?: "strict" | "broad";

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  officialSources?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  to?: string;

  @ApiPropertyOptional({ enum: ["all", "7d", "14d", "30d"], default: "30d" })
  @IsOptional()
  @IsIn(["all", "7d", "14d", "30d"])
  range?: "all" | "7d" | "14d" | "30d";

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 24 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}

export class UpdateDatasetKeywordDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(180)
  keyword?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  masterTopicId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  priority?: number;

  @ApiPropertyOptional({ enum: ["strict", "broad"] })
  @IsOptional()
  @IsIn(["strict", "broad"])
  relevanceMode?: "strict" | "broad";
}

export class CreateDatasetKeywordDto {
  @ApiProperty({ example: "demo mahasiswa" })
  @IsString()
  @MaxLength(180)
  keyword!: string;

  @ApiProperty()
  @IsString()
  masterTopicId!: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 5, default: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  priority?: number;

  @ApiProperty({
    enum: ["strict", "broad"],
    description: "strict = media resmi, broad = posting publik umum",
  })
  @IsIn(["strict", "broad"])
  relevanceMode!: "strict" | "broad";
}

export class CreateDatasetAnalysisDto {
  @ApiProperty()
  @IsString()
  @MaxLength(180)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  masterTopicId?: string;

  @ApiProperty({ type: "object", additionalProperties: true })
  @IsObject()
  filter!: Record<string, unknown>;
}

export class RunDatasetAnalysisStepDto {
  @ApiProperty({ enum: ["summary", "entity", "sentiment", "trend", "network", "final"] })
  @IsIn(["summary", "entity", "sentiment", "trend", "network", "final"])
  step!: "summary" | "entity" | "sentiment" | "trend" | "network" | "final";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  context?: string;
}

export class ScrapeDatasetCommentsDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  postIds?: string[];
}

export class CreateDatasetIssueDto {
  @ApiProperty({ example: "tukin tni" })
  @IsString()
  @MaxLength(180)
  keyword!: string;

  @ApiPropertyOptional({ enum: ["instagram", "tiktok", "twitter", "news"] })
  @IsOptional()
  @IsIn(["instagram", "tiktok", "twitter", "news"])
  platform?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  to?: string;

  @ApiPropertyOptional({ enum: ["all", "7d", "14d", "30d"], default: "30d" })
  @IsOptional()
  @IsIn(["all", "7d", "14d", "30d"])
  range?: "all" | "7d" | "14d" | "30d";

  @ApiPropertyOptional({ minimum: 4, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(4)
  @Max(100)
  targetPosts?: number;

  @ApiPropertyOptional({
    description: "Urutan engagement menurun, dipisahkan koma",
    example: "likes,comments,views",
  })
  @IsOptional()
  @IsString()
  @Matches(/^(likes|comments|views|shares)(,(likes|comments|views|shares))*$/)
  sortBy?: string;

  @ApiPropertyOptional({ enum: ["strict", "broad"], default: "strict" })
  @IsOptional()
  @IsIn(["strict", "broad"])
  relevanceMode?: "strict" | "broad";

  @ApiPropertyOptional({ type: [String], description: "Media resmi yang dipilih" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  officialSources?: string[];
}
