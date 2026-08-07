"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Clock3, HeartPulse, RefreshCw, ServerCog, ShieldAlert } from "lucide-react";
import { ErrorAlert } from "../../components/common/ErrorAlert";
import { LoadingState } from "../../components/common/LoadingState";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Progress } from "../../components/ui/progress";
import { useWorkspaceStore } from "../../stores/workspace.store";
import { adaptiveReliabilityService } from "./adaptive-reliability.service";

function duration(milliseconds: number | null) {
  if (!milliseconds) return "-";
  if (milliseconds < 60_000) return `${Math.round(milliseconds / 1000)} detik`;
  return `${Math.round(milliseconds / 60_000)} menit`;
}

function wib(value: string) {
  return new Date(value).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
}

export function AdaptiveReliabilityView() {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["workspace", workspaceId, "adaptive-reliability"],
    queryFn: adaptiveReliabilityService.dashboard,
    enabled: Boolean(workspaceId),
    refetchInterval: 5_000,
  });
  const healthCheck = useMutation({
    mutationFn: adaptiveReliabilityService.checkHealth,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["workspace", workspaceId, "adaptive-reliability"],
      }),
  });

  if (!workspaceId || query.isLoading) return <LoadingState />;
  if (query.isError) {
    return (
      <ErrorAlert
        title="Adaptive Reliability tidak dapat dimuat"
        message={query.error.message}
        onRetry={() => query.refetch()}
      />
    );
  }
  const data = query.data;
  if (!data) return null;

  const cards = [
    ["Mission Duration", duration(data.missions[0]?.durationMs ?? null)],
    ["Worker Busy", `${data.metrics.workerBusyPercent.toFixed(0)}%`],
    ["Success Ratio", `${data.metrics.successRate.toFixed(1)}%`],
    ["Retry Count", String(data.metrics.retryCount)],
    ["Dataset Growth", String(data.metrics.datasetGrowth)],
  ];

  return (
    <div className="space-y-5">
      <section className="grid gap-3 md:grid-cols-5">
        {cards.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border bg-card p-4">
            <p className="font-mono text-[10px] uppercase text-muted-foreground">{label}</p>
            <p className="mt-2 text-xl font-bold">{value}</p>
          </div>
        ))}
      </section>

      <section className="rounded-lg border border-border bg-card p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-bold"><HeartPulse className="h-4 w-4 text-primary" />Platform Health</h2>
            <p className="text-xs text-muted-foreground">Endpoint, latency, login, rate limit, selector, dan availability realtime.</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => healthCheck.mutate()} disabled={healthCheck.isPending}>
            <RefreshCw className="mr-2 h-4 w-4" />Periksa Sekarang
          </Button>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {data.health.map((item) => (
            <div key={item.id} className="rounded-md border border-border p-3 text-xs">
              <div className="flex items-center justify-between"><strong className="uppercase">{item.platform}</strong><Badge variant={item.httpStatus && item.httpStatus < 400 ? "success" : "destructive"}>{item.httpStatus ?? "OFFLINE"}</Badge></div>
              <Progress value={item.availability} className="my-3" />
              <p>Availability {item.availability.toFixed(1)}% · {item.latencyMs ?? 0}ms</p>
              <p className="mt-1 text-muted-foreground">{item.failureCode ?? item.selectorStatus ?? "HEALTHY"}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-border bg-card p-5">
          <h2 className="mb-3 flex items-center gap-2 font-bold"><ServerCog className="h-4 w-4 text-primary" />Worker Status</h2>
          <div className="space-y-2 text-xs">
            {data.workers.length === 0 ? <p className="text-muted-foreground">Belum ada heartbeat worker.</p> : data.workers.map((worker) => (
              <div key={worker.workerId} className="rounded-md border border-border p-3">
                <div className="flex justify-between"><strong>{worker.workerId}</strong><Badge variant="outline">{worker.status}</Badge></div>
                <p className="mt-1">{worker.platform ?? "-"} · {worker.currentTask ?? "Idle"}</p>
                <Progress value={worker.busyPercent} className="mt-2" />
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-card p-5">
          <h2 className="mb-3 flex items-center gap-2 font-bold"><ShieldAlert className="h-4 w-4 text-primary" />Failure Analysis</h2>
          <div className="flex flex-wrap gap-2">
            {data.failures.length === 0 ? <p className="text-xs text-muted-foreground">Belum ada failure terklasifikasi.</p> : data.failures.map((failure) => <Badge key={failure.code} variant="outline">{failure.code} {failure.count}</Badge>)}
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-border bg-card p-5">
        <h2 className="mb-3 flex items-center gap-2 font-bold"><Activity className="h-4 w-4 text-primary" />Adaptive Planner · Dataset Validation · Realtime Progress</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="font-mono uppercase text-muted-foreground"><tr className="border-b border-border"><th className="p-2">Mission</th><th className="p-2">Validation</th><th className="p-2">Success</th><th className="p-2">Growth</th><th className="p-2">Queue</th><th className="p-2">Duration</th></tr></thead>
            <tbody>{data.missions.map((mission) => <tr key={mission.executionId} className="border-b border-border/60"><td className="p-2 font-mono">{mission.executionId}</td><td className="p-2"><Badge variant="outline">{mission.validationStatus}</Badge></td><td className="p-2">{mission.successRate.toFixed(1)}%</td><td className="p-2">{mission.datasetGrowth}</td><td className="p-2">{duration(mission.queueTimeMs)}</td><td className="p-2">{duration(mission.durationMs)}</td></tr>)}</tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border border-border bg-card p-5">
        <h2 className="mb-3 flex items-center gap-2 font-bold"><Clock3 className="h-4 w-4 text-primary" />Mission Timeline · Retry Timeline · Retrieval Trace</h2>
        <div className="space-y-2">
          {data.traces.length === 0 ? <p className="text-xs text-muted-foreground">Trace akan muncul ketika mission berikutnya berjalan.</p> : data.traces.map((trace) => (
            <div key={trace.id} className="grid gap-2 rounded-md border border-border p-3 text-xs md:grid-cols-[170px_1fr_130px_110px]">
              <span className="font-mono text-muted-foreground">{wib(trace.createdAt)} WIB</span>
              <span><strong>{trace.event}</strong> · {trace.keyword ?? "mission"}</span>
              <span>{trace.platform ?? "-"} / {trace.layer ?? "-"}</span>
              <Badge variant="outline">{trace.failureCode ?? trace.status}</Badge>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
