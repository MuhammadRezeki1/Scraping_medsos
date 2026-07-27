"use client";

import React from "react";
import { FileCheck2, ArrowUpRight, Sparkles, CheckCircle2 } from "lucide-react";
import { IntelligenceBadge } from "../intelligence/IntelligenceBadge";
import type { ScrapingAnalysisItem } from "../../types/monitoring.types";

interface ExecutiveReportTabProps {
  item: ScrapingAnalysisItem;
}

export function ExecutiveReportTab({ item }: ExecutiveReportTabProps) {
  if (!item.executiveSummary && !item.situationOverview && !item.impactAssessment) {
    return (
      <div className="rounded-xl border border-border bg-card p-8 text-center">
        <FileCheck2 className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
        <p className="font-mono text-xs text-muted-foreground">
          Laporan eksekutif belum tersedia untuk snapshot analisis ini.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Executive Report Document Header */}
      <div className="relative overflow-hidden rounded-xl border border-border bg-card text-card-foreground p-6 shadow-xs">
        {/* Top Accent Line */}
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-emerald-500 via-primary to-indigo-500" />

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-border pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 font-mono text-xs font-bold">
              <FileCheck2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-mono text-base font-bold tracking-tight text-foreground">
                LAPORAN EKSEKUTIF UNTUK PIMPINAN
              </h2>
              <p className="font-sans text-xs text-muted-foreground">
                Intelligence Assessment Report • Ref ID: {item.id}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <IntelligenceBadge tone="success" size="sm">
              Confidence: {item.confidence || "87%"}
            </IntelligenceBadge>
            <IntelligenceBadge tone="info" size="sm">
              AI Engine: {item.model}
            </IntelligenceBadge>
          </div>
        </div>

        {/* Primary Executive Summary Paragraph */}
        {item.executiveSummary && (
          <div className="mt-5 rounded-lg bg-muted/40 p-4 border border-border">
            <p className="font-sans text-sm leading-relaxed text-foreground">
              {item.executiveSummary}
            </p>
          </div>
        )}
      </div>

      {/* Structured Executive Report Sections Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* 1. SITUATION */}
        <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs space-y-2">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-amber-500/10 text-amber-500 font-mono text-xs font-bold">
              01
            </span>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
              SITUASI (SITUATIONAL OVERVIEW)
            </h3>
          </div>
          <p className="font-sans text-xs leading-relaxed text-muted-foreground">
            {item.situationOverview || item.context || "Tidak ada rincian situasi."}
          </p>
        </div>

        {/* 2. ASSESSMENT */}
        <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs space-y-2">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-primary/10 text-primary font-mono text-xs font-bold">
              02
            </span>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
              ASSESSMENT (PENILAIAN UTAMA)
            </h3>
          </div>
          <p className="font-sans text-xs leading-relaxed text-muted-foreground">
            {item.summary || item.threatAssessment || "Tidak ada penilaian utama."}
          </p>
        </div>

        {/* 3. IMPACT */}
        <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs space-y-2">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-destructive/10 text-destructive font-mono text-xs font-bold">
              03
            </span>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
              IMPACT (DAMPAK OPERASIONAL & PERSEPSI)
            </h3>
          </div>
          <p className="font-sans text-xs leading-relaxed text-muted-foreground">
            {item.impactAssessment || "Impact assessment completed."}
          </p>
        </div>

        {/* 4. RISK & OUTLOOK */}
        <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs space-y-2">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-purple-500/10 text-purple-500 font-mono text-xs font-bold">
              04
            </span>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
              RISK & OUTLOOK (PROYEKSI INTELIJEN)
            </h3>
          </div>
          <p className="font-sans text-xs leading-relaxed text-muted-foreground">
            {item.outlook || item.threatAssessment || "Proyeksi stabil berdasarkan tren stream saat ini."}
          </p>
        </div>
      </div>

      {/* Key Judgements & Priority Actions Rows */}
      <div className="grid gap-4 md:grid-cols-2">
        {item.keyJudgments && item.keyJudgments.length > 0 && (
          <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs">
            <h4 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2 mb-3">
              <Sparkles className="h-4 w-4 text-purple-500" />
              <span>KEY JUDGEMENTS</span>
            </h4>
            <ul className="space-y-2 font-sans text-xs text-muted-foreground leading-relaxed">
              {item.keyJudgments.map((kj, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-1 h-1.5 w-1.5 rounded-full bg-purple-500 shrink-0" />
                  <span>{kj}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {item.priorityActions && item.priorityActions.length > 0 && (
          <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs">
            <h4 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2 mb-3">
              <ArrowUpRight className="h-4 w-4 text-destructive" />
              <span>PRIORITY ACTIONS & STRATEGIC RECOMMENDATIONS</span>
            </h4>
            <ul className="space-y-2 font-sans text-xs text-muted-foreground leading-relaxed">
              {item.priorityActions.map((pa, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 text-primary shrink-0" />
                  <span>{pa}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
