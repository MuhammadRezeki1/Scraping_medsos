"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BrainCircuit,
  BookmarkCheck,
  Bot,
  CheckCircle2,
  Clock3,
  Database,
  Download,
  ExternalLink,
  Eye,
  Filter,
  Music2,
  Heart,
  Instagram,
  LoaderCircle,
  MessageCircle,
  Newspaper,
  Pause,
  Play,
  Plus,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Square,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "../../../components/ui/button";
import { AlertDialog } from "../../../components/ui/alert-dialog";
import { Input } from "../../../components/ui/input";
import { Pagination } from "../../../components/ui/pagination";
import { PostCollectionIntelligence } from "../../../components/intelligence/PostCollectionIntelligence";
import { PostThumbnail } from "../../../components/intelligence/PostThumbnail";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { dashboardService } from "../../dashboard/services/dashboard.service";
import { usePermission } from "../../auth/hooks/usePermission";
import { datasetService } from "../services/dataset.service";
import type { DatasetKeyword, DatasetPlatform, DatasetPost } from "../types/dataset.types";
import { formatViewMetric, viewMetricTitle } from "../utils/engagement";
import { downloadJson, jsonFilename } from "../../../lib/download-json";

const PLATFORM_META: Record<
  DatasetPlatform,
  { label: string; icon: typeof Instagram; accent: string }
> = {
  instagram: { label: "Instagram", icon: Instagram, accent: "text-pink-400" },
  tiktok: { label: "TikTok", icon: Music2, accent: "text-cyan-400" },
  twitter: { label: "X / Twitter", icon: MessageCircle, accent: "text-sky-400" },
  news: { label: "News", icon: Newspaper, accent: "text-amber-400" },
};

export function DatasetCenterView({ lockedPlatform }: { lockedPlatform?: DatasetPlatform } = {}) {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const queryClient = useQueryClient();
  const router = useRouter();
  const { can } = usePermission();
  const [view, setView] = useState<"dataset" | "keywords" | "saved">("dataset");
  const [platform, setPlatform] = useState<DatasetPlatform | "">(lockedPlatform ?? "");
  const [topicId, setTopicId] = useState("");
  const [search, setSearch] = useState("");
  const initialDates = presetDates(30);
  const [range, setRange] = useState<"all" | "7d" | "14d" | "30d" | "custom">("30d");
  const [fromDate, setFromDate] = useState(initialDates.from);
  const [toDate, setToDate] = useState(initialDates.to);
  const [fromTime, setFromTime] = useState("00:00");
  const [toTime, setToTime] = useState("23:59");
  const [page, setPage] = useState(1);
  const [keywordPage, setKeywordPage] = useState(1);
  const [keywordPageSize, setKeywordPageSize] = useState(20);
  const [newKeyword, setNewKeyword] = useState("");
  const [newKeywordQueryMode, setNewKeywordQueryMode] = useState<
    "single" | "all_terms" | "separate"
  >("single");
  const [pendingDeleteKeyword, setPendingDeleteKeyword] = useState<{
    id: string;
    keyword: string;
  } | null>(null);
  const [editingKeyword, setEditingKeyword] = useState<{
    id: string;
    keyword: string;
    queryMode: "single" | "all_terms" | "separate";
    priority: number;
  } | null>(null);
  const [sortBy, setSortBy] = useState<Array<"likes" | "comments" | "views" | "shares">>(["likes"]);
  const exportFilters = {
    ...(view === "saved" ? { permanent: true } : {}),
    ...(lockedPlatform || platform ? { platform: lockedPlatform ?? platform } : {}),
    ...(topicId ? { topicId } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(sortBy.length > 0 ? { sortBy: sortBy.join(",") } : {}),
    ...(range === "custom"
      ? {
          from: localDateTime(fromDate, fromTime),
          to: localDateTime(toDate, toTime),
        }
      : { range }),
  } as const;
  const postFilters = {
    ...exportFilters,
    page,
    limit: 12,
  } as const;
  const keywordExportSearch = search.trim();
  const exportRequestFilters = keywordExportSearch
    ? {
        search: keywordExportSearch,
        range: "all" as const,
        ...(sortBy[0] ? { sortBy: sortBy[0] } : {}),
      }
    : exportFilters;
  const overview = useQuery({
    queryKey: ["dataset", workspaceId, "overview"],
    queryFn: datasetService.overview,
    enabled: Boolean(workspaceId),
    refetchInterval: 15_000,
  });
  const dashboardOverview = useQuery({
    queryKey: ["workspace", workspaceId, "dashboard", "overview"],
    queryFn: () => dashboardService.getOverview(workspaceId as string),
    enabled: Boolean(workspaceId),
    refetchInterval: 15_000,
  });
  const savedOverview = useQuery({
    queryKey: ["dataset", workspaceId, "saved-overview"],
    queryFn: datasetService.savedPostsOverview,
    enabled: Boolean(workspaceId && view === "saved"),
    refetchInterval: 15_000,
  });
  const topics = useQuery({
    queryKey: ["dataset", workspaceId, "topics"],
    queryFn: datasetService.topics,
    enabled: Boolean(workspaceId),
  });
  const posts = useQuery({
    queryKey: [
      "dataset",
      workspaceId,
      "posts",
      view,
      platform,
      topicId,
      search,
      range,
      fromDate,
      toDate,
      fromTime,
      toTime,
      sortBy,
      page,
    ],
    queryFn: () => datasetService.posts(postFilters),
    enabled: Boolean(workspaceId && view !== "keywords"),
    placeholderData: (previous) => previous,
  });
  const keywords = useQuery({
    queryKey: ["dataset", workspaceId, "keywords", keywordPage, keywordPageSize],
    queryFn: () =>
      datasetService.keywords({
        page: keywordPage,
        limit: keywordPageSize,
        scope: "priority",
      }),
    enabled: Boolean(workspaceId && view === "keywords"),
    placeholderData: (previous) => previous,
    refetchInterval: 5_000,
    refetchIntervalInBackground: true,
  });
  const runKeyword = useMutation({
    mutationFn: datasetService.runKeyword,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["dataset", workspaceId] }),
  });
  const runPriorityKeywords = useMutation({
    mutationFn: datasetService.runPriorityKeywords,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["dataset", workspaceId] }),
  });
  const stopKeywords = useMutation({
    mutationFn: datasetService.stopKeywords,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["dataset", workspaceId] }),
  });
  const controlKeyword = useMutation({
    mutationFn: ({ id, paused }: { id: string; paused: boolean }) =>
      paused ? datasetService.pauseKeyword(id) : datasetService.resumeKeyword(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["dataset", workspaceId] }),
  });
  const createKeyword = useMutation({
    mutationFn: () => {
      const keywordValues =
        newKeywordQueryMode === "separate"
          ? newKeyword
              .split(",")
              .map((value) => value.trim())
              .filter(
                (value, index, values) => value.length >= 2 && values.indexOf(value) === index,
              )
          : [newKeyword.trim()];
      return Promise.all(
        keywordValues.map((keyword) =>
          datasetService.createKeyword({
            keyword,
            queryMode: newKeywordQueryMode,
            priority: 5,
          }),
        ),
      );
    },
    onSuccess: () => {
      setNewKeyword("");
      setNewKeywordQueryMode("single");
      void queryClient.invalidateQueries({ queryKey: ["dataset", workspaceId] });
    },
  });
  const updateKeyword = useMutation({
    mutationFn: (value: NonNullable<typeof editingKeyword>) =>
      datasetService.updateKeyword(value.id, {
        keyword: value.keyword.trim(),
        queryMode: value.queryMode,
        priority: value.priority,
      }),
    onSuccess: () => {
      setEditingKeyword(null);
      void queryClient.invalidateQueries({ queryKey: ["dataset", workspaceId] });
    },
  });
  const deleteKeyword = useMutation({
    mutationFn: datasetService.deleteKeyword,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["dataset", workspaceId] }),
  });
  const periodAnalysis = useMutation({
    mutationFn: () =>
      datasetService.createAnalysis({
        title: `${view === "saved" ? "Analisis Posting Tersimpan" : "Analisis Dataset"} - ${periodLabel(range, fromDate, toDate)}`,
        ...(topicId ? { masterTopicId: topicId } : {}),
        filter: {
          kind: "period",
          source: view === "saved" ? "saved" : "dataset",
          ...(view === "saved" ? { permanent: true } : {}),
          ...(platform ? { platform } : {}),
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(sortBy.length > 0 ? { sortBy: sortBy.join(",") } : {}),
          ...(range === "custom"
            ? {
                from: localDateTime(fromDate, fromTime),
                to: localDateTime(toDate, toTime),
              }
            : { range }),
        },
      }),
    onSuccess: (analysis) => router.push(`/analysis-workflow/${analysis.id}`),
  });
  const exportDataset = useMutation({
    mutationFn: () => datasetService.exportFiltered(exportRequestFilters),
    onSuccess: (data) =>
      downloadJson(
        jsonFilename(
          search.trim() ? `dataset-center-keyword-${search.trim()}` : "dataset-center-filter",
        ),
        data,
      ),
  });
  const exportKeyword = useMutation({
    mutationFn: ({ id }: { id: string; keyword: string }) => datasetService.exportKeyword(id),
    onSuccess: (data, variables) =>
      downloadJson(jsonFilename(`dataset-center-keyword-${variables.keyword}`), data),
  });

  const toggleSort = (metric: "likes" | "comments" | "views" | "shares") => {
    setSortBy((current) =>
      current.includes(metric) ? current.filter((item) => item !== metric) : [...current, metric],
    );
    setPage(1);
  };

  const dashboardDataset = dashboardOverview.data?.dataset;
  const total = dashboardDataset
    ? {
        posts: dashboardDataset.totals.posts,
        snapshots: dashboardDataset.totals.snapshots,
        comments: dashboardDataset.totals.comments,
        keywords: dashboardDataset.totals.keywords,
        running: dashboardDataset.totals.activeJobs,
      }
    : overview.data?.totals;
  const collector = overview.data?.collector;
  const collectorLabel = !collector?.enabled
    ? "Collector dinonaktifkan"
    : collector.draining
      ? "Menghentikan setelah job aktif tersimpan"
      : collector.paused
        ? "Collector dihentikan"
        : `Collector otomatis tanpa batas tanggal, budget batch awal ${collector.batchSize}; harvest adaptif`;
  const keywordTotalPages = keywords.data?.totalPages ?? 1;
  const platformOverview = (
    view === "saved"
      ? (savedOverview.data?.platforms ?? [])
      : (dashboardDataset?.platforms ?? overview.data?.platforms ?? [])
  ).filter((item) => !lockedPlatform || item.platform === lockedPlatform);

  useEffect(() => {
    if (!lockedPlatform || platform === lockedPlatform) return;
    const timeout = window.setTimeout(() => {
      setPlatform(lockedPlatform);
      setView("dataset");
      setPage(1);
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [lockedPlatform, platform]);

  useEffect(() => {
    if (keywordPage <= keywordTotalPages) return;
    const timeout = window.setTimeout(() => setKeywordPage(keywordTotalPages), 0);
    return () => window.clearTimeout(timeout);
  }, [keywordPage, keywordTotalPages]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        {!lockedPlatform ? (
          <div className="flex rounded-md border border-border bg-card p-1">
            <button
              className={`rounded px-3 py-1.5 text-xs font-semibold ${view === "dataset" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              onClick={() => setView("dataset")}
            >
              Dataset
            </button>
            <button
              className={`rounded px-3 py-1.5 text-xs font-semibold ${view === "keywords" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              onClick={() => setView("keywords")}
            >
              Keyword Queue
            </button>
            <button
              className={`rounded px-3 py-1.5 text-xs font-semibold ${view === "saved" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              onClick={() => {
                setView("saved");
                setPlatform("");
                const dates = presetDates(30);
                setRange("30d");
                setFromDate(dates.from);
                setToDate(dates.to);
                setPage(1);
              }}
            >
              Posting Tersimpan
            </button>
          </div>
        ) : (
          <div>
            <p className="text-sm font-semibold">Koleksi {PLATFORM_META[lockedPlatform].label}</p>
            <p className="text-xs text-muted-foreground">
              Semua posting tersimpan dengan filter Dataset Center yang sama.
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span
              className={`h-2 w-2 rounded-full ${
                !collector?.enabled || collector?.paused
                  ? collector?.draining
                    ? "bg-amber-400"
                    : "bg-red-400"
                  : "bg-emerald-400"
              }`}
            />
            {collectorLabel}
          </div>
          {(can("data.export") || can("report.export")) && (
            <Button
              variant="outline"
              size="sm"
              className="gap-2"
              title={
                search.trim()
                  ? "Unduh semua data untuk keyword ini sebagai JSON"
                  : "Unduh data Dataset Center sesuai filter sebagai JSON"
              }
              disabled={exportDataset.isPending}
              onClick={() => exportDataset.mutate()}
            >
              {exportDataset.isPending ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {exportDataset.isPending
                ? "Menyiapkan..."
                : search.trim()
                  ? "Download JSON Keyword"
                  : "Download JSON"}
            </Button>
          )}
        </div>
      </div>

      {exportDataset.isError && (
        <p className="text-xs text-red-400">Export JSON gagal: {exportDataset.error.message}</p>
      )}
      {exportKeyword.isError && (
        <p className="text-xs text-red-400">
          Export JSON keyword gagal: {exportKeyword.error.message}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Metric icon={Database} label="Dataset aktif" value={total?.posts ?? 0} />
        <Metric icon={Clock3} label="Snapshot" value={total?.snapshots ?? 0} />
        <Metric icon={MessageCircle} label="Komentar" value={total?.comments ?? 0} />
        <Metric
          icon={Bot}
          label={view === "keywords" ? "Keyword prioritas" : "Keyword aktif"}
          value={view === "keywords" ? (keywords.data?.total ?? 0) : (total?.keywords ?? 0)}
        />
        <Metric icon={RefreshCw} label="Sedang berjalan" value={total?.running ?? 0} />
      </div>

      {view !== "keywords" ? (
        <>
          {view === "saved" && (
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <p className="text-sm font-semibold">Posting tersimpan permanen</p>
                <p className="text-xs text-muted-foreground">
                  Koleksi posting pilihan yang disimpan dari Dataset Center.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <BookmarkCheck className="h-4 w-4 text-primary" />
                {(savedOverview.data?.total ?? 0).toLocaleString("id-ID")} posting
              </div>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {platformOverview.map((item) => {
              const meta = PLATFORM_META[item.platform];
              const Icon = meta.icon;
              const active = platform === item.platform;
              return (
                <button
                  key={item.platform}
                  onClick={() => {
                    if (lockedPlatform) return;
                    setPlatform(active ? "" : item.platform);
                    setPage(1);
                  }}
                  className={`flex items-center justify-between rounded-md border p-4 text-left transition-colors ${
                    active
                      ? "border-primary bg-primary/10"
                      : "border-border bg-card hover:bg-accent/40"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Icon className={`h-5 w-5 ${meta.accent}`} />
                    <div>
                      <p className="text-sm font-semibold">{meta.label}</p>
                      <p className="text-xs text-muted-foreground">
                        {view === "saved" ? "Posting tersimpan" : "Hasil retrieval tersimpan"}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-xl font-bold">{item.count}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-3 border-y border-border py-4">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase text-muted-foreground">
                  Periode
                </p>
                <div className="flex rounded-md border border-border p-1">
                  {(["7d", "14d", "30d", "all"] as const).map((value) => (
                    <button
                      key={value}
                      onClick={() => {
                        setRange(value);
                        if (value !== "all") {
                          const dates = presetDates(Number(value.replace("d", "")));
                          setFromDate(dates.from);
                          setToDate(dates.to);
                        }
                        setPage(1);
                      }}
                      className={`rounded px-3 py-1.5 text-xs font-semibold ${
                        range === value
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground"
                      }`}
                    >
                      {value === "all" ? "Semua" : value.replace("d", " hari")}
                    </button>
                  ))}
                </div>
              </div>
              <label className="space-y-1 text-[11px] font-semibold uppercase text-muted-foreground">
                <span>Mulai</span>
                <Input
                  type="date"
                  value={fromDate}
                  max={toDate}
                  onChange={(event) => {
                    setFromDate(event.target.value);
                    setRange("custom");
                    setPage(1);
                  }}
                  className="w-40 text-sm font-normal normal-case"
                />
              </label>
              <label className="space-y-1 text-[11px] font-semibold uppercase text-muted-foreground">
                <span>Jam</span>
                <Input
                  type="time"
                  value={fromTime}
                  onChange={(event) => {
                    setFromTime(event.target.value);
                    setRange("custom");
                    setPage(1);
                  }}
                  className="w-28 text-sm font-normal normal-case"
                />
              </label>
              <label className="space-y-1 text-[11px] font-semibold uppercase text-muted-foreground">
                <span>Selesai</span>
                <Input
                  type="date"
                  value={toDate}
                  min={fromDate}
                  onChange={(event) => {
                    setToDate(event.target.value);
                    setRange("custom");
                    setPage(1);
                  }}
                  className="w-40 text-sm font-normal normal-case"
                />
              </label>
              <label className="space-y-1 text-[11px] font-semibold uppercase text-muted-foreground">
                <span>Jam</span>
                <Input
                  type="time"
                  value={toTime}
                  onChange={(event) => {
                    setToTime(event.target.value);
                    setRange("custom");
                    setPage(1);
                  }}
                  className="w-28 text-sm font-normal normal-case"
                />
              </label>
            </div>

            <div className="grid gap-3 md:grid-cols-[1fr_240px_auto_auto_auto]">
              <label className="relative">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(1);
                  }}
                  placeholder="Cari caption, akun, atau topik"
                  className="pl-9"
                />
              </label>
              <select
                value={topicId}
                onChange={(event) => {
                  setTopicId(event.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Semua master topic</option>
                {(topics.data?.items ?? []).map((topic) => (
                  <option key={topic.id} value={topic.id}>
                    {topic.category} / {topic.name}
                  </option>
                ))}
              </select>
              <Button
                variant="outline"
                size="icon"
                title="Muat ulang dataset"
                onClick={() => void posts.refetch()}
              >
                <RefreshCw className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                disabled={!posts.data?.total || periodAnalysis.isPending}
                onClick={() => periodAnalysis.mutate()}
              >
                {periodAnalysis.isPending ? (
                  <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <BrainCircuit className="mr-2 h-4 w-4" />
                )}
                {periodAnalysis.isPending
                  ? "Menyiapkan..."
                  : view === "saved"
                    ? "Analisis Tersimpan"
                    : `Analisis ${periodLabel(range, fromDate, toDate)}`}
              </Button>
            </div>
            {periodAnalysis.isError && (
              <p className="text-xs text-red-400">
                {periodAnalysis.error instanceof Error
                  ? periodAnalysis.error.message
                  : "Gagal menyiapkan analisis periode"}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-9 items-center gap-2 text-xs font-semibold text-muted-foreground">
                <Filter className="h-4 w-4" />
                Urutkan engagement terbanyak
              </div>
              {[
                ["likes", "Likes"],
                ["comments", "Komentar"],
                ["views", "Views"],
                ["shares", "Share"],
              ].map(([metric, label]) => (
                <label
                  key={metric}
                  className="flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border bg-background px-3 text-xs font-semibold"
                >
                  <Input
                    type="checkbox"
                    checked={sortBy.includes(metric as (typeof sortBy)[number])}
                    onChange={() => toggleSort(metric as (typeof sortBy)[number])}
                    className="h-4 w-4 accent-primary"
                  />
                  <span>{label}</span>
                  {sortBy.includes(metric as (typeof sortBy)[number]) && (
                    <span className="font-mono text-[10px] text-primary">
                      {sortBy.indexOf(metric as (typeof sortBy)[number]) + 1}
                    </span>
                  )}
                </label>
              ))}
            </div>
          </div>

          {posts.isLoading ? (
            <div className="py-16 text-center text-sm text-muted-foreground">Memuat dataset...</div>
          ) : posts.data?.items.length ? (
            <div className="space-y-4">
              <PostCollectionIntelligence
                title="Intelligence Graph Gabungan Dataset"
                posts={posts.data.items.map(datasetPostIntelligenceData)}
              />
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {posts.data.items.map((post) => (
                  <DatasetPostCard key={post.id} post={post} />
                ))}
              </div>
            </div>
          ) : (
            <div className="border border-dashed border-border py-16 text-center">
              <Database className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
              <p className="text-sm font-semibold">
                {view === "saved"
                  ? "Belum ada posting tersimpan untuk filter ini"
                  : "Dataset untuk filter ini belum tersedia"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {view === "saved"
                  ? "Gunakan tombol Simpan permanen pada halaman detail posting."
                  : "Jalankan pantauan terjadwal untuk mengisi hasil dari platform yang dipilih."}
              </p>
            </div>
          )}
          {posts.data && posts.data.total > posts.data.limit && (
            <div className="border-t border-border pt-4">
              <Pagination
                page={posts.data.page}
                totalPages={Math.ceil(posts.data.total / posts.data.limit)}
                totalItems={posts.data.total}
                itemLabel="post"
                disabled={posts.isFetching}
                onPageChange={setPage}
                label={view === "saved" ? "Pagination posting tersimpan" : "Pagination dataset"}
              />
            </div>
          )}
        </>
      ) : (
        <div className="space-y-3">
          <div className="flex w-fit rounded-md border border-border bg-card p-1">
            <span className="rounded bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">
              Keyword Prioritas
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
            <div>
              <p className="text-sm font-semibold">Keyword prioritas Schedule Report</p>
              <p className="text-xs text-muted-foreground">
                Tanpa batas jumlah; urutan keyword lama tetap didahulukan dan keyword baru dari
                Schedule Report otomatis ditambahkan ke antrean. Engine mengambil semua periode yang
                tersedia; filter tanggal hanya memengaruhi tampilan Dataset Center.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="destructive"
                onClick={() => stopKeywords.mutate()}
                disabled={stopKeywords.isPending || !collector?.enabled || collector?.paused}
              >
                {stopKeywords.isPending ? (
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                ) : stopKeywords.isSuccess ? (
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                ) : (
                  <Square className="mr-2 h-4 w-4" />
                )}
                {stopKeywords.isPending
                  ? "Menghentikan"
                  : collector?.draining
                    ? "Menyimpan job aktif"
                    : collector?.paused
                      ? "Sudah berhenti"
                      : "Stop"}
              </Button>
              <Button
                onClick={() => runPriorityKeywords.mutate()}
                disabled={runPriorityKeywords.isPending}
              >
                {runPriorityKeywords.isSuccess || collector?.priorityActive ? (
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                ) : (
                  <RefreshCw
                    className={`mr-2 h-4 w-4 ${
                      runPriorityKeywords.isPending ? "animate-spin" : ""
                    }`}
                  />
                )}
                {runPriorityKeywords.isPending
                  ? "Menyiapkan prioritas"
                  : runPriorityKeywords.isSuccess || collector?.priorityActive
                    ? "Prioritas aktif"
                    : collector?.paused
                      ? "Jalankan antrean prioritas"
                      : "Aktifkan antrean prioritas"}
              </Button>
            </div>
          </div>
          {can("system.manage") && (
            <div className="rounded-md border border-border bg-card/60 p-3">
              <div className="mb-2 flex items-center gap-2">
                <Plus className="h-4 w-4 text-primary" />
                <p className="text-xs font-semibold uppercase">Tambah keyword prioritas</p>
              </div>
              <div className="grid gap-2 md:grid-cols-[1fr_240px_auto]">
                <Input
                  value={newKeyword}
                  onChange={(event) => setNewKeyword(event.target.value)}
                  maxLength={180}
                  placeholder={
                    newKeywordQueryMode === "separate"
                      ? "Contoh: Jokowi, Prabowo"
                      : newKeywordQueryMode === "all_terms"
                        ? "Contoh: Prabowo Gibran"
                        : "Contoh: Prabowo"
                  }
                />
                <select
                  value={newKeywordQueryMode}
                  onChange={(event) =>
                    setNewKeywordQueryMode(
                      event.target.value === "all_terms"
                        ? "all_terms"
                        : event.target.value === "separate"
                          ? "separate"
                          : "single",
                    )
                  }
                  aria-label="Mode kecocokan keyword"
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="single">Single — satu keyword/frasa</option>
                  <option value="all_terms">AND — semua kata wajib</option>
                  <option value="separate">Terpisah — pisahkan dengan koma</option>
                </select>
                <Button
                  onClick={() => createKeyword.mutate()}
                  disabled={
                    createKeyword.isPending ||
                    newKeyword.trim().length < 2 ||
                    (newKeywordQueryMode === "separate" &&
                      newKeyword.split(",").filter((value) => value.trim().length >= 2).length < 2)
                  }
                >
                  {createKeyword.isPending ? (
                    <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="mr-2 h-4 w-4" />
                  )}
                  Tambah ke antrean
                </Button>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                Master Topic dilabel otomatis dan tidak pernah ditambahkan ke query engine.
              </p>
              {(createKeyword.error || updateKeyword.error || deleteKeyword.error) && (
                <p className="mt-2 text-xs text-red-400">
                  {(createKeyword.error ?? updateKeyword.error ?? deleteKeyword.error)?.message}
                </p>
              )}
            </div>
          )}
          {(runKeyword.error || controlKeyword.error) && (
            <p className="text-xs text-red-400">
              {(runKeyword.error ?? controlKeyword.error)?.message}
            </p>
          )}
          {editingKeyword && (
            <div className="rounded-md border border-primary/40 bg-primary/5 p-3">
              <p className="mb-2 text-xs font-semibold uppercase text-primary">Edit keyword</p>
              <div className="grid gap-2 md:grid-cols-[1fr_220px_90px_auto]">
                <Input
                  value={editingKeyword.keyword}
                  onChange={(event) =>
                    setEditingKeyword({ ...editingKeyword, keyword: event.target.value })
                  }
                  maxLength={180}
                />
                <select
                  value={editingKeyword.queryMode}
                  onChange={(event) =>
                    setEditingKeyword({
                      ...editingKeyword,
                      queryMode:
                        event.target.value === "all_terms"
                          ? "all_terms"
                          : event.target.value === "separate"
                            ? "separate"
                            : "single",
                    })
                  }
                  aria-label="Edit mode kecocokan keyword"
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="single">Single</option>
                  <option value="all_terms">AND</option>
                  <option value="separate">Terpisah</option>
                </select>
                <select
                  value={editingKeyword.priority}
                  onChange={(event) =>
                    setEditingKeyword({ ...editingKeyword, priority: Number(event.target.value) })
                  }
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                >
                  {[5, 4, 3, 2, 1].map((priority) => (
                    <option key={priority} value={priority}>
                      P{priority}
                    </option>
                  ))}
                </select>
                <div className="flex gap-1">
                  <Button
                    size="icon"
                    title="Simpan perubahan"
                    disabled={updateKeyword.isPending || editingKeyword.keyword.trim().length < 2}
                    onClick={() => updateKeyword.mutate(editingKeyword)}
                  >
                    <Save className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="outline"
                    title="Batal"
                    onClick={() => setEditingKeyword(null)}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
          )}
          <div className="border-b border-border pb-3">
            <p className="mb-2 text-[11px] font-semibold uppercase text-muted-foreground">
              Urutan prioritas
            </p>
            <p className="text-xs leading-6 text-foreground">
              {(keywords.data?.items ?? []).map((keyword, index, values) => (
                <span key={keyword.id}>
                  <span className="font-mono text-primary">{index + 1}.</span> {keyword.keyword}
                  {index < values.length - 1 ? "  /  " : ""}
                </span>
              ))}
            </p>
          </div>
          <div className="overflow-x-auto rounded-md border border-border">
            <div className="min-w-[1160px]">
              <div className="grid grid-cols-[1fr_110px_140px_320px_80px_110px_190px] gap-3 border-b border-border bg-muted/40 px-4 py-2 text-[11px] font-semibold uppercase text-muted-foreground">
                <span>Keyword / Master Topic</span>
                <span>Cakupan</span>
                <span>Status</span>
                <span>Data Tersimpan</span>
                <span>Total</span>
                <span>Next Crawl</span>
                <span className="text-right">Aksi</span>
              </div>
              {(keywords.data?.items ?? []).map((keyword) => (
                <div
                  key={keyword.id}
                  className="grid grid-cols-[1fr_110px_140px_320px_80px_110px_190px] items-center gap-3 border-b border-border px-4 py-3 text-xs last:border-0"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{keyword.keyword}</p>
                    <p className="truncate text-muted-foreground">
                      {keyword.masterTopic.category} / {keyword.masterTopic.name}
                    </p>
                  </div>
                  <span
                    className={`w-fit rounded-full border px-2 py-1 text-[10px] font-semibold uppercase ${keywordQueryModeMeta(keyword.queryMode).className}`}
                    title={keywordQueryModeMeta(keyword.queryMode).description}
                  >
                    {keywordQueryModeMeta(keyword.queryMode).label}
                  </span>
                  <span
                    className={`font-mono text-[11px] ${keywordStatusMeta(keyword.status, keyword.activeJob?.platform, keywordPlatformIssues(keyword)).className}`}
                    title={
                      keywordPlatformIssues(keyword).length > 0
                        ? keywordPlatformIssues(keyword)
                            .map((issue) => issue.message)
                            .join(" ")
                        : undefined
                    }
                  >
                    {
                      keywordStatusMeta(
                        keyword.status,
                        keyword.activeJob?.platform,
                        keywordPlatformIssues(keyword),
                      ).label
                    }
                  </span>
                  <div className="grid grid-cols-4 gap-2 font-mono text-[11px]">
                    {(["instagram", "tiktok", "twitter", "news"] as const).map((item) => {
                      const issue = keywordPlatformIssues(keyword).find(
                        (candidate) => candidate.platform === item,
                      );
                      return (
                        <span
                          key={item}
                          title={issue?.message}
                          className={
                            issue?.code === "SESSION_REQUIRED"
                              ? "text-red-400"
                              : issue?.code === "RATE_LIMIT"
                                ? "text-amber-400"
                                : keyword.platformProgress[item] > 0
                                  ? "text-emerald-400"
                                  : "text-muted-foreground"
                          }
                        >
                          {item === "instagram"
                            ? "IG"
                            : item === "tiktok"
                              ? "TT"
                              : item === "twitter"
                                ? "X"
                                : "News"}{" "}
                          {keyword.platformProgress[item]}
                        </span>
                      );
                    })}
                  </div>
                  <span className="font-mono">{keyword.resultCount}</span>
                  <span className="text-muted-foreground">
                    {keywordPlatformIssues(keyword).some(
                      (issue) => issue.code === "SESSION_REQUIRED",
                    )
                      ? "Perbarui sesi"
                      : keywordPlatformIssues(keyword).find((issue) => issue.code === "RATE_LIMIT")
                            ?.retryAt
                        ? new Intl.DateTimeFormat("id-ID", {
                            hour: "2-digit",
                            minute: "2-digit",
                          }).format(
                            new Date(
                              keywordPlatformIssues(keyword).find(
                                (issue) => issue.code === "RATE_LIMIT",
                              )!.retryAt!,
                            ),
                          )
                        : keyword.nextCrawlAt
                          ? new Intl.DateTimeFormat("id-ID", {
                              hour: "2-digit",
                              minute: "2-digit",
                            }).format(new Date(keyword.nextCrawlAt))
                          : "-"}
                  </span>
                  <div className="flex justify-end gap-1">
                    {(can("data.export") || can("report.export")) && (
                      <Button
                        size="icon"
                        variant="ghost"
                        title="Download JSON keyword"
                        disabled={exportKeyword.isPending}
                        onClick={() =>
                          exportKeyword.mutate({ id: keyword.id, keyword: keyword.keyword })
                        }
                      >
                        {exportKeyword.isPending ? (
                          <LoaderCircle className="h-4 w-4 animate-spin" />
                        ) : (
                          <Download className="h-4 w-4" />
                        )}
                      </Button>
                    )}
                    {(can("engine.execute") || can("system.manage")) && (
                      <Button
                        size="icon"
                        variant="ghost"
                        title="Jalankan semua platform untuk keyword ini"
                        disabled={Boolean(keyword.activeJob) || runKeyword.isPending}
                        onClick={() => runKeyword.mutate(keyword.id)}
                      >
                        <Play className="h-4 w-4" />
                      </Button>
                    )}
                    {(can("operational.control") || can("system.manage")) && (
                      <Button
                        size="icon"
                        variant="ghost"
                        title={keyword.active ? "Jeda keyword" : "Lanjutkan keyword"}
                        disabled={controlKeyword.isPending}
                        onClick={() =>
                          controlKeyword.mutate({ id: keyword.id, paused: keyword.active })
                        }
                      >
                        {keyword.active ? (
                          <Pause className="h-4 w-4" />
                        ) : (
                          <Play className="h-4 w-4 text-emerald-400" />
                        )}
                      </Button>
                    )}
                    {can("system.manage") && (
                      <>
                        <Button
                          size="icon"
                          variant="ghost"
                          title="Edit keyword"
                          disabled={Boolean(keyword.activeJob)}
                          onClick={() =>
                            setEditingKeyword({
                              id: keyword.id,
                              keyword: keyword.keyword,
                              queryMode:
                                keyword.queryMode === "all_terms" ||
                                keyword.queryMode === "separate"
                                  ? keyword.queryMode
                                  : "single",
                              priority: keyword.priority,
                            })
                          }
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          title="Hapus keyword"
                          disabled={deleteKeyword.isPending}
                          onClick={() =>
                            setPendingDeleteKeyword({ id: keyword.id, keyword: keyword.keyword })
                          }
                        >
                          <Trash2 className="h-4 w-4 text-red-400" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="border-t border-border pt-4">
            <Pagination
              page={keywordPage}
              totalPages={keywordTotalPages}
              totalItems={keywords.data?.total ?? 0}
              itemLabel="keyword"
              pageSize={keywordPageSize}
              onPageSizeChange={(size) => {
                setKeywordPageSize(size);
                setKeywordPage(1);
              }}
              disabled={keywords.isFetching}
              onPageChange={setKeywordPage}
              label="Pagination keyword queue"
            />
          </div>
        </div>
      )}
      <AlertDialog
        open={pendingDeleteKeyword !== null}
        title="Hapus keyword prioritas?"
        description={`Keyword “${pendingDeleteKeyword?.keyword ?? ""}” akan dihapus dari daftar prioritas.`}
        confirmLabel="Hapus keyword"
        tone="destructive"
        loading={deleteKeyword.isPending}
        onConfirm={() => {
          if (!pendingDeleteKeyword) return;
          deleteKeyword.mutate(pendingDeleteKeyword.id, {
            onSuccess: () => setPendingDeleteKeyword(null),
          });
        }}
        onOpenChange={(open) => {
          if (!open && !deleteKeyword.isPending) setPendingDeleteKeyword(null);
        }}
      />
    </div>
  );
}

function keywordStatusMeta(
  status: string,
  platform?: DatasetPlatform,
  platformIssues: NonNullable<DatasetKeyword["platformIssues"]> = [],
): { label: string; className: string } {
  if (status === "RUNNING") {
    return {
      label: `SEDANG SCRAPING${platform ? ` · ${PLATFORM_META[platform].label.toUpperCase()}` : ""}`,
      className: "text-sky-400",
    };
  }
  if (status === "WAITING" && platform) {
    return {
      label: `ANTREAN Â· ${PLATFORM_META[platform].label.toUpperCase()}`,
      className: "text-amber-300",
    };
  }
  const sessionIssue = platformIssues.find((issue) => issue.code === "SESSION_REQUIRED");
  if (sessionIssue) {
    return {
      label: `SESI DIPERLUKAN · ${PLATFORM_META[sessionIssue.platform].label.toUpperCase()}`,
      className: "text-red-400",
    };
  }
  const rateLimitIssue = platformIssues.find((issue) => issue.code === "RATE_LIMIT");
  if (rateLimitIssue) {
    return {
      label: `COOLDOWN · ${PLATFORM_META[rateLimitIssue.platform].label.toUpperCase()}`,
      className: "text-amber-400",
    };
  }
  if (status === "COMPLETED") return { label: "LENGKAP", className: "text-emerald-400" };
  if (status === "RETRY") return { label: "COBA LAGI", className: "text-amber-400" };
  if (status === "PAUSED") return { label: "DIJEDA", className: "text-muted-foreground" };
  if (status === "CANCELLED") return { label: "DIBATALKAN", className: "text-red-400" };
  return { label: "ANTREAN", className: "text-amber-300" };
}

function keywordPlatformIssues(
  keyword: DatasetKeyword,
): NonNullable<DatasetKeyword["platformIssues"]> {
  return keyword.platformIssues ?? [];
}

function keywordQueryModeMeta(mode: "single" | "all_terms" | "separate"): {
  label: string;
  description: string;
  className: string;
} {
  if (mode === "all_terms") {
    return {
      label: "AND",
      description: "Semua kata atau konsep dalam keyword wajib ditemukan pada postingan.",
      className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    };
  }
  if (mode === "separate") {
    return {
      label: "Terpisah",
      description: "Setiap keyword diproses sebagai antrean dan kelompok hasil yang terpisah.",
      className: "border-violet-500/30 bg-violet-500/10 text-violet-300",
    };
  }
  return {
    label: "Single",
    description: "Satu keyword atau frasa diproses sebagai satu kecocokan utuh.",
    className: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  };
}

function Metric({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Database;
  label: string;
  value: number;
}) {
  return (
    <div className="flex items-center gap-3 rounded-md border border-border bg-card px-4 py-3">
      <Icon className="h-5 w-5 text-primary" />
      <div>
        <p className="font-mono text-xl font-bold tabular-nums">{value.toLocaleString("id-ID")}</p>
        <p className="text-[11px] text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

function DatasetPostCard({ post }: { post: DatasetPost }) {
  const meta = PLATFORM_META[post.platform];
  const PlatformIcon = meta.icon;
  return (
    <article className="overflow-hidden rounded-md border border-border bg-card">
      <PostThumbnail
        platform={post.platform}
        thumbnailUrl={post.thumbnailUrl}
        sourceUrl={post.sourceUrl}
        alt={`Thumbnail ${post.authorDisplayName || post.authorUsername || post.platform}`}
      />
      <div className="space-y-3 p-4">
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
                className="object-cover"
                onError={(event) => {
                  event.currentTarget.style.display = "none";
                }}
              />
            )}
          </a>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold">
              {post.authorDisplayName || post.authorUsername || "Media Indonesia"}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {post.authorUsername ? `@${post.authorUsername.replace(/^@/, "")}` : meta.label}
            </p>
          </div>
          <PlatformIcon className={`h-4 w-4 ${meta.accent}`} />
        </div>
        <p className="line-clamp-4 min-h-16 text-sm leading-5">{post.text}</p>
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Clock3 className="h-3.5 w-3.5" />
          {formatPublishedAt(post.postedAt)}
        </p>
        <div className="flex items-center gap-3 border-t border-border pt-3 text-[11px] text-muted-foreground">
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
          <span className="ml-auto rounded bg-primary/10 px-1.5 py-0.5 text-primary">
            {post.masterTopic?.name ?? "Unmapped"}
          </span>
        </div>
        <div className="flex gap-2">
          <Link
            href={`/dataset-center/${post.id}`}
            className="flex h-8 flex-1 items-center justify-center rounded-md border border-input text-xs font-semibold hover:bg-accent"
          >
            Detail
          </Link>
          {post.sourceUrl && (
            <a
              href={post.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-input hover:bg-accent"
              title="Buka sumber asli"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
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

function compact(value: number) {
  return new Intl.NumberFormat("id-ID", { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}

function formatPublishedAt(value: string | null) {
  if (!value) return "Waktu publikasi tidak tersedia";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Waktu publikasi tidak tersedia";
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

function presetDates(days: number) {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - (days - 1));
  const format = (value: Date) => {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };
  return { from: format(from), to: format(to) };
}

function localDateTime(date: string, time: string) {
  return new Date(`${date}T${time || "00:00"}:00`).toISOString();
}

function periodLabel(range: "all" | "7d" | "14d" | "30d" | "custom", from: string, to: string) {
  if (range === "all") return "Semua Data";
  if (range === "custom") return `${from} - ${to}`;
  return `${range.replace("d", " Hari")}`;
}
