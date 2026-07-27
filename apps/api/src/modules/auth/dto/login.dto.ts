import { ApiProperty } from "@nestjs/swagger";
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  MinLength,
} from "class-validator";

export class LoginDto {
  @ApiProperty({ example: "operator@sios.local" })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: "Operator@123", minLength: 8 })
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiProperty({ required: false, default: false })
  @IsBoolean()
  @IsOptional()
  rememberMe?: boolean;
}
