import type { SourcePlatform } from "@sios/engine-contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { engineService } from "../../engine/services/engine.service";
import { schedulerService } from "../services/scheduler.service";
import type { CreateSchedulerInput, UpdateSchedulerInput } from "../types/scheduler.types";

export function useSchedulers(workspaceId: string | null) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "schedulers"],
    queryFn: () => schedulerService.list(),
    enabled: Boolean(workspaceId),
    refetchInterval: (query) =>
      query.state.data?.some((scheduler) => ["RUNNING", "QUEUED"].includes(scheduler.status))
        ? 2_000
        : false,
    refetchIntervalInBackground: true,
  });
}

export function useScheduler(workspaceId: string | null, schedulerId: string) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "schedulers", schedulerId],
    queryFn: () => schedulerService.detail(schedulerId),
    enabled: Boolean(workspaceId && schedulerId),
    refetchInterval: (query) =>
      ["RUNNING", "QUEUED"].includes(query.state.data?.status ?? "") ? 2_000 : false,
    refetchIntervalInBackground: true,
  });
}

export function useSchedulerExecutions(workspaceId: string | null, schedulerId: string) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "schedulers", schedulerId, "executions"],
    queryFn: () => schedulerService.executions(schedulerId),
    enabled: Boolean(workspaceId && schedulerId),
    refetchInterval: 2_000,
    refetchIntervalInBackground: true,
  });
}

export function useSchedulerExecutionDetail(
  workspaceId: string | null,
  schedulerId: string,
  executionId: string,
) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "schedulers", schedulerId, "executions", executionId],
    queryFn: () => schedulerService.executionDetail(schedulerId, executionId),
    enabled: Boolean(workspaceId && schedulerId && executionId),
    refetchInterval: (query) => {
      const status = String(query.state.data?.status ?? "").toUpperCase();
      return status === "QUEUED" || status === "RUNNING" ? 2_000 : false;
    },
    refetchIntervalInBackground: true,
  });
}

export function useDeleteSchedulerExecution(workspaceId: string | null, schedulerId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (executionId: string) => schedulerService.removeExecution(schedulerId, executionId),
    onSuccess: async (_result, executionId) => {
      queryClient.removeQueries({
        queryKey: ["workspace", workspaceId, "schedulers", schedulerId, "executions", executionId],
        exact: true,
      });
      await queryClient.invalidateQueries({
        queryKey: ["workspace", workspaceId, "schedulers", schedulerId, "executions"],
      });
    },
  });
}

export function useSchedulerReanalysis(
  workspaceId: string | null,
  schedulerId: string,
  executionId: string,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => schedulerService.reanalyzeExecution(schedulerId, executionId),
    onSuccess: async (result) => {
      queryClient.setQueryData(
        ["workspace", workspaceId, "schedulers", schedulerId, "executions", executionId],
        result,
      );
      await queryClient.invalidateQueries({
        queryKey: ["workspace", workspaceId, "schedulers", schedulerId, "executions", executionId],
      });
    },
  });
}

export function useSchedulerActors(workspaceId: string | null, platform: SourcePlatform) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "scheduler", platform, "actors"],
    queryFn: () => engineService.listActors(platform),
    enabled: Boolean(workspaceId),
    staleTime: 5 * 60 * 1000,
  });
}

export function useSchedulerActions(workspaceId: string) {
  const queryClient = useQueryClient();
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: ["workspace", workspaceId, "schedulers"],
    });
  return {
    create: useMutation({
      mutationFn: (input: CreateSchedulerInput) => schedulerService.create(workspaceId, input),
      onSuccess: invalidate,
    }),
    update: useMutation({
      mutationFn: ({ id, input }: { id: string; input: UpdateSchedulerInput }) =>
        schedulerService.update(workspaceId, id, input),
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (id: string) => schedulerService.remove(workspaceId, id),
      onSuccess: invalidate,
    }),
    run: useMutation({
      mutationFn: (id: string) => schedulerService.run(workspaceId, id),
      onSuccess: invalidate,
    }),
    refresh: useMutation({
      mutationFn: (id: string) => schedulerService.refresh(workspaceId, id),
      onSuccess: invalidate,
    }),
    stop: useMutation({
      mutationFn: (id: string) => schedulerService.stop(workspaceId, id),
      onSuccess: async () => {
        await invalidate();
      },
    }),
    pause: useMutation({
      mutationFn: (id: string) => schedulerService.pause(workspaceId, id),
      onSuccess: invalidate,
    }),
    resume: useMutation({
      mutationFn: (id: string) => schedulerService.resume(workspaceId, id),
      onSuccess: invalidate,
    }),
  };
}
