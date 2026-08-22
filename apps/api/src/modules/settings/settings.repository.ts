import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

@Injectable()
export class SettingsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async overview(workspaceId: string) {
    const [workspace, userCount, apiIntegrations] = await this.prisma.$transaction([
      this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
      this.prisma.userWorkspace.count({ where: { workspaceId } }),
      this.prisma.engineCredential.count({ where: { workspaceId, active: true } }),
    ]);
    return { workspace, userCount, apiIntegrations };
  }

  listUsers(workspaceId: string) {
    return this.prisma.user.findMany({
      where: { deletedAt: null, workspaces: { some: { workspaceId } } },
      select: {
        id: true,
        name: true,
        email: true,
        active: true,
        role: { select: { id: true, name: true } },
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { name: "asc" },
    });
  }

  findUser(workspaceId: string, id: string) {
    return this.prisma.user.findFirst({
      where: { id, deletedAt: null, workspaces: { some: { workspaceId } } },
      include: {
        workspaces: {
          where: { workspaceId },
          select: { role: { select: { name: true } } },
        },
      },
    });
  }

  countWorkspaceManagers(workspaceId: string) {
    return this.prisma.userWorkspace.count({
      where: {
        workspaceId,
        user: { active: true, deletedAt: null },
        role: { name: "Administrator" },
      },
    });
  }

  deleteUserFromWorkspace(workspaceId: string, id: string) {
    return this.prisma.$transaction(async (transaction) => {
      await transaction.refreshToken.updateMany({
        where: { userId: id, session: { workspaceId } },
        data: { revokedAt: new Date() },
      });
      await transaction.userSession.updateMany({
        where: { userId: id, workspaceId },
        data: { revokedAt: new Date() },
      });
      await transaction.apiKey.updateMany({
        where: { userId: id, workspaceId },
        data: { isActive: false, revokedAt: new Date() },
      });
      await transaction.userWorkspace.delete({
        where: { userId_workspaceId: { userId: id, workspaceId } },
      });
      const remainingWorkspaces = await transaction.userWorkspace.count({ where: { userId: id } });
      if (remainingWorkspaces === 0) {
        await transaction.user.update({
          where: { id },
          data: { active: false, deletedAt: new Date() },
        });
      }
      return { id, deleted: true, deactivated: remainingWorkspaces === 0 };
    });
  }

  async createUser(
    workspaceId: string,
    data: {
      name: string;
      email: string;
      passwordHash: string;
      active: boolean;
      roleName: string;
    },
  ) {
    const role = await this.prisma.role.findUniqueOrThrow({ where: { name: data.roleName } });
    return this.prisma.user.create({
      data: {
        name: data.name,
        email: data.email,
        passwordHash: data.passwordHash,
        active: data.active,
        roleId: role.id,
        workspaces: {
          create: { workspaceId, roleId: role.id, isDefault: true },
        },
      },
      select: { id: true, name: true, email: true, active: true },
    });
  }

  async updateUser(
    workspaceId: string,
    id: string,
    data: {
      name?: string;
      email?: string;
      passwordHash?: string;
      active?: boolean;
      roleName?: string;
    },
  ) {
    const role = data.roleName
      ? await this.prisma.role.findUniqueOrThrow({ where: { name: data.roleName } })
      : null;
    return this.prisma.$transaction(async (transaction) => {
      const user = await transaction.user.update({
        where: { id, workspaces: { some: { workspaceId } } },
        data: {
          ...(data.name ? { name: data.name } : {}),
          ...(data.email ? { email: data.email } : {}),
          ...(data.passwordHash ? { passwordHash: data.passwordHash } : {}),
          ...(data.active !== undefined ? { active: data.active } : {}),
          ...(role ? { roleId: role.id } : {}),
        },
        select: { id: true, name: true, email: true, active: true },
      });
      if (role) {
        await transaction.userWorkspace.update({
          where: { userId_workspaceId: { userId: id, workspaceId } },
          data: { roleId: role.id },
        });
      }
      return user;
    });
  }

  listRoles() {
    return this.prisma.role.findMany({
      where: {
        NOT: {
          name: { in: ["Owner", "Operator", "Viewer"], mode: "insensitive" },
        },
      },
      include: {
        permissions: { include: { permission: true } },
        _count: { select: { users: true, memberships: true } },
      },
      orderBy: { name: "asc" },
    });
  }

  findRole(id: string) {
    return this.prisma.role.findUnique({
      where: { id },
      include: { _count: { select: { users: true, memberships: true } } },
    });
  }

  createRole(data: { name: string; description?: string }) {
    return this.prisma.role.create({ data });
  }

  updateRole(id: string, data: { name?: string; description?: string }) {
    return this.prisma.role.update({ where: { id }, data });
  }

  deleteRoleAndReassign(id: string, fallbackRoleName: string) {
    return this.prisma.$transaction(async (transaction) => {
      const [role, fallbackRole] = await Promise.all([
        transaction.role.findUniqueOrThrow({ where: { id } }),
        transaction.role.findUniqueOrThrow({ where: { name: fallbackRoleName } }),
      ]);
      const [users, memberships] = await Promise.all([
        transaction.user.updateMany({
          where: { roleId: id },
          data: { roleId: fallbackRole.id },
        }),
        transaction.userWorkspace.updateMany({
          where: { roleId: id },
          data: { roleId: fallbackRole.id },
        }),
      ]);
      await transaction.role.delete({ where: { id } });
      return {
        id: role.id,
        name: role.name,
        deleted: true,
        reassignedUsers: users.count,
        reassignedMemberships: memberships.count,
        fallbackRole: fallbackRole.name,
      };
    });
  }

  listPermissions() {
    return this.prisma.permission.findMany({ orderBy: { name: "asc" } });
  }

  createPermission(data: { name: string; description?: string }) {
    return this.prisma.permission.create({ data });
  }

  updatePermission(id: string, data: { name?: string; description?: string }) {
    return this.prisma.permission.update({ where: { id }, data });
  }

  deletePermission(id: string) {
    return this.prisma.permission.delete({ where: { id } });
  }

  async updateRolePermissions(roleId: string, permissions: string[]) {
    return this.prisma.$transaction(async (transaction) => {
      const role = await transaction.role.findUniqueOrThrow({ where: { id: roleId } });
      for (const name of permissions) {
        await transaction.permission.upsert({
          where: { name },
          update: {},
          create: { name },
        });
      }
      const records = await transaction.permission.findMany({
        where: { name: { in: permissions } },
      });
      await transaction.rolePermission.deleteMany({ where: { roleId } });
      await transaction.rolePermission.createMany({
        data: records.map((permission) => ({
          roleId,
          permissionId: permission.id,
        })),
      });
      return { id: role.id, name: role.name, permissions };
    });
  }

  async systemSettings(workspaceId: string) {
    const settings = await this.prisma.systemSetting.findMany({
      where: { workspaceId },
    });
    return Object.fromEntries(settings.map((setting) => [setting.key, setting.value]));
  }

  async updateSystemSettings(workspaceId: string, settings: Record<string, unknown>) {
    await this.prisma.$transaction(
      Object.entries(settings).map(([key, value]) =>
        this.prisma.systemSetting.upsert({
          where: { workspaceId_key: { workspaceId, key } },
          update: { value: value as Prisma.InputJsonValue },
          create: {
            workspaceId,
            key,
            value: value as Prisma.InputJsonValue,
          },
        }),
      ),
    );
    return this.systemSettings(workspaceId);
  }
}
