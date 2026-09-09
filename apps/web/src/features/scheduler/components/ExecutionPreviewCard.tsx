"use client";

import React from "react";
import { Eye, Cpu, ShieldCheck } from "lucide-react";
import { IntelligenceBadge } from "../../monitoring/components/intelligence/IntelligenceBadge";
import type { SourcePlatform } from "@sios/engine-contracts";
import type { DailyScheduleSlot, SchedulerDisplayFilter } from "../types/scheduler.types";
import type { FrequencyMode } from "./SchedulePresets";

interface ExecutionPreviewCardProps {
  name: string;
  searchType: "keyword" | "hashtag";
  queryText: string;
  selectedPlatforms: SourcePlatform[];
  lookbackDays: number;
  maxItems: number;
  includeTopComments: boolean;
  topCommentsLimit: number;
  commentLimits: Record<string, number>;
  commentSelectionStrategy:
    "top_engagement" | "latest_activity" | "representative" | "deep_investigation";
  triggerType: "CRON" | "INTERVAL" | "MANUAL";
  selectedSlots: DailyScheduleSlot[];
  intervalMinutes: number;
  queryMode: "single" | "all_terms" | "separate";
  relevanceMode: "strict" | "broad";
  dateRangeMode: "rolling" | "custom";
  dateFrom: string;
  dateTo: string;
  analysisContext: string;
  displayFilters: Partial<Record<SourcePlatform, SchedulerDisplayFilter>>;
  frequencyMode: FrequencyMode;
  scheduleWeekdays: number[];
  scheduleMonthlyDays: number[];
}

export function ExecutionPreviewCard({
  name,
  searchType,
  queryText,
  selectedPlatforms,
  lookbackDays,
  maxItems,
  includeTopComments,
  topCommentsLimit,
  commentLimits,
  commentSelectionStrategy,
  triggerType,
  selectedSlots,
  intervalMinutes,
  queryMode,
  relevanceMode,
  dateRangeMode,
  dateFrom,
  dateTo,
  analysisContext,
  displayFilters,
  frequencyMode,
  scheduleWeekdays,
  scheduleMonthlyDays,
}: ExecutionPreviewCardProps) {
  const queries = queryText
    .split(/[,\n;]/)
    .map((q) => q.trim())
    .filter(Boolean);
  const queryCount = queries.length;

  const estimatedJobsPerRun = queryCount * selectedPlatforms.length;
  const estimatedPostsPerRun = queryCount * selectedPlatforms.length * maxItems;
  const estimatedCommentsPerRun = selectedPlatforms.reduce(
    (total, platform) =>
      total + (platform === "news" ? 0 : (commentLimits[platform] ?? 0) * maxItems * queryCount),
    0,
  );

  let scheduleSummary = "Hanya Eksekusi Manual";
  if (triggerType === "CRON") {
    if (selectedSlots.length === 24 && selectedSlots.every((slot) => slot.minute === 0)) {
      scheduleSummary = "Setiap Jam (24 Kali Sehari)";
    } else if (selectedSlots.length > 0) {
      scheduleSummary = `Harian jam ${selectedSlots
        .map(
          (slot) => `${String(slot.hour).padStart(2, "0")}:${String(slot.minute).padStart(2, "0")}`,
        )
        .join(", ")} WIB (${selectedSlots.length} eksekusi/hari)`;
    } else {
      scheduleSummary = "Belum ada jam terpilih";
    }
  } else if (triggerType === "INTERVAL") {
    scheduleSummary = `Setiap ${intervalMinutes} Menit`;
  }

  if (triggerType === "CRON" && frequencyMode === "weekly") {
    const weekdayLabels = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
    scheduleSummary = `Mingguan ${scheduleWeekdays.map((day) => weekdayLabels[day]).join(", ")} · ${selectedSlots
      .map(
        (slot) => `${String(slot.hour).padStart(2, "0")}:${String(slot.minute).padStart(2, "0")}`,
      )
      .join(", ")} WIB`;
  } else if (triggerType === "CRON" && frequencyMode === "monthly") {
    scheduleSummary = `Bulanan tanggal ${scheduleMonthlyDays.join(", ")} · ${selectedSlots
      .map(
        (slot) => `${String(slot.hour).padStart(2, "0")}:${String(slot.minute).padStart(2, "0")}`,
      )
      .join(", ")} WIB`;
  }

  const queryModeLabel =
    queryMode === "all_terms"
      ? "Semua kata wajib (AND)"
      : queryMode === "separate"
        ? "Keyword terpisah"
        : "Satu keyword";
  const activeDisplayFilters = Object.entries(displayFilters).flatMap(([platform, filter]) => {
    if (!filter) return [];
    const values = [
      filter.minLikes ? `like ≥ ${filter.minLikes}` : "",
      filter.minComments ? `komentar ≥ ${filter.minComments}` : "",
      filter.minViews ? `views ≥ ${filter.minViews}` : "",
      filter.minShares ? `share ≥ ${filter.minShares}` : "",
    ].filter(Boolean);
    return values.length > 0
      ? [`${platform === "twitter" ? "X" : platform}: ${values.join(", ")}`]
      : [];
  });

  return (
    <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs space-y-4 transition-colors duration-200">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <Eye className="h-5 w-5 text-primary" />
          <div>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
              SEKSI 05 — RINGKASAN JADWAL EKSEKUSI (LIVE PREVIEW)
            </h3>
            <p className="font-sans text-xs text-muted-foreground">
              Kalkulasi real-time cakupan job dan postingan per siklus eksekusi
            </p>
          </div>
        </div>
        <IntelligenceBadge tone="info" size="sm">
          Ringkasan Misi
        </IntelligenceBadge>
      </div>

      {/* Grid Overview */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Mission */}
        <div className="rounded-lg bg-muted/40 p-3 border border-border">
          <span className="font-mono text-[10px] font-bold uppercase text-muted-foreground block">
            Nama Laporan
          </span>
          <span className="font-mono text-xs font-bold text-foreground truncate block mt-1">
            {name || "Belum ada nama"}
          </span>
          <span className="font-sans text-[11px] text-muted-foreground block">Workspace aktif</span>
        </div>

        {/* Search & Platforms */}
        <div className="rounded-lg bg-muted/40 p-3 border border-border">
          <span className="font-mono text-[10px] font-bold uppercase text-muted-foreground block">
            Jenis Pencarian & Scope
          </span>
          <span className="font-mono text-xs font-bold text-foreground block uppercase mt-1">
            {searchType === "keyword" ? "Kata Kunci" : "Hashtag"} • {queryCount} Query
          </span>
          <span className="font-sans text-[11px] text-muted-foreground capitalize block truncate">
            Platform: {selectedPlatforms.join(", ") || "Belum ada"}
          </span>
        </div>

        {/* Estimated Jobs */}
        <div className="rounded-lg bg-muted/40 p-3 border border-border">
          <span className="font-mono text-[10px] font-bold uppercase text-muted-foreground block">
            Estimasi Job / Eksekusi
          </span>
          <span className="font-mono text-base font-extrabold tabular-nums text-foreground block mt-0.5">
            {estimatedJobsPerRun} Job
          </span>
          <span className="font-sans text-[11px] text-muted-foreground block">
            ~{estimatedPostsPerRun} Postingan maks / eksekusi
          </span>
        </div>

        {/* Schedule */}
        <div className="rounded-lg bg-muted/40 p-3 border border-border">
          <span className="font-mono text-[10px] font-bold uppercase text-muted-foreground block">
            Frekuensi Eksekusi
          </span>
          <span className="font-mono text-xs font-bold text-primary truncate block mt-1">
            {scheduleSummary}
          </span>
          <span className="font-sans text-[11px] text-muted-foreground block">
            Rentang: {lookbackDays} Hari Terakhir
          </span>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-border bg-muted/20 p-4">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Keyword yang dipantau
          </span>
          <div className="mt-3 flex flex-wrap gap-2">
            {queries.length > 0 ? (
              queries.map((query) => (
                <span
                  key={query}
                  className="rounded-full border border-primary/30 bg-primary/10 px-3 py-1 font-mono text-[11px] font-semibold text-primary"
                >
                  {query}
                </span>
              ))
            ) : (
              <span className="text-xs text-muted-foreground">Belum ada keyword.</span>
            )}
          </div>
          <dl className="mt-4 grid grid-cols-[120px_1fr] gap-x-3 gap-y-2 text-xs">
            <dt className="text-muted-foreground">Mode keyword</dt>
            <dd className="font-semibold text-foreground">{queryModeLabel}</dd>
            <dt className="text-muted-foreground">Relevansi</dt>
            <dd className="font-semibold text-foreground">
              {relevanceMode === "strict" ? "Ketat" : "Luas"}
            </dd>
            <dt className="text-muted-foreground">Rentang data</dt>
            <dd className="font-semibold text-foreground">
              {dateFrom} – {dateTo} (
              {dateRangeMode === "rolling" ? "preset dinamis" : "durasi custom dinamis"})
            </dd>
            <dt className="text-muted-foreground">Filter tampilan</dt>
            <dd className="font-semibold text-foreground">
              {activeDisplayFilters.length > 0
                ? activeDisplayFilters.join(" · ")
                : "Tidak ada filter minimum"}
            </dd>
          </dl>
        </div>

        <div className="rounded-lg border border-border bg-muted/20 p-4">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Instruksi analisis
          </span>
          <p className="mt-3 line-clamp-5 whitespace-pre-wrap text-xs leading-5 text-foreground">
            {analysisContext.trim() || "Tidak ada konteks analisis tambahan."}
          </p>
          <div className="mt-4 rounded-md border border-border bg-background/60 px-3 py-2 text-xs">
            <span className="text-muted-foreground">Jadwal: </span>
            <strong className="text-foreground">{scheduleSummary}</strong>
          </div>
        </div>
      </div>

      {/* Bottom Key Detail Line */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 font-mono text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-500" />
          <span>
            Analisis Komentar:{" "}
            <strong className="text-foreground">
              {includeTopComments
                ? `AKTIF (${commentSelectionStrategy === "latest_activity" ? "komentar terbaru" : "like terbanyak"}; hingga ${estimatedCommentsPerRun.toLocaleString("id-ID")} kandidat; menampilkan ${topCommentsLimit}/post)`
                : "NONAKTIF"}
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-purple-500" />
          <span>
            Engine AI: <strong className="text-foreground">Mengikuti konfigurasi server</strong>
          </span>
        </div>
      </div>
    </div>
  );
}
