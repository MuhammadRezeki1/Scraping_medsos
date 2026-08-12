"use client";

import {
  Hash,
  Instagram,
  Link2,
  MessageCircle,
  Music2,
  Newspaper,
  Play,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useMemo, useState } from "react";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { Label } from "../../../components/ui/label";
import type { InvestigationItem } from "../../investigation/types/investigation.types";
import type {
  ScrapingLookbackDays,
  ScrapingPlatform,
  StartScrapingInput,
  StartScrapingResult,
  SearchTermRecommendation,
} from "../types/report.types";
import { reportService } from "../services/report.service";

const PLATFORM_OPTIONS: Array<{
  id: ScrapingPlatform;
  label: string;
  icon: typeof Instagram;
}> = [
  { id: "instagram", label: "Instagram", icon: Instagram },
  { id: "tiktok", label: "TikTok", icon: Music2 },
  { id: "twitter", label: "Twitter/X", icon: MessageCircle },
  { id: "news", label: "News", icon: Newspaper },
];

const DEFAULT_LIMITS: Record<ScrapingPlatform, number> = {
  instagram: 10,
  tiktok: 10,
  twitter: 10,
  news: 10,
};

type SocialPlatform = Exclude<ScrapingPlatform, "news">;

const DEFAULT_COMMENT_CANDIDATE_LIMITS: Record<SocialPlatform, number> = {
  instagram: 100,
  tiktok: 100,
  twitter: 100,
};

const COMMENT_CANDIDATE_LIMIT = 200;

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

function presetDateWindow(days: ScrapingLookbackDays) {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - (days - 1));
  return { from: dateInputValue(from), to: dateInputValue(to) };
}

interface ScrapingReportFormProps {
  investigations: InvestigationItem[];
  canExecute: boolean;
  canEnrichComments: boolean;
  isSubmitting: boolean;
  isBatchActive: boolean;
  result?: StartScrapingResult;
  onSubmit: (input: StartScrapingInput) => void;
}

export function ScrapingReportForm({
  investigations,
  canExecute,
  canEnrichComments,
  isSubmitting,
  isBatchActive,
  result,
  onSubmit,
}: ScrapingReportFormProps) {
  const availableInvestigations = useMemo(
    () => investigations.filter((item) => ["ready", "running"].includes(item.status)),
    [investigations],
  );
  const [investigationId, setInvestigationId] = useState(availableInvestigations[0]?.id ?? "");
  const [mode, setMode] = useState<"keyword" | "hashtag">("keyword");
  const [relevanceMode, setRelevanceMode] = useState<"strict" | "broad">("strict");
  const [query, setQuery] = useState("");
  const [context, setContext] = useState("");
  const [lookbackDays, setLookbackDays] = useState<ScrapingLookbackDays>(30);
  const defaultDateWindow = useMemo(() => presetDateWindow(30), []);
  const [dateFrom, setDateFrom] = useState(defaultDateWindow.from);
  const [dateTo, setDateTo] = useState(defaultDateWindow.to);
  const [platforms, setPlatforms] = useState<ScrapingPlatform[]>(["instagram"]);
  const [limits, setLimits] = useState<Record<ScrapingPlatform, number>>(DEFAULT_LIMITS);
  const [commentCandidateLimits, setCommentCandidateLimits] = useState<
    Record<SocialPlatform, number>
  >(DEFAULT_COMMENT_CANDIDATE_LIMITS);
  const [includeTopComments, setIncludeTopComments] = useState(canEnrichComments);
  const [validationMessage, setValidationMessage] = useState("");
  const [showUrlRecommendation, setShowUrlRecommendation] = useState(false);
  const [sourceUrl, setSourceUrl] = useState("");
  const [recommendation, setRecommendation] = useState<SearchTermRecommendation | null>(null);
  const recommendationMutation = useMutation({
    mutationFn: (url: string) => reportService.recommendKeywords(url),
    onSuccess: (result) => {
      setRecommendation(result);
      setMode("keyword");
      setQuery(socialRecommendationQueries(result).join("\n"));
      if (!context.trim()) setContext(`Pemantauan isu berdasarkan sumber: ${result.summary}`);
      setValidationMessage("");
    },
  });
  const availablePlatforms = PLATFORM_OPTIONS.filter(
    (platform) => mode === "keyword" || platform.id !== "news",
  );
  const allAvailableSelected = availablePlatforms.every((platform) =>
    platforms.includes(platform.id),
  );
  const selectedInvestigationId = availableInvestigations.some(
    (item) => item.id === investigationId,
  )
    ? investigationId
    : (availableInvestigations[0]?.id ?? "");

  const togglePlatform = (platform: ScrapingPlatform) => {
    setPlatforms((current) =>
      current.includes(platform)
        ? current.filter((item) => item !== platform)
        : [...current, platform],
    );
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const queries = parseQueries(query);
    if (!selectedInvestigationId) {
      setValidationMessage("Pilih investigation berstatus ready atau running.");
      return;
    }
    if (queries.length === 0 || queries.some((item) => item.length < 2)) {
      setValidationMessage("Setiap keyword atau hashtag minimal 2 karakter.");
      return;
    }
    if (queries.length > 10) {
      setValidationMessage("Maksimal 10 keyword atau hashtag untuk satu laporan.");
      return;
    }
    if (context.trim().length < 3) {
      setValidationMessage("Context analisis minimal 3 karakter.");
      return;
    }
    if (platforms.length === 0) {
      setValidationMessage("Pilih minimal satu platform.");
      return;
    }
    if (!dateFrom || !dateTo || dateFrom > dateTo) {
      setValidationMessage(
        "Periode tanggal tidak valid. Tanggal mulai harus sebelum tanggal selesai.",
      );
      return;
    }
    if (dateTo > dateInputValue(new Date())) {
      setValidationMessage("Tanggal selesai tidak boleh melewati hari ini.");
      return;
    }
    setValidationMessage("");
    onSubmit({
      investigationId: selectedInvestigationId,
      mode,
      relevanceMode,
      queries,
      context: context.trim(),
      lookbackDays,
      dateFrom,
      dateTo,
      ...(recommendation?.requiredTermGroups?.length
        ? { requiredTermGroups: recommendation.requiredTermGroups }
        : {}),
      ...(recommendation?.excludedTerms?.length
        ? { excludedTerms: recommendation.excludedTerms }
        : {}),
      ...(mode === "keyword" && recommendation?.platformQueries
        ? { platformQueries: recommendation.platformQueries }
        : {}),
      ...(recommendation?.sourceUrl ? { recommendationSourceUrl: recommendation.sourceUrl } : {}),
      platforms,
      limits,
      ...(canEnrichComments
        ? {
            includeTopComments,
            commentLimits: Object.fromEntries(
              platforms
                .filter((platform) => platform !== "news")
                .map((platform) => [platform, commentCandidateLimits[platform]]),
            ),
          }
        : {}),
    });
  };

  const selectMode = (nextMode: "keyword" | "hashtag") => {
    setMode(nextMode);
    if (nextMode === "hashtag") {
      setPlatforms((current) => current.filter((platform) => platform !== "news"));
    }
  };

  return (
    <Card>
      <CardHeader className="border-b border-border p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Scraping lintas platform</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">Workspace job queue</p>
          </div>
          <Badge variant="outline">{platforms.length} platform dipilih</Badge>
        </div>
      </CardHeader>
      <CardContent className="p-5">
        <form className="space-y-5" onSubmit={submit}>
          <div className="grid gap-4 lg:grid-cols-[1fr_220px]">
            <div className="space-y-2">
              <Label htmlFor="scraping-investigation">Investigation</Label>
              <select
                id="scraping-investigation"
                value={selectedInvestigationId}
                onChange={(event) => setInvestigationId(event.target.value)}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                disabled={!canExecute || availableInvestigations.length === 0}
              >
                <option value="">Pilih investigation aktif</option>
                {availableInvestigations.map((investigation) => (
                  <option key={investigation.id} value={investigation.id}>
                    {investigation.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label>Jenis pencarian</Label>
              <div className="grid h-10 grid-cols-2 rounded-md border border-input p-1">
                <button
                  type="button"
                  className={`flex items-center justify-center gap-2 rounded-sm text-xs font-semibold ${
                    mode === "keyword"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent"
                  }`}
                  onClick={() => selectMode("keyword")}
                >
                  <Search className="h-3.5 w-3.5" />
                  Keyword
                </button>
                <button
                  type="button"
                  className={`flex items-center justify-center gap-2 rounded-sm text-xs font-semibold ${
                    mode === "hashtag"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent"
                  }`}
                  onClick={() => selectMode("hashtag")}
                >
                  <Hash className="h-3.5 w-3.5" />
                  Hashtag
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="scraping-query">{mode === "keyword" ? "Keyword" : "Hashtag"}</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="gap-2"
                onClick={() => setShowUrlRecommendation((current) => !current)}
                disabled={!canExecute}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Rekomendasi dari URL
              </Button>
            </div>
            {showUrlRecommendation ? (
              <div className="space-y-3 rounded-md border border-primary/30 bg-primary/5 p-4">
                <div>
                  <p className="text-sm font-semibold">Keyword by URL</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Bot membaca isi berita/postingan lalu membuat frasa pencarian, hashtag, dan
                    kelompok istilah wajib agar hasil tidak melenceng.
                  </p>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <Link2 className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <input
                      type="url"
                      value={sourceUrl}
                      onChange={(event) => setSourceUrl(event.target.value)}
                      placeholder="https://contoh.com/berita-atau-postingan"
                      className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm"
                    />
                  </div>
                  <Button
                    type="button"
                    className="gap-2"
                    disabled={
                      recommendationMutation.isPending ||
                      !/^https?:\/\/\S+$/i.test(sourceUrl.trim())
                    }
                    onClick={() => recommendationMutation.mutate(sourceUrl.trim())}
                  >
                    <Sparkles className="h-4 w-4" />
                    {recommendationMutation.isPending ? "Menganalisis..." : "Analisis URL"}
                  </Button>
                </div>
                {recommendationMutation.error ? (
                  <p className="text-xs text-destructive">{recommendationMutation.error.message}</p>
                ) : null}
                {recommendation ? (
                  <div className="space-y-3 rounded-md border border-border bg-background p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold">
                          {recommendation.sourceTitle || recommendation.title}
                        </p>
                        <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">
                          {recommendation.summary}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setRecommendation(null)}
                        aria-label="Hapus rekomendasi"
                      >
                        <X className="h-4 w-4 text-muted-foreground" />
                      </button>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold uppercase text-muted-foreground">
                        Syarat relevansi wajib
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {recommendation.requiredTermGroups.map((group, index) => (
                          <Badge key={`${index}-${group.join("-")}`} variant="info">
                            Grup {index + 1}: {group.join(" / ")}
                          </Badge>
                        ))}
                        {recommendation.excludedTerms.length > 0 ? (
                          <Badge variant="destructive">
                            Noise ditolak: {recommendation.excludedTerms.join(", ")}
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                    <div className="grid gap-2 md:grid-cols-2">
                      {(["instagram", "tiktok", "twitter", "news"] as const).map((platform) => (
                        <div key={platform} className="rounded border border-border p-2">
                          <p className="text-[10px] font-bold uppercase text-muted-foreground">
                            {platform === "news" ? "News (query berita)" : platform}
                          </p>
                          <div className="mt-1 space-y-1">
                            {recommendation.platformQueries[platform].map((item) => (
                              <p key={item} className="break-words font-mono text-[11px]">
                                {item}
                              </p>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setMode("keyword");
                          setQuery(socialRecommendationQueries(recommendation).join("\n"));
                        }}
                      >
                        Gunakan keyword
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setMode("hashtag");
                          setPlatforms((current) =>
                            current.filter((platform) => platform !== "news"),
                          );
                          setQuery(recommendation.hashtags.join("\n"));
                        }}
                      >
                        Gunakan hashtag
                      </Button>
                      <Badge variant={recommendation.degraded ? "warning" : "success"}>
                        {recommendation.degraded ? "Fallback lokal" : recommendation.model}
                      </Badge>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
            <textarea
              id="scraping-query"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setRecommendation(null);
              }}
              placeholder={
                mode === "keyword"
                  ? "prabowo, gibran, program makan gratis"
                  : "prabowo, indonesiaemas, makanbergizi"
              }
              disabled={!canExecute}
              maxLength={1000}
              rows={3}
              className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <p className="text-xs text-muted-foreground">
              Pisahkan dengan koma atau baris baru. {parseQueries(query).length}/10 query.
            </p>
          </div>

          <div className="space-y-2">
            <Label>Filter relevansi Instagram & TikTok</Label>
            <div className="grid gap-2 md:grid-cols-2">
              <button
                type="button"
                aria-pressed={relevanceMode === "strict"}
                onClick={() => setRelevanceMode("strict")}
                className={`rounded-md border p-3 text-left ${
                  relevanceMode === "strict"
                    ? "border-primary bg-primary/5"
                    : "border-border hover:bg-accent/40"
                }`}
              >
                <span className="block text-sm font-semibold">Eksplisit / sangat akurat</span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  Postingan harus cocok dengan aktor dan konteks isu yang dimasukkan.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={relevanceMode === "broad"}
                onClick={() => setRelevanceMode("broad")}
                className={`rounded-md border p-3 text-left ${
                  relevanceMode === "broad"
                    ? "border-primary bg-primary/5"
                    : "border-border hover:bg-accent/40"
                }`}
              >
                <span className="block text-sm font-semibold">Umum / jangkauan luas</span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  Semua postingan yang menyebut aktor/topik utama diambil, lalu diprioritaskan
                  berdasarkan like, komentar, dan views dalam rentang tanggal.
                </span>
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="scraping-context">Context analisis AI</Label>
            <textarea
              id="scraping-context"
              value={context}
              onChange={(event) => setContext(event.target.value)}
              placeholder="Contoh: Analisis respons publik terhadap kebijakan pemerintah, fokus pada isu, sentimen, dan narasi yang berulang."
              disabled={!canExecute}
              maxLength={3000}
              rows={4}
              className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <p className="text-xs text-muted-foreground">
              Context dipakai AI sebagai batas analisis, bukan sebagai keyword pencarian.
            </p>
          </div>

          <div className="space-y-2">
            <Label>Rentang waktu sumber</Label>
            <div className="grid max-w-md grid-cols-3 rounded-md border border-input p-1">
              {([7, 14, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  className={`h-8 rounded-sm text-xs font-semibold ${
                    lookbackDays === days
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent"
                  }`}
                  onClick={() => {
                    const nextWindow = presetDateWindow(days);
                    setLookbackDays(days);
                    setDateFrom(nextWindow.from);
                    setDateTo(nextWindow.to);
                  }}
                  disabled={!canExecute}
                  aria-pressed={lookbackDays === days}
                >
                  {days} hari
                </button>
              ))}
            </div>
            <div className="grid max-w-md gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="scraping-date-from">Tanggal mulai</Label>
                <input
                  id="scraping-date-from"
                  type="date"
                  value={dateFrom}
                  max={dateTo || dateInputValue(new Date())}
                  onChange={(event) => setDateFrom(event.target.value)}
                  disabled={!canExecute}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="scraping-date-to">Tanggal selesai</Label>
                <input
                  id="scraping-date-to"
                  type="date"
                  value={dateTo}
                  min={dateFrom}
                  max={dateInputValue(new Date())}
                  onChange={(event) => setDateTo(event.target.value)}
                  disabled={!canExecute}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  required
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Hanya hasil bertanggal {dateFrom || "—"} sampai {dateTo || "—"} (inklusif) yang
              disimpan dan dianalisis. Hasil tanpa tanggal atau di luar periode akan dibuang.
            </p>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Label>Platform dan jumlah postingan</Label>
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={allAvailableSelected}
                  onChange={(event) =>
                    setPlatforms(
                      event.target.checked ? availablePlatforms.map((item) => item.id) : [],
                    )
                  }
                  className="h-4 w-4 accent-primary"
                  disabled={!canExecute}
                />
                Pilih semua
              </label>
            </div>
            <div className="divide-y divide-border rounded-md border border-border">
              {availablePlatforms.map((platform) => {
                const Icon = platform.icon;
                const selected = platforms.includes(platform.id);
                return (
                  <div
                    key={platform.id}
                    className="grid min-h-20 gap-3 p-4 sm:grid-cols-[180px_1fr_54px] sm:items-center"
                  >
                    <label className="flex cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => togglePlatform(platform.id)}
                        className="h-4 w-4 accent-primary"
                        disabled={!canExecute}
                      />
                      <Icon className="h-4 w-4 text-muted-foreground" />
                      <span className="text-sm font-semibold">{platform.label}</span>
                    </label>
                    <input
                      type="range"
                      min={5}
                      max={40}
                      step={5}
                      value={limits[platform.id]}
                      disabled={!canExecute || !selected}
                      onChange={(event) =>
                        setLimits((current) => ({
                          ...current,
                          [platform.id]: Number(event.target.value),
                        }))
                      }
                      aria-label={`Jumlah postingan ${platform.label}`}
                      className="h-2 w-full cursor-pointer accent-primary disabled:cursor-not-allowed"
                    />
                    <output className="text-right text-sm font-bold tabular-nums">
                      {limits[platform.id]}
                    </output>
                  </div>
                );
              })}
            </div>
          </div>

          {canEnrichComments ? (
            <div className="space-y-3 border-t border-border pt-4">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={includeTopComments}
                  onChange={(event) => setIncludeTopComments(event.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-primary"
                />
                <span>
                  <span className="block text-sm font-semibold">
                    Ambil komentar dengan like tertinggi
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    Setiap posting menyimpan 10 komentar dengan like tertinggi.
                  </span>
                </span>
              </label>
              {includeTopComments ? (
                <div className="space-y-3">
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Jumlah kandidat adalah batas maksimal komentar yang dikumpulkan dari setiap
                    posting. Sistem otomatis memvalidasi, menghapus duplikasi, dan memilih maksimal
                    10 komentar dengan engagement tertinggi untuk analisis.
                  </p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {PLATFORM_OPTIONS.filter(
                      (
                        platform,
                      ): platform is (typeof PLATFORM_OPTIONS)[number] & {
                        id: SocialPlatform;
                      } => platform.id !== "news" && platforms.includes(platform.id),
                    ).map((platform) => (
                      <div key={platform.id} className="space-y-2 rounded-md border p-3 text-xs">
                        <Label
                          htmlFor={`search-comment-candidates-${platform.id}`}
                          className="font-semibold"
                        >
                          {platform.label}
                        </Label>
                        <div className="flex items-center gap-2">
                          <input
                            id={`search-comment-candidates-${platform.id}`}
                            type="number"
                            min={1}
                            max={COMMENT_CANDIDATE_LIMIT}
                            step={10}
                            value={commentCandidateLimits[platform.id]}
                            onChange={(event) => {
                              const value = Number(event.target.value);
                              setCommentCandidateLimits((current) => ({
                                ...current,
                                [platform.id]: Math.min(
                                  COMMENT_CANDIDATE_LIMIT,
                                  Math.max(1, Number.isFinite(value) ? Math.trunc(value) : 1),
                                ),
                              }));
                            }}
                            className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 font-mono text-xs tabular-nums"
                          />
                          <span className="whitespace-nowrap text-muted-foreground">/ post</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {validationMessage ? (
            <p className="text-xs text-destructive">{validationMessage}</p>
          ) : null}
          {!canExecute ? (
            <p className="text-xs text-muted-foreground">
              Permission engine execution diperlukan untuk menjalankan scraping.
            </p>
          ) : null}
          {availableInvestigations.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Belum ada investigation berstatus ready atau running.
            </p>
          ) : null}

          {result ? (
            <div className="flex flex-wrap items-center gap-2 border-l-2 border-success bg-success/5 px-3 py-2 text-xs">
              <span className="font-semibold">
                {result.queuedJobs} dari {result.requestedJobs} job masuk queue.
              </span>
              {result.errors.map((error) => (
                <Badge key={`${error.platform}-${error.query}`} variant="destructive">
                  {error.platform}/{error.query}: gagal
                </Badge>
              ))}
            </div>
          ) : null}

          <div className="flex justify-end">
            <Button
              type="submit"
              className="gap-2"
              disabled={
                !canExecute || isSubmitting || isBatchActive || availableInvestigations.length === 0
              }
            >
              <Play className="h-4 w-4" />
              {isSubmitting
                ? "Memasukkan ke queue..."
                : isBatchActive
                  ? "Scraping sedang berjalan"
                  : "Jalankan scraping"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
