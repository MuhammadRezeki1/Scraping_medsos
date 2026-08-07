"use client";

import { ArrowLeft, Copy, Download, LoaderCircle, RefreshCw, Sparkles } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AlertDialog } from "../../../components/ui/alert-dialog";
import { Badge } from "../../../components/ui/badge";
import { Button, buttonVariants } from "../../../components/ui/button";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { LoadingState } from "../../../components/common/LoadingState";
import { cn } from "../../../lib/utils";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { buildExecutiveWhatsAppBrief, copyText } from "../../report/utils/executive-brief";
import { saveExecutiveReportPdf } from "../../report/utils/report-pdf";
import { useSchedulerExecutionDetail, useSchedulerReanalysis } from "../hooks/useSchedulers";
import { DailyReportWorkspace } from "./DailyReportWorkspace";

export function SchedulerAnalysisPageView({
  schedulerId,
  executionId,
}: {
  schedulerId: string;
  executionId: string;
}) {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const detail = useSchedulerExecutionDetail(workspaceId, schedulerId, executionId);
  const reanalysis = useSchedulerReanalysis(workspaceId, schedulerId, executionId);
  const [notice, setNotice] = useState<"copy" | "pdf" | "reanalyze" | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);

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
  const report =
    history.find((entry) => entry.id === selectedReportId) ?? detail.data.dailyReport;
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
          <section className="space-y-5 rounded-md border border-border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">{report.title}</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatDate(report.updatedAt)} | {report.sources.length} postingan terhimpun
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge variant="info">{report.sentiment}</Badge>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-2"
                  disabled={reanalysis.isPending}
                  onClick={() =>
                    reanalysis.mutate(undefined, {
                      onSuccess: () => {
                        setSelectedReportId(null);
                        setNotice("reanalyze");
                      },
                    })
                  }
                >
                  {reanalysis.isPending ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                  {reanalysis.isPending ? "Menganalisis..." : "Analisis Ulang"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-2"
                  onClick={() => {
                    saveExecutiveReportPdf(report);
                    setNotice("pdf");
                  }}
                >
                  <Download className="h-4 w-4" />
                  PDF
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-2"
                  onClick={async () => {
                    await copyText(
                      buildExecutiveWhatsAppBrief({
                        title: report.title,
                        context: report.context,
                        generatedAt: report.updatedAt,
                        executiveSummary: report.executiveSummary,
                        situationOverview: report.situationOverview,
                        impactAssessment: report.impactAssessment,
                        outlook: report.outlook,
                        keyJudgments: report.keyJudgments,
                        threatAssessment: report.threatAssessment,
                        priorityActions: report.priorityActions,
                        confidence: report.confidence,
                        sourceCount: report.sources.length,
                        newsCount: report.sources.filter((source) =>
                          source.platform.toLocaleLowerCase().includes("news"),
                        ).length,
                        sentiment: report.sentiment,
                        topics: report.issues,
                        reportUrl: `${window.location.origin}/schedulers/${encodeURIComponent(
                          schedulerId,
                        )}/analysis?execution=${encodeURIComponent(executionId)}`,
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

            <AnalysisText title="Konteks Analisis" value={report.context} />
            <AnalysisText title="Gambaran Umum" value={report.summary} prominent />
            <div className="grid min-w-0 gap-4 xl:grid-cols-3">
              <AnalysisList title="Isu Utama" items={report.issues} />
              <AnalysisList title="Temuan" items={report.findings} />
              <AnalysisList title="Kebutuhan Analisis Lanjutan" items={report.recommendations} />
            </div>
          </section>

          <section className="space-y-4 rounded-md border border-border bg-card p-5">
            <h2 className="text-lg font-bold">Laporan Eksekutif</h2>
            <AnalysisText title="Ringkasan Eksekutif" value={report.executiveSummary} prominent />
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
}: {
  title: string;
  value: string;
  prominent?: boolean;
}) {
  return (
    <div
      className={`min-w-0 overflow-hidden rounded-md border border-border ${prominent ? "bg-primary/5" : "bg-background"} p-4`}
    >
      <h3 className="text-xs font-bold uppercase text-primary">{title}</h3>
      <p className="mt-2 whitespace-pre-line break-words text-sm leading-6 text-foreground [overflow-wrap:anywhere]">
        {value || "Belum ada analisis."}
      </p>
    </div>
  );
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
