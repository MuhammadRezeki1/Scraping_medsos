"use client";

import {
  BrainCircuit,
  ChevronLeft,
  ChevronRight,
  Download,
  LoaderCircle,
  ShieldCheck,
  Sparkles,
  Square,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ErrorAlert } from "../../../../../components/common/ErrorAlert";
import { Badge } from "../../../../../components/ui/badge";
import { Button } from "../../../../../components/ui/button";
import { AlertDialog } from "../../../../../components/ui/alert-dialog";
import { Card, CardContent, CardHeader, CardTitle } from "../../../../../components/ui/card";
import type {
  CommentEnrichmentResult,
  ReportAiAnalysis,
  ReportIntelligenceAnalysis,
  ScrapingJobReference,
  ScrapingPlatform,
} from "../../../types/report.types";
import { useWorkspaceStore } from "../../../../../stores/workspace.store";
import { useScrapingBatchResults } from "../../../hooks/useReports";
import { engineService } from "../../../../engine/services/engine.service";
import { extractReportSources, extractTopCommentGroups } from "../../../utils/report-sources";
import { saveExecutiveReportPdf } from "../../../utils/report-pdf";
import { CommentPostResults } from "../../CommentPostResults";

interface AIAnalystStepProps {
  onNext: () => void;
  onBack: () => void;
  context: string;
  jobs: ScrapingJobReference[];
  onAnalyze: (input: { context: string; jobs: ScrapingJobReference[] }) => void;
  isSubmitting: boolean;
  analysis?: ReportAiAnalysis;
  error: string | null;
  investigationId: string;
  includeTopComments: boolean;
  commentLimits: Partial<Record<ScrapingPlatform, number>>;
  onEnrichComments: (input: {
    investigationId: string;
    commentLimits: Partial<Record<ScrapingPlatform, number>>;
    jobs: ScrapingJobReference[];
  }) => void;
  isCommentsSubmitting: boolean;
  commentResult?: CommentEnrichmentResult;
  commentsError: string | null;
  canGenerateIntelligence: boolean;
  onGenerateIntelligence: (input: { context: string; jobs: ScrapingJobReference[] }) => void;
  isIntelligenceSubmitting: boolean;
  intelligenceAnalysis?: ReportIntelligenceAnalysis;
  intelligenceError: string | null;
}

export function AIAnalystStep({
  onNext,
  onBack,
  context,
  jobs,
  onAnalyze,
  isSubmitting,
  analysis,
  error,
  investigationId,
  includeTopComments,
  commentLimits,
  onEnrichComments,
  isCommentsSubmitting,
  commentResult,
  commentsError,
  canGenerateIntelligence,
  onGenerateIntelligence,
  isIntelligenceSubmitting,
  intelligenceAnalysis,
  intelligenceError,
}: AIAnalystStepProps) {
  const { activeWorkspaceId } = useWorkspaceStore();
  const autoStarted = useRef(false);
  const intelligenceAutoStarted = useRef(false);
  const commentsStarted = useRef(false);
  const timeoutRetryCount = useRef(0);
  const [pdfAlertOpen, setPdfAlertOpen] = useState(false);
  const commentJobs = useMemo<ScrapingJobReference[]>(
    () =>
      (commentResult?.jobs ?? []).map(
        ({ platform, registryJobId, query, kind, parentPostUrl }) => ({
          platform,
          registryJobId,
          query,
          kind,
          parentPostUrl,
        }),
      ),
    [commentResult],
  );
  const combinedJobs = useMemo(() => [...jobs, ...commentJobs], [commentJobs, jobs]);
  const combinedBatchQuery = useScrapingBatchResults(activeWorkspaceId, combinedJobs);
  const cancelComments = useMutation({
    mutationFn: async () => {
      const pending = (combinedBatchQuery.data?.items ?? []).filter(
        (item) =>
          item.kind === "comments" && !["completed", "failed", "cancelled"].includes(item.status),
      );
      await Promise.allSettled(
        pending.map((item) => engineService.cancel(item.platform, item.registryJobId)),
      );
      return pending.length;
    },
    onSuccess: () => combinedBatchQuery.refetch(),
  });
  const topCommentGroups = useMemo(
    () => extractTopCommentGroups(combinedBatchQuery.data),
    [combinedBatchQuery.data],
  );
  const pdfSources = useMemo(
    () => extractReportSources(combinedBatchQuery.data),
    [combinedBatchQuery.data],
  );
  const commentProgress = useMemo(() => {
    const items = (combinedBatchQuery.data?.items ?? []).filter((item) => item.kind === "comments");
    return {
      completed: items.filter((item) => item.status === "completed").length,
      pending: items.filter((item) => !["completed", "failed", "cancelled"].includes(item.status))
        .length,
      failed: items.filter((item) => ["failed", "cancelled"].includes(item.status)).length,
    };
  }, [combinedBatchQuery.data]);
  const searchPending = useMemo(
    () =>
      (combinedBatchQuery.data?.items ?? []).filter(
        (item) =>
          item.kind !== "comments" && !["completed", "failed", "cancelled"].includes(item.status),
      ).length,
    [combinedBatchQuery.data],
  );
  const allJobsTerminal = Boolean(combinedBatchQuery.data && combinedBatchQuery.data.pending === 0);
  const commentsReady =
    searchPending === 0 &&
    (!includeTopComments ||
      Boolean(commentResult && combinedBatchQuery.data && commentProgress.pending === 0));

  useEffect(() => {
    if (
      !includeTopComments ||
      commentsStarted.current ||
      isCommentsSubmitting ||
      commentResult ||
      commentsError ||
      jobs.length === 0 ||
      !combinedBatchQuery.data ||
      searchPending > 0
    ) {
      return;
    }
    commentsStarted.current = true;
    onEnrichComments({
      investigationId,
      commentLimits,
      jobs,
    });
  }, [
    commentLimits,
    commentResult,
    commentsError,
    includeTopComments,
    investigationId,
    isCommentsSubmitting,
    jobs,
    onEnrichComments,
    searchPending,
    combinedBatchQuery.data,
  ]);

  useEffect(() => {
    if (
      autoStarted.current ||
      isSubmitting ||
      analysis ||
      combinedJobs.length === 0 ||
      !commentsReady ||
      !allJobsTerminal ||
      context.trim().length < 3
    ) {
      return;
    }
    autoStarted.current = true;
    onAnalyze({ context, jobs: combinedJobs });
  }, [allJobsTerminal, analysis, combinedJobs, commentsReady, context, isSubmitting, onAnalyze]);

  useEffect(() => {
    if (
      !canGenerateIntelligence ||
      intelligenceAutoStarted.current ||
      !analysis ||
      intelligenceAnalysis ||
      isIntelligenceSubmitting ||
      !allJobsTerminal
    ) {
      return;
    }
    intelligenceAutoStarted.current = true;
    onGenerateIntelligence({ context, jobs: combinedJobs });
  }, [
    allJobsTerminal,
    analysis,
    canGenerateIntelligence,
    combinedJobs,
    context,
    intelligenceAnalysis,
    isIntelligenceSubmitting,
    onGenerateIntelligence,
  ]);

  useEffect(() => {
    if (
      !error?.includes("timeout of 10000ms") ||
      isSubmitting ||
      analysis ||
      timeoutRetryCount.current >= 1
    ) {
      return;
    }
    timeoutRetryCount.current += 1;
    const timer = window.setTimeout(() => {
      onAnalyze({ context, jobs: combinedJobs });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [analysis, combinedJobs, context, error, isSubmitting, onAnalyze]);

  const analyze = () => {
    autoStarted.current = true;
    onAnalyze({ context, jobs: combinedJobs });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 border-b border-border pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <BrainCircuit className="mt-0.5 h-5 w-5 text-primary" />
          <div>
            <h2 className="text-base font-bold">AI Analysis</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Analisis dibuat dari caption hasil scraping dengan context yang Anda tentukan.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="gap-2" onClick={onBack}>
            <ChevronLeft className="h-4 w-4" />
            Kembali
          </Button>
          <Button
            className="gap-2"
            onClick={analyze}
            disabled={
              isSubmitting ||
              combinedJobs.length === 0 ||
              context.length < 3 ||
              !commentsReady ||
              !allJobsTerminal
            }
          >
            {isSubmitting ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {isSubmitting ? "Menganalisis..." : "Generate analisis sumber"}
          </Button>
          {canGenerateIntelligence ? (
            <Button
              variant="outline"
              className="gap-2"
              onClick={() => onGenerateIntelligence({ context, jobs: combinedJobs })}
              disabled={!analysis || isIntelligenceSubmitting || !commentsReady || !allJobsTerminal}
            >
              {isIntelligenceSubmitting ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              {isIntelligenceSubmitting ? "Menyusun..." : "Generate laporan eksekutif"}
            </Button>
          ) : null}
          {analysis ? (
            <Button
              variant="outline"
              className="gap-2"
              onClick={() => {
                saveExecutiveReportPdf({
                  title: `Analisis AI - ${context.slice(0, 80) || "SIOS"}`,
                  status: intelligenceAnalysis ? "executive-ready" : "analysis-ready",
                  updatedAt: intelligenceAnalysis?.generatedAt ?? analysis.generatedAt,
                  context,
                  queries: [...new Set(jobs.map((job) => job.query))],
                  summary: analysis.summary,
                  sourceOverview: analysis.sourceOverview,
                  controversialCommentInsights: analysis.controversialCommentInsights,
                  issues: analysis.issues,
                  findings: analysis.findings,
                  recommendations: analysis.recommendations,
                  sentiment: analysis.sentiment,
                  sourceCount: analysis.sourceCount,
                  executiveSummary: intelligenceAnalysis?.executiveSummary,
                  situationOverview: intelligenceAnalysis?.situationOverview,
                  impactAssessment: intelligenceAnalysis?.impactAssessment,
                  outlook: intelligenceAnalysis?.outlook,
                  keyJudgments: intelligenceAnalysis?.keyJudgments,
                  threatAssessment: intelligenceAnalysis?.threatAssessment,
                  indicators: intelligenceAnalysis?.indicators,
                  priorityActions: intelligenceAnalysis?.priorityActions,
                  confidence: intelligenceAnalysis?.confidence,
                  sources: pdfSources,
                });
                setPdfAlertOpen(true);
              }}
            >
              <Download className="h-4 w-4" />
              Simpan PDF
            </Button>
          ) : null}
          <Button
            className="gap-2"
            onClick={onNext}
            disabled={!analysis || (canGenerateIntelligence && !intelligenceAnalysis)}
          >
            Lanjut ke Reporting
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="border-b border-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm">Context analisis</CardTitle>
            <Badge variant="outline">{combinedJobs.length} job sumber</Badge>
          </div>
        </CardHeader>
        <CardContent className="p-4 text-sm leading-6">
          {context || "Context belum diisi."}
        </CardContent>
      </Card>

      {error ? <ErrorAlert title="Analisis AI gagal" message={error} /> : null}
      {commentsError ? (
        <ErrorAlert title="Enrichment komentar gagal" message={commentsError} />
      ) : null}
      {intelligenceError ? (
        <ErrorAlert title="Laporan intelijen gagal" message={intelligenceError} />
      ) : null}

      {isSubmitting && !analysis ? (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <div className="flex items-center gap-2">
                <Badge variant="info">PROCESSING</Badge>
                <p className="text-sm font-semibold">Worker sedang memproses analisis AI</p>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Job berjalan di background. Halaman boleh direfresh atau ditinggalkan; hasil akan
                dimuat otomatis melalui polling.
              </p>
            </div>
            <LoaderCircle className="h-5 w-5 animate-spin text-primary" />
          </CardContent>
        </Card>
      ) : null}

      {includeTopComments ? (
        <div className="space-y-4">
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
              <div>
                <p className="font-semibold">Komentar dengan like tertinggi</p>
                <p className="mt-1 text-muted-foreground">
                  {isCommentsSubmitting
                    ? "Menyiapkan actor komentar..."
                    : combinedBatchQuery.data
                      ? `${commentProgress.completed} selesai, ${commentProgress.pending} diproses, ${commentProgress.failed} gagal`
                      : "Menunggu job komentar."}
                </p>
              </div>
              {isCommentsSubmitting || commentProgress.pending > 0 ? (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-2 text-destructive"
                    onClick={() => cancelComments.mutate()}
                    disabled={cancelComments.isPending || isCommentsSubmitting}
                  >
                    {cancelComments.isPending ? (
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Square className="h-3.5 w-3.5" />
                    )}
                    Hentikan scraping komentar
                  </Button>
                  <LoaderCircle className="h-4 w-4 animate-spin text-primary" />
                </div>
              ) : (
                <Badge variant="success">{commentJobs.length} actor komentar</Badge>
              )}
            </CardContent>
          </Card>

          <CommentPostResults groups={topCommentGroups} />
        </div>
      ) : null}

      {analysis ? (
        <div className="space-y-4">
          {analysis.degraded ? (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
              <p className="font-semibold">Provider AI sedang cooldown</p>
              <p className="mt-1 text-xs opacity-80">
                Ringkasan ekstraktif lokal tetap dibuat agar laporan dapat dilanjutkan. Gunakan
                Summarize hasil kembali setelah provider tersedia untuk analisis semantik penuh.
              </p>
            </div>
          ) : null}
          {analysis.partial ? (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
              <p className="font-semibold">Analisis menggunakan hasil parsial</p>
              {analysis.warnings.map((warning) => (
                <p key={warning} className="mt-1 text-muted-foreground">
                  {warning}
                </p>
              ))}
              <p className="mt-2 text-xs text-muted-foreground">
                {analysis.completedJobs} job dianalisis, {analysis.failedJobs} gagal, dan{" "}
                {analysis.pendingJobs} masih diproses.
              </p>
            </div>
          ) : null}
          <Card>
            <CardHeader className="border-b border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm">Ringkasan</CardTitle>
                <div className="flex gap-2">
                  {!analysis.sentiment.toLocaleLowerCase("id-ID").includes("ekstraktif") &&
                  analysis.sentiment.toLocaleLowerCase("id-ID") !== "campuran/netral" ? (
                    <Badge variant="info">{analysis.sentiment}</Badge>
                  ) : null}
                  <Badge variant="outline">{analysis.sourceCount} posting</Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-4 text-sm leading-6">{analysis.summary}</CardContent>
          </Card>

          <AnalysisNarrative
            title="Analisis posting, news, dan komentar"
            sections={[
              { title: "Isu utama", items: analysis.issues || [] },
              { title: "Temuan", items: analysis.findings || [] },
              { title: "Rekomendasi", items: analysis.recommendations || [] },
            ]}
          />
          <div className="grid gap-8 border-t border-border pt-5 lg:grid-cols-2">
            <AnalysisList title="Cakupan sumber" items={analysis.sourceOverview} />
            <AnalysisList
              title="Komentar kontroversial dengan like tertinggi"
              items={analysis.controversialCommentInsights}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Model: {analysis.model} - Dibuat{" "}
            {new Intl.DateTimeFormat("id-ID", {
              dateStyle: "medium",
              timeStyle: "short",
            }).format(new Date(analysis.generatedAt))}
          </p>
        </div>
      ) : (
        <div className="rounded-md border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
          <p>
            Klik Summarize hasil untuk menganalisis seluruh hasil yang sudah tersedia. Job yang
            gagal akan dilewati.
          </p>
        </div>
      )}

      {intelligenceAnalysis ? (
        <div className="space-y-4">
          <Card>
            <CardHeader className="border-b border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm">Laporan eksekutif untuk pimpinan</CardTitle>
                <div className="flex gap-2">
                  <Badge variant="outline">{intelligenceAnalysis.sourceCount} sumber</Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 p-4 text-sm leading-6">
              <p>{intelligenceAnalysis.executiveSummary}</p>
              <p>
                <span className="font-semibold">Situasi:</span>{" "}
                {intelligenceAnalysis.situationOverview}
              </p>
              <p>
                <span className="font-semibold">Dampak:</span>{" "}
                {intelligenceAnalysis.impactAssessment}
              </p>
              <p>
                <span className="font-semibold">Outlook:</span> {intelligenceAnalysis.outlook}
              </p>
              <p>
                <span className="font-semibold">Penilaian ancaman:</span>{" "}
                {intelligenceAnalysis.threatAssessment}
              </p>
            </CardContent>
          </Card>
          <AnalysisNarrative
            title="Produk intelijen"
            sections={[
              { title: "Key judgments", items: intelligenceAnalysis.keyJudgments },
              { title: "Aktor dan narasi", items: intelligenceAnalysis.actorsAndNarratives },
              {
                title: "Indikator dan tindakan prioritas",
                items: [
                  ...intelligenceAnalysis.indicators,
                  ...intelligenceAnalysis.priorityActions,
                ],
              },
            ]}
          />
        </div>
      ) : null}
      <AlertDialog
        open={pdfAlertOpen}
        title="PDF analisis disimpan"
        description="Ringkasan AI dan laporan eksekutif yang tersedia sudah disimpan dalam format PDF."
        confirmLabel="Tutup"
        hideCancel
        tone="success"
        onConfirm={() => setPdfAlertOpen(false)}
        onOpenChange={setPdfAlertOpen}
      />
    </div>
  );
}

function AnalysisList({ title, items }: { title: string; items: string[] }) {
  return (
    <section>
      <h3 className="text-sm font-bold">{title}</h3>
      {items.length > 0 ? (
        <ul className="mt-3 space-y-3 text-sm leading-6">
          {items.map((item) => (
            <li key={item} className="border-l-2 border-primary/50 pl-3">
              {item}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">
          Tidak ada item terpisah dari provider AI.
        </p>
      )}
    </section>
  );
}

function AnalysisNarrative({
  title,
  sections,
}: {
  title: string;
  sections: Array<{ title: string; items: string[] }>;
}) {
  return (
    <section className="border-t border-border pt-5">
      <h2 className="text-base font-bold">{title}</h2>
      <div className="mt-4 divide-y divide-border">
        {sections.map((section) => (
          <article key={section.title} className="py-4 first:pt-0">
            <h3 className="text-sm font-bold">{section.title}</h3>
            {section.items.length > 0 ? (
              <ul className="mt-3 space-y-3 text-sm leading-6">
                {section.items.map((item) => (
                  <li key={item} className="border-l-2 border-primary/50 pl-3">
                    {item}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                Tidak ada temuan pada bagian ini.
              </p>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
