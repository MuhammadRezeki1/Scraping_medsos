import type { SourcePlatform } from "@sios/engine-contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { engineService, type InvestigationCrawlRequest } from "../services/engine.service";

export function useEngines(
  workspaceId: string | null,
  selectedPlatform: SourcePlatform,
  canManageCredentials: boolean,
) {
  const queryClient = useQueryClient();
  const enginesQuery = useQuery({
    queryKey: ["workspace", workspaceId, "engines"],
    queryFn: () => engineService.list(),
    enabled: Boolean(workspaceId),
    refetchInterval: 30000,
  });

  const actorsQuery = useQuery({
    queryKey: ["workspace", workspaceId, "engines", selectedPlatform, "actors"],
    queryFn: () => engineService.listActors(selectedPlatform),
    enabled: Boolean(workspaceId),
    staleTime: 5 * 60 * 1000,
  });

  const jobsQuery = useQuery({
    queryKey: ["workspace", workspaceId, "engine-jobs"],
    queryFn: () => engineService.listJobs(),
    enabled: Boolean(workspaceId),
    refetchInterval: 5000,
  });

  const credentialsQuery = useQuery({
    queryKey: ["workspace", workspaceId, "engine-credentials"],
    queryFn: () => engineService.listCredentials(),
    enabled: Boolean(workspaceId && canManageCredentials),
  });

  const healthMutation = useMutation({
    mutationFn: (platform: SourcePlatform) => engineService.getHealth(platform),
  });

  const crawlMutation = useMutation({
    mutationFn: ({
      platform,
      request,
    }: {
      platform: SourcePlatform;
      request: InvestigationCrawlRequest;
    }) => engineService.crawl(platform, request),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workspace", workspaceId, "engines"] });
      queryClient.invalidateQueries({ queryKey: ["workspace", workspaceId, "engine-jobs"] });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: ({ platform, jobId }: { platform: SourcePlatform; jobId: string }) =>
      engineService.cancel(platform, jobId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workspace", workspaceId, "engines"] });
      queryClient.invalidateQueries({ queryKey: ["workspace", workspaceId, "engine-jobs"] });
    },
  });

  const resultMutation = useMutation({
    mutationFn: ({ platform, jobId }: { platform: SourcePlatform; jobId: string }) =>
      engineService.getResult(platform, jobId),
  });

  const enableMutation = useMutation({
    mutationFn: (platform: SourcePlatform) => engineService.enable(platform),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workspace", workspaceId, "engines"] });
    },
  });

  const disableMutation = useMutation({
    mutationFn: (platform: SourcePlatform) => engineService.disable(platform),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workspace", workspaceId, "engines"] });
    },
  });

  const runtimeStartMutation = useMutation({
    mutationFn: (platform: SourcePlatform) => engineService.startRuntime(platform),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workspace", workspaceId, "engines"] });
    },
  });

  const runtimeStopMutation = useMutation({
    mutationFn: (platform: SourcePlatform) => engineService.stopRuntime(platform),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workspace", workspaceId, "engines"] });
    },
  });

  const credentialMutation = useMutation({
    mutationFn: (input: {
      name: string;
      platform: SourcePlatform;
      actorIds: string[];
      scope: string[];
    }) => engineService.createCredential(input),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["workspace", workspaceId, "engine-credentials"],
      });
    },
  });

  const revokeCredentialMutation = useMutation({
    mutationFn: (id: string) => engineService.revokeCredential(id),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["workspace", workspaceId, "engine-credentials"],
      });
    },
  });

  return {
    enginesQuery,
    actorsQuery,
    jobsQuery,
    credentialsQuery,
    healthMutation,
    crawlMutation,
    cancelMutation,
    resultMutation,
    enableMutation,
    disableMutation,
    runtimeStartMutation,
    runtimeStopMutation,
    credentialMutation,
    revokeCredentialMutation,
  };
}
