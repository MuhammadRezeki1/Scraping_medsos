import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Allow,
  MaxLength,
  Max,
  Min,
} from "class-validator";
import { SOURCE_PLATFORMS, type EngineSessionKind } from "@sios/engine-contracts";

const ENGINE_SESSION_KINDS = [
  "cookies",
  "session-json",
  "account-db",
  "not-required",
  "unsupported",
] as const;

export class CrawlEngineDto {
  @ApiProperty()
  @IsString()
  investigationId!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  actor!: string;

  @ApiProperty({ enum: ["sync", "async"] })
  @IsIn(["sync", "async"])
  mode!: "sync" | "async";

  @ApiProperty({ type: "object", additionalProperties: true })
  @IsObject()
  params!: Record<string, unknown>;

  @ApiPropertyOptional({ minimum: 1, maximum: 5, default: 3 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  priority?: number;
}

export class ConfigureEngineDto {
  @ApiProperty({ type: "object", additionalProperties: true })
  @IsObject()
  settings!: Record<string, unknown>;
}

export class CreateEngineCredentialDto {
  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  scope!: string[];

  @ApiProperty({ enum: SOURCE_PLATFORMS })
  @IsIn(SOURCE_PLATFORMS)
  @IsString()
  platform!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  actorIds!: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class UpsertEngineSessionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(ENGINE_SESSION_KINDS)
  @MaxLength(60)
  kind?: EngineSessionKind;

  @ApiPropertyOptional({ description: "Optional account username for this cookie slot" })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  username?: string;

  @ApiProperty({ additionalProperties: true })
  @Allow()
  payload!: unknown;
}

export class ClearEngineSessionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  sessionId?: string;
}

export class ExternalActorCrawlDto {
  @ApiProperty()
  @IsString()
  investigationId!: string;

  @ApiPropertyOptional({ enum: ["sync", "async"], default: "async" })
  @IsOptional()
  @IsIn(["sync", "async"])
  mode?: "sync" | "async";

  @ApiProperty({ type: "object", additionalProperties: true })
  @IsObject()
  params!: Record<string, unknown>;

  @ApiPropertyOptional({ minimum: 1, maximum: 5, default: 3 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  priority?: number;
}
