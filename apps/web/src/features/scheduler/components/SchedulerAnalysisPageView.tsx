"use client";

import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  LoaderCircle,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertDialog } from "../../../components/ui/alert-dialog";
import { Badge } from "../../../components/ui/badge";
import { Button, buttonVariants } from "../../../components/ui/button";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { LoadingState } from "../../../components/common/LoadingState";
import { cn } from "../../../lib/utils";
import { downloadJson, jsonFilename } from "../../../lib/download-json";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { usePermission } from "../../auth/hooks/usePermission";
import { copyText } from "../../report/utils/executive-brief";
import { useSchedulerExecutionDetail, useSchedulerReanalysis } from "../hooks/useSchedulers";
import { schedulerService } from "../services/scheduler.service";
import {
  buildSchedulerWhatsAppBrief,
  saveSchedulerExecutivePdf,
} from "../utils/scheduler-report-export";
import { DailyReportWorkspace } from "./DailyReportWorkspace";

function isExtractiveFallbackSentiment(value: string): boolean {
  const normalized = value.trim().toLocaleLowerCase("id-ID");
  return normalized.includes("ekstraktif") || normalized === "campuran/netral";
}

export function SchedulerAnalysisPageView({
  schedulerId,
  executionId,
}: {
  schedulerId: string;
  executionId: string;
}) {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const { can } = usePermission();
  const detail = useSchedulerExecutionDetail(workspaceId, schedulerId, executionId);
  const refetchDetail = detail.refetch;
  const reanalysis = useSchedulerReanalysis(workspaceId, schedulerId, executionId);
  const [notice, setNotice] = useState<"copy" | "pdf" | "reanalyze" | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [resumedReanalysis, setResumedReanalysis] = useState(false);

  useEffect(() => {
    if (!workspaceId) return;
    const jobId = schedulerService.storedReanalysisJob(schedulerId, executionId);
    if (!jobId) return;
    let active = true;
    const resume = async () => {
      setResumedReanalysis(true);
      try {
        const result = await schedulerService.resumeReanalysis(schedulerId, executionId, jobId);
        if (!active) return;
        setSelectedReportId(result.dailyReport?.id ?? null);
        const refreshed = await refetchDetail();
        if (!active) return;
        setSelectedReportId(refreshed.data?.dailyReport?.id ?? null);
        setNotice("reanalyze");
      } catch {
        schedulerService.clearReanalysis(schedulerId, executionId, jobId);
      } finally {
        if (active) setResumedReanalysis(false);
      }
    };
    void resume();
    return () => {
      active = false;
    };
  }, [executionId, refetchDetail, schedulerId, workspaceId]);

  if (!workspaceId || detail.isLoading) return <LoadingState />;
  if (detail.isError) {
    return (
      <ErrorAlert
        title="Analisis pantau harian tidak dapat dimuat"
        message={detail.error.message}
        onRetry={() => detail.refetch()}
      />
    );
  }
  if (!detail.data) return null;

  const history = detail.data.analysisHistory ?? [];
  const report = history.find((entry) => entry.id === selectedReportId) ?? detail.data.dailyReport;
  const isAnalyzing = reanalysis.isPending || resumedReanalysis;
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex items-center gap-3">
          <Link
            href={`/schedulers/${schedulerId}`}
            className={cn(buttonVariants({ variant: "outline", size: "icon" }))}
            title="Kembali ke hasil pantau harian"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-primary" />
              <h1 className="text-xl font-bold">Laporan Analisis Harian</h1>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Temuan analitis yang dapat ditelusuri ke data pendukung dari satu siklus eksekusi.
            </p>
          </div>
        </div>
        <Button variant="outline" size="icon" title="Muat ulang" onClick={() => detail.refetch()}>
          <RefreshCw className="h-4 w-4" />
        </Button>
      </header>

      {report ? (
        <>
          <section className="min-w-0 space-y-5 overflow-hidden rounded-md border border-border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="break-words text-lg font-bold [overflow-wrap:anywhere]">
                  {report.title}
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatDate(report.updatedAt)} | {report.sources.length} postingan terhimpun
                </p>
              </div>
              <div className="flex min-w-0 flex-wrap gap-2">
                {!isExtractiveFallbackSentiment(report.sentiment) ? (
                  <Badge
                    className="max-w-full whitespace-normal break-words text-left [overflow-wrap:anywhere]"
                    variant="info"
                  >
                    {report.sentiment}
                  </Badge>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-2"
                  disabled={isAnalyzing}
                  onClick={() =>
                    reanalysis.mutate(undefined, {
                      onSuccess: async (result) => {
                        setSelectedReportId(result.dailyReport?.id ?? null);
                        const refreshed = await detail.refetch();
                        setSelectedReportId(refreshed.data?.dailyReport?.id ?? null);
                        setNotice("reanalyze");
                      },
                    })
                  }
                >
                  {isAnalyzing ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                  {isAnalyzing ? "Menganalisis..." : "Analisis Ulang"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-2"
                  onClick={() => {
                    saveSchedulerExecutivePdf(report);
                    setNotice("pdf");
                  }}
                >
                  <Download className="h-4 w-4" />
                  PDF
                </Button>
                {(can("data.export") || can("report.export")) && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-2"
                    title="Unduh seluruh data eksekusi dan laporan ini sebagai JSON"
                    onClick={() =>
                      downloadJson(jsonFilename(`schedule-${report.title}`), {
                        schemaVersion: 1,
                        source: "schedule_execution",
                        exportedAt: new Date().toISOString(),
                        execution: detail.data,
                        selectedReport: report,
                      })
                    }
                  >
                    <Download className="h-4 w-4" />
                    JSON
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-2"
                  disabled={isAnalyzing}
                  onClick={async () => {
                    await copyText(
                      buildSchedulerWhatsAppBrief(report, {
                        schedulerId,
                        executionId,
                        origin: window.location.origin,
                        executionStartedAt: detail.data.startedAt,
                        executionFinishedAt: detail.data.finishedAt,
                      }),
                    );
                    setNotice("copy");
                  }}
                >
                  <Copy className="h-4 w-4" />
                  Copy WA
                </Button>
              </div>
            </div>

            {report.aiDegraded ? (
              <div className="min-w-0 rounded-md border border-amber-500/35 bg-amber-500/10 p-3 text-sm text-amber-200">
                <div className="min-w-0 break-words [overflow-wrap:anywhere]">
                  <p className="font-semibold">Koneksi AI belum stabil.</p>
                  <p className="mt-0.5 text-xs text-amber-100/80">
                    {report.aiProviderWarning ||
                      "Laporan tetap dibuat dari data valid menggunakan analisis lokal terstruktur."}
                  </p>
                </div>
              </div>
            ) : report.aiModel ? (
              <div className="flex items-center gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                AI terhubung · {report.aiModel}
              </div>
            ) : null}

            <AnalysisText title="Konteks Analisis" value={report.context} />
            {report.proContra.overview ? (
              <div className="space-y-3">
                <AnalysisText title="Analisis Pro dan Kontra" value={report.proContra.overview} />
                <div className="grid min-w-0 gap-4 xl:grid-cols-3">
                  <AnalysisText
                    title={`Pro (${report.proContra.proCount})`}
                    value={report.proContra.proAnalysis}
                  />
                  <AnalysisText
                    title={`Kontra (${report.proContra.kontraCount})`}
                    value={report.proContra.kontraAnalysis}
                  />
                  <AnalysisText
                    title={`Netral (${report.proContra.neutralCount})`}
                    value={report.proContra.neutralAnalysis}
                  />
                </div>
              </div>
            ) : null}
            <AnalysisText title="Gambaran Umum" value={report.summary} prominent />
            <div className="grid min-w-0 gap-4 xl:grid-cols-3">
              <AnalysisList title="Isu Utama" items={report.issues} />
              <AnalysisList title="Temuan" items={report.findings} />
              <AnalysisList title="Kebutuhan Analisis Lanjutan" items={report.recommendations} />
            </div>
          </section>

          <section className="space-y-4 rounded-md border border-border bg-card p-5">
            <h2 className="text-lg font-bold">Laporan Eksekutif</h2>
            <AnalysisText
              title="Ringkasan Eksekutif"
              value={report.executiveSummary}
              prominent
              sourceLinksAtBottom
              fallbackSources={report.sources.map((source, index) => ({
                label: `SOURCE ${index + 1}`,
                url: source.url,
              }))}
            />
            <div className="grid gap-4 lg:grid-cols-2">
              <AnalysisText title="Gambaran Situasi" value={report.situationOverview} />
              <AnalysisText title="Penilaian Dampak" value={report.impactAssessment} />
              <AnalysisText title="Ancaman dan Risiko" value={report.threatAssessment} />
              <AnalysisText title="Proyeksi" value={report.outlook} />
              <AnalysisList title="Penilaian Kunci" items={report.keyJudgments} />
              <AnalysisList title="Tindakan Prioritas" items={report.priorityActions} />
            </div>
          </section>

          {history.length > 0 && (
            <section className="rounded-md border border-border bg-card p-5">
              <h2 className="text-sm font-semibold">Riwayat Analisis</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Setiap analisis ulang membuat versi baru tanpa mengubah hasil scraping eksekusi.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {history.map((entry, index) => (
                  <Button
                    key={entry.id}
                    size="sm"
                    variant={report.id === entry.id ? "default" : "outline"}
                    onClick={() => setSelectedReportId(entry.id)}
                  >
                    {index === 0 ? "Versi terbaru" : `Versi ${history.length - index}`} ·{" "}
                    {formatDate(entry.updatedAt)}
                  </Button>
                ))}
              </div>
            </section>
          )}
        </>
      ) : (
        <div className="rounded-md border border-dashed border-border p-10 text-center">
          <Sparkles className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-sm font-semibold">Analisis AI belum tersedia</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Eksekusi masih berjalan atau belum memiliki sumber yang cukup.
          </p>
        </div>
      )}

      <section className="rounded-md border border-border bg-card p-5">
        <DailyReportWorkspace
          detail={detail.data}
          schedulerId={schedulerId}
          executionId={executionId}
        />
      </section>

      <AlertDialog
        open={notice !== null}
        title={
          notice === "copy"
            ? "Ringkasan WhatsApp tersalin"
            : notice === "reanalyze"
              ? "Analisis ulang selesai"
              : "PDF berhasil dibuat"
        }
        description={
          notice === "copy"
            ? "Brief eksekutif singkat siap ditempel ke WhatsApp."
            : notice === "reanalyze"
              ? "Versi terbaru tersimpan dan versi sebelumnya tetap tersedia di riwayat."
              : "Laporan analisis dan sumber sudah disimpan sebagai PDF."
        }
        confirmLabel="Tutup"
        hideCancel
        tone="success"
        onConfirm={() => setNotice(null)}
        onOpenChange={(open) => !open && setNotice(null)}
      />
      {reanalysis.isError && (
        <ErrorAlert
          title="Analisis ulang gagal"
          message={reanalysis.error.message}
          onRetry={() => reanalysis.mutate()}
        />
      )}
    </div>
  );
}

function AnalysisText({
  title,
  value,
  prominent = false,
  sourceLinksAtBottom = false,
  fallbackSources = [],
}: {
  title: string;
  value: string;
  prominent?: boolean;
  sourceLinksAtBottom?: boolean;
  fallbackSources?: Array<{ label: string; url: string }>;
}) {
  const separated = sourceLinksAtBottom ? separateSourceLinks(value) : null;
  const supportingSources =
    separated && separated.sources.length > 0
      ? separated.sources
      : deduplicateSources(fallbackSources);
  return (
    <div
      className={`min-w-0 overflow-hidden rounded-md border border-border ${prominent ? "bg-primary/5" : "bg-background"} p-4`}
    >
      <h3 className="text-xs font-bold uppercase text-primary">{title}</h3>
      <p className="mt-2 whitespace-pre-line break-words text-sm leading-6 text-foreground [overflow-wrap:anywhere]">
        {separated?.text || value || "Belum ada analisis."}
      </p>
      {sourceLinksAtBottom && supportingSources.length > 0 ? (
        <details className="group mt-4 border-t border-border pt-3">
          <summary className="cursor-pointer list-none text-[11px] font-bold uppercase tracking-wider text-muted-foreground transition-colors hover:text-primary">
            Tautan sumber pendukung ({supportingSources.length})
          </summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {supportingSources.map((source) => (
              <a
                key={`${source.label}-${source.url}`}
                href={source.url}
                target="_blank"
                rel="noreferrer"
                className="min-w-0 rounded-md border border-border bg-card px-3 py-2 text-xs text-primary transition-colors hover:border-primary/60 hover:bg-primary/5"
              >
                <span className="font-semibold">{source.label}</span>
                <span className="ml-2 break-all text-muted-foreground">{source.url}</span>
              </a>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

function separateSourceLinks(value: string) {
  const sources: Array<{ label: string; url: string }> = [];
  const seen = new Set<string>();
  const text = value
    .replace(/https?:\/\/[^\s<>"']+/gi, (rawUrl, offset: number, fullText: string) => {
      const trailing = rawUrl.match(/[),.;]+$/)?.[0] ?? "";
      const url = trailing ? rawUrl.slice(0, -trailing.length) : rawUrl;
      const prefix = fullText.slice(0, offset);
      const sourceNumber = prefix.match(/\bSOURCE\s+(\d+)\s*$/i)?.[1];
      const label = sourceNumber ? `SOURCE ${sourceNumber}` : `SOURCE ${sources.length + 1}`;
      const key = `${label}|${url}`;
      if (!seen.has(key)) {
        seen.add(key);
        sources.push({ label, url });
      }
      return trailing;
    })
    .replace(/[ \t]+([,;.])/g, "$1")
    .replace(/([,;])\s*([,;])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  return { text, sources };
}

function deduplicateSources(sources: Array<{ label: string; url: string }>) {
  const seen = new Set<string>();
  return sources.filter((source) => {
    const url = source.url.trim();
    if (!url || seen.has(url)) return false;
    seen.add(url);
    return true;
  });
}

function AnalysisList({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="min-w-0 overflow-hidden rounded-md border border-border bg-background p-4">
      <h3 className="text-xs font-bold uppercase text-primary">{title}</h3>
      {items.length > 0 ? (
        <ul className="mt-3 space-y-2 text-sm leading-5 text-foreground">
          {items.map((item) => (
            <li key={item} className="flex min-w-0 gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
              <span className="min-w-0 break-words [overflow-wrap:anywhere]">{item}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">Belum ada data.</p>
      )}
    </div>
  );
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(new Date(value));
}
