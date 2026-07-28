import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { alertService } from "../services/alert.service";
import type { CreateAlertRuleInput } from "../types/alert.types";

export function useAlerts(workspaceId: string | null) {
  const alerts = useQuery({
    queryKey: ["workspace", workspaceId, "alerts"],
    queryFn: () => alertService.list(workspaceId as string),
    enabled: Boolean(workspaceId),
  });
  const rules = useQuery({
    queryKey: ["workspace", workspaceId, "alerts", "rules"],
    queryFn: () => alertService.rules(workspaceId as string),
    enabled: Boolean(workspaceId),
  });
  return { alerts, rules };
}

export function useAlertNotifications(workspaceId: string | null) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "alerts"],
    queryFn: () => alertService.list(workspaceId as string),
    enabled: Boolean(workspaceId),
    refetchInterval: 5_000,
  });
}

export function useAlertActions(workspaceId: string) {
  const queryClient = useQueryClient();
  const invalidateAlerts = () =>
    queryClient.invalidateQueries({
      queryKey: ["workspace", workspaceId, "alerts"],
    });
  return {
    acknowledge: useMutation({
      mutationFn: (id: string) => alertService.acknowledge(workspaceId, id),
      onSuccess: invalidateAlerts,
    }),
    resolve: useMutation({
      mutationFn: (id: string) => alertService.resolve(workspaceId, id),
      onSuccess: invalidateAlerts,
    }),
    createRule: useMutation({
      mutationFn: (input: CreateAlertRuleInput) => alertService.createRule(workspaceId, input),
      onSuccess: invalidateAlerts,
    }),
  };
}
