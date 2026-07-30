"use client";

import {
  Instagram,
  LayoutGrid,
  LoaderCircle,
  Music2,
  Newspaper,
  RefreshCw,
  Twitter,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ErrorAlert } from "../../../../../components/common/ErrorAlert";
import { Badge } from "../../../../../components/ui/badge";
import { Button } from "../../../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../../../components/ui/card";
import { EngineResultView } from "../../../../engine/components/EngineResultView";
import { SocialTopPostsPanel } from "../../../../engine/components/SocialTopPostsPanel";
import type {
  ScrapingBatchResult,
  ScrapingPlatform,
  StartScrapingResult,
} from "../../../types/report.types";

interface ScrapingResultDialogProps {
  open: boolean;
  result?: StartScrapingResult;
  batch?: ScrapingBatchResult;
  isLoading: boolean;
  error: string | null;
  onReset: () => void;
  onRefresh: () => void;
  onNext: () => void;
}

const PLATFORM_DETAILS: Record<ScrapingPlatform, { label: string; icon: typeof Instagram }> = {
  instagram: { label: "Instagram", icon: Instagram },
  tiktok: { label: "TikTok", icon: Music2 },
  twitter: { label: "Twitter/X", icon: Twitter },
  news: { label: "News", icon: Newspaper },
};

function statusVariant(status: string) {
  if (status === "completed") return "success";
  if (status === "failed" || status === "cancelled") return "destructive";
  return "info";
}

export function ScrapingResultDialog({
  open,
  result,
  batch,
  isLoading,
  error,
  onReset,
  onRefresh,
  onNext,
}: ScrapingResultDialogProps) {
  const [activePlatform, setActivePlatform] = useState<ScrapingPlatform | "all">("all");
  if (!open || !result) return null;
  const canContinue = Boolean(batch && batch.pending === 0 && batch.completed > 0);
  const batchItems = new Map((batch?.items ?? []).map((item) => [item.registryJobId, item]));
  const availablePlatforms = [...new Set(result.jobs.map((item) => item.platform))];
  const visibleJobs =
    activePlatform === "all"
      ? result.jobs
      : result.jobs.filter((item) => item.platform === activePlatform);
  const completedSocialResults = (batch?.items ?? [])
    .filter(
      (item) =>
        item.status === "completed" &&
        item.result &&
        (item.platform === "instagram" ||
          item.platform === "tiktok" ||
          item.platform === "twitter"),
    )
    .map((item) => item.result)
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  return (
    <section className="space-y-4 border-t border-border pt-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-base font-bold">Hasil scraping laporan</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {result.queuedJobs} job dipantau langsung. Halaman ini tetap aktif sampai Anda memilih
            lanjut ke analisis AI.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="gap-2" onClick={onRefresh} disabled={isLoading}>
            {isLoading ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            Refresh
          </Button>
          <Button variant="outline" onClick={onReset}>
            Ulangi
          </Button>
          <Button onClick={onNext} disabled={!canContinue}>
            Lanjut ke AI
          </Button>
        </div>
      </div>

      {batch ? (
        <div className="grid gap-3 sm:grid-cols-4">
          <StatusCount label="Total" value={batch.total} />
          <StatusCount label="Selesai" value={batch.completed} />
          <StatusCount label="Diproses" value={batch.pending} />
          <StatusCount label="Gagal" value={batch.failed} />
        </div>
      ) : null}

      {error ? <ErrorAlert title="Status scraping gagal dimuat" message={error} /> : null}

      {result.errors.length > 0 ? (
        <div className="rounded-md border border-destructive/40 p-3 text-xs text-destructive">
          {result.errors.map((item) => (
            <p key={`${item.platform}-${item.query}`}>
              {PLATFORM_DETAILS[item.platform].label}/{item.query}: {item.message}
            </p>
          ))}
        </div>
      ) : null}

      {completedSocialResults.length > 0 ? (
        <SocialTopPostsPanel
          results={completedSocialResults}
          title="Top 10 postingan lintas hasil laporan"
        />
      ) : null}

      <div
        className="flex w-fit items-center gap-1 rounded-md border border-border bg-muted/30 p-1"
        aria-label="Filter hasil scraping berdasarkan platform"
      >
        <button
          type="button"
          title="Semua platform"
          aria-label="Tampilkan semua platform"
          aria-pressed={activePlatform === "all"}
          onClick={() => setActivePlatform("all")}
          className={`grid h-8 w-8 place-items-center rounded-sm ${
            activePlatform === "all"
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-accent hover:text-foreground"
          }`}
        >
          <LayoutGrid className="h-4 w-4" />
        </button>
        {availablePlatforms.map((platform) => {
          const detail = PLATFORM_DETAILS[platform];
          const Icon = detail.icon;
          return (
            <button
              key={platform}
              type="button"
              title={detail.label}
              aria-label={`Tampilkan hasil ${detail.label}`}
              aria-pressed={activePlatform === platform}
              onClick={() => setActivePlatform(platform)}
              className={`grid h-8 w-8 place-items-center rounded-sm ${
                activePlatform === platform
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <Icon className="h-4 w-4" />
            </button>
          );
        })}
      </div>

      <div className="space-y-4">
        {visibleJobs.map((item) => {
          const detail = PLATFORM_DETAILS[item.platform];
          const Icon = detail.icon;
          const batchItem = batchItems.get(item.registryJobId);
          const status = batchItem?.status ?? item.status;
          return (
            <Card key={`${item.platform}-${item.query}-${item.registryJobId}`}>
              <CardHeader className="border-b border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Icon className="h-4 w-4 text-primary" />
                    <div>
                      <CardTitle className="text-sm">{detail.label}</CardTitle>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {result.mode}: {item.query}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {batchItem ? (
                      <Badge variant="outline">{batchItem.records} posting</Badge>
                    ) : null}
                    <Badge variant={statusVariant(status)}>{status}</Badge>
                  </div>
                </div>
              </CardHeader>
              {batchItem?.errorMessage ? (
                <CardContent className="space-y-2 p-4 text-xs text-destructive">
                  <p>{batchItem.errorMessage}</p>
                  {batchItem.requiresSessionUpdate ? (
                    <Link
                      href="/engine-sessions"
                      className="inline-flex font-semibold text-primary hover:underline"
                    >
                      Perbarui session {detail.label}
                    </Link>
                  ) : null}
                </CardContent>
              ) : null}
              {batchItem?.result ? (
                <CardContent className="p-4">
                  <EngineResultView result={batchItem.result} compact showTechnicalJson={false} />
                </CardContent>
              ) : null}
            </Card>
          );
        })}
      </div>
    </section>
  );
}

function StatusCount({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border border-border bg-background p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-bold">{value}</p>
    </div>
  );
}
