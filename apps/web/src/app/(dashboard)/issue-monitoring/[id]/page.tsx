"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  BrainCircuit,
  CalendarClock,
  CircleAlert,
  CheckCircle2,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Heart,
  Instagram,
  LoaderCircle,
  MessageCircle,
  MessagesSquare,
  Music2,
  Newspaper,
  Play,
  RefreshCw,
  Share2,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, buttonVariants } from "../../../../components/ui/button";
import { PostThumbnail } from "../../../../components/intelligence/PostThumbnail";
import { ExecutiveStanceVisualization } from "../../../../components/intelligence/ExecutiveStanceVisualization";
import { Input } from "../../../../components/ui/input";
import { Pagination } from "../../../../components/ui/pagination";
import { Textarea } from "../../../../components/ui/textarea";
import { PostCollectionIntelligence } from "../../../../components/intelligence/PostCollectionIntelligence";
import { PermissionGuard } from "../../../../features/auth/components/PermissionGuard";
import { datasetService } from "../../../../features/dataset/services/dataset.service";
import type { DatasetIssue, DatasetPost } from "../../../../features/dataset/types/dataset.types";
import { formatViewMetric, viewMetricTitle } from "../../../../features/dataset/utils/engagement";
import { saveExecutiveReportPdf } from "../../../../features/report/utils/report-pdf";
import { useWorkspaceStore } from "../../../../stores/workspace.store";

const STEPS = [
  { key: "dataset", label: "Dataset" },
  { key: "comments", label: "Komentar" },
  { key: "sentiment", label: "Pro & Kontra" },
  { key: "summary", label: "Rangkuman AI" },
  { key: "final", label: "Laporan Eksekutif" },
] as const;
type StepKey = (typeof STEPS)[number]["key"];

export default function IssueDetailPage() {
  const params = useParams<{ id: string }>();
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const activeWorkspace = useWorkspaceStore((state) => state.activeWorkspace);
  const queryClient = useQueryClient();
  const [activeStep, setActiveStep] = useState<StepKey>("dataset");
  const [stanceContext, setStanceContext] = useState(
    "Analisis opini publik yang mendukung atau menolak issue ini berdasarkan komentar pada seluruh posting yang terpilih.",
  );
  const [summaryContext, setSummaryContext] = useState(
    "Rangkum opini publik terhadap issue ini dengan menjelaskan alasan utama kelompok pro, kontra, dan netral serta implikasinya.",
  );
  const [notice, setNotice] = useState("");
  const [platform, setPlatform] = useState<DatasetPost["platform"] | "">("");
  const [postPage, setPostPage] = useState(1);
  const [postPageSize, setPostPageSize] = useState(9);
  const [postDateFrom, setPostDateFrom] = useState("");
  const [postDateTo, setPostDateTo] = useState("");
  const [selectedPostIds, setSelectedPostIds] = useState<string[]>([]);
  const issue = useQuery({
    queryKey: ["dataset", workspaceId, "issue", params.id],
    queryFn: () => datasetService.issue(params.id),
    enabled: Boolean(workspaceId && params.id),
    refetchInterval: (query) => {
      const step = query.state.data?.datasetStep as {
        sourceStatus?: string;
        commentsStatus?: string;
      } | null;
      return step?.sourceStatus === "collecting" || step?.commentsStatus === "collecting"
        ? 4_000
        : 15_000;
    },
  });
  const refresh = () => {
    setNotice("");
    return queryClient.invalidateQueries({
      queryKey: ["dataset", workspaceId, "issue", params.id],
    });
  };
  const comments = useMutation({
    mutationFn: (postIds?: string[]) => datasetService.scrapeComments(params.id, postIds),
    onSuccess: (result) => {
      setNotice(`${result.queued} job komentar masuk antrean.`);
      refresh();
    },
    onError: (cause) => setNotice(cause instanceof Error ? cause.message : "Komentar gagal"),
  });
  const run = useMutation({
    mutationFn: ({
      step,
      analysisContext,
    }: {
      step: "sentiment" | "summary" | "final";
      analysisContext?: string;
    }) => datasetService.runStep(params.id, step, analysisContext),
    onMutate: () => setNotice(""),
    onSuccess: (_, variables) => {
      refresh();
      setActiveStep(variables.step);
      setNotice(
        variables.step === "sentiment"
          ? "Analisis Pro & Kontra selesai."
          : variables.step === "summary"
            ? "Rangkuman AI selesai."
            : "Laporan eksekutif selesai.",
      );
    },
    onError: (cause) => setNotice(cause instanceof Error ? cause.message : "Analisis gagal"),
  });
  const reanalyzeAll = useMutation({
    mutationFn: () => datasetService.reanalyzeIntelligence(params.id),
    onMutate: () => setNotice(""),
    onSuccess: async () => {
      await refresh();
      setActiveStep("final");
      setNotice(
        "Rangkuman AI, isu utama, laporan eksekutif, dan Copy WA selesai dianalisis ulang dalam satu versi.",
      );
    },
    onError: (cause) =>
      setNotice(cause instanceof Error ? cause.message : "Analisis ulang terpadu gagal"),
  });
  const whatsapp = useMutation({
    mutationFn: () => datasetService.whatsapp(params.id),
    onSuccess: async (result) => {
      await navigator.clipboard.writeText(result.text);
      setNotice("Ringkasan WhatsApp sudah disalin.");
    },
  });
  const item = issue.data;
  const activeAnalysisResult =
    activeStep === "sentiment"
      ? item?.sentimentStep
      : activeStep === "summary"
        ? item?.summaryStep
        : activeStep === "final"
          ? item?.finalStep
          : null;
  const activeAnalysisSucceeded =
    activeAnalysisResult !== null &&
    typeof activeAnalysisResult === "object" &&
    !Array.isArray(activeAnalysisResult) &&
    "degraded" in activeAnalysisResult &&
    activeAnalysisResult.degraded === false;
  const initialPostDateFrom = dateInputValue(item?.datasetFilter.from);
  const initialPostDateTo = dateInputValue(item?.datasetFilter.to);
  useEffect(() => {
    const resetTimer = window.setTimeout(() => {
      setPostDateFrom(initialPostDateFrom);
      setPostDateTo(initialPostDateTo);
      setSelectedPostIds([]);
      setPostPage(1);
    }, 0);
    return () => window.clearTimeout(resetTimer);
  }, [params.id, initialPostDateFrom, initialPostDateTo]);
  useEffect(() => {
    if (activeAnalysisSucceeded && /request failed|status code 500/i.test(notice)) {
      const resetTimer = window.setTimeout(() => setNotice(""), 0);
      return () => window.clearTimeout(resetTimer);
    }
    return undefined;
  }, [activeAnalysisSucceeded, notice]);
  const state = item?.datasetStep as {
    total?: number;
    availableTotal?: number;
    targetPosts?: number;
    sourceStatus?: string;
    sourceAttempts?: number;
    sourceStalledAttempts?: number;
    commentsStatus?: string;
  } | null;
  const latestPosts = deduplicateLatestPosts(item?.posts ?? []);
  const commentsCount = latestPosts.reduce(
    (total, post) => total + (post.comments?.length ?? 0),
    0,
  );
  const dateFilteredPosts = latestPosts.filter((post) =>
    isPostWithinDateRange(post.postedAt, postDateFrom, postDateTo),
  );
  const filteredPosts = dateFilteredPosts.filter((post) => !platform || post.platform === platform);
  const postTotalPages = Math.max(1, Math.ceil(filteredPosts.length / postPageSize));
  const safePostPage = Math.min(postPage, postTotalPages);
  const visiblePosts = filteredPosts.slice(
    (safePostPage - 1) * postPageSize,
    safePostPage * postPageSize,
  );
  const selectableFilteredPostIds = filteredPosts
    .filter(isCommentScrapablePost)
    .map((post) => post.id);
  const selectableVisiblePostIds = visiblePosts
    .filter(isCommentScrapablePost)
    .map((post) => post.id);
  const selectedFilteredPostCount = selectableFilteredPostIds.filter((id) =>
    selectedPostIds.includes(id),
  ).length;
  const allFilteredSelected =
    selectableFilteredPostIds.length > 0 &&
    selectableFilteredPostIds.every((id) => selectedPostIds.includes(id));
  const allVisibleSelected =
    selectableVisiblePostIds.length > 0 &&
    selectableVisiblePostIds.every((id) => selectedPostIds.includes(id));
  const hasFailedCommentJobs = Boolean(item?.commentJobs.some((job) => job.status === "failed"));
  const isPeriodAnalysis = item?.datasetFilter.kind === "period";
  const periodSource = String(item?.datasetFilter.source ?? "dataset");
  const backHref = isPeriodAnalysis
    ? periodSource === "ipoleksosbudhankam"
      ? "/ipoleksosbudhankam"
      : "/dataset-center"
    : "/issue-monitoring";
  const analysisTarget = isPeriodAnalysis
    ? Number(state?.total ?? item?.posts.length ?? 0)
    : Number(item?.datasetFilter.targetPosts ?? state?.targetPosts ?? 20);

  if (issue.isError) {
    return (
      <PermissionGuard module="issue-monitoring">
        <div className="flex min-h-[60vh] items-center justify-center">
          <section className="w-full max-w-xl border-y border-border py-8 text-center">
            <CircleAlert className="mx-auto h-8 w-8 text-primary" />
            <h1 className="mt-4 text-lg font-bold">Search Issue belum dapat dimuat</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {issue.error instanceof Error
                ? issue.error.message
                : "Koneksi detail Search Issue terputus sementara."}
            </p>
            <div className="mt-5 flex justify-center gap-2">
              <Button onClick={() => void issue.refetch()} disabled={issue.isFetching}>
                <RefreshCw className={issue.isFetching ? "animate-spin" : ""} />
                Muat ulang
              </Button>
              <Link href="/issue-monitoring" className={buttonVariants({ variant: "outline" })}>
                <ArrowLeft />
                Kembali
              </Link>
            </div>
          </section>
        </div>
      </PermissionGuard>
    );
  }

  return (
    <PermissionGuard module="issue-monitoring">
      <div className="space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="flex items-center gap-3">
            <Link
              href={backHref}
              title="Kembali"
              className="flex h-9 w-9 items-center justify-center rounded-md border border-input hover:bg-accent"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div>
              <h1 className="text-xl font-bold">{item?.title ?? "Search Issue"}</h1>
              <p className="text-xs text-muted-foreground">
                {item?.masterTopic
                  ? `${item.masterTopic.category} / ${item.masterTopic.name}`
                  : isPeriodAnalysis
                    ? String(item?.datasetFilter.category ?? "Semua master topic")
                    : "Memetakan master topic"}
                {" | "}
                {latestPosts.length} post unik terbaru, {commentsCount} komentar
                {" | "}
                Workspace {activeWorkspace?.name ?? "Primary Intel Operation"}
              </p>
            </div>
          </div>
          <Button variant="outline" size="icon" title="Muat ulang" onClick={refresh}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </header>

        <nav className="overflow-x-auto border-b border-border">
          <div className="flex min-w-max">
            {STEPS.map((step, index) => {
              const done = stepDone(item, step.key, commentsCount);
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
                  {done ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <span className="font-mono">{index + 1}</span>
                  )}
                  {step.label}
                </button>
              );
            })}
          </div>
        </nav>

        {item && (
          <div className="flex flex-wrap gap-x-6 gap-y-2 rounded-md border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
            <span>
              Periode:{" "}
              <strong className="text-foreground">{filterPeriod(item.datasetFilter)}</strong>
            </span>
            <span>
              Jam: <strong className="text-foreground">{filterHours(item.datasetFilter)}</strong>
            </span>
            <span>
              Target: <strong className="text-foreground">{analysisTarget} post</strong>
            </span>
            <span>
              Urutan:{" "}
              <strong className="text-foreground">{sortLabel(item.datasetFilter.sortBy)}</strong>
            </span>
          </div>
        )}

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
                {statusText(activeStep, state?.sourceStatus, state?.commentsStatus)}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={!item}
                onClick={() => item && downloadStep(item, activeStep)}
              >
                <Download className="mr-2 h-4 w-4" />
                PDF
              </Button>
              {activeStep === "final" && (
                <Button
                  variant="outline"
                  disabled={!item?.finalStep || whatsapp.isPending || reanalyzeAll.isPending}
                  onClick={() => whatsapp.mutate()}
                >
                  {whatsapp.isPending ? (
                    <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                  ) : whatsapp.isSuccess ? (
                    <CheckCircle2 className="mr-2 h-4 w-4 text-emerald-400" />
                  ) : (
                    <Copy className="mr-2 h-4 w-4" />
                  )}
                  {whatsapp.isPending
                    ? "Meringkas..."
                    : whatsapp.isSuccess
                      ? "WA tersalin"
                      : "Copy WA"}
                </Button>
              )}
            </div>
          </div>

          <div className="space-y-5 p-5">
            {activeStep === "dataset" && item && (
              <SourceProgress
                jobs={item.sourceJobs}
                posts={latestPosts}
                target={analysisTarget}
                status={state?.sourceStatus}
                availableTotal={state?.availableTotal}
                periodAnalysis={isPeriodAnalysis}
              />
            )}
            {activeStep === "sentiment" && !item?.sentimentStep && (
              <div className="space-y-3">
                <label className="block text-xs font-semibold" htmlFor="issue-stance-context">
                  Konteks analisis Pro & Kontra
                </label>
                <Textarea
                  id="issue-stance-context"
                  maxLength={1000}
                  value={stanceContext}
                  onChange={(event) => setStanceContext(event.target.value)}
                  placeholder="Contoh: opini publik yang mendukung atau menolak kenaikan tukin TNI beserta alasannya"
                />
                <div className="flex justify-end">
                  <Button
                    disabled={!stanceContext.trim() || commentsCount === 0 || run.isPending}
                    onClick={() =>
                      run.mutate({
                        step: "sentiment",
                        analysisContext: stanceContext.trim(),
                      })
                    }
                  >
                    {run.isPending && run.variables?.step === "sentiment" ? (
                      <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="mr-2 h-4 w-4" />
                    )}
                    {run.isPending && run.variables?.step === "sentiment"
                      ? "Menganalisis..."
                      : "Analisis Pro & Kontra"}
                  </Button>
                </div>
              </div>
            )}

            {activeStep === "comments" && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-background px-4 py-3 text-xs text-muted-foreground">
                  <div className="space-y-1">
                    <p>
                      Pilih posting yang ingin diambil komentarnya. Engine boleh mengambil banyak
                      komentar, tetapi sistem hanya menampilkan dan menganalisis 10 komentar dengan
                      like terbanyak per posting.
                    </p>
                    <p className="font-semibold text-foreground">
                      {selectedFilteredPostCount} dari {selectableFilteredPostIds.length} postingan
                      sosial pada tampilan ini dipilih.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-pressed={allFilteredSelected}
                      disabled={selectableFilteredPostIds.length === 0}
                      onClick={() => {
                        setSelectedPostIds((current) =>
                          allFilteredSelected
                            ? current.filter((id) => !selectableFilteredPostIds.includes(id))
                            : [...new Set([...current, ...selectableFilteredPostIds])],
                        );
                      }}
                    >
                      {allFilteredSelected
                        ? `Batalkan semua (${selectableFilteredPostIds.length})`
                        : `Pilih semua postingan sosial (${selectableFilteredPostIds.length})`}
                    </Button>
                    {selectableFilteredPostIds.length > selectableVisiblePostIds.length && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-pressed={allVisibleSelected}
                        disabled={selectableVisiblePostIds.length === 0}
                        onClick={() => {
                          setSelectedPostIds((current) =>
                            allVisibleSelected
                              ? current.filter((id) => !selectableVisiblePostIds.includes(id))
                              : [...new Set([...current, ...selectableVisiblePostIds])],
                          );
                        }}
                      >
                        {allVisibleSelected ? "Batalkan halaman ini" : "Pilih halaman ini"}
                      </Button>
                    )}
                  </div>
                </div>
                <div className="flex justify-end">
                  {state?.commentsStatus !== "ready" || hasFailedCommentJobs ? (
                    <Button
                      disabled={
                        selectedPostIds.length === 0 ||
                        comments.isPending ||
                        state?.commentsStatus === "collecting"
                      }
                      onClick={() => comments.mutate(selectedPostIds)}
                    >
                      {comments.isPending || state?.commentsStatus === "collecting" ? (
                        <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <MessagesSquare className="mr-2 h-4 w-4" />
                      )}
                      {state?.commentsStatus === "collecting"
                        ? "Mengambil komentar..."
                        : hasFailedCommentJobs
                          ? `Ulangi ${selectedPostIds.length} Posting`
                          : selectedPostIds.length > 0
                            ? `Scrape ${selectedPostIds.length} Posting Terpilih`
                            : "Pilih posting dulu"}
                    </Button>
                  ) : (
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        disabled
                        className="border-emerald-500/40 text-emerald-400"
                      >
                        <CheckCircle2 className="mr-2 h-4 w-4" />
                        Komentar selesai
                      </Button>
                      <Button onClick={() => setActiveStep("sentiment")}>
                        Lanjut Analisis <ChevronRight className="ml-2 h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeStep === "summary" && !item?.summaryStep && (
              <div className="space-y-3">
                <label className="block text-xs font-semibold" htmlFor="issue-summary-context">
                  Konteks rangkuman AI
                </label>
                <Textarea
                  id="issue-summary-context"
                  maxLength={1000}
                  value={summaryContext}
                  onChange={(event) => setSummaryContext(event.target.value)}
                  placeholder="Jelaskan fokus rangkuman dan aspek pro-kontra yang perlu diterangkan..."
                />
                <div className="flex justify-end">
                  <Button
                    disabled={!item?.sentimentStep || !summaryContext.trim() || run.isPending}
                    onClick={() =>
                      run.mutate({
                        step: "summary",
                        analysisContext: summaryContext.trim(),
                      })
                    }
                  >
                    {run.isPending && run.variables?.step === "summary" ? (
                      <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="mr-2 h-4 w-4" />
                    )}
                    {run.isPending && run.variables?.step === "summary"
                      ? "Membuat rangkuman..."
                      : "Buat Rangkuman"}
                  </Button>
                </div>
              </div>
            )}

            {activeStep === "final" && !item?.finalStep && (
              <div className="flex justify-end">
                <Button
                  disabled={!item?.summaryStep || run.isPending}
                  onClick={() => run.mutate({ step: "final" })}
                >
                  {run.isPending && run.variables?.step === "final" ? (
                    <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Play className="mr-2 h-4 w-4" />
                  )}
                  {run.isPending && run.variables?.step === "final"
                    ? "Menyusun laporan..."
                    : "Buat Laporan Eksekutif"}
                </Button>
              </div>
            )}

            {activeStep === "sentiment" && item?.sentimentStep && (
              <CompletedStage
                label="Analisis pro dan kontra selesai"
                secondaryLabel="Analisis Ulang"
                secondaryDisabled={run.isPending || commentsCount === 0}
                onSecondary={() =>
                  run.mutate({
                    step: "sentiment",
                    analysisContext: String(
                      item.datasetFilter.sentimentContext ?? stanceContext,
                    ).trim(),
                  })
                }
                nextLabel="Lanjut Rangkuman"
                onNext={() => setActiveStep("summary")}
              />
            )}
            {activeStep === "summary" && item?.summaryStep && (
              <CompletedStage
                label="Rangkuman AI selesai"
                secondaryLabel={
                  reanalyzeAll.isPending ? "Menganalisis seluruh AI..." : "Analisis Ulang hingga WA"
                }
                secondaryDisabled={run.isPending || reanalyzeAll.isPending}
                onSecondary={() => reanalyzeAll.mutate()}
                nextLabel="Lanjut Laporan"
                onNext={() => setActiveStep("final")}
              />
            )}
            {activeStep === "final" && item?.finalStep && (
              <CompletedStage
                label="Laporan eksekutif selesai"
                secondaryLabel={
                  reanalyzeAll.isPending ? "Menganalisis seluruh AI..." : "Analisis Ulang hingga WA"
                }
                secondaryDisabled={run.isPending || reanalyzeAll.isPending}
                onSecondary={() => reanalyzeAll.mutate()}
              />
            )}

            {activeStep === "dataset" &&
              state?.sourceStatus === "collecting" &&
              !item?.posts.length && (
                <div className="border border-dashed border-border py-12 text-center text-sm text-muted-foreground">
                  <LoaderCircle className="mx-auto mb-3 h-5 w-5 animate-spin text-primary" />
                  Dataset belum memenuhi target. Collector empat platform sedang mengisi korpus
                  issue ini.
                </div>
              )}

            {activeStep === "sentiment" && <StanceResult value={item?.sentimentStep ?? null} />}
            {activeStep === "summary" && <SummaryResult value={item?.summaryStep ?? null} />}
            {activeStep === "summary" && item && (
              <AnalysisHistory
                entries={analysisHistory(item.datasetFilter, "summary")}
                title="Riwayat Rangkuman AI"
                resultType="summary"
              />
            )}
            {activeStep === "final" && <ExecutiveResult value={item?.finalStep ?? null} />}
            {activeStep === "final" && item && (
              <AnalysisHistory
                entries={analysisHistory(item.datasetFilter, "final")}
                title="Riwayat Laporan Eksekutif"
                resultType="final"
              />
            )}

            {(activeStep === "dataset" || activeStep === "comments") && (
              <>
                <PostDateFilter
                  from={postDateFrom}
                  to={postDateTo}
                  initialFrom={initialPostDateFrom}
                  initialTo={initialPostDateTo}
                  visibleCount={dateFilteredPosts.length}
                  totalCount={latestPosts.length}
                  onFromChange={(value) => {
                    setPostDateFrom(value);
                    setPostPage(1);
                  }}
                  onToChange={(value) => {
                    setPostDateTo(value);
                    setPostPage(1);
                  }}
                  onReset={() => {
                    setPostDateFrom(initialPostDateFrom);
                    setPostDateTo(initialPostDateTo);
                    setPostPage(1);
                  }}
                />
                <PlatformTabs
                  posts={dateFilteredPosts}
                  value={platform}
                  onChange={(nextPlatform) => {
                    setPlatform(nextPlatform);
                    setPostPage(1);
                  }}
                />
                <PostCollectionIntelligence
                  title="Intelligence Graph Gabungan Active Issue"
                  posts={filteredPosts.map(datasetPostIntelligenceData)}
                />
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {visiblePosts.map((post) => (
                    <IssuePostCard
                      key={post.id}
                      post={post}
                      issueId={item?.id ?? params.id}
                      showComments={activeStep === "comments"}
                      selectable={activeStep === "comments" && isCommentScrapablePost(post)}
                      selected={selectedPostIds.includes(post.id)}
                      onSelectedChange={(checked) => {
                        setSelectedPostIds((current) =>
                          checked
                            ? [...new Set([...current, post.id])]
                            : current.filter((id) => id !== post.id),
                        );
                      }}
                    />
                  ))}
                </div>
                {visiblePosts.length === 0 && (
                  <div className="border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
                    Belum ada data untuk platform ini pada issue tersebut.
                  </div>
                )}
                {filteredPosts.length > postPageSize && (
                  <Pagination
                    page={safePostPage}
                    totalPages={postTotalPages}
                    totalItems={filteredPosts.length}
                    itemLabel="post"
                    pageSize={postPageSize}
                    pageSizeOptions={[6, 9, 18, 30]}
                    onPageSizeChange={(size) => {
                      setPostPageSize(size);
                      setPostPage(1);
                    }}
                    onPageChange={setPostPage}
                    label="Pagination post issue"
                  />
                )}
              </>
            )}

            {activeStep === "dataset" && Boolean(item?.posts.length) && (
              <div className="flex justify-end">
                <Button onClick={() => setActiveStep("comments")}>
                  Lanjut ke Komentar <ChevronRight className="ml-2 h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        </section>
      </div>
    </PermissionGuard>
  );
}

function PostDateFilter({
  from,
  to,
  initialFrom,
  initialTo,
  visibleCount,
  totalCount,
  onFromChange,
  onToChange,
  onReset,
}: {
  from: string;
  to: string;
  initialFrom: string;
  initialTo: string;
  visibleCount: number;
  totalCount: number;
  onFromChange: (value: string) => void;
  onToChange: (value: string) => void;
  onReset: () => void;
}) {
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-background p-4">
      <div className="min-w-44 flex-1">
        <label className="mb-1.5 block text-[11px] font-semibold uppercase text-muted-foreground">
          Tanggal mulai
        </label>
        <Input
          type="date"
          value={from}
          max={to || initialTo || undefined}
          onChange={(event) => onFromChange(event.target.value)}
        />
      </div>
      <div className="min-w-44 flex-1">
        <label className="mb-1.5 block text-[11px] font-semibold uppercase text-muted-foreground">
          Tanggal selesai
        </label>
        <Input
          type="date"
          value={to}
          min={from || initialFrom || undefined}
          onChange={(event) => onToChange(event.target.value)}
        />
      </div>
      <div className="min-w-48 flex-1 text-xs text-muted-foreground">
        Menampilkan <strong className="text-foreground">{visibleCount}</strong> dari{" "}
        <strong className="text-foreground">{totalCount}</strong> posting issue.
      </div>
      <Button
        type="button"
        variant="outline"
        title="Kembalikan filter ke periode issue"
        onClick={onReset}
      >
        <RefreshCw className="mr-2 h-4 w-4" />
        Reset periode
      </Button>
    </div>
  );
}

function IssuePostCard({
  post,
  issueId,
  showComments,
  selectable = false,
  selected = false,
  onSelectedChange,
}: {
  post: DatasetPost;
  issueId: string;
  showComments: boolean;
  selectable?: boolean;
  selected?: boolean;
  onSelectedChange?: (selected: boolean) => void;
}) {
  const detailHref = `/dataset-center/${encodeURIComponent(post.id)}?issueId=${encodeURIComponent(issueId)}`;
  return (
    <article className="overflow-hidden rounded-md border border-border bg-background">
      <PostThumbnail
        platform={post.platform}
        thumbnailUrl={post.thumbnailUrl}
        sourceUrl={post.sourceUrl}
        alt={`Thumbnail ${post.authorDisplayName || post.authorUsername || post.platform}`}
        fallbackText={post.text}
      />
      <div className="space-y-3 p-4">
        {selectable && (
          <label className="flex items-center justify-between gap-3 rounded border border-border bg-muted/30 px-3 py-2 text-[11px] font-semibold text-muted-foreground">
            <span>Pilih untuk scrape komentar</span>
            <input
              type="checkbox"
              checked={selected}
              onChange={(event) => onSelectedChange?.(event.target.checked)}
              className="h-4 w-4 accent-primary"
            />
          </label>
        )}
        <div className="flex items-center gap-2">
          <a
            href={post.authorProfileUrl ?? undefined}
            target={post.authorProfileUrl ? "_blank" : undefined}
            rel={post.authorProfileUrl ? "noreferrer" : undefined}
            className="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-[10px] font-bold uppercase"
            title={post.authorProfileUrl ? "Buka profil media" : undefined}
          >
            {(post.authorUsername ?? post.authorDisplayName ?? "M").slice(0, 1)}
            {post.authorAvatarUrl && (
              <Image
                src={post.authorAvatarUrl}
                alt=""
                fill
                sizes="32px"
                unoptimized
                referrerPolicy="no-referrer"
                className="absolute inset-0 h-full w-full object-cover"
                onError={(event) => {
                  event.currentTarget.style.display = "none";
                }}
              />
            )}
          </a>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold">
              {post.authorDisplayName || post.authorUsername || "Media resmi"}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {post.authorUsername ? `@${post.authorUsername.replace(/^@/, "")}` : post.platform}
            </p>
          </div>
          {post.sourceUrl && (
            <a href={post.sourceUrl} target="_blank" rel="noreferrer" title="Buka sumber">
              <ExternalLink className="h-4 w-4 text-primary" />
            </a>
          )}
        </div>
        <p className="line-clamp-5 text-sm leading-5">{post.text}</p>
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <CalendarClock className="h-3.5 w-3.5" />
          {formatPostTime(post.postedAt)}
        </p>
        <div className="grid grid-cols-4 gap-2 border-t border-border pt-3 text-center text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1" title={viewMetricTitle(post.viewCount)}>
            <Eye className="h-3.5 w-3.5" />
            {formatViewMetric(post.viewCount, true)}
          </span>
          <span className="flex items-center gap-1">
            <Heart className="h-3.5 w-3.5" />
            {compact(post.likeCount)}
          </span>
          <span className="flex items-center gap-1">
            <MessageCircle className="h-3.5 w-3.5" />
            {compact(post.commentCount)}
          </span>
          <span className="flex items-center gap-1">
            <Share2 className="h-3.5 w-3.5" />
            {compact(post.shareCount)}
          </span>
        </div>
        {showComments && post.comments?.length ? (
          <div className="max-h-56 space-y-2 overflow-y-auto border-t border-border pt-3">
            <p className="text-[11px] font-semibold text-muted-foreground">
              {Math.min(post.comments.length, 10)} komentar dengan like terbanyak
            </p>
            {[...post.comments]
              .sort((left, right) => right.likeCount - left.likeCount)
              .slice(0, 10)
              .map((comment) => (
                <div key={comment.id} className="rounded border border-border p-2 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <p className="truncate font-semibold">@{comment.authorUsername || "anonim"}</p>
                    <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                      <Heart className="h-3 w-3" />
                      {comment.likeCount.toLocaleString("id-ID")}
                    </span>
                  </div>
                  <p className="mt-1 text-muted-foreground">{comment.text}</p>
                </div>
              ))}
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
          <Link href={detailHref} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Eye className="mr-2 h-3.5 w-3.5" />
            Detail
          </Link>
          <Link href={`${detailHref}#analisis-posting`} className={buttonVariants({ size: "sm" })}>
            <BrainCircuit className="mr-2 h-3.5 w-3.5" />
            Analisis AI
          </Link>
        </div>
      </div>
    </article>
  );
}

function datasetPostIntelligenceData(post: DatasetPost) {
  return {
    id: post.id,
    platform: post.platform,
    author: post.authorDisplayName || post.authorUsername || "Media resmi",
    caption: post.text,
    url: post.sourceUrl,
    postedAt: post.postedAt,
    topic: post.masterTopic?.name ?? null,
    keywords: post.keyword?.keyword ? [post.keyword.keyword] : [],
    engagement: {
      likes: post.likeCount,
      comments: post.commentCount,
      views: post.viewCount,
      shares: post.shareCount,
    },
  };
}

function SourceProgress({
  jobs,
  posts,
  target,
  status,
  availableTotal,
  periodAnalysis,
}: {
  jobs: DatasetIssue["sourceJobs"];
  posts: DatasetPost[];
  target: number;
  status: string | undefined;
  availableTotal?: number | undefined;
  periodAnalysis?: boolean | undefined;
}) {
  const platforms: DatasetPost["platform"][] = ["instagram", "tiktok", "twitter", "news"];
  const platformStates = platforms.map((platform) => ({
    platform,
    ...platformSourceState(
      jobs.filter((entry) => entry.platform === platform),
      posts.filter((post) => post.platform === platform).length,
      status,
    ),
  }));
  const isCollecting = status === "collecting" || platformStates.some((state) => state.loading);
  const isReady = status === "ready";
  return (
    <div className="space-y-3 rounded-md border border-border bg-background p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold">
            {periodAnalysis ? "Cakupan analisis periode" : "Pemenuhan target issue prioritas"}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {periodAnalysis
              ? `${posts.length} posting teratas dipilih dari ${(availableTotal ?? posts.length).toLocaleString("id-ID")} posting yang cocok`
              : `${posts.length} dari ${target} posting valid dan terdeduplikasi`}
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded px-2 py-1 font-mono text-[10px] uppercase ${
            isCollecting
              ? "bg-blue-500/10 text-blue-400"
              : isReady
                ? "bg-emerald-500/10 text-emerald-400"
                : status === "failed"
                  ? "bg-red-500/10 text-red-400"
                  : "bg-amber-500/10 text-amber-400"
          }`}
        >
          {isCollecting ? (
            <LoaderCircle className="h-3 w-3 animate-spin" />
          ) : isReady ? (
            <CheckCircle2 className="h-3 w-3" />
          ) : status === "failed" ? (
            <CircleAlert className="h-3 w-3" />
          ) : null}
          {isCollecting
            ? "sedang scraping"
            : isReady
              ? "selesai"
              : status === "failed"
                ? "gagal"
                : "parsial"}
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {platformStates.map(({ platform, count, label, loading, completed, failed }) => {
          return (
            <div
              key={platform}
              className={`rounded border px-3 py-2 text-[11px] ${
                failed
                  ? "border-red-500/30 bg-red-500/5"
                  : completed
                    ? "border-emerald-500/30 bg-emerald-500/5"
                    : loading
                      ? "border-blue-500/30 bg-blue-500/5"
                      : "border-border"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="capitalize">{platform === "twitter" ? "X" : platform}</span>
                <span className="font-mono text-muted-foreground">{count} post</span>
              </div>
              <div
                className={`mt-1.5 flex items-center gap-1.5 ${
                  failed
                    ? "text-red-400"
                    : completed
                      ? "text-emerald-400"
                      : loading
                        ? "text-blue-400"
                        : "text-muted-foreground"
                }`}
              >
                {loading ? (
                  <LoaderCircle className="h-3 w-3 animate-spin" />
                ) : completed ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : failed ? (
                  <CircleAlert className="h-3 w-3" />
                ) : null}
                <span>{label}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function platformSourceState(
  jobs: DatasetIssue["sourceJobs"],
  count: number,
  overallStatus?: string,
) {
  // Dataset-first: a matching, deduplicated record remains usable when an optional
  // freshness crawl later fails, so cached data must not be painted as a failure.
  if (count > 0) {
    return {
      count,
      label: "Tersedia dari database",
      loading: false,
      completed: true,
      failed: false,
    };
  }
  const statuses = jobs.map((job) => job.status.toLowerCase());
  if (statuses.includes("running")) {
    return {
      count,
      label: "Sedang scraping postingan",
      loading: true,
      completed: false,
      failed: false,
    };
  }
  if (statuses.some((status) => status === "queued" || status === "created")) {
    return {
      count,
      label: "Menunggu antrean engine",
      loading: true,
      completed: false,
      failed: false,
    };
  }
  const hasCompleted = statuses.includes("completed");
  const hasFailed = statuses.some((status) => status === "failed" || status === "cancelled");
  if (jobs.length > 0 && hasCompleted) {
    return {
      count,
      label: count > 0 ? "Selesai" : "Selesai, belum ada hasil cocok",
      loading: false,
      completed: true,
      failed: false,
    };
  }
  if (jobs.length > 0 && hasFailed) {
    return { count, label: "Scraping gagal", loading: false, completed: false, failed: true };
  }
  if (overallStatus === "collecting") {
    return {
      count,
      label: "Menunggu giliran platform",
      loading: false,
      completed: false,
      failed: false,
    };
  }
  if (overallStatus === "failed") {
    return {
      count,
      label: "Gagal memulai scraping",
      loading: false,
      completed: false,
      failed: true,
    };
  }
  return { count, label: "Belum dimulai", loading: false, completed: false, failed: false };
}

function formatPostTime(value: string | null) {
  if (!value) return "Waktu posting tidak tersedia dari sumber";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Waktu posting tidak valid";
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

function dateInputValue(value: unknown) {
  if (typeof value !== "string" || !value) return "";
  const dateOnly = value.match(/^(\d{4}-\d{2}-\d{2})/);
  if (dateOnly) return dateOnly[1] ?? "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(parsed);
}

function isPostWithinDateRange(postedAt: string | null, from: string, to: string) {
  if (!from && !to) return true;
  if (!postedAt) return false;
  const postedTime = new Date(postedAt).getTime();
  if (Number.isNaN(postedTime)) return false;
  const fromTime = from ? new Date(`${from}T00:00:00+07:00`).getTime() : Number.NEGATIVE_INFINITY;
  const toTime = to ? new Date(`${to}T23:59:59.999+07:00`).getTime() : Number.POSITIVE_INFINITY;
  return postedTime >= fromTime && postedTime <= toTime;
}

function isCommentScrapablePost(post: DatasetPost) {
  return post.platform !== "news" && Boolean(post.sourceUrl);
}

function PlatformTabs({
  posts,
  value,
  onChange,
}: {
  posts: DatasetPost[];
  value: DatasetPost["platform"] | "";
  onChange: (platform: DatasetPost["platform"] | "") => void;
}) {
  const tabs = [
    { value: "" as const, label: "Semua", icon: MessagesSquare },
    { value: "instagram" as const, label: "Instagram", icon: Instagram },
    { value: "tiktok" as const, label: "TikTok", icon: Music2 },
    { value: "twitter" as const, label: "X", icon: MessageCircle },
    { value: "news" as const, label: "News", icon: Newspaper },
  ];
  return (
    <div className="flex flex-wrap gap-2 border-b border-border pb-3">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const count = tab.value
          ? posts.filter((post) => post.platform === tab.value).length
          : posts.length;
        return (
          <button
            key={tab.value || "all"}
            onClick={() => onChange(tab.value)}
            className={`flex h-9 items-center gap-2 rounded-md border px-3 text-xs font-semibold ${
              value === tab.value
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background text-muted-foreground hover:bg-accent"
            }`}
          >
            <Icon className="h-4 w-4" />
            {tab.label}
            <span className="font-mono">{count}</span>
          </button>
        );
      })}
    </div>
  );
}

type StanceComment = { commentId?: string; text?: string; author?: string; reason?: string };

function CompletedStage({
  label,
  nextLabel,
  onNext,
  secondaryLabel,
  secondaryDisabled,
  onSecondary,
}: {
  label: string;
  nextLabel?: string;
  onNext?: () => void;
  secondaryLabel?: string;
  secondaryDisabled?: boolean;
  onSecondary?: () => void;
}) {
  return (
    <div className="flex justify-end gap-2">
      <Button variant="outline" disabled className="border-emerald-500/40 text-emerald-400">
        <CheckCircle2 className="mr-2 h-4 w-4" />
        {label}
      </Button>
      {secondaryLabel && onSecondary && (
        <Button variant="outline" disabled={secondaryDisabled} onClick={onSecondary}>
          <RefreshCw className="mr-2 h-4 w-4" />
          {secondaryLabel}
        </Button>
      )}
      {nextLabel && onNext && (
        <Button onClick={onNext}>
          {nextLabel}
          <ChevronRight className="ml-2 h-4 w-4" />
        </Button>
      )}
    </div>
  );
}

function AnalysisHistory({
  entries,
  title,
  resultType,
}: {
  entries: Array<Record<string, unknown>>;
  title: string;
  resultType: "summary" | "final";
}) {
  if (entries.length === 0) return null;
  return (
    <div className="rounded-md border border-border bg-background p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Versi sebelumnya tetap tersimpan dan dapat diaudit setelah analisis ulang.
      </p>
      <div className="mt-3 space-y-2">
        {entries.map((entry, index) => {
          const result = objectValue(entry.result);
          return (
            <details
              key={String(entry.id ?? index)}
              className="rounded-md border border-border p-3"
            >
              <summary className="cursor-pointer text-xs font-semibold">
                Versi {entries.length - index} · {formatHistoryDate(entry.createdAt)} · Model{" "}
                {textValue(entry.model) || "tidak tersedia"}
              </summary>
              <div className="mt-3 space-y-3">
                {textValue(entry.context) && (
                  <p className="text-xs text-muted-foreground">
                    Konteks: {textValue(entry.context)}
                  </p>
                )}
                {resultType === "final" ? (
                  <ExecutiveResult value={result} />
                ) : (
                  <SummaryResult value={result} />
                )}
              </div>
            </details>
          );
        })}
      </div>
    </div>
  );
}

function filterPeriod(filter: Record<string, unknown>) {
  const from = datePart(filter.from);
  const to = datePart(filter.to);
  if (from || to) return `${from || "-"} sampai ${to || "-"}`;
  const range = String(filter.range ?? "30d");
  return range === "all" ? "Semua data" : `${range.replace("d", "")} hari terakhir`;
}

function filterHours(filter: Record<string, unknown>) {
  const from = timePart(filter.from);
  const to = timePart(filter.to);
  return from || to ? `${from || "00.00"} sampai ${to || "23.59"}` : "00.00 sampai 23.59";
}

function datePart(value: unknown) {
  if (typeof value !== "string") return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("id-ID");
}

function timePart(value: unknown) {
  if (typeof value !== "string") return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}

function sortLabel(value: unknown) {
  const labels: Record<string, string> = {
    likes: "likes",
    comments: "komentar",
    views: "views",
    shares: "share",
  };
  const items = (Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [])
    .map((item) => labels[String(item)] ?? "")
    .filter(Boolean);
  return items.length > 0 ? items.join(" lalu ") : "post terbaru";
}

function StanceResult({ value }: { value: Record<string, unknown> | null }) {
  if (!value) return null;
  const pro = objectArray(value.pro) as StanceComment[];
  const kontra = objectArray(value.kontra) as StanceComment[];
  const netral = objectArray(value.netral) as StanceComment[];
  return (
    <div className="space-y-4">
      <ResultMeta value={value} />
      <ReadableSection title="Konteks Analisis" text={textValue(value.context)} />
      <ExecutiveStanceVisualization
        proCount={pro.length}
        contraCount={kontra.length}
        neutralCount={netral.length}
        insight={textValue(value.overview)}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <ReadableSection title="Analisis Kelompok Pro" text={textValue(value.proAnalysis)} />
        <ReadableSection title="Analisis Kelompok Kontra" text={textValue(value.kontraAnalysis)} />
        <ReadableSection title="Analisis Kelompok Netral" text={textValue(value.neutralAnalysis)} />
        <ReadableList
          title="Perbedaan Utama Pro dan Kontra"
          items={stringArray(value.keyDifferences)}
        />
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
  items: StanceComment[];
}) {
  return (
    <div className="rounded-md border border-border bg-background">
      <h3
        className={`border-b border-border px-4 py-3 text-xs font-semibold ${
          tone === "pro" ? "text-emerald-400" : "text-red-400"
        }`}
      >
        {title} · {items.length}
      </h3>
      <div className="max-h-[32rem] divide-y divide-border overflow-y-auto">
        {items.slice(0, 100).map((comment, index) => (
          <div key={comment.commentId || index} className="px-4 py-3">
            <p className="text-xs font-semibold">@{comment.author || "anonim"}</p>
            <p className="mt-1 text-sm leading-5">{comment.text}</p>
            {comment.reason && (
              <p className="mt-2 text-[11px] text-muted-foreground">{comment.reason}</p>
            )}
          </div>
        ))}
        {items.length === 0 && (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">
            Belum ada komentar dalam kelompok ini.
          </p>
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
      <ReadableSection title="Konteks Rangkuman" text={textValue(value.context)} />
      <ReadableSection title="Rangkuman" text={textValue(value.summary)} />
      <div className="grid gap-4 lg:grid-cols-2">
        <ReadableList title="Isu Utama" items={stringArray(value.issues)} />
        <ReadableList title="Temuan" items={stringArray(value.findings)} />
        <ReadableList title="Cakupan Sumber" items={stringArray(value.sourceOverview)} />
        <ReadableList title="Rekomendasi" items={stringArray(value.recommendations)} />
      </div>
    </div>
  );
}

function ExecutiveResult({ value }: { value: Record<string, unknown> | null }) {
  if (!value) return null;
  return (
    <div className="space-y-4">
      <ResultMeta value={value} />
      <ReadableSection title="Ringkasan Eksekutif" text={textValue(value.executiveSummary)} />
      <div className="grid gap-4 lg:grid-cols-2">
        <ReadableSection title="Situasi" text={textValue(value.situationOverview)} />
        <ReadableSection title="Dampak" text={textValue(value.impactAssessment)} />
        <ReadableSection title="Proyeksi" text={textValue(value.outlook)} />
        <ReadableSection title="Penilaian Ancaman" text={textValue(value.threatAssessment)} />
        <ReadableList title="Penilaian Utama" items={stringArray(value.keyJudgments)} />
        <ReadableList title="Aktor dan Narasi" items={stringArray(value.actorsAndNarratives)} />
        <ReadableList title="Indikator" items={stringArray(value.indicators)} />
        <ReadableList title="Kesenjangan Informasi" items={stringArray(value.intelligenceGaps)} />
        <ReadableList title="Rekomendasi" items={stringArray(value.recommendations)} />
        <ReadableList title="Tindakan Prioritas" items={stringArray(value.priorityActions)} />
      </div>
    </div>
  );
}

function ResultMeta({ value }: { value: Record<string, unknown> }) {
  const degraded = value.degraded === true;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="rounded bg-muted px-2 py-1">
        Model: {textValue(value.model) || "tidak tersedia"}
      </span>
      {degraded && (
        <span className="rounded bg-amber-500/10 px-2 py-1 text-amber-400">
          AI provider sementara tidak tersedia; hasil lokal digunakan.
        </span>
      )}
    </div>
  );
}

function ReadableSection({ title, text }: { title: string; text: string }) {
  if (!text) return null;
  return (
    <section className="rounded-md border border-border bg-background p-4">
      <h3 className="mb-2 text-xs font-semibold uppercase text-primary">{title}</h3>
      <p className="whitespace-pre-line text-sm leading-6 text-muted-foreground">{text}</p>
    </section>
  );
}

function ReadableList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section className="rounded-md border border-border bg-background p-4">
      <h3 className="mb-3 text-xs font-semibold uppercase text-primary">{title}</h3>
      <ul className="space-y-2 text-sm leading-5 text-muted-foreground">
        {items.map((item, index) => (
          <li key={`${item}-${index}`} className="flex gap-2">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </section>
  );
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

function cleanDisplayText(value: string): string {
  let text = value.replace(/\r/g, "").trim();
  for (const marker of ["SOCIAL_COMMENT", "SOCIAL_POST", '{"id"', " source=", " url="]) {
    const index = text.toLocaleLowerCase().indexOf(marker.toLocaleLowerCase());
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

function objectArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          item !== null && typeof item === "object" && !Array.isArray(item),
      )
    : [];
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function analysisHistory(filter: Record<string, unknown>, step: "summary" | "sentiment" | "final") {
  return objectArray(filter.analysisHistory).filter((entry) => entry.step === step);
}

function formatHistoryDate(value: unknown) {
  if (typeof value !== "string") return "waktu tidak tersedia";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "waktu tidak tersedia";
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

function resultForStep(item: DatasetIssue | undefined, step: StepKey) {
  if (!item) return null;
  if (step === "sentiment") return item.sentimentStep;
  if (step === "summary") return item.summaryStep;
  if (step === "final") return item.finalStep;
  return null;
}

function stepDone(item: DatasetIssue | undefined, step: StepKey, comments: number) {
  if (!item) return false;
  if (step === "dataset") return item.posts.length > 0;
  if (step === "comments") return comments > 0;
  return Boolean(resultForStep(item, step));
}

function statusText(step: StepKey, source?: string, comments?: string) {
  if (step === "dataset")
    return source === "collecting"
      ? "Collector Instagram, TikTok, X, dan News sedang memenuhi target."
      : source === "partial"
        ? "Dataset resmi tersedia sebagian; sumber platform lain belum mencukupi target."
        : "Post media resmi yang beririsan dengan issue.";
  if (step === "comments")
    return comments === "collecting"
      ? "Komentar sedang dikumpulkan."
      : "Komentar tersimpan dari setiap posting.";
  if (step === "sentiment")
    return "AI mengelompokkan sikap komentar terhadap konteks, bukan sentimen umum.";
  if (step === "summary") return "Rangkuman menggunakan post, komentar, dan hasil pro-kontra.";
  return "Brief eksekutif final dari seluruh tahap sebelumnya.";
}

function downloadStep(item: DatasetIssue, step: StepKey) {
  const summary = objectValue(item.summaryStep) ?? {};
  const sentiment = objectValue(item.sentimentStep) ?? {};
  const final = objectValue(item.finalStep) ?? {};
  const context = String(
    item.datasetFilter.analysisContext ?? item.datasetFilter.issueKeyword ?? "",
  );
  const pro = Array.isArray(sentiment.pro) ? sentiment.pro.length : 0;
  const kontra = Array.isArray(sentiment.kontra) ? sentiment.kontra.length : 0;
  const neutral = Array.isArray(sentiment.netral) ? sentiment.netral.length : 0;
  saveExecutiveReportPdf({
    id: item.id,
    title: `${item.title} - ${STEPS.find((entry) => entry.key === step)?.label}`,
    status: item.status,
    updatedAt: item.updatedAt,
    context,
    queries: Array.isArray(item.datasetFilter.expandedTerms)
      ? item.datasetFilter.expandedTerms.map(String)
      : [],
    summary: textValue(summary.summary) || textValue(final.executiveSummary) || context,
    sourceOverview: stringArray(summary.sourceOverview),
    controversialCommentInsights: stringArray(summary.controversialCommentInsights),
    issues: stringArray(summary.issues),
    findings: stringArray(summary.findings),
    recommendations:
      stringArray(final.recommendations).length > 0
        ? stringArray(final.recommendations)
        : stringArray(summary.recommendations),
    sentiment: textValue(summary.sentiment) || textValue(sentiment.overview),
    sourceCount: item.posts.length,
    executiveSummary: textValue(final.executiveSummary),
    situationOverview: textValue(final.situationOverview),
    impactAssessment: textValue(final.impactAssessment),
    outlook: textValue(final.outlook),
    keyJudgments: stringArray(final.keyJudgments),
    threatAssessment: textValue(final.threatAssessment),
    indicators: stringArray(final.indicators),
    priorityActions: stringArray(final.priorityActions),
    confidence: textValue(final.confidence),
    classification: "CONFIDENTIAL",
    proContra: { proCount: pro, kontraCount: kontra, neutralCount: neutral },
    sources: item.posts
      .filter((post) => post.sourceUrl)
      .map((post) => ({
        platform: post.platform,
        author: post.authorDisplayName || post.authorUsername,
        caption: post.text,
        url: post.sourceUrl!,
        topComments: (post.comments ?? []).slice(0, 10).map((comment) => ({
          author: comment.authorDisplayName || comment.authorUsername || "pengguna",
          text: comment.text,
          likes: comment.likeCount,
        })),
      })),
  });
}

function deduplicateLatestPosts(posts: DatasetPost[]): DatasetPost[] {
  const latest = new Map<string, DatasetPost>();
  for (const post of posts) {
    const key = canonicalPostKey(post);
    const current = latest.get(key);
    if (!current || isNewerDatasetPost(post, current)) latest.set(key, post);
  }
  return [...latest.values()].sort(
    (left, right) =>
      Date.parse(right.postedAt || right.updatedAt || "") -
      Date.parse(left.postedAt || left.updatedAt || ""),
  );
}

function canonicalPostKey(post: DatasetPost): string {
  if (post.sourceUrl) {
    try {
      const url = new URL(post.sourceUrl);
      let host = url.hostname.toLocaleLowerCase("id-ID").replace(/^www\./, "");
      if (host === "twitter.com" || host === "mobile.twitter.com") host = "x.com";
      let path = url.pathname.replace(/\/+$/, "").toLocaleLowerCase("id-ID");
      const stablePath = path.match(/\/(?:p|reel|reels|video|status)\/[^/]+/i)?.[0] ?? path;
      path = stablePath.replace(/^\/reels\//, "/reel/");
      return `${post.platform}|${host}${path}`;
    } catch {
      return `${post.platform}|${post.sourceUrl
        .replace(/[?#].*$/, "")
        .replace(/\/+$/, "")
        .toLocaleLowerCase("id-ID")}`;
    }
  }
  return `${post.platform}|${post.externalId}`;
}

function isNewerDatasetPost(candidate: DatasetPost, current: DatasetPost): boolean {
  const candidateTime = Date.parse(candidate.updatedAt || candidate.postedAt || "");
  const currentTime = Date.parse(current.updatedAt || current.postedAt || "");
  if (Number.isFinite(candidateTime) && candidateTime !== currentTime) {
    return candidateTime > currentTime;
  }
  return postEngagement(candidate) > postEngagement(current);
}

function postEngagement(post: DatasetPost): number {
  return post.likeCount + post.commentCount + post.viewCount + post.shareCount;
}

function compact(value: number) {
  return new Intl.NumberFormat("id-ID", { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}
