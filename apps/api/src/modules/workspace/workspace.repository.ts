import { Injectable } from "@nestjs/common";
import { WorkspaceStatus, type Prisma } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

@Injectable()
export class WorkspaceRepository {
  constructor(private readonly prisma: PrismaService) {}

  listForUser(userId: string) {
    return this.prisma.workspace.findMany({
      where: {
        deletedAt: null,
        users: { some: { userId } },
      },
      include: {
        users: {
          where: { userId },
          include: { role: true },
        },
        quota: true,
        _count: {
          select: {
            users: true,
            investigations: true,
            engines: true,
            runtimes: true,
            browsers: true,
          },
        },
      },
      orderBy: { name: "asc" },
    });
  }

  findById(id: string) {
    return this.prisma.workspace.findFirst({
      where: { id, deletedAt: null },
      include: {
        quota: true,
        preferences: true,
        _count: {
          select: {
            users: true,
            investigations: true,
            reports: true,
            engines: true,
            runtimes: true,
            browsers: true,
            schedulers: true,
          },
        },
      },
    });
  }

  create(data: {
    workspace: Prisma.WorkspaceCreateInput;
    userId: string;
    roleId: string;
  }) {
    return this.prisma.workspace.create({
      data: {
        ...data.workspace,
        quota: { create: {} },
        users: {
          create: {
            userId: data.userId,
            roleId: data.roleId,
            isDefault: false,
          },
        },
      },
    });
  }

  update(id: string, data: Prisma.WorkspaceUpdateInput) {
    return this.prisma.workspace.update({ where: { id }, data });
  }

  archive(id: string) {
    return this.prisma.workspace.update({
      where: { id },
      data: {
        status: WorkspaceStatus.ARCHIVED,
        deletedAt: new Date(),
      },
    });
  }

  roleByName(name: string) {
    return this.prisma.role.findUnique({ where: { name } });
  }

  userByEmail(email: string) {
    return this.prisma.user.findFirst({
      where: { email, active: true, deletedAt: null },
    });
  }

  addMember(workspaceId: string, userId: string, roleId: string) {
    return this.prisma.userWorkspace.upsert({
      where: { userId_workspaceId: { userId, workspaceId } },
      update: { roleId },
      create: { userId, workspaceId, roleId },
    });
  }

  removeMember(workspaceId: string, userId: string) {
    return this.prisma.userWorkspace.delete({
      where: { userId_workspaceId: { userId, workspaceId } },
    });
  }

  members(workspaceId: string) {
    return this.prisma.userWorkspace.findMany({
      where: { workspaceId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            active: true,
            createdAt: true,
          },
        },
        role: { select: { id: true, name: true } },
      },
      orderBy: { user: { name: "asc" } },
    });
  }
}
