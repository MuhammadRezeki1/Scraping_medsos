import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { runtimeService } from "../services/runtime.service";
import { CreateRuntimeInput } from "../types/runtime.types";

export function useRuntime(workspaceId: string | null) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "runtime"],
    queryFn: () => runtimeService.getOverview(workspaceId as string),
    enabled: Boolean(workspaceId),
    refetchInterval: 30000,
  });
}

export function useRuntimeActions(workspaceId: string) {
  const queryClient = useQueryClient();
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["workspace", workspaceId, "runtime"] });

  return {
    createMutation: useMutation({
      mutationFn: (input: CreateRuntimeInput) => runtimeService.create(workspaceId, input),
      onSuccess: invalidate,
    }),
    restartMutation: useMutation({
      mutationFn: (id: string) => runtimeService.restart(workspaceId, id),
      onSuccess: invalidate,
    }),
  };
}
