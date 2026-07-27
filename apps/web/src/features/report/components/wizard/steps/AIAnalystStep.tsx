"use client";

import {
  BrainCircuit,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  LoaderCircle,
  MessageSquareText,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { ErrorAlert } from "../../../../../components/common/ErrorAlert";
import { Badge } from "../../../../../components/ui/badge";
import { Button } from "../../../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../../../components/ui/card";
import type {
  CommentEnrichmentResult,
  ReportAiAnalysis,
  ReportIntelligenceAnalysis,
  ScrapingJobReference,
  ScrapingPlatform,
} from "../../../types/report.types";
import { InsightCarousel } from "../../../../../components/enterprise/InsightCarousel";
import { useWorkspaceStore } from "../../../../../stores/workspace.store";
import { useScrapingBatchResults } from "../../../hooks/useReports";
import { extractTopCommentGroups } from "../../../utils/report-sources";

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
  const commentsStarted = useRef(false);
  const timeoutRetryCount = useRef(0);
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
  const commentBatchQuery = useScrapingBatchResults(activeWorkspaceId, commentJobs);
  const topCommentGroups = useMemo(
    () => extractTopCommentGroups(commentBatchQuery.data),
    [commentBatchQuery.data],
  );
  const commentsReady =
    !includeTopComments ||
    Boolean(commentResult && commentBatchQuery.data && commentBatchQuery.data.pending === 0);

  useEffect(() => {
    if (
      !includeTopComments ||
      commentsStarted.current ||
      isCommentsSubmitting ||
      commentResult ||
      commentsError ||
      jobs.length === 0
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
  ]);

  useEffect(() => {
    if (
      autoStarted.current ||
      isSubmitting ||
      analysis ||
      combinedJobs.length === 0 ||
      !commentsReady ||
      context.trim().length < 3
    ) {
      return;
    }
    autoStarted.current = true;
    onAnalyze({ context, jobs: combinedJobs });
  }, [analysis, combinedJobs, commentsReady, context, isSubmitting, onAnalyze]);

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
              isSubmitting || combinedJobs.length === 0 || context.length < 3 || !commentsReady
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
              disabled={!analysis || isIntelligenceSubmitting || !commentsReady}
            >
              {isIntelligenceSubmitting ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              {isIntelligenceSubmitting ? "Menyusun..." : "Generate laporan eksekutif"}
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
                Job berjalan di background. Halaman boleh direfresh atau ditinggalkan; hasil
                akan dimuat otomatis melalui polling.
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
                    : commentBatchQuery.data
                      ? `${commentBatchQuery.data.completed} selesai, ${commentBatchQuery.data.pending} diproses, ${commentBatchQuery.data.failed} gagal`
                      : "Menunggu job komentar."}
                </p>
              </div>
              {isCommentsSubmitting || commentBatchQuery.data?.pending ? (
                <LoaderCircle className="h-4 w-4 animate-spin text-primary" />
              ) : (
                <Badge variant="success">{commentJobs.length} actor komentar</Badge>
              )}
            </CardContent>
          </Card>

          {topCommentGroups.length > 0 ? (
            <div className="grid gap-4 xl:grid-cols-3">
              {topCommentGroups.map((group) => (
                <Card key={group.platform}>
                  <CardHeader className="border-b border-border p-4">
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="flex items-center gap-2 text-sm capitalize">
                        <MessageSquareText className="h-4 w-4 text-primary" />
                        {group.platform}
                      </CardTitle>
                      <Badge variant="outline">{group.comments.length} komentar</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="max-h-[30rem] space-y-3 overflow-y-auto p-4">
                    {group.comments.map((comment, index) => (
                      <article
                        key={`${comment.parentPostUrl}-${comment.author}-${index}`}
                        className="border-b border-border pb-3 last:border-0 last:pb-0"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold">
                            #{index + 1} @{comment.author}
                          </span>
                          <Badge variant="info">{comment.likes} like</Badge>
                        </div>
                        <p className="mt-2 text-xs leading-5 text-foreground">{comment.text}</p>
                        <a
                          href={comment.parentPostUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                        >
                          Posting asal
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </article>
                    ))}
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : null}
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
                  <Badge variant="info">{analysis.sentiment}</Badge>
                  <Badge variant="outline">{analysis.sourceCount} posting</Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-4 text-sm leading-6">{analysis.summary}</CardContent>
          </Card>

          <InsightCarousel
            title="Analisis Posting, News, dan Komentar"
            metadata={{
              model: analysis.model,
              generatedAt: analysis.generatedAt,
            }}
            items={[
              {
                type: "issue",
                title: "Isu utama",
                category: "Identifikasi Risiko & Kebocoran",
                badgeText: "Critical Insight",
                badgeTone: "critical",
                content: analysis.issues || [],
              },
              {
                type: "finding",
                title: "Temuan",
                category: "Persepsi Publik & Fakta Data",
                badgeText: "Key Finding",
                badgeTone: "warning",
                content: analysis.findings || [],
              },
              {
                type: "recommendation",
                title: "Rekomendasi",
                category: "Langkah Aksi & Mitigasi",
                badgeText: "Strategic Action",
                badgeTone: "info",
                content: analysis.recommendations || [],
              },
            ]}
          />
          <div className="grid gap-4 lg:grid-cols-2">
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
          <Link
            href="/engine-sessions"
            className="mt-3 inline-flex text-xs font-semibold text-primary hover:underline"
          >
            Periksa session engine
          </Link>
        </div>
      )}

      {intelligenceAnalysis ? (
        <div className="space-y-4">
          <Card>
            <CardHeader className="border-b border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm">Laporan eksekutif untuk pimpinan</CardTitle>
                <div className="flex gap-2">
                  <Badge variant="info">Confidence: {intelligenceAnalysis.confidence}</Badge>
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
          <InsightCarousel
            title="Produk Intelijen"
            metadata={{
              model: intelligenceAnalysis.model,
              generatedAt: intelligenceAnalysis.generatedAt,
            }}
            items={[
              {
                type: "finding",
                title: "Key judgments",
                category: "Penilaian Analitik",
                badgeText: "Judgment",
                badgeTone: "critical",
                content: intelligenceAnalysis.keyJudgments,
              },
              {
                type: "issue",
                title: "Aktor dan narasi",
                category: "Pemetaan Narasi",
                badgeText: "Narrative",
                badgeTone: "warning",
                content: intelligenceAnalysis.actorsAndNarratives,
              },
              {
                type: "recommendation",
                title: "Indikator dan tindakan prioritas",
                category: "Early Warning",
                badgeText: "Action",
                badgeTone: "info",
                content: [
                  ...intelligenceAnalysis.indicators,
                  ...intelligenceAnalysis.priorityActions,
                ],
              },
            ]}
          />
        </div>
      ) : null}
    </div>
  );
}

function AnalysisList({ title, items }: { title: string; items: string[] }) {
  return (
    <Card>
      <CardHeader className="border-b border-border p-4">
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent className="p-4">
        {items.length > 0 ? (
          <ul className="space-y-2 text-sm">
            {items.map((item) => (
              <li key={item} className="flex gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">Tidak ada item terpisah dari provider AI.</p>
        )}
      </CardContent>
    </Card>
  );
}
