"use client";

import {
  Activity,
  AlertTriangle,
  Boxes,
  CalendarDays,
  CheckCircle2,
  Database,
  Eye,
  FileSearch,
  Hash,
  Monitor,
  RefreshCw,
  Search,
  Server,
  X,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { KPICard } from "../../../components/common/KPICard";
import { LoadingState } from "../../../components/common/LoadingState";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Pagination } from "../../../components/ui/pagination";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { EngineResultView } from "../../engine/components/EngineResultView";
import { useMonitoring, useScrapingRunDetail, useScrapingRuns } from "../hooks/useMonitoring";
import type {
  MonitoringScrapingPlatform,
  MonitoringScrapingStatus,
} from "../types/monitoring.types";
import { ScrapingAnalysisPanel } from "./ScrapingAnalysisPanel";
import { IntelligenceTimeline } from "./IntelligenceTimeline";

function healthVariant(status: string) {
  if (status === "HEALTHY") return "success";
  if (status === "DEGRADED" || status === "UNKNOWN") return "warning";
  return "destructive";
}

function runVariant(status: MonitoringScrapingStatus) {
  if (status === "completed") return "success";
  if (["running", "queued", "retrying"].includes(status)) return "info";
  if (status === "failed" || status === "cancelled") return "destructive";
  return "outline";
}

function jakartaDate(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function recentDates() {
  return Array.from({ length: 5 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - index);
    return jakartaDate(date);
  });
}

function displayDate(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "full",
    timeZone: "Asia/Jakarta",
  }).format(new Date(`${value}T00:00:00+07:00`));
}

function displayTime(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(new Date(value));
}

export function MonitoringView() {
  const { activeWorkspaceId } = useWorkspaceStore();
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState<
    "keyword-analysis" | "hashtag-analysis" | "scraping" | "daily-analysis" | "system"
  >("keyword-analysis");
  const [date, setDate] = useState(jakartaDate());
  const [page, setPage] = useState(1);
  const [platform, setPlatform] = useState<MonitoringScrapingPlatform | "">("");
  const [runStatus, setRunStatus] = useState<MonitoringScrapingStatus | "">("");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const systemQuery = useMonitoring(activeWorkspaceId);
  const runsQuery = useScrapingRuns(activeWorkspaceId, {
    date,
    page,
    pageSize: 8,
    ...(platform ? { platform } : {}),
    ...(runStatus ? { status: runStatus } : {}),
  });
  const detailQuery = useScrapingRunDetail(activeWorkspaceId, selectedRunId);
  const dates = useMemo(() => recentDates(), []);

  useEffect(() => {
    const tab = searchParams.get("tab");
    if (tab === "daily-analysis" || tab === "scraping") {
      setActiveTab(tab);
    }
    const requestedDate = searchParams.get("date");
    if (/^\d{4}-\d{2}-\d{2}$/.test(requestedDate ?? "")) {
      setDate(requestedDate!);
    }
    const requestedRunId = searchParams.get("runId");
    if (requestedRunId) setSelectedRunId(requestedRunId);
  }, [searchParams]);

  if (!activeWorkspaceId) return <LoadingState />;

  const setFilterDate = (nextDate: string) => {
    setDate(nextDate);
    setPage(1);
    setSelectedRunId(null);
  };

  return (
    <div className="space-y-5">
      <div
        role="tablist"
        aria-label="Monitoring"
        className="flex gap-2 overflow-x-auto border-b border-border pb-1 scrollbar-none"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "keyword-analysis"}
          className={`flex h-10 shrink-0 items-center gap-2 border-b-2 px-4 font-mono text-xs font-bold tracking-wider uppercase transition-all ${
            activeTab === "keyword-analysis"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
          onClick={() => setActiveTab("keyword-analysis")}
        >
          <Search className="h-4 w-4" />
          Keyword Analysis
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "hashtag-analysis"}
          className={`flex h-10 shrink-0 items-center gap-2 border-b-2 px-4 font-mono text-xs font-bold tracking-wider uppercase transition-all ${
            activeTab === "hashtag-analysis"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
          onClick={() => setActiveTab("hashtag-analysis")}
        >
          <Hash className="h-4 w-4" />
          Hashtag Analysis
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "scraping"}
          className={`flex h-10 shrink-0 items-center gap-2 border-b-2 px-4 font-mono text-xs font-bold tracking-wider uppercase transition-all ${
            activeTab === "scraping"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
          onClick={() => setActiveTab("scraping")}
        >
          <FileSearch className="h-4 w-4" />
          Hasil Scraping
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "daily-analysis"}
          className={`flex h-10 shrink-0 items-center gap-2 border-b-2 px-4 font-mono text-xs font-bold tracking-wider uppercase transition-all ${
            activeTab === "daily-analysis"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
          onClick={() => setActiveTab("daily-analysis")}
        >
          <CalendarDays className="h-4 w-4" />
          Analisa Harian
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "system"}
          className={`flex h-10 shrink-0 items-center gap-2 border-b-2 px-4 font-mono text-xs font-bold tracking-wider uppercase transition-all ${
            activeTab === "system"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
          onClick={() => setActiveTab("system")}
        >
          <Activity className="h-4 w-4" />
          Kesehatan Sistem
        </button>
      </div>

      {activeTab === "keyword-analysis" ? (
        <ScrapingAnalysisPanel mode="keyword" source="report" />
      ) : activeTab === "hashtag-analysis" ? (
        <ScrapingAnalysisPanel mode="hashtag" source="report" />
      ) : activeTab === "scraping" ? (
        <>
          <section className="space-y-4">
            <IntelligenceTimeline
              dates={dates}
              selectedDate={date}
              onSelectDate={setFilterDate}
              runsData={runsQuery.data}
              isLoading={runsQuery.isFetching}
            />
          </section>

          <div className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row">
            <select
              value={platform}
              onChange={(event) => {
                setPlatform(event.target.value as MonitoringScrapingPlatform | "");
                setPage(1);
              }}
              className="h-9 rounded-md border border-input bg-background px-3 text-xs"
            >
              <option value="">Semua platform</option>
              <option value="instagram">Instagram</option>
              <option value="tiktok">TikTok</option>
              <option value="twitter">Twitter/X</option>
              <option value="news">News</option>
            </select>
            <select
              value={runStatus}
              onChange={(event) => {
                setRunStatus(event.target.value as MonitoringScrapingStatus | "");
                setPage(1);
              }}
              className="h-9 rounded-md border border-input bg-background px-3 text-xs"
            >
              <option value="">Semua status</option>
              <option value="queued">Queued</option>
              <option value="running">Running</option>
              <option value="completed">Completed</option>
              <option value="failed">Failed</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <Button
              size="sm"
              variant="outline"
              className="gap-2 sm:ml-auto"
              onClick={() => runsQuery.refetch()}
              disabled={runsQuery.isFetching}
            >
              <RefreshCw className={`h-4 w-4 ${runsQuery.isFetching ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>

          {runsQuery.isError ? (
            <ErrorAlert
              title="Hasil scraping tidak dapat dimuat"
              message={runsQuery.error.message}
              onRetry={() => runsQuery.refetch()}
            />
          ) : null}

          {runsQuery.data ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <KPICard
                  title="Total job"
                  value={runsQuery.data.total}
                  icon={<FileSearch className="h-4 w-4" />}
                />
                <KPICard
                  title="Completed"
                  value={runsQuery.data.counts.completed}
                  icon={<CheckCircle2 className="h-4 w-4" />}
                />
                <KPICard
                  title="Berjalan"
                  value={runsQuery.data.counts.running}
                  icon={<Activity className="h-4 w-4" />}
                />
                <KPICard
                  title="Gagal"
                  value={runsQuery.data.counts.failed}
                  icon={<XCircle className="h-4 w-4" />}
                />
              </div>

              <Card>
                <CardHeader className="border-b border-border p-5">
                  <CardTitle className="text-base">
                    Hasil {displayDate(runsQuery.data.date)}
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-5">
                  {runsQuery.data.items.length === 0 ? (
                    <EmptyState
                      icon={<FileSearch className="h-10 w-10 text-muted-foreground" />}
                      title="Belum ada hasil"
                      description="Tidak ada job scraping pada tanggal dan filter ini."
                    />
                  ) : (
                    <div className="divide-y divide-border">
                      {runsQuery.data.items.map((run) => (
                        <div
                          key={run.id}
                          className="grid gap-3 py-4 first:pt-0 last:pb-0 lg:grid-cols-[1fr_150px_120px_auto] lg:items-center"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-semibold capitalize">{run.platform}</p>
                              <Badge variant={runVariant(run.status)}>{run.status}</Badge>
                              <Badge variant="outline">{run.mode}</Badge>
                            </div>
                            <p className="mt-1 truncate text-sm">
                              {run.mode === "hashtag" ? "#" : ""}
                              {run.query}
                            </p>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {run.investigation.title} - {displayTime(run.createdAt)}
                            </p>
                            {run.errorMessage ? (
                              <p className="mt-1 text-xs text-destructive">{run.errorMessage}</p>
                            ) : null}
                          </div>
                          <div>
                            <p className="text-[10px] uppercase text-muted-foreground">Diminta</p>
                            <p className="text-sm font-semibold tabular-nums">
                              {run.requestedPosts ?? "-"}{" "}
                              {run.platform === "news" ? "artikel" : "postingan"}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] uppercase text-muted-foreground">Ditemukan</p>
                            <p className="text-sm font-semibold tabular-nums">{run.records}</p>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            className="gap-2"
                            disabled={!run.resultAvailable}
                            title={
                              run.resultAvailable ? "Lihat hasil scraping" : "Hasil belum tersedia"
                            }
                            onClick={() =>
                              setSelectedRunId((current) => (current === run.id ? null : run.id))
                            }
                          >
                            <Eye className="h-4 w-4" />
                            Hasil
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Pagination
                page={runsQuery.data.page}
                totalPages={runsQuery.data.totalPages}
                disabled={runsQuery.isFetching}
                label="Daftar job scraping"
                onPageChange={(nextPage) => {
                  setPage(nextPage);
                  setSelectedRunId(null);
                }}
              />
            </>
          ) : runsQuery.isLoading ? (
            <LoadingState />
          ) : null}

          {selectedRunId ? (
            <Card>
              <CardHeader className="flex-row items-center justify-between border-b border-border p-5">
                <CardTitle className="text-base">Detail hasil scraping</CardTitle>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8"
                  aria-label="Tutup detail"
                  title="Tutup detail"
                  onClick={() => setSelectedRunId(null)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </CardHeader>
              <CardContent className="p-5">
                {detailQuery.isLoading ? <LoadingState /> : null}
                {detailQuery.isError ? (
                  <ErrorAlert
                    title="Detail hasil tidak dapat dimuat"
                    message={detailQuery.error.message}
                    onRetry={() => detailQuery.refetch()}
                  />
                ) : null}
                {detailQuery.data ? <EngineResultView result={detailQuery.data} /> : null}
              </CardContent>
            </Card>
          ) : null}
        </>
      ) : activeTab === "daily-analysis" ? (
        <DailyAnalysisPanel
          initialMode={searchParams.get("mode") === "hashtag" ? "hashtag" : "keyword"}
          {...(searchParams.get("date") ? { initialDate: searchParams.get("date")! } : {})}
        />
      ) : (
        <SystemHealthPanel query={systemQuery} />
      )}
    </div>
  );
}

function DailyAnalysisPanel({
  initialMode,
  initialDate,
}: {
  initialMode: "keyword" | "hashtag";
  initialDate?: string;
}) {
  const [mode, setMode] = useState<"keyword" | "hashtag">(initialMode);
  return (
    <div className="space-y-4">
      <div className="flex w-fit rounded-md border border-border bg-muted/30 p-1">
        <button
          type="button"
          className={`h-8 rounded px-3 text-xs font-semibold ${
            mode === "keyword" ? "bg-primary text-primary-foreground" : "text-muted-foreground"
          }`}
          onClick={() => setMode("keyword")}
        >
          Keyword
        </button>
        <button
          type="button"
          className={`h-8 rounded px-3 text-xs font-semibold ${
            mode === "hashtag" ? "bg-primary text-primary-foreground" : "text-muted-foreground"
          }`}
          onClick={() => setMode("hashtag")}
        >
          Hashtag
        </button>
      </div>
      <ScrapingAnalysisPanel
        key={`${mode}-${initialDate ?? "today"}`}
        mode={mode}
        source="scheduler"
        {...(initialDate ? { initialDate } : {})}
      />
    </div>
  );
}

function SystemHealthPanel({ query }: { query: ReturnType<typeof useMonitoring> }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const services = useMemo(
    () =>
      (query.data?.services ?? []).filter(
        (service) =>
          (status === "ALL" || service.status === status) &&
          service.service.toLowerCase().includes(search.toLowerCase()),
      ),
    [query.data?.services, search, status],
  );

  if (query.isLoading) return <LoadingState />;
  if (query.isError) {
    return (
      <ErrorAlert
        title="Monitoring tidak dapat dimuat"
        message={query.error.message}
        onRetry={() => query.refetch()}
      />
    );
  }
  if (!query.data) return <LoadingState />;

  const { counts } = query.data;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KPICard
          title="System Health"
          value={query.data.systemHealth}
          icon={<Activity className="h-4 w-4" />}
        />
        <KPICard title="Runtime" value={counts.runtimes} icon={<Server className="h-4 w-4" />} />
        <KPICard title="Browser" value={counts.browsers} icon={<Monitor className="h-4 w-4" />} />
        <KPICard title="Engine" value={counts.engines} icon={<Boxes className="h-4 w-4" />} />
      </div>

      <div className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Cari service"
          className="max-w-sm"
        />
        <select
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          className="h-9 rounded-md border border-input bg-background px-3 text-xs"
        >
          <option value="ALL">Semua health</option>
          <option value="HEALTHY">Healthy</option>
          <option value="DEGRADED">Degraded</option>
          <option value="UNHEALTHY">Unhealthy</option>
          <option value="OFFLINE">Offline</option>
        </select>
        <Button
          size="sm"
          variant="outline"
          className="gap-2 sm:ml-auto"
          onClick={() => query.refetch()}
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Service Health</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {services.length === 0 ? (
            <EmptyState
              icon={<Database className="h-10 w-10 text-muted-foreground" />}
              title="Tidak ada service"
              description="Belum ada hasil health check yang sesuai filter."
            />
          ) : (
            services.map((service) => (
              <div
                key={service.id}
                className="grid gap-2 border-b border-border py-3 text-xs last:border-0 sm:grid-cols-[1fr_130px_140px] sm:items-center"
              >
                <div>
                  <p className="font-semibold capitalize">{service.service}</p>
                  <p className="text-muted-foreground">
                    {service.metadata?.message ?? "Health endpoint responded"}
                  </p>
                </div>
                <Badge variant={healthVariant(service.status)} className="w-fit">
                  {service.status}
                </Badge>
                <p className="text-muted-foreground">{service.metadata?.latencyMs ?? 0} ms</p>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <AlertTriangle className="h-4 w-4 text-warning" />
            Incident Detection
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {query.data.incidents.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Tidak ada incident aktif.
            </p>
          ) : (
            query.data.incidents.map((incident) => (
              <div
                key={incident.id}
                className="flex flex-col gap-2 border-b border-border py-3 last:border-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="text-sm font-semibold">{incident.title}</p>
                  <p className="text-xs text-muted-foreground">{incident.source}</p>
                </div>
                <Badge variant={incident.severity === "CRITICAL" ? "destructive" : "warning"}>
                  {incident.severity}
                </Badge>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </>
  );
}
