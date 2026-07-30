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
  });
}

export function useSchedulerExecutions(workspaceId: string | null, schedulerId: string) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "schedulers", schedulerId, "executions"],
    queryFn: () => schedulerService.executions(schedulerId),
    enabled: Boolean(workspaceId && schedulerId),
    refetchInterval: 5_000,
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
      const status = query.state.data?.status;
      return status === "queued" || status === "running" ? 3_000 : false;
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
