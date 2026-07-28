"use client";

import {
  BrainCircuit,
  CalendarDays,
  CheckCircle,
  Copy,
  Download,
  Eye,
  ExternalLink,
  FileEdit,
  FileText,
  Plus,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { KPICard } from "../../../components/common/KPICard";
import { LoadingState } from "../../../components/common/LoadingState";
import { Badge } from "../../../components/ui/badge";
import { AlertDialog } from "../../../components/ui/alert-dialog";
import { Button } from "../../../components/ui/button";
import { Pagination } from "../../../components/ui/pagination";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { usePermission } from "../../auth/hooks/usePermission";
import { useInvestigations } from "../../investigation/hooks/useInvestigations";
import { useReportActions, useReportAiJob, useReports } from "../hooks/useReports";
import {
  CommentEnrichmentResult,
  ReportAiAnalysis,
  ReportDetail,
  ReportIntelligenceAnalysis,
  ReportStatus,
  StartScrapingResult,
} from "../types/report.types";
import { ReportWizard } from "./wizard/ReportWizard";
import { groupStoredCommentSources, type ReportSourceLink } from "../utils/report-sources";
import { buildExecutiveWhatsAppBrief, copyText } from "../utils/executive-brief";
import { reportService } from "../services/report.service";
import { CommentPostResults } from "./CommentPostResults";

interface PersistedReportWizard {
  currentStep: number;
  scrapingResult: StartScrapingResult | null;
  aiAnalysis: ReportAiAnalysis | null;
  intelligenceAnalysis: ReportIntelligenceAnalysis | null;
  commentResult: CommentEnrichmentResult | null;
  generatedReportId: string | null;
  analysisJobId?: string | null;
  intelligenceJobId?: string | null;
}

function statusVariant(status: ReportStatus) {
  if (status === "approved" || status === "published") return "success";
  if (status === "review") return "warning";
  return "outline";
}

export function RoleReportView() {
  const { activeWorkspaceId } = useWorkspaceStore();
  const { can, getAccessLevel } = usePermission();
  const reportsQuery = useReports(activeWorkspaceId);
  const investigationsQuery = useInvestigations(activeWorkspaceId);
  const accessLevel = getAccessLevel("reports");

  const [activeTab, setActiveTab] = useState<"semua" | "ready">("semua");
  const [showWizard, setShowWizard] = useState(false);
  const [wizardStep, setWizardStep] = useState(1);
  const [scrapingResult, setScrapingResult] = useState<StartScrapingResult | null>(null);
  const [aiAnalysis, setAiAnalysis] = useState<ReportAiAnalysis | null>(null);
  const [intelligenceAnalysis, setIntelligenceAnalysis] =
    useState<ReportIntelligenceAnalysis | null>(null);
  const [commentResult, setCommentResult] = useState<CommentEnrichmentResult | null>(null);
  const [generatedReportId, setGeneratedReportId] = useState<string | null>(null);
  const [analysisJobId, setAnalysisJobId] = useState<string | null>(null);
  const [intelligenceJobId, setIntelligenceJobId] = useState<string | null>(null);
  const [copyingReportId, setCopyingReportId] = useState<string | null>(null);
  const [copyAlert, setCopyAlert] = useState({
    open: false,
    title: "",
    description: "",
  });
  const wizardStorageKey = useMemo(
    () => (activeWorkspaceId ? `sios:report-wizard:${activeWorkspaceId}` : null),
    [activeWorkspaceId],
  );

  const actions = useReportActions(activeWorkspaceId ?? "");
  const analysisJobQuery = useReportAiJob(activeWorkspaceId, analysisJobId);
  const intelligenceJobQuery = useReportAiJob(activeWorkspaceId, intelligenceJobId);
  const resolvedAiAnalysis =
    analysisJobQuery.data?.status === "COMPLETED" &&
    analysisJobQuery.data.type === "ANALYSIS" &&
    analysisJobQuery.data.result
      ? (analysisJobQuery.data.result as ReportAiAnalysis)
      : aiAnalysis;
  const resolvedIntelligenceAnalysis =
    intelligenceJobQuery.data?.status === "COMPLETED" &&
    intelligenceJobQuery.data.type === "INTELLIGENCE" &&
    intelligenceJobQuery.data.result
      ? (intelligenceJobQuery.data.result as ReportIntelligenceAnalysis)
      : intelligenceAnalysis;

  useEffect(() => {
    if (!wizardStorageKey) return;
    const raw = sessionStorage.getItem(wizardStorageKey);
    if (!raw) return;
    let cancelled = false;
    try {
      const saved = JSON.parse(raw) as PersistedReportWizard;
      if (!saved.scrapingResult) return;
      queueMicrotask(() => {
        if (cancelled) return;
        setScrapingResult(saved.scrapingResult);
        setAiAnalysis(saved.aiAnalysis);
        setIntelligenceAnalysis(saved.intelligenceAnalysis ?? null);
        setCommentResult(saved.commentResult ?? null);
        setGeneratedReportId(saved.generatedReportId);
        setAnalysisJobId(saved.analysisJobId ?? null);
        setIntelligenceJobId(saved.intelligenceJobId ?? null);
        setWizardStep(Math.min(4, Math.max(1, saved.currentStep || 1)));
        setShowWizard(true);
      });
    } catch {
      sessionStorage.removeItem(wizardStorageKey);
    }
    return () => {
      cancelled = true;
    };
  }, [wizardStorageKey]);

  useEffect(() => {
    if (!wizardStorageKey || !showWizard || !scrapingResult) return;
    const state: PersistedReportWizard = {
      currentStep: wizardStep,
      scrapingResult,
      aiAnalysis: resolvedAiAnalysis,
      intelligenceAnalysis: resolvedIntelligenceAnalysis,
      commentResult,
      generatedReportId,
      analysisJobId,
      intelligenceJobId,
    };
    sessionStorage.setItem(wizardStorageKey, JSON.stringify(state));
  }, [
    resolvedAiAnalysis,
    resolvedIntelligenceAnalysis,
    commentResult,
    generatedReportId,
    analysisJobId,
    intelligenceJobId,
    scrapingResult,
    showWizard,
    wizardStep,
    wizardStorageKey,
  ]);

  const resetWizard = () => {
    actions.scrapingMutation.reset();
    actions.summarizeMutation.reset();
    actions.intelligenceMutation.reset();
    actions.enrichCommentsMutation.reset();
    actions.createMutation.reset();
    setWizardStep(1);
    setScrapingResult(null);
    setAiAnalysis(null);
    setIntelligenceAnalysis(null);
    setCommentResult(null);
    setGeneratedReportId(null);
    setAnalysisJobId(null);
    setIntelligenceJobId(null);
    if (wizardStorageKey) sessionStorage.removeItem(wizardStorageKey);
  };
  const openWizard = () => {
    resetWizard();
    setShowWizard(true);
  };
  const closeWizard = () => {
    setShowWizard(false);
    resetWizard();
  };
  const copyExecutiveBrief = async (reportId: string) => {
    if (!activeWorkspaceId) return;
    setCopyingReportId(reportId);
    try {
      const report = await reportService.detail(activeWorkspaceId, reportId);
      const content = asRecord(report.content);
      const intelligence = asIntelligence(content.intelligenceAnalysis);
      const scraping = asRecord(content.scraping);
      if (!intelligence) {
        throw new Error("Laporan eksekutif belum tersedia pada laporan ini");
      }
      await copyText(
        buildExecutiveWhatsAppBrief({
          title: report.title,
          context: typeof scraping.context === "string" ? scraping.context : "",
          generatedAt: intelligence.generatedAt,
          executiveSummary: intelligence.executiveSummary,
          situationOverview: intelligence.situationOverview,
          impactAssessment: intelligence.impactAssessment,
          outlook: intelligence.outlook,
          keyJudgments: intelligence.keyJudgments,
          threatAssessment: intelligence.threatAssessment,
          priorityActions: intelligence.priorityActions,
          confidence: intelligence.confidence,
        }),
      );
      setCopyAlert({
        open: true,
        title: "Format WhatsApp tersalin",
        description: "Brief eksekutif ringkas sudah siap ditempel langsung ke WhatsApp.",
      });
    } catch (error) {
      setCopyAlert({
        open: true,
        title: "Brief belum dapat disalin",
        description:
          error instanceof Error ? error.message : "Terjadi kesalahan saat menyalin brief.",
      });
    } finally {
      setCopyingReportId(null);
    }
  };

  if (!activeWorkspaceId || reportsQuery.isLoading) return <LoadingState />;
  if (reportsQuery.isError) {
    return (
      <ErrorAlert
        title="Reports API belum tersedia"
        message={reportsQuery.error.message}
        onRetry={() => reportsQuery.refetch()}
      />
    );
  }
  if (!reportsQuery.data) return <LoadingState />;

  const overview = reportsQuery.data;
  const canCreateReport = can("report.create") || can("report.draft.create");
  const canExecuteScraping = can("engine.execute") || can("engine.select");
  const canEnrichComments = can("report.comments.enrich");
  const analysisProcessing =
    actions.summarizeMutation.isPending || analysisJobQuery.data?.status === "PROCESSING";
  const intelligenceProcessing =
    actions.intelligenceMutation.isPending || intelligenceJobQuery.data?.status === "PROCESSING";
  const analysisError =
    actions.summarizeMutation.error?.message ??
    analysisJobQuery.error?.message ??
    (analysisJobQuery.data?.status === "FAILED"
      ? (analysisJobQuery.data.errorMessage ?? "Analisis AI gagal diproses")
      : null);
  const intelligenceError =
    actions.intelligenceMutation.error?.message ??
    intelligenceJobQuery.error?.message ??
    (intelligenceJobQuery.data?.status === "FAILED"
      ? (intelligenceJobQuery.data.errorMessage ?? "Laporan eksekutif gagal diproses")
      : null);
  const reportActionError =
    actions.createMutation.error?.message ??
    actions.generateMutation.error?.message ??
    actions.approveMutation.error?.message ??
    actions.publishMutation.error?.message ??
    actions.exportMutation.error?.message ??
    actions.scrapingMutation.error?.message;

  // Wizard overrides main view
  if (showWizard) {
    return (
      <ReportWizard
        onCancel={closeWizard}
        currentStep={wizardStep}
        onStepChange={setWizardStep}
        investigations={investigationsQuery.data?.items ?? []}
        canExecuteScraping={canExecuteScraping}
        canEnrichComments={canEnrichComments}
        onScrapingSubmit={(input) => {
          actions.summarizeMutation.reset();
          setAiAnalysis(null);
          setIntelligenceAnalysis(null);
          setCommentResult(null);
          setGeneratedReportId(null);
          setAnalysisJobId(null);
          setIntelligenceJobId(null);
          actions.scrapingMutation.mutate(input, {
            onSuccess: setScrapingResult,
          });
        }}
        isScrapingSubmitting={actions.scrapingMutation.isPending}
        {...(scrapingResult ? { scrapingResult } : {})}
        onAiSubmit={(input) => {
          setAnalysisJobId(null);
          setAiAnalysis(null);
          actions.summarizeMutation.mutate(input, {
            onSuccess: (job) => setAnalysisJobId(job.id),
          });
        }}
        isAiSubmitting={analysisProcessing}
        {...(resolvedAiAnalysis ? { aiAnalysis: resolvedAiAnalysis } : {})}
        aiError={analysisError}
        onCommentsSubmit={(input) =>
          actions.enrichCommentsMutation.mutate(input, {
            onSuccess: setCommentResult,
          })
        }
        isCommentsSubmitting={actions.enrichCommentsMutation.isPending}
        {...(commentResult ? { commentResult } : {})}
        commentsError={actions.enrichCommentsMutation.error?.message ?? null}
        canGenerateIntelligence={can("report.intelligence.generate")}
        onIntelligenceSubmit={(input) => {
          setIntelligenceJobId(null);
          setIntelligenceAnalysis(null);
          actions.intelligenceMutation.mutate(input, {
            onSuccess: (job) => setIntelligenceJobId(job.id),
          });
        }}
        isIntelligenceSubmitting={intelligenceProcessing}
        {...(resolvedIntelligenceAnalysis
          ? { intelligenceAnalysis: resolvedIntelligenceAnalysis }
          : {})}
        intelligenceError={intelligenceError}
        onReportSubmit={(values, sources, cb) => {
          actions.createMutation.mutate(
            {
              investigationId: values.investigationId,
              title: values.title,
              content: {
                summary: values.summary,
                scraping: scrapingResult
                  ? {
                      mode: scrapingResult.mode,
                      queries: scrapingResult.queries,
                      context: scrapingResult.context,
                      lookbackDays: scrapingResult.lookbackDays,
                      jobs: scrapingResult.jobs,
                    }
                  : null,
                aiAnalysis: resolvedAiAnalysis,
                intelligenceAnalysis: resolvedIntelligenceAnalysis,
                sources,
              },
            },
            {
              onSuccess: (report) => {
                setGeneratedReportId(report.id);
                cb();
              },
            },
          );
        }}
        isReportSubmitting={actions.createMutation.isPending}
        generatedReportId={generatedReportId}
      />
    );
  }

  // Filter based on tab
  const displayedReports =
    activeTab === "ready"
      ? overview.reports.filter(
          (r) => r.status === "published" || r.status === "approved" || r.status === "review",
        )
      : overview.reports;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <FileEdit className="h-5 w-5 text-primary" />
          <div>
            <h2 className="text-sm font-bold text-foreground">Report Workspace</h2>
            <p className="text-xs text-muted-foreground">Access level: {accessLevel}</p>
          </div>
        </div>
        {can("report.audit") ? <Badge variant="info">Audit reports</Badge> : null}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KPICard title="Total" value={overview.total} icon={<FileText className="h-4 w-4" />} />
        <KPICard title="Draft" value={overview.drafts} icon={<FileEdit className="h-4 w-4" />} />
        <KPICard
          title="Approved"
          value={overview.approved}
          icon={<CheckCircle className="h-4 w-4" />}
        />
      </div>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label="Reports"
          className="flex gap-1 border-b border-border w-full sm:w-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "semua"}
            className={`flex h-10 items-center gap-2 border-b-2 px-4 text-sm font-semibold ${
              activeTab === "semua"
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => setActiveTab("semua")}
          >
            <FileText className="h-4 w-4" />
            Semua Laporan
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "ready"}
            className={`flex h-10 items-center gap-2 border-b-2 px-4 text-sm font-semibold ${
              activeTab === "ready"
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => setActiveTab("ready")}
          >
            <CheckCircle className="h-4 w-4" />
            Report Result
          </button>
        </div>

        {canCreateReport ? (
          <Button size="sm" className="gap-2 text-xs font-semibold" onClick={openWizard}>
            <Plus className="h-3.5 w-3.5" />
            Buat Laporan
          </Button>
        ) : null}
      </div>

      {reportActionError ? (
        <ErrorAlert title="Aksi laporan gagal" message={reportActionError} />
      ) : null}

      {actions.detailMutation.data ? (
        <Card className="border-primary/50 shadow-md">
          <CardHeader className="flex flex-row items-center justify-between pb-2 border-b border-border">
            <div>
              <CardTitle className="text-sm font-bold text-foreground">
                {actions.detailMutation.data.title}
              </CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">
                Detail analisis laporan dan dokumentasi sumber.
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 text-xs"
                onClick={() => printReportPdf(actions.detailMutation.data!)}
              >
                <Download className="h-3.5 w-3.5" />
                Save as PDF
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 text-xs"
                onClick={() => copyExecutiveBrief(actions.detailMutation.data!.id)}
                disabled={copyingReportId === actions.detailMutation.data.id}
              >
                <Copy className="h-3.5 w-3.5" />
                Copy WhatsApp
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => actions.detailMutation.reset()}
              >
                Tutup Detail
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <ReportAnalysisDetail report={actions.detailMutation.data} />
          </CardContent>
        </Card>
      ) : null}

      {displayedReports.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-10 w-10 text-muted-foreground" />}
          title="Belum ada laporan"
          description={
            activeTab === "ready"
              ? "Belum ada laporan yang siap (status review, approved, atau published)."
              : "Laporan workspace akan tampil setelah dibuat melalui wizard."
          }
          {...(canCreateReport && activeTab === "semua"
            ? {
                actionLabel: "Buat Laporan Baru",
                onAction: openWizard,
              }
            : {})}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {displayedReports.map((report) => (
            <Card key={report.id} className="overflow-hidden">
              <CardHeader className="border-b border-border p-4">
                <div className="flex items-start justify-between gap-3">
                  <CardTitle className="line-clamp-2 text-sm">{report.title}</CardTitle>
                  <Badge variant={statusVariant(report.status)} className="shrink-0">
                    {report.status}
                  </Badge>
                </div>
                <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CalendarDays className="h-3.5 w-3.5" />
                  {new Intl.DateTimeFormat("id-ID", {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone: "Asia/Jakarta",
                  }).format(new Date(report.updatedAt))}
                </p>
              </CardHeader>
              <CardContent className="space-y-4 p-4">
                <p className="text-xs text-muted-foreground">
                  Disusun oleh {report.author}. Klik view untuk melihat resume isu, temuan,
                  rekomendasi, dan link sumber posting.
                </p>
                <div className="flex flex-wrap gap-2">
                  {can("report.edit") && report.status === "draft" ? (
                    <Button size="sm" variant="outline" className="h-8 text-xs">
                      Edit
                    </Button>
                  ) : null}
                  {can("report.generate") && report.status === "draft" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={() => actions.generateMutation.mutate(report.id)}
                      disabled={actions.generateMutation.isPending}
                    >
                      Generate
                    </Button>
                  ) : null}
                  {can("report.approve") && report.status === "review" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={() => actions.approveMutation.mutate(report.id)}
                      disabled={actions.approveMutation.isPending}
                    >
                      Approve
                    </Button>
                  ) : null}
                  {can("report.publish") && report.status === "approved" ? (
                    <Button
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => actions.publishMutation.mutate(report.id)}
                      disabled={actions.publishMutation.isPending}
                    >
                      Publish
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1 text-xs"
                    onClick={() =>
                      actions.detailMutation.mutate(report.id, {
                        onSuccess: printReportPdf,
                      })
                    }
                    disabled={actions.detailMutation.isPending}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Save as PDF
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1 text-xs"
                    onClick={() => copyExecutiveBrief(report.id)}
                    disabled={copyingReportId === report.id}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy WA
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1 text-xs"
                    onClick={() => actions.detailMutation.mutate(report.id)}
                    disabled={actions.detailMutation.isPending}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    View
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <AlertDialog
        open={copyAlert.open}
        title={copyAlert.title}
        description={copyAlert.description}
        confirmLabel="Tutup"
        hideCancel
        onConfirm={() => setCopyAlert((current) => ({ ...current, open: false }))}
        onOpenChange={(open) => setCopyAlert((current) => ({ ...current, open }))}
      />
    </div>
  );
}

function ReportAnalysisDetail({ report }: { report: ReportDetail }) {
  const [sourcePage, setSourcePage] = useState(1);
  const content = asRecord(report.content);
  const analysis = asAnalysis(content.aiAnalysis);
  const intelligence = asIntelligence(content.intelligenceAnalysis);
  const sources = asSources(content.sources);
  const commentGroups = groupStoredCommentSources(sources);
  const scraping = asRecord(content.scraping);
  const queries = stringArray(scraping.queries);
  const context = typeof scraping.context === "string" ? scraping.context : "";
  const sourceTotalPages = Math.max(1, Math.ceil(sources.length / 8));
  const visibleSources = sources.slice((sourcePage - 1) * 8, sourcePage * 8);

  if (!analysis) {
    return (
      <div className="rounded-md border border-dashed border-border p-6 text-sm text-muted-foreground">
        Laporan ini belum memiliki hasil analisis AI.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <section className="grid gap-4 md:grid-cols-[1.4fr_0.8fr]">
        <Card>
          <CardContent className="p-4">
            <div className="mb-3 flex items-center gap-2">
              <BrainCircuit className="h-4 w-4 text-primary" />
              <p className="text-sm font-bold">Resume isu</p>
            </div>
            <p className="text-sm leading-6">{analysis.summary}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-3 p-4 text-xs">
            <InfoRow label="Sentimen" value={analysis.sentiment} />
            <InfoRow label="Posting sumber" value={`${analysis.sourceCount} posting`} />
            <InfoRow label="Job selesai" value={`${analysis.completedJobs} job`} />
            <InfoRow label="Model" value={analysis.model} />
          </CardContent>
        </Card>
      </section>

      {context || queries.length > 0 ? (
        <section className="rounded-md border border-border p-4">
          <p className="text-xs font-semibold text-muted-foreground">Context analisis</p>
          {context ? <p className="mt-2 text-sm leading-6">{context}</p> : null}
          <div className="mt-3 flex flex-wrap gap-2">
            {queries.map((query, qIdx) => (
              <Badge key={`${query}-${qIdx}`} variant="outline">
                {query}
              </Badge>
            ))}
          </div>
        </section>
      ) : null}

      <AnalysisNarrative
        sections={[
          { title: "Isu utama", items: analysis.issues || [] },
          { title: "Temuan", items: analysis.findings || [] },
          { title: "Rekomendasi", items: analysis.recommendations || [] },
        ]}
      />
      <div className="grid gap-8 border-t border-border pt-5 lg:grid-cols-2">
        <ReportList title="Cakupan sumber" items={analysis.sourceOverview} />
        <ReportList
          title="Komentar kontroversial dengan like tertinggi"
          items={analysis.controversialCommentInsights}
        />
      </div>

      {intelligence ? (
        <section className="space-y-4 border-t border-border pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold">Laporan eksekutif untuk pimpinan</h3>
            <Badge variant="info">Confidence: {intelligence.confidence}</Badge>
          </div>
          <Card>
            <CardContent className="space-y-3 p-4 text-sm leading-6">
              <p>{intelligence.executiveSummary}</p>
              <p>
                <span className="font-semibold">Situasi:</span> {intelligence.situationOverview}
              </p>
              <p>
                <span className="font-semibold">Dampak:</span> {intelligence.impactAssessment}
              </p>
              <p>
                <span className="font-semibold">Outlook:</span> {intelligence.outlook}
              </p>
              <p>
                <span className="font-semibold">Penilaian ancaman:</span>{" "}
                {intelligence.threatAssessment}
              </p>
            </CardContent>
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <ReportList title="Key judgments" items={intelligence.keyJudgments} />
            <ReportList title="Aktor dan narasi" items={intelligence.actorsAndNarratives} />
            <ReportList title="Indikator" items={intelligence.indicators} />
            <ReportList title="Tindakan prioritas" items={intelligence.priorityActions} />
            <ReportList title="Intelligence gaps" items={intelligence.intelligenceGaps} />
          </div>
        </section>
      ) : null}

      {commentGroups.length > 0 ? (
        <section className="space-y-3 border-t border-border pt-5">
          <div>
            <h3 className="text-sm font-bold">Posting dan komentar teratas</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Hasil yang tersimpan, dikelompokkan per platform dan posting asal.
            </p>
          </div>
          <CommentPostResults groups={commentGroups} />
        </section>
      ) : null}

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-bold">Dokumentasi link sumber</h3>
          <Badge variant="outline">{sources.length} tautan</Badge>
        </div>
        {sources.length > 0 ? (
          <>
            <div className="divide-y divide-border rounded-md border border-border">
              {visibleSources.map((source, sIdx) => (
                <div
                  key={`${source.url || source.platform}-${sIdx}`}
                  className="space-y-3 p-3 text-xs"
                >
                  <div className="grid gap-2 md:grid-cols-[120px_1fr_auto] md:items-center">
                    <div>
                      <p className="font-semibold capitalize">{source.platform}</p>
                      <p className="text-muted-foreground">
                        {source.author ? `@${source.author.replace(/^@/, "")}` : source.query}
                      </p>
                    </div>
                    <p className="line-clamp-2 text-muted-foreground">
                      {source.caption ?? source.url}
                    </p>
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-primary"
                    >
                      Buka
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                  {source.topComments.length > 0 ? (
                    <details className="rounded-md border border-border">
                      <summary className="cursor-pointer px-3 py-2 font-semibold">
                        Lihat komentar teratas ({source.topComments.length})
                      </summary>
                      <div className="divide-y divide-border border-t border-border">
                        {source.topComments.map((comment, index) => (
                          <div key={`${comment.author}-${index}`} className="p-3">
                            <div className="flex justify-between gap-2">
                              <span className="font-semibold">{comment.author}</span>
                              <span>{comment.likes} like</span>
                            </div>
                            <p className="mt-1 text-muted-foreground">{comment.text}</p>
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : null}
                </div>
              ))}
            </div>
            <Pagination
              page={Math.min(sourcePage, sourceTotalPages)}
              totalPages={sourceTotalPages}
              label="Dokumentasi sumber"
              onPageChange={setSourcePage}
            />
          </>
        ) : (
          <p className="rounded-md border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
            Link sumber tidak tersedia pada laporan ini.
          </p>
        )}
      </section>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-muted-foreground">{label}</p>
      <p className="mt-1 font-semibold">{value}</p>
    </div>
  );
}

function ReportList({ title, items }: { title: string; items: string[] }) {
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
        <p className="mt-3 text-xs text-muted-foreground">Tidak ada data.</p>
      )}
    </section>
  );
}

function AnalysisNarrative({ sections }: { sections: Array<{ title: string; items: string[] }> }) {
  return (
    <section className="border-t border-border pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold">Analisis posting, news, dan komentar</h2>
        <p className="text-xs text-muted-foreground">
          Dijabarkan berdasarkan seluruh sumber tersedia.
        </p>
      </div>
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

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
}

function asSources(value: unknown): ReportSourceLink[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => asRecord(item))
    .filter((item) => typeof item.url === "string")
    .map((item) => ({
      platform: String(item.platform) as ReportSourceLink["platform"],
      query: typeof item.query === "string" ? item.query : "",
      url: String(item.url),
      author: typeof item.author === "string" ? item.author : null,
      caption: typeof item.caption === "string" ? item.caption : null,
      imageUrl: typeof item.imageUrl === "string" ? item.imageUrl : null,
      topComments: Array.isArray(item.topComments)
        ? item.topComments
            .map((comment) => asRecord(comment))
            .filter((comment) => typeof comment.text === "string")
            .map((comment) => ({
              author: typeof comment.author === "string" ? comment.author : "unknown",
              text: String(comment.text),
              likes: Number(comment.likes) || 0,
            }))
            .slice(0, 10)
        : [],
    }));
}

function asAnalysis(value: unknown): ReportAiAnalysis | null {
  const record = asRecord(value);
  if (typeof record.summary !== "string") return null;
  return {
    summary: record.summary,
    sourceOverview: stringArray(record.sourceOverview),
    controversialCommentInsights: stringArray(record.controversialCommentInsights),
    issues: stringArray(record.issues),
    findings: stringArray(record.findings),
    sentiment: typeof record.sentiment === "string" ? record.sentiment : "unknown",
    recommendations: stringArray(record.recommendations),
    model: typeof record.model === "string" ? record.model : "unknown",
    generatedAt:
      typeof record.generatedAt === "string" ? record.generatedAt : new Date().toISOString(),
    sourceCount: typeof record.sourceCount === "number" ? record.sourceCount : 0,
    completedJobs: typeof record.completedJobs === "number" ? record.completedJobs : 0,
    failedJobs: typeof record.failedJobs === "number" ? record.failedJobs : 0,
    pendingJobs: typeof record.pendingJobs === "number" ? record.pendingJobs : 0,
    partial: Boolean(record.partial),
    warnings: stringArray(record.warnings),
    degraded: Boolean(record.degraded),
    providerWarning: typeof record.providerWarning === "string" ? record.providerWarning : null,
  };
}

function asIntelligence(value: unknown): ReportIntelligenceAnalysis | null {
  const record = asRecord(value);
  if (typeof record.executiveSummary !== "string") return null;
  return {
    executiveSummary: record.executiveSummary,
    situationOverview:
      typeof record.situationOverview === "string"
        ? record.situationOverview
        : "Gambaran situasi tidak tersedia.",
    impactAssessment:
      typeof record.impactAssessment === "string"
        ? record.impactAssessment
        : "Penilaian dampak tidak tersedia.",
    outlook:
      typeof record.outlook === "string" ? record.outlook : "Outlook belum dapat ditentukan.",
    keyJudgments: stringArray(record.keyJudgments),
    threatAssessment:
      typeof record.threatAssessment === "string" ? record.threatAssessment : "Tidak tersedia",
    actorsAndNarratives: stringArray(record.actorsAndNarratives),
    indicators: stringArray(record.indicators),
    intelligenceGaps: stringArray(record.intelligenceGaps),
    recommendations: stringArray(record.recommendations),
    priorityActions: stringArray(record.priorityActions),
    confidence: typeof record.confidence === "string" ? record.confidence : "tidak ditentukan",
    model: typeof record.model === "string" ? record.model : "unknown",
    generatedAt:
      typeof record.generatedAt === "string" ? record.generatedAt : new Date().toISOString(),
    degraded: Boolean(record.degraded),
    providerWarning: typeof record.providerWarning === "string" ? record.providerWarning : null,
    sourceCount: typeof record.sourceCount === "number" ? record.sourceCount : 0,
    completedJobs: typeof record.completedJobs === "number" ? record.completedJobs : 0,
    failedJobs: typeof record.failedJobs === "number" ? record.failedJobs : 0,
    pendingJobs: typeof record.pendingJobs === "number" ? record.pendingJobs : 0,
    partial: Boolean(record.partial),
  };
}

function printReportPdf(report: ReportDetail) {
  const content = asRecord(report.content);
  const analysis = asAnalysis(content.aiAnalysis);
  const intelligence = asIntelligence(content.intelligenceAnalysis);
  const sources = asSources(content.sources);
  const scraping = asRecord(content.scraping);
  const context = typeof scraping.context === "string" ? scraping.context : "";
  const queries = stringArray(scraping.queries);
  const createdAt = new Intl.DateTimeFormat("id-ID", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(new Date(report.updatedAt));
  const document = new PdfDocument(report.title);
  document.heading(report.title, 18);
  document.text(`SIOS Platform - ${createdAt} - Status ${report.status}`, 10);
  document.gap(12);

  document.chapter(
    "BAB I - Ringkasan Eksekutif",
    intelligence?.executiveSummary ?? analysis?.summary ?? "Belum ada analisis AI.",
  );
  document.chapter("BAB II - Context dan Ruang Lingkup", [
    context || "Context tidak tersedia.",
    `Keyword/hashtag: ${queries.join(", ") || "-"}`,
    `Posting sumber: ${analysis?.sourceCount ?? sources.length}`,
    `Sentimen: ${analysis?.sentiment ?? "unknown"}`,
  ]);
  document.chapter("BAB III - Analisis Sumber", [
    analysis?.summary ?? "Belum ada analisis sumber.",
    ...numberedLines(analysis?.sourceOverview ?? []),
  ]);
  document.chapter("BAB IV - Isu dan Temuan", [
    ...numberedLines(analysis?.issues ?? []),
    ...numberedLines(analysis?.findings ?? []),
  ]);
  document.chapter(
    "BAB V - Komentar Kontroversial dengan Like Tertinggi",
    numberedLines(analysis?.controversialCommentInsights ?? []),
  );
  document.chapter(
    "BAB VI - Situasi, Dampak, dan Outlook",
    intelligence
      ? [
          `Situasi: ${intelligence.situationOverview}`,
          `Dampak: ${intelligence.impactAssessment}`,
          `Outlook: ${intelligence.outlook}`,
          `Penilaian ancaman: ${intelligence.threatAssessment}`,
          `Confidence: ${intelligence.confidence}`,
        ]
      : ["Produk intelijen belum tersedia."],
  );
  document.chapter(
    "BAB VII - Key Judgments, Indikator, dan Tindakan Prioritas",
    intelligence
      ? [
          ...numberedLines(intelligence.keyJudgments),
          ...numberedLines(intelligence.indicators),
          ...numberedLines(intelligence.priorityActions),
        ]
      : ["Tidak ada data."],
  );
  document.chapter(
    "Lampiran - Dokumentasi Link Sumber",
    sources.length > 0
      ? sources.map(
          (source, index) =>
            `${index + 1}. ${source.platform} - ${source.author ?? source.query}\n` +
            `Caption: ${source.caption ?? "-"}\n` +
            `Link: ${source.url}`,
        )
      : ["Tidak ada link sumber."],
  );

  const blob = document.toBlob();
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  anchor.href = url;
  anchor.download = `${safeFilename(report.title)}.pdf`;
  window.document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
}

function numberedLines(items: string[]) {
  return items.length > 0
    ? items.map((item, index) => `${index + 1}. ${item}`)
    : ["Tidak ada data."];
}

function safeFilename(value: string) {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "sios-report"
  );
}

class PdfDocument {
  private readonly pageWidth = 595.28;
  private readonly pageHeight = 841.89;
  private readonly margin = 48;
  private readonly contentWidth = this.pageWidth - this.margin * 2;
  private pages: string[][] = [[]];
  private y = this.pageHeight - this.margin;

  constructor(private readonly title: string) {}

  heading(value: string, size = 14) {
    this.ensureSpace(size + 12);
    this.drawText(value, size, true);
    this.y -= 8;
  }

  text(value: string, size = 10) {
    for (const paragraph of this.paragraphs(value)) {
      const lines = this.wrap(paragraph, size);
      for (const line of lines) this.drawText(line, size, false);
      this.y -= 4;
    }
  }

  gap(value: number) {
    this.y -= value;
  }

  chapter(title: string, body: string | string[]) {
    this.ensureSpace(80);
    this.heading(title, 13);
    if (Array.isArray(body)) {
      for (const item of body) this.text(item, 10);
    } else {
      this.text(body, 10);
    }
    this.gap(8);
  }

  toBlob() {
    const objects: string[] = [];
    objects.push("<< /Type /Catalog /Pages 2 0 R >>");
    const pageObjectStart = 4;
    const pageRefs = this.pages.map((_, index) => `${pageObjectStart + index * 2} 0 R`).join(" ");
    objects.push(`<< /Type /Pages /Kids [ ${pageRefs} ] /Count ${this.pages.length} >>`);
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

    this.pages.forEach((operations, index) => {
      const pageObjectId = pageObjectStart + index * 2;
      const contentObjectId = pageObjectId + 1;
      const stream = operations.join("\n");
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.pageWidth} ${this.pageHeight}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjectId} 0 R >>`,
      );
      objects.push(`<< /Length ${byteLength(stream)} >>\nstream\n${stream}\nendstream`);
    });

    const chunks = ["%PDF-1.4\n"];
    const offsets = [0];
    objects.forEach((object, index) => {
      offsets.push(byteLength(chunks.join("")));
      chunks.push(`${index + 1} 0 obj\n${object}\nendobj\n`);
    });
    const xrefOffset = byteLength(chunks.join(""));
    chunks.push(`xref\n0 ${objects.length + 1}\n`);
    chunks.push("0000000000 65535 f \n");
    offsets.slice(1).forEach((offset) => {
      chunks.push(`${String(offset).padStart(10, "0")} 00000 n \n`);
    });
    chunks.push(
      `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info << /Title (${pdfString(this.title)}) >> >>\nstartxref\n${xrefOffset}\n%%EOF`,
    );
    return new Blob(chunks, { type: "application/pdf" });
  }

  private currentPage() {
    const page = this.pages[this.pages.length - 1];
    if (page) return page;
    this.addPage();
    return this.pages[this.pages.length - 1]!;
  }

  private addPage() {
    this.pages.push([]);
    this.y = this.pageHeight - this.margin;
  }

  private ensureSpace(required: number) {
    if (this.y - required < this.margin) this.addPage();
  }

  private drawText(value: string, size: number, bold: boolean) {
    this.ensureSpace(size + 6);
    const normalized = normalizePdfText(value);
    this.currentPage().push(
      `BT /F1 ${size} Tf ${this.margin} ${this.y.toFixed(2)} Td (${pdfString(
        bold ? normalized.toUpperCase() : normalized,
      )}) Tj ET`,
    );
    this.y -= size + 5;
  }

  private paragraphs(value: string) {
    return value
      .split(/\n+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  private wrap(value: string, size: number) {
    const words = normalizePdfText(value).split(/\s+/).filter(Boolean);
    const maxChars = Math.max(32, Math.floor(this.contentWidth / (size * 0.52)));
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (next.length > maxChars && line) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
    return lines.length > 0 ? lines : [""];
  }
}

function normalizePdfText(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function pdfString(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function byteLength(value: string) {
  return new TextEncoder().encode(value).length;
}
