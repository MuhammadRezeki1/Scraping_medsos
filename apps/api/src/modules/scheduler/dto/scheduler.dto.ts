import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import { QueuePriority, SchedulerTriggerType } from "@prisma/client";
import {
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";

export class CreateSchedulerDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  investigationId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: SchedulerTriggerType })
  @IsEnum(SchedulerTriggerType)
  triggerType!: SchedulerTriggerType;

  @ApiPropertyOptional()
  @ValidateIf((input: CreateSchedulerDto) => input.triggerType === SchedulerTriggerType.CRON)
  @IsString()
  cronExpression?: string;

  @ApiPropertyOptional()
  @ValidateIf((input: CreateSchedulerDto) => input.triggerType === SchedulerTriggerType.INTERVAL)
  @IsInt()
  @Min(30)
  intervalSeconds?: number;

  @ApiPropertyOptional({ enum: QueuePriority })
  @IsOptional()
  @IsEnum(QueuePriority)
  priority?: QueuePriority;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  maxRetries?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3600)
  retryDelaySeconds?: number;

  @ApiPropertyOptional({ type: "object", additionalProperties: true })
  @IsOptional()
  @IsObject()
  configuration?: Record<string, unknown>;
}

export class UpdateSchedulerDto extends PartialType(CreateSchedulerDto) {}
