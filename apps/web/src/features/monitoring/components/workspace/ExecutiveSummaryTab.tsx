"use client";

import React, { useState } from "react";
import {
  ShieldCheck,
  Bot,
  Clock,
  Layers,
  Sparkles,
  ArrowUpRight,
  Copy,
  CheckCircle2,
  Radio,
  FileText,
} from "lucide-react";
import { IntelligenceBadge } from "../intelligence/IntelligenceBadge";
import type { ScrapingAnalysisItem } from "../../types/monitoring.types";
import { buildExecutiveWhatsAppBrief, copyText } from "../../../report/utils/executive-brief";

interface ExecutiveSummaryTabProps {
  item: ScrapingAnalysisItem;
  totalCommentsCount?: number;
  onCopySuccess?: (() => void) | undefined;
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

export function ExecutiveSummaryTab({
  item,
  totalCommentsCount = 0,
  onCopySuccess,
}: ExecutiveSummaryTabProps) {
  const [copied, setCopied] = useState(false);

  const confidenceTone = item.confidence?.includes("tinggi")
    ? "success"
    : item.confidence?.includes("sedang")
    ? "warning"
    : "info";

  const isDegraded = item.failedJobs > 0;

  const handleCopyWA = async () => {
    const brief = buildExecutiveWhatsAppBrief({
      title: item.title,
      context: item.context,
      generatedAt: item.generatedAt,
      executiveSummary: item.executiveSummary,
      situationOverview: item.situationOverview,
      impactAssessment: item.impactAssessment,
      outlook: item.outlook,
      keyJudgments: item.keyJudgments,
      threatAssessment: item.threatAssessment,
      priorityActions: item.priorityActions,
      confidence: item.confidence,
    });
    await copyText(brief);
    setCopied(true);
    if (onCopySuccess) onCopySuccess();
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="space-y-6">
      {/* ── Compact Integrated Metadata Header Card ──────────────────── */}
      <div className="relative overflow-hidden rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs transition-colors duration-200">
        {/* Top Accent Line */}
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-primary via-indigo-500 to-emerald-500" />

        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <IntelligenceBadge tone="info" size="sm">
                <Radio className="h-3 w-3 animate-pulse text-primary" />
                MISSION TARGET
              </IntelligenceBadge>
              <IntelligenceBadge tone={confidenceTone} size="sm">
                Confidence {item.confidence || "87%"}
              </IntelligenceBadge>
              <IntelligenceBadge tone={isDegraded ? "warning" : "success"} size="sm">
                {isDegraded ? "DEGRADED STREAM" : "OPERATIONAL"}
              </IntelligenceBadge>
            </div>

            <h2 className="font-mono text-base font-bold tracking-tight text-foreground truncate">
              {item.title}
            </h2>

            {item.context && (
              <p className="font-sans text-xs text-muted-foreground line-clamp-2">
                {item.context}
              </p>
            )}
          </div>

          {/* Quick Metrics & Actions */}
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3 lg:border-t-0 lg:pt-0 shrink-0">
            <div className="grid grid-cols-3 gap-2 font-mono text-xs text-center min-w-0">
              <div className="rounded-lg bg-muted/50 px-2.5 py-1.5 border border-border overflow-hidden min-w-[85px] flex flex-col justify-center items-center">
                <span className="text-[10px] text-muted-foreground block uppercase font-semibold tracking-wider truncate whitespace-nowrap w-full">Coverage</span>
                <span className="font-bold text-foreground tabular-nums whitespace-nowrap text-xs block truncate w-full mt-0.5">
                  {item.sourceCount} posts
                </span>
              </div>
              <div className="rounded-lg bg-muted/50 px-2.5 py-1.5 border border-border overflow-hidden min-w-[85px] flex flex-col justify-center items-center">
                <span className="text-[10px] text-muted-foreground block uppercase font-semibold tracking-wider truncate whitespace-nowrap w-full">Jobs Done</span>
                <span className="font-bold text-foreground tabular-nums whitespace-nowrap text-xs block truncate w-full mt-0.5">
                  {item.completedJobs} / {item.completedJobs + item.failedJobs}
                </span>
              </div>
              <div className="rounded-lg bg-muted/50 px-2.5 py-1.5 border border-border overflow-hidden min-w-[85px] flex flex-col justify-center items-center">
                <span className="text-[10px] text-muted-foreground block uppercase font-semibold tracking-wider truncate whitespace-nowrap w-full">Comments</span>
                <span className="font-bold text-foreground tabular-nums whitespace-nowrap text-xs block truncate w-full mt-0.5">
                  {totalCommentsCount}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCopyWA}
              className="flex shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-3.5 py-2 font-mono text-xs font-bold text-primary-foreground shadow-xs hover:opacity-90 active:scale-[0.98] transition-all whitespace-nowrap"
            >
              {copied ? (
                <>
                  <CheckCircle2 className="h-4 w-4 text-emerald-300" />
                  <span>WA Brief Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  <span>Copy WA Brief</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Technical Metadata Row */}
        <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-border pt-3 font-mono text-xs text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <Bot className="h-3.5 w-3.5 text-primary" />
            <span>AI Model: <strong className="text-foreground">{item.model || "Model provider"}</strong></span>
          </div>
          <div className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Timestamp: <strong className="text-foreground">{formatDate(item.generatedAt)}</strong></span>
          </div>
          <div className="flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 text-emerald-500" />
            <span>Target Badges:</span>
            {item.queries?.map((q) => (
              <IntelligenceBadge key={q} tone="neutral" size="sm">
                {item.mode === "hashtag" ? "#" : ""}
                {q}
              </IntelligenceBadge>
            ))}
          </div>
        </div>
      </div>

      {/* ── Main Executive Brief Content ─────────────────────────────── */}
      {item.executiveSummary && (
        <div className="rounded-xl border border-primary/20 bg-primary/5 p-5 shadow-xs">
          <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-2 mb-2">
            <FileText className="h-4 w-4" />
            <span>EXECUTIVE BRIEF & OVERVIEW</span>
          </h3>
          <p className="font-sans text-sm leading-relaxed font-medium text-foreground">
            {item.executiveSummary}
          </p>
        </div>
      )}

      {/* ── 4 Structured Sections Grid: Situation, Assessment, Key Judgement, Operational Impact ─ */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* 01 SITUATION */}
        <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs space-y-2">
          <div className="flex items-center gap-2 mb-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-amber-500/10 text-amber-500 font-mono text-xs font-bold">
              01
            </span>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
              SITUATION (SITUASI OPERASIONAL)
            </h3>
          </div>
          <p className="font-sans text-xs leading-relaxed text-muted-foreground">
            {item.situationOverview || item.context || "Tidak ada detail situasi tambahan."}
          </p>
        </div>

        {/* 02 ASSESSMENT */}
        <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs space-y-2">
          <div className="flex items-center gap-2 mb-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-primary/10 text-primary font-mono text-xs font-bold">
              02
            </span>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
              ASSESSMENT (PENILAIAN ANCAMAN & ANTIMATRIX)
            </h3>
          </div>
          <p className="font-sans text-xs leading-relaxed text-muted-foreground">
            {item.summary || item.threatAssessment || "Tidak ada penilaian ancaman tambahan."}
          </p>
          {item.outlook && (
            <div className="mt-2 font-mono text-[11px] text-primary bg-primary/5 p-2 rounded border border-primary/20">
              <span className="font-bold">OUTLOOK:</span> {item.outlook}
            </div>
          )}
        </div>

        {/* 03 KEY JUDGEMENTS */}
        <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs space-y-2">
          <div className="flex items-center gap-2 mb-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-purple-500/10 text-purple-500 font-mono text-xs font-bold">
              03
            </span>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
              KEY JUDGEMENTS (ANALISIS KUNCI INTELIJEN)
            </h3>
          </div>
          {item.keyJudgments && item.keyJudgments.length > 0 ? (
            <ul className="space-y-2 font-sans text-xs text-muted-foreground">
              {item.keyJudgments.map((j, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <Sparkles className="h-3.5 w-3.5 text-purple-500 shrink-0 mt-0.5" />
                  <span>{j}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="font-sans text-xs text-muted-foreground">
              {item.summary}
            </p>
          )}
        </div>

        {/* 04 OPERATIONAL IMPACT */}
        <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs space-y-2">
          <div className="flex items-center gap-2 mb-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-destructive/10 text-destructive font-mono text-xs font-bold">
              04
            </span>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
              OPERATIONAL IMPACT & PRIORITY ACTIONS
            </h3>
          </div>
          <p className="font-sans text-xs leading-relaxed text-muted-foreground mb-2">
            {item.impactAssessment || "Stream monitoring indicates high operational priority."}
          </p>
          {item.priorityActions && item.priorityActions.length > 0 && (
            <div className="space-y-1.5 border-t border-border pt-2">
              <span className="font-mono text-[10px] font-bold text-destructive uppercase tracking-wider">
                Priority Actions:
              </span>
              <ul className="space-y-1 font-sans text-xs text-muted-foreground">
                {item.priorityActions.map((act, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <ArrowUpRight className="h-3.5 w-3.5 text-destructive shrink-0 mt-0.5" />
                    <span>{act}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
