"use client";

import { Hash, Instagram, MessageCircle, Music2, Newspaper, Play, Search } from "lucide-react";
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
} from "../types/report.types";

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
  const [query, setQuery] = useState("");
  const [context, setContext] = useState("");
  const [lookbackDays, setLookbackDays] = useState<ScrapingLookbackDays>(7);
  const [platforms, setPlatforms] = useState<ScrapingPlatform[]>(["instagram"]);
  const [limits, setLimits] = useState<Record<ScrapingPlatform, number>>(DEFAULT_LIMITS);
  const [includeTopComments, setIncludeTopComments] = useState(canEnrichComments);
  const [commentLimits, setCommentLimits] = useState<Partial<Record<ScrapingPlatform, number>>>({
    instagram: 50,
    tiktok: 50,
    twitter: 50,
  });
  const [validationMessage, setValidationMessage] = useState("");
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
    setValidationMessage("");
    onSubmit({
      investigationId: selectedInvestigationId,
      mode,
      queries,
      context: context.trim(),
      lookbackDays,
      platforms,
      limits,
      ...(canEnrichComments
        ? {
            includeTopComments,
            commentLimits,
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
            <Label htmlFor="scraping-query">{mode === "keyword" ? "Keyword" : "Hashtag"}</Label>
            <textarea
              id="scraping-query"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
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
                  onClick={() => setLookbackDays(days)}
                  disabled={!canExecute}
                  aria-pressed={lookbackDays === days}
                >
                  {days} hari
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Hanya sumber dari {lookbackDays} hari terakhir yang disimpan dan dianalisis.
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
                    Maksimal 10 posting ber-engagement tertinggi per platform. Setiap posting
                    menyimpan 10 komentar teratas.
                  </span>
                </span>
              </label>
              {includeTopComments ? (
                <div className="grid gap-3 sm:grid-cols-3">
                  {PLATFORM_OPTIONS.filter(
                    (platform) => platform.id !== "news" && platforms.includes(platform.id),
                  ).map((platform) => (
                    <label key={platform.id} className="space-y-2 rounded-md border p-3">
                      <span className="flex justify-between text-xs font-semibold">
                        <span>{platform.label}</span>
                        <span>{commentLimits[platform.id] ?? 50} komentar</span>
                      </span>
                      <input
                        type="range"
                        min={10}
                        max={100}
                        step={10}
                        value={commentLimits[platform.id] ?? 50}
                        onChange={(event) =>
                          setCommentLimits((current) => ({
                            ...current,
                            [platform.id]: Number(event.target.value),
                          }))
                        }
                        className="h-2 w-full accent-primary"
                        aria-label={`Batas komentar ${platform.label}`}
                      />
                    </label>
                  ))}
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
                !canExecute ||
                isSubmitting ||
                isBatchActive ||
                availableInvestigations.length === 0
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
