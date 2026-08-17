"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import {
  BadgeDollarSign,
  BrainCircuit,
  BookOpen,
  Clock3,
  ChevronRight,
  ExternalLink,
  Eye,
  Filter,
  Gavel,
  Globe2,
  Heart,
  Instagram,
  Landmark,
  LoaderCircle,
  MessageCircle,
  MessagesSquare,
  Music2,
  Newspaper,
  Palette,
  Radar,
  Search,
  Shield,
  TreePine,
  Users,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "../../../components/common/PageHeader";
import { PostCollectionIntelligence } from "../../../components/intelligence/PostCollectionIntelligence";
import { PostThumbnail } from "../../../components/intelligence/PostThumbnail";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Pagination } from "../../../components/ui/pagination";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { datasetService } from "../../../features/dataset/services/dataset.service";
import { PublicOpinionView } from "../../../features/dataset/components/PublicOpinionView";
import type { DatasetPlatform, DatasetPost } from "../../../features/dataset/types/dataset.types";
import { formatViewMetric, viewMetricTitle } from "../../../features/dataset/utils/engagement";
import { useWorkspaceStore } from "../../../stores/workspace.store";

const CATEGORIES = [
  { key: "Politik", label: "Politik", icon: Landmark },
  { key: "Ekonomi", label: "Ekonomi", icon: BadgeDollarSign },
  { key: "Sosial", label: "Sosial", icon: Users },
  { key: "Budaya", label: "Budaya", icon: Palette },
  { key: "Hankam", label: "Hankam", icon: Shield },
  { key: "Hukum", label: "Hukum", icon: Gavel },
  { key: "Lingkungan", label: "Lingkungan", icon: TreePine },
  { key: "Internasional", label: "Internasional", icon: Globe2 },
] as const;

const PLATFORM_TABS = [
  { key: "" as const, label: "Semua", icon: MessagesSquare },
  { key: "instagram" as const, label: "Instagram", icon: Instagram },
  { key: "tiktok" as const, label: "TikTok", icon: Music2 },
  { key: "twitter" as const, label: "X", icon: MessageCircle },
  { key: "news" as const, label: "News", icon: Newspaper },
];

export default function IpoleksosbudhankamPage() {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const router = useRouter();
  const requestedView = useSearchParams().get("view");
  const defaults = presetDates(30);
  const [category, setCategory] = useState("Politik");
  const [platform, setPlatform] = useState<DatasetPlatform | "">("");
  const [search, setSearch] = useState("");
  const [range, setRange] = useState<"all" | "7d" | "14d" | "30d" | "custom">("30d");
  const [fromDate, setFromDate] = useState(defaults.from);
  const [toDate, setToDate] = useState(defaults.to);
  const [fromTime, setFromTime] = useState("00:00");
  const [toTime, setToTime] = useState("23:59");
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState<Array<"likes" | "comments" | "views" | "shares">>(["likes"]);

  const topics = useQuery({
    queryKey: ["dataset", workspaceId, "topics"],
    queryFn: datasetService.topics,
    enabled: Boolean(workspaceId),
  });
  const posts = useQuery({
    queryKey: [
      "dataset",
      workspaceId,
      "ipolek",
      category,
      platform,
      search,
      range,
      fromDate,
      toDate,
      fromTime,
      toTime,
      sortBy,
      page,
    ],
    queryFn: () =>
      datasetService.posts({
        category,
        ...(platform ? { platform } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
        ...(sortBy.length > 0 ? { sortBy: sortBy.join(",") } : {}),
        ...(range === "custom"
          ? {
              from: localDateTime(fromDate, fromTime),
              to: localDateTime(toDate, toTime),
            }
          : { range }),
        page,
        limit: 12,
      }),
    enabled: Boolean(workspaceId),
  });
  const openIssueMonitoring = () => {
    const params = new URLSearchParams({
      keyword: search.trim() || category,
      range: range === "custom" ? "30d" : range,
      sortBy: sortBy.join(","),
    });
    if (platform) params.set("platform", platform);
    if (range === "custom") {
      params.set("from", localDateTime(fromDate, fromTime));
      params.set("to", localDateTime(toDate, toTime));
    }
    router.push(`/issue-monitoring?${params.toString()}`);
  };
  const periodAnalysis = useMutation({
    mutationFn: () =>
      datasetService.createAnalysis({
        title: `Analisis ${category} - ${periodLabel(range, fromDate, toDate)}`,
        filter: {
          kind: "period",
          source: "ipoleksosbudhankam",
          category,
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
    onSuccess: (analysis) => router.push(`/issue-monitoring/${analysis.id}`),
  });

  const topicCount = (categoryName: string) =>
    (topics.data?.items ?? [])
      .filter((topic) => topic.category === categoryName)
      .reduce((total, topic) => total + topic._count.posts, 0);
  const totalPages = posts.data ? Math.max(1, Math.ceil(posts.data.total / posts.data.limit)) : 1;

  if (requestedView === "public-opinion" || requestedView === "sentiment-timeline") {
    const timeline = requestedView === "sentiment-timeline";
    return (
      <PermissionGuard module="ipoleksosbudhankam">
        <PageHeader
          title={timeline ? "Sentiment Timeline" : "Public Opinion"}
          description={
            timeline
              ? "Urutan waktu komentar dan sentimen yang sudah dihasilkan dari seluruh platform."
              : "Komentar lintas Instagram, TikTok, X, dan News dari Dataset Center."
          }
        />
        <PublicOpinionView timeline={timeline} />
      </PermissionGuard>
    );
  }

  return (
    <PermissionGuard module="ipoleksosbudhankam">
      <PageHeader
        title="Topik Isu"
        description="Korpus media resmi yang sudah tersimpan, dipetakan menurut bidang pembahasan."
      />

      <div className="space-y-5">
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {CATEGORIES.map((item) => {
            const Icon = item.icon;
            const active = category === item.key;
            return (
              <button
                key={item.key}
                onClick={() => {
                  setCategory(item.key);
                  setPage(1);
                }}
                className={`flex items-center gap-3 rounded-md border p-4 text-left ${
                  active
                    ? "border-primary bg-primary/10"
                    : "border-border bg-card hover:bg-accent/40"
                }`}
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{item.label}</span>
                  <span className="block text-xs text-muted-foreground">
                    {topicCount(item.key).toLocaleString("id-ID")} post terpetakan
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>
            );
          })}
        </section>

        <section className="space-y-4 border-y border-border py-4">
          <div className="flex flex-wrap gap-2">
            {PLATFORM_TABS.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.key || "all"}
                  onClick={() => {
                    setPlatform(tab.key);
                    setPage(1);
                  }}
                  className={`flex h-9 items-center gap-2 rounded-md border px-3 text-xs font-semibold ${
                    platform === tab.key
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:bg-accent"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-end gap-3">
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
                    range === value ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                  }`}
                >
                  {value === "all" ? "Semua" : value.replace("d", " hari")}
                </button>
              ))}
            </div>
            <DateTimeField
              label="Mulai"
              date={fromDate}
              time={fromTime}
              max={toDate}
              onDate={(value) => {
                setFromDate(value);
                setRange("custom");
                setPage(1);
              }}
              onTime={(value) => {
                setFromTime(value);
                setRange("custom");
                setPage(1);
              }}
            />
            <DateTimeField
              label="Selesai"
              date={toDate}
              time={toTime}
              min={fromDate}
              onDate={(value) => {
                setToDate(value);
                setRange("custom");
                setPage(1);
              }}
              onTime={(value) => {
                setToTime(value);
                setRange("custom");
                setPage(1);
              }}
            />
          </div>

          <div className="grid gap-3 md:grid-cols-[1fr_auto_auto]">
            <label className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                placeholder={`Cari issue dalam bidang ${category}`}
                className="pl-9"
              />
            </label>
            <Button onClick={openIssueMonitoring}>
              <Radar className="mr-2 h-4 w-4" />
              Ke Search Issue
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
            <span className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <Filter className="h-4 w-4" />
              Urutkan engagement terbanyak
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
                    onChange={() => {
                      setSortBy((current) =>
                        current.includes(typedMetric)
                          ? current.filter((item) => item !== typedMetric)
                          : [...current, typedMetric],
                      );
                      setPage(1);
                    }}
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
        </section>

        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Dataset {category}</h2>
            <p className="text-xs text-muted-foreground">
              {posts.data?.total.toLocaleString("id-ID") ?? 0} hasil dari media terverifikasi
            </p>
          </div>
          <BookOpen className="h-5 w-5 text-primary" />
        </div>

        {posts.isLoading ? (
          <div className="py-16 text-center text-sm text-muted-foreground">Memuat dataset...</div>
        ) : posts.data?.items.length ? (
          <div className="space-y-4">
            <PostCollectionIntelligence
              title="Intelligence Graph Gabungan Topik Isu"
              posts={posts.data.items.map(datasetPostIntelligenceData)}
            />
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {posts.data.items.map((post) => (
                <PostCard key={post.id} post={post} />
              ))}
            </div>
          </div>
        ) : (
          <div className="border border-dashed border-border py-16 text-center text-sm text-muted-foreground">
            Belum ada data pada kombinasi filter ini.
          </div>
        )}

        {posts.data && posts.data.total > posts.data.limit && (
          <div className="border-t border-border pt-4">
            <Pagination
              page={page}
              totalPages={totalPages}
              totalItems={posts.data.total}
              itemLabel="post"
              disabled={posts.isFetching}
              onPageChange={setPage}
              label={`Pagination dataset ${category}`}
            />
          </div>
        )}
      </div>
    </PermissionGuard>
  );
}

function DateTimeField({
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

function PostCard({ post }: { post: DatasetPost }) {
  const Icon =
    post.platform === "instagram"
      ? Instagram
      : post.platform === "tiktok"
        ? Music2
        : post.platform === "twitter"
          ? MessageCircle
          : Newspaper;
  return (
    <article className="overflow-hidden rounded-md border border-border bg-card">
      <PostThumbnail
        platform={post.platform}
        thumbnailUrl={post.thumbnailUrl}
        sourceUrl={post.sourceUrl}
        alt={`Thumbnail ${post.authorDisplayName || post.authorUsername || post.platform}`}
        fallbackText={post.text}
      />
      <div className="space-y-3 p-4">
        <div className="flex items-center gap-2">
          <a
            href={post.authorProfileUrl ?? undefined}
            target={post.authorProfileUrl ? "_blank" : undefined}
            rel={post.authorProfileUrl ? "noreferrer" : undefined}
            className="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-[10px] font-bold uppercase"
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
          <Icon className="h-4 w-4 text-primary" />
        </div>
        <p className="line-clamp-5 min-h-20 text-sm leading-5">{post.text}</p>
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
        </div>
        <div className="flex gap-2">
          <Link
            href={`/dataset-center/${post.id}?source=ipoleksosbudhankam`}
            className="flex h-8 flex-1 items-center justify-center rounded-md border border-input text-xs font-semibold hover:bg-accent"
          >
            Detail
          </Link>
          {post.sourceUrl && (
            <a
              href={post.sourceUrl}
              target="_blank"
              rel="noreferrer"
              title="Buka sumber asli"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-input hover:bg-accent"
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

function compact(value: number) {
  return new Intl.NumberFormat("id-ID", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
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
