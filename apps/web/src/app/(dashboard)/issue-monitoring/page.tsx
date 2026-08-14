"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronRight,
  Clock3,
  Filter,
  LoaderCircle,
  MessageCircle,
  Radar,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PageHeader } from "../../../components/common/PageHeader";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { LoadingState } from "../../../components/common/LoadingState";
import { AlertDialog } from "../../../components/ui/alert-dialog";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Pagination } from "../../../components/ui/pagination";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { datasetService } from "../../../features/dataset/services/dataset.service";
import { useWorkspaceStore } from "../../../stores/workspace.store";

const OFFICIAL_MEDIA = [
  ["detikcom", "Detik"],
  ["kompascom", "Kompas"],
  ["cnnindonesia", "CNN Indonesia"],
  ["tempodotco", "Tempo"],
  ["liputan6", "Liputan6"],
  ["kumparan", "Kumparan"],
  ["antaranews", "Antara"],
  ["metrotv", "Metro TV"],
  ["tvonenews", "TV One"],
  ["cnbcindonesia", "CNBC Indonesia"],
  ["bisniscom", "Bisnis Indonesia"],
  ["kontannews", "Kontan"],
  ["republikaonline", "Republika"],
  ["beritasatu", "Beritasatu"],
  ["sindonews", "SINDOnews"],
  ["idx_channel", "IDX Channel"],
] as const;

export default function IssueMonitoringPage() {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const queryClient = useQueryClient();
  const router = useRouter();
  const [keyword, setKeyword] = useState("");
  const [error, setError] = useState("");
  const defaults = presetDates(30);
  const [range, setRange] = useState<"all" | "7d" | "14d" | "30d" | "custom">("30d");
  const [fromDate, setFromDate] = useState(defaults.from);
  const [toDate, setToDate] = useState(defaults.to);
  const [fromTime, setFromTime] = useState("00:00");
  const [toTime, setToTime] = useState("23:59");
  const [targetPosts, setTargetPosts] = useState(20);
  const [platform, setPlatform] = useState("");
  const [relevanceMode, setRelevanceMode] = useState<"strict" | "broad">("strict");
  const [officialSources, setOfficialSources] = useState<string[]>(
    OFFICIAL_MEDIA.map(([id]) => id),
  );
  const [sortBy, setSortBy] = useState<Array<"likes" | "comments" | "views" | "shares">>(["likes"]);
  const [issuePage, setIssuePage] = useState(1);
  const [issuePageSize, setIssuePageSize] = useState(9);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const incomingKeyword = params.get("keyword");
      const incomingPlatform = params.get("platform");
      const incomingRange = params.get("range");
      const incomingFrom = params.get("from");
      const incomingTo = params.get("to");
      const incomingSort = params
        .get("sortBy")
        ?.split(",")
        .filter(
          (value): value is "likes" | "comments" | "views" | "shares" =>
            value === "likes" || value === "comments" || value === "views" || value === "shares",
        );
      if (incomingKeyword) setKeyword(incomingKeyword);
      if (
        incomingPlatform === "instagram" ||
        incomingPlatform === "tiktok" ||
        incomingPlatform === "twitter" ||
        incomingPlatform === "news"
      ) {
        setPlatform(incomingPlatform);
      }
      if (
        incomingRange === "all" ||
        incomingRange === "7d" ||
        incomingRange === "14d" ||
        incomingRange === "30d"
      ) {
        setRange(incomingRange);
      }
      if (incomingFrom) {
        const value = new Date(incomingFrom);
        if (!Number.isNaN(value.getTime())) {
          setFromDate(localDate(value));
          setFromTime(localTime(value));
          setRange("custom");
        }
      }
      if (incomingTo) {
        const value = new Date(incomingTo);
        if (!Number.isNaN(value.getTime())) {
          setToDate(localDate(value));
          setToTime(localTime(value));
          setRange("custom");
        }
      }
      if (incomingSort?.length) setSortBy(incomingSort);
    }, 0);
    return () => window.clearTimeout(timeout);
  }, []);
  const issues = useQuery({
    queryKey: ["dataset", workspaceId, "issues", issuePage, issuePageSize],
    queryFn: () => datasetService.issues({ page: issuePage, limit: issuePageSize }),
    enabled: Boolean(workspaceId),
    refetchInterval: 15_000,
    placeholderData: (previous) => previous,
  });
  const create = useMutation({
    mutationFn: () =>
      datasetService.createIssue(keyword.trim(), {
        ...(platform ? { platform } : {}),
        ...(range === "all"
          ? {}
          : {
              from: localDateTime(fromDate, fromTime),
              to: localDateTime(toDate, toTime),
            }),
        range: range === "custom" ? "30d" : range,
        targetPosts,
        ...(sortBy.length > 0 ? { sortBy: sortBy.join(",") } : {}),
        relevanceMode,
        ...(relevanceMode === "strict" ? { officialSources } : {}),
      }),
    onSuccess: (issue) => {
      setKeyword("");
      void queryClient.invalidateQueries({ queryKey: ["dataset", workspaceId, "issues"] });
      router.push(`/issue-monitoring/${issue.id}`);
    },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Issue gagal dibuat"),
  });
  const refreshIssue = useMutation({
    mutationFn: (id: string) => datasetService.refreshIssue(id),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["dataset", workspaceId, "issues"] }),
    onError: (cause) =>
      setError(cause instanceof Error ? cause.message : "Search Issue gagal dijalankan ulang"),
  });
  const removeIssue = useMutation({
    mutationFn: (id: string) => datasetService.removeIssue(id),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["dataset", workspaceId, "issues"] }),
    onError: (cause) =>
      setError(cause instanceof Error ? cause.message : "Search Issue gagal dihapus"),
  });
  const issueItems = issues.data?.items ?? [];
  const issueTotalPages = issues.data?.totalPages ?? 1;
  const visibleIssues = issueItems;

  return (
    <PermissionGuard module="issue-monitoring">
      <PageHeader
        title="Search Issue"
        description={`Cari Dataset Center lebih dahulu, lengkapi melalui engine bila kurang, scrape komentar sosial, lalu susun laporan eksekutif final.`}
      />
      <div className="space-y-5">
        <section className="space-y-4 border-y border-border py-5">
          <div className="grid gap-3 md:grid-cols-[1fr_auto]">
            <label className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && keyword.trim()) create.mutate();
                }}
                placeholder="Masukkan issue, misalnya tukin TNI atau MBG"
                className="pl-9"
              />
            </label>
            <Button
              disabled={
                keyword.trim().length < 2 ||
                create.isPending ||
                (relevanceMode === "strict" && officialSources.length === 0)
              }
              onClick={() => create.mutate()}
            >
              {create.isPending ? (
                <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Radar className="mr-2 h-4 w-4" />
              )}
              {create.isPending ? "Menyiapkan pencarian..." : "Jalankan Search Issue"}
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase text-muted-foreground">
                Periode
              </p>
              <div className="flex rounded-md border border-border p-1">
                {(["7d", "14d", "30d", "all"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => {
                      setRange(value);
                      if (value !== "all") {
                        const dates = presetDates(Number(value.replace("d", "")));
                        setFromDate(dates.from);
                        setToDate(dates.to);
                      }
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
            <DateTimeInput
              label="Tanggal dan jam mulai"
              date={fromDate}
              time={fromTime}
              max={toDate}
              onDate={(value) => {
                setFromDate(value);
                setRange("custom");
              }}
              onTime={(value) => {
                setFromTime(value);
                setRange("custom");
              }}
            />
            <DateTimeInput
              label="Tanggal dan jam selesai"
              date={toDate}
              time={toTime}
              min={fromDate}
              onDate={(value) => {
                setToDate(value);
                setRange("custom");
              }}
              onTime={(value) => {
                setToTime(value);
                setRange("custom");
              }}
            />
            <label className="space-y-1 text-[11px] font-semibold uppercase text-muted-foreground">
              <span>Target posting</span>
              <Input
                type="number"
                min={4}
                max={100}
                value={targetPosts}
                onChange={(event) =>
                  setTargetPosts(Math.min(100, Math.max(4, Number(event.target.value) || 4)))
                }
                className="w-28 text-sm font-normal normal-case"
              />
            </label>
            <label className="space-y-1 text-[11px] font-semibold uppercase text-muted-foreground">
              <span>Cakupan platform</span>
              <select
                value={platform}
                onChange={(event) => setPlatform(event.target.value)}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm font-normal normal-case"
              >
                <option value="">Semua platform</option>
                <option value="instagram">Instagram</option>
                <option value="tiktok">TikTok</option>
                <option value="twitter">X / Twitter</option>
                <option value="news">News</option>
              </select>
            </label>
            <label className="space-y-1 text-[11px] font-semibold uppercase text-muted-foreground">
              <span>Sumber pencarian</span>
              <select
                value={relevanceMode}
                onChange={(event) =>
                  setRelevanceMode(event.target.value === "broad" ? "broad" : "strict")
                }
                className="h-9 rounded-md border border-input bg-background px-3 text-sm font-normal normal-case"
              >
                <option value="strict">Media resmi</option>
                <option value="broad">Umum / seluruh akun</option>
              </select>
            </label>
          </div>
          {relevanceMode === "strict" && (
            <div className="rounded-md border border-border p-3">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold">Pilih media resmi</p>
                <button
                  type="button"
                  className="text-xs font-semibold text-primary"
                  onClick={() =>
                    setOfficialSources((current) =>
                      current.length === OFFICIAL_MEDIA.length
                        ? []
                        : OFFICIAL_MEDIA.map(([id]) => id),
                    )
                  }
                >
                  {officialSources.length === OFFICIAL_MEDIA.length ? "Kosongkan" : "Pilih semua"}
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {OFFICIAL_MEDIA.map(([id, name]) => (
                  <label key={id} className="flex items-center gap-2 text-xs">
                    <Input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={officialSources.includes(id)}
                      onChange={() =>
                        setOfficialSources((current) =>
                          current.includes(id)
                            ? current.filter((item) => item !== id)
                            : [...current, id],
                        )
                      }
                    />
                    {name}
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <Filter className="h-4 w-4" />
              Prioritas urutan terbanyak
            </span>
            {[
              ["likes", "Likes"],
              ["comments", "Komentar"],
              ["views", "Views"],
              ["shares", "Share"],
            ].map(([metric, label]) => {
              const typedMetric = metric as (typeof sortBy)[number];
              const checked = sortBy.includes(typedMetric);
              return (
                <label
                  key={metric}
                  className="flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-xs font-semibold"
                >
                  <Input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setSortBy((current) =>
                        current.includes(typedMetric)
                          ? current.filter((item) => item !== typedMetric)
                          : [...current, typedMetric],
                      )
                    }
                    className="h-4 w-4 accent-primary"
                  />
                  {label}
                  {checked && (
                    <span className="font-mono text-[10px] text-primary">
                      {sortBy.indexOf(typedMetric) + 1}
                    </span>
                  )}
                </label>
              );
            })}
          </div>
          {error && <p className="mt-3 text-xs text-red-400">{error}</p>}
        </section>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visibleIssues.map((issue) => {
            const step = issue.datasetStep as {
              total?: number;
              sourceStatus?: string;
              commentsStatus?: string;
            } | null;
            const progress = issueProgress(issue, step);
            return (
              <div
                key={issue.id}
                className="rounded-md border border-border bg-card p-4 transition-colors hover:bg-accent/40"
              >
                <Link href={`/issue-monitoring/${issue.id}`} className="flex items-start gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <Radar className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{issue.title}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {issue.masterTopic
                        ? `${issue.masterTopic.category} / ${issue.masterTopic.name}`
                        : "Memetakan master topic"}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </Link>
                <div className="mt-4 flex items-center gap-4 border-t border-border pt-3 text-[11px] text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Clock3 className="h-3.5 w-3.5" />
                    {step?.total ?? 0} post
                  </span>
                  <span className="flex items-center gap-1">
                    <MessageCircle className="h-3.5 w-3.5" />
                    {step?.commentsStatus === "ready" ? "Komentar siap" : "Komentar belum siap"}
                  </span>
                  {issue.finalStep ? (
                    <span className="ml-auto flex items-center gap-1 text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Selesai
                    </span>
                  ) : (
                    <span className="ml-auto rounded bg-muted px-2 py-1 font-mono text-[10px]">
                      {step?.sourceStatus ?? issue.status}
                    </span>
                  )}
                </div>
                <div className="mt-3">
                  <div className="mb-1 flex justify-between text-[11px]">
                    <span>{issueProgressLabel(issue, step)}</span>
                    <span className="font-mono">{progress}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-primary" style={{ width: `${progress}%` }} />
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[10px] text-muted-foreground">
                      ETA: {issueEta(progress)}
                    </span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        title="Jalankan ulang"
                        className="rounded border border-border p-1.5 hover:bg-accent"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          refreshIssue.mutate(issue.id);
                        }}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Hapus"
                        className="rounded border border-red-500/30 p-1.5 text-red-400 hover:bg-red-500/10"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setPendingDelete({ id: issue.id, title: issue.title });
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          {issues.isLoading && !issues.data && (
            <div className="col-span-full py-10">
              <LoadingState />
            </div>
          )}
          {issues.isError && !issues.data && (
            <div className="col-span-full">
              <ErrorAlert
                title="Daftar Search Issue gagal dimuat"
                message={issues.error.message}
                onRetry={() => issues.refetch()}
              />
            </div>
          )}
          {!issues.isLoading && !issues.isError && !issueItems.length && (
            <div className="col-span-full py-16 text-center text-sm text-muted-foreground">
              Belum ada Search Issue.
            </div>
          )}
        </div>
        {(issues.data?.total ?? 0) > issuePageSize && (
          <div className="border-t border-border pt-4">
            <Pagination
              page={issuePage}
              totalPages={issueTotalPages}
              totalItems={issues.data?.total ?? 0}
              itemLabel="issue"
              pageSize={issuePageSize}
              pageSizeOptions={[6, 9, 18, 30]}
              onPageSizeChange={(size) => {
                setIssuePageSize(size);
                setIssuePage(1);
              }}
              onPageChange={setIssuePage}
              label="Pagination issue monitoring"
            />
          </div>
        )}
      </div>
      <AlertDialog
        open={pendingDelete !== null}
        title="Hapus Search Issue?"
        description={`${pendingDelete?.title ?? "Search Issue"} akan dihapus dan job aktif terkait akan dibatalkan.`}
        confirmLabel="Hapus"
        tone="destructive"
        loading={removeIssue.isPending}
        onConfirm={() => {
          if (!pendingDelete) return;
          removeIssue.mutate(pendingDelete.id, {
            onSuccess: () => setPendingDelete(null),
          });
        }}
        onOpenChange={(open) => {
          if (!open && !removeIssue.isPending) setPendingDelete(null);
        }}
      />
    </PermissionGuard>
  );
}

function issueProgress(
  issue: {
    sentimentStep: Record<string, unknown> | null;
    summaryStep: Record<string, unknown> | null;
    finalStep: Record<string, unknown> | null;
  },
  step: { sourceStatus?: string; commentsStatus?: string } | null,
) {
  if (issue.finalStep) return 100;
  if (issue.summaryStep) return 88;
  if (issue.sentimentStep) return 76;
  if (step?.commentsStatus === "ready") return 64;
  if (step?.commentsStatus === "collecting") return 52;
  if (step?.sourceStatus === "ready") return 40;
  if (step?.sourceStatus === "partial") return 32;
  if (step?.sourceStatus === "collecting") return 18;
  if (step?.sourceStatus === "failed") return 5;
  return 0;
}

function issueProgressLabel(
  issue: {
    sentimentStep: Record<string, unknown> | null;
    summaryStep: Record<string, unknown> | null;
    finalStep: Record<string, unknown> | null;
  },
  step: { sourceStatus?: string; commentsStatus?: string } | null,
) {
  if (issue.finalStep) return "Laporan final dan Copy WA siap";
  if (issue.summaryStep) return "Menunggu laporan eksekutif";
  if (issue.sentimentStep) return "Menunggu rangkuman AI";
  if (step?.commentsStatus === "ready") return "Komentar siap dianalisis";
  if (step?.commentsStatus === "collecting") return "Scraping komentar sosial";
  if (step?.sourceStatus === "ready") return "Postingan siap; lanjut komentar";
  if (step?.sourceStatus === "partial") return "Dataset parsial; engine melengkapi";
  if (step?.sourceStatus === "collecting") return "Dataset-first dan scraping postingan";
  if (step?.sourceStatus === "failed") return "Sumber gagal; dapat dijalankan ulang";
  return "Menunggu proses";
}

function issueEta(progress: number) {
  if (progress >= 100) return "Selesai";
  if (progress >= 88) return "1–2 menit";
  if (progress >= 64) return "2–4 menit";
  if (progress >= 40) return "4–10 menit";
  return "5–20 menit, mengikuti antrean platform";
}

function DateTimeInput({
  label,
  date,
  time,
  min,
  max,
  onDate,
  onTime,
}: {
  label: string;
  date: string;
  time: string;
  min?: string;
  max?: string;
  onDate: (value: string) => void;
  onTime: (value: string) => void;
}) {
  return (
    <div>
      <p className="mb-1 text-[11px] font-semibold uppercase text-muted-foreground">{label}</p>
      <div className="flex gap-2">
        <Input
          type="date"
          value={date}
          min={min}
          max={max}
          onChange={(event) => onDate(event.target.value)}
          className="w-40"
        />
        <Input
          type="time"
          value={time}
          onChange={(event) => onTime(event.target.value)}
          className="w-28"
        />
      </div>
    </div>
  );
}

function presetDates(days: number) {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - (days - 1));
  return { from: localDate(from), to: localDate(to) };
}

function localDate(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function localTime(value: Date) {
  return `${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`;
}

function localDateTime(date: string, time: string) {
  return new Date(`${date}T${time}:00`).toISOString();
}
