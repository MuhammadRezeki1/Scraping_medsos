import type {
  EngineSessionClearRequest,
  EngineSessionUpdateRequest,
  SourcePlatform,
} from "@sios/engine-contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { engineService } from "../services/engine.service";

export function useEngineSessions(workspaceId: string | null, selectedPlatform: SourcePlatform) {
  const queryClient = useQueryClient();

  const enginesQuery = useQuery({
    queryKey: ["workspace", workspaceId, "engines"],
    queryFn: () => engineService.list(),
    enabled: Boolean(workspaceId),
    refetchInterval: 30000,
  });

  const sessionQuery = useQuery({
    queryKey: ["workspace", workspaceId, "engine-session", selectedPlatform],
    queryFn: () => engineService.getSessionStatus(selectedPlatform),
    enabled: Boolean(workspaceId && selectedPlatform),
    refetchInterval: 15000,
  });

  const actorsQuery = useQuery({
    queryKey: ["workspace", workspaceId, "engine-actors", selectedPlatform],
    queryFn: () => engineService.listActors(selectedPlatform),
    enabled: Boolean(workspaceId && selectedPlatform),
    staleTime: 300000,
  });

  const invalidateSession = () => {
    queryClient.invalidateQueries({
      queryKey: ["workspace", workspaceId, "engine-session", selectedPlatform],
    });
    queryClient.invalidateQueries({
      queryKey: ["workspace", workspaceId, "engines"],
    });
  };

  const updateSession = useMutation({
    mutationFn: (request: EngineSessionUpdateRequest) =>
      engineService.updateSession(selectedPlatform, request),
    onSuccess: invalidateSession,
  });

  const clearSession = useMutation({
    mutationFn: (request: EngineSessionClearRequest = {}) =>
      engineService.clearSession(selectedPlatform, request),
    onSuccess: invalidateSession,
  });

  return {
    enginesQuery,
    actorsQuery,
    sessionQuery,
    updateSession,
    clearSession,
  };
}
