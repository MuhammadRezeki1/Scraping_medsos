"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Copy,
  Download,
  MessageSquareMore,
  Play,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "../../../../components/ui/button";
import { PermissionGuard } from "../../../../features/auth/components/PermissionGuard";
import { datasetService } from "../../../../features/dataset/services/dataset.service";
import type { DatasetAnalysis } from "../../../../features/dataset/types/dataset.types";
import { saveExecutiveReportPdf } from "../../../../features/report/utils/report-pdf";
import { useWorkspaceStore } from "../../../../stores/workspace.store";

const STEPS = [
  { key: "dataset", label: "Dataset" },
  { key: "summary", label: "AI Summary" },
  { key: "entity", label: "Entity" },
  { key: "sentiment", label: "Sentiment" },
  { key: "trend", label: "Trend" },
  { key: "network", label: "Network" },
  { key: "final", label: "Final Report" },
] as const;
type StepKey = (typeof STEPS)[number]["key"];

export default function AnalysisDetailPage() {
  const params = useParams<{ id: string }>();
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const queryClient = useQueryClient();
  const [activeStep, setActiveStep] = useState<StepKey>("dataset");
  const [notice, setNotice] = useState("");
  const analysis = useQuery({
    queryKey: ["dataset", workspaceId, "analysis", params.id],
    queryFn: () => datasetService.analysis(params.id),
    enabled: Boolean(workspaceId && params.id),
    refetchInterval: 10_000,
  });
  const refresh = () =>
    void queryClient.invalidateQueries({
      queryKey: ["dataset", workspaceId, "analysis", params.id],
    });
  const run = useMutation({
    mutationFn: (step: Exclude<StepKey, "dataset">) => datasetService.runStep(params.id, step),
    onSuccess: refresh,
    onError: (error) => setNotice(error instanceof Error ? error.message : "Analisis gagal"),
  });
  const comments = useMutation({
    mutationFn: () => datasetService.scrapeComments(params.id),
    onSuccess: (result) => setNotice(`${result.queued} job komentar dimasukkan ke antrean.`),
    onError: (error) => setNotice(error instanceof Error ? error.message : "Komentar gagal"),
  });
  const whatsapp = useMutation({
    mutationFn: () => datasetService.whatsapp(params.id),
    onSuccess: async (result) => {
      await navigator.clipboard.writeText(result.text);
      setNotice("Ringkasan AI untuk WhatsApp sudah disalin.");
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Ringkasan WA gagal"),
  });
  const item = analysis.data;
  const content = useMemo(() => stepContent(item, activeStep), [item, activeStep]);
  return (
    <PermissionGuard module="analysis-workflow">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="flex items-center gap-3">
            <Link
              href="/analysis-workflow"
              className="flex h-9 w-9 items-center justify-center rounded-md border border-input hover:bg-accent"
              title="Kembali"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div>
              <h1 className="text-xl font-bold">{item?.title ?? "Analysis Workflow"}</h1>
              <p className="text-xs text-muted-foreground">
                {item?.masterTopic
                  ? `${item.masterTopic.category} / ${item.masterTopic.name}`
                  : "Lintas master topic"}
              </p>
            </div>
          </div>
          <span className="rounded-md border border-border bg-card px-3 py-1.5 font-mono text-xs">
            {item?.status ?? "LOADING"}
          </span>
        </div>

        <div className="overflow-x-auto border-b border-border">
          <div className="flex min-w-max">
            {STEPS.map((step, index) => {
              const available = Boolean(stepContent(item, step.key));
              return (
                <button
                  key={step.key}
                  onClick={() => setActiveStep(step.key)}
                  className={`flex h-12 items-center gap-2 border-b-2 px-4 text-xs font-semibold ${
                    activeStep === step.key
                      ? "border-primary text-primary"
                      : "border-transparent text-muted-foreground"
                  }`}
                >
                  {available ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <span className="font-mono">{index + 1}</span>}
                  {step.label}
                </button>
              );
            })}
          </div>
        </div>

        {notice && (
          <div className="rounded-md border border-primary/30 bg-primary/10 px-4 py-3 text-xs">
            {notice}
          </div>
        )}

        <section className="rounded-md border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold">
                {STEPS.find((step) => step.key === activeStep)?.label}
              </h2>
              <p className="text-xs text-muted-foreground">
                {activeStep === "dataset"
                  ? "Dataset tersimpan yang menjadi dasar seluruh analisis."
                  : "Hasil analisis AI hanya menggunakan dataset dan komentar tersimpan."}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {activeStep === "dataset" && (
                <Button
                  variant="outline"
                  disabled={comments.isPending}
                  onClick={() => comments.mutate()}
                >
                  <MessageSquareMore className="mr-2 h-4 w-4" />
                  Scrape Komentar
                </Button>
              )}
              {activeStep !== "dataset" && (
                <Button
                  disabled={run.isPending}
                  onClick={() => run.mutate(activeStep)}
                >
                  <Play className="mr-2 h-4 w-4" />
                  Jalankan Tahap
                </Button>
              )}
              <Button
                variant="outline"
                disabled={!content}
                onClick={() => {
                  if (item && content) downloadStep(item, activeStep, content);
                }}
              >
                <Download className="mr-2 h-4 w-4" />
                PDF
              </Button>
              {activeStep === "final" && (
                <Button
                  variant="outline"
                  disabled={!item?.finalStep || whatsapp.isPending}
                  onClick={() => whatsapp.mutate()}
                >
                  <Copy className="mr-2 h-4 w-4" />
                  Copy WA
                </Button>
              )}
            </div>
          </div>
          <div className="p-5">
            {content ? (
              <AnalysisContent value={content} />
            ) : (
              <div className="py-16 text-center">
                <Bot className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
                <p className="text-sm font-semibold">Tahap ini belum dijalankan</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Jalankan tahap secara berurutan agar konteks laporan tetap lengkap.
                </p>
              </div>
            )}
          </div>
        </section>
      </div>
    </PermissionGuard>
  );
}

function stepContent(item: DatasetAnalysis | undefined, step: StepKey) {
  if (!item) return null;
  const map = {
    dataset: item.datasetStep,
    summary: item.summaryStep,
    entity: item.entityStep,
    sentiment: item.sentimentStep,
    trend: item.trendStep,
    network: item.networkStep,
    final: item.finalStep,
  };
  return map[step];
}

function AnalysisContent({ value }: { value: Record<string, unknown> }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {Object.entries(value).map(([key, item]) => (
        <div key={key} className="rounded-md border border-border bg-background p-4">
          <h3 className="mb-2 text-xs font-semibold uppercase text-primary">
            {key.replace(/([A-Z])/g, " $1")}
          </h3>
          {Array.isArray(item) ? (
            <ul className="space-y-2 text-sm">
              {item.slice(0, 50).map((entry, index) => (
                <li key={index} className="border-b border-border pb-2 last:border-0">
                  {typeof entry === "object" ? JSON.stringify(entry) : String(entry)}
                </li>
              ))}
            </ul>
          ) : typeof item === "object" && item !== null ? (
            <pre className="overflow-x-auto whitespace-pre-wrap text-xs leading-5 text-muted-foreground">
              {JSON.stringify(item, null, 2)}
            </pre>
          ) : (
            <p className="whitespace-pre-wrap text-sm leading-6">{String(item ?? "-")}</p>
          )}
        </div>
      ))}
    </div>
  );
}

function downloadStep(
  analysis: DatasetAnalysis,
  step: StepKey,
  content: Record<string, unknown>,
) {
  const summary =
    typeof content.summary === "string"
      ? content.summary
      : typeof content.executiveSummary === "string"
        ? content.executiveSummary
        : JSON.stringify(content, null, 2);
  saveExecutiveReportPdf({
    id: analysis.id,
    title: `${analysis.title} - ${STEPS.find((item) => item.key === step)?.label}`,
    status: analysis.status,
    updatedAt: analysis.updatedAt,
    context: analysis.masterTopic?.name ?? "Dataset OSINT SIOS",
    queries: [],
    summary,
    sourceOverview: arrayOfStrings(content.sourceOverview),
    controversialCommentInsights: arrayOfStrings(content.controversialCommentInsights),
    issues: arrayOfStrings(content.issues),
    findings: arrayOfStrings(content.findings),
    recommendations: arrayOfStrings(content.recommendations),
    sentiment: typeof content.sentiment === "string" ? content.sentiment : "-",
    sourceCount: Number((analysis.datasetStep as { total?: number } | null)?.total ?? 0),
    executiveSummary:
      typeof content.executiveSummary === "string" ? content.executiveSummary : undefined,
    sources: [],
  });
}

function arrayOfStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item)) : [];
}
