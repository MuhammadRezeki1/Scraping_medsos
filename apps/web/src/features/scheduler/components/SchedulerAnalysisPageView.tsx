"use client";

import {
  ArrowLeft,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Copy,
  Database,
  Download,
  FileText,
  History,
  ListChecks,
  LoaderCircle,
  Search,
  ShieldAlert,
  RefreshCw,
  Sparkles,
  Target,
  TrendingUp,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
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

type AnalysisSection = "overview" | "deep-analysis" | "sources" | "history";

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
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [confirmReanalysis, setConfirmReanalysis] = useState(false);
  const [activeSection, setActiveSection] = useState<AnalysisSection>("overview");

  useEffect(() => {
    if (!workspaceId) return;
    const jobId = schedulerService.storedReanalysisJob(schedulerId, executionId);
    if (!jobId) return;
    let active = true;
    const resume = async () => {
      setResumedReanalysis(true);
      setResumeError(null);
      try {
        const result = await schedulerService.resumeReanalysis(schedulerId, executionId, jobId);
        if (!active) return;
        setSelectedReportId(result.dailyReport?.id ?? null);
        const refreshed = await refetchDetail();
        if (!active) return;
        setSelectedReportId(refreshed.data?.dailyReport?.id ?? null);
        setNotice("reanalyze");
      } catch (error) {
        schedulerService.clearReanalysis(schedulerId, executionId, jobId);
        if (active) {
          setResumeError(
            error instanceof Error
              ? error.message
              : "Status analisis ulang sebelumnya tidak dapat dipulihkan.",
          );
        }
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
  const deepAnalysisOptionalOffset = report?.proContra.overview ? 1 : 0;
  const isAnalyzing = reanalysis.isPending || resumedReanalysis;
  const runReanalysis = () => {
    setConfirmReanalysis(false);
    setResumeError(null);
    reanalysis.reset();
    reanalysis.mutate(undefined, {
      onSuccess: async (result) => {
        setSelectedReportId(result.dailyReport?.id ?? null);
        const refreshed = await detail.refetch();
        setSelectedReportId(refreshed.data?.dailyReport?.id ?? null);
        setActiveSection("overview");
        setNotice("reanalyze");
      },
    });
  };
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

      {resumeError || reanalysis.isError ? (
        <ErrorAlert
          title="Analisis ulang gagal"
          message={
            resumeError ??
            reanalysis.error?.message ??
            "Analisis ulang gagal. Periksa combo aktif pada AI Routing lalu coba kembali."
          }
          onRetry={() => {
            setResumeError(null);
            reanalysis.reset();
            setConfirmReanalysis(true);
          }}
        />
      ) : null}

      {report ? (
        <>
          <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <div className="grid gap-5 border-b border-border p-5 xl:grid-cols-[minmax(0,1fr)_auto] xl:p-6">
              <div className="min-w-0">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{report.status}</Badge>
                  {report.confidence ? (
                    <Badge variant="secondary">Kepercayaan: {report.confidence}</Badge>
                  ) : null}
                  {report.aiDegraded ? (
                    <Badge variant="warning">AI terdegradasi</Badge>
                  ) : report.aiModel ? (
                    <Badge variant="success">AI terhubung</Badge>
                  ) : null}
                </div>
                <h2 className="max-w-5xl break-words text-xl font-bold leading-tight text-foreground [overflow-wrap:anywhere] lg:text-2xl">
                  {report.title}
                </h2>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock3 className="h-3.5 w-3.5" />
                    Diperbarui {formatDate(report.updatedAt)}
                  </span>
                  {report.queries.length > 0 ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Search className="h-3.5 w-3.5" />
                      {report.queries.join(", ")}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-wrap content-start gap-2 xl:max-w-md xl:justify-end">
                <Button
                  size="sm"
                  className="gap-2"
                  disabled={isAnalyzing}
                  onClick={() => setConfirmReanalysis(true)}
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
              <div className="border-b border-amber-500/25 bg-amber-500/10 px-5 py-3 text-sm text-amber-200 xl:px-6">
                <p className="font-semibold">Output AI belum lengkap.</p>
                <p className="mt-0.5 text-xs text-amber-100/80">
                  {report.aiProviderWarning ||
                    "Laporan tetap dibuat dari data valid menggunakan analisis lokal terstruktur."}
                </p>
              </div>
            ) : report.aiModel ? (
              <div className="flex items-center gap-2 border-b border-emerald-500/20 bg-emerald-500/10 px-5 py-3 text-xs text-emerald-300 xl:px-6">
                <CheckCircle2 className="h-4 w-4" />
                AI terhubung · {report.aiModel}
              </div>
            ) : null}

            {!isExtractiveFallbackSentiment(report.sentiment) ? (
              <div className="grid gap-2 bg-primary/5 px-5 py-4 md:grid-cols-[10rem_minmax(0,1fr)] xl:px-6">
                <p className="text-xs font-bold uppercase tracking-wider text-primary">
                  Sinyal sentimen
                </p>
                <p className="max-w-5xl break-words text-sm leading-6 text-foreground [overflow-wrap:anywhere]">
                  {report.sentiment}
                </p>
              </div>
            ) : null}
          </section>

          <section
            aria-label="Ikhtisar laporan"
            className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
          >
            <ReportMetric
              icon={<Database className="h-4 w-4" />}
              label="Sumber data"
              value={report.sources.length.toLocaleString("id-ID")}
              description="postingan terhimpun"
            />
            <ReportMetric
              icon={<Search className="h-4 w-4" />}
              label="Cakupan pencarian"
              value={report.queries.length.toLocaleString("id-ID")}
              description="kata kunci dipantau"
            />
            <ReportMetric
              icon={<ListChecks className="h-4 w-4" />}
              label="Klasifikasi opini"
              value={(
                report.proContra.proCount +
                report.proContra.kontraCount +
                report.proContra.neutralCount
              ).toLocaleString("id-ID")}
              description={`${report.proContra.proCount} pro · ${report.proContra.kontraCount} kontra · ${report.proContra.neutralCount} netral · ${report.commentCorpus.uniqueCount.toLocaleString("id-ID")} unik dari ${report.commentCorpus.capturedCount.toLocaleString("id-ID")} komentar schedule`}
            />
            <ReportMetric
              icon={<Clock3 className="h-4 w-4" />}
              label="Durasi pemrosesan"
              value={formatDuration(report.processingMetrics.totalDurationMs)}
              description="scrape hingga laporan"
            />
          </section>

          <nav
            aria-label="Navigasi laporan analisis"
            className="sticky top-20 z-20 rounded-xl border border-border bg-background/95 p-1.5 shadow-sm backdrop-blur"
          >
            <div className="flex gap-1 overflow-x-auto" role="tablist">
              <AnalysisTabButton
                active={activeSection === "overview"}
                icon={<FileText className="h-4 w-4" />}
                label="Ringkasan Eksekutif"
                onClick={() => setActiveSection("overview")}
              />
              <AnalysisTabButton
                active={activeSection === "deep-analysis"}
                icon={<BrainCircuit className="h-4 w-4" />}
                label="Analisis Mendalam"
                onClick={() => setActiveSection("deep-analysis")}
              />
              <AnalysisTabButton
                active={activeSection === "sources"}
                icon={<Database className="h-4 w-4" />}
                label="Sumber Data"
                badge={report.sources.length}
                onClick={() => setActiveSection("sources")}
              />
              <AnalysisTabButton
                active={activeSection === "history"}
                icon={<History className="h-4 w-4" />}
                label="Riwayat"
                badge={history.length}
                onClick={() => setActiveSection("history")}
              />
            </div>
          </nav>

          {activeSection === "overview" ? (
            <section className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(18rem,0.75fr)]">
              <div className="min-w-0 space-y-5">
                <AnalysisText
                  title="Ringkasan Eksekutif"
                  value={report.executiveSummary}
                  prominent
                  sourceLinksAtBottom
                  accordionNumber={1}
                  fallbackSources={report.sources.map((source, index) => ({
                    label: `SOURCE ${index + 1}`,
                    url: source.url,
                  }))}
                />
                <div className="grid min-w-0 gap-5 lg:grid-cols-2">
                  <AnalysisText
                    title="Gambaran Situasi"
                    value={report.situationOverview}
                    accordionNumber={2}
                  />
                  <AnalysisText
                    title="Penilaian Dampak"
                    value={report.impactAssessment}
                    accordionNumber={3}
                  />
                  <AnalysisText
                    title="Ancaman dan Risiko"
                    value={report.threatAssessment}
                    accordionNumber={4}
                  />
                  <AnalysisText title="Proyeksi" value={report.outlook} accordionNumber={5} />
                </div>
              </div>
              <aside className="min-w-0 space-y-5 xl:sticky xl:top-36">
                <AnalysisList
                  title="Penilaian Kunci"
                  items={report.keyJudgments}
                  icon={<Target className="h-4 w-4" />}
                  accordionNumber={6}
                />
                <AnalysisList
                  title="Tindakan Prioritas"
                  items={report.priorityActions}
                  icon={<ListChecks className="h-4 w-4" />}
                  accordionNumber={7}
                />
              </aside>
            </section>
          ) : null}

          {activeSection === "deep-analysis" ? (
            <section className="min-w-0 space-y-5">
              <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(16rem,0.7fr)_minmax(0,1.3fr)]">
                <AnalysisText title="Konteks Analisis" value={report.context} accordionNumber={1} />
                <AnalysisText
                  title="Gambaran Umum"
                  value={report.summary}
                  prominent
                  accordionNumber={2}
                />
              </div>

              {report.proContra.overview ? (
                <AnalysisAccordion number={3} title="Pemetaan Pro dan Kontra">
                  <div className="space-y-4">
                    <p className="mt-1 max-w-5xl text-sm leading-6 text-muted-foreground">
                      {report.proContra.overview}
                    </p>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <StanceMetric label="Pro" value={report.proContra.proCount} tone="positive" />
                      <StanceMetric
                        label="Kontra"
                        value={report.proContra.kontraCount}
                        tone="negative"
                      />
                      <StanceMetric
                        label="Netral"
                        value={report.proContra.neutralCount}
                        tone="neutral"
                      />
                    </div>
                    <div className="grid min-w-0 gap-4 xl:grid-cols-3">
                      <AnalysisText title="Analisis Pro" value={report.proContra.proAnalysis} />
                      <AnalysisText
                        title="Analisis Kontra"
                        value={report.proContra.kontraAnalysis}
                      />
                      <AnalysisText
                        title="Analisis Netral"
                        value={report.proContra.neutralAnalysis}
                      />
                    </div>
                  </div>
                </AnalysisAccordion>
              ) : null}

              <div className="grid min-w-0 gap-5 lg:grid-cols-2">
                <AnalysisList
                  title="Isu Utama"
                  items={report.issues}
                  accordionNumber={3 + deepAnalysisOptionalOffset}
                />
                <AnalysisList
                  title="Temuan"
                  items={report.findings}
                  accordionNumber={4 + deepAnalysisOptionalOffset}
                />
                <div className="lg:col-span-2">
                  <AnalysisList
                    title="Kebutuhan Analisis Lanjutan"
                    items={report.recommendations}
                    icon={<BrainCircuit className="h-4 w-4" />}
                    accordionNumber={5 + deepAnalysisOptionalOffset}
                  />
                </div>
              </div>

              <div className="grid min-w-0 gap-5 lg:grid-cols-2">
                <AnalysisList
                  title="Indikator yang Perlu Dipantau"
                  items={report.indicators}
                  icon={<TrendingUp className="h-4 w-4" />}
                  accordionNumber={6 + deepAnalysisOptionalOffset}
                />
                <AnalysisList
                  title="Kesenjangan Informasi"
                  items={report.intelligenceGaps}
                  icon={<ShieldAlert className="h-4 w-4" />}
                  accordionNumber={7 + deepAnalysisOptionalOffset}
                />
              </div>
            </section>
          ) : null}

          {activeSection === "sources" ? (
            <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
              <div className="mb-5 border-b border-border pb-4">
                <h2 className="text-base font-bold text-foreground">Sumber Data Pendukung</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Telusuri postingan, platform, dan komentar yang menjadi dasar laporan ini.
                </p>
              </div>
              <DailyReportWorkspace
                detail={detail.data}
                schedulerId={schedulerId}
                executionId={executionId}
                selectedReport={report}
              />
            </section>
          ) : null}

          {activeSection === "history" ? (
            <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
              <div className="border-b border-border pb-4">
                <h2 className="text-base font-bold text-foreground">Riwayat Analisis</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Setiap analisis ulang membuat versi baru tanpa mengubah hasil scraping eksekusi.
                </p>
              </div>
              {history.length > 0 ? (
                <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {history.map((entry, index) => {
                    const selected = report.id === entry.id;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        aria-current={selected ? "true" : undefined}
                        className={`rounded-lg border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          selected
                            ? "border-primary bg-primary/10"
                            : "border-border bg-background hover:border-primary/50 hover:bg-muted/30"
                        }`}
                        onClick={() => {
                          setSelectedReportId(entry.id);
                          setActiveSection("overview");
                        }}
                      >
                        <span className="flex items-center justify-between gap-3">
                          <span className="text-sm font-semibold text-foreground">
                            {index === 0 ? "Versi terbaru" : `Versi ${history.length - index}`}
                          </span>
                          {selected ? <Badge variant="success">Aktif</Badge> : null}
                        </span>
                        <span className="mt-2 block text-xs text-muted-foreground">
                          {formatDate(entry.updatedAt)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-4 rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  Belum ada versi analisis tersimpan.
                </p>
              )}
            </section>
          ) : null}
        </>
      ) : (
        <>
          <div className="rounded-xl border border-dashed border-border p-10 text-center">
            <Sparkles className="mx-auto h-8 w-8 text-muted-foreground" />
            <p className="mt-3 text-sm font-semibold">Analisis AI belum tersedia</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Eksekusi masih berjalan atau belum memiliki sumber yang cukup.
            </p>
          </div>
          <section className="rounded-xl border border-border bg-card p-5">
            <DailyReportWorkspace
              detail={detail.data}
              schedulerId={schedulerId}
              executionId={executionId}
            />
          </section>
        </>
      )}

      <AlertDialog
        open={confirmReanalysis}
        title="Jalankan Analisis Ulang?"
        description="Analisis ulang akan memakai combo AI aktif, membuat versi laporan terbaru, dan mempertahankan versi sebelumnya di riwayat. Proses dapat memerlukan beberapa menit."
        confirmLabel="Ya, Analisis Ulang"
        cancelLabel="Tidak"
        loading={isAnalyzing}
        onConfirm={runReanalysis}
        onOpenChange={(open) => {
          if (!isAnalyzing) setConfirmReanalysis(open);
        }}
      />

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
    </div>
  );
}

function ReportMetric({
  icon,
  label,
  value,
  description,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  description: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <span className="text-primary">{icon}</span>
        {label}
      </div>
      <p className="mt-3 text-2xl font-bold tabular-nums text-foreground">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{description}</p>
    </div>
  );
}

function AnalysisTabButton({
  active,
  icon,
  label,
  badge,
  onClick,
}: {
  active: boolean;
  icon: ReactNode;
  label: string;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`flex h-10 shrink-0 items-center gap-2 rounded-lg px-4 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        active
          ? "bg-card text-foreground shadow-sm ring-1 ring-border"
          : "text-muted-foreground hover:bg-card/60 hover:text-foreground"
      }`}
    >
      <span className={active ? "text-primary" : ""}>{icon}</span>
      <span>{label}</span>
      {typeof badge === "number" ? (
        <span
          className={`rounded-full px-2 py-0.5 font-mono text-[10px] tabular-nums ${
            active ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"
          }`}
        >
          {badge.toLocaleString("id-ID")}
        </span>
      ) : null}
    </button>
  );
}

function StanceMetric({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "positive" | "negative" | "neutral";
}) {
  const toneClass =
    tone === "positive"
      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-400"
      : tone === "negative"
        ? "border-rose-500/25 bg-rose-500/10 text-rose-400"
        : "border-slate-500/25 bg-slate-500/10 text-slate-300";
  return (
    <div className={`rounded-lg border p-4 ${toneClass}`}>
      <p className="text-xs font-bold uppercase tracking-wider">{label}</p>
      <p className="mt-2 text-2xl font-bold tabular-nums">{value.toLocaleString("id-ID")}</p>
    </div>
  );
}

function AnalysisAccordion({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <details className="group min-w-0 overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <summary className="flex cursor-pointer list-none items-center gap-3 p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-primary/40 bg-primary/10 font-mono text-xs font-bold text-primary">
          {number}
        </span>
        <h3 className="min-w-0 flex-1 text-xs font-bold uppercase tracking-wider text-primary">
          {title}
        </h3>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-border p-5">{children}</div>
    </details>
  );
}

function AnalysisText({
  title,
  value,
  prominent = false,
  sourceLinksAtBottom = false,
  fallbackSources = [],
  accordionNumber,
}: {
  title: string;
  value: string;
  prominent?: boolean;
  sourceLinksAtBottom?: boolean;
  fallbackSources?: Array<{ label: string; url: string }>;
  accordionNumber?: number;
}) {
  const separated = sourceLinksAtBottom ? separateSourceLinks(value) : null;
  const supportingSources =
    separated && separated.sources.length > 0
      ? separated.sources
      : deduplicateSources(fallbackSources);
  const content = (
    <>
      <p className="mt-3 max-w-[90ch] whitespace-pre-line break-words text-sm leading-7 text-foreground [overflow-wrap:anywhere]">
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
    </>
  );

  if (typeof accordionNumber === "number") {
    return (
      <details
        className={`group min-w-0 overflow-hidden rounded-xl border border-border ${prominent ? "bg-primary/5" : "bg-card"} shadow-sm`}
      >
        <summary className="flex cursor-pointer list-none items-center gap-3 p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-primary/40 bg-primary/10 font-mono text-xs font-bold text-primary">
            {accordionNumber}
          </span>
          <h3 className="min-w-0 flex-1 text-xs font-bold uppercase tracking-wider text-primary">
            {title}
          </h3>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="border-t border-border px-5 pb-5">{content}</div>
      </details>
    );
  }

  return (
    <div
      className={`min-w-0 overflow-hidden rounded-xl border border-border ${prominent ? "bg-primary/5" : "bg-card"} p-5 shadow-sm`}
    >
      <h3 className="text-xs font-bold uppercase tracking-wider text-primary">{title}</h3>
      {content}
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

function AnalysisList({
  title,
  items,
  icon,
  accordionNumber,
}: {
  title: string;
  items: string[];
  icon?: ReactNode;
  accordionNumber?: number;
}) {
  const content =
    items.length > 0 ? (
      <ul className="mt-4 space-y-3 text-sm leading-6 text-foreground">
        {items.map((item) => (
          <li key={item} className="flex min-w-0 gap-2">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
            <span className="min-w-0 break-words [overflow-wrap:anywhere]">{item}</span>
          </li>
        ))}
      </ul>
    ) : (
      <p className="mt-2 text-sm text-muted-foreground">Belum ada data.</p>
    );

  if (typeof accordionNumber === "number") {
    return (
      <details className="group min-w-0 overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        <summary className="flex cursor-pointer list-none items-center gap-3 p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-primary/40 bg-primary/10 font-mono text-xs font-bold text-primary">
            {accordionNumber}
          </span>
          <h3 className="flex min-w-0 flex-1 items-center gap-2 text-xs font-bold uppercase tracking-wider text-primary">
            {icon}
            {title}
          </h3>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="border-t border-border px-5 pb-5">{content}</div>
      </details>
    );
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-card p-5 shadow-sm">
      <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-primary">
        {icon}
        {title}
      </h3>
      {content}
    </div>
  );
}

function formatDuration(value: number | null) {
  if (value === null || !Number.isFinite(value) || value < 0) return "-";
  const seconds = Math.round(value / 1000);
  if (seconds < 60) return `${seconds} detik`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return remainingSeconds > 0 ? `${minutes}m ${remainingSeconds}d` : `${minutes} menit`;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(new Date(value));
}
