import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { accessControlService } from "../services/access-control.service";

export function useAccessControl(workspaceId: string | null) {
  const roles = useQuery({
    queryKey: ["workspace", workspaceId, "access-control", "roles"],
    queryFn: () => accessControlService.roles(workspaceId as string),
    enabled: Boolean(workspaceId),
  });
  const permissions = useQuery({
    queryKey: ["workspace", workspaceId, "access-control", "permissions"],
    queryFn: () => accessControlService.permissions(workspaceId as string),
    enabled: Boolean(workspaceId),
  });
  return { roles, permissions };
}

export function useAccessControlActions(workspaceId: string) {
  const queryClient = useQueryClient();
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: ["workspace", workspaceId, "access-control"],
    });
  return {
    createRole: useMutation({
      mutationFn: (name: string) => accessControlService.createRole(workspaceId, name),
      onSuccess: invalidate,
    }),
    createPermission: useMutation({
      mutationFn: (name: string) => accessControlService.createPermission(workspaceId, name),
      onSuccess: invalidate,
    }),
    updatePermissions: useMutation({
      mutationFn: (input: { roleId: string; permissions: string[] }) =>
        accessControlService.updateRolePermissions(workspaceId, input.roleId, input.permissions),
      onSuccess: invalidate,
    }),
    deleteRole: useMutation({
      mutationFn: (roleId: string) => accessControlService.deleteRole(workspaceId, roleId),
      onSuccess: invalidate,
    }),
  };
}
