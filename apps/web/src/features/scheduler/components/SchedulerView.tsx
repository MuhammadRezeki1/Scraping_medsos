"use client";

import type { SourcePlatform } from "@sios/engine-contracts";
import {
  CalendarClock,
  Clock3,
  Copy,
  Download,
  Eye,
  FilePlus2,
  FileText,
  History,
  Play,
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
  RefreshCw,
  Pencil,
  Instagram,
  Music2,
  Twitter,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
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
import { Progress } from "../../../components/ui/progress";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { usePermission } from "../../auth/hooks/usePermission";
import { EngineResultView } from "../../engine/components/EngineResultView";
import { SocialTopPostsPanel } from "../../engine/components/SocialTopPostsPanel";
import {
  useDeleteSchedulerExecution,
  useSchedulerActions,
  useSchedulerExecutionDetail,
  useSchedulerExecutionStatus,
  useSchedulerExecutions,
  useSchedulers,
} from "../hooks/useSchedulers";
import type {
  CreateSchedulerInput,
  EngineActorTask,
  DailyScheduleSlot,
  SchedulerConfiguration,
  SchedulerExecutionDetail,
  SchedulerItem,
  SchedulerMissionPlatform,
  SchedulerDisplayFilter,
} from "../types/scheduler.types";
import { copyText } from "../../report/utils/executive-brief";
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
import { SchedulerDateRangePicker } from "./SchedulerDateRangePicker";
import {
  buildSchedulerWhatsAppBrief,
  saveSchedulerExecutivePdf,
} from "../utils/scheduler-report-export";
import {
  findSchedulerTimeConflict,
  formatSchedulerMinute,
  MIN_SCHEDULER_SPACING_MINUTES,
} from "../utils/scheduler-time-spacing";
const PAGE_SIZE = 8;
const REPORT_PAGE_SIZE = 5;
const REPORT_PAGE_SIZE_OPTIONS = [5, 10, 20];
const EXECUTION_HISTORY_PAGE_SIZE = 4;
const EXECUTION_HISTORY_PAGE_SIZE_OPTIONS = [4, 8, 12];
const DailyReportWorkspace = dynamic(
  () => import("./DailyReportWorkspace").then((module) => module.DailyReportWorkspace),
  { loading: () => <LoadingState /> },
);
const SEARCH_PLATFORM_OPTIONS: SourcePlatform[] = ["instagram", "tiktok", "twitter", "news"];
const SCHEDULER_POST_MIN = 1;
const SCHEDULER_POST_MAX = 50;
const TOP_COMMENTS_MAX = 50;
const SCHEDULER_SOCIAL_SESSION_CONCURRENCY = 5;
const SCHEDULER_DRAFT_VERSION = 4;
const SCHEDULER_TODAY_LIMIT_ERROR = "Tanggal selesai tidak boleh melewati hari ini";
const SCHEDULER_TODAY_LIMIT_DESCRIPTION =
  "Tanggal selesai berada setelah hari ini menurut kalender WIB. Pilih hari ini atau tanggal sebelumnya.";
const JAKARTA_TIME_ZONE = "Asia/Jakarta";

function CompactTabs({
  value,
  onValueChange,
  items,
  ariaLabel,
}: {
  value: string;
  onValueChange: (value: string) => void;
  items: Array<{ value: string; label: string; icon?: ReactNode; badge?: number }>;
  ariaLabel: string;
}) {
  return (
    <nav
      aria-label={ariaLabel}
      className="sticky top-20 z-20 rounded-xl border border-border bg-background/95 p-1.5 shadow-sm backdrop-blur"
    >
      <div className="flex gap-1 overflow-x-auto" role="tablist">
        {items.map((item) => {
          const active = item.value === value;
          return (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onValueChange(item.value)}
              className={`flex h-10 shrink-0 items-center gap-2 rounded-lg px-4 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                active
                  ? "bg-card text-foreground shadow-sm ring-1 ring-border"
                  : "text-muted-foreground hover:bg-card/60 hover:text-foreground"
              }`}
            >
              {item.icon ? <span className={active ? "text-primary" : ""}>{item.icon}</span> : null}
              <span>{item.label}</span>
              {typeof item.badge === "number" ? (
                <span
                  className={`rounded-full px-2 py-0.5 font-mono text-[10px] tabular-nums ${
                    active ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"
                  }`}
                >
                  {item.badge.toLocaleString("id-ID")}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

function futureNextRun(value: string | null, now = Date.now()): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.getTime() >= now ? parsed : null;
}

function nextRunLabel(item: SchedulerItem, now = Date.now()): string {
  const nextRun = futureNextRun(item.nextRunAt, now);
  if (nextRun) {
    return `Berikutnya: ${nextRun.toLocaleString("id-ID", { timeZone: JAKARTA_TIME_ZONE })}`;
  }
  if (
    item.nextRunAt &&
    (item.triggerType === "CRON" || item.triggerType === "INTERVAL") &&
    item.status !== "PAUSED" &&
    item.status !== "CANCELLED"
  ) {
    return "Berikutnya: sedang disinkronkan otomatis";
  }
  return "Tidak ada jadwal berikutnya";
}

interface SchedulerFormDraft {
  version: number;
  showCreate: boolean;
  editingId: string | null;
  name: string;
  triggerType: TriggerType;
  searchType: SearchType;
  queryMode: QueryMode;
  relevanceMode: RelevanceMode;
  selectedOfficialMedia: string[];
  queryText: string;
  showUrlRecommendation: boolean;
  recommendationSourceUrl: string;
  analysisContext: string;
  selectedPlatforms: SourcePlatform[];
  maxItems: number;
  lookbackDays: LookbackDays;
  dateRangeMode: DateRangeMode;
  dateFrom: string;
  dateTo: string;
  includeTopComments: boolean;
  topCommentsLimit: number;
  commentLimits: CommentBudgets;
  commentSelectionStrategy: CommentSelectionStrategy;
  scheduleTimes: DailyScheduleSlot[];
  intervalMinutes: number;
  frequencyMode: FrequencyMode;
  scheduleWeekdays: number[];
  scheduleMonthlyDay: number;
  scheduleMonthlyDays: number[];
  displayFilters: Partial<Record<SourcePlatform, SchedulerDisplayFilter>>;
  formStep?: number;
}

const SCHEDULER_FORM_STEPS = [
  { label: "Informasi", description: "Nama dan keyword" },
  { label: "Sumber Data", description: "Platform dan filter" },
  { label: "Analisis AI", description: "Konteks laporan" },
  { label: "Jadwal", description: "Waktu eksekusi" },
  { label: "Review", description: "Periksa dan simpan" },
] as const;

function schedulerDraftKey(workspaceId: string) {
  return `omega:scheduler-form-draft:v${SCHEDULER_DRAFT_VERSION}:${workspaceId}`;
}

function isExtractiveFallbackSentiment(value: string): boolean {
  const normalized = value.trim().toLocaleLowerCase("id-ID");
  return normalized.includes("ekstraktif") || normalized === "campuran/netral";
}

type SearchType = "keyword" | "hashtag";
type QueryMode = "single" | "all_terms" | "separate";
type RelevanceMode = "strict" | "broad";
type TriggerType = CreateSchedulerInput["triggerType"];

function clampSchedulerPostLimit(value: number): number {
  return Math.max(SCHEDULER_POST_MIN, Math.min(Math.trunc(value), SCHEDULER_POST_MAX));
}

function missionTaskLabel(task: string): string {
  return task
    .replace(/Misi selesai dengan cakupan parsial/giu, "Misi selesai")
    .replace(
      /\s*(?:\u00c2?\u00b7\s*)?Batch\s+\d+\s*\u00c2?\u00b7\s*\d+\/\d+\s+kandidat(?:\s*\(\d+\s+selesai\))?/iu,
      "",
    )
    .trim();
}

function missionTimelineLabel(event: string): string {
  return event
    .replace(/\s*(?:dengan\s+)?cakupan\s+parsial\b/giu, "")
    .replace(/\s+partial\b/giu, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

type LookbackDays = number;
type DateRangeMode = "rolling" | "custom";
type SocialPlatform = "instagram" | "tiktok" | "twitter";
type CommentSelectionStrategy =
  "representative" | "top_engagement" | "latest_activity" | "deep_investigation";
type CommentBudgets = Record<SocialPlatform, number>;
const DEFAULT_COMMENT_BUDGETS: CommentBudgets = {
  instagram: 100,
  tiktok: 100,
  twitter: 100,
};
const COMMENT_BUDGET_CAPS: CommentBudgets = {
  instagram: 200,
  tiktok: 200,
  twitter: 200,
};
const SOCIAL_PLATFORM_LABELS: Record<SocialPlatform, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  twitter: "X / Twitter",
};

function schedulerCommentStrategy(value: unknown): CommentSelectionStrategy {
  return value === "latest_activity" ? "latest_activity" : "top_engagement";
}
const OFFICIAL_MEDIA_OPTIONS = [
  {
    id: "detik",
    name: "Detik",
    instagram: "detikcom",
    tiktok: "detikcom",
    twitter: "detikcom",
    domain: "detik.com",
  },
  {
    id: "kompas",
    name: "Kompas",
    instagram: "kompascom",
    tiktok: "kompascom",
    twitter: "kompascom",
    domain: "kompas.com",
  },
  {
    id: "cnn",
    name: "CNN Indonesia",
    instagram: "cnnindonesia",
    tiktok: "cnnindonesia",
    twitter: "cnnindonesia",
    domain: "cnnindonesia.com",
  },
  {
    id: "tempo",
    name: "Tempo",
    instagram: "tempodotco",
    tiktok: "tempodotco",
    twitter: "tempodotco",
    domain: "tempo.co",
  },
  {
    id: "liputan6",
    name: "Liputan6",
    instagram: "liputan6",
    tiktok: "liputan6",
    twitter: "liputan6dotcom",
    domain: "liputan6.com",
  },
  {
    id: "kumparan",
    name: "Kumparan",
    instagram: "kumparan",
    tiktok: "kumparan",
    twitter: "kumparan",
    domain: "kumparan.com",
  },
  {
    id: "antara",
    name: "Antara",
    instagram: "antara.news",
    tiktok: "antaranews",
    twitter: "antaranews",
    domain: "antaranews.com",
  },
  {
    id: "metrotv",
    name: "Metro TV",
    instagram: "metrotv",
    tiktok: "metrotv",
    twitter: "metro_tv",
    domain: "metrotvnews.com",
  },
  {
    id: "tvone",
    name: "TV One",
    instagram: "tvonenews",
    tiktok: "tvonenews",
    twitter: "tvonenews",
    domain: "tvonenews.com",
  },
  {
    id: "cnbc",
    name: "CNBC Indonesia",
    instagram: "cnbcindonesia",
    tiktok: "cnbcindonesia",
    twitter: "cnbcindonesia",
    domain: "cnbcindonesia.com",
  },
  {
    id: "bisnis",
    name: "Bisnis Indonesia",
    instagram: "bisniscom",
    tiktok: "bisniscom",
    twitter: "bisniscom",
    domain: "bisnis.com",
  },
  {
    id: "kontan",
    name: "Kontan",
    instagram: "kontannews",
    tiktok: "kontannews",
    twitter: "kontannews",
    domain: "kontan.co.id",
  },
  {
    id: "republika",
    name: "Republika",
    instagram: "republikaonline",
    tiktok: "republikaonline",
    twitter: "republikaonline",
    domain: "republika.co.id",
  },
  {
    id: "beritasatu",
    name: "Beritasatu",
    instagram: "beritasatu",
    tiktok: "beritasatu",
    twitter: "beritasatu",
    domain: "beritasatu.com",
  },
  {
    id: "sindonews",
    name: "SINDOnews",
    instagram: "sindonews",
    tiktok: "sindonews",
    twitter: "sindonews",
    domain: "sindonews.com",
  },
  {
    id: "idx",
    name: "IDX Channel",
    instagram: "idx_channel",
    tiktok: "idx_channel",
    twitter: "idx_channel",
    domain: "idxchannel.com",
  },
  {
    id: "inews",
    name: "iNews",
    instagram: "officialinews",
    tiktok: "officialinews",
    twitter: "officialinewstv",
    domain: "inews.id",
  },
  {
    id: "katadata",
    name: "Katadata",
    instagram: "katadatacoid",
    tiktok: "katadatacoid",
    twitter: "katadatacoid",
    domain: "katadata.co.id",
  },
  {
    id: "inilah",
    name: "Inilah.com",
    instagram: "inilah_com",
    tiktok: "inilahcom",
    twitter: "inilahdotcom",
    domain: "inilah.com",
  },
  {
    id: "suara",
    name: "Suara.com",
    instagram: "suaradotcom",
    tiktok: "suaradotcom",
    twitter: "suaradotcom",
    domain: "suara.com",
  },
  {
    id: "kompastv",
    name: "Kompas TV",
    instagram: "kompastv",
    tiktok: "kompastv.indonesia",
    twitter: "kompastv",
    domain: "kompas.tv",
  },
] as const;
const ALL_OFFICIAL_MEDIA_IDS = OFFICIAL_MEDIA_OPTIONS.map((source) => source.id);
type SchedulerConfirmation =
  | { kind: "create" | "create-run" | "cancel-create" }
  | { kind: "run" | "stop" | "delete"; item: SchedulerItem };

function statusVariant(status: string) {
  const normalized = status.toUpperCase();
  if (normalized === "FAILED" || normalized === "CANCELLED") return "destructive";
  if (normalized === "QUEUED") return "warning";
  if (normalized === "RUNNING" || normalized === "SCHEDULED") return "info";
  if (normalized === "COMPLETED" || normalized.includes("PARTIAL")) return "success";
  return "outline";
}

function statusLabel(status: string) {
  const normalized = status.toUpperCase();
  if (normalized.includes("PARTIAL")) return "Selesai";
  return status;
}

function statusTitle(status: string) {
  return status.toUpperCase().includes("PARTIAL") ? "Eksekusi selesai." : undefined;
}

function platformLabel(platform: string) {
  if (platform === "instagram") return "Instagram";
  if (platform === "tiktok") return "TikTok";
  if (platform === "twitter") return "Twitter/X";
  if (platform === "news") return "News";
  return platform;
}

function normalizeHashtag(value: string) {
  return value
    .trim()
    .replace(/^#+/, "")
    .replace(/[^a-zA-Z0-9_]+/g, "")
    .toLocaleLowerCase();
}

function parseQueries(value: string) {
  return [
    ...new Map(
      value
        .split(",")
        .map((item) => item.trim().replace(/^#+/, ""))
        .filter(Boolean)
        .map((item) => [item.toLocaleLowerCase(), item]),
    ).values(),
  ];
}

function queryTerms(value: string) {
  return [
    ...new Set(
      value
        .toLocaleLowerCase("id-ID")
        .normalize("NFKD")
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .split(/\s+/)
        .filter((term) => term.length >= 2 && term !== "and"),
    ),
  ];
}

const QUERY_CONCEPT_ALIASES = new Map<string, string[]>([
  ["demonstrasi", ["demonstrasi", "demo"]],
  ["demo", ["demo", "demonstrasi"]],
]);

function queryRequiredTermGroups(value: string, mode: QueryMode): string[][] {
  const terms = queryTerms(value);
  if (mode !== "all_terms") return terms.length > 0 ? [[terms.join(" ")]] : [];
  return terms.map((term) => QUERY_CONCEPT_ALIASES.get(term) ?? [term]);
}

function expandedQueryTerms(value: string, mode: QueryMode): string[] {
  if (mode !== "all_terms") return [];
  const groups = queryRequiredTermGroups(value, mode);
  const primary = queryTerms(value).join(" ");
  let variants = [""];
  for (const group of groups) {
    variants = variants
      .flatMap((prefix) => group.map((term) => `${prefix} ${term}`.trim()))
      .slice(0, 12);
  }
  return variants.filter((variant) => variant !== primary).slice(0, 8);
}

function queryModeError(value: string, mode: QueryMode): string | null {
  const queries = parseQueries(value);
  if (queries.length === 0) return "Keyword wajib diisi";
  if (
    mode === "single" &&
    (queries.length !== 1 || !/^\S+$/.test(queries[0]!) || queryTerms(queries[0]!).length !== 1)
  ) {
    return "Mode Single hanya menerima satu keyword tanpa spasi";
  }
  if (mode === "all_terms" && (queries.length !== 1 || queryTerms(queries[0]!).length < 2)) {
    return "Mode AND membutuhkan minimal dua keyword tanpa koma";
  }
  if (mode === "separate" && queries.length < 2) {
    return "Mode Terpisah membutuhkan minimal dua query yang dipisahkan koma";
  }
  if (queries.length > 10) return "Maksimal 10 query";
  return null;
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

function jakartaCalendarDate(value = new Date()) {
  return new Date(value.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function presetDateWindow(lookbackDays: LookbackDays) {
  const to = jakartaCalendarDate();
  const from = new Date(`${to}T00:00:00.000Z`);
  const duration = Math.max(1, Math.trunc(lookbackDays));
  from.setUTCDate(from.getUTCDate() - (duration - 1));
  return { from: from.toISOString().slice(0, 10), to };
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
  queryMode: QueryMode,
  query: string,
  maxItems: number,
  dateFrom: string,
  dateTo: string,
  excludedTerms: string[],
  relevanceMode: RelevanceMode,
  officialMediaIds: string[],
): EngineActorTask {
  const logicalQuery = query.trim();
  const hasAndOperator = /\sAND\s/i.test(logicalQuery);
  const keyword = logicalQuery.replace(/\s+AND\s+/gi, " ").trim();
  const hashtag = normalizeHashtag(keyword);
  const queryWithHash = `#${hashtag}`;
  const expandedTerms = expandedQueryTerms(logicalQuery, queryMode);
  // Target pada form adalah target PER PLATFORM, bukan dibagi ke semua platform.
  const limit = clampSchedulerPostLimit(maxItems);
  const priority = 3;
  const timezone = "Asia/Jakarta";
  const effectiveOfficialMediaIds =
    relevanceMode === "strict" ? [...ALL_OFFICIAL_MEDIA_IDS] : officialMediaIds;
  const selectedMedia = OFFICIAL_MEDIA_OPTIONS.filter((source) =>
    effectiveOfficialMediaIds.includes(source.id),
  );
  const officialMediaParams =
    relevanceMode === "strict"
      ? {
          official_media_source_ids: effectiveOfficialMediaIds,
          official_media_accounts: selectedMedia.map((source) =>
            platform === "twitter"
              ? source.twitter
              : platform === "tiktok"
                ? source.tiktok
                : source.instagram,
          ),
          official_media_domains: selectedMedia.map((source) => source.domain),
        }
      : {};
  const dateParams = {
    schedule_query: logicalQuery,
    dataset_keyword: logicalQuery,
    query_mode: queryMode,
    ...(expandedTerms.length > 0 && !(platform === "instagram" && queryMode === "all_terms")
      ? { expanded_terms: expandedTerms }
      : {}),
    ...(platform === "tiktok"
      ? { session_concurrency: 1, use_all_sessions: true }
      : platform === "news"
        ? {}
        : {
            session_concurrency: SCHEDULER_SOCIAL_SESSION_CONCURRENCY,
            use_all_sessions: true,
          }),
    relevance_mode: relevanceMode,
    media_only: relevanceMode === "strict",
    ...officialMediaParams,
    ...(excludedTerms.length > 0 ? { excluded_terms: excludedTerms } : {}),
  };

  if (platform === "instagram") {
    // Natural AND remains one keyword search. Joining every term into one
    // hashtag (for example #jokowigibran) narrows discovery before the final
    // all-terms relevance check can run.
    return searchType === "hashtag" || (relevanceMode === "broad" && queryMode !== "all_terms")
      ? {
          type: "engine_actor",
          platform,
          actor: "hashtag_search",
          mode: "async",
          params: {
            hashtag,
            max_posts: limit,
            sort: "top",
            include_top: true,
            include_recent: true,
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
          params: { hashtag, max_posts: limit, ...dateParams },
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
        keyword: searchType === "hashtag" ? queryWithHash : hasAndOperator ? logicalQuery : keyword,
        lang: "id",
        limit,
        product: "Top",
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
      params: {
        keyword: hasAndOperator ? logicalQuery : keyword,
        max_articles: limit,
        ...dateParams,
      },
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
  queryMode: QueryMode,
  queries: string[],
  maxItems: number,
  lookbackDays: LookbackDays,
  dateRangeMode: DateRangeMode,
  dateFrom: string,
  dateTo: string,
  context: string,
  includeTopComments: boolean,
  topCommentsLimit: number,
  commentLimits: Record<"instagram" | "tiktok" | "twitter", number>,
  commentSelectionStrategy: CommentSelectionStrategy,
  scheduleTimes: DailyScheduleSlot[],
  recurrenceMode: FrequencyMode,
  scheduleWeekdays: number[],
  scheduleMonthlyDay: number,
  scheduleMonthlyDays: number[],
  displayFilters: Partial<Record<SourcePlatform, SchedulerDisplayFilter>>,
  requiredTermGroups: string[][],
  excludedTerms: string[],
  platformQueries: SearchTermRecommendation["platformQueries"] | undefined,
  recommendationSourceUrl: string,
  relevanceMode: RelevanceMode,
  officialMediaIds: string[],
): SchedulerConfiguration {
  const effectiveRequiredTermGroups =
    queryMode === "all_terms"
      ? queryRequiredTermGroups(queries[0] ?? "", queryMode)
      : requiredTermGroups;
  return {
    type: "engine_actor_group",
    searchType,
    queryMode,
    relevanceMode,
    ...(relevanceMode === "strict" ? { officialSources: [...ALL_OFFICIAL_MEDIA_IDS] } : {}),
    query: queries.join(", "),
    queries,
    lookbackDays,
    dateRangeMode,
    dateFrom,
    dateTo,
    context: context.trim(),
    ...(effectiveRequiredTermGroups.length > 0
      ? { requiredTermGroups: effectiveRequiredTermGroups }
      : {}),
    ...(excludedTerms.length > 0 ? { excludedTerms } : {}),
    ...(platformQueries ? { platformQueries } : {}),
    ...(recommendationSourceUrl.trim()
      ? { recommendationSourceUrl: recommendationSourceUrl.trim() }
      : {}),
    includeTopComments,
    topCommentsLimit,
    commentSelectionStrategy,
    targetPerPlatform: clampSchedulerPostLimit(maxItems),
    commentLimits,
    scheduleTimes,
    recurrenceMode,
    scheduleWeekdays,
    scheduleMonthlyDay,
    scheduleMonthlyDays,
    displayFilters,
    tasks: platforms.flatMap((platform) => {
      const platformTarget = clampSchedulerPostLimit(maxItems);
      const platformTerms =
        platformQueries?.[platform as keyof SearchTermRecommendation["platformQueries"]] ?? queries;
      return platformTerms.map((query: string) =>
        taskForPlatform(
          platform,
          searchType,
          queryMode,
          query,
          platformTarget,
          dateFrom,
          dateTo,
          excludedTerms,
          relevanceMode,
          relevanceMode === "strict" ? [...ALL_OFFICIAL_MEDIA_IDS] : officialMediaIds,
        ),
      );
    }),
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

function missionEta(seconds: number) {
  if (!Number.isFinite(seconds)) return "Menghitung";
  if (seconds <= 0) return "Selesai";
  if (seconds < 60) return `${seconds} detik`;
  return `${Math.ceil(seconds / 60)} menit`;
}

function missionPlatformStage(platform: SchedulerMissionPlatform) {
  if (platform.status === "partial") {
    return platform.comments.total > 0
      ? `komentar ${platform.comments.completed}/${platform.comments.total} · selesai`
      : "selesai";
  }
  if (platform.stage === "comments" && platform.comments.total > 0) {
    return `komentar ${platform.comments.completed}/${platform.comments.total}`;
  }
  if (platform.stage === "collection") return "scraping posting";
  return "selesai";
}

export function SchedulerView() {
  const router = useRouter();
  const { activeWorkspaceId } = useWorkspaceStore();
  const { can } = usePermission();
  const query = useSchedulers(activeWorkspaceId);
  const actions = useSchedulerActions(activeWorkspaceId ?? "");
  const allItems = useMemo(() => query.data ?? [], [query.data]);
  const schedulerErrorMessage =
    actions.create.error?.message ??
    actions.update.error?.message ??
    actions.run.error?.message ??
    actions.stop.error?.message ??
    actions.remove.error?.message ??
    "";
  const isTodayLimitError = schedulerErrorMessage === SCHEDULER_TODAY_LIMIT_ERROR;

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [reportPage, setReportPage] = useState(1);
  const [reportPageSize, setReportPageSize] = useState(REPORT_PAGE_SIZE);
  const [confirmation, setConfirmation] = useState<SchedulerConfirmation | null>(null);

  // UX Redesign v4.0: Default is Dashboard View (form hidden by default)
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formStep, setFormStep] = useState(0);
  const [showFormStepError, setShowFormStepError] = useState(false);

  // Form State
  const [name, setName] = useState("");
  const [triggerType, setTriggerType] = useState<TriggerType>("CRON");
  const [searchType, setSearchType] = useState<SearchType>("keyword");
  const [queryMode, setQueryMode] = useState<QueryMode>("single");
  const [relevanceMode, setRelevanceMode] = useState<RelevanceMode>("strict");
  const [selectedOfficialMedia, setSelectedOfficialMedia] = useState<string[]>([
    ...ALL_OFFICIAL_MEDIA_IDS,
  ]);
  const [queryText, setQueryText] = useState("");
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
  const [lookbackDays, setLookbackDays] = useState<LookbackDays>(30);
  const [dateRangeMode, setDateRangeMode] = useState<DateRangeMode>("rolling");
  const initialDateWindow = useMemo(() => presetDateWindow(30), []);
  const [dateFrom, setDateFrom] = useState(initialDateWindow.from);
  const [dateTo, setDateTo] = useState(initialDateWindow.to);
  const [includeTopComments, setIncludeTopComments] = useState(true);
  const [topCommentsLimit, setTopCommentsLimit] = useState(10);
  const [commentLimits, setCommentLimits] = useState<CommentBudgets>({
    ...DEFAULT_COMMENT_BUDGETS,
  });
  const [commentSelectionStrategy, setCommentSelectionStrategy] =
    useState<CommentSelectionStrategy>("top_engagement");
  const [scheduleTimes, setScheduleTimes] = useState<DailyScheduleSlot[]>([
    { hour: 8, minute: 0 },
    { hour: 20, minute: 0 },
  ]);
  const [intervalMinutes, setIntervalMinutes] = useState(60);
  const [frequencyMode, setFrequencyMode] = useState<FrequencyMode>("daily");
  const [scheduleWeekdays, setScheduleWeekdays] = useState<number[]>([1]);
  const [scheduleMonthlyDay, setScheduleMonthlyDay] = useState(1);
  const [scheduleMonthlyDays, setScheduleMonthlyDays] = useState<number[]>([1]);
  const [displayFilters, setDisplayFilters] = useState<
    Partial<Record<SourcePlatform, SchedulerDisplayFilter>>
  >({});
  const [todayLimitErrorOpen, setTodayLimitErrorOpen] = useState(false);
  const [scheduleTimeError, setScheduleTimeError] = useState<string | null>(null);
  const draftHydratedWorkspaceRef = useRef<string | null>(null);
  const recommendationMutation = useMutation({
    mutationFn: (url: string) => reportService.recommendKeywords(url),
    onSuccess: (result) => {
      setRecommendation(result);
      setSearchType("keyword");
      setQueryMode("separate");
      setQueryText(socialRecommendationQueries(result).join(", "));
      if (
        !analysisContext.trim() ||
        analysisContext ===
          "Analisa harian percakapan publik dan isu utama dari hasil scraping lintas media sosial."
      ) {
        setAnalysisContext(`Pemantauan isu berdasarkan sumber: ${result.summary}`);
      }
    },
  });

  useEffect(() => {
    if (!isTodayLimitError) return;
    const timer = window.setTimeout(() => setTodayLimitErrorOpen(true), 0);
    return () => window.clearTimeout(timer);
  }, [isTodayLimitError]);

  useEffect(() => {
    const refreshDynamicWindow = () => {
      const current = presetDateWindow(lookbackDays);
      setDateFrom((value) => (value === current.from ? value : current.from));
      setDateTo((value) => (value === current.to ? value : current.to));
    };
    refreshDynamicWindow();
    // Keep an open form/review accurate when the WIB calendar day changes.
    const timer = window.setInterval(refreshDynamicWindow, 60_000);
    return () => window.clearInterval(timer);
  }, [lookbackDays]);

  useEffect(() => {
    if (!activeWorkspaceId || draftHydratedWorkspaceRef.current === activeWorkspaceId) return;
    draftHydratedWorkspaceRef.current = activeWorkspaceId;
    const timer = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(schedulerDraftKey(activeWorkspaceId));
        if (!raw) return;
        const draft = JSON.parse(raw) as Partial<SchedulerFormDraft>;
        if (draft.version !== SCHEDULER_DRAFT_VERSION) return;
        setShowCreate(draft.showCreate === true);
        setEditingId(typeof draft.editingId === "string" ? draft.editingId : null);
        setFormStep(
          Number.isInteger(draft.formStep)
            ? Math.min(SCHEDULER_FORM_STEPS.length - 1, Math.max(0, Number(draft.formStep)))
            : 0,
        );
        setName(typeof draft.name === "string" ? draft.name : "");
        setTriggerType(draft.triggerType === "INTERVAL" ? "INTERVAL" : "CRON");
        setSearchType("keyword");
        setQueryMode(
          draft.queryMode === "all_terms" || draft.queryMode === "separate"
            ? draft.queryMode
            : "single",
        );
        setRelevanceMode(draft.relevanceMode === "broad" ? "broad" : "strict");
        setSelectedOfficialMedia(
          Array.isArray(draft.selectedOfficialMedia)
            ? draft.selectedOfficialMedia.filter(
                (value): value is string => typeof value === "string",
              )
            : [...ALL_OFFICIAL_MEDIA_IDS],
        );
        setQueryText(typeof draft.queryText === "string" ? draft.queryText : "");
        setShowUrlRecommendation(draft.showUrlRecommendation === true);
        setRecommendationSourceUrl(
          typeof draft.recommendationSourceUrl === "string" ? draft.recommendationSourceUrl : "",
        );
        setAnalysisContext(
          typeof draft.analysisContext === "string"
            ? draft.analysisContext
            : "Analisa harian percakapan publik dan isu utama dari hasil scraping lintas media sosial.",
        );
        setSelectedPlatforms(
          Array.isArray(draft.selectedPlatforms)
            ? draft.selectedPlatforms.filter((value): value is SourcePlatform =>
                SEARCH_PLATFORM_OPTIONS.includes(value as SourcePlatform),
              )
            : [...SEARCH_PLATFORM_OPTIONS],
        );
        setMaxItems(Number.isFinite(draft.maxItems) ? Number(draft.maxItems) : 20);
        const restoredMode: DateRangeMode = draft.dateRangeMode === "custom" ? "custom" : "rolling";
        const restoredCustomDays =
          restoredMode === "custom" &&
          typeof draft.dateFrom === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(draft.dateFrom) &&
          typeof draft.dateTo === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(draft.dateTo) &&
          draft.dateFrom <= draft.dateTo
            ? dateWindow(draft.dateFrom, draft.dateTo).days
            : null;
        const restoredDays = restoredCustomDays ?? Number(draft.lookbackDays);
        const restoredLookback =
          Number.isInteger(restoredDays) && restoredDays > 0 ? restoredDays : 30;
        setLookbackDays(restoredLookback);
        setDateRangeMode(restoredMode);
        const fallbackWindow = presetDateWindow(restoredLookback);
        setDateFrom(fallbackWindow.from);
        setDateTo(fallbackWindow.to);
        setIncludeTopComments(draft.includeTopComments !== false);
        setTopCommentsLimit(
          Math.min(TOP_COMMENTS_MAX, Math.max(1, Math.trunc(Number(draft.topCommentsLimit) || 10))),
        );
        setCommentLimits({ ...DEFAULT_COMMENT_BUDGETS, ...draft.commentLimits });
        setCommentSelectionStrategy(schedulerCommentStrategy(draft.commentSelectionStrategy));
        setScheduleTimes(
          Array.isArray(draft.scheduleTimes) && draft.scheduleTimes.length > 0
            ? draft.scheduleTimes.slice(0, 2)
            : [
                { hour: 8, minute: 0 },
                { hour: 20, minute: 0 },
              ],
        );
        setIntervalMinutes(
          Number.isFinite(draft.intervalMinutes) ? Number(draft.intervalMinutes) : 60,
        );
        setFrequencyMode(
          draft.frequencyMode === "weekly" || draft.frequencyMode === "monthly"
            ? draft.frequencyMode
            : "daily",
        );
        setScheduleWeekdays(Array.isArray(draft.scheduleWeekdays) ? draft.scheduleWeekdays : [1]);
        setScheduleMonthlyDay(Math.min(28, Math.max(1, Number(draft.scheduleMonthlyDay) || 1)));
        setScheduleMonthlyDays(
          Array.isArray(draft.scheduleMonthlyDays) && draft.scheduleMonthlyDays.length > 0
            ? [
                ...new Set(
                  draft.scheduleMonthlyDays.map(Number).filter((day) => day >= 1 && day <= 31),
                ),
              ].slice(0, 10)
            : [1],
        );
        setDisplayFilters(draft.displayFilters ?? {});
      } catch {
        window.localStorage.removeItem(schedulerDraftKey(activeWorkspaceId));
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (
      !activeWorkspaceId ||
      draftHydratedWorkspaceRef.current !== activeWorkspaceId ||
      !showCreate
    ) {
      return;
    }
    const draft: SchedulerFormDraft = {
      version: SCHEDULER_DRAFT_VERSION,
      showCreate: true,
      editingId,
      name,
      triggerType,
      searchType,
      queryMode,
      relevanceMode,
      selectedOfficialMedia,
      queryText,
      showUrlRecommendation,
      recommendationSourceUrl,
      analysisContext,
      selectedPlatforms,
      maxItems,
      lookbackDays,
      dateRangeMode,
      dateFrom,
      dateTo,
      includeTopComments,
      topCommentsLimit,
      commentLimits,
      commentSelectionStrategy,
      scheduleTimes,
      intervalMinutes,
      frequencyMode,
      scheduleWeekdays,
      scheduleMonthlyDay,
      scheduleMonthlyDays,
      displayFilters,
      formStep,
    };
    window.localStorage.setItem(schedulerDraftKey(activeWorkspaceId), JSON.stringify(draft));
  }, [
    activeWorkspaceId,
    showCreate,
    editingId,
    name,
    triggerType,
    searchType,
    queryMode,
    relevanceMode,
    selectedOfficialMedia,
    queryText,
    showUrlRecommendation,
    recommendationSourceUrl,
    analysisContext,
    selectedPlatforms,
    maxItems,
    lookbackDays,
    dateRangeMode,
    dateFrom,
    dateTo,
    includeTopComments,
    topCommentsLimit,
    commentLimits,
    commentSelectionStrategy,
    scheduleTimes,
    intervalMinutes,
    frequencyMode,
    scheduleWeekdays,
    scheduleMonthlyDay,
    scheduleMonthlyDays,
    displayFilters,
    formStep,
  ]);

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
      .map((item) => futureNextRun(item.nextRunAt))
      .filter((value): value is Date => value !== null)
      .map((value) => value.getTime())
      .sort((a, b) => a - b);
    return upcoming.length > 0
      ? new Date(upcoming[0]!).toLocaleTimeString("id-ID", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: JAKARTA_TIME_ZONE,
        }) + " WIB"
      : "-";
  }, [allItems]);

  const filtered = useMemo(() => {
    return allItems.filter((item) => {
      const matchesStatus = statusFilter === "ALL" || item.status === statusFilter;
      const matchesSearch = `${item.name} ${scheduleLabel(item)}`
        .toLowerCase()
        .includes(search.toLowerCase());
      return matchesStatus && matchesSearch;
    });
  }, [allItems, search, statusFilter]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const reportItems = useMemo(
    () => allItems.filter((item) => Boolean(item.activeMission)),
    [allItems],
  );
  const reportPages = Math.max(1, Math.ceil(reportItems.length / reportPageSize));
  const normalizedReportPage = Math.min(reportPage, reportPages);
  const visibleReportItems = reportItems.slice(
    (normalizedReportPage - 1) * reportPageSize,
    normalizedReportPage * reportPageSize,
  );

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
    setEditingId(null);
    setFormStep(0);
    setShowFormStepError(false);
    setName("");
    setTriggerType("CRON");
    setSearchType("keyword");
    setQueryMode("single");
    setRelevanceMode("strict");
    setSelectedOfficialMedia([...ALL_OFFICIAL_MEDIA_IDS]);
    setQueryText("");
    setShowUrlRecommendation(false);
    setRecommendationSourceUrl("");
    setRecommendation(null);
    recommendationMutation.reset();
    setAnalysisContext(
      "Analisa harian percakapan publik dan isu utama dari hasil scraping lintas media sosial.",
    );
    setSelectedPlatforms(["instagram", "tiktok", "twitter", "news"]);
    setMaxItems(20);
    setLookbackDays(30);
    setDateRangeMode("rolling");
    const nextWindow = presetDateWindow(30);
    setDateFrom(nextWindow.from);
    setDateTo(nextWindow.to);
    setIncludeTopComments(true);
    setTopCommentsLimit(10);
    setCommentLimits({ ...DEFAULT_COMMENT_BUDGETS });
    setCommentSelectionStrategy("top_engagement");
    setScheduleTimes([
      { hour: 8, minute: 0 },
      { hour: 20, minute: 0 },
    ]);
    setIntervalMinutes(60);
    setFrequencyMode("daily");
    setScheduleWeekdays([1]);
    setScheduleMonthlyDay(1);
    setScheduleMonthlyDays([1]);
    setDisplayFilters({});
  };

  const clearSchedulerDraft = () => {
    if (!activeWorkspaceId) return;
    window.localStorage.removeItem(schedulerDraftKey(activeWorkspaceId));
  };

  const closeCreateForm = () => {
    clearSchedulerDraft();
    setShowCreate(false);
    resetForm();
  };

  const editSchedule = (item: SchedulerItem) => {
    const configuration = item.configuration;
    if (!configuration || configuration.type !== "engine_actor_group") return;
    setEditingId(item.id);
    setName(item.name);
    setTriggerType(item.triggerType === "INTERVAL" ? "INTERVAL" : "CRON");
    setSearchType("keyword");
    const configuredQueries = configuration.queries ?? [configuration.query];
    setQueryMode(
      configuration.queryMode ??
        (configuredQueries.length > 1
          ? "separate"
          : queryTerms(configuredQueries[0] ?? "").length > 1
            ? "all_terms"
            : "single"),
    );
    setRelevanceMode(configuration.relevanceMode ?? "strict");
    setSelectedOfficialMedia(
      configuration.officialSources?.length
        ? configuration.officialSources
        : [...ALL_OFFICIAL_MEDIA_IDS],
    );
    setQueryText((configuration.queries ?? [configuration.query]).filter(Boolean).join(", "));
    setAnalysisContext(configuration.context ?? "");
    setSelectedPlatforms([...new Set(configuration.tasks.map((task) => task.platform))]);
    const firstLimit = configuration.tasks
      .map((task) => Number(task.params.max_posts ?? task.params.max_articles ?? task.params.limit))
      .find((value) => Number.isFinite(value) && value > 0);
    setMaxItems(
      Math.min(
        SCHEDULER_POST_MAX,
        Math.max(
          SCHEDULER_POST_MIN,
          Math.trunc(Number(configuration.targetPerPlatform ?? firstLimit ?? SCHEDULER_POST_MIN)),
        ),
      ),
    );
    setLookbackDays(configuration.lookbackDays);
    setDateRangeMode(
      configuration.dateRangeMode ??
        (configuration.dateTo < jakartaCalendarDate() ? "custom" : "rolling"),
    );
    setDateFrom(configuration.dateFrom);
    setDateTo(configuration.dateTo);
    setIncludeTopComments(configuration.includeTopComments === true);
    setTopCommentsLimit(
      Math.min(
        TOP_COMMENTS_MAX,
        Math.max(1, Math.trunc(Number(configuration.topCommentsLimit) || 10)),
      ),
    );
    setCommentLimits({
      instagram: Math.min(
        COMMENT_BUDGET_CAPS.instagram,
        Math.max(1, Math.trunc(Number(configuration.commentLimits?.instagram ?? 100))),
      ),
      tiktok: Math.min(
        COMMENT_BUDGET_CAPS.tiktok,
        Math.max(1, Math.trunc(Number(configuration.commentLimits?.tiktok ?? 100))),
      ),
      twitter: Math.min(
        COMMENT_BUDGET_CAPS.twitter,
        Math.max(1, Math.trunc(Number(configuration.commentLimits?.twitter ?? 100))),
      ),
    });
    setCommentSelectionStrategy(schedulerCommentStrategy(configuration.commentSelectionStrategy));
    setScheduleTimes((configuration.scheduleTimes ?? []).slice(0, 2));
    setFrequencyMode(configuration.recurrenceMode ?? "daily");
    setScheduleWeekdays(
      configuration.scheduleWeekdays?.length ? configuration.scheduleWeekdays : [1],
    );
    setScheduleMonthlyDay(configuration.scheduleMonthlyDay ?? 1);
    setScheduleMonthlyDays(
      configuration.scheduleMonthlyDays?.length
        ? configuration.scheduleMonthlyDays.slice(0, 10)
        : [configuration.scheduleMonthlyDay ?? 1],
    );
    setDisplayFilters(configuration.displayFilters ?? {});
    setShowCreate(true);
    setFormStep(0);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const submit = (runImmediately = false) => {
    const normalizedQueries = parseQueries(queryText);
    const effectiveDateWindow = presetDateWindow(lookbackDays);
    if (
      !name.trim() ||
      queryModeError(queryText, queryMode) !== null ||
      selectedPlatforms.length === 0
    ) {
      return;
    }
    if (
      !effectiveDateWindow.from ||
      !effectiveDateWindow.to ||
      effectiveDateWindow.from > effectiveDateWindow.to ||
      effectiveDateWindow.to > jakartaCalendarDate()
    )
      return;
    if (
      triggerType === "CRON" &&
      (scheduleTimes.length === 0 || (frequencyMode === "weekly" && scheduleWeekdays.length === 0))
    )
      return;
    const cronSuffix =
      frequencyMode === "weekly"
        ? `* * ${scheduleWeekdays.join(",")}`
        : frequencyMode === "monthly"
          ? `${scheduleMonthlyDays.join(",")} * *`
          : "* * *";
    const cronExpression =
      triggerType === "CRON"
        ? `${scheduleTimes[0]!.minute} ${scheduleTimes[0]!.hour} ${cronSuffix}`
        : undefined;

    const configuration = buildGroupConfiguration(
      selectedPlatforms,
      searchType,
      queryMode,
      normalizedQueries,
      maxItems,
      lookbackDays,
      dateRangeMode,
      effectiveDateWindow.from,
      effectiveDateWindow.to,
      analysisContext,
      can("report.comments.enrich") && includeTopComments,
      topCommentsLimit,
      commentLimits,
      commentSelectionStrategy,
      scheduleTimes,
      frequencyMode,
      scheduleWeekdays,
      scheduleMonthlyDay,
      scheduleMonthlyDays,
      displayFilters,
      recommendation?.requiredTermGroups ?? [],
      recommendation?.excludedTerms ?? [],
      recommendation?.platformQueries,
      recommendation ? recommendationSourceUrl : "",
      relevanceMode,
      selectedOfficialMedia,
    );
    const timingConflict = findSchedulerTimeConflict(
      { triggerType, cronExpression: cronExpression ?? null, configuration },
      allItems.filter((item) => item.id !== editingId),
    );
    if (timingConflict) {
      setScheduleTimeError(
        timingConflict.existing
          ? `Waktu ${formatSchedulerMinute(timingConflict.candidateMinutes)} WIB berdekatan dengan jadwal "${timingConflict.existing.name}" pada ${formatSchedulerMinute(timingConflict.existingMinutes)} WIB. Jarak minimal antar jadwal adalah ${MIN_SCHEDULER_SPACING_MINUTES} menit.`
          : `Jarak antar waktu dalam satu jadwal harus minimal ${MIN_SCHEDULER_SPACING_MINUTES} menit.`,
      );
      return;
    }
    setScheduleTimeError(null);
    const input: CreateSchedulerInput = {
      name: name.trim(),
      triggerType,
      priority: "NORMAL",
      ...(cronExpression ? { cronExpression } : {}),
      ...(triggerType === "INTERVAL" ? { intervalSeconds: intervalMinutes * 60 } : {}),
      configuration,
    };
    if (editingId) {
      const schedulerId = editingId;
      actions.update.mutate(
        { id: schedulerId, input },
        {
          onSuccess: (updated) => {
            if (runImmediately) {
              actions.run.mutate(updated.id || schedulerId, {
                onSuccess: closeCreateForm,
              });
              return;
            }
            closeCreateForm();
          },
        },
      );
      return;
    }
    actions.create.mutate(input, {
      onSuccess: (created) => {
        if (runImmediately) actions.run.mutate(created.id);
        closeCreateForm();
      },
    });
  };

  const canSubmit =
    Boolean(
      name.trim() &&
      queryModeError(queryText, queryMode) === null &&
      selectedPlatforms.length > 0 &&
      Boolean(dateFrom) &&
      Boolean(dateTo) &&
      dateFrom <= dateTo &&
      dateTo <= jakartaCalendarDate(),
    ) &&
    (triggerType !== "CRON" ||
      (scheduleTimes.length > 0 && (frequencyMode !== "weekly" || scheduleWeekdays.length > 0)));

  const formStepReady = [
    Boolean(name.trim() && queryModeError(queryText, queryMode) === null),
    Boolean(
      selectedPlatforms.length > 0 &&
      dateFrom &&
      dateTo &&
      dateFrom <= dateTo &&
      dateTo <= jakartaCalendarDate(),
    ),
    true,
    triggerType !== "CRON" ||
      (scheduleTimes.length > 0 && (frequencyMode !== "weekly" || scheduleWeekdays.length > 0)),
    canSubmit,
  ];
  const formStepError = [
    !name.trim()
      ? "Isi nama pantauan terlebih dahulu."
      : (queryModeError(queryText, queryMode) ?? ""),
    selectedPlatforms.length === 0
      ? "Pilih minimal satu platform."
      : !dateFrom || !dateTo || dateFrom > dateTo || dateTo > jakartaCalendarDate()
        ? "Periksa kembali rentang tanggal sumber."
        : "",
    "",
    triggerType === "CRON" && scheduleTimes.length === 0
      ? "Tambahkan minimal satu waktu eksekusi."
      : triggerType === "CRON" && frequencyMode === "weekly" && scheduleWeekdays.length === 0
        ? "Pilih minimal satu hari untuk jadwal mingguan."
        : "",
    "",
  ];

  const moveFormStep = (nextStep: number) => {
    const bounded = Math.min(SCHEDULER_FORM_STEPS.length - 1, Math.max(0, nextStep));
    setFormStep(bounded);
    setShowFormStepError(false);
    window.requestAnimationFrame(() => {
      document.getElementById("scheduler-form-wizard")?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  };

  const confirmationContent = schedulerConfirmationContent(confirmation);
  const confirmSchedulerAction = () => {
    if (!confirmation) return;
    if (confirmation.kind === "create") submit(false);
    if (confirmation.kind === "create-run") submit(true);
    if (confirmation.kind === "cancel-create") {
      closeCreateForm();
    }
    if (confirmation.kind === "run") actions.run.mutate(confirmation.item.id);
    if (confirmation.kind === "stop") actions.stop.mutate(confirmation.item.id);
    if (confirmation.kind === "delete") {
      const item = confirmation.item;
      actions.remove.mutate(item.id);
    }
    setConfirmation(null);
  };

  return (
    <div className="space-y-6 pb-12">
      <CompactTabs
        value={showCreate ? "create" : "schedule"}
        ariaLabel="Navigasi Schedule Report"
        items={[
          {
            value: "schedule",
            label: "Schedule Report",
            icon: <CalendarClock className="h-4 w-4" />,
            badge: totalCount,
          },
          ...(can("scheduler.create") || editingId
            ? [
                {
                  value: "create",
                  label: editingId ? "Edit Laporan Harian" : "Buat Laporan Harian",
                  icon: <FilePlus2 className="h-4 w-4" />,
                },
              ]
            : []),
        ]}
        onValueChange={(value) => {
          if (value === "create") {
            setShowCreate(true);
            return;
          }
          setShowCreate(false);
          if (!activeWorkspaceId) return;
          try {
            const key = schedulerDraftKey(activeWorkspaceId);
            const raw = window.localStorage.getItem(key);
            if (!raw) return;
            const draft = JSON.parse(raw) as Partial<SchedulerFormDraft>;
            window.localStorage.setItem(key, JSON.stringify({ ...draft, showCreate: false }));
          } catch {
            window.localStorage.removeItem(schedulerDraftKey(activeWorkspaceId));
          }
        }}
      />

      {!showCreate ? (
        <>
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
              <span className="font-sans text-[11px] text-muted-foreground">
                Waktu Jakarta (WIB)
              </span>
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
                  placeholder="Cari pantauan issue atau keyword..."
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
            </div>
          </div>
        </>
      ) : null}

      {/* ── SECTION FORM CREATION (CONDITIONALLY RENDERED) ───────────────── */}
      {showCreate && (
        <div
          id="scheduler-form-wizard"
          className="scroll-mt-4 space-y-5 rounded-2xl border border-primary/30 bg-primary/5 p-4 shadow-sm sm:p-6"
        >
          {/* Form Header */}
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div>
              <h2 className="font-mono text-base font-extrabold text-foreground">
                Scheduled Collection Planner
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
              onClick={() => setConfirmation({ kind: "cancel-create" })}
              className="font-mono text-xs text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4 mr-1" />
              Batal
            </Button>
          </div>

          <nav aria-label="Tahapan pembuatan pantauan harian">
            <ol className="grid grid-cols-5 overflow-hidden rounded-xl border border-border bg-card">
              {SCHEDULER_FORM_STEPS.map((step, index) => {
                const active = formStep === index;
                const complete = index < formStep;
                return (
                  <li key={step.label} className="min-w-0 border-r border-border last:border-r-0">
                    <button
                      type="button"
                      onClick={() => moveFormStep(index)}
                      className={`flex w-full items-center gap-2 px-2 py-3 text-left transition-colors sm:px-4 ${
                        active
                          ? "bg-primary text-primary-foreground"
                          : "bg-card text-muted-foreground hover:bg-muted/60"
                      }`}
                      aria-current={active ? "step" : undefined}
                    >
                      <span
                        className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border font-mono text-[11px] font-bold ${
                          active
                            ? "border-primary-foreground/50 bg-primary-foreground/10"
                            : complete
                              ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-500"
                              : "border-border"
                        }`}
                      >
                        {complete ? <CheckCircle2 className="h-4 w-4" /> : index + 1}
                      </span>
                      <span className="hidden min-w-0 sm:block">
                        <span className="block truncate font-mono text-xs font-bold">
                          {step.label}
                        </span>
                        <span
                          className={`block truncate text-[10px] ${
                            active ? "text-primary-foreground/75" : "text-muted-foreground"
                          }`}
                        >
                          {step.description}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <div className="mt-2 flex items-center justify-between px-1 sm:hidden">
              <span className="font-mono text-xs font-bold">
                Langkah {formStep + 1} dari {SCHEDULER_FORM_STEPS.length}
              </span>
              <span className="text-xs text-muted-foreground">
                {SCHEDULER_FORM_STEPS[formStep]?.label}
              </span>
            </div>
          </nav>

          {/* SECTION 1 — INFORMASI LAPORAN */}
          {formStep === 0 ? (
            <section className="rounded-xl border border-border bg-card text-card-foreground p-6 shadow-xs space-y-4">
              <div className="flex items-center gap-2 border-b border-border pb-3">
                <Radio className="h-5 w-5 text-primary animate-pulse" />
                <div>
                  <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
                    SEKSI 01 — INFORMASI LAPORAN
                  </h3>
                  <p className="font-sans text-xs text-muted-foreground">
                    Identifikasi target monitoring, nama laporan eksekutif, dan jenis pencarian
                    OSINT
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
                    Nama Pantauan Issue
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

                <div className="space-y-1.5">
                  <Label className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
                    Jenis Pencarian
                  </Label>
                  <div className="flex h-9 items-center rounded-md border border-primary/40 bg-primary/10 px-3 font-mono text-xs text-primary">
                    Kata kunci dan frasa
                  </div>
                  <p className="font-sans text-[11px] text-muted-foreground">
                    Pencarian menggunakan kata kunci atau frasa pada seluruh kanal yang dipilih.
                  </p>
                </div>

                {searchType === "keyword" ? (
                  <div className="space-y-1.5 md:col-span-2">
                    <Label className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
                      Mode Keyword
                    </Label>
                    <div className="grid grid-cols-3 rounded-md border border-input bg-background p-1">
                      {(
                        [
                          ["single", "Single"],
                          ["all_terms", "AND"],
                          ["separate", "Terpisah"],
                        ] as const
                      ).map(([mode, label]) => (
                        <Button
                          key={mode}
                          type="button"
                          variant={queryMode === mode ? "default" : "ghost"}
                          size="sm"
                          className="h-8 rounded-sm text-xs"
                          onClick={() => {
                            setQueryMode(mode);
                            setRecommendation(null);
                          }}
                        >
                          {label}
                        </Button>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="space-y-1.5">
                  <Label
                    htmlFor="scheduler-relevance-mode"
                    className="font-mono text-xs font-bold uppercase tracking-wider text-foreground"
                  >
                    Cakupan Sumber
                  </Label>
                  <select
                    id="scheduler-relevance-mode"
                    value={relevanceMode}
                    onChange={(event) =>
                      setRelevanceMode(event.target.value === "broad" ? "broad" : "strict")
                    }
                    className="h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                  >
                    <option value="strict">Media Resmi - seluruh sumber terverifikasi</option>
                    <option value="broad">Umum - akun publik dan media resmi</option>
                  </select>
                  <p className="font-sans text-[11px] text-muted-foreground">
                    Pilihan ini mengatur sumber akun. Aturan kecocokan keyword mengikuti mode di
                    atas.
                  </p>
                </div>

                {relevanceMode === "strict" ? (
                  <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4 md:col-span-2">
                    <p className="font-mono text-xs font-bold uppercase text-foreground">
                      Seluruh Media Resmi Aktif
                    </p>
                    <p className="text-[11px] leading-5 text-muted-foreground">
                      Schedule akan mencari ke seluruh {OFFICIAL_MEDIA_OPTIONS.length} sumber
                      terverifikasi, lalu menampilkan posting relevan dengan total views, komentar,
                      likes, dan shares tertinggi.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {OFFICIAL_MEDIA_OPTIONS.map((source) => (
                        <span
                          key={source.id}
                          className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] text-foreground"
                        >
                          {source.name}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Query Input */}
                <div className="space-y-1.5">
                  <Label
                    htmlFor="scheduler-query"
                    className="font-mono text-xs font-bold uppercase tracking-wider text-foreground"
                  >
                    Kata Kunci / Frasa
                  </Label>
                  <textarea
                    id="scheduler-query"
                    value={queryText}
                    onChange={(e) => {
                      setQueryText(e.target.value);
                      setRecommendation(null);
                    }}
                    placeholder={
                      queryMode === "single"
                        ? "Masukkan satu kata tanpa spasi, contoh: Jokowi"
                        : queryMode === "all_terms"
                          ? "Contoh: Prabowo Keracunan Program MBG"
                          : "Contoh: Polemik Data Desil, Bansos Tidak Tepat Sasaran"
                    }
                    rows={2}
                    maxLength={1000}
                    className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                  />
                  <div className="flex items-center justify-between text-[11px]">
                    <span
                      className={`font-sans ${queryModeError(queryText, queryMode) ? "text-destructive" : "text-muted-foreground"}`}
                    >
                      {queryModeError(queryText, queryMode) ??
                        (queryMode === "single"
                          ? "Satu keyword tanpa spasi."
                          : queryMode === "all_terms"
                            ? "Semua keyword wajib muncul; AND diterapkan otomatis."
                            : "Setiap query dipisahkan koma dan memiliki hasil masing-masing.")}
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
                            {(["instagram", "tiktok", "twitter", "news"] as const).map(
                              (platform) => (
                                <div key={platform} className="rounded border border-border p-2">
                                  <p className="text-[10px] font-bold uppercase text-muted-foreground">
                                    {platform === "news" ? "News (query berita)" : platform}
                                  </p>
                                  {recommendation.platformQueries[platform].map((item) => (
                                    <p
                                      key={item}
                                      className="mt-1 break-words font-mono text-[11px]"
                                    >
                                      {item}
                                    </p>
                                  ))}
                                </div>
                              ),
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            Hasil setiap engine akan disaring ulang: minimal satu istilah dari
                            setiap kelompok wajib harus muncul dan tanggal posting harus berada
                            dalam rentang yang dipilih.
                          </p>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            </section>
          ) : null}

          {/* SECTION 2 — SUMBER DATA */}
          {formStep === 1 ? (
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
                      Jumlah Postingan per Keyword / Platform
                    </Label>
                    <Input
                      id="scheduler-limit"
                      type="number"
                      min={SCHEDULER_POST_MIN}
                      max={SCHEDULER_POST_MAX}
                      value={maxItems}
                      onChange={(e) =>
                        setMaxItems(
                          clampSchedulerPostLimit(Number(e.target.value) || SCHEDULER_POST_MIN),
                        )
                      }
                      className="font-mono text-xs"
                    />
                    <p className="font-sans text-[11px] text-muted-foreground">
                      Top 1-50 postingan untuk setiap keyword pada setiap platform setelah filter,
                      deduplikasi, dan ranking kandidat. Engine tetap mengambil sekitar 300 kandidat
                      meskipun target tampilan di bawah 30.
                    </p>
                  </div>

                  <div className="space-y-4 border-t border-border pt-5">
                    <Label className="font-mono text-sm font-bold uppercase tracking-wider text-foreground block">
                      Filter tampilan hasil (opsional)
                    </Label>
                    <p className="text-xs leading-5 text-muted-foreground">
                      Hanya menyaring hasil yang ditampilkan di schedule. Pengambilan engine tetap
                      berjalan seperti biasa.
                    </p>
                    <div className="space-y-3">
                      {(["instagram", "tiktok", "twitter"] as const).map((platform) => {
                        const PlatformIcon =
                          platform === "instagram"
                            ? Instagram
                            : platform === "tiktok"
                              ? Music2
                              : Twitter;
                        return (
                          <div
                            key={platform}
                            className="space-y-3 rounded-xl border border-border bg-background/60 p-4"
                          >
                            <div className="flex items-center gap-3">
                              <span className="grid h-9 w-9 place-items-center rounded-lg border border-border bg-muted/60 text-primary">
                                <PlatformIcon className="h-5 w-5" aria-hidden="true" />
                              </span>
                              <span className="font-mono text-sm font-bold uppercase text-foreground">
                                {platform === "twitter" ? "Twitter / X" : platform}
                              </span>
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                              {(
                                [
                                  ["minLikes", "Like minimum"],
                                  ["minComments", "Komentar minimum"],
                                ] as const
                              ).map(([key, label]) => (
                                <Input
                                  key={key}
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  placeholder={label}
                                  value={displayFilters[platform]?.[key] ?? ""}
                                  onWheel={(event) => event.currentTarget.blur()}
                                  onChange={(event) => {
                                    const value =
                                      event.target.value === ""
                                        ? undefined
                                        : Math.max(0, Math.trunc(Number(event.target.value)));
                                    setDisplayFilters((current) => ({
                                      ...current,
                                      [platform]: { ...current[platform], [key]: value },
                                    }));
                                  }}
                                  className="h-10 font-mono text-xs"
                                />
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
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
                            setDateRangeMode("rolling");
                            setDateFrom(nextWindow.from);
                            setDateTo(nextWindow.to);
                          }}
                          className={`h-7 rounded text-[11px] font-mono font-bold transition-all ${
                            dateRangeMode === "rolling" && lookbackDays === item.days
                              ? "bg-primary text-primary-foreground shadow-xs"
                              : "text-muted-foreground hover:bg-muted"
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                    <div className="pt-2">
                      <SchedulerDateRangePicker
                        from={dateFrom}
                        to={dateTo}
                        max={jakartaCalendarDate()}
                        onApply={(range) => {
                          const selectedDays = dateWindow(range.from, range.to).days;
                          const currentWindow = presetDateWindow(selectedDays);
                          setDateRangeMode("custom");
                          setLookbackDays(selectedDays);
                          setDateFrom(currentWindow.from);
                          setDateTo(currentWindow.to);
                        }}
                      />
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      {dateRangeMode === "rolling"
                        ? `Dihitung ulang pada setiap eksekusi: ${dateFrom}–${dateTo} (${lookbackDays} hari kalender WIB, inklusif).`
                        : `Durasi custom ${lookbackDays} hari, dihitung ulang pada setiap eksekusi: ${dateFrom}–${dateTo}.`}{" "}
                      Hasil di luar rentang dan hasil tanpa tanggal otomatis dibuang.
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
                    <span>Tampilkan komentar teratas</span>
                  </label>

                  {includeTopComments && (
                    <div className="space-y-4 border-t border-border pt-4">
                      <label className="flex items-center gap-3 text-xs text-muted-foreground">
                        <span>Jumlah komentar ditampilkan per posting</span>
                        <Input
                          type="number"
                          min={1}
                          max={TOP_COMMENTS_MAX}
                          value={topCommentsLimit}
                          onChange={(event) =>
                            setTopCommentsLimit(
                              Math.min(
                                TOP_COMMENTS_MAX,
                                Math.max(1, Math.trunc(Number(event.target.value) || 1)),
                              ),
                            )
                          }
                          className="h-9 w-20 font-mono"
                        />
                      </label>
                      <fieldset className="space-y-2">
                        <legend className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
                          Strategi Pemilihan
                        </legend>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {(
                            [
                              {
                                value: "top_engagement",
                                label: "Komentar dengan like terbanyak",
                                description:
                                  "Default. Urutkan komentar berdasarkan jumlah like tertinggi; balasan dan waktu menjadi pemecah nilai yang sama.",
                              },
                              {
                                value: "latest_activity",
                                label: "Komentar terbaru",
                                description:
                                  "Dahulukan komentar paling baru dengan engagement sebagai penguat peringkat.",
                              },
                            ] as const
                          ).map((option) => (
                            <label
                              key={option.value}
                              className={`cursor-pointer rounded-lg border p-3 transition-colors ${
                                commentSelectionStrategy === option.value
                                  ? "border-primary bg-primary/10"
                                  : "border-border bg-background hover:border-primary/50"
                              }`}
                            >
                              <span className="flex items-start gap-2">
                                <input
                                  type="radio"
                                  name="scheduler-comment-selection-strategy"
                                  value={option.value}
                                  checked={commentSelectionStrategy === option.value}
                                  onChange={() => setCommentSelectionStrategy(option.value)}
                                  className="mt-0.5 h-4 w-4 accent-primary"
                                />
                                <span className="space-y-1">
                                  <span className="block text-xs font-semibold text-foreground">
                                    {option.label}
                                  </span>
                                  <span className="block text-[10px] leading-relaxed text-muted-foreground">
                                    {option.description}
                                  </span>
                                </span>
                              </span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                      <div className="space-y-2">
                        <p className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
                          Jumlah Maksimal Kandidat
                        </p>
                        <p className="text-[10px] leading-relaxed text-muted-foreground">
                          Batas ini berlaku per posting. Sistem otomatis memvalidasi, menghapus
                          duplikasi, lalu menampilkan sebanyak angka yang dipilih (maksimal 50)
                          sesuai strategi di atas untuk analisis.
                        </p>
                        <div className="grid gap-3 sm:grid-cols-3">
                          {(["instagram", "tiktok", "twitter"] as const).map((platform) => {
                            const enabled = selectedPlatforms.includes(platform);
                            const cap = COMMENT_BUDGET_CAPS[platform];
                            return (
                              <div
                                key={platform}
                                className={`space-y-2 rounded-md border border-border p-3 text-xs ${
                                  enabled ? "" : "opacity-45"
                                }`}
                              >
                                <Label
                                  htmlFor={`scheduler-comment-budget-${platform}`}
                                  className="font-mono text-xs font-semibold"
                                >
                                  {SOCIAL_PLATFORM_LABELS[platform]}
                                </Label>
                                <div className="flex items-center gap-2">
                                  <Input
                                    id={`scheduler-comment-budget-${platform}`}
                                    type="number"
                                    min={1}
                                    max={cap}
                                    step={10}
                                    disabled={!enabled}
                                    value={commentLimits[platform]}
                                    onChange={(event) => {
                                      const value = Number(event.target.value);
                                      setCommentLimits((current) => ({
                                        ...current,
                                        [platform]: Math.min(
                                          cap,
                                          Math.max(
                                            1,
                                            Number.isFinite(value) ? Math.trunc(value) : 1,
                                          ),
                                        ),
                                      }));
                                    }}
                                    className="h-9 font-mono text-xs tabular-nums"
                                  />
                                  <span className="whitespace-nowrap text-muted-foreground">
                                    / post
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          ) : null}

          {/* SECTION 3 — KONFIGURASI ANALISIS AI */}
          {formStep === 2 ? (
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
                        {includeTopComments
                          ? commentSelectionStrategy === "latest_activity"
                            ? "Aktif - Komentar terbaru"
                            : "Aktif - Prioritas engagement"
                          : "Nonaktif"}
                      </strong>
                    </p>
                    <p>
                      Maks Postingan/Keyword/Platform:{" "}
                      <strong className="text-foreground">{maxItems}</strong>
                    </p>
                    <p>
                      Output Analisis:{" "}
                      <strong className="text-foreground">Laporan Eksekutif & Deck Insight</strong>
                    </p>
                  </div>
                </div>
              </div>
            </section>
          ) : null}

          {/* SECTION 4 — JADWAL EKSEKUSI */}
          {formStep === 3 ? (
            <SchedulePresets
              selectedSlots={scheduleTimes}
              onSlotsChange={setScheduleTimes}
              frequencyMode={frequencyMode}
              onFrequencyModeChange={setFrequencyMode}
              scheduleWeekdays={scheduleWeekdays}
              onScheduleWeekdaysChange={setScheduleWeekdays}
              onScheduleMonthlyDayChange={setScheduleMonthlyDay}
              scheduleMonthlyDays={scheduleMonthlyDays}
              onScheduleMonthlyDaysChange={setScheduleMonthlyDays}
              triggerType={triggerType}
              onTriggerTypeChange={setTriggerType}
              intervalMinutes={intervalMinutes}
              onIntervalMinutesChange={setIntervalMinutes}
            />
          ) : null}

          {/* SECTION 5 — RINGKASAN JADWAL (LIVE PREVIEW) */}
          {formStep === 4 ? (
            <ExecutionPreviewCard
              name={name}
              searchType={searchType}
              queryText={queryText}
              selectedPlatforms={selectedPlatforms}
              lookbackDays={lookbackDays}
              maxItems={maxItems}
              includeTopComments={includeTopComments}
              topCommentsLimit={topCommentsLimit}
              commentLimits={commentLimits}
              commentSelectionStrategy={commentSelectionStrategy}
              triggerType={triggerType}
              selectedSlots={scheduleTimes}
              intervalMinutes={intervalMinutes}
              queryMode={queryMode}
              relevanceMode={relevanceMode}
              dateRangeMode={dateRangeMode}
              dateFrom={dateFrom}
              dateTo={dateTo}
              analysisContext={analysisContext}
              displayFilters={displayFilters}
              frequencyMode={frequencyMode}
              scheduleWeekdays={scheduleWeekdays}
              scheduleMonthlyDays={scheduleMonthlyDays}
            />
          ) : null}

          {/* FORM ACTION BUTTONS */}
          <div className="sticky bottom-3 z-10 rounded-xl border border-border bg-card/95 p-3 shadow-lg backdrop-blur">
            {scheduleTimeError || (showFormStepError && formStepError[formStep]) ? (
              <p className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {scheduleTimeError || formStepError[formStep]}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="hidden text-xs text-muted-foreground sm:block">
                <span className="font-mono font-bold text-foreground">
                  {SCHEDULER_FORM_STEPS[formStep]?.label}
                </span>{" "}
                · Draft tersimpan otomatis
              </div>
              <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                {formStep > 0 ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => moveFormStep(formStep - 1)}
                    className="gap-1.5 font-mono text-xs"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Sebelumnya
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setConfirmation({ kind: "cancel-create" })}
                    className="font-mono text-xs"
                  >
                    Batal
                  </Button>
                )}

                {formStep < SCHEDULER_FORM_STEPS.length - 1 ? (
                  <Button
                    type="button"
                    onClick={() => {
                      if (!formStepReady[formStep]) {
                        setShowFormStepError(true);
                        return;
                      }
                      moveFormStep(formStep + 1);
                    }}
                    className="gap-1.5 font-mono text-xs font-bold"
                  >
                    Berikutnya
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                ) : (
                  <>
                    {can("scheduler.run") && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setConfirmation({ kind: "create-run" })}
                        disabled={
                          actions.create.isPending ||
                          actions.update.isPending ||
                          actions.run.isPending ||
                          !canSubmit
                        }
                        className="gap-2 border-primary/40 font-mono text-xs text-primary hover:bg-primary/10"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Simpan & Jalankan
                      </Button>
                    )}
                    <Button
                      type="button"
                      onClick={() => setConfirmation({ kind: "create" })}
                      disabled={actions.create.isPending || actions.update.isPending || !canSubmit}
                      className="gap-2 font-mono text-xs font-bold"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {actions.create.isPending || actions.update.isPending
                        ? "Menyimpan..."
                        : editingId
                          ? "Simpan Perubahan"
                          : "Simpan Jadwal"}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {(actions.create.error ||
        actions.update.error ||
        actions.run.error ||
        actions.stop.error ||
        actions.remove.error) &&
      !isTodayLimitError ? (
        <ErrorAlert
          title={
            actions.create.error
              ? "Jadwal pantauan tidak dapat disimpan"
              : actions.update.error
                ? "Perubahan jadwal pantauan tidak dapat disimpan"
                : actions.run.error
                  ? "Pantauan harian tidak dapat dijalankan"
                  : actions.stop.error
                    ? "Pantauan harian tidak dapat dihentikan"
                    : "Jadwal pantauan tidak dapat dihapus"
          }
          message={
            actions.create.error?.message ??
            actions.update.error?.message ??
            actions.run.error?.message ??
            actions.stop.error?.message ??
            actions.remove.error?.message ??
            "Unknown error"
          }
        />
      ) : null}

      {/* ── DAFTAR LAPORAN HARIAN TABLE SECTION ─────────────────────────── */}
      {!showCreate ? (
        <>
          <section className="space-y-4 rounded-xl border border-border bg-card p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
              <div>
                <h2 className="font-mono text-sm font-bold tracking-wide">Schedule Report</h2>
                <p className="text-xs text-muted-foreground">
                  Running · Waiting · Completed · Retry · Failed dengan worker dan ETA realtime
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(["running", "queued", "completed", "retry", "failed"] as const).map((status) => (
                  <Badge key={status} variant="outline">
                    {status}{" "}
                    {reportItems.filter((item) => item.activeMission?.status === status).length}
                  </Badge>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="font-mono uppercase text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="p-2">Mission</th>
                    <th className="p-2">Status</th>
                    <th className="p-2">Priority</th>
                    <th className="p-2">Platform / Task</th>
                    <th className="p-2">Worker</th>
                    <th className="p-2">Progress</th>
                    <th className="p-2">Estimasi selesai</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleReportItems.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-muted-foreground">
                        Belum ada laporan eksekusi scheduler.
                      </td>
                    </tr>
                  ) : (
                    visibleReportItems.map((item) => {
                      const mission = item.activeMission!;
                      return (
                        <tr key={mission.id} className="border-b border-border/60">
                          <td className="p-2 font-semibold">{item.name}</td>
                          <td className="p-2">
                            <Badge
                              variant={statusVariant(mission.status)}
                              title={statusTitle(mission.status)}
                            >
                              {statusLabel(mission.status)}
                            </Badge>
                          </td>
                          <td className="p-2 font-mono">{mission.priority}</td>
                          <td className="p-2">
                            {mission.currentPlatform ?? "-"} ·{" "}
                            {missionTaskLabel(mission.currentTask)}
                          </td>
                          <td className="p-2">{mission.worker ?? "Waiting"}</td>
                          <td className="p-2">
                            <p>{mission.progress}%</p>
                          </td>
                          <td className="p-2 align-top">
                            <p className="font-semibold">Total {missionEta(mission.etaSeconds)}</p>
                            <div className="mt-1 space-y-0.5 text-[10px] text-muted-foreground">
                              {mission.platforms.map((platform) => (
                                <p key={platform.platform} className="whitespace-nowrap">
                                  {platformLabel(platform.platform)} {platform.records}/
                                  {platform.target}
                                  {" · "}
                                  {missionPlatformStage(platform)}
                                  {platform.etaSeconds > 0
                                    ? ` · ${missionEta(platform.etaSeconds)}`
                                    : ""}
                                </p>
                              ))}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="border-t border-border pt-4">
              <Pagination
                page={normalizedReportPage}
                totalPages={reportPages}
                onPageChange={setReportPage}
                label="Pagination Schedule Report"
                totalItems={reportItems.length}
                itemLabel="laporan"
                pageSize={reportPageSize}
                pageSizeOptions={REPORT_PAGE_SIZE_OPTIONS}
                onPageSizeChange={(nextPageSize) => {
                  setReportPageSize(nextPageSize);
                  setReportPage(1);
                }}
              />
            </div>
          </section>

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
                  title="Belum ada pantauan issue harian"
                  description="Jadwal scraping dan summarize AI akan tampil di sini setelah dibuat pada workspace aktif."
                />
              ) : (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {visible.map((item) => {
                    const hasActiveExecution = ["RUNNING", "QUEUED"].includes(item.status);
                    const isChangingExecution = actions.run.isPending || actions.stop.isPending;
                    return (
                      <article
                        key={item.id}
                        className="flex min-h-64 flex-col rounded-lg border border-border bg-card p-4 transition-colors hover:border-primary/40"
                      >
                        <div className="flex flex-1 flex-col gap-4">
                          <button
                            type="button"
                            className="min-w-0 text-left"
                            onClick={() =>
                              router.push(`/schedulers/${encodeURIComponent(item.id)}`)
                            }
                          >
                            <div className="mb-3 flex items-start justify-between gap-3">
                              <CalendarClock className="h-5 w-5 shrink-0 text-primary" />
                              <Badge
                                variant={statusVariant(item.status)}
                                title={statusTitle(item.status)}
                              >
                                {statusLabel(item.status)}
                              </Badge>
                            </div>
                            <p className="text-sm font-bold text-foreground">{item.name}</p>
                            <p className="mt-1 text-xs text-muted-foreground">Workspace aktif</p>
                            <p className="mt-2 font-mono text-[11px] text-primary">
                              {scheduleLabel(item)}
                            </p>
                            {item.dataFilter ? (
                              <Badge variant="outline" className="mt-2">
                                Filter: {item.dataFilter.label}
                              </Badge>
                            ) : null}
                          </button>
                          <div className="rounded-md border border-border bg-muted/20 p-3 font-mono text-xs">
                            <p className="font-semibold uppercase text-foreground">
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
                              {nextRunLabel(item)}
                            </p>
                          </div>
                          {item.activeMission ? (
                            <div className="space-y-2 rounded-md border border-border bg-muted/10 p-3 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold uppercase">
                                  {item.activeMission.type.replaceAll("_", " ")}
                                </span>
                                <Badge variant={statusVariant(item.activeMission.status)}>
                                  {item.activeMission.priority}
                                </Badge>
                              </div>
                              <div className="flex items-center justify-between font-mono">
                                <span>{missionTaskLabel(item.activeMission.currentTask)}</span>
                                <strong>{item.activeMission.progress}%</strong>
                              </div>
                              <Progress value={item.activeMission.progress} />
                              <div className="grid grid-cols-2 gap-1 text-muted-foreground">
                                <span>Platform: {item.activeMission.currentPlatform ?? "-"}</span>
                                <span>ETA: {missionEta(item.activeMission.etaSeconds)}</span>
                                <span className="col-span-2 truncate">
                                  Worker: {item.activeMission.worker ?? "Menunggu worker"}
                                </span>
                              </div>
                            </div>
                          ) : null}
                          <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border pt-3">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 flex-1 gap-1 font-mono text-xs"
                              onClick={() =>
                                router.push(`/schedulers/${encodeURIComponent(item.id)}`)
                              }
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Detail & Hasil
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

                            {(can("scheduler.update") || can("scheduler.manage")) &&
                            !hasActiveExecution ? (
                              <Button
                                size="icon"
                                variant="outline"
                                className="h-8 w-8"
                                title="Edit"
                                onClick={() => editSchedule(item)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            ) : null}

                            {can("scheduler.run") && (
                              <Button
                                size="icon"
                                variant="outline"
                                className="h-8 w-8"
                                title="Refresh Dataset"
                                disabled={hasActiveExecution || actions.refresh.isPending}
                                onClick={() => actions.refresh.mutate(item.id)}
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                              </Button>
                            )}

                            {item.status === "PAUSED" ? (
                              <Button
                                size="icon"
                                variant="outline"
                                className="h-8 w-8"
                                title="Resume"
                                onClick={() => actions.resume.mutate(item.id)}
                              >
                                <Play className="h-3.5 w-3.5" />
                              </Button>
                            ) : !hasActiveExecution ? (
                              <Button
                                size="icon"
                                variant="outline"
                                className="h-8 w-8"
                                title="Pause"
                                onClick={() => actions.pause.mutate(item.id)}
                              >
                                <PauseCircle className="h-3.5 w-3.5" />
                              </Button>
                            ) : null}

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
                                title="Hapus pantauan harian"
                                disabled={actions.remove.isPending || isChangingExecution}
                                onClick={() => setConfirmation({ kind: "delete", item })}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-destructive" />
                              </Button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              <Pagination
                page={Math.min(page, pages)}
                totalPages={pages}
                onPageChange={setPage}
                label="Daftar pantauan issue harian"
              />
            </div>
          </section>
        </>
      ) : null}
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
          actions.update.isPending ||
          actions.run.isPending ||
          actions.stop.isPending ||
          actions.remove.isPending
        }
        onConfirm={confirmSchedulerAction}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
      />
      <AlertDialog
        open={todayLimitErrorOpen && isTodayLimitError}
        title="Tanggal selesai melewati batas hari ini"
        description={SCHEDULER_TODAY_LIMIT_DESCRIPTION}
        confirmLabel="OK"
        hideCancel
        tone="destructive"
        onConfirm={() => {
          actions.create.reset();
          actions.update.reset();
          actions.run.reset();
          setTodayLimitErrorOpen(false);
        }}
        onOpenChange={() => {
          if (!todayLimitErrorOpen || !isTodayLimitError) return;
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
      title: "Simpan jadwal pantauan issue harian?",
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
      description: "Scheduler, antrean aktif, dan jadwal berikutnya akan dihentikan lalu dihapus.",
      confirmLabel: "Hapus",
    };
  }
  return { title: "", description: "", confirmLabel: "Lanjutkan" };
}

export function SchedulerDetail({
  item,
  workspaceId,
  readOnly = false,
}: {
  item: SchedulerItem;
  workspaceId: string;
  readOnly?: boolean;
}) {
  const [detailTab, setDetailTab] = useState<"configuration" | "history" | "result">(
    "configuration",
  );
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
  const maxPostsPerPlatform =
    configuration.type === "engine_actor_group"
      ? Math.min(
          500,
          Math.max(1, Math.trunc(Number(configuration.targetPerPlatform ?? 50))) *
            Math.max(
              1,
              configuration.queryMode === "separate"
                ? (configuration.queries ?? [configuration.query]).filter(Boolean).length
                : 1,
            ),
        )
      : 50;
  const displayedTopCommentsLimit =
    configuration.type === "engine_actor_group"
      ? Math.min(
          TOP_COMMENTS_MAX,
          Math.max(1, Math.trunc(Number(configuration.topCommentsLimit) || 10)),
        )
      : TOP_COMMENTS_MAX;
  const missionFinalCount = (platform: string): number | undefined => {
    if (!item.activeMission) return undefined;
    const funnelFinal = Number(item.activeMission.selectionFunnel?.[platform]?.final);
    if (Number.isFinite(funnelFinal)) return Math.max(0, Math.trunc(funnelFinal));
    const datasetFinal = Number(item.activeMission.datasets?.[platform]);
    if (Number.isFinite(datasetFinal)) return Math.max(0, Math.trunc(datasetFinal));
    const platformFinal = Number(
      item.activeMission.platforms.find((candidate) => candidate.platform === platform)?.records,
    );
    return Number.isFinite(platformFinal) ? Math.max(0, Math.trunc(platformFinal)) : undefined;
  };

  return (
    <div className="space-y-4">
      <CompactTabs
        value={detailTab}
        ariaLabel="Navigasi detail laporan harian"
        items={[
          {
            value: "configuration",
            label: "Detail Jadwal",
            icon: <CalendarClock className="h-4 w-4" />,
          },
          {
            value: "history",
            label: "Riwayat Eksekusi",
            icon: <History className="h-4 w-4" />,
            badge: item._count?.executions ?? 0,
          },
          {
            value: "result",
            label: "Hasil Laporan",
            icon: <FileText className="h-4 w-4" />,
          },
        ]}
        onValueChange={(value) => {
          if (value === "history" || value === "result") {
            setDetailTab(value);
            return;
          }
          setDetailTab("configuration");
        }}
      />

      <section
        className={
          detailTab === "configuration"
            ? "space-y-4 rounded-xl border border-border bg-muted/20 p-4"
            : "hidden"
        }
      >
        <div>
          <div className="grid gap-3 font-mono text-xs md:grid-cols-3 xl:grid-cols-6">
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
                  ? configuration.dateRangeMode === "custom"
                    ? `${configuration.lookbackDays} hari terakhir (durasi custom)`
                    : `${configuration.lookbackDays} hari terakhir`
                  : "Parameter actor"}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">Filter Data</p>
              <p className="mt-1 font-bold text-foreground">
                {item.dataFilter?.label ?? "Tidak teridentifikasi"}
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
                  <div className="flex items-center gap-2">
                    {item.dataFilter?.platforms?.[task.platform] ? (
                      <Badge variant="outline">
                        Filter: {item.dataFilter.platforms[task.platform]?.label}
                      </Badge>
                    ) : null}
                    {item.datasetPreview ? (
                      <Badge
                        variant={
                          item.datasetPreview.status === "SOURCE_ERROR" ? "destructive" : "success"
                        }
                      >
                        {(() => {
                          const finalCount = missionFinalCount(task.platform);
                          if (finalCount !== undefined) return finalCount;
                          const query = String(task.params.keyword ?? task.params.hashtag ?? "");
                          const exactQuery = Object.keys(item.datasetPreview.queryCounts).find(
                            (candidate) => candidate.toLowerCase() === query.toLowerCase(),
                          );
                          return exactQuery
                            ? (item.datasetPreview.queryCounts[exactQuery]?.[task.platform] ?? 0)
                            : (item.datasetPreview.counts[task.platform] ?? 0);
                        })()}{" "}
                        {missionFinalCount(task.platform) !== undefined
                          ? "hasil final"
                          : "tersedia"}
                      </Badge>
                    ) : null}
                    <Badge variant="info">{task.actor}</Badge>
                  </div>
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
        {item.datasetPreview?.status === "SOURCE_ERROR" ? (
          <DatasetFirstPreview preview={item.datasetPreview} />
        ) : null}
      </section>
      <section
        className={
          detailTab === "history" || detailTab === "result"
            ? "rounded-xl border border-border bg-muted/20 p-4"
            : "hidden"
        }
      >
        <SchedulerExecutionResults
          view={detailTab === "result" ? "result" : "history"}
          onViewChange={(view) => setDetailTab(view)}
          workspaceId={workspaceId}
          schedulerId={item.id}
          readOnly={readOnly}
          configuredQuery={query}
          {...(configuration.type === "engine_actor_group" && configuration.queryMode
            ? { queryMode: configuration.queryMode }
            : {})}
          maxPostsPerPlatform={maxPostsPerPlatform}
          topCommentsLimit={displayedTopCommentsLimit}
          {...(configuration.type === "engine_actor_group"
            ? {
                scheduleDateFrom: configuration.dateFrom,
                scheduleDateTo: configuration.dateTo,
                scheduleLookbackDays: configuration.lookbackDays,
                scheduleDateRangeMode: configuration.dateRangeMode,
              }
            : {})}
          {...(configuration.type === "engine_actor_group" && configuration.displayFilters
            ? { displayFilters: configuration.displayFilters }
            : {})}
          {...(item.datasetPreview?.items?.length
            ? { preloadedSources: item.datasetPreview.items }
            : {})}
        />
      </section>
    </div>
  );
}

function DatasetFirstPreview({ preview }: { preview: SchedulerItem["datasetPreview"] }) {
  if (!preview) return null;
  const platforms = ["instagram", "tiktok", "twitter", "news"];

  return (
    <section className="space-y-4 border-t border-border pt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-primary" />
            <h4 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
              Tahap 1 · Hasil Dataset Center
            </h4>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Data tersimpan ditampilkan lebih dahulu. Engine hanya memperbarui kekurangan dan data
            terbaru setelah tahap ini.
          </p>
        </div>
        <Badge
          variant={
            preview.status === "READY"
              ? "success"
              : preview.status === "SOURCE_ERROR"
                ? "destructive"
                : "outline"
          }
        >
          {preview.status === "READY"
            ? `${preview.total} data cocok`
            : preview.status === "SOURCE_ERROR"
              ? "Dataset bermasalah"
              : "Belum ada kecocokan"}
        </Badge>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {platforms.map((platform) => (
          <div key={platform} className="rounded-md border border-border bg-card px-3 py-2">
            <p className="font-mono text-[10px] uppercase text-muted-foreground">
              {platformLabel(platform)}
            </p>
            <p className="mt-1 font-mono text-sm font-bold text-foreground">
              {preview.counts[platform] ?? 0} tersedia
            </p>
          </div>
        ))}
      </div>

      {preview.status === "SOURCE_ERROR" ? (
        <ErrorAlert
          title="Dataset Center tidak dapat dibaca"
          message={preview.error ?? "Terjadi kesalahan saat mengambil data tersimpan."}
        />
      ) : preview.items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-5 text-center">
          <p className="text-sm font-semibold">Belum ada data yang cocok di Dataset Center</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Tahap 2 akan menjalankan engine untuk mengisi dataset sesuai platform dan rentang waktu.
          </p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {preview.items.map((post) => (
            <article
              key={post.datasetPostId}
              className="overflow-hidden rounded-lg border border-border bg-card"
            >
              {post.imageUrl ? (
                <div
                  role="img"
                  aria-label={`Thumbnail ${post.author || post.platform}`}
                  className="aspect-video bg-muted bg-cover bg-center"
                  style={{ backgroundImage: `url("${post.imageUrl.replace(/"/g, "%22")}")` }}
                />
              ) : null}
              <div className="space-y-3 p-3">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="outline">{platformLabel(post.platform)}</Badge>
                  <time className="font-mono text-[10px] text-muted-foreground">
                    {post.postedAt
                      ? new Intl.DateTimeFormat("id-ID", {
                          dateStyle: "medium",
                          timeZone: "Asia/Jakarta",
                        }).format(new Date(post.postedAt))
                      : "Tanggal tidak tersedia"}
                  </time>
                </div>
                <div>
                  <p className="text-xs font-semibold text-foreground">
                    {post.author || post.authorUsername || "Media resmi"}
                  </p>
                  <p className="mt-1 line-clamp-4 text-xs leading-5 text-muted-foreground">
                    {post.caption}
                  </p>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-muted-foreground">
                  <span>{compactDatasetMetric(post.likesCount)} suka</span>
                  <span>{compactDatasetMetric(post.commentsCount)} komentar</span>
                  <span>{compactDatasetMetric(post.viewsCount)} tayangan</span>
                  <span>{compactDatasetMetric(post.sharesCount)} bagikan</span>
                </div>
                {post.url ? (
                  <a
                    href={post.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Buka posting sumber
                  </a>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}

      <p className="font-mono text-[10px] text-muted-foreground">
        Filter: {preview.queries.join(", ")} · {preview.dateFrom}–{preview.dateTo} · sinkron{" "}
        {new Intl.DateTimeFormat("id-ID", {
          dateStyle: "medium",
          timeStyle: "medium",
          timeZone: "Asia/Jakarta",
        }).format(new Date(preview.checkedAt))}
      </p>
    </section>
  );
}

function compactDatasetMetric(value: number) {
  return new Intl.NumberFormat("id-ID", { notation: "compact", maximumFractionDigits: 1 }).format(
    Math.max(0, Number(value) || 0),
  );
}

function SchedulerExecutionResults({
  view,
  onViewChange,
  workspaceId,
  schedulerId,
  readOnly,
  configuredQuery,
  queryMode,
  preloadedSources,
  maxPostsPerPlatform,
  topCommentsLimit,
  displayFilters,
  scheduleDateFrom,
  scheduleDateTo,
  scheduleLookbackDays,
  scheduleDateRangeMode,
}: {
  view: "history" | "result";
  onViewChange: (view: "history" | "result") => void;
  workspaceId: string;
  schedulerId: string;
  readOnly: boolean;
  configuredQuery?: string;
  queryMode?: QueryMode;
  preloadedSources?: SchedulerExecutionDetail["liveSources"];
  maxPostsPerPlatform?: number | undefined;
  topCommentsLimit?: number | undefined;
  displayFilters?: Partial<Record<string, SchedulerDisplayFilter>>;
  scheduleDateFrom?: string;
  scheduleDateTo?: string;
  scheduleLookbackDays?: number;
  scheduleDateRangeMode?: "rolling" | "custom";
}) {
  const router = useRouter();
  const [selectedExecutionId, setSelectedExecutionId] = useState("");
  const [selectedJobPlatform, setSelectedJobPlatform] = useState<SourcePlatform | "">("");
  const [copyAlertOpen, setCopyAlertOpen] = useState(false);
  const [pdfAlertOpen, setPdfAlertOpen] = useState(false);
  const [pendingDeleteExecutionId, setPendingDeleteExecutionId] = useState("");
  const [executionPage, setExecutionPage] = useState(1);
  const [executionPageSize, setExecutionPageSize] = useState(EXECUTION_HISTORY_PAGE_SIZE);
  const executionsQuery = useSchedulerExecutions(workspaceId, schedulerId);
  const deleteExecution = useDeleteSchedulerExecution(workspaceId, schedulerId);
  const executions = executionsQuery.data ?? [];
  const executionPages = Math.max(1, Math.ceil(executions.length / executionPageSize));
  const normalizedExecutionPage = Math.min(executionPage, executionPages);
  const paginatedExecutions = executions.slice(
    (normalizedExecutionPage - 1) * executionPageSize,
    normalizedExecutionPage * executionPageSize,
  );
  const effectiveExecutionId = paginatedExecutions.some(
    (execution) => execution.id === selectedExecutionId,
  )
    ? selectedExecutionId
    : (paginatedExecutions[0]?.id ?? "");
  const detailQuery = useSchedulerExecutionDetail(workspaceId, schedulerId, effectiveExecutionId);
  const statusQuery = useSchedulerExecutionStatus(workspaceId, schedulerId, effectiveExecutionId);
  const detailData = detailQuery.data;
  const detailDataUpdatedAt = detailQuery.dataUpdatedAt;
  const refetchDetail = detailQuery.refetch;
  const executionStatus = statusQuery.data;
  const refreshedDataVersion = useRef("");
  useEffect(() => {
    const status = executionStatus;
    const detail = detailData;
    if (!status || !detail || refreshedDataVersion.current === status.dataVersion) return;

    const isActive = (value: string) =>
      ["created", "queued", "waiting", "running", "retry", "retrying"].includes(
        value.toLocaleLowerCase(),
      );
    const terminalTransition = !isActive(status.status) && isActive(detail.status);
    const minimumHeavyRefreshMs = 15_000;
    const elapsed = Date.now() - detailDataUpdatedAt;
    const delay = terminalTransition ? 0 : Math.max(0, minimumHeavyRefreshMs - elapsed);
    const timer = window.setTimeout(() => {
      refreshedDataVersion.current = status.dataVersion;
      void refetchDetail();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [detailData, detailDataUpdatedAt, refetchDetail, executionStatus]);
  const displayedDetail = useMemo(() => {
    if (!detailData || !executionStatus) return detailData;
    return {
      ...detailData,
      status: executionStatus.status,
      startedAt: executionStatus.startedAt,
      finishedAt: executionStatus.finishedAt,
      durationMs: executionStatus.durationMs,
      validationStatus: executionStatus.validationStatus,
      mission: executionStatus.mission,
    };
  }, [detailData, executionStatus]);
  const readLegacyDetail = () => detailQuery.data;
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
    <section className="space-y-4">
      <div
        className={
          view === "history" ? "flex flex-wrap items-center justify-between gap-3" : "hidden"
        }
      >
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
          title="Riwayat pantauan harian tidak dapat dimuat"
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
          <div
            className={
              view === "history" ? "overflow-x-auto rounded-lg border border-border" : "hidden"
            }
          >
            <table className="w-full min-w-[620px] text-left text-xs">
              <thead className="border-b border-border bg-muted/30 text-muted-foreground">
                <tr>
                  <th scope="col" className="w-16 px-4 py-3 font-semibold">
                    No.
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Waktu eksekusi
                  </th>
                  <th scope="col" className="w-24 px-4 py-3 text-right font-semibold">
                    Jobs
                  </th>
                  <th scope="col" className="w-28 px-4 py-3 text-right font-semibold">
                    Hasil
                  </th>
                  <th scope="col" className="w-36 px-4 py-3 font-semibold">
                    Status
                  </th>
                  <th scope="col" className="w-20 px-4 py-3 text-right font-semibold">
                    Aksi
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {paginatedExecutions.map((execution, index) => {
                  const active = execution.id === effectiveExecutionId;
                  const sequence = (normalizedExecutionPage - 1) * executionPageSize + index + 1;
                  const records = execution.mission.platforms.reduce(
                    (total, platform) => total + platform.records,
                    0,
                  );
                  const canDelete = !readOnly && execution.status.toLowerCase() === "cancelled";
                  return (
                    <tr
                      key={execution.id}
                      className={active ? "bg-primary/10" : "bg-card hover:bg-muted/30"}
                    >
                      <td className="px-4 py-3 font-mono font-semibold tabular-nums">{sequence}</td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedExecutionId(execution.id);
                            setSelectedJobPlatform("");
                            onViewChange("result");
                          }}
                          aria-current={active ? "true" : undefined}
                          className="font-mono font-semibold text-foreground hover:text-primary hover:underline"
                        >
                          {new Date(execution.createdAt).toLocaleString("id-ID")}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {execution.jobs.length}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{records}</td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={statusVariant(execution.status)}
                          title={statusTitle(execution.status)}
                        >
                          {statusLabel(execution.status)}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canDelete ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            disabled={deleteExecution.isPending}
                            title="Hapus riwayat canceled (dataset tetap tersimpan)"
                            aria-label="Hapus riwayat canceled"
                            onClick={() => setPendingDeleteExecutionId(execution.id)}
                            className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className={view === "history" ? "border-t border-border pt-4" : "hidden"}>
            <Pagination
              page={normalizedExecutionPage}
              totalPages={executionPages}
              onPageChange={(nextPage) => {
                const nextExecution = executions[(nextPage - 1) * executionPageSize];
                setExecutionPage(nextPage);
                setSelectedExecutionId(nextExecution?.id ?? "");
                setSelectedJobPlatform("");
              }}
              label="Riwayat hasil eksekusi laporan harian"
              totalItems={executions.length}
              itemLabel="eksekusi"
              pageSize={executionPageSize}
              pageSizeOptions={EXECUTION_HISTORY_PAGE_SIZE_OPTIONS}
              onPageSizeChange={(nextPageSize) => {
                setExecutionPageSize(nextPageSize);
                setExecutionPage(1);
                setSelectedExecutionId(executions[0]?.id ?? "");
                setSelectedJobPlatform("");
              }}
            />
          </div>

          {view === "history" && deleteExecution.isError ? (
            <ErrorAlert
              title="Riwayat canceled tidak dapat dihapus"
              message={deleteExecution.error.message}
            />
          ) : null}

          <div className={view === "result" ? "space-y-4" : "hidden"}>
            {detailQuery.isError ? (
              <ErrorAlert
                title="Detail eksekusi tidak dapat dimuat"
                message={detailQuery.error.message}
                onRetry={() => detailQuery.refetch()}
              />
            ) : detailQuery.isLoading ? (
              <LoadingState />
            ) : displayedDetail ? (
              <div className="space-y-4">
                <MissionTransparency mission={displayedDetail.mission} />
                <DailyReportWorkspace
                  key={effectiveExecutionId}
                  detail={displayedDetail}
                  schedulerId={schedulerId}
                  executionId={effectiveExecutionId}
                  {...(configuredQuery ? { configuredQuery } : {})}
                  {...(queryMode ? { queryMode } : {})}
                  maxPostsPerPlatform={maxPostsPerPlatform}
                  topCommentsLimit={topCommentsLimit}
                  {...(displayFilters ? { displayFilters } : {})}
                  {...(scheduleDateFrom ? { scheduleDateFrom } : {})}
                  {...(scheduleDateTo ? { scheduleDateTo } : {})}
                  {...(scheduleLookbackDays ? { scheduleLookbackDays } : {})}
                  {...(scheduleDateRangeMode ? { scheduleDateRangeMode } : {})}
                  {...(preloadedSources?.length ? { preloadedSources } : {})}
                />
              </div>
            ) : (
              (() => {
                const legacyDetail = readLegacyDetail();
                if (!legacyDetail || !selectedPlatformGroup) return null;
                const detailQuery = { data: legacyDetail };
                return (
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
                                saveSchedulerExecutivePdf(report);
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
                            {!isExtractiveFallbackSentiment(
                              detailQuery.data.dailyReport.sentiment,
                            ) ? (
                              <Badge variant="info">{detailQuery.data.dailyReport.sentiment}</Badge>
                            ) : null}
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
                                    buildSchedulerWhatsAppBrief(report, {
                                      schedulerId,
                                      executionId: effectiveExecutionId,
                                      origin: window.location.origin,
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
                          <p className="font-mono text-[11px] font-bold text-foreground">
                            Ringkasan AI
                          </p>
                          <p className="mt-1 font-sans text-xs leading-relaxed text-foreground">
                            {detailQuery.data.dailyReport.summary}
                          </p>
                        </div>
                        <div className="grid gap-3 md:grid-cols-3">
                          <DailyReportList
                            title="Isu"
                            items={detailQuery.data.dailyReport.issues}
                          />
                          <DailyReportList
                            title="Temuan"
                            items={detailQuery.data.dailyReport.findings}
                          />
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
                            Hasil tersimpan dari eksekusi ini, dikelompokkan per platform dan
                            posting.
                          </p>
                        </div>
                        <CommentPostResults groups={scheduledCommentGroups} />
                      </section>
                    ) : null}

                    <SocialTopPostsPanel
                      results={detailQuery.data.jobs}
                      title="Top 10 postingan pantauan harian"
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
                            {selectedPlatformGroup.jobs.length} jobs •{" "}
                            {selectedPlatformGroup.records} records
                          </span>
                        </div>
                        <div className="space-y-4">
                          {selectedPlatformJobs.map((job) => (
                            <div key={job.id} className="space-y-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge
                                  variant={statusVariant(job.status)}
                                  title={statusTitle(job.status)}
                                >
                                  {statusLabel(job.status)}
                                </Badge>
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
                );
              })()
            )}
          </div>
        </>
      )}
      <AlertDialog
        open={!readOnly && Boolean(pendingDeleteExecutionId)}
        title="Hapus riwayat eksekusi?"
        description="Riwayat eksekusi canceled akan dihapus. Dataset dan hasil scraping tetap tersimpan."
        confirmLabel="Hapus riwayat"
        tone="destructive"
        loading={deleteExecution.isPending}
        onConfirm={() => {
          const executionId = pendingDeleteExecutionId;
          if (!executionId) return;
          deleteExecution.mutate(executionId, {
            onSuccess: () => {
              if (selectedExecutionId === executionId) {
                setSelectedExecutionId("");
                setSelectedJobPlatform("");
              }
              setPendingDeleteExecutionId("");
            },
          });
        }}
        onOpenChange={(open) => {
          if (!open && !deleteExecution.isPending) setPendingDeleteExecutionId("");
        }}
      />
      <AlertDialog
        open={copyAlertOpen}
        title="Format WhatsApp Tersalin"
        description="Brief eksekutif pantauan harian siap ditempel langsung ke WhatsApp."
        confirmLabel="Tutup"
        hideCancel
        tone="success"
        onConfirm={() => setCopyAlertOpen(false)}
        onOpenChange={setCopyAlertOpen}
      />
      <AlertDialog
        open={pdfAlertOpen}
        title="PDF pantauan harian disimpan"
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

function MissionTransparency({ mission }: { mission: SchedulerExecutionDetail["mission"] }) {
  return (
    <section className="space-y-4 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="font-mono text-sm font-bold">Live Collection Status</h4>
          <p className="text-xs text-muted-foreground">{missionTaskLabel(mission.currentTask)}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Jumlah platform menampilkan hasil final yang sudah melewati tanggal, relevansi,
            deduplikasi, dan filter engagement.
          </p>
        </div>
        <Badge variant={statusVariant(mission.status)} title={statusTitle(mission.status)}>
          {statusLabel(mission.status)}
        </Badge>
      </div>
      <div className="flex items-center justify-between font-mono text-xs">
        <span>{mission.currentPlatform ?? "Mission pipeline"}</span>
        <strong>{mission.progress}%</strong>
      </div>
      <Progress value={mission.progress} />
      <div className="grid gap-2 text-xs sm:grid-cols-3">
        <span>ETA: {missionEta(mission.etaSeconds)}</span>
        <span>Worker: {mission.worker ?? "Menunggu worker"}</span>
        <span>
          Sinkron:{" "}
          {new Intl.DateTimeFormat("id-ID", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
            timeZone: "Asia/Jakarta",
          }).format(mission.updatedAt ? new Date(mission.updatedAt) : new Date())}{" "}
          WIB
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {mission.platforms.map((platform) => (
          <div key={platform.platform} className="rounded-md border border-border p-3 text-xs">
            <p className="font-semibold">{platformLabel(platform.platform)}</p>
            <p className="mt-1 text-muted-foreground">
              {platform.status === "partial" ? "selesai" : platform.status} · {platform.records}/
              {platform.target} hasil final
            </p>
            <p className="mt-1 text-muted-foreground">
              {missionPlatformStage(platform)}
              {platform.etaSeconds > 0 ? ` · ETA ${missionEta(platform.etaSeconds)}` : ""}
            </p>
          </div>
        ))}
      </div>
      <div className="space-y-2 border-t border-border pt-3">
        <p className="font-mono text-xs font-bold">Collection Timeline · UTC+7</p>
        {mission.timeline.map((event, index) => (
          <div key={`${event.event}-${index}`} className="flex justify-between gap-3 text-xs">
            <span>{missionTimelineLabel(event.event)}</span>
            <time className="shrink-0 font-mono text-muted-foreground">{event.timestampWib}</time>
          </div>
        ))}
      </div>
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
