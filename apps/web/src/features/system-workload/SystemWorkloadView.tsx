"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Cpu,
  Database,
  Gauge,
  HardDrive,
  MemoryStick,
  Network,
  Pause,
  Play,
  RefreshCw,
  Server,
  Settings2,
  Timer,
  Users,
  Zap,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "../../components/ui/button";
import { AlertDialog } from "../../components/ui/alert-dialog";
import { Input } from "../../components/ui/input";
import { useWorkspaceStore } from "../../stores/workspace.store";
import { systemWorkloadService } from "./system-workload.service";
import type { SystemWorkloadDashboard, WorkloadPolicy } from "./system-workload.types";

const PERIODS: Array<{ value: SystemWorkloadDashboard["period"]; label: string }> = [
  { value: "15m", label: "15 menit" },
  { value: "1h", label: "1 jam" },
  { value: "6h", label: "6 jam" },
  { value: "24h", label: "24 jam" },
  { value: "7d", label: "7 hari" },
];

export function SystemWorkloadView() {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState<SystemWorkloadDashboard["period"]>("1h");
  const [confirmation, setConfirmation] = useState<"save" | "pause" | "resume" | null>(null);
  const query = useQuery({
    queryKey: ["system-workload", workspaceId, period],
    queryFn: () => systemWorkloadService.dashboard(period),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
    retry: 1,
  });
  const [policyOverrides, setPolicyOverrides] = useState<Partial<Omit<WorkloadPolicy, "paused">>>(
    {},
  );
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ["system-workload", workspaceId] });
  const control = useMutation({
    mutationFn: (paused: boolean) =>
      paused ? systemWorkloadService.pause() : systemWorkloadService.resume(),
    onSuccess: () => {
      setPolicyOverrides({});
      refresh();
    },
  });
  const save = useMutation({
    mutationFn: (value: Omit<WorkloadPolicy, "paused">) =>
      systemWorkloadService.updatePolicy(value),
    onSuccess: refresh,
  });

  if (query.error && !query.data)
    return (
      <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-6 text-sm text-red-300">
        Monitor tidak dapat dimuat. Periksa koneksi API dan hak akses, lalu coba lagi. Detail:{" "}
        {query.error.message}
      </div>
    );
  if (query.isLoading || !query.data)
    return (
      <div className="rounded-lg border border-border p-8 text-sm text-muted-foreground">
        Mengambil snapshot telemetri server dan workload...
      </div>
    );
  const data = query.data;
  const serverPolicy = Object.fromEntries(
    Object.entries(data.workload.policy).filter(([key]) => key !== "paused"),
  ) as Omit<WorkloadPolicy, "paused">;
  const policy = { ...serverPolicy, ...policyOverrides };
  const infra = data.infrastructure;
  const performance = data.workload.performance;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4">
        <div>
          <p className="font-mono text-xs text-primary">
            LIVE NODE · {String(infra.node.hostname ?? infra.node.id)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Diperbarui {formatDate(data.generatedAt)} · PostgreSQL{" "}
            {data.application.database.latencyMs} ms · RabbitMQ{" "}
            {data.workload.queueAdapter.connected ? "terhubung" : "tidak terhubung"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={period}
            onChange={(event) => setPeriod(event.target.value as typeof period)}
            className="h-9 rounded-md border border-input bg-background px-3 text-xs"
          >
            {PERIODS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            size="sm"
            onClick={() => query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw className={`mr-2 h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      <SectionTitle
        title="Infrastructure Metrics"
        subtitle="CPU, RAM, storage, network, node, dan GPU aktual"
      />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricCard
          icon={Cpu}
          label="CPU"
          value={`${infra.cpu.utilizationPercent}%`}
          detail={`${infra.cpu.perCore.length} logical core`}
          tone={tone(infra.cpu.utilizationPercent)}
        />
        <MetricCard
          icon={MemoryStick}
          label="RAM"
          value={`${infra.memory.utilizationPercent}%`}
          detail={`${formatBytes(infra.memory.usedBytes)} / ${formatBytes(infra.memory.totalBytes)}`}
          tone={tone(infra.memory.utilizationPercent)}
        />
        <MetricCard
          icon={HardDrive}
          label="Storage"
          value={`${infra.storage.utilizationPercent}%`}
          detail={`${formatBytes(infra.storage.availableBytes)} tersedia`}
          tone={tone(infra.storage.utilizationPercent)}
        />
        <MetricCard
          icon={Network}
          label="Network"
          value={`↓ ${formatRate(infra.network.rxBytesPerSecond)}`}
          detail={`↑ ${formatRate(infra.network.txBytesPerSecond)}`}
        />
        <MetricCard
          icon={Gauge}
          label="GPU"
          value={
            infra.gpu.available ? `${infra.gpu.utilizationPercent ?? "N/A"}%` : "Tidak tersedia"
          }
          detail={infra.gpu.devices[0]?.model ?? "Tidak terdeteksi pada node"}
        />
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Panel
          title="Tren resource historis"
          subtitle={`${data.history.length} titik telemetri tersimpan`}
        >
          <TrendChart points={data.history} />
        </Panel>
        <Panel title="CPU per core" subtitle={String(infra.node.cpuModel ?? "Processor")}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {infra.cpu.perCore.map((core) => (
              <div key={core.core} className="rounded border border-border p-2">
                <div className="flex justify-between font-mono text-[10px]">
                  <span>CORE {core.core}</span>
                  <span>{core.utilizationPercent}%</span>
                </div>
                <Bar value={core.utilizationPercent} />
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <SectionTitle
        title="Application Metrics"
        subtitle="Kesehatan API, database, service, dan proses aplikasi"
      />
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Aplikasi & service">
          <div className="grid gap-2 sm:grid-cols-2">
            <Info label="API PID" value={String(data.application.api.pid)} />
            <Info label="API uptime" value={duration(data.application.api.uptimeSeconds * 1000)} />
            <Info label="Node.js" value={data.application.api.nodeVersion} />
            <Info label="Database latency" value={`${data.application.database.latencyMs} ms`} />
          </div>
          <div className="mt-3 space-y-2">
            {data.application.services.map((service) => (
              <div
                key={service.id}
                className="flex items-center justify-between rounded border border-border px-3 py-2 text-xs"
              >
                <span>{service.service}</span>
                <Status value={service.status} />
              </div>
            ))}
          </div>
        </Panel>
        <Panel
          title="Adapter terdaftar"
          subtitle="Sistem baru cukup mendaftarkan endpoint/adapter metrics"
        >
          <div className="space-y-2">
            {data.adapters.map((adapter) => (
              <div
                key={`${adapter.type}-${adapter.name}`}
                className="flex items-center justify-between rounded border border-border px-3 py-2 text-xs"
              >
                <span>
                  <span className="font-mono text-primary">{adapter.type}</span> · {adapter.name}
                </span>
                <Status value={adapter.connected ? "CONNECTED" : "UNAVAILABLE"} />
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Container tidak ditampilkan sebagai aktif karena deployment ini belum mendaftarkan
            adapter container. Tidak ada data simulasi.
          </p>
        </Panel>
      </div>

      <SectionTitle
        title="Workload Metrics"
        subtitle="Job, queue, worker, scheduler, throughput, dan durasi"
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
        <MetricCard
          icon={Database}
          label="Queue"
          value={String(performance.queueLength)}
          detail={`${performance.averageWaitMs ? duration(performance.averageWaitMs) : "0 dtk"} avg wait`}
        />
        <MetricCard
          icon={Zap}
          label="Throughput"
          value={`${performance.throughputPerHour}/jam`}
          detail="Job completed"
        />
        <MetricCard
          icon={Timer}
          label="Avg duration"
          value={duration(performance.averageDurationMs)}
          detail="Per pekerjaan"
        />
        <MetricCard
          icon={Activity}
          label="Success"
          value={`${performance.successRatePercent}%`}
          detail={`Error ${performance.errorRatePercent}%`}
          tone={performance.errorRatePercent >= 10 ? "warn" : "good"}
        />
        <MetricCard
          icon={Users}
          label="Workers"
          value={String(data.workload.workers.length)}
          detail={`${data.workload.workers.filter((worker) => worker.healthy).length} heartbeat sehat`}
        />
        <MetricCard
          icon={Server}
          label="Consumers"
          value={String(data.workload.queueAdapter.consumerCount ?? 0)}
          detail={`Concurrency ${data.workload.policy.concurrency}`}
        />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Job terbaru">
          <JobTable jobs={data.workload.jobs.slice(0, 15)} />
        </Panel>
        <Panel title="Queue & worker">
          <QueueWorker data={data} />
        </Panel>
      </div>
      <Panel
        title="Scheduler / Cron"
        subtitle="Jadwal, eksekusi terakhir, retry, dan eksekusi berikutnya"
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="p-2">Scheduler</th>
                <th>Status</th>
                <th>Trigger</th>
                <th>Terakhir</th>
                <th>Berikutnya</th>
                <th>Retry</th>
              </tr>
            </thead>
            <tbody>
              {data.schedulers.map((scheduler) => (
                <tr key={scheduler.id} className="border-b border-border/60">
                  <td className="p-2 font-semibold">{scheduler.name}</td>
                  <td>
                    <Status value={scheduler.status} />
                  </td>
                  <td className="font-mono">
                    {scheduler.cronExpression ??
                      (scheduler.intervalSeconds
                        ? `${scheduler.intervalSeconds}s`
                        : scheduler.triggerType)}
                  </td>
                  <td>{scheduler.lastRunAt ? formatDate(scheduler.lastRunAt) : "-"}</td>
                  <td>{scheduler.nextRunAt ? formatDate(scheduler.nextRunAt) : "-"}</td>
                  <td>
                    {scheduler.maxRetries}× / {scheduler.retryDelaySeconds}s
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Peringatan aktif">
          {data.alerts.length ? (
            <div className="space-y-2">
              {data.alerts.map((alert, index) => (
                <div
                  key={`${alert.source}-${index}`}
                  className="flex gap-2 rounded border border-amber-500/30 bg-amber-500/5 p-3 text-xs"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>
                    <b>{alert.source}:</b> {alert.message}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-emerald-400">Tidak ada ambang peringatan yang terlampaui.</p>
          )}
        </Panel>
        <Panel title="Analisis bottleneck & kapasitas">
          {data.recommendations.map((item) => (
            <p key={item} className="mb-2 rounded border border-border p-3 text-xs leading-5">
              {item}
            </p>
          ))}
        </Panel>
      </div>

      <Panel
        title="Kontrol workload aman"
        subtitle="Perubahan memerlukan konfirmasi, RBAC system.manage, validasi batas, dan audit log"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {policyFields.map((field) => (
            <label key={field.key} className="space-y-1 text-xs">
              <span className="text-muted-foreground">{field.label}</span>
              <Input
                type="number"
                min={field.min}
                max={field.max}
                value={policy[field.key]}
                onChange={(event) =>
                  setPolicyOverrides({
                    ...policyOverrides,
                    [field.key]: Number(event.target.value),
                  })
                }
              />
            </label>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => setConfirmation("save")} disabled={save.isPending}>
            <Settings2 className="mr-2 h-4 w-4" />
            {save.isPending ? "Menerapkan" : "Simpan konfigurasi"}
          </Button>
          <Button
            variant={data.workload.policy.paused ? "default" : "destructive"}
            onClick={() => setConfirmation(data.workload.policy.paused ? "resume" : "pause")}
            disabled={control.isPending}
          >
            {data.workload.policy.paused ? (
              <Play className="mr-2 h-4 w-4" />
            ) : (
              <Pause className="mr-2 h-4 w-4" />
            )}
            {data.workload.policy.paused ? "Resume queue" : "Pause queue"}
          </Button>
        </div>
        {save.error && <p className="mt-2 text-xs text-red-400">{save.error.message}</p>}
      </Panel>

      <Panel title="Riwayat perubahan">
        <div className="space-y-2">
          {data.auditTrail.length ? (
            data.auditTrail.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap justify-between gap-2 border-b border-border py-2 text-xs"
              >
                <span>
                  <b>{entry.user.name}</b> · {entry.action}
                </span>
                <span className="text-muted-foreground">{formatDate(entry.createdAt)}</span>
              </div>
            ))
          ) : (
            <p className="text-xs text-muted-foreground">
              Belum ada perubahan konfigurasi workload.
            </p>
          )}
        </div>
      </Panel>
      <AlertDialog
        open={confirmation !== null}
        title={
          confirmation === "save"
            ? "Terapkan konfigurasi workload?"
            : confirmation === "pause"
              ? "Jeda antrean workload?"
              : "Lanjutkan antrean workload?"
        }
        description={
          confirmation === "save"
            ? "Perubahan batas workload akan diterapkan dan dicatat di audit log."
            : confirmation === "pause"
              ? "Job aktif tetap diselesaikan, tetapi job baru akan menunggu."
              : "Worker akan kembali mengambil job sesuai prioritas antrean."
        }
        confirmLabel={
          confirmation === "save" ? "Terapkan" : confirmation === "pause" ? "Jeda" : "Lanjutkan"
        }
        tone={confirmation === "pause" ? "destructive" : "default"}
        loading={save.isPending || control.isPending}
        onConfirm={() => {
          if (confirmation === "save")
            save.mutate(policy, { onSuccess: () => setConfirmation(null) });
          else if (confirmation)
            control.mutate(confirmation === "pause", { onSuccess: () => setConfirmation(null) });
        }}
        onOpenChange={(open) => {
          if (!open && !save.isPending && !control.isPending) setConfirmation(null);
        }}
      />
    </div>
  );
}

const policyFields: Array<{
  key: keyof Omit<WorkloadPolicy, "paused">;
  label: string;
  min: number;
  max: number;
}> = [
  { key: "minWorkers", label: "Minimum worker", min: 1, max: 32 },
  { key: "maxWorkers", label: "Maksimum worker", min: 1, max: 64 },
  { key: "concurrency", label: "Concurrency", min: 1, max: 32 },
  { key: "rateLimitPerMinute", label: "Rate limit / menit", min: 1, max: 1000 },
  { key: "timeoutSeconds", label: "Timeout (detik)", min: 60, max: 86400 },
  { key: "maxRetries", label: "Maksimum retry", min: 0, max: 10 },
  { key: "defaultPriority", label: "Prioritas default", min: 1, max: 5 },
  { key: "cpuWarningPercent", label: "Peringatan CPU (%)", min: 50, max: 95 },
  { key: "memoryWarningPercent", label: "Peringatan RAM (%)", min: 50, max: 95 },
  { key: "storageWarningPercent", label: "Peringatan storage (%)", min: 60, max: 98 },
  { key: "queueWarningDepth", label: "Peringatan panjang queue", min: 1, max: 10000 },
];

function SectionTitle({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div>
      <h2 className="font-mono text-sm font-bold uppercase tracking-wide text-primary">{title}</h2>
      <p className="text-xs text-muted-foreground">{subtitle}</p>
    </div>
  );
}
function Panel({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      {subtitle && <p className="mb-3 text-xs text-muted-foreground">{subtitle}</p>}
      <div className={subtitle ? "" : "mt-3"}>{children}</div>
    </section>
  );
}
function MetricCard({
  icon: Icon,
  label,
  value,
  detail,
  tone: color = "normal",
}: {
  icon: typeof Cpu;
  label: string;
  value: string;
  detail: string;
  tone?: "good" | "warn" | "bad" | "normal";
}) {
  const colors = {
    good: "text-emerald-400",
    warn: "text-amber-400",
    bad: "text-red-400",
    normal: "text-foreground",
  };
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Icon className="h-4 w-4 text-primary" />
        {label}
      </div>
      <p className={`mt-2 font-mono text-xl font-bold ${colors[color]}`}>{value}</p>
      <p className="mt-1 truncate text-[11px] text-muted-foreground" title={detail}>
        {detail}
      </p>
    </div>
  );
}
function Bar({ value }: { value: number }) {
  return (
    <div className="mt-2 h-1.5 overflow-hidden rounded bg-muted">
      <div
        className={`h-full ${value >= 90 ? "bg-red-500" : value >= 75 ? "bg-amber-400" : "bg-emerald-500"}`}
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  );
}
function Status({ value }: { value: string }) {
  const ok = /healthy|online|connected|completed|scheduled|idle|available/i.test(value);
  const bad = /failed|offline|unhealthy|timeout|unavailable/i.test(value);
  return (
    <span
      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${ok ? "border-emerald-500/30 text-emerald-400" : bad ? "border-red-500/30 text-red-400" : "border-amber-500/30 text-amber-300"}`}
    >
      {value}
    </span>
  );
}
function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-border p-3">
      <p className="text-[10px] uppercase text-muted-foreground">{label}</p>
      <p className="mt-1 font-mono text-xs">{value}</p>
    </div>
  );
}
function TrendChart({ points }: { points: Array<Record<string, string | number>> }) {
  const series = useMemo(() => points.slice(-120), [points]);
  if (series.length < 2)
    return (
      <div className="flex h-48 items-center justify-center text-xs text-muted-foreground">
        Histori sedang dikumpulkan dari telemetri nyata.
      </div>
    );
  const line = (key: string) =>
    series
      .map(
        (item, index) => `${(index / (series.length - 1)) * 100},${100 - Number(item[key] ?? 0)}`,
      )
      .join(" ");
  return (
    <div>
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="h-48 w-full rounded border border-border bg-background/50 p-2"
      >
        <polyline
          points={line("cpu.utilization")}
          fill="none"
          stroke="rgb(250 204 21)"
          strokeWidth="1.2"
          vectorEffect="non-scaling-stroke"
        />
        <polyline
          points={line("memory.utilization")}
          fill="none"
          stroke="rgb(56 189 248)"
          strokeWidth="1.2"
          vectorEffect="non-scaling-stroke"
        />
        <polyline
          points={line("storage.utilization")}
          fill="none"
          stroke="rgb(52 211 153)"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="mt-2 flex gap-4 text-[10px]">
        <span className="text-yellow-400">CPU</span>
        <span className="text-sky-400">RAM</span>
        <span className="text-emerald-400">Storage</span>
      </div>
    </div>
  );
}
function JobTable({ jobs }: { jobs: SystemWorkloadDashboard["workload"]["jobs"] }) {
  return (
    <div className="max-h-[420px] overflow-auto">
      <table className="w-full min-w-[600px] text-left text-xs">
        <thead className="sticky top-0 bg-card text-muted-foreground">
          <tr>
            <th className="p-2">Job</th>
            <th>Service</th>
            <th>Status</th>
            <th>Durasi</th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => (
            <tr key={`${job.kind}-${job.id}`} className="border-t border-border">
              <td className="max-w-[220px] truncate p-2" title={job.name}>
                {job.name}
              </td>
              <td>{job.service}</td>
              <td>
                <Status value={job.status} />
              </td>
              <td>{job.durationMs ? duration(job.durationMs) : "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function QueueWorker({ data }: { data: SystemWorkloadDashboard }) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Info
          label="Rabbit messages"
          value={String(data.workload.queueAdapter.messageCount ?? "N/A")}
        />
        <Info label="Consumer" value={String(data.workload.queueAdapter.consumerCount ?? "N/A")} />
      </div>
      <div className="max-h-[330px] space-y-2 overflow-auto">
        {data.workload.workers.length ? (
          data.workload.workers.map((worker) => (
            <div key={worker.id} className="rounded border border-border p-3 text-xs">
              <div className="flex justify-between">
                <b>{worker.workerId}</b>
                <Status value={worker.healthy ? worker.status : "STALE"} />
              </div>
              <p className="mt-1 text-muted-foreground">
                {worker.platform ?? "general"} · {worker.currentTask ?? "idle"}
              </p>
              <p className="mt-1 font-mono text-[10px]">
                done {worker.completedJobs} · failed {worker.failedJobs} · heartbeat{" "}
                {formatDate(worker.lastSeenAt)}
              </p>
            </div>
          ))
        ) : (
          <p className="text-xs text-muted-foreground">
            Belum ada worker yang mengirim heartbeat ke registry.
          </p>
        )}
      </div>
    </div>
  );
}
function tone(value: number): "good" | "warn" | "bad" {
  return value >= 90 ? "bad" : value >= 75 ? "warn" : "good";
}
function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / 1024 ** index).toFixed(index > 2 ? 1 : 0)} ${units[index]}`;
}
function formatRate(value: number) {
  return `${formatBytes(value)}/s`;
}
function duration(milliseconds: number) {
  if (!milliseconds) return "0 dtk";
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds} dtk`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}m ${seconds % 60}d`
    : `${Math.floor(minutes / 60)}j ${minutes % 60}m`;
}
function formatDate(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "short",
    timeStyle: "medium",
    timeZone: "Asia/Jakarta",
  }).format(new Date(value));
}
