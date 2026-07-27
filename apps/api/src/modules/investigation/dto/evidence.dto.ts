import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { EvidenceType } from "@prisma/client";
import { IsEnum, IsObject, IsOptional, IsString, IsUrl } from "class-validator";

export class CreateEvidenceDto {
  @ApiProperty({ enum: EvidenceType })
  @IsEnum(EvidenceType)
  type!: EvidenceType;

  @ApiProperty({ type: "object", additionalProperties: true })
  @IsObject()
  content!: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl({ require_tld: false })
  sourceUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  checksum?: string;
}
