"use client";

import React from "react";
import { Eye, Cpu, ShieldCheck } from "lucide-react";
import { IntelligenceBadge } from "../../monitoring/components/intelligence/IntelligenceBadge";
import type { SourcePlatform } from "@sios/engine-contracts";

interface ExecutionPreviewCardProps {
  name: string;
  investigationTitle?: string | undefined;
  searchType: "keyword" | "hashtag";
  queryText: string;
  selectedPlatforms: SourcePlatform[];
  lookbackDays: number;
  maxItems: number;
  includeTopComments: boolean;
  commentLimits: Record<string, number>;
  triggerType: "CRON" | "INTERVAL" | "MANUAL";
  selectedHours: number[];
  intervalMinutes: number;
}

export function ExecutionPreviewCard({
  name,
  investigationTitle,
  searchType,
  queryText,
  selectedPlatforms,
  lookbackDays,
  maxItems,
  includeTopComments,
  commentLimits,
  triggerType,
  selectedHours,
  intervalMinutes,
}: ExecutionPreviewCardProps) {
  const queryCount = queryText
    .split(/[,\n;]/)
    .map((q) => q.trim())
    .filter(Boolean).length;

  const estimatedJobsPerRun = queryCount * selectedPlatforms.length;
  const estimatedPostsPerRun = estimatedJobsPerRun * maxItems;

  let scheduleSummary = "Hanya Eksekusi Manual";
  if (triggerType === "CRON") {
    if (selectedHours.length === 24) {
      scheduleSummary = "Setiap Jam (24 Kali Sehari)";
    } else if (selectedHours.length > 0) {
      scheduleSummary = `Harian jam ${selectedHours
        .map((h) => `${String(h).padStart(2, "0")}.00`)
        .join(", ")} WIB (${selectedHours.length} eksekusi/hari)`;
    } else {
      scheduleSummary = "Belum ada jam terpilih";
    }
  } else if (triggerType === "INTERVAL") {
    scheduleSummary = `Setiap ${intervalMinutes} Menit`;
  }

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
          <span className="font-sans text-[11px] text-muted-foreground block">
            Inv: {investigationTitle || "Belum dipilih"}
          </span>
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

      {/* Bottom Key Detail Line */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 font-mono text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-500" />
          <span>
            Analisis Komentar:{" "}
            <strong className="text-foreground">
              {includeTopComments ? "AKTIF (Maks 10 Komentar/Post)" : "NONAKTIF"}
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-purple-500" />
          <span>
            Engine AI: <strong className="text-foreground">ComboChatBot v3.0 OSINT Engine</strong>
          </span>
        </div>
      </div>
    </div>
  );
}
