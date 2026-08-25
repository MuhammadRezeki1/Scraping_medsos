import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { settingsService } from "../services/settings.service";
import { CreateUserInput } from "../types/settings.types";
import type { AiRouteInput } from "../types/settings.types";

export function useSettings(workspaceId: string | null) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "settings"],
    queryFn: () => settingsService.getOverview(workspaceId as string),
    enabled: Boolean(workspaceId),
  });
}

export function useAiRouting() {
  const queryClient = useQueryClient();
  const queryKey = ["settings", "ai-routing"] as const;
  const routesQuery = useQuery({
    queryKey,
    queryFn: settingsService.listAiRoutes,
    // Keep quota/rate-limit diagnostics live while Super Admin is viewing
    // the routing page. Provider failures are persisted by the API worker.
    refetchInterval: 15_000,
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey });
  const createMutation = useMutation({
    mutationFn: (input: AiRouteInput) => settingsService.createAiRoute(input),
    onSuccess: invalidate,
  });
  const updateMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<AiRouteInput> }) =>
      settingsService.updateAiRoute(id, input),
    onSuccess: invalidate,
  });
  const deleteMutation = useMutation({
    mutationFn: settingsService.deleteAiRoute,
    onSuccess: invalidate,
  });
  const testMutation = useMutation({
    mutationFn: settingsService.testAiRoute,
    // A failed health check also persists its diagnostic result. Refresh on
    // both success and failure so the card never appears unresponsive.
    onSettled: invalidate,
  });
  const activateMutation = useMutation({
    mutationFn: ({ id, combo }: { id: string; combo: string }) =>
      settingsService.activateAiRouteCombo(id, combo),
    onSettled: invalidate,
  });
  const testAllMutation = useMutation({
    mutationFn: settingsService.testAllAiRouteCombos,
    onSettled: invalidate,
  });
  const discoverMutation = useMutation({
    mutationFn: settingsService.discoverAiRouteCombos,
    onSettled: invalidate,
  });

  return {
    routesQuery,
    createMutation,
    updateMutation,
    deleteMutation,
    testMutation,
    activateMutation,
    testAllMutation,
    discoverMutation,
  };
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
  const deleteMutation = useMutation({
    mutationFn: (id: string) => settingsService.deleteUser(workspaceId as string, id),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["workspace", workspaceId, "settings"],
      });
    },
  });

  return { usersQuery, createMutation, deleteMutation };
}
