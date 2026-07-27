import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../database/prisma.service";
import type { AuthenticatedUser } from "../../common/types/request-context";

const userContextInclude = {
  role: {
    include: {
      permissions: {
        include: { permission: true },
      },
    },
  },
  workspaces: {
    include: {
      workspace: true,
      role: {
        include: {
          permissions: {
            include: { permission: true },
          },
        },
      },
    },
  },
} as const;

@Injectable()
export class AuthRepository {
  constructor(private readonly prisma: PrismaService) {}

  findByEmail(email: string) {
    return this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: userContextInclude,
    });
  }

  async findRequestContext(
    userId: string,
    sessionId?: string,
  ): Promise<AuthenticatedUser | null> {
    if (sessionId) {
      const session = await this.prisma.userSession.findFirst({
        where: {
          id: sessionId,
          userId,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      });
      if (!session) return null;
    }
    const user = await this.prisma.user.findFirst({
      where: { id: userId, active: true, deletedAt: null },
      include: userContextInclude,
    });
    if (!user) return null;

    const defaultAssignment =
      user.workspaces.find((assignment) => assignment.isDefault) ?? user.workspaces[0];
    if (!defaultAssignment) return null;

    const memberships = user.workspaces.map((assignment) => ({
      workspaceId: assignment.workspaceId,
      role: assignment.role.name,
      permissions: assignment.role.permissions.map(({ permission }) => permission.name),
    }));
    const defaultMembership = memberships.find(
      ({ workspaceId }) => workspaceId === defaultAssignment.workspaceId,
    );

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: defaultMembership?.role ?? user.role.name,
      permissions:
        defaultMembership?.permissions ??
        user.role.permissions.map(({ permission }) => permission.name),
      workspaceIds: user.workspaces.map(({ workspaceId }) => workspaceId),
      defaultWorkspaceId: defaultAssignment.workspaceId,
      ...(sessionId ? { sessionId } : {}),
      memberships,
    };
  }

  updatePassword(userId: string, passwordHash: string) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
  }

  createSession(data: {
    userId: string;
    workspaceId: string;
    expiresAt: Date;
    tokenHash: string;
    ipAddress?: string;
    userAgent?: string;
  }) {
    return this.prisma.userSession.create({
      data: {
        userId: data.userId,
        workspaceId: data.workspaceId,
        expiresAt: data.expiresAt,
        ...(data.ipAddress ? { ipAddress: data.ipAddress } : {}),
        ...(data.userAgent ? { userAgent: data.userAgent } : {}),
        refreshToken: {
          create: {
            userId: data.userId,
            tokenHash: data.tokenHash,
            expiresAt: data.expiresAt,
          },
        },
      },
    });
  }

  findRefreshToken(tokenHash: string) {
    return this.prisma.refreshToken.findFirst({
      where: {
        tokenHash,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        session: { revokedAt: null, expiresAt: { gt: new Date() } },
        user: { active: true, deletedAt: null },
      },
      include: { session: true },
    });
  }

  rotateRefreshToken(id: string, tokenHash: string, expiresAt: Date) {
    return this.prisma.refreshToken.update({
      where: { id },
      data: { tokenHash, expiresAt },
    });
  }

  revokeSession(userId: string, sessionId: string) {
    return this.prisma.userSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  listSessions(userId: string) {
    return this.prisma.userSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: {
        id: true,
        workspaceId: true,
        device: true,
        browser: true,
        ipAddress: true,
        userAgent: true,
        lastActivity: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { lastActivity: "desc" },
    });
  }

  revokeOtherSessions(userId: string, currentSessionId?: string) {
    return this.prisma.userSession.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(currentSessionId ? { id: { not: currentSessionId } } : {}),
      },
      data: { revokedAt: new Date() },
    });
  }

  async createPasswordResetToken(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.deleteMany({
        where: { userId, usedAt: null },
      });
      return tx.passwordResetToken.create({
        data: { userId, tokenHash, expiresAt },
      });
    });
  }

  findPasswordResetToken(tokenHash: string) {
    return this.prisma.passwordResetToken.findFirst({
      where: {
        tokenHash,
        usedAt: null,
        expiresAt: { gt: new Date() },
        user: { active: true, deletedAt: null },
      },
    });
  }

  async consumePasswordResetToken(
    id: string,
    userId: string,
    passwordHash: string,
  ) {
    return this.prisma.$transaction([
      this.prisma.passwordResetToken.update({
        where: { id },
        data: { usedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: userId },
        data: { passwordHash },
      }),
      this.prisma.userSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  }
}
