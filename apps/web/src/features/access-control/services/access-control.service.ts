import { api } from "../../../services/api";
import type { PermissionItem, RoleItem } from "../types/access-control.types";

export const accessControlService = {
  roles: (workspaceId: string): Promise<RoleItem[]> =>
    api.get("/roles", { params: { workspaceId } }),
  permissions: (workspaceId: string): Promise<PermissionItem[]> =>
    api.get("/permissions", { params: { workspaceId } }),
  createRole: (_workspaceId: string, name: string) => api.post("/roles", { name }),
  createPermission: (_workspaceId: string, name: string) => api.post("/permissions", { name }),
  updateRolePermissions: (_workspaceId: string, roleId: string, permissions: string[]) =>
    api.put(`/roles/${encodeURIComponent(roleId)}/permissions`, {
      permissions,
    }),
  deleteRole: (_workspaceId: string, roleId: string) =>
    api.delete<{
      id: string;
      name: string;
      deleted: boolean;
      reassignedUsers: number;
      reassignedMemberships: number;
      fallbackRole: string;
    }>(`/roles/${encodeURIComponent(roleId)}`),
};
