import { Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { createHash, randomBytes } from "node:crypto";
import {
  hashPassword,
  verifyPassword,
} from "../../common/security/password";
import type { LoginDto } from "./dto/login.dto";
import { AuthRepository } from "./auth.repository";

const ACCESS_TOKEN_SECONDS = 15 * 60;
const REFRESH_TOKEN_SECONDS = 7 * 24 * 60 * 60;
const PASSWORD_RESET_SECONDS = 30 * 60;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

@Injectable()
export class AuthService {
  constructor(
    private readonly repository: AuthRepository,
    private readonly jwtService: JwtService,
  ) {}

  async login(
    credentials: LoginDto,
    metadata: { ipAddress?: string; userAgent?: string } = {},
  ) {
    const user = await this.repository.findByEmail(credentials.email);
    if (
      !user?.active ||
      user.deletedAt ||
      !(await verifyPassword(user.passwordHash, credentials.password))
    ) {
      throw new UnauthorizedException("Invalid email or password");
    }

    const defaultAssignment =
      user.workspaces.find((assignment) => assignment.isDefault) ?? user.workspaces[0];
    if (!defaultAssignment) {
      throw new UnauthorizedException("User has no assigned workspace");
    }

    if (!user.passwordHash.startsWith("$argon2")) {
      await this.repository.updatePassword(
        user.id,
        await hashPassword(credentials.password),
      );
    }

    const refreshToken = randomBytes(48).toString("base64url");
    const refreshExpiresAt = new Date(Date.now() + REFRESH_TOKEN_SECONDS * 1000);
    const session = await this.repository.createSession({
      userId: user.id,
      workspaceId: defaultAssignment.workspaceId,
      expiresAt: refreshExpiresAt,
      tokenHash: hashToken(refreshToken),
      ...metadata,
    });
    const token = await this.issueAccessToken(user.id, user.email, session.id);
    const permissions = defaultAssignment.role.permissions.map(
      ({ permission }) => permission.name,
    );

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        ...(user.avatar ? { avatar: user.avatar } : {}),
        role: defaultAssignment.role.name,
        workspaceId: defaultAssignment.workspaceId,
        workspaceName: defaultAssignment.workspace.name,
        assignedWorkspaceIds: user.workspaces.map(({ workspaceId }) => workspaceId),
        workspaces: user.workspaces.map(({ workspace }) => ({
          id: workspace.id,
          name: workspace.name,
        })),
        permissions,
      },
      token,
      refreshToken,
      expiresAt: new Date(Date.now() + ACCESS_TOKEN_SECONDS * 1000).toISOString(),
      refreshExpiresAt: refreshExpiresAt.toISOString(),
    };
  }

  async refresh(refreshToken: string) {
    const stored = await this.repository.findRefreshToken(hashToken(refreshToken));
    if (!stored) throw new UnauthorizedException("Refresh token is invalid or expired");

    const nextRefreshToken = randomBytes(48).toString("base64url");
    const refreshExpiresAt = new Date(Date.now() + REFRESH_TOKEN_SECONDS * 1000);
    await this.repository.rotateRefreshToken(
      stored.id,
      hashToken(nextRefreshToken),
      refreshExpiresAt,
    );
    const context = await this.repository.findRequestContext(
      stored.userId,
      stored.sessionId,
    );
    if (!context) throw new UnauthorizedException("Authentication session is invalid");

    return {
      token: await this.issueAccessToken(
        context.id,
        context.email,
        stored.sessionId,
      ),
      refreshToken: nextRefreshToken,
      expiresAt: new Date(Date.now() + ACCESS_TOKEN_SECONDS * 1000).toISOString(),
      refreshExpiresAt: refreshExpiresAt.toISOString(),
    };
  }

  async changePassword(
    userId: string,
    sessionId: string | undefined,
    currentPassword: string,
    newPassword: string,
  ) {
    const context = await this.repository.findRequestContext(userId, sessionId);
    if (!context) throw new UnauthorizedException("Authentication session is invalid");
    const user = await this.repository.findByEmail(context.email);
    if (!user || !(await verifyPassword(user.passwordHash, currentPassword))) {
      throw new UnauthorizedException("Current password is invalid");
    }
    await this.repository.updatePassword(userId, await hashPassword(newPassword));
    await this.repository.revokeOtherSessions(userId, sessionId);
    return { success: true };
  }

  profile(userId: string, sessionId?: string) {
    return this.repository.findRequestContext(userId, sessionId).then((user) => {
      if (!user) throw new UnauthorizedException("User session is invalid");
      return user;
    });
  }

  sessions(userId: string) {
    return this.repository.listSessions(userId);
  }

  async logout(userId: string, sessionId?: string) {
    if (sessionId) await this.repository.revokeSession(userId, sessionId);
    return { success: true };
  }

  async revokeSession(userId: string, sessionId: string) {
    const result = await this.repository.revokeSession(userId, sessionId);
    if (!result.count) throw new UnauthorizedException("Session not found");
    return { success: true };
  }

  async forgotPassword(email: string) {
    const user = await this.repository.findByEmail(email);
    if (!user?.active || user.deletedAt) return { accepted: true };

    const token = randomBytes(48).toString("base64url");
    await this.repository.createPasswordResetToken(
      user.id,
      hashToken(token),
      new Date(Date.now() + PASSWORD_RESET_SECONDS * 1000),
    );

    return {
      accepted: true,
      ...(process.env.NODE_ENV !== "production" ? { resetToken: token } : {}),
    };
  }

  async resetPassword(token: string, newPassword: string) {
    const stored = await this.repository.findPasswordResetToken(hashToken(token));
    if (!stored) {
      throw new UnauthorizedException("Password reset token is invalid or expired");
    }
    await this.repository.consumePasswordResetToken(
      stored.id,
      stored.userId,
      await hashPassword(newPassword),
    );
    return { success: true };
  }

  private issueAccessToken(userId: string, email: string, sessionId: string) {
    return this.jwtService.signAsync(
      { sub: userId, email, sid: sessionId },
      { expiresIn: ACCESS_TOKEN_SECONDS },
    );
  }
}
