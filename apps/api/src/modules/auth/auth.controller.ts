import { Body, Controller, Delete, Get, Headers, Ip, Param, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { WorkspaceOptional } from "../../common/decorators/workspace-optional.decorator";
import type { AuthenticatedUser } from "../../common/types/request-context";
import { AuthService } from "./auth.service";
import { LoginDto } from "./dto/login.dto";
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  RefreshTokenDto,
  ResetPasswordDto,
} from "./dto/session.dto";

@ApiTags("authentication")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post("login")
  @Throttle({ default: { limit: 5, ttl: 60_000, blockDuration: 300_000 } })
  @ApiOperation({ summary: "Authenticate a user and create a JWT session" })
  login(
    @Body() credentials: LoginDto,
    @Ip() ipAddress: string,
    @Headers("user-agent") userAgent?: string,
  ) {
    return this.authService.login(credentials, {
      ipAddress,
      ...(userAgent ? { userAgent } : {}),
    });
  }

  @Public()
  @Post("refresh")
  @Throttle({ default: { limit: 30, ttl: 60_000, blockDuration: 60_000 } })
  refresh(@Body() input: RefreshTokenDto) {
    return this.authService.refresh(input.refreshToken);
  }

  @Public()
  @Post("forgot-password")
  @Throttle({ default: { limit: 3, ttl: 3_600_000, blockDuration: 3_600_000 } })
  forgotPassword(@Body() input: ForgotPasswordDto) {
    return this.authService.forgotPassword(input.email);
  }

  @Public()
  @Post("reset-password")
  @Throttle({ default: { limit: 10, ttl: 900_000, blockDuration: 900_000 } })
  resetPassword(@Body() input: ResetPasswordDto) {
    return this.authService.resetPassword(input.token, input.newPassword);
  }

  @ApiBearerAuth()
  @WorkspaceOptional()
  @Get("me")
  profile(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.profile(user.id, user.sessionId);
  }

  @ApiBearerAuth()
  @WorkspaceOptional()
  @Get("profile")
  legacyProfile(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.profile(user.id, user.sessionId);
  }

  @ApiBearerAuth()
  @Get("context")
  context(@CurrentUser() user: AuthenticatedUser) {
    return user;
  }

  @ApiBearerAuth()
  @WorkspaceOptional()
  @Get("sessions")
  sessions(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.sessions(user.id);
  }

  @ApiBearerAuth()
  @WorkspaceOptional()
  @Delete("sessions/:id")
  revokeSession(@CurrentUser() user: AuthenticatedUser, @Param("id") sessionId: string) {
    return this.authService.revokeSession(user.id, sessionId);
  }

  @ApiBearerAuth()
  @WorkspaceOptional()
  @Post("change-password")
  changePassword(@CurrentUser() user: AuthenticatedUser, @Body() input: ChangePasswordDto) {
    return this.authService.changePassword(
      user.id,
      user.sessionId,
      input.currentPassword,
      input.newPassword,
    );
  }

  @ApiBearerAuth()
  @WorkspaceOptional()
  @Post("logout")
  logout(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.logout(user.id, user.sessionId);
  }
}
