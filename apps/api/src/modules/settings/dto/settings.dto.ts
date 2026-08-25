import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsEmail,
  IsObject,
  IsInt,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  Min,
  Max,
} from "class-validator";
import { ACTIVE_USER_ROLES } from "../../../common/constants/user-roles";

export class CreateUserDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiProperty({ enum: ACTIVE_USER_ROLES })
  @IsIn(ACTIVE_USER_ROLES)
  role!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateUserDto extends PartialType(CreateUserDto) {}

export class UpdateRolePermissionsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  permissions!: string[];
}

export class CreateRoleDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class UpdateRoleDto extends PartialType(CreateRoleDto) {}

export class CreatePermissionDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class UpdatePermissionDto extends PartialType(CreatePermissionDto) {}

export class UpdateSystemSettingsDto {
  @ApiProperty({ type: "object", additionalProperties: true })
  @IsObject()
  settings!: Record<string, unknown>;
}

export class CreateAiRouteDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @ApiProperty({ example: "https://9router.netkrida.cloud/v1" })
  @IsString()
  @MaxLength(300)
  baseUrl!: string;

  @ApiPropertyOptional({ example: "analyst" })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  combo?: string;

  @ApiProperty()
  @IsString()
  @MinLength(12)
  @MaxLength(500)
  apiKey!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  priority?: number;
}

export class UpdateAiRouteDto extends PartialType(CreateAiRouteDto) {}

export class ActivateAiRouteComboDto {
  @ApiProperty({ example: "analyst" })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  combo!: string;
}
