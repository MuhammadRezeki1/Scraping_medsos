"use client";

import React from "react";
import {
  ShieldAlert,
  Bot,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Flame,
  ArrowUpRight,
  Sparkles,
  Layers,
} from "lucide-react";
import { IntelligenceBadge } from "./IntelligenceBadge";
import type { ScrapingAnalysisItem } from "../../types/monitoring.types";

interface ExecutiveSummaryProps {
  item: ScrapingAnalysisItem;
  onCopyWA?: () => void;
}

function formatDate(dateStr: string) {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Jakarta",
    }).format(new Date(dateStr));
  } catch {
    return dateStr;
  }
}

export function ExecutiveSummary({ item }: ExecutiveSummaryProps) {
  const confidenceTone = item.confidence?.includes("tinggi")
    ? "success"
    : item.confidence?.includes("sedang")
    ? "warning"
    : "info";

  return (
    <section className="relative overflow-hidden rounded-xl border border-slate-300/80 bg-white p-5 dark:border-[#233047] dark:bg-[#111827] shadow-sm transition-all duration-200">
      {/* Top Indicator Line */}
      <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-blue-600 via-indigo-500 to-sky-400" />

      {/* Header Bar */}
      <div className="flex flex-col gap-3 pb-4 border-b border-slate-200 dark:border-slate-800/80 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-500/10 border border-blue-500/30 text-blue-600 dark:text-blue-400">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-mono text-sm font-bold tracking-wider uppercase text-slate-900 dark:text-slate-100">
                INTELLIGENCE EXECUTIVE SUMMARY PANEL
              </h2>
              <IntelligenceBadge tone={confidenceTone} size="sm">
                Confidence {item.confidence || "87%"}
              </IntelligenceBadge>
            </div>
            <p className="text-xs font-sans text-slate-500 dark:text-slate-400 mt-0.5">
              Ref ID: <span className="font-mono text-[11px] text-blue-600 dark:text-blue-400">{item.id}</span>
            </p>
          </div>
        </div>

        {/* Metadata items */}
        <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300">
            <Bot className="h-3.5 w-3.5 text-blue-500" />
            <span>AI: {item.model || "Model provider"}</span>
          </div>
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            <span>Update: {formatDate(item.generatedAt)}</span>
          </div>
        </div>
      </div>

      {/* Keywords & Entity Badges Row */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="font-mono text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold flex items-center gap-1">
          <Layers className="h-3 w-3" /> Target Entities:
        </span>
        {item.queries?.map((q) => (
          <IntelligenceBadge key={q} tone="info" size="sm">
            {item.mode === "hashtag" ? "#" : ""}
            {q}
          </IntelligenceBadge>
        ))}
        {item.platforms?.map((p) => (
          <IntelligenceBadge key={p} tone="neutral" size="sm">
            {p}
          </IntelligenceBadge>
        ))}
        {item.sentiment && (
          <IntelligenceBadge
            tone={
              item.sentiment.toLowerCase().includes("negatif")
                ? "critical"
                : item.sentiment.toLowerCase().includes("positif")
                ? "success"
                : "warning"
            }
            size="sm"
          >
            Sentiment: {item.sentiment}
          </IntelligenceBadge>
        )}
      </div>

      {/* Primary Executive Brief Overview */}
      {item.executiveSummary && (
        <div className="mt-4 rounded-lg bg-blue-50/50 p-4 dark:bg-slate-900/50 border border-blue-100 dark:border-blue-900/30">
          <p className="font-sans text-sm leading-relaxed font-medium text-slate-800 dark:text-slate-200">
            {item.executiveSummary}
          </p>
        </div>
      )}

      {/* Four Structured Intelligence Sections: Situation, Assessment, Key Judgment, Operational Impact */}
      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        {/* SITUATION */}
        <div className="flex flex-col rounded-lg border border-slate-200 p-4 dark:border-slate-800 dark:bg-slate-900/30">
          <div className="flex items-center gap-2 mb-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-amber-500/10 text-amber-500 font-mono text-xs font-bold">
              01
            </span>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
              SITUATION (SITUASI)
            </h3>
          </div>
          <p className="font-sans text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {item.situationOverview || item.context || "Tidak ada detail situasi tambahan."}
          </p>
        </div>

        {/* ASSESSMENT */}
        <div className="flex flex-col rounded-lg border border-slate-200 p-4 dark:border-slate-800 dark:bg-slate-900/30">
          <div className="flex items-center gap-2 mb-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-blue-500/10 text-blue-500 font-mono text-xs font-bold">
              02
            </span>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
              ASSESSMENT (PENILAIAN)
            </h3>
          </div>
          <p className="font-sans text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {item.summary || item.threatAssessment || "Tidak ada penilaian ancaman tambahan."}
          </p>
          {item.outlook && (
            <div className="mt-2 text-[11px] font-mono text-blue-600 dark:text-blue-400 bg-blue-500/5 p-2 rounded border border-blue-500/20">
              <span className="font-bold">OUTLOOK:</span> {item.outlook}
            </div>
          )}
        </div>

        {/* KEY JUDGMENT */}
        <div className="flex flex-col rounded-lg border border-slate-200 p-4 dark:border-slate-800 dark:bg-slate-900/30">
          <div className="flex items-center gap-2 mb-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-purple-500/10 text-purple-500 font-mono text-xs font-bold">
              03
            </span>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
              KEY JUDGMENTS (ANALISIS KUNCI)
            </h3>
          </div>
          {item.keyJudgments && item.keyJudgments.length > 0 ? (
            <ul className="space-y-1.5 font-sans text-xs text-slate-600 dark:text-slate-300">
              {item.keyJudgments.map((j, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <Sparkles className="h-3.5 w-3.5 text-purple-500 shrink-0 mt-0.5" />
                  <span>{j}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="font-sans text-xs text-slate-500 dark:text-slate-400">
              {item.summary}
            </p>
          )}
        </div>

        {/* OPERATIONAL IMPACT */}
        <div className="flex flex-col rounded-lg border border-slate-200 p-4 dark:border-slate-800 dark:bg-slate-900/30">
          <div className="flex items-center gap-2 mb-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-red-500/10 text-red-500 font-mono text-xs font-bold">
              04
            </span>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
              OPERATIONAL IMPACT & ACTIONS
            </h3>
          </div>
          <p className="font-sans text-xs leading-relaxed text-slate-600 dark:text-slate-300 mb-2">
            {item.impactAssessment || "Impact assessment is active based on real-time stream data."}
          </p>
          {item.priorityActions && item.priorityActions.length > 0 && (
            <div className="space-y-1.5 border-t border-slate-200 dark:border-slate-800 pt-2">
              <span className="font-mono text-[10px] font-bold text-red-600 dark:text-red-400 uppercase tracking-wider">
                Priority Mitigation:
              </span>
              <ul className="space-y-1 font-sans text-xs text-slate-600 dark:text-slate-300">
                {item.priorityActions.map((act, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <ArrowUpRight className="h-3.5 w-3.5 text-red-500 shrink-0 mt-0.5" />
                    <span>{act}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
