import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { hashPassword } from "../../common/security/password";
import { AuditService } from "../audit/audit.service";
import type {
  CreatePermissionDto,
  CreateRoleDto,
  CreateUserDto,
  UpdatePermissionDto,
  UpdateRoleDto,
  UpdateRolePermissionsDto,
  UpdateSystemSettingsDto,
  UpdateUserDto,
} from "./dto/settings.dto";
import { SettingsRepository } from "./settings.repository";

const PROTECTED_ROLE_NAMES = new Set(["administrator", "analyst"]);
const RETIRED_ROLE_NAMES = new Set(["owner", "operator", "viewer"]);

@Injectable()
export class SettingsService {
  constructor(
    private readonly repository: SettingsRepository,
    private readonly audit: AuditService,
  ) {}

  async overview(workspaceId: string) {
    const data = await this.repository.overview(workspaceId);
    return {
      organizationName: data.workspace.organization,
      plan: data.workspace.plan,
      userCount: data.userCount,
      apiIntegrations: data.apiIntegrations,
      auditEnabled: data.workspace.auditEnabled,
    };
  }

  listUsers(workspaceId: string) {
    return this.repository.listUsers(workspaceId);
  }

  async createUser(workspaceId: string, actorId: string, input: CreateUserDto) {
    const user = await this.repository.createUser(workspaceId, {
      name: input.name,
      email: input.email.toLowerCase(),
      passwordHash: await hashPassword(input.password),
      active: input.active ?? true,
      roleName: input.role,
    });
    await this.record(workspaceId, actorId, "user.create", "user", user.id);
    return user;
  }

  async updateUser(workspaceId: string, actorId: string, id: string, input: UpdateUserDto) {
    if (!(await this.repository.findUser(workspaceId, id))) {
      throw new NotFoundException("User not found in this workspace");
    }
    const user = await this.repository.updateUser(workspaceId, id, {
      ...(input.name ? { name: input.name } : {}),
      ...(input.email ? { email: input.email.toLowerCase() } : {}),
      ...(input.password ? { passwordHash: await hashPassword(input.password) } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
      ...(input.role ? { roleName: input.role } : {}),
    });
    await this.record(workspaceId, actorId, "user.update", "user", id);
    return user;
  }

  async deleteUser(workspaceId: string, actorId: string, id: string) {
    if (actorId === id) {
      throw new ConflictException("Akun yang sedang digunakan tidak dapat dihapus");
    }
    const user = await this.repository.findUser(workspaceId, id);
    if (!user) throw new NotFoundException("User not found in this workspace");

    const roleName = user.workspaces[0]?.role.name;
    if (
      roleName === "Administrator" &&
      (await this.repository.countWorkspaceManagers(workspaceId)) <= 1
    ) {
      throw new ConflictException("Workspace harus memiliki minimal satu Administrator");
    }

    const deleted = await this.repository.deleteUserFromWorkspace(workspaceId, id);
    await this.record(workspaceId, actorId, "user.delete", "user", id);
    return deleted;
  }

  listRoles() {
    return this.repository.listRoles();
  }

  async createRole(workspaceId: string, actorId: string, input: CreateRoleDto) {
    const roleName = this.allowedRoleName(input.name);
    const role = await this.repository.createRole({ ...input, name: roleName });
    await this.record(workspaceId, actorId, "role.create", "role", role.id);
    return role;
  }

  async updateRole(workspaceId: string, actorId: string, id: string, input: UpdateRoleDto) {
    const existing = await this.repository.findRole(id);
    if (!existing) throw new NotFoundException("Role tidak ditemukan");
    if (PROTECTED_ROLE_NAMES.has(existing.name.toLowerCase())) {
      throw new ConflictException("Role sistem Administrator dan Analyst tidak dapat diubah");
    }
    const role = await this.repository.updateRole(id, {
      ...input,
      ...(input.name ? { name: this.allowedRoleName(input.name) } : {}),
    });
    await this.record(workspaceId, actorId, "role.update", "role", id);
    return role;
  }

  async deleteRole(workspaceId: string, actorId: string, id: string) {
    const existing = await this.repository.findRole(id);
    if (!existing) throw new NotFoundException("Role tidak ditemukan");
    if (PROTECTED_ROLE_NAMES.has(existing.name.toLowerCase())) {
      throw new ConflictException("Role sistem Administrator dan Analyst tidak dapat dihapus");
    }
    const role = await this.repository.deleteRoleAndReassign(id, "Analyst");
    await this.record(workspaceId, actorId, "role.delete", "role", id);
    return role;
  }

  listPermissions() {
    return this.repository.listPermissions();
  }

  async createPermission(workspaceId: string, actorId: string, input: CreatePermissionDto) {
    const permission = await this.repository.createPermission(input);
    await this.record(workspaceId, actorId, "permission.create", "permission", permission.id);
    return permission;
  }

  async updatePermission(
    workspaceId: string,
    actorId: string,
    id: string,
    input: UpdatePermissionDto,
  ) {
    const permission = await this.repository.updatePermission(id, input);
    await this.record(workspaceId, actorId, "permission.update", "permission", id);
    return permission;
  }

  async deletePermission(workspaceId: string, actorId: string, id: string) {
    const permission = await this.repository.deletePermission(id);
    await this.record(workspaceId, actorId, "permission.delete", "permission", id);
    return permission;
  }

  async updateRolePermissions(
    workspaceId: string,
    actorId: string,
    roleId: string,
    input: UpdateRolePermissionsDto,
  ) {
    const role = await this.repository.updateRolePermissions(roleId, input.permissions);
    await this.record(workspaceId, actorId, "role.permissions.update", "role", roleId);
    return role;
  }

  systemSettings(workspaceId: string) {
    return this.repository.systemSettings(workspaceId);
  }

  async updateSystemSettings(workspaceId: string, actorId: string, input: UpdateSystemSettingsDto) {
    const settings = await this.repository.updateSystemSettings(workspaceId, input.settings);
    await this.record(workspaceId, actorId, "system.settings.update", "settings");
    return settings;
  }

  private record(
    workspaceId: string,
    userId: string,
    action: string,
    resource: string,
    resourceId?: string,
  ) {
    return this.audit.record({
      workspaceId,
      userId,
      action,
      resource,
      ...(resourceId ? { resourceId } : {}),
    });
  }

  private allowedRoleName(value: string): string {
    const name = value.replace(/\s+/g, " ").trim();
    if (RETIRED_ROLE_NAMES.has(name.toLowerCase())) {
      throw new ConflictException("Role Owner, Operator, dan Viewer sudah tidak digunakan");
    }
    if (PROTECTED_ROLE_NAMES.has(name.toLowerCase())) {
      throw new ConflictException("Role sistem Administrator dan Analyst sudah tersedia");
    }
    return name;
  }
}
