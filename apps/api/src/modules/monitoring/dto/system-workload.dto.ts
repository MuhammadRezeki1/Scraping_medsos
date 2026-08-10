import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsBoolean, IsIn, IsInt, IsOptional, Max, Min } from "class-validator";

export class SystemWorkloadQueryDto {
  @ApiPropertyOptional({ enum: ["15m", "1h", "6h", "24h", "7d"], default: "1h" })
  @IsOptional()
  @IsIn(["15m", "1h", "6h", "24h", "7d"])
  period?: "15m" | "1h" | "6h" | "24h" | "7d";
}

export class UpdateWorkloadPolicyDto {
  @ApiProperty({ description: "Konfirmasi eksplisit perubahan konfigurasi operasional" })
  @IsBoolean()
  confirm!: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 32 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(32)
  minWorkers?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 64 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(64)
  maxWorkers?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 32 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(32)
  concurrency?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 1000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  rateLimitPerMinute?: number;

  @ApiPropertyOptional({ minimum: 60, maximum: 86400 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(60)
  @Max(86400)
  timeoutSeconds?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  maxRetries?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  defaultPriority?: number;

  @ApiPropertyOptional({ minimum: 50, maximum: 95 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(50)
  @Max(95)
  cpuWarningPercent?: number;

  @ApiPropertyOptional({ minimum: 50, maximum: 95 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(50)
  @Max(95)
  memoryWarningPercent?: number;

  @ApiPropertyOptional({ minimum: 60, maximum: 98 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(60)
  @Max(98)
  storageWarningPercent?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 10000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  queueWarningDepth?: number;
}

export class QueueControlDto {
  @ApiProperty()
  @IsBoolean()
  confirm!: boolean;
}
