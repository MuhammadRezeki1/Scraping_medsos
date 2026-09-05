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
  @ApiPropertyOptional({
    description:
      "Filter awal tanggal untuk membaca/menampilkan DatasetPost tersimpan; tidak diteruskan ke engine scraping",
  })
  @IsOptional()
  @IsString()
  keywordId?: string;

  @ApiPropertyOptional({
    description:
      "Filter akhir tanggal untuk membaca/menampilkan DatasetPost tersimpan; tidak diteruskan ke engine scraping",
  })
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

  @ApiPropertyOptional({
    enum: ["all", "7d", "14d", "30d"],
    default: "30d",
    description:
      "Rentang tampilan/ekspor DatasetPost tersimpan; tidak membatasi penarikan data oleh engine",
  })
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

  @ApiPropertyOptional({ enum: ["single", "all_terms", "separate"] })
  @IsOptional()
  @IsIn(["single", "all_terms", "separate"])
  queryMode?: "single" | "all_terms" | "separate";
}

export class CreateDatasetKeywordDto {
  @ApiProperty({ example: "demo mahasiswa" })
  @IsString()
  @MaxLength(180)
  keyword!: string;

  @ApiPropertyOptional({ description: "Opsional; jika kosong, topik dilabel otomatis" })
  @IsOptional()
  @IsString()
  masterTopicId?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 5, default: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  priority?: number;

  @ApiProperty({
    enum: ["single", "all_terms", "separate"],
    description:
      "single = satu frasa, all_terms = seluruh kata wajib, separate = setiap keyword diproses terpisah",
  })
  @IsIn(["single", "all_terms", "separate"])
  queryMode!: "single" | "all_terms" | "separate";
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
