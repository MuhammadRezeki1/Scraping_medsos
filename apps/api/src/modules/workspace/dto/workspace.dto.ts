import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { ACTIVE_USER_ROLES } from "../../../common/constants/user-roles";

export class CreateWorkspaceDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  id!: string;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(160)
  name!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  organization!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  plan?: string;
}

export class UpdateWorkspaceDto extends PartialType(CreateWorkspaceDto) {}

export class InviteWorkspaceMemberDto {
  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiProperty({ enum: ACTIVE_USER_ROLES })
  @IsIn(ACTIVE_USER_ROLES)
  role!: string;
}
