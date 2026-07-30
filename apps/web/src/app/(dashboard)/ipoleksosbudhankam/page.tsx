"use client";

import type { SourcePlatform } from "@sios/engine-contracts";
import {
  Activity,
  BadgeDollarSign,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock3,
  Eye,
  Flag,
  Landmark,
  LoaderCircle,
  Palette,
  PauseCircle,
  Pencil,
  Play,
  Power,
  RefreshCw,
  Save,
  Shield,
  ShieldCheck,
  Square,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { PageHeader } from "../../../components/common/PageHeader";
import { AlertDialog } from "../../../components/ui/alert-dialog";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { usePermission } from "../../../features/auth/hooks/usePermission";
import { MonitoringWorkspace } from "../../../features/monitoring/components/workspace/MonitoringWorkspace";
import { useScrapingAnalysis } from "../../../features/monitoring/hooks/useMonitoring";
import type { ScrapingAnalysisItem } from "../../../features/monitoring/types/monitoring.types";
import {
  useSchedulerActions,
  useSchedulers,
} from "../../../features/scheduler/hooks/useSchedulers";
import type {
  EngineActorGroupSchedulerConfiguration,
  EngineActorTask,
  SchedulerItem,
} from "../../../features/scheduler/types/scheduler.types";
import { useWorkspaceStore } from "../../../stores/workspace.store";

const GATRAS = [
  { key: "ideologi", label: "Ideologi", icon: Flag },
  { key: "politik", label: "Politik", icon: Landmark },
  { key: "ekonomi", label: "Ekonomi", icon: BadgeDollarSign },
  { key: "sosial", label: "Sosial", icon: Users },
  { key: "budaya", label: "Budaya", icon: Palette },
  { key: "pertahanan", label: "Pertahanan", icon: Shield },
  { key: "keamanan", label: "Keamanan", icon: ShieldCheck },
] as const;

const SOCIAL_PLATFORMS: SourcePlatform[] = ["instagram", "tiktok", "twitter", "news"];

type GatraKey = (typeof GATRAS)[number]["key"];

type SchedulerConfirmation =
  | {
      kind: "run" | "stop" | "pause" | "resume";
      scheduler: SchedulerItem;
      label: string;
    }
  | {
      kind: "save";
      scheduler: SchedulerItem;
      label: string;
      cronExpression: string;
      configuration: EngineActorGroupSchedulerConfiguration;
    }
  | null;

function jakartaDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function dateWindow(lookbackDays: 7 | 14 | 30) {
  const dateTo = new Date();
  const dateFrom = new Date(dateTo);
  dateFrom.setDate(dateFrom.getDate() - (lookbackDays - 1));
  const format = (value: Date) => value.toISOString().slice(0, 10);
  return { dateFrom: format(dateFrom), dateTo: format(dateTo) };
}

function dateInputValue(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function twitterUntil(dateTo: string) {
  const value = new Date(`${dateTo}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

function parseQueries(value: string) {
  return [
    ...new Map(
      value
        .split(/[\n,;]/)
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => [item.toLocaleLowerCase(), item]),
    ).values(),
  ];
}

function matchesGatra(item: ScrapingAnalysisItem, key: string) {
  const haystack = `${item.title} ${item.context} ${item.investigation?.title ?? ""}`.toLowerCase();
  return haystack.includes(`[ipoleksosbudhankam:${key}]`) || haystack.includes(`gatra ${key}`);
}

function matchesGatraScheduler(item: SchedulerItem, key: string, label: string) {
  const configurationContext =
    item.configuration?.type === "engine_actor_group" ? (item.configuration.context ?? "") : "";
  const haystack =
    `${item.name} ${item.investigation?.title ?? ""} ${configurationContext}`.toLowerCase();
  return (
    haystack.includes(`[ipoleksosbudhankam:${key}]`) ||
    (haystack.includes("[ipoleksosbudhankam]") && haystack.includes(label.toLowerCase()))
  );
}

function formatJakartaDateTime(value: string | null) {
  if (!value) return "Belum ada";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function statusVariant(status: string): "success" | "warning" | "destructive" | "info" | "outline" {
  const normalized = status.toUpperCase();
  if (normalized === "COMPLETED") return "success";
  if (normalized === "RUNNING" || normalized === "SCHEDULED") return "info";
  if (normalized === "QUEUED") return "warning";
  if (normalized === "FAILED" || normalized === "CANCELLED") return "destructive";
  return "outline";
}

function scheduleTime(configuration: EngineActorGroupSchedulerConfiguration | null) {
  const slot = configuration?.scheduleTimes?.[0];
  if (!slot) return "Jadwal tidak tersedia";
  return `${String(slot.hour).padStart(2, "0")}.${String(slot.minute).padStart(2, "0")} WIB`;
}

function taskForPlatform(
  platform: SourcePlatform,
  query: string,
  lookbackDays: 7 | 14 | 30,
  dateFrom: string,
  dateTo: string,
  maxItems: number,
  relevanceMode: "strict" | "broad",
  excludedTerms: string[],
): EngineActorTask {
  const limit = Math.max(5, Math.min(Math.trunc(maxItems), 25));
  const common = {
    lookback_days: lookbackDays,
    date_from: dateFrom,
    date_to: dateTo,
    relevance_mode: relevanceMode,
    excluded_terms: excludedTerms,
  };
  const base = {
    type: "engine_actor" as const,
    platform,
    mode: "async" as const,
    priority: 3,
    timezone: "Asia/Jakarta",
  };
  if (platform === "instagram") {
    return {
      ...base,
      actor: "keyword_search",
      params: {
        keyword: query,
        max_posts: limit,
        max_hashtags: 3,
        per_hashtag_pages: 1,
        include_recent: true,
        ...common,
      },
    };
  }
  if (platform === "tiktok") {
    return {
      ...base,
      actor: "keyword_search",
      params: { keyword: query, max_posts: limit, max_hashtags: 3, ...common },
    };
  }
  if (platform === "twitter") {
    return {
      ...base,
      actor: "twitter_search_tweets",
      params: {
        keyword: query.includes("-filter:retweets") ? query : `${query} -filter:retweets`,
        lang: "id",
        limit,
        product: "Latest",
        since: dateFrom,
        until: twitterUntil(dateTo),
        ...common,
      },
    };
  }
  return {
    ...base,
    actor: "keyword_search",
    params: { keyword: query, max_articles: limit, ...common },
  };
}

function editedConfiguration(
  original: EngineActorGroupSchedulerConfiguration,
  key: GatraKey,
  queries: string[],
  context: string,
  lookbackDays: 7 | 14 | 30,
  dateFrom: string,
  dateTo: string,
  maxItems: number,
  relevanceMode: "strict" | "broad",
  includeTopComments: boolean,
  hour: number,
  minute: number,
): EngineActorGroupSchedulerConfiguration {
  const platforms = Array.from(
    new Set(
      original.tasks.map((task) => task.platform).filter((item) => SOCIAL_PLATFORMS.includes(item)),
    ),
  );
  const selectedPlatforms = platforms.length > 0 ? platforms : SOCIAL_PLATFORMS;
  const excludedTerms = original.excludedTerms ?? [];
  const commentLimit = Math.max(5, Math.min(Math.trunc(maxItems), 25)) * queries.length * 10;
  const contextTag = `[IPOLEKSOSBUDHANKAM:${key}]`;
  const normalizedContext = context.includes(contextTag)
    ? context.trim()
    : `${contextTag} ${context.trim()}`;
  return {
    ...original,
    searchType: "keyword",
    relevanceMode,
    query: queries.join(", "),
    queries,
    lookbackDays,
    dateFrom,
    dateTo,
    context: normalizedContext,
    includeTopComments,
    commentLimits: {
      instagram: commentLimit,
      tiktok: commentLimit,
      twitter: commentLimit,
    },
    scheduleTimes: [{ hour, minute }],
    tasks: selectedPlatforms.flatMap((platform) =>
      queries.map((query) =>
        taskForPlatform(
          platform,
          query,
          lookbackDays,
          dateFrom,
          dateTo,
          maxItems,
          relevanceMode,
          excludedTerms,
        ),
      ),
    ),
    timezone: "Asia/Jakarta",
  };
}

function SchedulerEditor({
  gatraKey,
  gatraLabel,
  scheduler,
  configuration,
  canEdit,
  saving,
  onSave,
  onCancel,
}: {
  gatraKey: GatraKey;
  gatraLabel: string;
  scheduler: SchedulerItem;
  configuration: EngineActorGroupSchedulerConfiguration;
  canEdit: boolean;
  saving: boolean;
  onSave: (cronExpression: string, configuration: EngineActorGroupSchedulerConfiguration) => void;
  onCancel: () => void;
}) {
  const slot = configuration.scheduleTimes?.[0] ?? { hour: 1, minute: 0 };
  const [queryText, setQueryText] = useState(configuration.queries.join("\n"));
  const [context, setContext] = useState(configuration.context ?? "");
  const [time, setTime] = useState(
    `${String(slot.hour).padStart(2, "0")}:${String(slot.minute).padStart(2, "0")}`,
  );
  const [lookbackDays, setLookbackDays] = useState<7 | 14 | 30>(configuration.lookbackDays);
  const defaultWindow = dateWindow(configuration.lookbackDays);
  const [dateFrom, setDateFrom] = useState(configuration.dateFrom || defaultWindow.dateFrom);
  const [dateTo, setDateTo] = useState(configuration.dateTo || defaultWindow.dateTo);
  const configuredLimit = Number(
    configuration.tasks
      .map((task) => task.params.max_posts ?? task.params.limit ?? task.params.max_articles)
      .find((value) => Number.isFinite(Number(value))) ?? 10,
  );
  const [maxItems, setMaxItems] = useState(Math.max(5, Math.min(Math.trunc(configuredLimit), 25)));
  const [relevanceMode, setRelevanceMode] = useState<"strict" | "broad">(
    configuration.relevanceMode ?? "strict",
  );
  const [includeTopComments, setIncludeTopComments] = useState(
    configuration.includeTopComments !== false,
  );
  const queries = parseQueries(queryText);
  const [parsedHour, parsedMinute] = time.split(":").map(Number);
  const hour = parsedHour ?? -1;
  const minute = parsedMinute ?? -1;
  const valid =
    queries.length > 0 &&
    queries.length <= 10 &&
    Number.isInteger(hour) &&
    hour >= 0 &&
    hour <= 23 &&
    Number.isInteger(minute) &&
    minute >= 0 &&
    minute <= 59 &&
    maxItems >= 5 &&
    maxItems <= 25 &&
    Boolean(dateFrom) &&
    Boolean(dateTo) &&
    dateFrom <= dateTo &&
    dateTo <= dateInputValue(new Date()) &&
    context.trim().length > 0;

  return (
    <div className="space-y-5">
      <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-2">
          <Label htmlFor={`queries-${scheduler.id}`}>Keyword Gatra {gatraLabel}</Label>
          <textarea
            id={`queries-${scheduler.id}`}
            rows={5}
            value={queryText}
            onChange={(event) => setQueryText(event.target.value)}
            disabled={!canEdit || saving}
            className="flex w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm shadow-sm outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            placeholder="Satu keyword per baris, maksimum 10 keyword"
          />
          <p
            className={`text-xs ${queries.length > 10 ? "text-destructive" : "text-muted-foreground"}`}
          >
            {queries.length}/10 keyword. Perubahan diterapkan ke Instagram, TikTok, Twitter/X, dan
            News.
          </p>
        </div>
        <div className="grid content-start gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor={`time-${scheduler.id}`}>Jam harian (WIB)</Label>
            <Input
              id={`time-${scheduler.id}`}
              type="time"
              value={time}
              onChange={(event) => setTime(event.target.value)}
              disabled={!canEdit || saving}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`lookback-${scheduler.id}`}>Rentang data</Label>
            <select
              id={`lookback-${scheduler.id}`}
              value={lookbackDays}
              onChange={(event) => {
                const days = Number(event.target.value) as 7 | 14 | 30;
                const nextWindow = dateWindow(days);
                setLookbackDays(days);
                setDateFrom(nextWindow.dateFrom);
                setDateTo(nextWindow.dateTo);
              }}
              disabled={!canEdit || saving}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
            >
              <option value={7}>7 hari</option>
              <option value={14}>14 hari</option>
              <option value={30}>30 hari</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`max-items-${scheduler.id}`}>Postingan per platform</Label>
            <Input
              id={`max-items-${scheduler.id}`}
              type="number"
              min={5}
              max={25}
              value={maxItems}
              onChange={(event) =>
                setMaxItems(Math.min(Math.max(Number(event.target.value) || 5, 5), 25))
              }
              disabled={!canEdit || saving}
            />
            <p className="text-[11px] text-muted-foreground">Minimum 5, maksimum 25.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`relevance-${scheduler.id}`}>Mode relevansi</Label>
            <select
              id={`relevance-${scheduler.id}`}
              value={relevanceMode}
              onChange={(event) => setRelevanceMode(event.target.value as "strict" | "broad")}
              disabled={!canEdit || saving}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
            >
              <option value="strict">Eksplisit / akurat</option>
              <option value="broad">Umum / kontekstual</option>
            </select>
          </div>
          <label className="flex items-center gap-2 self-end rounded-md border border-input px-3 py-2.5 text-sm">
            <input
              type="checkbox"
              checked={includeTopComments}
              onChange={(event) => setIncludeTopComments(event.target.checked)}
              disabled={!canEdit || saving}
              className="h-4 w-4 accent-primary"
            />
            Top 10 komentar
          </label>
        </div>
      </div>

      <div className="grid gap-4 rounded-lg border border-border bg-muted/20 p-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`date-from-${scheduler.id}`}>Tanggal mulai</Label>
          <Input
            id={`date-from-${scheduler.id}`}
            type="date"
            value={dateFrom}
            max={dateTo || dateInputValue(new Date())}
            onChange={(event) => setDateFrom(event.target.value)}
            disabled={!canEdit || saving}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`date-to-${scheduler.id}`}>Tanggal selesai</Label>
          <Input
            id={`date-to-${scheduler.id}`}
            type="date"
            value={dateTo}
            min={dateFrom}
            max={dateInputValue(new Date())}
            onChange={(event) => setDateTo(event.target.value)}
            disabled={!canEdit || saving}
          />
        </div>
        <p className="text-xs text-muted-foreground sm:col-span-2">
          Hanya postingan bertanggal {dateFrom || "—"} sampai {dateTo || "—"} yang diproses.
          Postingan tanpa tanggal atau di luar rentang akan dibuang.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`context-${scheduler.id}`}>Konteks analisis AI</Label>
        <textarea
          id={`context-${scheduler.id}`}
          rows={3}
          value={context}
          onChange={(event) => setContext(event.target.value)}
          disabled={!canEdit || saving}
          className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        />
      </div>

      {canEdit ? (
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
            Batal
          </Button>
          <Button
            type="button"
            disabled={!valid || saving}
            onClick={() => {
              if (!valid) return;
              const nextConfiguration = editedConfiguration(
                configuration,
                gatraKey,
                queries,
                context,
                lookbackDays,
                dateFrom,
                dateTo,
                maxItems,
                relevanceMode,
                includeTopComments,
                hour,
                minute,
              );
              onSave(`${minute} ${hour} * * *`, nextConfiguration);
            }}
          >
            {saving ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            Simpan perubahan
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Akun ini hanya dapat melihat konfigurasi scheduler.
        </p>
      )}
    </div>
  );
}

export default function IpoleksosbudhankamPage() {
  const { activeWorkspace, activeWorkspaceId } = useWorkspaceStore();
  const { can } = usePermission();
  const [date, setDate] = useState(jakartaDate());
  const [selectedKey, setSelectedKey] = useState<GatraKey>("ideologi");
  const [editingSchedulerId, setEditingSchedulerId] = useState<string | null>(null);
  const [visibleResultKey, setVisibleResultKey] = useState<GatraKey | null>(null);
  const [confirmation, setConfirmation] = useState<SchedulerConfirmation>(null);
  const analysis = useScrapingAnalysis(activeWorkspaceId, {
    mode: "keyword",
    source: "scheduler",
    date,
    page: 1,
    pageSize: 24,
  });
  const schedulers = useSchedulers(activeWorkspaceId);
  const actions = useSchedulerActions(activeWorkspaceId ?? "");

  const latestByGatra = useMemo(() => {
    const map = new Map<string, ScrapingAnalysisItem>();
    for (const gatra of GATRAS) {
      const latest = analysis.data?.items.find((item) => matchesGatra(item, gatra.key));
      if (latest) map.set(gatra.key, latest);
    }
    return map;
  }, [analysis.data?.items]);

  const schedulerByGatra = useMemo(() => {
    const map = new Map<GatraKey, SchedulerItem>();
    for (const gatra of GATRAS) {
      const scheduler = schedulers.data?.find((item) =>
        matchesGatraScheduler(item, gatra.key, gatra.label),
      );
      if (scheduler) map.set(gatra.key, scheduler);
    }
    return map;
  }, [schedulers.data]);

  const selectedGatra = GATRAS.find((gatra) => gatra.key === selectedKey) ?? GATRAS[0];
  const SelectedGatraIcon = selectedGatra.icon;
  const selected = latestByGatra.get(selectedKey);
  const selectedScheduler = schedulerByGatra.get(selectedKey);
  const selectedConfiguration =
    selectedScheduler?.configuration?.type === "engine_actor_group"
      ? selectedScheduler.configuration
      : null;
  const selectedPlatforms = Array.from(
    new Set(selectedConfiguration?.tasks.map((task) => task.platform) ?? []),
  );
  const hasActiveExecution = Boolean(
    selectedScheduler && ["RUNNING", "QUEUED"].includes(selectedScheduler.status),
  );
  const actionError =
    actions.run.error ??
    actions.stop.error ??
    actions.pause.error ??
    actions.resume.error ??
    actions.update.error;
  const actionPending =
    actions.run.isPending ||
    actions.stop.isPending ||
    actions.pause.isPending ||
    actions.resume.isPending ||
    actions.update.isPending;

  const confirmSchedulerAction = () => {
    if (!confirmation) return;
    const onSuccess = () => setConfirmation(null);
    if (confirmation.kind === "save") {
      const { scheduler, cronExpression, configuration } = confirmation;
      actions.update.mutate(
        {
          id: scheduler.id,
          input: { triggerType: "CRON", cronExpression, configuration },
        },
        {
          onSuccess: () => {
            actions.resume.mutate(scheduler.id, {
              onSuccess: () => {
                setEditingSchedulerId(null);
                setConfirmation(null);
              },
            });
          },
        },
      );
      return;
    }
    if (confirmation.kind === "run") {
      actions.run.mutate(confirmation.scheduler.id, { onSuccess });
      return;
    }
    if (confirmation.kind === "stop") {
      actions.stop.mutate(confirmation.scheduler.id, { onSuccess });
      return;
    }
    if (confirmation.kind === "pause") {
      actions.pause.mutate(confirmation.scheduler.id, { onSuccess });
      return;
    }
    actions.resume.mutate(confirmation.scheduler.id, { onSuccess });
  };

  const confirmationContent = (() => {
    if (!confirmation) return { title: "", description: "", confirmLabel: "Lanjutkan" };
    if (confirmation.kind === "stop") {
      return {
        title: `Hentikan Gatra ${confirmation.label}?`,
        description:
          "Job aktif beserta antreannya dihentikan. Hasil yang sudah selesai tetap tersimpan.",
        confirmLabel: "Ya, hentikan",
      };
    }
    if (confirmation.kind === "pause") {
      return {
        title: `Nonaktifkan jadwal ${confirmation.label}?`,
        description:
          "Eksekusi otomatis malam berikutnya dinonaktifkan. Konfigurasi dan hasil lama tidak dihapus.",
        confirmLabel: "Ya, nonaktifkan",
      };
    }
    if (confirmation.kind === "resume") {
      return {
        title: `Aktifkan jadwal ${confirmation.label}?`,
        description:
          "Scheduler akan aktif pada jam WIB yang tersimpan. Tindakan ini tidak langsung menjalankan scraping.",
        confirmLabel: "Ya, aktifkan",
      };
    }
    if (confirmation.kind === "save") {
      return {
        title: `Simpan perubahan Gatra ${confirmation.label}?`,
        description:
          "Konfigurasi baru akan disimpan dan scheduler diaktifkan sebagai SCHEDULED. Scraping tidak langsung berjalan; eksekusi mengikuti jam WIB yang disimpan.",
        confirmLabel: "Ya, simpan",
      };
    }
    return {
      title: `Jalankan Gatra ${confirmation.label} sekarang?`,
      description:
        "Instagram, TikTok, Twitter/X, dan News diproses berurutan memakai konfigurasi pada kartu ini, lalu komentar dan analisis AI diselesaikan.",
      confirmLabel: "Ya, jalankan",
    };
  })();

  return (
    <PermissionGuard module="ipoleksosbudhankam">
      <PageHeader
        title="IPOLEKSOSBUDHANKAM"
        description={`Asesmen tujuh gatra digital ${activeWorkspace?.name ?? "workspace"}; setiap gatra dapat dikonfigurasi dan dijalankan secara terpisah.`}
      />
      <div className="space-y-6">
        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-end">
          <div className="space-y-1">
            <Label htmlFor="ipoleks-date" className="font-mono text-xs uppercase">
              Tanggal hasil
            </Label>
            <Input
              id="ipoleks-date"
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className="w-52"
            />
          </div>
          <div className="text-xs text-muted-foreground sm:ml-auto">
            {schedulers.isLoading
              ? "Memeriksa jadwal…"
              : `${schedulerByGatra.size} konfigurasi gatra tersedia`}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => Promise.all([analysis.refetch(), schedulers.refetch()])}
          >
            <RefreshCw className={analysis.isFetching ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            Refresh
          </Button>
        </section>

        {analysis.isError ? (
          <ErrorAlert
            title="Data IPOLEKSOSBUDHANKAM tidak dapat dimuat"
            message={analysis.error.message}
            onRetry={() => analysis.refetch()}
          />
        ) : null}
        {schedulers.isError ? (
          <ErrorAlert
            title="Jadwal IPOLEKSOSBUDHANKAM tidak dapat dimuat"
            message={schedulers.error.message}
            onRetry={() => schedulers.refetch()}
          />
        ) : null}
        {actionError ? (
          <ErrorAlert
            title="Aksi scheduler gagal"
            message={actionError.message}
            onRetry={() => schedulers.refetch()}
          />
        ) : null}

        <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {GATRAS.map((gatra) => {
            const Icon = gatra.icon;
            const item = latestByGatra.get(gatra.key);
            const scheduler = schedulerByGatra.get(gatra.key);
            const cardStatus =
              scheduler && ["RUNNING", "QUEUED"].includes(scheduler.status)
                ? scheduler.status
                : item
                  ? "COMPLETED"
                  : (scheduler?.status ?? "BELUM DIATUR");
            const active = selectedKey === gatra.key;
            return (
              <button
                type="button"
                key={gatra.key}
                onClick={() => {
                  setSelectedKey(gatra.key);
                  setEditingSchedulerId(null);
                  setVisibleResultKey(null);
                }}
                className={`rounded-xl border p-4 text-left transition-colors ${
                  active
                    ? "border-primary bg-primary/5"
                    : "border-border bg-card hover:border-primary/50"
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-lg bg-primary/10 text-primary">
                    <Icon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold">{gatra.label}</p>
                      <Badge
                        variant={statusVariant(cardStatus)}
                        className="px-1.5 py-0 text-[10px]"
                      >
                        {cardStatus}
                      </Badge>
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {item
                        ? `${item.sourceCount} sumber · ${item.sentiment || "belum dinilai"}`
                        : "Belum ada hasil pada tanggal ini"}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </div>
              </button>
            );
          })}
        </section>

        <section className="rounded-xl border border-border bg-card">
          <div className="flex flex-col gap-4 border-b border-border p-5 lg:flex-row lg:items-center">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <SelectedGatraIcon className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-lg font-semibold">Jadwal Gatra {selectedGatra.label}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {selectedScheduler?.name ?? "Scheduler belum tersedia"}
                </p>
              </div>
            </div>
            {selectedScheduler ? (
              <div className="flex flex-wrap items-center gap-2 lg:ml-auto">
                <Badge variant={statusVariant(selectedScheduler.status)}>
                  SCHEDULER {selectedScheduler.status}
                </Badge>
                {selected ? <Badge variant="success">HASIL COMPLETED</Badge> : null}
                {selectedScheduler.status === "PAUSED" && can("scheduler.resume") ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={actionPending}
                    onClick={() =>
                      setConfirmation({
                        kind: "resume",
                        scheduler: selectedScheduler,
                        label: selectedGatra.label,
                      })
                    }
                  >
                    <Power className="h-4 w-4" />
                    Aktifkan jadwal
                  </Button>
                ) : null}
                {selectedScheduler.status === "SCHEDULED" && can("scheduler.pause") ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={actionPending}
                    onClick={() =>
                      setConfirmation({
                        kind: "pause",
                        scheduler: selectedScheduler,
                        label: selectedGatra.label,
                      })
                    }
                  >
                    <PauseCircle className="h-4 w-4" />
                    Nonaktifkan
                  </Button>
                ) : null}
                {!hasActiveExecution &&
                (can("scheduler.update") || can("scheduler.manage")) &&
                editingSchedulerId !== selectedScheduler.id ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={actionPending}
                    onClick={() => setEditingSchedulerId(selectedScheduler.id)}
                  >
                    <Pencil className="h-4 w-4" />
                    Edit
                  </Button>
                ) : null}
                {!hasActiveExecution && can("scheduler.run") ? (
                  <Button
                    size="sm"
                    disabled={actionPending}
                    onClick={() =>
                      setConfirmation({
                        kind: "run",
                        scheduler: selectedScheduler,
                        label: selectedGatra.label,
                      })
                    }
                  >
                    <Play className="h-4 w-4" />
                    Jalankan sekarang
                  </Button>
                ) : null}
                {hasActiveExecution && (can("scheduler.pause") || can("scheduler.manage")) ? (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={actionPending}
                    onClick={() =>
                      setConfirmation({
                        kind: "stop",
                        scheduler: selectedScheduler,
                        label: selectedGatra.label,
                      })
                    }
                  >
                    <Square className="h-4 w-4" />
                    Stop
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>

          {schedulers.isLoading ? (
            <div className="flex items-center gap-2 p-5 text-sm text-muted-foreground">
              <LoaderCircle className="h-4 w-4 animate-spin" />
              Memuat detail scheduler…
            </div>
          ) : selectedScheduler && selectedConfiguration ? (
            <div className="space-y-5 p-5">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-lg border border-border bg-muted/20 p-3">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Clock3 className="h-4 w-4" />
                    Jadwal harian
                  </div>
                  <p className="mt-2 text-sm font-semibold">
                    {scheduleTime(selectedConfiguration)}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-muted/20 p-3">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <CalendarClock className="h-4 w-4" />
                    Eksekusi berikutnya
                  </div>
                  <p className="mt-2 text-sm font-semibold">
                    {selectedScheduler.status === "PAUSED"
                      ? "Jadwal dinonaktifkan"
                      : formatJakartaDateTime(selectedScheduler.nextRunAt)}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-muted/20 p-3">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Activity className="h-4 w-4" />
                    Eksekusi terakhir
                  </div>
                  <p className="mt-2 text-sm font-semibold">
                    {formatJakartaDateTime(selectedScheduler.lastRunAt)}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-muted/20 p-3">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Users className="h-4 w-4" />
                    Cakupan
                  </div>
                  <p className="mt-2 text-sm font-semibold">
                    {selectedPlatforms.join(", ") || "Belum dikonfigurasi"}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Hijau hanya ditampilkan setelah hasil berstatus COMPLETED.
                  </p>
                </div>
              </div>

              {editingSchedulerId === selectedScheduler.id ? (
                <SchedulerEditor
                  key={`${selectedScheduler.id}-${selectedScheduler.updatedAt ?? ""}`}
                  gatraKey={selectedKey}
                  gatraLabel={selectedGatra.label}
                  scheduler={selectedScheduler}
                  configuration={selectedConfiguration}
                  canEdit={can("scheduler.update") || can("scheduler.manage")}
                  saving={actions.update.isPending || actions.resume.isPending}
                  onCancel={() => setEditingSchedulerId(null)}
                  onSave={(cronExpression, configuration) =>
                    setConfirmation({
                      kind: "save",
                      scheduler: selectedScheduler,
                      label: selectedGatra.label,
                      cronExpression,
                      configuration,
                    })
                  }
                />
              ) : (
                <div className="grid gap-4 rounded-lg border border-border bg-muted/10 p-4 lg:grid-cols-2">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Keyword terkunci
                    </p>
                    <div className="mt-2 whitespace-pre-wrap font-mono text-sm">
                      {selectedConfiguration.queries.join("\n")}
                    </div>
                  </div>
                  <div className="space-y-3 text-sm">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Konfigurasi
                      </p>
                      <p className="mt-2">
                        {selectedConfiguration.dateFrom} sampai {selectedConfiguration.dateTo}
                      </p>
                      <p>
                        Mode{" "}
                        {selectedConfiguration.relevanceMode === "broad"
                          ? "umum / kontekstual"
                          : "eksplisit / akurat"}
                        {" · "}
                        Top 10 komentar{" "}
                        {selectedConfiguration.includeTopComments === false ? "nonaktif" : "aktif"}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Konteks analisis AI
                      </p>
                      <p className="mt-1 text-muted-foreground">{selectedConfiguration.context}</p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="p-5 text-sm text-muted-foreground">
              Konfigurasi Gatra {selectedGatra.label} belum tersedia. Administrator dapat membuat
              ulang konfigurasi dari halaman Laporan Harian.
            </div>
          )}
        </section>

        {analysis.isLoading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-card p-10 text-sm text-muted-foreground">
            <LoaderCircle className="h-5 w-5 animate-spin" />
            Memuat hasil analisis gatra…
          </div>
        ) : selected ? (
          <section className="space-y-4 rounded-xl border border-border bg-card p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div>
                <p className="font-semibold">Hasil Gatra {selectedGatra.label}</p>
                <p className="text-sm text-muted-foreground">
                  Hasil tersimpan per kartu dan hanya dibuka saat diperlukan.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                className="sm:ml-auto"
                onClick={() =>
                  setVisibleResultKey((current) => (current === selectedKey ? null : selectedKey))
                }
              >
                <Eye className="h-4 w-4" />
                {visibleResultKey === selectedKey ? "Tutup detail hasil" : "Lihat detail hasil"}
                {visibleResultKey === selectedKey ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </Button>
            </div>
            {visibleResultKey === selectedKey ? <MonitoringWorkspace item={selected} /> : null}
          </section>
        ) : (
          <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
            <p className="font-semibold">Belum ada hasil {selectedGatra.label}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Hasil akan muncul setelah scheduler menyelesaikan Instagram, TikTok, Twitter/X, News,
              komentar, dan analisis AI.
            </p>
          </div>
        )}

        <AlertDialog
          open={Boolean(confirmation)}
          title={confirmationContent.title}
          description={confirmationContent.description}
          confirmLabel={confirmationContent.confirmLabel}
          tone={
            confirmation?.kind === "stop" || confirmation?.kind === "pause"
              ? "destructive"
              : "default"
          }
          loading={actionPending}
          onConfirm={confirmSchedulerAction}
          onOpenChange={(open) => {
            if (!open && !actionPending) setConfirmation(null);
          }}
        />
      </div>
    </PermissionGuard>
  );
}
