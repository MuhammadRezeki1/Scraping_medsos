"use client";

import { BrainCircuit, RefreshCw } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { LoadingState } from "../../../components/common/LoadingState";
import { AlertDialog } from "../../../components/ui/alert-dialog";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Pagination } from "../../../components/ui/pagination";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { useScrapingAnalysis } from "../hooks/useMonitoring";

// Secondary Intelligence Workspace Component
import { MonitoringWorkspace } from "./workspace/MonitoringWorkspace";

function jakartaDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function ScrapingAnalysisPanel({
  mode,
  source = "report",
  initialDate,
}: {
  mode: "keyword" | "hashtag";
  source?: "report" | "scheduler";
  initialDate?: string;
}) {
  const { activeWorkspaceId } = useWorkspaceStore();
  const [date, setDate] = useState(initialDate ?? jakartaDate());
  const [hour, setHour] = useState("");
  const [page, setPage] = useState(1);
  const [copyAlertOpen, setCopyAlertOpen] = useState(false);

  const query = useScrapingAnalysis(activeWorkspaceId, {
    mode,
    date,
    page,
    pageSize: 6,
    ...(source === "scheduler" ? { source } : {}),
    ...(hour ? { hour: Number(hour) } : {}),
  });

  return (
    <div className="space-y-6">
      {/* Top Controls Header Bar */}
      <section className="flex flex-col gap-4 border-b border-slate-200 dark:border-slate-800 pb-4 lg:flex-row lg:items-end">
        <div className="w-full space-y-1 lg:w-56">
          <label
            htmlFor={`${mode}-analysis-date`}
            className="font-mono text-xs font-bold uppercase tracking-wider text-muted-foreground"
          >
            Tanggal Analisis
          </label>
          <Input
            id={`${mode}-analysis-date`}
            type="date"
            value={date}
            onChange={(event) => {
              setDate(event.target.value);
              setPage(1);
            }}
            className="font-mono text-xs"
          />
        </div>
        <div className="w-full space-y-1 lg:w-48">
          <label
            htmlFor={`${mode}-analysis-hour`}
            className="font-mono text-xs font-bold uppercase tracking-wider text-muted-foreground"
          >
            Jam WIB
          </label>
          <select
            id={`${mode}-analysis-hour`}
            value={hour}
            onChange={(event) => {
              setHour(event.target.value);
              setPage(1);
            }}
            className="h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground"
          >
            <option value="">Semua jam</option>
            {Array.from({ length: 24 }, (_, value) => (
              <option key={value} value={value}>
                {String(value).padStart(2, "0")}:00 - {String(value).padStart(2, "0")}:59
              </option>
            ))}
          </select>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="gap-2 font-mono text-xs lg:ml-auto"
          onClick={() => query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw className={query.isFetching ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
          Refresh Stream
        </Button>
      </section>

      {query.isLoading ? <LoadingState /> : null}
      {query.isError ? (
        <ErrorAlert
          title="Analisis scraping tidak dapat dimuat"
          message={query.error.message}
          onRetry={() => query.refetch()}
        />
      ) : null}

      {query.data?.items.length === 0 ? (
        <EmptyState
          icon={<BrainCircuit className="h-10 w-10 text-muted-foreground" />}
          title={
            source === "scheduler"
              ? `Belum ada analisa harian ${mode}`
              : `Belum ada ${mode} analysis`
          }
          description={
            source === "scheduler"
              ? "Analisa harian akan tampil setelah scheduler laporan harian selesai scraping dan summarize AI."
              : "Analisis akan tampil setelah hasil scraping diringkas oleh AI dan laporan disimpan."
          }
        />
      ) : null}

      {/* Workspace items listing */}
      <div className="space-y-8">
        {query.data?.items.map((item) => (
          <MonitoringWorkspace key={item.id} item={item} onCopyWA={() => setCopyAlertOpen(true)} />
        ))}
      </div>

      {query.data ? (
        <Pagination
          page={query.data.page}
          totalPages={query.data.totalPages}
          disabled={query.isFetching}
          label={`${mode} analysis`}
          onPageChange={setPage}
        />
      ) : null}

      <AlertDialog
        open={copyAlertOpen}
        title="Format WhatsApp tersalin"
        description="Brief eksekutif ringkas siap ditempel langsung ke WhatsApp."
        confirmLabel="Tutup"
        hideCancel
        tone="success"
        onConfirm={() => setCopyAlertOpen(false)}
        onOpenChange={setCopyAlertOpen}
      />
    </div>
  );
}
