import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { settingsService } from "../services/settings.service";
import { CreateUserInput } from "../types/settings.types";

export function useSettings(workspaceId: string | null) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "settings"],
    queryFn: () => settingsService.getOverview(workspaceId as string),
    enabled: Boolean(workspaceId),
  });
}

export function useUserManagement(workspaceId: string | null, enabled: boolean) {
  const queryClient = useQueryClient();
  const usersQuery = useQuery({
    queryKey: ["workspace", workspaceId, "settings", "users"],
    queryFn: () => settingsService.listUsers(workspaceId as string),
    enabled: Boolean(workspaceId) && enabled,
  });
  const createMutation = useMutation({
    mutationFn: (input: CreateUserInput) =>
      settingsService.createUser(workspaceId as string, input),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["workspace", workspaceId, "settings"],
      });
    },
  });

  return { usersQuery, createMutation };
}
