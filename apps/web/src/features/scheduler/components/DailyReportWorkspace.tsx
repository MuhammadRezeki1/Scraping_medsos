"use client";

import {
  AlertTriangle,
  BrainCircuit,
  Clock3,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Heart,
  Instagram,
  MessageCircle,
  Music2,
  Newspaper,
  Search,
  Share2,
  Sparkles,
  Twitter,
  UserRound,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { PostThumbnail } from "../../../components/intelligence/PostThumbnail";
import { Badge } from "../../../components/ui/badge";
import { Button, buttonVariants } from "../../../components/ui/button";
import { cn } from "../../../lib/utils";
import { Input } from "../../../components/ui/input";
import { Pagination } from "../../../components/ui/pagination";
import { PostCollectionIntelligence } from "../../../components/intelligence/PostCollectionIntelligence";
import { copyText } from "../../report/utils/executive-brief";
import type { SchedulerExecutionDetail } from "../types/scheduler.types";
import {
  buildSchedulerWhatsAppBrief,
  saveSchedulerExecutivePdf,
} from "../utils/scheduler-report-export";

type DailySource = NonNullable<SchedulerExecutionDetail["dailyReport"]>["sources"][number];
type PlatformFilter = "all" | "instagram" | "tiktok" | "twitter" | "news";
type SubjectFilter = "all" | string;
type PeriodFilter = "7d" | "14d" | "30d" | "all";
type SortField = "likesCount" | "commentsCount" | "viewsCount" | "sharesCount";

const PLATFORM_ORDER: PlatformFilter[] = ["all", "instagram", "tiktok", "twitter", "news"];
const PLATFORM_META = {
  all: { label: "Semua", icon: MessageCircle, accent: "text-primary" },
  instagram: { label: "Instagram", icon: Instagram, accent: "text-pink-400" },
  tiktok: { label: "TikTok", icon: Music2, accent: "text-cyan-400" },
  twitter: { label: "X / Twitter", icon: Twitter, accent: "text-sky-400" },
  news: { label: "News", icon: Newspaper, accent: "text-amber-400" },
} as const;

export function DailyReportWorkspace({
  detail,
  schedulerId,
  executionId,
}: {
  detail: SchedulerExecutionDetail;
  schedulerId: string;
  executionId: string;
}) {
  const report = detail.dailyReport;
  const totalDurationMs = report?.processingMetrics.totalDurationMs ?? detail.durationMs;
  const [platform, setPlatform] = useState<PlatformFilter>("all");
  const [subject, setSubject] = useState<SubjectFilter>("all");
  const [period, setPeriod] = useState<PeriodFilter>("30d");
  const [query, setQuery] = useState("");
  const [fromTime, setFromTime] = useState("00:00");
  const [toTime, setToTime] = useState("23:59");
  const [sortFields, setSortFields] = useState<SortField[]>(["likesCount"]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const [copied, setCopied] = useState(false);

  const sources = useMemo(() => (report?.sources ?? []).map(normalizeSource), [report?.sources]);
  const subjects = useMemo(() => {
    const configured = uniqueLabels(report?.queries ?? []);
    return [
      {
        key: "all",
        label: configured.length > 1 ? "Semua Keyword" : "Semua Postingan",
        description: configured.join(" dan ") || "Seluruh hasil schedule",
        icon: UsersRound,
      },
      ...configured.map((label) => ({
        key: normalizeSubject(label),
        label,
        description: `Postingan keyword ${label}`,
        icon: UserRound,
      })),
    ];
  }, [report?.queries]);
  const configuredSubjectKeys = useMemo(
    () => subjects.filter(({ key }) => key !== "all").map(({ key }) => key),
    [subjects],
  );
  const range = useMemo(() => periodRange(period), [period]);
  const subjectSources = useMemo(() => {
    if (subject !== "all" || configuredSubjectKeys.length <= 1) {
      return sources
        .filter((source) => sourceMatchesSubject(source, subject))
        .map((source) => ({ ...source, coverageSubject: subject }));
    }
    // "Semua Keyword" is additive keyword coverage, not a unique-URL count.
    // A post matching two keywords is represented once in each keyword slot.
    return configuredSubjectKeys.flatMap((key) =>
      sources
        .filter((source) => sourceMatchesSubject(source, key))
        .map((source) => ({ ...source, coverageSubject: key })),
    );
  }, [configuredSubjectKeys, sources, subject]);
  const counts = useMemo(
    () =>
      Object.fromEntries(
        PLATFORM_ORDER.map((key) => [
          key,
          key === "all"
            ? subjectSources.length
            : subjectSources.filter((source) => source.platform === key).length,
        ]),
      ) as Record<PlatformFilter, number>,
    [subjectSources],
  );
  const subjectCounts = useMemo(
    () =>
      Object.fromEntries(
        subjects.map(({ key }) => [
          key,
          key === "all"
            ? configuredSubjectKeys.reduce(
                (total, subjectKey) =>
                  total +
                  sources.filter((source) => sourceMatchesSubject(source, subjectKey)).length,
                0,
              )
            : sources.filter((source) => sourceMatchesSubject(source, key)).length,
        ]),
      ),
    [configuredSubjectKeys, sources, subjects],
  );
  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return subjectSources
      .filter((source) => platform === "all" || source.platform === platform)
      .filter((source) => {
        if (!normalizedQuery) return true;
        return `${source.author} ${source.caption} ${source.query} ${source.matchedQueries.join(" ")}`
          .toLocaleLowerCase()
          .includes(normalizedQuery);
      })
      .filter((source) => inRange(source.postedAt, range.from, range.to, fromTime, toTime))
      .sort((left, right) => {
        for (const field of sortFields) {
          const difference = right[field] - left[field];
          if (difference !== 0) return difference;
        }
        return Date.parse(right.postedAt || "") - Date.parse(left.postedAt || "");
      });
  }, [fromTime, platform, query, range.from, range.to, sortFields, subjectSources, toTime]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const changeFilter = (callback: () => void) => {
    callback();
    setPage(1);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h5 className="text-base font-bold text-foreground">Dataset Pantau Harian</h5>
          <p className="mt-1 text-xs text-muted-foreground">
            Postingan hasil eksekusi terpilih sesuai filter schedule, lengkap dengan komentar
            teratas.
          </p>
        </div>
        {report ? (
          <div className="flex flex-wrap items-center gap-2">
            {totalDurationMs !== null ? (
              <Badge variant="outline">Scrape → laporan: {formatDuration(totalDurationMs)}</Badge>
            ) : null}
            {report.executiveSummary || report.summary ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-2"
                  onClick={() => saveSchedulerExecutivePdf(report)}
                >
                  <Download className="h-4 w-4" />
                  Simpan PDF
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-2"
                  onClick={async () => {
                    await copyText(
                      buildSchedulerWhatsAppBrief(report, {
                        schedulerId,
                        executionId,
                        origin: window.location.origin,
                      }),
                    );
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 2_000);
                  }}
                >
                  <Copy className="h-4 w-4" />
                  {copied ? "Tersalin" : "Copy WA"}
                </Button>
              </>
            ) : null}
            <Link
              href={`/schedulers/${schedulerId}/analysis?execution=${executionId}`}
              className={cn(buttonVariants({ size: "sm" }), "gap-2")}
            >
              <Sparkles className="h-4 w-4" />
              Buka Laporan Analisis
            </Link>
          </div>
        ) : null}
      </div>

      {isPartialExecution(detail) ? (
        <aside className="flex gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
          <div>
            <p className="font-semibold text-foreground">Selesai Sebagian (Partial Success)</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Laporan berhasil dibuat dari data yang terkumpul, tetapi satu atau lebih platform atau
              keyword belum memenuhi target cakupan. Ini bukan gagal total; seluruh data yang
              berhasil diperoleh tetap ditampilkan di bawah.
            </p>
            {detail.errorMessage ? (
              <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                Catatan: {detail.errorMessage.replace(/^Partial Success:\s*/i, "")}
              </p>
            ) : null}
          </div>
        </aside>
      ) : null}

      {subjects.length > 2 ? (
        <section aria-label="Filter postingan berdasarkan keyword" className="space-y-2">
          <div>
            <p className="text-xs font-semibold text-foreground">
              Pisahkan postingan berdasarkan keyword
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Jumlah platform dan card postingan ikut berubah sesuai keyword yang dipilih.
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Semua Keyword menjumlahkan alokasi tiap keyword; satu posting yang cocok ke beberapa
              keyword dihitung pada setiap alokasinya.
            </p>
          </div>
          <div
            className="grid gap-2 sm:grid-cols-3"
            role="tablist"
            aria-label="Keyword yang dipantau"
          >
            {subjects.map((meta) => {
              const key = meta.key;
              const Icon = meta.icon;
              const active = subject === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => changeFilter(() => setSubject(key))}
                  className={`flex items-center gap-3 rounded-md border px-4 py-3 text-left transition ${
                    active
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border bg-card text-muted-foreground hover:bg-muted/30"
                  }`}
                >
                  <Icon className={`h-5 w-5 ${active ? "text-primary" : ""}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{meta.label}</span>
                    <span className="block truncate text-[11px]">{meta.description}</span>
                  </span>
                  <span className="font-mono text-lg font-bold tabular-nums">
                    {subjectCounts[key] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {PLATFORM_ORDER.map((key) => {
          const meta = PLATFORM_META[key];
          const Icon = meta.icon;
          return (
            <button
              key={key}
              type="button"
              onClick={() => changeFilter(() => setPlatform(key))}
              className={`flex min-h-20 items-center gap-3 rounded-md border p-4 text-left transition ${
                platform === key
                  ? "border-primary bg-primary/5"
                  : "border-border bg-card hover:bg-muted/30"
              }`}
            >
              <Icon className={`h-6 w-6 ${meta.accent}`} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">
                  {key === "all" ? "Lihat Semua Postingan" : meta.label}
                </span>
                <span className="text-xs text-muted-foreground">
                  {key === "all" ? "Lintas seluruh platform" : "Hasil sesuai filter"}
                </span>
              </span>
              <span className="font-mono text-2xl font-bold tabular-nums">{counts[key]}</span>
            </button>
          );
        })}
      </div>

      <section className="space-y-4 border-y border-border py-4">
        <div className="grid gap-3 xl:grid-cols-[auto_minmax(260px,1fr)_10rem_10rem] xl:items-end">
          <div>
            <p className="mb-2 text-[11px] font-semibold uppercase text-muted-foreground">
              Periode
            </p>
            <div className="flex rounded-md border border-border p-1">
              {(["7d", "14d", "30d", "all"] as const).map((key) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={period === key ? "default" : "ghost"}
                  onClick={() => changeFilter(() => setPeriod(key))}
                >
                  {key === "all" ? "Semua" : key.replace("d", " hari")}
                </Button>
              ))}
            </div>
          </div>
          <label>
            <span className="mb-2 block text-[11px] font-semibold uppercase text-muted-foreground">
              Cari postingan
            </span>
            <span className="relative block">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => changeFilter(() => setQuery(event.target.value))}
                placeholder="Caption, akun, atau keyword"
                className="pl-9"
              />
            </span>
          </label>
          <label>
            <span className="mb-2 block text-[11px] font-semibold uppercase text-muted-foreground">
              Jam mulai
            </span>
            <Input
              type="time"
              value={fromTime}
              onChange={(event) => setFromTime(event.target.value)}
            />
          </label>
          <label>
            <span className="mb-2 block text-[11px] font-semibold uppercase text-muted-foreground">
              Jam selesai
            </span>
            <Input type="time" value={toTime} onChange={(event) => setToTime(event.target.value)} />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-2 text-xs font-semibold text-muted-foreground">
            Urutkan terbanyak:
          </span>
          {(
            [
              ["likesCount", "Likes"],
              ["commentsCount", "Komentar"],
              ["viewsCount", "Views"],
              ["sharesCount", "Share"],
            ] as const
          ).map(([field, label]) => {
            const active = sortFields.includes(field);
            return (
              <Button
                key={field}
                type="button"
                size="sm"
                variant={active ? "default" : "outline"}
                onClick={() =>
                  changeFilter(() =>
                    setSortFields((current) =>
                      current.includes(field)
                        ? current.filter((item) => item !== field)
                        : [...current, field],
                    ),
                  )
                }
              >
                {label} {active ? sortFields.indexOf(field) + 1 : ""}
              </Button>
            );
          })}
          <Badge variant="outline" className="ml-auto">
            {filtered.length} posting
          </Badge>
        </div>
      </section>

      <PostCollectionIntelligence
        title="Intelligence Graph Schedule"
        posts={sources.map(sourceIntelligenceData)}
      />

      {pageItems.length > 0 ? (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {pageItems.map((source) => (
            <DailySourceCard
              key={`${source.coverageSubject}-${source.platform}-${source.url}`}
              source={source}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-md border border-dashed border-border p-10 text-center">
          <Newspaper className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-sm font-semibold">Belum ada postingan untuk filter ini</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Ubah tab tokoh, platform, periode, atau kata pencarian.
          </p>
        </div>
      )}

      <Pagination
        page={currentPage}
        totalPages={totalPages}
        totalItems={filtered.length}
        itemLabel="postingan"
        pageSize={pageSize}
        pageSizeOptions={[6, 12, 24, 48]}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setPage(1);
        }}
        onPageChange={setPage}
        label="Pagination posting pantau harian"
      />
    </div>
  );
}

function DailySourceCard({ source }: { source: ReturnType<typeof normalizeSource> }) {
  const meta = PLATFORM_META[source.platform];
  const Icon = meta.icon;
  return (
    <article className="overflow-hidden rounded-md border border-border bg-card">
      <PostThumbnail
        platform={source.platform}
        thumbnailUrl={source.imageUrl}
        sourceUrl={source.url}
        alt={`Thumbnail ${source.author || meta.label}`}
        fallbackText={source.caption}
      />
      <div className="space-y-3 p-4">
        <div className="flex items-center gap-2">
          <Icon className={`h-5 w-5 ${meta.accent}`} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{source.author || meta.label}</p>
            <p className="truncate text-[11px] text-muted-foreground">
              Keyword: {source.matchedQueries.join(", ") || source.query}
            </p>
          </div>
          <Badge variant="outline">{meta.label}</Badge>
        </div>
        <p className="line-clamp-5 min-h-20 text-sm leading-5 text-foreground">
          {source.caption || "Caption tidak tersedia."}
        </p>
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Clock3 className="h-3.5 w-3.5" />
          {formatDate(source.postedAt)}
        </p>
        <div className="grid grid-cols-4 gap-2 border-y border-border py-3 text-center text-[11px] text-muted-foreground">
          <Metric icon={Heart} value={source.likesCount} label="Likes" />
          <Metric icon={MessageCircle} value={source.commentsCount} label="Komentar" />
          <Metric icon={Eye} value={source.viewsCount} label="Views" />
          <Metric icon={Share2} value={source.sharesCount} label="Share" />
        </div>
        {source.topComments.length > 0 ? (
          <div>
            <p className="mb-2 text-xs font-semibold">10 komentar dengan like terbanyak</p>
            <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
              {source.topComments.slice(0, 10).map((comment, index) => (
                <div
                  key={`${comment.author}-${index}`}
                  className="rounded-md border border-border p-2"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="truncate font-semibold">
                      @{comment.author.replace(/^@/, "")}
                    </span>
                    <span className="shrink-0 text-muted-foreground">{comment.likes} likes</span>
                  </div>
                  <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">{comment.text}</p>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Komentar teratas belum tersedia.</p>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          {source.datasetPostId ? (
            <Link
              href={`/dataset-center/${encodeURIComponent(source.datasetPostId)}`}
              className={cn(buttonVariants({ size: "sm" }), "gap-2")}
            >
              <BrainCircuit className="h-4 w-4" />
              Detail & Analisis
            </Link>
          ) : (
            <span
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "cursor-not-allowed gap-2 opacity-60",
              )}
              title="Posting sedang disinkronkan ke Dataset Center"
            >
              <BrainCircuit className="h-4 w-4" />
              Sinkronisasi
            </span>
          )}
          <a
            href={source.url}
            target="_blank"
            rel="noreferrer"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-2")}
          >
            <ExternalLink className="h-4 w-4" />
            Posting asli
          </a>
        </div>
      </div>
    </article>
  );
}

function sourceIntelligenceData(source: ReturnType<typeof normalizeSource>) {
  return {
    id: source.datasetPostId || `${source.platform}-${source.url}`,
    platform: source.platform,
    author: source.author || PLATFORM_META[source.platform].label,
    caption: source.caption,
    url: source.url,
    postedAt: source.postedAt,
    topic: source.query,
    keywords: source.matchedQueries,
    engagement: {
      likes: source.likesCount,
      comments: source.commentsCount,
      views: source.viewsCount,
      shares: source.sharesCount,
    },
  };
}

function Metric({
  icon: Icon,
  value,
  label,
}: {
  icon: typeof Heart;
  value: number;
  label: string;
}) {
  return (
    <span title={`${label}: ${value.toLocaleString("id-ID")}`}>
      <Icon className="mx-auto mb-1 h-3.5 w-3.5" />
      <span className="block font-mono font-semibold tabular-nums text-foreground">
        {compact(value)}
      </span>
      <span className="mt-0.5 block text-[10px]">{label}</span>
    </span>
  );
}

function normalizeSource(source: DailySource) {
  const platform = normalizePlatform(source.platform);
  const embedded = embeddedEngagement(source.caption || "");
  const likesCount = numericMetric(source.likesCount);
  const viewsCount = numericMetric(source.viewsCount);
  const commentsCount = numericMetric(source.commentsCount);
  const sharesCount = numericMetric(source.sharesCount);
  return {
    ...source,
    platform,
    postedAt: source.postedAt || "",
    caption: embedded.caption,
    likesCount: likesCount || embedded.likesCount,
    viewsCount: viewsCount || embedded.viewsCount,
    commentsCount: commentsCount || embedded.commentsCount,
    sharesCount: sharesCount || embedded.sharesCount,
    matchedQueries: Array.isArray(source.matchedQueries)
      ? source.matchedQueries.map(String).filter(Boolean)
      : source.query
        ? source.query
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean)
        : [],
    topComments: Array.isArray(source.topComments) ? source.topComments : [],
  };
}

function sourceMatchesSubject(source: ReturnType<typeof normalizeSource>, subject: SubjectFilter) {
  if (subject === "all") return true;
  return [...source.matchedQueries, ...source.query.split(",")]
    .map(normalizeSubject)
    .some((candidate) => candidate === subject);
}

function uniqueLabels(values: string[]): string[] {
  const unique = new Map<string, string>();
  for (const value of values) {
    const clean = String(value).replace(/^#+/, "").replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const key = normalizeSubject(clean);
    if (!unique.has(key)) unique.set(key, clean);
  }
  return [...unique.values()];
}

function normalizeSubject(value: string): string {
  return value
    .toLocaleLowerCase("id-ID")
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function embeddedEngagement(value: string) {
  const empty = {
    caption: value,
    likesCount: 0,
    commentsCount: 0,
    viewsCount: 0,
    sharesCount: 0,
  };
  const prefix = value.match(/^\s*(.{1,160}?)\s*[–—-]\s*(.+)$/s);
  if (!prefix) return empty;
  const metricPrefix = prefix[1] ?? "";
  const caption = prefix[2] ?? value;

  const metricPattern =
    /([\d.,]+\s*(?:k|m|b|rb|ribu|jt|juta|miliar)?)\s*(likes?|suka|comments?|komentar|views?|tayangan|shares?|bagikan)\b/gi;
  const metrics = {
    likesCount: 0,
    commentsCount: 0,
    viewsCount: 0,
    sharesCount: 0,
  };
  let matches = 0;
  for (const match of metricPrefix.matchAll(metricPattern)) {
    const amount = numericMetric(match[1]);
    const label = (match[2] ?? "").toLocaleLowerCase();
    if (/like|suka/.test(label)) metrics.likesCount = amount;
    else if (/comment|komentar/.test(label)) metrics.commentsCount = amount;
    else if (/view|tayangan/.test(label)) metrics.viewsCount = amount;
    else if (/share|bagikan/.test(label)) metrics.sharesCount = amount;
    matches += 1;
  }
  if (matches === 0) return empty;
  let cleanCaption = caption.trim();
  cleanCaption = cleanCaption.match(/^[\w.]+\s+on\s+[^:]+:\s*(.+)$/is)?.[1]?.trim() ?? cleanCaption;
  if (
    cleanCaption.length >= 2 &&
    cleanCaption[0] === cleanCaption[cleanCaption.length - 1] &&
    (cleanCaption[0] === '"' || cleanCaption[0] === "'")
  ) {
    cleanCaption = cleanCaption.slice(1, -1).trim();
  }
  return { caption: cleanCaption, ...metrics };
}

function numericMetric(value: unknown) {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : 0;
  if (typeof value !== "string") return 0;
  const normalized = value.trim().toLocaleLowerCase().replace(/\s+/g, "");
  const suffix = normalized.match(/(miliar|juta|ribu|rb|jt|[kmb])$/)?.[1] ?? "";
  const multiplier = ["k", "rb", "ribu"].includes(suffix)
    ? 1_000
    : ["m", "jt", "juta"].includes(suffix)
      ? 1_000_000
      : ["b", "miliar"].includes(suffix)
        ? 1_000_000_000
        : 1;
  let digits = suffix ? normalized.slice(0, -suffix.length) : normalized;
  if (multiplier > 1) {
    digits = digits.replace(",", ".").replace(/\.(?=.*\.)/g, "");
  } else {
    digits = digits.replace(/[.,](?=\d{3}(?:\D|$))/g, "").replace(",", ".");
  }
  const parsed = Number(digits) * multiplier;
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

function normalizePlatform(value: string): Exclude<PlatformFilter, "all"> {
  const normalized = value.toLocaleLowerCase();
  if (normalized.includes("insta")) return "instagram";
  if (normalized.includes("tik")) return "tiktok";
  if (normalized.includes("twit") || normalized === "x") return "twitter";
  return "news";
}

function isPartialExecution(detail: SchedulerExecutionDetail) {
  return (
    detail.validationStatus === "PARTIAL" || detail.status.toLocaleUpperCase().includes("PARTIAL")
  );
}

function periodRange(period: PeriodFilter) {
  if (period === "all") return { from: null as Date | null, to: null as Date | null };
  const days = Number(period.replace("d", ""));
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - Math.max(0, days - 1));
  from.setHours(0, 0, 0, 0);
  return { from, to };
}

function inRange(
  value: string,
  from: Date | null,
  to: Date | null,
  fromTime: string,
  toTime: string,
) {
  if (!value) return true;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return true;
  if (from && date < from) return false;
  if (to && date > to) return false;
  const minutes = date.getHours() * 60 + date.getMinutes();
  return minutes >= parseMinutes(fromTime) && minutes <= parseMinutes(toTime);
}

function parseMinutes(value: string) {
  const [hours = "0", minutes = "0"] = value.split(":");
  return Number(hours) * 60 + Number(minutes);
}

function compact(value: number) {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}

function formatDuration(milliseconds: number) {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes > 0 ? `${minutes} menit ${rest} detik` : `${rest} detik`;
}

function formatDate(value: string) {
  if (!value) return "Waktu publikasi tidak tersedia";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Waktu publikasi tidak tersedia";
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(date);
}
