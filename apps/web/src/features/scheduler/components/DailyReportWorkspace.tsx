"use client";

import {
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
import type {
  SchedulerDailyReport,
  SchedulerDisplayFilter,
  SchedulerExecutionDetail,
} from "../types/scheduler.types";
import {
  buildSchedulerWhatsAppBrief,
  saveSchedulerExecutivePdf,
} from "../utils/scheduler-report-export";

type DailySource = NonNullable<SchedulerExecutionDetail["dailyReport"]>["sources"][number];
type PlatformFilter = "all" | "instagram" | "tiktok" | "twitter" | "news";
type SocialCommentLimits = Partial<Record<"instagram" | "tiktok" | "twitter", number>>;
type SubjectFilter = "all" | string;
type PeriodFilter = "7d" | "14d" | "30d" | "all";
type SortField = "engagementCount" | "likesCount" | "commentsCount" | "viewsCount" | "sharesCount";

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
  selectedReport,
  configuredQuery,
  queryMode,
  preloadedSources,
  maxPostsPerPlatform = 50,
  topCommentsLimit = 10,
  commentLimits,
  displayFilters,
  scheduleDateFrom,
  scheduleDateTo,
  scheduleLookbackDays,
  scheduleDateRangeMode,
}: {
  detail: SchedulerExecutionDetail;
  schedulerId: string;
  executionId: string;
  selectedReport?: SchedulerDailyReport;
  configuredQuery?: string;
  queryMode?: "single" | "all_terms" | "separate";
  preloadedSources?: SchedulerExecutionDetail["liveSources"];
  maxPostsPerPlatform?: number | undefined;
  topCommentsLimit?: number | undefined;
  commentLimits?: SocialCommentLimits;
  displayFilters?: Partial<Record<string, SchedulerDisplayFilter>>;
  scheduleDateFrom?: string;
  scheduleDateTo?: string;
  scheduleLookbackDays?: number;
  scheduleDateRangeMode?: "rolling" | "custom";
}) {
  const displayedTopCommentsLimit = Math.min(
    100,
    Math.max(1, Math.trunc(Number(topCommentsLimit) || 10)),
  );
  const report = selectedReport ?? detail.dailyReport;
  const executionStatus = String(detail.status ?? "").toLocaleLowerCase();
  const executionActive = ["created", "queued", "waiting", "running", "retry", "retrying"].includes(
    executionStatus,
  );
  const effectiveDateFrom =
    detail.selectionWindow?.dateFrom ?? (executionActive ? scheduleDateFrom : undefined);
  const effectiveDateTo =
    detail.selectionWindow?.dateTo ?? (executionActive ? scheduleDateTo : undefined);
  const effectiveLookbackDays =
    detail.selectionWindow?.lookbackDays ?? (executionActive ? scheduleLookbackDays : undefined);
  const effectiveDateRangeMode =
    detail.selectionWindow?.dateRangeMode ?? (executionActive ? scheduleDateRangeMode : undefined);
  const totalDurationMs = report?.processingMetrics.totalDurationMs ?? detail.durationMs;
  const scrapeStatusLabel = ["created", "queued", "waiting"].includes(executionStatus)
    ? "Menunggu scrape · menampilkan data awal Dataset Center"
    : ["running", "retry", "retrying"].includes(executionStatus)
      ? "Pipeline berjalan · scrape, komentar, dan AI diproses otomatis"
      : executionStatus === "failed"
        ? "Pipeline gagal sebelum laporan AI selesai"
        : "Laporan AI tidak tersedia pada eksekusi lama ini";
  const [platform, setPlatform] = useState<PlatformFilter>("all");
  const [subject, setSubject] = useState<SubjectFilter>("all");
  const [period, setPeriod] = useState<PeriodFilter>(() =>
    !report && effectiveDateRangeMode !== "custom" && effectiveLookbackDays
      ? (`${effectiveLookbackDays}d` as PeriodFilter)
      : "all",
  );
  const [query, setQuery] = useState("");
  const [fromTime, setFromTime] = useState("00:00");
  const [toTime, setToTime] = useState("23:59");
  const [sortFields, setSortFields] = useState<SortField[]>(["engagementCount"]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const [copied, setCopied] = useState(false);
  const scheduleBounds = useMemo(
    () => configuredDateBounds(effectiveDateFrom, effectiveDateTo),
    [effectiveDateFrom, effectiveDateTo],
  );

  const sourceSets = useMemo(() => {
    // `liveSources` is the persisted selection snapshot produced by the API.
    // While an execution is active we may also merge raw job/preload rows for
    // progressive rendering, but those raw rows still need the client-side
    // guard. Never re-filter an API-selected row: doing so made e.g. a
    // `#gempabumi` TikTok row disappear because the UI expected two separate
    // tokens (`gempa` + `bumi`) even though the backend had already accepted it.
    const authoritativeLiveSourceKeys = new Set(
      (detail.liveSources ?? []).flatMap(dailySourceKeys),
    );
    const searchSources = detail.jobs
      .filter((job) => !isCommentJob(job))
      .flatMap((job) => jobSources(job, configuredQuery));
    const finalReportSources = report?.sources ?? [];
    const hasFinalSnapshot = !executionActive && Boolean(report);
    const availableSources = hasFinalSnapshot
      ? mergeDailySources(finalReportSources, commentLimits, displayedTopCommentsLimit)
      : mergeDailySources(
          [
            ...(preloadedSources ?? []),
            ...searchSources,
            ...(detail.liveSources ?? []),
            ...finalReportSources,
          ],
          commentLimits,
          displayedTopCommentsLimit,
        );
    const normalizedSources = mergeLiveComments(
      availableSources,
      detail.jobs,
      commentLimits,
      displayedTopCommentsLimit,
    ).map((source) => normalizeSource(source, commentLimits, displayedTopCommentsLimit));
    // Completed reports are already selected by the API. Applying the current
    // scheduler filters again can discard evidence from an older execution.
    const eligibleSources = hasFinalSnapshot
      ? normalizedSources
      : normalizedSources
          .filter((source) =>
            inConfiguredDateRange(source.postedAt, scheduleBounds.from, scheduleBounds.to),
          )
          .filter((source) =>
            queryMode === "all_terms" && configuredQuery
              ? dailySourceKeys(source).some((key) => authoritativeLiveSourceKeys.has(key)) ||
                sourceContainsAllTerms(source, configuredQuery)
              : true,
          );
    const allSources = eligibleSources;
    const visibleSources = allSources.filter((source) => {
      if (hasFinalSnapshot) return true;
      const filter = displayFilters?.[source.platform.toLowerCase()];
      const alternatives = [
        filter?.minLikes ? source.likesCount >= filter.minLikes : null,
        filter?.minComments ? source.commentsCount >= filter.minComments : null,
        filter?.minViews ? source.viewsCount >= filter.minViews : null,
        filter?.minShares ? source.sharesCount >= filter.minShares : null,
      ].filter((value): value is boolean => value !== null);
      return alternatives.length === 0 || alternatives.some(Boolean);
    });
    const capPerPlatform = (items: ReturnType<typeof normalizeSource>[]) => {
      const counts = new Map<string, number>();
      return items.filter((source) => {
        const key = source.platform;
        const count = counts.get(key) ?? 0;
        if (count >= maxPostsPerPlatform) return false;
        counts.set(key, count + 1);
        return true;
      });
    };
    return {
      allSources: hasFinalSnapshot ? visibleSources : capPerPlatform(visibleSources),
      visibleSources: hasFinalSnapshot ? visibleSources : capPerPlatform(visibleSources),
    };
  }, [
    configuredQuery,
    commentLimits,
    detail.jobs,
    detail.liveSources,
    displayedTopCommentsLimit,
    displayFilters,
    executionActive,
    maxPostsPerPlatform,
    preloadedSources,
    queryMode,
    report,
    scheduleBounds.from,
    scheduleBounds.to,
  ]);
  const sources = sourceSets.visibleSources;
  const corpusSources = sourceSets.allSources;
  const configuredQueries = useMemo(() => {
    const fromReport = report?.queries ?? [];
    if (fromReport.length > 0) return uniqueLabels(fromReport);
    // Before a daily report exists, use the scheduler's configured query as
    // the authoritative subject instead of exposing provider-specific targets
    // (for example an Instagram hashtag slug) as separate keyword tabs.
    if (configuredQuery) return uniqueLabels(configuredQuery.split(","));
    return uniqueLabels(detail.jobs.map((job) => cleanJobTarget(job.target)).filter(Boolean));
  }, [configuredQuery, detail.jobs, report?.queries]);
  const subjects = useMemo(() => {
    const configured = configuredQueries;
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
  }, [configuredQueries]);
  const configuredSubjectKeys = useMemo(
    () => subjects.filter(({ key }) => key !== "all").map(({ key }) => key),
    [subjects],
  );
  const range = useMemo(() => periodRange(period, scheduleBounds.to), [period, scheduleBounds.to]);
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
  const subjectCorpusSources = useMemo(() => {
    if (subject !== "all" || configuredSubjectKeys.length <= 1) {
      return corpusSources
        .filter((source) => sourceMatchesSubject(source, subject))
        .map((source) => ({ ...source, coverageSubject: subject }));
    }
    return configuredSubjectKeys.flatMap((key) =>
      corpusSources
        .filter((source) => sourceMatchesSubject(source, key))
        .map((source) => ({ ...source, coverageSubject: key })),
    );
  }, [configuredSubjectKeys, corpusSources, subject]);
  const displaySubjectSources = platform === "all" ? subjectCorpusSources : subjectSources;
  const counts = useMemo(
    () =>
      Object.fromEntries(
        PLATFORM_ORDER.map((key) => [
          key,
          key === "all"
            ? subjectCorpusSources.length
            : subjectSources.filter((source) => source.platform === key).length,
        ]),
      ) as Record<PlatformFilter, number>,
    [subjectCorpusSources, subjectSources],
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
    return displaySubjectSources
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
          const difference = sortMetric(right, field) - sortMetric(left, field);
          if (difference !== 0) return difference;
        }
        return Date.parse(right.postedAt || "") - Date.parse(left.postedAt || "");
      });
  }, [displaySubjectSources, fromTime, platform, query, range.from, range.to, sortFields, toTime]);
  const graphPosts = useMemo(() => filtered.map(sourceIntelligenceData), [filtered]);
  const graphTitle =
    platform === "all"
      ? "Intelligence Graph Semua Postingan"
      : `Intelligence Graph ${PLATFORM_META[platform].label}`;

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
            {report
              ? "Postingan hasil eksekusi terpilih sesuai filter schedule, lengkap dengan komentar teratas."
              : "Data awal ditampilkan saat pipeline berjalan. Analisis AI dibuat otomatis setelah scrape dan komentar selesai."}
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
        ) : (
          <Badge variant="info">{scrapeStatusLabel}</Badge>
        )}
      </div>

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
                  {key === "all"
                    ? executionActive
                      ? "Hasil sementara lintas platform"
                      : "Lintas seluruh platform"
                    : executionActive
                      ? "Hasil sementara · pipeline berjalan"
                      : "Hasil sesuai filter"}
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
            {scheduleBounds.from || scheduleBounds.to ? (
              <p className="mt-1 text-[10px] text-muted-foreground">
                Semua pilihan tetap dibatasi rentang tanggal schedule.
              </p>
            ) : null}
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
              ["engagementCount", "Engagement"],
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

      <PostCollectionIntelligence title={graphTitle} posts={graphPosts} />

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
            <p className="mb-2 text-xs font-semibold">
              {source.topComments.length} komentar dengan like terbanyak
            </p>
            <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
              {source.topComments.map((comment, index) => (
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
          <p className="text-xs text-muted-foreground">
            {source.commentsCount > 0
              ? `Postingan mencatat ${source.commentsCount} komentar, tetapi komentar valid belum berhasil diambil atau disinkronkan.`
              : "Postingan ini belum memiliki komentar yang tersedia."}
          </p>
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

type JobRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JobRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstValue(record: JobRecord, keys: string[]): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function textValue(record: JobRecord, keys: string[]): string {
  const value = firstValue(record, keys);
  return typeof value === "string" ? value.trim() : value === undefined ? "" : String(value);
}

function nestedTextValue(record: JobRecord, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (isRecord(value)) {
      const nested = textValue(value, [
        "display_name",
        "displayName",
        "full_name",
        "username",
        "screen_name",
        "nickname",
        "name",
      ]);
      if (nested) return nested;
    }
  }
  return "";
}

function nestedNumber(record: JobRecord, keys: string[]): number {
  const value = firstValue(record, keys);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/[^\d.-]/g, ""));
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function sourceDate(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    const milliseconds = value < 10_000_000_000 ? value * 1_000 : value;
    return new Date(milliseconds).toISOString();
  }
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return "";
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const numeric = Number(text);
    const milliseconds = numeric < 10_000_000_000 ? numeric * 1_000 : numeric;
    return new Date(milliseconds).toISOString();
  }
  return Number.isFinite(Date.parse(text)) ? text : "";
}

function looksLikePost(value: JobRecord): boolean {
  return [
    "tweet_id",
    "post_id",
    "video_id",
    "shortcode",
    "url",
    "permalink",
    "caption",
    "rawContent",
    "content",
    "title",
  ].some((key) => value[key] !== undefined && value[key] !== null);
}

function isCommentJob(job: SchedulerExecutionDetail["jobs"][number]): boolean {
  return /comment|repl(?:y|ies)/i.test(String(job.actor ?? ""));
}

function looksLikeComment(value: JobRecord): boolean {
  return ["text", "comment", "content", "body", "full_text"].some(
    (key) => typeof value[key] === "string" && String(value[key]).trim().length > 0,
  );
}

function collectCommentRecords(value: unknown, depth = 0): JobRecord[] {
  if (depth > 10 || value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.flatMap((item) => collectCommentRecords(item, depth + 1));
  if (!isRecord(value)) return [];
  if (looksLikeComment(value)) return [value];
  for (const key of [
    "topComments",
    "top_comments",
    "comments",
    "replies",
    "items",
    "results",
    "data",
    "result",
    "item",
  ]) {
    const nested = value[key];
    if (nested === undefined) continue;
    const records = collectCommentRecords(nested, depth + 1);
    if (records.length > 0) return records;
  }
  return [];
}

function canonicalSourceUrl(value: string): string {
  return value
    .trim()
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .toLocaleLowerCase();
}

function dailySourceKey(source: Pick<DailySource, "platform" | "url" | "datasetPostId">): string {
  return dailySourceKeys(source)[0] ?? "";
}

function dailySourceKeys(
  source: Pick<DailySource, "platform" | "url" | "datasetPostId">,
): string[] {
  const prefix = `${normalizePlatform(source.platform)}|`;
  const identities = [
    canonicalSourceUrl(source.url),
    String(source.datasetPostId ?? "")
      .trim()
      .toLocaleLowerCase(),
  ].filter(Boolean);
  return [...new Set(identities.map((identity) => `${prefix}${identity}`))];
}

function commentLimitForPlatform(
  platform: string,
  commentLimits: SocialCommentLimits | undefined,
  fallback: number,
): number {
  const normalized = normalizePlatform(platform);
  const configured =
    normalized === "instagram" || normalized === "tiktok" || normalized === "twitter"
      ? Number(commentLimits?.[normalized])
      : Number.NaN;
  return Math.min(
    100,
    Math.max(1, Math.trunc((Number.isFinite(configured) ? configured : fallback) || 10)),
  );
}

function mergeDailySources(
  sources: DailySource[],
  commentLimits: SocialCommentLimits | undefined,
  topCommentsLimit: number,
): DailySource[] {
  const merged = new Map<string, DailySource>();
  for (const [index, source] of sources.entries()) {
    const key = dailySourceKey(source) || `source:${index}`;
    const current = merged.get(key);
    if (!current) {
      merged.set(key, {
        ...source,
        topComments: Array.isArray(source.topComments) ? [...source.topComments] : [],
      });
      continue;
    }
    const comments = [...current.topComments, ...(source.topComments ?? [])];
    const seenComments = new Set<string>();
    const matchedQueries =
      source.matchedQueries && source.matchedQueries.length > 0
        ? source.matchedQueries
        : (current.matchedQueries ?? []);
    merged.set(key, {
      ...current,
      ...source,
      query: source.query || current.query,
      matchedQueries,
      author: source.author || current.author,
      caption: source.caption || current.caption,
      url: source.url || current.url,
      imageUrl: source.imageUrl || current.imageUrl,
      postedAt: source.postedAt || current.postedAt,
      likesCount: Math.max(current.likesCount, source.likesCount),
      viewsCount: Math.max(current.viewsCount, source.viewsCount),
      commentsCount: Math.max(current.commentsCount, source.commentsCount),
      sharesCount: Math.max(current.sharesCount, source.sharesCount),
      topComments: comments
        .filter((comment) => {
          const identity = `${comment.author}|${comment.text}`;
          if (seenComments.has(identity)) return false;
          seenComments.add(identity);
          return true;
        })
        .sort((left, right) => right.likes - left.likes)
        .slice(0, commentLimitForPlatform(source.platform, commentLimits, topCommentsLimit)),
    });
  }
  return [...merged.values()];
}

function mergeLiveComments(
  sources: DailySource[],
  jobs: SchedulerExecutionDetail["jobs"],
  commentLimits: SocialCommentLimits | undefined,
  topCommentsLimit: number,
): DailySource[] {
  const merged = sources.map((source) => ({
    ...source,
    topComments: Array.isArray(source.topComments) ? [...source.topComments] : [],
  }));
  const sourceByKey = new Map<string, number>(
    merged
      .map(
        (source, index) =>
          [
            `${normalizePlatform(source.platform)}|${canonicalSourceUrl(source.url)}`,
            index,
          ] as const,
      )
      .filter(([key]) => !key.endsWith("|")),
  );

  for (const job of jobs) {
    if (!isCommentJob(job)) continue;
    const records = collectCommentRecords(job.result);
    if (records.length === 0) continue;
    const parentUrl =
      textValue(records[0] ?? {}, ["parentPostUrl", "parent_post_url", "post_url", "url"]) ||
      String(job.target ?? "").trim();
    if (!parentUrl) continue;
    const key = `${normalizePlatform(job.platform)}|${canonicalSourceUrl(parentUrl)}`;
    const comments = records
      .map((record) => ({
        author: nestedTextValue(record, [
          "author",
          "username",
          "screen_name",
          "display_name",
          "nickname",
          "user",
        ]),
        text: textValue(record, ["text", "comment", "content", "body", "full_text"]),
        likes: nestedNumber(record, [
          "likes",
          "like_count",
          "likes_count",
          "favorite_count",
          "digg_count",
        ]),
      }))
      .filter((comment) => comment.text);
    if (comments.length === 0) continue;
    const index = sourceByKey.get(key);
    if (index === undefined) continue;
    const source = merged[index];
    if (!source) continue;
    const existing = new Set(
      source.topComments.map((comment) => `${comment.author}|${comment.text}`),
    );
    source.topComments = [
      ...source.topComments,
      ...comments.filter((comment) => !existing.has(`${comment.author}|${comment.text}`)),
    ]
      .sort((left, right) => right.likes - left.likes)
      .slice(0, commentLimitForPlatform(source.platform, commentLimits, topCommentsLimit));
    source.commentsCount = Math.max(source.commentsCount, records.length);
  }
  return merged;
}

function flattenJobRecord(value: JobRecord): JobRecord {
  for (const key of ["raw", "post", "video", "tweet", "content", "item"]) {
    if (isRecord(value[key])) return { ...value, ...value[key] };
  }
  return value;
}

function collectJobRecords(value: unknown, depth = 0): JobRecord[] {
  if (depth > 8 || value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.flatMap((item) => collectJobRecords(item, depth + 1));
  if (!isRecord(value)) return [];
  const flattened = flattenJobRecord(value);
  if (looksLikePost(flattened)) return [flattened];
  // Some providers wrap their payload as `{ item: { posts: [...] } }`.
  // Inspect the flattened item as well as the outer envelope so those posts
  // are available before AI/report generation (not only after a daily report).
  for (const key of [
    "tweets",
    "posts",
    "videos",
    "articles",
    "items",
    "results",
    "data",
    "result",
  ]) {
    const nested = flattened[key];
    if (nested !== undefined) {
      const records = collectJobRecords(nested, depth + 1);
      if (records.length > 0) return records;
    }
  }
  return [];
}

function cleanJobTarget(target: string): string {
  return String(target ?? "")
    .replace(/\s+-filter:\S+/gi, "")
    .trim();
}

function jobSources(
  job: SchedulerExecutionDetail["jobs"][number],
  configuredQuery?: string,
): DailySource[] {
  const query = String(configuredQuery || cleanJobTarget(job.target)).trim();
  const records = collectJobRecords(job.result);
  const seen = new Set<string>();
  return records.flatMap((raw) => {
    const record = flattenJobRecord(raw);
    const url = textValue(record, [
      "url",
      "post_url",
      "tweet_url",
      "video_url",
      "permalink",
      "webVideoUrl",
      "source_url",
    ]);
    const id = textValue(record, ["tweet_id", "post_id", "video_id", "shortcode", "id"]);
    const identity = url || id;
    if (!identity || seen.has(identity)) return [];
    seen.add(identity);
    const author = firstValue(record, ["author", "user", "owner"]);
    const authorRecord = isRecord(author) ? author : undefined;
    const stats = isRecord(record.stats)
      ? record.stats
      : isRecord(record.engagement)
        ? record.engagement
        : record;
    return [
      {
        platform: job.platform,
        query,
        matchedQueries: query ? [query] : [],
        author: authorRecord
          ? textValue(authorRecord, [
              "display_name",
              "displayname",
              "full_name",
              "name",
              "username",
            ])
          : textValue(record, ["author_name", "display_name", "displayname", "username"]),
        caption: textValue(record, [
          "caption",
          "rawContent",
          "content",
          "full_text",
          "text",
          "description",
          "title",
        ]),
        url,
        imageUrl:
          textValue(record, [
            "imageUrl",
            "image_url",
            "thumbnail",
            "thumbnail_url",
            "display_url",
            "media_url",
          ]) ||
          (authorRecord ? textValue(authorRecord, ["profile_pic_url", "profileImageUrl"]) : ""),
        postedAt: sourceDate(
          firstValue(record, [
            "created_at",
            "date",
            "posted_at",
            "published_at",
            "publish_date",
            "taken_at_iso",
            "taken_at",
            "timestamp",
            "create_time_iso",
            "create_time",
          ]),
        ),
        likesCount: nestedNumber(stats, ["like_count", "likes_count", "likes", "likeCount"]),
        viewsCount: nestedNumber(stats, [
          "view_count",
          "views_count",
          "views",
          "viewCount",
          "play_count",
        ]),
        commentsCount: nestedNumber(stats, [
          "comment_count",
          "comments_count",
          "comments",
          "reply_count",
          "replyCount",
        ]),
        sharesCount: nestedNumber(stats, [
          "share_count",
          "shares_count",
          "shares",
          "retweet_count",
          "retweetCount",
        ]),
        topComments: [],
      },
    ];
  });
}

function normalizeSource(
  source: DailySource,
  commentLimits: SocialCommentLimits | undefined,
  topCommentsLimit: number,
) {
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
    // Keep zero-like comments visible while the comment worker is collecting;
    // a newly fetched comment is still useful evidence even before likes are
    // available from the provider.
    topComments: Array.isArray(source.topComments)
      ? [...source.topComments]
          .sort((left, right) => right.likes - left.likes)
          .slice(0, commentLimitForPlatform(platform, commentLimits, topCommentsLimit))
      : [],
  };
}

function sourceMatchesSubject(source: ReturnType<typeof normalizeSource>, subject: SubjectFilter) {
  if (subject === "all") return true;
  return [...source.matchedQueries, ...source.query.split(",")]
    .map(normalizeSubject)
    .some((candidate) => candidate === subject);
}

function sourceContainsAllTerms(source: ReturnType<typeof normalizeSource>, query: string) {
  const searchable = normalizeSubject(
    `${source.author} ${source.caption} ${source.title ?? ""} ${source.summary ?? ""} ${source.normalizedCaption ?? ""} ${JSON.stringify(source.metadata ?? {})}`,
  );
  const sourceTokens = searchable.split(" ").filter(Boolean);
  const terms = normalizeSubject(query)
    .split(" ")
    .filter((term) => term.length > 0);
  return (
    terms.length > 0 &&
    terms.every((term) =>
      sourceTokens.some((token) => token === term || (term.length >= 4 && token.startsWith(term))),
    )
  );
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

function sortMetric(source: DailySource, field: SortField): number {
  if (field === "engagementCount") {
    return source.likesCount + source.commentsCount + source.sharesCount;
  }
  return source[field];
}

function normalizePlatform(value: string): Exclude<PlatformFilter, "all"> {
  const normalized = value.toLocaleLowerCase();
  if (normalized.includes("insta")) return "instagram";
  if (normalized.includes("tik")) return "tiktok";
  if (normalized.includes("twit") || normalized === "x") return "twitter";
  return "news";
}

function configuredDateBounds(dateFrom?: string, dateTo?: string) {
  const from = dateFrom ? new Date(`${dateFrom}T00:00:00.000+07:00`) : null;
  const to = dateTo ? new Date(`${dateTo}T23:59:59.999+07:00`) : null;
  return {
    from: from && Number.isFinite(from.getTime()) ? from : null,
    to: to && Number.isFinite(to.getTime()) ? to : null,
  };
}

function inConfiguredDateRange(value: string, from: Date | null, to: Date | null) {
  if (!from && !to) return true;
  if (!value) return false;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return false;
  return (!from || date >= from) && (!to || date <= to);
}

function periodRange(period: PeriodFilter, configuredTo: Date | null = null) {
  if (period === "all") return { from: null as Date | null, to: null as Date | null };
  const days = Number(period.replace("d", ""));
  const to = configuredTo ? new Date(configuredTo) : new Date();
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
  if (!value) return !from && !to;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return !from && !to;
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
