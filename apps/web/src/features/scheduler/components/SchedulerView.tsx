"use client";

import type { SourcePlatform } from "@sios/engine-contracts";
import {
  CalendarClock,
  Clock3,
  Copy,
  Download,
  Eye,
  Play,
  Plus,
  Search,
  Bot,
  Radio,
  Layers,
  CheckCircle2,
  Activity,
  CheckCircle,
  PauseCircle,
  Calendar,
  Link2,
  Sparkles,
  X,
  Square,
  Trash2,
} from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { LoadingState } from "../../../components/common/LoadingState";
import { Badge } from "../../../components/ui/badge";
import { AlertDialog } from "../../../components/ui/alert-dialog";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { Pagination } from "../../../components/ui/pagination";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { usePermission } from "../../auth/hooks/usePermission";
import { EngineResultView } from "../../engine/components/EngineResultView";
import { SocialTopPostsPanel } from "../../engine/components/SocialTopPostsPanel";
import { useInvestigations } from "../../investigation/hooks/useInvestigations";
import {
  useSchedulerActions,
  useSchedulerExecutionDetail,
  useSchedulerExecutions,
  useSchedulers,
} from "../hooks/useSchedulers";
import type {
  CreateSchedulerInput,
  EngineActorTask,
  DailyScheduleSlot,
  SchedulerConfiguration,
  SchedulerItem,
} from "../types/scheduler.types";
import { buildExecutiveWhatsAppBrief, copyText } from "../../report/utils/executive-brief";
import { saveExecutiveReportPdf } from "../../report/utils/report-pdf";
import { CommentPostResults } from "../../report/components/CommentPostResults";
import { reportService } from "../../report/services/report.service";
import type { SearchTermRecommendation } from "../../report/types/report.types";
import {
  groupStoredCommentSources,
  hydrateStoredSourceImages,
} from "../../report/utils/report-sources";

// Enterprise Scheduler Workspace Components
import { PlatformCard } from "./PlatformCard";
import { SchedulePresets, FrequencyMode } from "./SchedulePresets";
import { ExecutionPreviewCard } from "./ExecutionPreviewCard";
const PAGE_SIZE = 8;
const SEARCH_PLATFORM_OPTIONS: SourcePlatform[] = ["instagram", "tiktok", "twitter", "news"];
type SearchType = "keyword" | "hashtag";
type RelevanceMode = "strict" | "broad";
type TriggerType = CreateSchedulerInput["triggerType"];
type LookbackDays = 7 | 14 | 30;
type SchedulerConfirmation =
  | { kind: "create" | "create-run" | "cancel-create" }
  | { kind: "run" | "stop" | "delete"; item: SchedulerItem };

function statusVariant(status: string) {
  const normalized = status.toUpperCase();
  if (normalized === "FAILED" || normalized === "CANCELLED") return "destructive";
  if (normalized === "QUEUED") return "warning";
  if (normalized === "RUNNING" || normalized === "SCHEDULED") return "info";
  if (normalized === "COMPLETED") return "success";
  return "outline";
}

function platformLabel(platform: string) {
  if (platform === "instagram") return "Instagram";
  if (platform === "tiktok") return "TikTok";
  if (platform === "twitter") return "Twitter/X";
  if (platform === "news") return "News";
  return platform;
}

function normalizeHashtag(value: string) {
  return value.trim().replace(/^#+/, "");
}

function parseQueries(value: string) {
  return [
    ...new Map(
      value
        .split(/[,\n;]/)
        .map((item) => item.trim().replace(/^#+/, ""))
        .filter(Boolean)
        .map((item) => [item.toLocaleLowerCase(), item]),
    ).values(),
  ];
}

function socialRecommendationQueries(recommendation: SearchTermRecommendation) {
  const queues = [
    recommendation.platformQueries.instagram,
    recommendation.platformQueries.tiktok,
    recommendation.platformQueries.twitter,
  ];
  const queries: string[] = [];
  const seen = new Set<string>();
  for (
    let index = 0;
    queries.length < 10 && queues.some((items) => index < items.length);
    index += 1
  ) {
    for (const items of queues) {
      const query = items[index];
      const key = query?.toLocaleLowerCase();
      if (!query || !key || seen.has(key)) continue;
      seen.add(key);
      queries.push(query);
      if (queries.length === 10) break;
    }
  }
  return queries;
}

function dateInputValue(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function presetDateWindow(lookbackDays: LookbackDays) {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - (lookbackDays - 1));
  return { from: dateInputValue(from), to: dateInputValue(to) };
}

function dateWindow(dateFrom: string, dateTo: string) {
  const from = new Date(`${dateFrom}T00:00:00.000Z`);
  const to = new Date(`${dateTo}T00:00:00.000Z`);
  const until = new Date(to);
  until.setUTCDate(until.getUTCDate() + 1);
  const days = Math.max(1, Math.round((until.getTime() - from.getTime()) / 86_400_000));
  return {
    since: dateFrom,
    to: dateTo,
    until: until.toISOString().slice(0, 10),
    days,
  };
}

function taskForPlatform(
  platform: SourcePlatform,
  searchType: SearchType,
  query: string,
  maxItems: number,
  dateFrom: string,
  dateTo: string,
  requiredTermGroups: string[][],
  excludedTerms: string[],
  relevanceMode: RelevanceMode,
): EngineActorTask {
  const keyword = query.trim();
  const hashtag = normalizeHashtag(query);
  const queryWithHash = `#${hashtag}`;
  const limit = Math.max(5, Math.min(Math.trunc(maxItems), 25));
  const priority = 3;
  const timezone = "Asia/Jakarta";
  const window = dateWindow(dateFrom, dateTo);
  const dateParams = {
    lookback_days: window.days,
    date_from: window.since,
    date_to: window.to,
    relevance_mode: relevanceMode,
    ...(requiredTermGroups.length > 0 ? { required_term_groups: requiredTermGroups } : {}),
    ...(excludedTerms.length > 0 ? { excluded_terms: excludedTerms } : {}),
  };

  if (platform === "instagram") {
    return searchType === "hashtag"
      ? {
          type: "engine_actor",
          platform,
          actor: "hashtag_search",
          mode: "async",
          params: {
            hashtag,
            max_posts: limit,
            sort: "recent",
            days: window.days,
            ...dateParams,
          },
          priority,
          timezone,
        }
      : {
          type: "engine_actor",
          platform,
          actor: "keyword_search",
          mode: "async",
          params: {
            keyword,
            max_posts: limit,
            max_hashtags: 3,
            per_hashtag_pages: 1,
            include_recent: true,
            days: window.days,
            ...dateParams,
          },
          priority,
          timezone,
        };
  }

  if (platform === "tiktok") {
    return searchType === "hashtag"
      ? {
          type: "engine_actor",
          platform,
          actor: "hashtag_search",
          mode: "async",
          params: { hashtag, max_posts: limit, days: window.days, ...dateParams },
          priority,
          timezone,
        }
      : {
          type: "engine_actor",
          platform,
          actor: "keyword_search",
          mode: "async",
          params: {
            keyword,
            max_posts: limit,
            max_hashtags: 5,
            days: window.days,
            ...dateParams,
          },
          priority,
          timezone,
        };
  }

  if (platform === "twitter") {
    return {
      type: "engine_actor",
      platform,
      actor: "twitter_search_tweets",
      mode: "async",
      params: {
        keyword: searchType === "hashtag" ? queryWithHash : keyword,
        lang: "id",
        limit,
        product: "Latest",
        since: window.since,
        until: window.until,
        ...dateParams,
      },
      priority,
      timezone,
    };
  }

  if (platform === "news") {
    return {
      type: "engine_actor",
      platform,
      actor: "keyword_search",
      mode: "async",
      params: { keyword, max_articles: limit, ...dateParams },
      priority,
      timezone,
    };
  }

  return {
    type: "engine_actor",
    platform,
    actor: "search",
    mode: "async",
    params: {
      target: searchType === "hashtag" ? queryWithHash : keyword,
      limit,
      commentsPerVideo: 0,
      commentMode: "top",
      repliesPerComment: 0,
      ...dateParams,
    },
    priority,
    timezone,
  };
}

function buildGroupConfiguration(
  platforms: SourcePlatform[],
  searchType: SearchType,
  queries: string[],
  maxItems: number,
  lookbackDays: LookbackDays,
  dateFrom: string,
  dateTo: string,
  context: string,
  includeTopComments: boolean,
  commentLimits: Record<"instagram" | "tiktok" | "twitter", number>,
  scheduleTimes: DailyScheduleSlot[],
  requiredTermGroups: string[][],
  excludedTerms: string[],
  platformQueries: SearchTermRecommendation["platformQueries"] | undefined,
  recommendationSourceUrl: string,
  relevanceMode: RelevanceMode,
): SchedulerConfiguration {
  return {
    type: "engine_actor_group",
    searchType,
    relevanceMode,
    query: queries.join(", "),
    queries,
    lookbackDays,
    dateFrom,
    dateTo,
    context: context.trim(),
    ...(requiredTermGroups.length > 0 ? { requiredTermGroups } : {}),
    ...(excludedTerms.length > 0 ? { excludedTerms } : {}),
    ...(platformQueries ? { platformQueries } : {}),
    ...(recommendationSourceUrl.trim()
      ? { recommendationSourceUrl: recommendationSourceUrl.trim() }
      : {}),
    includeTopComments,
    commentLimits,
    scheduleTimes,
    tasks: platforms.flatMap((platform) =>
      (
        platformQueries?.[platform as keyof SearchTermRecommendation["platformQueries"]] ?? queries
      ).map((query: string) =>
        taskForPlatform(
          platform,
          searchType,
          query,
          maxItems,
          dateFrom,
          dateTo,
          requiredTermGroups,
          excludedTerms,
          relevanceMode,
        ),
      ),
    ),
    timezone: "Asia/Jakarta",
  };
}

function scheduleLabel(item: SchedulerItem) {
  const configuration = item.configuration;
  if (!configuration) return "Konfigurasi actor tidak tersedia";
  if (configuration.type === "engine_actor_group") {
    const platformCount = new Set(configuration.tasks.map((task) => task.platform)).size;
    const queryCount = configuration.queries?.length ?? 1;
    return `${configuration.searchType === "keyword" ? "Kata Kunci" : "Hashtag"} / ${queryCount} query / ${platformCount} platform`;
  }
  return `${configuration.platform} / ${configuration.actor}`;
}

function cronDetail(cronExpression: string | null, configuration?: SchedulerConfiguration | null) {
  const scheduleTimes =
    configuration?.type === "engine_actor_group" ? configuration.scheduleTimes : undefined;
  if (scheduleTimes && scheduleTimes.length > 0) {
    return `Jam ${scheduleTimes
      .map(
        (slot) => `${String(slot.hour).padStart(2, "0")}:${String(slot.minute).padStart(2, "0")}`,
      )
      .join(", ")} WIB`;
  }
  if (!cronExpression) return "Eksekusi Manual";
  const [minute, hour] = cronExpression.split(" ");
  if (!minute || !hour) return cronExpression;
  return `Jam ${hour
    .split(",")
    .map((item) => `${item.padStart(2, "0")}:${minute.padStart(2, "0")}`)
    .join(", ")} WIB`;
}

export function SchedulerView() {
  const { activeWorkspaceId } = useWorkspaceStore();
  const { can } = usePermission();
  const query = useSchedulers(activeWorkspaceId);
  const investigations = useInvestigations(activeWorkspaceId);
  const actions = useSchedulerActions(activeWorkspaceId ?? "");

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [investigationFilter, setInvestigationFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<SchedulerConfirmation | null>(null);

  // UX Redesign v4.0: Default is Dashboard View (form hidden by default)
  const [showCreate, setShowCreate] = useState(false);

  // Form State
  const [name, setName] = useState("");
  const [investigationId, setInvestigationId] = useState("");
  const [triggerType, setTriggerType] = useState<TriggerType>("CRON");
  const [searchType, setSearchType] = useState<SearchType>("keyword");
  const [relevanceMode, setRelevanceMode] = useState<RelevanceMode>("strict");
  const [queryText, setQueryText] = useState("prabowo");
  const [showUrlRecommendation, setShowUrlRecommendation] = useState(false);
  const [recommendationSourceUrl, setRecommendationSourceUrl] = useState("");
  const [recommendation, setRecommendation] = useState<SearchTermRecommendation | null>(null);
  const [analysisContext, setAnalysisContext] = useState(
    "Analisa harian percakapan publik dan isu utama dari hasil scraping lintas media sosial.",
  );
  const [selectedPlatforms, setSelectedPlatforms] = useState<SourcePlatform[]>([
    "instagram",
    "tiktok",
    "twitter",
    "news",
  ]);
  const [maxItems, setMaxItems] = useState(20);
  const [lookbackDays, setLookbackDays] = useState<LookbackDays>(7);
  const initialDateWindow = useMemo(() => presetDateWindow(7), []);
  const [dateFrom, setDateFrom] = useState(initialDateWindow.from);
  const [dateTo, setDateTo] = useState(initialDateWindow.to);
  const [includeTopComments, setIncludeTopComments] = useState(true);
  const commentLimits = useMemo(() => {
    const queryCount = Math.max(1, parseQueries(queryText).length);
    const commentsPerPlatform = maxItems * queryCount * 10;
    return {
      instagram: commentsPerPlatform,
      tiktok: commentsPerPlatform,
      twitter: commentsPerPlatform,
    };
  }, [maxItems, queryText]);
  const [scheduleTimes, setScheduleTimes] = useState<DailyScheduleSlot[]>([
    { hour: 8, minute: 0 },
    { hour: 13, minute: 0 },
    { hour: 20, minute: 0 },
  ]);
  const [intervalMinutes, setIntervalMinutes] = useState(60);
  const [frequencyMode, setFrequencyMode] = useState<FrequencyMode>("preset-business");
  const recommendationMutation = useMutation({
    mutationFn: (url: string) => reportService.recommendKeywords(url),
    onSuccess: (result) => {
      setRecommendation(result);
      setSearchType("keyword");
      setQueryText(socialRecommendationQueries(result).join("\n"));
      if (
        !analysisContext.trim() ||
        analysisContext ===
          "Analisa harian percakapan publik dan isu utama dari hasil scraping lintas media sosial."
      ) {
        setAnalysisContext(`Pemantauan isu berdasarkan sumber: ${result.summary}`);
      }
    },
  });

  const allItems = useMemo(() => query.data ?? [], [query.data]);

  // Summary KPI Calculations
  const totalCount = allItems.length;
  const activeCount = allItems.filter(
    (i) => i.status === "SCHEDULED" || i.status === "RUNNING" || i.status === "QUEUED",
  ).length;
  const inactiveCount = allItems.filter(
    (i) => i.status === "PAUSED" || i.status === "FAILED",
  ).length;
  const runningTodayCount = allItems.filter(
    (i) =>
      i.status === "RUNNING" ||
      (i.lastRunAt && new Date(i.lastRunAt).toDateString() === new Date().toDateString()),
  ).length;

  const nextExecution = useMemo(() => {
    const upcoming = allItems
      .filter((i) => i.nextRunAt)
      .map((i) => new Date(i.nextRunAt!).getTime())
      .sort((a, b) => a - b);
    return upcoming.length > 0
      ? new Date(upcoming[0]!).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) +
          " WIB"
      : "-";
  }, [allItems]);

  const filtered = useMemo(() => {
    return allItems.filter((item) => {
      const matchesStatus = statusFilter === "ALL" || item.status === statusFilter;
      const matchesInvestigation =
        investigationFilter === "ALL" || item.investigationId === investigationFilter;
      const matchesSearch = `${item.name} ${item.investigation.title} ${scheduleLabel(item)}`
        .toLowerCase()
        .includes(search.toLowerCase());
      return matchesStatus && matchesInvestigation && matchesSearch;
    });
  }, [allItems, search, statusFilter, investigationFilter]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  if (!activeWorkspaceId || query.isLoading) return <LoadingState />;
  if (query.isError) {
    return (
      <ErrorAlert
        title="Laporan harian tidak dapat dimuat"
        message={query.error.message}
        onRetry={() => query.refetch()}
      />
    );
  }

  const resetForm = () => {
    setName("");
    setInvestigationId("");
    setTriggerType("CRON");
    setSearchType("keyword");
    setRelevanceMode("strict");
    setQueryText("prabowo");
    setShowUrlRecommendation(false);
    setRecommendationSourceUrl("");
    setRecommendation(null);
    recommendationMutation.reset();
    setAnalysisContext(
      "Analisa harian percakapan publik dan isu utama dari hasil scraping lintas media sosial.",
    );
    setSelectedPlatforms(["instagram", "tiktok", "twitter", "news"]);
    setMaxItems(20);
    setLookbackDays(7);
    const nextWindow = presetDateWindow(7);
    setDateFrom(nextWindow.from);
    setDateTo(nextWindow.to);
    setIncludeTopComments(true);
    setScheduleTimes([
      { hour: 8, minute: 0 },
      { hour: 13, minute: 0 },
      { hour: 20, minute: 0 },
    ]);
    setIntervalMinutes(60);
    setFrequencyMode("preset-business");
  };

  const submit = (runImmediately = false) => {
    const normalizedQueries = parseQueries(queryText);
    if (
      !name.trim() ||
      !investigationId ||
      normalizedQueries.length === 0 ||
      normalizedQueries.length > 10 ||
      selectedPlatforms.length === 0
    ) {
      return;
    }
    if (!dateFrom || !dateTo || dateFrom > dateTo || dateTo > dateInputValue(new Date())) return;
    if (triggerType === "CRON" && scheduleTimes.length === 0) return;
    const cronExpression =
      triggerType === "CRON"
        ? `${scheduleTimes[0]!.minute} ${scheduleTimes[0]!.hour} * * *`
        : undefined;

    actions.create.mutate(
      {
        investigationId,
        name: name.trim(),
        triggerType,
        priority: "NORMAL",
        ...(cronExpression ? { cronExpression } : {}),
        ...(triggerType === "INTERVAL" ? { intervalSeconds: intervalMinutes * 60 } : {}),
        configuration: buildGroupConfiguration(
          selectedPlatforms,
          searchType,
          normalizedQueries,
          maxItems,
          lookbackDays,
          dateFrom,
          dateTo,
          analysisContext,
          can("report.comments.enrich") && includeTopComments,
          commentLimits,
          scheduleTimes,
          recommendation?.requiredTermGroups ?? [],
          recommendation?.excludedTerms ?? [],
          recommendation?.platformQueries,
          recommendation ? recommendationSourceUrl : "",
          relevanceMode,
        ),
      },
      {
        onSuccess: (created) => {
          if (runImmediately) actions.run.mutate(created.id);
          setShowCreate(false);
          resetForm();
        },
      },
    );
  };

  const activeInvestigations = (investigations.data?.items ?? []).filter(
    (item) => item.status === "running" || item.status === "ready",
  );

  const canSubmit =
    Boolean(
      name.trim() &&
      investigationId &&
      parseQueries(queryText).length > 0 &&
      parseQueries(queryText).length <= 10 &&
      selectedPlatforms.length > 0 &&
      Boolean(dateFrom) &&
      Boolean(dateTo) &&
      dateFrom <= dateTo &&
      dateTo <= dateInputValue(new Date()),
    ) &&
    (triggerType !== "CRON" || scheduleTimes.length > 0);

  const selectedInvestigationObj = activeInvestigations.find((inv) => inv.id === investigationId);
  const confirmationContent = schedulerConfirmationContent(confirmation);
  const confirmSchedulerAction = () => {
    if (!confirmation) return;
    if (confirmation.kind === "create") submit(false);
    if (confirmation.kind === "create-run") submit(true);
    if (confirmation.kind === "cancel-create") {
      setShowCreate(false);
      resetForm();
    }
    if (confirmation.kind === "run") actions.run.mutate(confirmation.item.id);
    if (confirmation.kind === "stop") actions.stop.mutate(confirmation.item.id);
    if (confirmation.kind === "delete") {
      const item = confirmation.item;
      actions.remove.mutate(item.id, {
        onSuccess: () => {
          if (expandedId === item.id) setExpandedId(null);
        },
      });
    }
    setConfirmation(null);
  };

  return (
    <div className="space-y-6 pb-12">
      {/* ── STATISTIK RINGKAS DASHBOARD KPI CARDS BAR ──────────────────── */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {/* Total Scheduler */}
        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="font-mono text-xs font-bold uppercase">Total Scheduler</span>
            <Activity className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-foreground tabular-nums">
            {totalCount}
          </p>
          <span className="font-sans text-[11px] text-muted-foreground">Misi Terdaftar</span>
        </div>

        {/* Aktif */}
        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="font-mono text-xs font-bold uppercase text-emerald-600 dark:text-emerald-400">
              Aktif
            </span>
            <CheckCircle className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-foreground tabular-nums">
            {activeCount}
          </p>
          <span className="font-sans text-[11px] text-muted-foreground">Berjalan Otomatis</span>
        </div>

        {/* Nonaktif */}
        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="font-mono text-xs font-bold uppercase text-amber-600 dark:text-amber-400">
              Nonaktif
            </span>
            <PauseCircle className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-foreground tabular-nums">
            {inactiveCount}
          </p>
          <span className="font-sans text-[11px] text-muted-foreground">Diberhentikan</span>
        </div>

        {/* Berjalan Hari Ini */}
        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="font-mono text-xs font-bold uppercase text-purple-600 dark:text-purple-400">
              Hari Ini
            </span>
            <Calendar className="h-4 w-4 text-purple-500" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-foreground tabular-nums">
            {runningTodayCount}
          </p>
          <span className="font-sans text-[11px] text-muted-foreground">Siklus Sukses</span>
        </div>

        {/* Eksekusi Berikutnya */}
        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="font-mono text-xs font-bold uppercase text-primary">
              Eksekusi Berikutnya
            </span>
            <Clock3 className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 font-mono text-lg font-extrabold text-foreground truncate">
            {nextExecution}
          </p>
          <span className="font-sans text-[11px] text-muted-foreground">Waktu Jakarta (WIB)</span>
        </div>
      </div>

      {/* ── DASHBOARD CONTROL BAR (+ BUAT LAPORAN HARIAN BUTTON) ───────── */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap gap-2">
          {/* Search */}
          <div className="relative min-w-[200px] flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Cari laporan harian, investigasi, atau keyword..."
              className="h-9 pl-9 font-mono text-xs"
            />
          </div>

          {/* Filter Status */}
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
          >
            <option value="ALL">Semua Status</option>
            <option value="SCHEDULED">Scheduled</option>
            <option value="QUEUED">Queued</option>
            <option value="RUNNING">Running</option>
            <option value="PAUSED">Paused</option>
            <option value="FAILED">Failed</option>
          </select>

          {/* Filter Investigasi */}
          <select
            value={investigationFilter}
            onChange={(e) => {
              setInvestigationFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
          >
            <option value="ALL">Semua Investigasi</option>
            {activeInvestigations.map((inv) => (
              <option key={inv.id} value={inv.id}>
                {inv.title}
              </option>
            ))}
          </select>
        </div>

        {/* Primary CTA: + Buat Laporan Harian */}
        {can("scheduler.create") && (
          <Button
            onClick={() => setShowCreate(!showCreate)}
            className="gap-2 font-mono text-xs font-bold shrink-0"
          >
            {showCreate ? (
              <>
                <X className="h-4 w-4" />
                Tutup Form Creation
              </>
            ) : (
              <>
                <Plus className="h-4 w-4" />
                Buat Laporan Harian
              </>
            )}
          </Button>
        )}
      </div>

      {/* ── SECTION FORM CREATION (CONDITIONALLY RENDERED) ───────────────── */}
      {showCreate && (
        <div className="space-y-6 rounded-2xl border border-primary/30 bg-primary/5 p-6 shadow-sm">
          {/* Form Header */}
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div>
              <h2 className="font-mono text-base font-extrabold text-foreground">
                MISSION PLANNER — BUAT LAPORAN HARIAN BARU
              </h2>
              <p className="font-sans text-xs text-muted-foreground">
                Isi form konfigurasi di bawah untuk mengaktifkan jadwal ekstraksi OSINT dan
                summarize AI otomatis.
              </p>
            </div>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowCreate(false)}
              className="font-mono text-xs text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4 mr-1" />
              Batal
            </Button>
          </div>

          {/* SECTION 1 — INFORMASI LAPORAN */}
          <section className="rounded-xl border border-border bg-card text-card-foreground p-6 shadow-xs space-y-4">
            <div className="flex items-center gap-2 border-b border-border pb-3">
              <Radio className="h-5 w-5 text-primary animate-pulse" />
              <div>
                <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
                  SEKSI 01 — INFORMASI LAPORAN
                </h3>
                <p className="font-sans text-xs text-muted-foreground">
                  Identifikasi target monitoring, nama laporan eksekutif, dan jenis pencarian OSINT
                </p>
              </div>
            </div>

            <div className="grid gap-5 md:grid-cols-2">
              {/* Report Name */}
              <div className="space-y-1.5">
                <Label
                  htmlFor="scheduler-name"
                  className="font-mono text-xs font-bold uppercase tracking-wider text-foreground"
                >
                  Nama Laporan Harian
                </Label>
                <Input
                  id="scheduler-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Pantau Prabowo lintas media sosial"
                  className="font-mono text-xs"
                />
                <p className="font-sans text-[11px] text-muted-foreground">
                  Digunakan sebagai identitas utama laporan eksekutif harian pimpinan.
                </p>
              </div>

              {/* Investigation Target */}
              <div className="space-y-1.5">
                <Label
                  htmlFor="scheduler-investigation"
                  className="font-mono text-xs font-bold uppercase tracking-wider text-foreground"
                >
                  Investigasi Target
                </Label>
                <select
                  id="scheduler-investigation"
                  value={investigationId}
                  onChange={(e) => setInvestigationId(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                >
                  <option value="">Pilih Investigasi Aktif...</option>
                  {activeInvestigations.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
                <p className="font-sans text-[11px] text-muted-foreground">
                  Laporan harian akan terikat langsung pada modul investigasi ini.
                </p>
              </div>

              {/* Search Type */}
              <div className="space-y-1.5">
                <Label
                  htmlFor="scheduler-search-type"
                  className="font-mono text-xs font-bold uppercase tracking-wider text-foreground"
                >
                  Jenis Pencarian
                </Label>
                <select
                  id="scheduler-search-type"
                  value={searchType}
                  onChange={(e) => {
                    const nextType = e.target.value as SearchType;
                    setSearchType(nextType);
                    if (nextType === "hashtag") {
                      setSelectedPlatforms((current) =>
                        current.filter((platform) => platform !== "news"),
                      );
                    }
                  }}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                >
                  <option value="keyword">Kata Kunci (Kata & Frasa)</option>
                  <option value="hashtag">Hashtag (#Tagar Sosial)</option>
                </select>
                <p className="font-sans text-[11px] text-muted-foreground">
                  Pilih apakah pencarian fokus pada frasa percakapan atau hashtag sosial.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label
                  htmlFor="scheduler-relevance-mode"
                  className="font-mono text-xs font-bold uppercase tracking-wider text-foreground"
                >
                  Filter Relevansi
                </Label>
                <select
                  id="scheduler-relevance-mode"
                  value={relevanceMode}
                  onChange={(event) =>
                    setRelevanceMode(event.target.value === "broad" ? "broad" : "strict")
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                >
                  <option value="strict">Eksplisit — aktor dan konteks lengkap</option>
                  <option value="broad">Umum — semua sebutan aktor/topik utama</option>
                </select>
                <p className="font-sans text-[11px] text-muted-foreground">
                  Mode umum tetap memakai tanggal dan mengurutkan hasil berdasarkan engagement.
                </p>
              </div>

              {/* Query Input */}
              <div className="space-y-1.5">
                <Label
                  htmlFor="scheduler-query"
                  className="font-mono text-xs font-bold uppercase tracking-wider text-foreground"
                >
                  Kata Kunci / Hashtag
                </Label>
                <textarea
                  id="scheduler-query"
                  value={queryText}
                  onChange={(e) => {
                    setQueryText(e.target.value);
                    setRecommendation(null);
                  }}
                  placeholder="prabowo, gibran, program makan gratis"
                  rows={2}
                  maxLength={1000}
                  className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                />
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-sans text-muted-foreground">
                    Pisahkan dengan koma atau baris baru.
                  </span>
                  <span
                    className={`font-mono font-bold ${parseQueries(queryText).length > 10 ? "text-destructive" : "text-muted-foreground"}`}
                  >
                    {parseQueries(queryText).length}/10 query
                  </span>
                </div>
              </div>

              <div className="space-y-3 lg:col-span-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowUrlRecommendation((current) => !current)}
                  className="gap-2"
                >
                  <Sparkles className="h-4 w-4" />
                  Rekomendasi kata kunci dari URL
                </Button>

                {showUrlRecommendation ? (
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-4">
                    <div className="flex flex-col gap-3 md:flex-row">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <Label
                          htmlFor="scheduler-recommendation-url"
                          className="font-mono text-xs font-bold uppercase tracking-wider"
                        >
                          URL berita atau postingan
                        </Label>
                        <div className="relative">
                          <Link2 className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                          <Input
                            id="scheduler-recommendation-url"
                            type="url"
                            value={recommendationSourceUrl}
                            onChange={(event) => {
                              setRecommendationSourceUrl(event.target.value);
                              setRecommendation(null);
                              recommendationMutation.reset();
                            }}
                            placeholder="https://contoh.id/berita-atau-postingan"
                            className="pl-9 font-mono text-xs"
                          />
                        </div>
                      </div>
                      <Button
                        type="button"
                        className="self-end gap-2"
                        disabled={
                          recommendationMutation.isPending ||
                          !/^https?:\/\//i.test(recommendationSourceUrl.trim())
                        }
                        onClick={() =>
                          recommendationMutation.mutate(recommendationSourceUrl.trim())
                        }
                      >
                        <Bot className="h-4 w-4" />
                        {recommendationMutation.isPending ? "Menganalisis..." : "Analisis URL"}
                      </Button>
                    </div>

                    {recommendationMutation.isError ? (
                      <p className="mt-3 text-xs text-destructive">
                        {recommendationMutation.error.message}
                      </p>
                    ) : null}

                    {recommendation ? (
                      <div className="mt-4 space-y-3 border-t border-border pt-3">
                        <div>
                          <p className="font-mono text-xs font-bold text-foreground">
                            {recommendation.title}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {recommendation.summary}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {recommendation.requiredTermGroups.map((group, index) => (
                            <Badge key={`${index}-${group.join("-")}`} variant="outline">
                              Wajib {index + 1}: {group.join(" / ")}
                            </Badge>
                          ))}
                          {recommendation.excludedTerms.length > 0 ? (
                            <Badge variant="destructive">
                              Noise ditolak: {recommendation.excludedTerms.join(", ")}
                            </Badge>
                          ) : null}
                          <Badge variant={recommendation.degraded ? "warning" : "success"}>
                            {recommendation.degraded
                              ? "Ekstraksi cadangan"
                              : `AI ${recommendation.model}`}
                          </Badge>
                        </div>
                        <div className="grid gap-2 md:grid-cols-2">
                          {(["instagram", "tiktok", "twitter", "news"] as const).map((platform) => (
                            <div key={platform} className="rounded border border-border p-2">
                              <p className="text-[10px] font-bold uppercase text-muted-foreground">
                                {platform === "news" ? "News (query berita)" : platform}
                              </p>
                              {recommendation.platformQueries[platform].map((item) => (
                                <p key={item} className="mt-1 break-words font-mono text-[11px]">
                                  {item}
                                </p>
                              ))}
                            </div>
                          ))}
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Hasil setiap engine akan disaring ulang: minimal satu istilah dari setiap
                          kelompok wajib harus muncul dan tanggal posting harus berada dalam rentang
                          yang dipilih.
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </section>

          {/* SECTION 2 — SUMBER DATA */}
          <section className="rounded-xl border border-border bg-card text-card-foreground p-6 shadow-xs space-y-5">
            <div className="flex items-center gap-2 border-b border-border pb-3">
              <Layers className="h-5 w-5 text-primary" />
              <div>
                <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
                  SEKSI 02 — SUMBER DATA
                </h3>
                <p className="font-sans text-xs text-muted-foreground">
                  Konfigurasi kanal media sosial, batasan postingan, dan rentang waktu sumber
                </p>
              </div>
            </div>

            <div className="grid gap-5 lg:grid-cols-[1fr_240px]">
              {/* Platform Selection Cards */}
              <div className="space-y-3">
                <Label className="font-mono text-xs font-bold uppercase tracking-wider text-foreground block">
                  Kanal Platform Media OSINT
                </Label>
                <div className="grid gap-3 sm:grid-cols-2">
                  {SEARCH_PLATFORM_OPTIONS.map((platform) => {
                    const isUnsupported = searchType === "hashtag" && platform === "news";
                    const isSelected = selectedPlatforms.includes(platform);

                    return (
                      <PlatformCard
                        key={platform}
                        platform={platform}
                        label={platform === "twitter" ? "Twitter / X" : platform}
                        selected={isSelected}
                        disabled={isUnsupported}
                        onToggle={() => {
                          if (isUnsupported) return;
                          setSelectedPlatforms((current) =>
                            current.includes(platform)
                              ? current.filter((p) => p !== platform)
                              : [...current, platform],
                          );
                        }}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Posts per Platform & Source Window */}
              <div className="space-y-4 rounded-xl border border-border bg-muted/30 p-4">
                <div className="space-y-1.5">
                  <Label
                    htmlFor="scheduler-limit"
                    className="font-mono text-xs font-bold uppercase tracking-wider text-foreground block"
                  >
                    Jumlah Postingan per Platform
                  </Label>
                  <Input
                    id="scheduler-limit"
                    type="number"
                    min={5}
                    max={25}
                    value={maxItems}
                    onChange={(e) =>
                      setMaxItems(Math.min(Math.max(Number(e.target.value) || 5, 5), 25))
                    }
                    className="font-mono text-xs"
                  />
                  <p className="font-sans text-[11px] text-muted-foreground">
                    Maksimal postingan per platform (5 - 25).
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label className="font-mono text-xs font-bold uppercase tracking-wider text-foreground block">
                    Rentang Waktu Sumber
                  </Label>
                  <div className="grid grid-cols-3 rounded-lg border border-border p-1 bg-background">
                    {(
                      [
                        { days: 7, label: "7 Hari" },
                        { days: 14, label: "14 Hari" },
                        { days: 30, label: "30 Hari" },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.days}
                        type="button"
                        onClick={() => {
                          const nextWindow = presetDateWindow(item.days);
                          setLookbackDays(item.days);
                          setDateFrom(nextWindow.from);
                          setDateTo(nextWindow.to);
                        }}
                        className={`h-7 rounded text-[11px] font-mono font-bold transition-all ${
                          lookbackDays === item.days
                            ? "bg-primary text-primary-foreground shadow-xs"
                            : "text-muted-foreground hover:bg-muted"
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid gap-2 pt-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="scheduler-date-from" className="text-[11px]">
                        Tanggal mulai
                      </Label>
                      <Input
                        id="scheduler-date-from"
                        type="date"
                        value={dateFrom}
                        max={dateTo || dateInputValue(new Date())}
                        onChange={(event) => setDateFrom(event.target.value)}
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="scheduler-date-to" className="text-[11px]">
                        Tanggal selesai
                      </Label>
                      <Input
                        id="scheduler-date-to"
                        type="date"
                        value={dateTo}
                        min={dateFrom}
                        max={dateInputValue(new Date())}
                        onChange={(event) => setDateTo(event.target.value)}
                        required
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    Hasil di luar {dateFrom}–{dateTo} dan hasil tanpa tanggal otomatis dibuang.
                  </p>
                </div>
              </div>
            </div>

            {/* Top Comments Settings Box */}
            {can("report.comments.enrich") && (
              <div className="rounded-xl border border-border bg-muted/40 p-4 space-y-3">
                <label className="flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeTopComments}
                    onChange={(e) => setIncludeTopComments(e.target.checked)}
                    className="h-4 w-4 rounded border-border accent-primary"
                  />
                  <span>Analisis Komentar Teratas</span>
                </label>
                <p className="font-sans text-xs text-muted-foreground">
                  Ekstraksi komentar dengan interaksi tertinggi untuk memperkaya analisis sentimen
                  dan narasi kontroversial.
                </p>

                {includeTopComments && (
                  <div className="grid gap-3 sm:grid-cols-3 border-t border-border pt-3">
                    {(["instagram", "tiktok", "twitter"] as const).map((platform) => (
                      <div
                        key={platform}
                        className={`flex min-h-16 items-center justify-between gap-3 rounded-md border border-border p-3 text-xs ${
                          selectedPlatforms.includes(platform) ? "" : "opacity-45"
                        }`}
                      >
                        <span className="font-mono font-semibold capitalize">{platform}</span>
                        <span className="text-right text-muted-foreground">
                          10/post
                          <span className="block font-semibold text-foreground">
                            hingga {maxItems * 10} komentar
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* SECTION 3 — KONFIGURASI ANALISIS AI */}
          <section className="rounded-xl border border-border bg-card text-card-foreground p-6 shadow-xs space-y-4">
            <div className="flex items-center gap-2 border-b border-border pb-3">
              <Bot className="h-5 w-5 text-purple-500" />
              <div>
                <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
                  SEKSI 03 — KONFIGURASI ANALISIS AI
                </h3>
                <p className="font-sans text-xs text-muted-foreground">
                  Instruksi prompt kontekstual untuk sintesis AI dan pembuatan laporan eksekutif
                </p>
              </div>
            </div>

            <div className="grid gap-5 lg:grid-cols-[1fr_260px]">
              <div className="space-y-1.5">
                <Label
                  htmlFor="scheduler-context"
                  className="font-mono text-xs font-bold uppercase tracking-wider text-foreground"
                >
                  Konteks Analisis AI
                </Label>
                <textarea
                  id="scheduler-context"
                  value={analysisContext}
                  onChange={(e) => setAnalysisContext(e.target.value)}
                  placeholder="Contoh: analisa respons publik terhadap kebijakan MBG dan aktor politik yang dominan."
                  rows={3}
                  maxLength={3000}
                  className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                />
              </div>

              <div className="rounded-xl border border-purple-500/20 bg-purple-500/5 p-4 space-y-2 font-mono text-xs">
                <span className="font-bold text-purple-500 uppercase block tracking-wider">
                  Spesifikasi Pipeline AI:
                </span>
                <div className="space-y-1 text-muted-foreground text-[11px]">
                  <p>
                    Model AI:{" "}
                    <strong className="text-foreground">Mengikuti konfigurasi server</strong>
                  </p>
                  <p>
                    Analisis Komentar:{" "}
                    <strong className="text-foreground">
                      {includeTopComments ? "Aktif" : "Nonaktif"}
                    </strong>
                  </p>
                  <p>
                    Maks Postingan/Eksekusi:{" "}
                    <strong className="text-foreground">
                      {maxItems * selectedPlatforms.length}
                    </strong>
                  </p>
                  <p>
                    Output Analisis:{" "}
                    <strong className="text-foreground">Laporan Eksekutif & Deck Insight</strong>
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* SECTION 4 — JADWAL EKSEKUSI */}
          <SchedulePresets
            selectedSlots={scheduleTimes}
            onSlotsChange={setScheduleTimes}
            frequencyMode={frequencyMode}
            onFrequencyModeChange={setFrequencyMode}
            triggerType={triggerType}
            onTriggerTypeChange={setTriggerType}
            intervalMinutes={intervalMinutes}
            onIntervalMinutesChange={setIntervalMinutes}
          />

          {/* SECTION 5 — RINGKASAN JADWAL (LIVE PREVIEW) */}
          <ExecutionPreviewCard
            name={name}
            investigationTitle={selectedInvestigationObj?.title}
            searchType={searchType}
            queryText={queryText}
            selectedPlatforms={selectedPlatforms}
            lookbackDays={lookbackDays}
            maxItems={maxItems}
            includeTopComments={includeTopComments}
            commentLimits={commentLimits}
            triggerType={triggerType}
            selectedSlots={scheduleTimes}
            intervalMinutes={intervalMinutes}
          />

          {/* FORM ACTION BUTTONS */}
          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setConfirmation({ kind: "cancel-create" })}
              className="font-mono text-xs"
            >
              Batal
            </Button>

            {can("scheduler.run") && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmation({ kind: "create-run" })}
                disabled={actions.create.isPending || !canSubmit}
                className="gap-2 font-mono text-xs border-primary/40 text-primary hover:bg-primary/10"
              >
                <Play className="h-3.5 w-3.5" />
                Jalankan Sekarang
              </Button>
            )}

            <Button
              type="button"
              onClick={() => setConfirmation({ kind: "create" })}
              disabled={actions.create.isPending || !canSubmit}
              className="gap-2 font-mono text-xs font-bold"
            >
              <CheckCircle2 className="h-4 w-4" />
              {actions.create.isPending ? "Menyimpan..." : "Simpan Jadwal"}
            </Button>
          </div>
        </div>
      )}

      {actions.create.error || actions.run.error || actions.stop.error || actions.remove.error ? (
        <ErrorAlert
          title="Aksi laporan harian gagal"
          message={
            actions.create.error?.message ??
            actions.run.error?.message ??
            actions.stop.error?.message ??
            actions.remove.error?.message ??
            "Unknown error"
          }
        />
      ) : null}

      {/* ── DAFTAR LAPORAN HARIAN TABLE SECTION ─────────────────────────── */}
      <section className="space-y-4 rounded-xl border border-border bg-card text-card-foreground p-6 shadow-xs">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-primary" />
            <div>
              <h2 className="font-mono text-sm font-bold uppercase tracking-wider text-foreground">
                DAFTAR LAPORAN HARIAN ({filtered.length})
              </h2>
              <p className="font-sans text-xs text-muted-foreground">
                Daftar misi scraping terjadwal, status cron, dan riwayat laporan tersimpan
              </p>
            </div>
          </div>

          <Badge variant="outline" className="font-mono text-xs">
            {filtered.length} Scheduler Terdaftar
          </Badge>
        </div>

        <div className="space-y-4">
          {visible.length === 0 ? (
            <EmptyState
              icon={<CalendarClock className="h-10 w-10 text-muted-foreground" />}
              title="Belum ada laporan harian"
              description="Jadwal scraping dan summarize AI akan tampil di sini setelah dibuat untuk investigasi aktif."
            />
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border overflow-hidden">
              {visible.map((item) => {
                const expanded = expandedId === item.id;
                const hasActiveExecution = ["RUNNING", "QUEUED"].includes(item.status);
                const isChangingExecution = actions.run.isPending || actions.stop.isPending;
                return (
                  <div key={item.id} className="bg-card p-4 transition-colors hover:bg-muted/30">
                    <div className="grid gap-4 lg:grid-cols-[1fr_200px_140px_auto] lg:items-center">
                      <button
                        type="button"
                        className="min-w-0 text-left"
                        onClick={() => setExpandedId(expanded ? null : item.id)}
                      >
                        <p className="font-mono text-xs font-bold text-foreground">{item.name}</p>
                        <p className="font-sans text-xs text-muted-foreground">
                          {item.investigation.title}
                        </p>
                        <p className="mt-1 font-mono text-[11px] text-primary">
                          {scheduleLabel(item)}
                        </p>
                      </button>
                      <div className="font-mono text-xs">
                        <p className="font-semibold text-foreground uppercase">
                          {item.triggerType}
                        </p>
                        <p className="text-muted-foreground">
                          {item.cronExpression
                            ? cronDetail(item.cronExpression, item.configuration)
                            : item.intervalSeconds
                              ? `${item.intervalSeconds / 60} menit`
                              : "Eksekusi Manual"}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {item.nextRunAt
                            ? `Berikutnya: ${new Date(item.nextRunAt).toLocaleString("id-ID")}`
                            : "Tidak ada jadwal berikutnya"}
                        </p>
                      </div>
                      <div>
                        <Badge variant={statusVariant(item.status)}>{item.status}</Badge>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1 font-mono text-xs"
                          onClick={() => setExpandedId(expanded ? null : item.id)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          {expanded ? "Tutup" : "Hasil"}
                        </Button>

                        {can("scheduler.run") && (
                          <Button
                            size="icon"
                            variant="outline"
                            className="h-8 w-8"
                            title={
                              hasActiveExecution
                                ? "Hentikan scraping aktif sebelum menjalankan ulang"
                                : "Jalankan Sekarang"
                            }
                            disabled={hasActiveExecution || isChangingExecution}
                            onClick={() => setConfirmation({ kind: "run", item })}
                          >
                            <Play className="h-3.5 w-3.5 text-primary" />
                          </Button>
                        )}

                        {hasActiveExecution && can("scheduler.pause") ? (
                          <Button
                            size="icon"
                            variant="outline"
                            className="h-8 w-8"
                            title="Hentikan scraping aktif"
                            disabled={actions.stop.isPending}
                            onClick={() => setConfirmation({ kind: "stop", item })}
                          >
                            <Square className="h-3.5 w-3.5 text-destructive" />
                          </Button>
                        ) : null}
                        {(can("scheduler.delete") || can("scheduler.manage")) && (
                          <Button
                            size="icon"
                            variant="outline"
                            className="h-8 w-8"
                            title="Hapus laporan harian"
                            disabled={actions.remove.isPending || isChangingExecution}
                            onClick={() => setConfirmation({ kind: "delete", item })}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-destructive" />
                          </Button>
                        )}
                      </div>
                    </div>

                    {expanded && (
                      <div className="mt-4 pt-4 border-t border-border">
                        <SchedulerDetail item={item} workspaceId={activeWorkspaceId} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <Pagination
            page={Math.min(page, pages)}
            totalPages={pages}
            onPageChange={setPage}
            label="Daftar laporan harian"
          />
        </div>
      </section>
      <AlertDialog
        open={Boolean(confirmation)}
        title={confirmationContent.title}
        description={confirmationContent.description}
        confirmLabel={confirmationContent.confirmLabel}
        tone={
          confirmation?.kind === "delete" || confirmation?.kind === "stop"
            ? "destructive"
            : "default"
        }
        loading={
          actions.create.isPending ||
          actions.run.isPending ||
          actions.stop.isPending ||
          actions.remove.isPending
        }
        onConfirm={confirmSchedulerAction}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
      />
    </div>
  );
}

function schedulerConfirmationContent(confirmation: SchedulerConfirmation | null) {
  if (!confirmation) {
    return { title: "", description: "", confirmLabel: "Lanjutkan" };
  }
  if (confirmation.kind === "create") {
    return {
      title: "Simpan jadwal laporan harian?",
      description:
        "Jadwal akan aktif pada waktu yang dipilih dan setiap eksekusi akan menjalankan scraping, komentar, analisis AI, serta laporan eksekutif.",
      confirmLabel: "Simpan Jadwal",
    };
  }
  if (confirmation.kind === "create-run") {
    return {
      title: "Simpan dan jalankan sekarang?",
      description:
        "Jadwal akan disimpan lalu satu eksekusi baru langsung dimasukkan ke antrean tanpa menunggu waktu cron berikutnya.",
      confirmLabel: "Simpan & Jalankan",
    };
  }
  if (confirmation.kind === "cancel-create") {
    return {
      title: "Batalkan pembuatan jadwal?",
      description: "Semua konfigurasi jadwal yang belum disimpan akan dikosongkan.",
      confirmLabel: "Batalkan",
    };
  }
  if (confirmation.kind === "run") {
    return {
      title: `Jalankan "${confirmation.item.name}" sekarang?`,
      description:
        "Eksekusi manual baru akan memakai konfigurasi scheduler ini tanpa mengubah waktu otomatis berikutnya.",
      confirmLabel: "Jalankan",
    };
  }
  if (confirmation.kind === "stop") {
    return {
      title: `Hentikan "${confirmation.item.name}"?`,
      description:
        "Eksekusi yang sedang berjalan dan seluruh job turunannya akan dibatalkan. Jadwal otomatis berikutnya tetap aktif.",
      confirmLabel: "Hentikan",
    };
  }
  if (confirmation.kind === "delete") {
    return {
      title: `Hapus "${confirmation.item.name}"?`,
      description:
        "Scheduler, antrean aktif, dan jadwal berikutnya akan dihentikan lalu dihapus. Riwayat laporan yang sudah tersimpan tetap tersedia.",
      confirmLabel: "Hapus",
    };
  }
  return { title: "", description: "", confirmLabel: "Lanjutkan" };
}

function SchedulerDetail({ item, workspaceId }: { item: SchedulerItem; workspaceId: string }) {
  const configuration = item.configuration;
  if (!configuration) {
    return <p className="text-xs font-mono text-muted-foreground">Konfigurasi belum tersedia.</p>;
  }

  const tasks = configuration.type === "engine_actor_group" ? configuration.tasks : [configuration];
  const query =
    configuration.type === "engine_actor_group"
      ? (configuration.queries ?? [configuration.query]).filter(Boolean).join(", ")
      : String(configuration.params.keyword ?? configuration.params.hashtag ?? "Parameter actor");
  const platforms = [...new Set(tasks.map((task) => task.platform))];

  return (
    <div className="space-y-4 rounded-xl border border-border bg-muted/20 p-4">
      <div>
        <div className="grid gap-3 font-mono text-xs md:grid-cols-5">
          <div>
            <p className="text-muted-foreground">Cron Expression</p>
            <p className="mt-1 font-bold text-foreground">{item.cronExpression ?? "-"}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Detail Jadwal</p>
            <p className="mt-1 text-foreground">
              {cronDetail(item.cronExpression, item.configuration)}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Target Query</p>
            <p className="mt-1 font-bold text-foreground">{query}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Platform</p>
            <p className="mt-1 text-foreground uppercase">{platforms.join(", ")}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Rentang Waktu</p>
            <p className="mt-1 font-bold text-foreground">
              {configuration.type === "engine_actor_group"
                ? `${configuration.lookbackDays} hari terakhir`
                : "Parameter actor"}
            </p>
          </div>
        </div>
        <div className="mt-4 grid gap-2 lg:grid-cols-2">
          {tasks.map((task, index) => (
            <div
              key={`${task.platform}-${task.actor}-${String(
                task.params.keyword ?? task.params.hashtag ?? index,
              )}`}
              className="rounded-lg border border-border bg-card p-3"
            >
              <div className="flex items-center justify-between gap-3">
                <p className="font-mono text-xs font-bold uppercase text-foreground">
                  {task.platform}
                </p>
                <Badge variant="info">{task.actor}</Badge>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {task.params.keyword
                  ? `Kata kunci: ${String(task.params.keyword)}`
                  : task.params.hashtag
                    ? `Hashtag: #${String(task.params.hashtag).replace(/^#/, "")}`
                    : "Parameter pencarian tersimpan"}
              </p>
            </div>
          ))}
        </div>
      </div>
      <SchedulerExecutionResults workspaceId={workspaceId} schedulerId={item.id} />
    </div>
  );
}

function SchedulerExecutionResults({
  workspaceId,
  schedulerId,
}: {
  workspaceId: string;
  schedulerId: string;
}) {
  const router = useRouter();
  const [selectedExecutionId, setSelectedExecutionId] = useState("");
  const [selectedJobPlatform, setSelectedJobPlatform] = useState<SourcePlatform | "">("");
  const [copyAlertOpen, setCopyAlertOpen] = useState(false);
  const [pdfAlertOpen, setPdfAlertOpen] = useState(false);
  const executionsQuery = useSchedulerExecutions(workspaceId, schedulerId);
  const executions = executionsQuery.data ?? [];
  const effectiveExecutionId = executions.some((execution) => execution.id === selectedExecutionId)
    ? selectedExecutionId
    : (executions[0]?.id ?? "");
  const detailQuery = useSchedulerExecutionDetail(workspaceId, schedulerId, effectiveExecutionId);
  const scheduledCommentGroups = useMemo(() => {
    const sources = detailQuery.data?.dailyReport?.sources ?? [];
    const hydratedSources = hydrateStoredSourceImages(
      sources,
      (detailQuery.data?.jobs ?? []).map((job) => job.result),
    );
    return groupStoredCommentSources(hydratedSources);
  }, [detailQuery.data?.dailyReport?.sources, detailQuery.data?.jobs]);
  const jobs = useMemo(() => detailQuery.data?.jobs ?? [], [detailQuery.data?.jobs]);
  const jobPlatformGroups = useMemo(() => {
    const groups = new Map<
      SourcePlatform,
      { platform: SourcePlatform; jobs: typeof jobs; records: number }
    >();

    jobs.forEach((job) => {
      const current = groups.get(job.platform) ?? {
        platform: job.platform,
        jobs: [],
        records: 0,
      };
      current.jobs.push(job);
      current.records += job.records;
      groups.set(job.platform, current);
    });

    return Array.from(groups.values()).sort((left, right) => {
      const leftIndex = SEARCH_PLATFORM_OPTIONS.indexOf(left.platform);
      const rightIndex = SEARCH_PLATFORM_OPTIONS.indexOf(right.platform);
      return (leftIndex === -1 ? 99 : leftIndex) - (rightIndex === -1 ? 99 : rightIndex);
    });
  }, [jobs]);
  const effectiveJobPlatform =
    jobPlatformGroups.find((group) => group.platform === selectedJobPlatform)?.platform ??
    jobPlatformGroups.find((group) =>
      group.jobs.some((job) => job.status === "completed" && job.records > 0),
    )?.platform ??
    jobPlatformGroups[0]?.platform ??
    "";
  const selectedPlatformGroup = jobPlatformGroups.find(
    (group) => group.platform === effectiveJobPlatform,
  );
  const selectedPlatformJobs = selectedPlatformGroup?.jobs ?? [];

  return (
    <section className="space-y-4 border-t border-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
            RIWAYAT HASIL EKSEKUSI LAPORAN HARIAN
          </h4>
          <p className="font-sans text-xs text-muted-foreground">
            Hasil ekstraksi tersimpan per siklus eksekusi cron
          </p>
        </div>
        {executionsQuery.isFetching ? <Badge variant="outline">Memperbarui</Badge> : null}
      </div>

      {executionsQuery.isError ? (
        <ErrorAlert
          title="Riwayat laporan harian tidak dapat dimuat"
          message={executionsQuery.error.message}
          onRetry={() => executionsQuery.refetch()}
        />
      ) : executionsQuery.isLoading ? (
        <LoadingState />
      ) : executions.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-4 font-mono text-xs text-muted-foreground">
          Laporan harian belum pernah dijalankan.
        </p>
      ) : (
        <>
          <div className="grid gap-2 lg:grid-cols-2">
            {executions.map((execution) => {
              const active = execution.id === effectiveExecutionId;
              const records = execution.jobs.reduce((total, job) => total + job.records, 0);
              return (
                <button
                  key={execution.id}
                  type="button"
                  onClick={() => {
                    setSelectedExecutionId(execution.id);
                    setSelectedJobPlatform("");
                  }}
                  className={`grid min-h-14 gap-2 rounded-lg border p-3 text-left sm:grid-cols-[1fr_auto] sm:items-center ${
                    active
                      ? "border-primary bg-primary/5 shadow-xs"
                      : "border-border bg-card hover:bg-muted/40"
                  }`}
                >
                  <span>
                    <span className="block font-mono text-xs font-bold text-foreground">
                      {new Date(execution.createdAt).toLocaleString("id-ID")}
                    </span>
                    <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground">
                      {execution.jobs.length} jobs • {records} records
                    </span>
                  </span>
                  <Badge variant={statusVariant(execution.status)}>{execution.status}</Badge>
                </button>
              );
            })}
          </div>

          {detailQuery.isError ? (
            <ErrorAlert
              title="Detail eksekusi tidak dapat dimuat"
              message={detailQuery.error.message}
              onRetry={() => detailQuery.refetch()}
            />
          ) : detailQuery.isLoading ? (
            <LoadingState />
          ) : detailQuery.data ? (
            <div className="space-y-4 rounded-xl border border-border bg-card p-4">
              {detailQuery.data.dailyReport ? (
                <div className="space-y-3 rounded-lg border border-primary/20 bg-primary/5 p-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h5 className="font-mono text-xs font-bold text-foreground">
                        {detailQuery.data.dailyReport.title}
                      </h5>
                      <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        {new Intl.DateTimeFormat("id-ID", {
                          dateStyle: "medium",
                          timeStyle: "short",
                          timeZone: "Asia/Jakarta",
                        }).format(new Date(detailQuery.data.dailyReport.updatedAt))}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 font-mono text-xs"
                        onClick={() => {
                          const report = detailQuery.data?.dailyReport;
                          if (!report) return;
                          saveExecutiveReportPdf({
                            id: report.id,
                            title: report.title,
                            status: report.status,
                            updatedAt: report.updatedAt,
                            context: report.context,
                            queries: report.queries,
                            summary: report.summary,
                            sourceOverview: report.sourceOverview,
                            controversialCommentInsights: report.controversialCommentInsights,
                            issues: report.issues,
                            findings: report.findings,
                            recommendations: report.recommendations,
                            sentiment: report.sentiment,
                            sourceCount: report.sourceCount,
                            executiveSummary: report.executiveSummary,
                            situationOverview: report.situationOverview,
                            impactAssessment: report.impactAssessment,
                            outlook: report.outlook,
                            keyJudgments: report.keyJudgments,
                            threatAssessment: report.threatAssessment,
                            indicators: report.indicators,
                            priorityActions: report.priorityActions,
                            confidence: report.confidence,
                            sources: report.sources,
                          });
                          setPdfAlertOpen(true);
                        }}
                      >
                        <Download className="h-3.5 w-3.5" />
                        Simpan PDF
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 font-mono text-xs"
                        onClick={() => {
                          const report = detailQuery.data?.dailyReport;
                          if (!report) return;
                          const date = new Intl.DateTimeFormat("en-CA", {
                            timeZone: "Asia/Jakarta",
                            year: "numeric",
                            month: "2-digit",
                            day: "2-digit",
                          }).format(new Date(report.updatedAt));
                          router.push(
                            `/monitoring?tab=daily-analysis&mode=${report.mode}&date=${date}`,
                          );
                        }}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Buka di Monitoring
                      </Button>
                      <Badge variant="info">{detailQuery.data.dailyReport.sentiment}</Badge>
                      <Badge variant="outline">
                        {detailQuery.data.dailyReport.sourceCount} posting
                      </Badge>
                      {detailQuery.data.dailyReport.failedJobs > 0 ? (
                        <Badge variant="warning">
                          {detailQuery.data.dailyReport.failedJobs} job gagal
                        </Badge>
                      ) : null}
                      {detailQuery.data.dailyReport.executiveSummary ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1 font-mono text-xs"
                          onClick={async () => {
                            const report = detailQuery.data?.dailyReport;
                            if (!report) return;
                            await copyText(
                              buildExecutiveWhatsAppBrief({
                                title: report.title,
                                context: report.context,
                                generatedAt: report.updatedAt,
                                executiveSummary: report.executiveSummary,
                                situationOverview: report.situationOverview,
                                impactAssessment: report.impactAssessment,
                                outlook: report.outlook,
                                keyJudgments: report.keyJudgments,
                                threatAssessment: report.threatAssessment,
                                priorityActions: report.priorityActions,
                                confidence: report.confidence,
                              }),
                            );
                            setCopyAlertOpen(true);
                          }}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Salin Format WA
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  <div>
                    <p className="font-mono text-[11px] font-bold text-foreground">Konteks</p>
                    <p className="mt-1 font-sans text-xs text-muted-foreground">
                      {detailQuery.data.dailyReport.context}
                    </p>
                  </div>
                  <div>
                    <p className="font-mono text-[11px] font-bold text-foreground">Ringkasan AI</p>
                    <p className="mt-1 font-sans text-xs leading-relaxed text-foreground">
                      {detailQuery.data.dailyReport.summary}
                    </p>
                  </div>
                  <div className="grid gap-3 md:grid-cols-3">
                    <DailyReportList title="Isu" items={detailQuery.data.dailyReport.issues} />
                    <DailyReportList title="Temuan" items={detailQuery.data.dailyReport.findings} />
                    <DailyReportList
                      title="Rekomendasi"
                      items={detailQuery.data.dailyReport.recommendations}
                    />
                  </div>
                </div>
              ) : null}

              {scheduledCommentGroups.length > 0 ? (
                <section className="space-y-3 border-t border-border pt-4">
                  <div>
                    <h5 className="font-mono text-xs font-bold uppercase text-foreground">
                      Posting dan komentar teratas
                    </h5>
                    <p className="mt-1 font-sans text-xs text-muted-foreground">
                      Hasil tersimpan dari eksekusi ini, dikelompokkan per platform dan posting.
                    </p>
                  </div>
                  <CommentPostResults groups={scheduledCommentGroups} />
                </section>
              ) : null}

              <SocialTopPostsPanel
                results={detailQuery.data.jobs}
                title="Top 10 postingan laporan harian"
              />

              <div className="flex flex-wrap gap-2">
                {jobPlatformGroups.map((group) => (
                  <Button
                    key={group.platform}
                    type="button"
                    size="sm"
                    variant={effectiveJobPlatform === group.platform ? "default" : "outline"}
                    className="gap-2 font-mono text-xs capitalize"
                    onClick={() => {
                      setSelectedJobPlatform(group.platform);
                    }}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    {platformLabel(group.platform)}
                    <span className="tabular-nums">{group.records}</span>
                  </Button>
                ))}
              </div>

              {selectedPlatformGroup ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
                    <h5 className="font-mono text-xs font-bold capitalize text-foreground">
                      {platformLabel(selectedPlatformGroup.platform)}
                    </h5>
                    <span className="font-mono text-xs text-muted-foreground">
                      {selectedPlatformGroup.jobs.length} jobs • {selectedPlatformGroup.records}{" "}
                      records
                    </span>
                  </div>
                  <div className="space-y-4">
                    {selectedPlatformJobs.map((job) => (
                      <div key={job.id} className="space-y-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={statusVariant(job.status)}>{job.status}</Badge>
                          <span className="font-mono text-xs text-muted-foreground">
                            {job.records} hasil untuk {job.target}
                          </span>
                        </div>
                        {job.status === "completed" && job.records > 0 ? (
                          <EngineResultView result={job} />
                        ) : (
                          <p className="rounded-lg border border-dashed border-border p-5 font-mono text-xs text-muted-foreground">
                            {job.errorMessage ??
                              "Engine selesai tetapi tidak menemukan postingan untuk kata kunci ini."}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
      <AlertDialog
        open={copyAlertOpen}
        title="Format WhatsApp Tersalin"
        description="Brief eksekutif laporan harian siap ditempel langsung ke WhatsApp."
        confirmLabel="Tutup"
        hideCancel
        tone="success"
        onConfirm={() => setCopyAlertOpen(false)}
        onOpenChange={setCopyAlertOpen}
      />
      <AlertDialog
        open={pdfAlertOpen}
        title="PDF laporan harian disimpan"
        description="Analisis AI, laporan eksekutif, sumber, dan komentar dari eksekusi terpilih sudah disimpan."
        confirmLabel="Tutup"
        hideCancel
        tone="success"
        onConfirm={() => setPdfAlertOpen(false)}
        onOpenChange={setPdfAlertOpen}
      />
    </section>
  );
}

function DailyReportList({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="font-mono text-[11px] font-bold text-foreground">{title}</p>
      {items.length > 0 ? (
        <ul className="mt-2 space-y-1 font-sans text-xs text-muted-foreground">
          {items.map((item) => (
            <li key={item}>- {item}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 font-sans text-xs text-muted-foreground">Belum ada data.</p>
      )}
    </div>
  );
}
