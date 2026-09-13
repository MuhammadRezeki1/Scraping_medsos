import type { SourcePlatform } from "@sios/engine-contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { engineService } from "../../engine/services/engine.service";
import { schedulerService } from "../services/scheduler.service";
import type {
  CreateSchedulerInput,
  SchedulerItem,
  UpdateSchedulerInput,
} from "../types/scheduler.types";

const ACTIVE_POLL_MS = 2_000;
const SCHEDULED_POLL_MAX_MS = 30_000;
const ACTIVE_EXECUTION_STATUS_POLL_MS = 3_000;
const ACTIVE_EXECUTION_LIST_POLL_MS = 15_000;
const ACTIVE_SCHEDULER_DETAIL_POLL_MS = 60_000;

function activeStatus(value: unknown) {
  return ["CREATED", "QUEUED", "RUNNING", "RETRYING"].includes(String(value ?? "").toUpperCase());
}

export function schedulerRefetchInterval(
  schedulers: SchedulerItem[] | SchedulerItem | undefined,
  now = Date.now(),
): number | false {
  const items = Array.isArray(schedulers) ? schedulers : schedulers ? [schedulers] : [];
  if (
    items.some(
      (scheduler) =>
        activeStatus(scheduler.status) || activeStatus(scheduler.activeMission?.status),
    )
  ) {
    return ACTIVE_POLL_MS;
  }
  const scheduled = items.filter(
    (scheduler) => String(scheduler.status).toUpperCase() === "SCHEDULED",
  );
  if (scheduled.length === 0) return false;

  const untilNextRun = scheduled.reduce((minimum, scheduler) => {
    const timestamp = scheduler.nextRunAt ? new Date(scheduler.nextRunAt).getTime() : Number.NaN;
    return Number.isFinite(timestamp) ? Math.min(minimum, timestamp - now) : minimum;
  }, Number.POSITIVE_INFINITY);
  if (!Number.isFinite(untilNextRun)) return 10_000;
  if (untilNextRun <= 60_000) return ACTIVE_POLL_MS;
  return Math.min(SCHEDULED_POLL_MAX_MS, Math.max(5_000, untilNextRun - 30_000));
}

export function useSchedulers(workspaceId: string | null) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "schedulers"],
    queryFn: () => schedulerService.list(),
    enabled: Boolean(workspaceId),
    refetchInterval: (query) => schedulerRefetchInterval(query.state.data),
    refetchIntervalInBackground: false,
  });
}

export function useScheduler(workspaceId: string | null, schedulerId: string) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "schedulers", schedulerId],
    queryFn: () => schedulerService.detail(schedulerId),
    enabled: Boolean(workspaceId && schedulerId),
    // The execution widgets below own the realtime 2-second stream. Scheduler
    // detail includes a ranked Dataset Center preview and is intentionally
    // refreshed less often so one open page cannot saturate API/DB resources.
    refetchInterval: (query) =>
      activeStatus(query.state.data?.status) ? ACTIVE_SCHEDULER_DETAIL_POLL_MS : false,
    refetchIntervalInBackground: false,
  });
}

export function useSchedulerExecutions(workspaceId: string | null, schedulerId: string) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "schedulers", schedulerId, "executions"],
    queryFn: () => schedulerService.executions(schedulerId),
    enabled: Boolean(workspaceId && schedulerId),
    refetchInterval: (query) => {
      const executions = query.state.data ?? [];
      return executions.some((execution) => activeStatus(execution.status))
        ? ACTIVE_EXECUTION_LIST_POLL_MS
        : false;
    },
    refetchIntervalInBackground: false,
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
    // The lightweight status query owns realtime progress. Full execution
    // detail is refreshed explicitly when its data version changes.
    refetchInterval: false,
    refetchIntervalInBackground: false,
  });
}

export function useSchedulerExecutionStatus(
  workspaceId: string | null,
  schedulerId: string,
  executionId: string,
) {
  return useQuery({
    queryKey: [
      "workspace",
      workspaceId,
      "schedulers",
      schedulerId,
      "executions",
      executionId,
      "status",
    ],
    queryFn: () => schedulerService.executionStatus(schedulerId, executionId),
    enabled: Boolean(workspaceId && schedulerId && executionId),
    refetchInterval: (query) =>
      activeStatus(query.state.data?.status) ? ACTIVE_EXECUTION_STATUS_POLL_MS : false,
    refetchIntervalInBackground: false,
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
