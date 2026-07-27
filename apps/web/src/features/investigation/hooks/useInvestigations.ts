import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { investigationService } from "../services/investigation.service";
import { CreateInvestigationInput } from "../types/investigation.types";

export function useInvestigations(workspaceId: string | null) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "investigations"],
    queryFn: () => investigationService.getOverview(workspaceId as string),
    enabled: Boolean(workspaceId),
  });
}

export function useInvestigationActions(workspaceId: string) {
  const queryClient = useQueryClient();
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: ["workspace", workspaceId, "investigations"],
    });

  return {
    createMutation: useMutation({
      mutationFn: (input: CreateInvestigationInput) =>
        investigationService.create(workspaceId, input),
      onSuccess: invalidate,
    }),
    runMutation: useMutation({
      mutationFn: (id: string) => investigationService.run(workspaceId, id),
      onSuccess: invalidate,
    }),
    pauseMutation: useMutation({
      mutationFn: (id: string) => investigationService.pause(workspaceId, id),
      onSuccess: invalidate,
    }),
    stopMutation: useMutation({
      mutationFn: (id: string) => investigationService.stop(workspaceId, id),
      onSuccess: invalidate,
    }),
  };
}
