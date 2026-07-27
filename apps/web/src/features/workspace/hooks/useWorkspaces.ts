import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { workspaceService } from "../services/workspace.service";
import type { CreateWorkspaceInput } from "../types/workspace.types";

export function useWorkspaceRegistry(workspaceId: string | null) {
  const workspaces = useQuery({
    queryKey: ["workspace", workspaceId, "workspace-registry"],
    queryFn: () => workspaceService.list(workspaceId as string),
    enabled: Boolean(workspaceId),
  });
  const members = useQuery({
    queryKey: ["workspace", workspaceId, "workspace-members"],
    queryFn: () => workspaceService.members(workspaceId as string),
    enabled: Boolean(workspaceId),
  });
  return { workspaces, members };
}

export function useWorkspaceActions(workspaceId: string) {
  const queryClient = useQueryClient();
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: ["workspace", workspaceId],
    });
  return {
    create: useMutation({
      mutationFn: (input: CreateWorkspaceInput) =>
        workspaceService.create(workspaceId, input),
      onSuccess: invalidate,
    }),
    invite: useMutation({
      mutationFn: (input: { email: string; role: string }) =>
        workspaceService.invite(workspaceId, input.email, input.role),
      onSuccess: invalidate,
    }),
  };
}
