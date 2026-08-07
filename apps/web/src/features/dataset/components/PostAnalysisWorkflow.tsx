"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  CheckCircle2,
  FileText,
  History,
  LoaderCircle,
  MessageCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Scale,
  Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../../components/ui/button";
import { ExecutiveStanceVisualization } from "../../../components/intelligence/ExecutiveStanceVisualization";
import { Textarea } from "../../../components/ui/textarea";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { datasetService } from "../services/dataset.service";
import type { DatasetAnalysis, DatasetPost, DatasetPostAnalysis } from "../types/dataset.types";

type WorkflowStep = "comments" | "sentiment" | "summary" | "final";

const STEPS: Array<{
  key: WorkflowStep;
  label: string;
  icon: typeof MessageCircle;
}> = [
  { key: "comments", label: "Komentar", icon: MessageCircle },
  { key: "sentiment", label: "Pro & Kontra", icon: Scale },
  { key: "summary", label: "Rangkuman AI", icon: Sparkles },
  { key: "final", label: "Laporan Eksekutif", icon: FileText },
];

export function PostAnalysisWorkflow({ post }: { post: DatasetPost }) {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const queryClient = useQueryClient();
  const [activeStep, setActiveStep] = useState<WorkflowStep>("comments");
  const [selectedAnalysisId, setSelectedAnalysisId] = useState<string | null>(null);
  const [stanceContext, setStanceContext] = useState(
    "Analisis opini publik yang mendukung atau menolak isi, tindakan, atau kebijakan yang dibahas dalam postingan ini.",
  );
  const [summaryContext, setSummaryContext] = useState(
    "Rangkum opini publik terhadap postingan ini dengan menjelaskan alasan utama kelompok pro, kontra, dan netral serta implikasinya.",
  );
  const analysis = useQuery({
    queryKey: ["dataset", workspaceId, "post-analysis", post.id],
    queryFn: () => datasetService.postAnalysis(post.id),
    enabled: Boolean(workspaceId),
    refetchInterval: (query) => {
      const value = query.state.data as DatasetPostAnalysis | null | undefined;
      return analysisState(value).commentsStatus === "collecting" ? 4_000 : false;
    },
  });
  const create = useMutation({
    mutationFn: () => datasetService.createPostAnalysis(post.id),
    onSuccess: (value) => {
      queryClient.setQueryData(["dataset", workspaceId, "post-analysis", post.id], value);
    },
  });
  const restart = useMutation({
    mutationFn: async () => {
      const value = await datasetService.createPostAnalysis(post.id, true);
      if (post.platform !== "news") await datasetService.scrapeComments(value.id);
      return value;
    },
    onSuccess: async (value) => {
      setSelectedAnalysisId(null);
      setActiveStep("comments");
      queryClient.setQueryData(["dataset", workspaceId, "post-analysis", post.id], value);
      await queryClient.invalidateQueries({
        queryKey: ["dataset", workspaceId, "post-analysis", post.id],
      });
      await queryClient.invalidateQueries({
        queryKey: ["dataset", workspaceId, "post", post.id],
      });
    },
  });
  const comments = useMutation({
    mutationFn: () => datasetService.scrapeComments(analysis.data!.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["dataset", workspaceId, "post-analysis", post.id],
      });
      await queryClient.invalidateQueries({
        queryKey: ["dataset", workspaceId, "post", post.id],
      });
    },
  });
  const run = useMutation({
    mutationFn: ({
      step,
      analysisContext,
    }: {
      step: "sentiment" | "summary" | "final";
      analysisContext?: string;
    }) => datasetService.runStep(analysis.data!.id, step, analysisContext),
    onSuccess: (value) => {
      queryClient.setQueryData(
        ["dataset", workspaceId, "post-analysis", post.id],
        (current: DatasetPostAnalysis | null | undefined) => {
          const currentHistory = Array.isArray(current?.history) ? current.history : [];
          const history =
            currentHistory.length > 0
              ? currentHistory.map((entry) =>
                  entry.id === value.id ? { ...entry, ...value } : entry,
                )
              : [value];
          return {
            ...(current ?? value),
            ...value,
            history,
            commentJobs: current?.commentJobs ?? [],
          };
        },
      );
    },
  });

  const latest = analysis.data;
  const history = Array.isArray(latest?.history) ? latest.history : latest ? [latest] : [];
  const item = history.find((entry) => entry.id === selectedAnalysisId) ?? latest;
  const isLatest = Boolean(item && latest && item.id === latest.id);
  const state = analysisState(item);
  const latestState = analysisState(latest);
  const commentCount = post.comments?.length ?? 0;
  const error =
    errorMessage(create.error) ||
    errorMessage(restart.error) ||
    errorMessage(comments.error) ||
    errorMessage(run.error) ||
    (!run.isPending ? item?.errorMessage : null);

  const startProContra = () => {
    if (!latest || !stanceContext.trim() || commentCount === 0) return;
    setSelectedAnalysisId(null);
    setActiveStep("sentiment");
    run.mutate({ step: "sentiment", analysisContext: stanceContext.trim() });
  };

  useEffect(() => {
    if (latestState.commentsStatus !== "ready") return;
    void queryClient.invalidateQueries({
      queryKey: ["dataset", workspaceId, "post", post.id],
    });
  }, [latestState.commentsStatus, post.id, queryClient, workspaceId]);

  if (!item || !latest) {
    return (
      <section className="rounded-md border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <h2 className="text-sm font-semibold">Analisis Posting</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Siapkan komentar, pro-kontra, rangkuman AI, dan laporan untuk posting ini.
            </p>
          </div>
          <Button onClick={() => create.mutate()} disabled={create.isPending}>
            {create.isPending ? (
              <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="mr-2 h-4 w-4" />
            )}
            {create.isPending ? "Menyiapkan..." : "Mulai Analisis Posting"}
          </Button>
        </div>
        {error && <ErrorMessage message={error} />}
      </section>
    );
  }

  return (
    <>
      <section className="rounded-md border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border p-5">
          <div>
            <h2 className="text-sm font-semibold">Analisis Posting</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {isLatest
                ? "Setiap tahap hanya memakai posting ini dan komentar yang tersimpan darinya."
                : `Melihat riwayat analisis ${formatAnalysisTime(item.createdAt)}.`}
            </p>
          </div>
          <Button
            variant="outline"
            onClick={() => restart.mutate()}
            disabled={restart.isPending || latestState.commentsStatus === "collecting"}
          >
            {restart.isPending ? (
              <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <RotateCcw className="mr-2 h-4 w-4" />
            )}
            {restart.isPending ? "Memulai ulang..." : "Analisis Ulang"}
          </Button>
        </div>

        <div className="grid grid-cols-2 border-b border-border lg:grid-cols-4">
          {STEPS.map((step) => {
            const Icon = step.icon;
            const done = stepCompleted(item, step.key, commentCount);
            return (
              <button
                key={step.key}
                onClick={() => setActiveStep(step.key)}
                className={`flex min-h-12 items-center justify-center gap-2 border-r border-border px-3 text-xs font-semibold last:border-r-0 ${
                  activeStep === step.key
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-accent"
                }`}
              >
                {done ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <Icon className="h-4 w-4" />
                )}
                {step.label}
              </button>
            );
          })}
        </div>

        <div className="space-y-4 p-5">
          {error && <ErrorMessage message={error} />}

          {activeStep === "comments" && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold">
                    {commentCount.toLocaleString("id-ID")} komentar tersimpan
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {post.platform === "news"
                      ? "News tidak memiliki endpoint komentar sosial."
                      : commentStatusText(state.commentsStatus)}
                  </p>
                </div>
                {post.platform !== "news" && isLatest && (
                  <Button
                    onClick={() => comments.mutate()}
                    disabled={comments.isPending || state.commentsStatus === "collecting"}
                  >
                    {comments.isPending || state.commentsStatus === "collecting" ? (
                      <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                    ) : state.commentsStatus === "ready" ? (
                      <RefreshCw className="mr-2 h-4 w-4" />
                    ) : (
                      <MessageCircle className="mr-2 h-4 w-4" />
                    )}
                    {state.commentsStatus === "collecting"
                      ? "Mengambil komentar..."
                      : state.commentsStatus === "ready"
                        ? "Perbarui Komentar"
                        : "Scrape Komentar"}
                  </Button>
                )}
              </div>
              <CommentList post={post} />
              {isLatest && post.platform !== "news" && (
                <div className="flex justify-end">
                  <Button
                    onClick={() => setActiveStep("sentiment")}
                    disabled={commentCount === 0 || state.commentsStatus === "collecting"}
                  >
                    <Scale className="mr-2 h-4 w-4" />
                    Lanjut ke Pro & Kontra
                  </Button>
                </div>
              )}
            </>
          )}

          {activeStep === "sentiment" && (
            <>
              {!item.sentimentStep && isLatest && (
                <div className="space-y-3">
                  <label className="block text-xs font-semibold" htmlFor="post-analysis-context">
                    Konteks pro dan kontra
                  </label>
                  <Textarea
                    id="post-analysis-context"
                    maxLength={1000}
                    value={stanceContext}
                    onChange={(event) => setStanceContext(event.target.value)}
                    placeholder="Contoh: respons publik yang mendukung atau menolak kebijakan..."
                  />
                  <div className="flex justify-end">
                    <Button
                      disabled={!stanceContext.trim() || commentCount === 0 || run.isPending}
                      onClick={startProContra}
                    >
                      {run.isPending && run.variables?.step === "sentiment" ? (
                        <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <Play className="mr-2 h-4 w-4" />
                      )}
                      Analisis Pro & Kontra
                    </Button>
                  </div>
                  {commentCount === 0 && (
                    <p className="text-xs text-amber-400">
                      Komentar diperlukan sebelum analisis pro dan kontra.
                    </p>
                  )}
                </div>
              )}
              <StanceResult value={item.sentimentStep} />
            </>
          )}

          {activeStep === "summary" && (
            <>
              {!item.summaryStep && isLatest && (
                <div className="space-y-3">
                  <label className="block text-xs font-semibold" htmlFor="post-summary-context">
                    Konteks rangkuman AI
                  </label>
                  <Textarea
                    id="post-summary-context"
                    maxLength={1000}
                    value={summaryContext}
                    onChange={(event) => setSummaryContext(event.target.value)}
                    placeholder="Jelaskan fokus rangkuman, sudut pandang, dan informasi yang perlu dibandingkan..."
                  />
                  <StageButton
                    label="Buat Rangkuman AI"
                    loadingLabel="Membuat rangkuman..."
                    loading={run.isPending && run.variables?.step === "summary"}
                    disabled={!item.sentimentStep || !summaryContext.trim() || run.isPending}
                    onClick={() =>
                      run.mutate({
                        step: "summary",
                        analysisContext: summaryContext.trim(),
                      })
                    }
                  />
                </div>
              )}
              <SummaryResult value={item.summaryStep} />
            </>
          )}

          {activeStep === "final" && (
            <>
              {!item.finalStep && isLatest && (
                <StageButton
                  label="Buat Laporan Eksekutif"
                  loadingLabel="Menyusun laporan..."
                  loading={run.isPending && run.variables?.step === "final"}
                  disabled={!item.summaryStep || run.isPending}
                  onClick={() => run.mutate({ step: "final" })}
                />
              )}
              <ExecutiveResult value={item.finalStep} />
            </>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold">Riwayat Analisis</h2>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {history.map((entry, index) => (
            <button
              key={entry.id}
              onClick={() => {
                setSelectedAnalysisId(entry.id === latest.id ? null : entry.id);
                setActiveStep(latestCompletedStep(entry));
              }}
              className={`rounded-md border p-4 text-left transition-colors ${
                item.id === entry.id
                  ? "border-primary bg-primary/5"
                  : "border-border bg-card hover:bg-accent"
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold">Analisis #{history.length - index}</span>
                {entry.finalStep ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {entry.status}
                  </span>
                )}
              </div>
              <p className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
                <CalendarClock className="h-3.5 w-3.5" />
                {formatAnalysisTime(entry.createdAt)}
              </p>
              <p className="mt-3 text-xs text-muted-foreground">
                {completedStageCount(entry)}/4 tahap selesai
              </p>
            </button>
          ))}
        </div>
      </section>
    </>
  );
}

function StageButton({
  label,
  loadingLabel,
  loading,
  disabled,
  onClick,
}: {
  label: string;
  loadingLabel: string;
  loading: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <div className="flex justify-end">
      <Button disabled={disabled} onClick={onClick}>
        {loading ? (
          <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Play className="mr-2 h-4 w-4" />
        )}
        {loading ? loadingLabel : label}
      </Button>
    </div>
  );
}

function CommentList({ post }: { post: DatasetPost }) {
  const comments = [...(post.comments ?? [])]
    .sort((left, right) => right.likeCount - left.likeCount)
    .slice(0, 10);
  if (comments.length === 0) {
    return (
      <div className="border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
        Belum ada komentar tersimpan untuk posting ini.
      </div>
    );
  }
  return (
    <div className="rounded-md border border-border">
      <p className="border-b border-border px-3 py-2 text-[11px] font-semibold text-muted-foreground">
        {comments.length} komentar dengan like terbanyak
      </p>
      <div className="max-h-80 divide-y divide-border overflow-y-auto">
        {comments.map((comment) => (
          <div key={comment.id} className="p-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold">@{comment.authorUsername || "anonim"}</p>
              <span className="text-[11px] text-muted-foreground">
                {comment.likeCount.toLocaleString("id-ID")} likes
              </span>
            </div>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">{comment.text}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function StanceResult({ value }: { value: Record<string, unknown> | null }) {
  if (!value) return null;
  const pro = objectArray(value.pro);
  const kontra = objectArray(value.kontra);
  const netral = objectArray(value.netral);
  return (
    <div className="space-y-4">
      <ResultMeta value={value} />
      <ReadableText title="Konteks Analisis" value={value.context} />
      <ExecutiveStanceVisualization
        proCount={pro.length}
        contraCount={kontra.length}
        neutralCount={netral.length}
        insight={textValue(value.overview ?? value.summary)}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <ReadableText title="Analisis Kelompok Pro" value={value.proAnalysis} />
        <ReadableText title="Analisis Kelompok Kontra" value={value.kontraAnalysis} />
        <ReadableText title="Analisis Kelompok Netral" value={value.neutralAnalysis} />
        <ReadableList title="Perbedaan Utama" value={value.keyDifferences} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <CommentGroup title="Komentar Pro" tone="pro" items={pro} />
        <CommentGroup title="Komentar Kontra" tone="kontra" items={kontra} />
      </div>
    </div>
  );
}

function CommentGroup({
  title,
  tone,
  items,
}: {
  title: string;
  tone: "pro" | "kontra";
  items: Array<Record<string, unknown>>;
}) {
  return (
    <div className="rounded-md border border-border bg-background">
      <h3
        className={`border-b border-border px-4 py-3 text-xs font-semibold ${
          tone === "pro" ? "text-emerald-400" : "text-red-400"
        }`}
      >
        {title} ({items.length})
      </h3>
      <div className="max-h-80 divide-y divide-border overflow-y-auto">
        {items.map((comment, index) => (
          <div key={String(comment.commentId ?? index)} className="p-3">
            <p className="text-xs font-semibold">@{textValue(comment.author) || "anonim"}</p>
            <p className="mt-1 text-sm leading-5">{textValue(comment.text)}</p>
            {textValue(comment.reason) && (
              <p className="mt-1 text-[11px] text-muted-foreground">{textValue(comment.reason)}</p>
            )}
          </div>
        ))}
        {items.length === 0 && (
          <p className="p-6 text-center text-xs text-muted-foreground">Belum ada data.</p>
        )}
      </div>
    </div>
  );
}

function SummaryResult({ value }: { value: Record<string, unknown> | null }) {
  if (!value) return null;
  return (
    <div className="space-y-4">
      <ResultMeta value={value} />
      <ReadableText title="Konteks Rangkuman" value={value.context} />
      <ReadableText title="Rangkuman" value={value.summary} />
      <div className="grid gap-4 lg:grid-cols-2">
        <ReadableList title="Isu Utama" value={value.issues} />
        <ReadableList title="Temuan" value={value.findings} />
        <ReadableList title="Cakupan Sumber" value={value.sourceOverview} />
        <ReadableList title="Rekomendasi" value={value.recommendations} />
      </div>
    </div>
  );
}

function ExecutiveResult({ value }: { value: Record<string, unknown> | null }) {
  if (!value) return null;
  return (
    <div className="space-y-4">
      <ResultMeta value={value} />
      <ReadableText title="Ringkasan Eksekutif" value={value.executiveSummary} />
      <div className="grid gap-4 lg:grid-cols-2">
        <ReadableText title="Situasi" value={value.situationOverview} />
        <ReadableText title="Dampak" value={value.impactAssessment} />
        <ReadableText title="Proyeksi" value={value.outlook} />
        <ReadableText title="Penilaian Ancaman" value={value.threatAssessment} />
        <ReadableList title="Penilaian Utama" value={value.keyJudgments} />
        <ReadableList title="Aktor dan Narasi" value={value.actorsAndNarratives} />
        <ReadableList title="Indikator" value={value.indicators} />
        <ReadableList title="Rekomendasi" value={value.recommendations} />
        <ReadableList title="Tindakan Prioritas" value={value.priorityActions} />
      </div>
    </div>
  );
}

function ResultMeta({ value }: { value: Record<string, unknown> }) {
  return (
    <div className="flex flex-wrap gap-2 text-xs">
      <span className="rounded bg-muted px-2 py-1">
        Model: {textValue(value.model) || "tidak tersedia"}
      </span>
      {value.degraded === true && (
        <span className="rounded bg-amber-500/10 px-2 py-1 text-amber-400">
          AI provider tidak tersedia; hasil lokal digunakan.
        </span>
      )}
    </div>
  );
}

function ReadableText({ title, value }: { title: string; value: unknown }) {
  const text = textValue(value);
  if (!text) return null;
  return (
    <div className="rounded-md border border-border bg-background p-4">
      <h3 className="mb-2 text-xs font-semibold uppercase text-primary">{title}</h3>
      <p className="whitespace-pre-line text-sm leading-6 text-muted-foreground">{text}</p>
    </div>
  );
}

function ReadableList({ title, value }: { title: string; value: unknown }) {
  const items = stringArray(value);
  if (items.length === 0) return null;
  return (
    <div className="rounded-md border border-border bg-background p-4">
      <h3 className="mb-3 text-xs font-semibold uppercase text-primary">{title}</h3>
      <ul className="space-y-2 text-sm leading-5 text-muted-foreground">
        {items.map((item, index) => (
          <li key={`${item}-${index}`} className="flex gap-2">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ErrorMessage({ message }: { message: string }) {
  return <p className="border-t border-border px-5 py-3 text-xs text-red-400">{message}</p>;
}

function analysisState(item: DatasetAnalysis | null | undefined) {
  const value = item?.datasetStep;
  return {
    commentsStatus:
      value?.commentsStatus === "collecting" ||
      value?.commentsStatus === "ready" ||
      value?.commentsStatus === "failed"
        ? value.commentsStatus
        : "idle",
  };
}

function stepCompleted(
  item: DatasetAnalysis | null | undefined,
  step: WorkflowStep,
  commentCount: number,
) {
  if (!item) return false;
  if (step === "comments") return commentCount > 0;
  if (step === "sentiment") return Boolean(item.sentimentStep);
  if (step === "summary") return Boolean(item.summaryStep);
  return Boolean(item.finalStep);
}

function completedStageCount(item: DatasetAnalysis) {
  const commentsReady = analysisState(item).commentsStatus === "ready";
  return [
    commentsReady,
    Boolean(item.sentimentStep),
    Boolean(item.summaryStep),
    Boolean(item.finalStep),
  ].filter(Boolean).length;
}

function latestCompletedStep(item: DatasetAnalysis): WorkflowStep {
  if (item.finalStep) return "final";
  if (item.summaryStep) return "summary";
  if (item.sentimentStep) return "sentiment";
  return "comments";
}

function formatAnalysisTime(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(new Date(value));
}

function commentStatusText(status: string) {
  if (status === "collecting") return "Engine sedang mengambil komentar.";
  if (status === "ready") return "Komentar siap dianalisis atau diperbarui.";
  if (status === "failed") return "Pengambilan komentar gagal; proses dapat dicoba ulang.";
  return "Komentar belum diambil.";
}

function textValue(value: unknown): string {
  return typeof value === "string" ? cleanDisplayText(value) : "";
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string")
        .map(cleanDisplayText)
        .filter(Boolean)
    : [];
}

function objectArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          item !== null && typeof item === "object" && !Array.isArray(item),
      )
    : [];
}

function cleanDisplayText(value: string): string {
  let text = value.replace(/\r/g, "").trim();
  for (const marker of ["SOCIAL_COMMENT", "SOCIAL_POST", '{"id"', " source=", " url="]) {
    const index = text.toLowerCase().indexOf(marker.toLowerCase());
    if (index > 0) text = text.slice(0, index);
    if (index === 0) return "";
  }
  return text
    .split("\n")
    .filter((line) => !/^\s*(?:url|source|text|metadata)=/i.test(line))
    .join(" ")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[{}[\]"]/g, " ")
    .replace(/\b(?:null|undefined)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1600);
}

function errorMessage(error: unknown): string {
  if (!error) return "";
  return error instanceof Error ? error.message : "Proses analisis gagal";
}
