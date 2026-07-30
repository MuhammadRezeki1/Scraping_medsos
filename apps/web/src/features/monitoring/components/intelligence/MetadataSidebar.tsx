"use client";

import React, { useState } from "react";
import {
  ShieldCheck,
  Activity,
  Layers,
  Cpu,
  Clock,
  Copy,
  AlertTriangle,
  Radio,
  FileCheck,
  CheckCircle2,
} from "lucide-react";
import { IntelligenceBadge } from "./IntelligenceBadge";
import type { ScrapingAnalysisItem } from "../../types/monitoring.types";
import { buildExecutiveWhatsAppBrief, copyText } from "../../../report/utils/executive-brief";

interface MetadataSidebarProps {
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

export function MetadataSidebar({
  item,
  totalCommentsCount = 0,
  onCopySuccess,
}: MetadataSidebarProps) {
  const [copied, setCopied] = useState(false);

  const isDegraded = item.failedJobs > 0;
  const statusTone = isDegraded ? "warning" : "success";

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
    <aside className="sticky top-6 space-y-4 rounded-xl border border-slate-200 dark:border-[#233047] bg-white dark:bg-[#111827] p-5 shadow-sm">
      {/* Top Header */}
      <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-blue-500 animate-pulse" />
          <h3 className="font-mono text-xs font-bold tracking-wider uppercase text-slate-900 dark:text-slate-100">
            INTELLIGENCE METADATA
          </h3>
        </div>
        <IntelligenceBadge tone={statusTone} size="sm">
          {isDegraded ? "DEGRADED" : "OPERATIONAL"}
        </IntelligenceBadge>
      </div>

      {/* Mission & Target */}
      <div className="space-y-1.5">
        <span className="font-mono text-[10px] font-bold uppercase text-slate-400">
          Mission Target
        </span>
        <p className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 leading-tight">
          {item.title}
        </p>
        {item.context && (
          <p className="font-sans text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
            {item.context}
          </p>
        )}
      </div>

      {/* Metadata Grid Items */}
      <div className="grid grid-cols-2 gap-2.5 border-t border-b border-slate-100 dark:border-slate-800/80 py-3 font-mono text-xs">
        {/* Coverage */}
        <div className="rounded bg-slate-50 dark:bg-slate-900/60 p-2 border border-slate-200/50 dark:border-slate-800 overflow-hidden">
          <span className="text-[10px] text-slate-400 block uppercase font-semibold tracking-wider truncate whitespace-nowrap w-full">Coverage</span>
          <span className="font-bold text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap block truncate w-full mt-0.5">
            {item.sourceCount} posts
          </span>
        </div>

        {/* Completed Jobs */}
        <div className="rounded bg-slate-50 dark:bg-slate-900/60 p-2 border border-slate-200/50 dark:border-slate-800 overflow-hidden">
          <span className="text-[10px] text-slate-400 block uppercase font-semibold tracking-wider truncate whitespace-nowrap w-full">Jobs Done</span>
          <span className="font-bold text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap block truncate w-full mt-0.5">
            {item.completedJobs} / {item.completedJobs + item.failedJobs}
          </span>
        </div>

        {/* Posts Count */}
        <div className="rounded bg-slate-50 dark:bg-slate-900/60 p-2 border border-slate-200/50 dark:border-slate-800 overflow-hidden">
          <span className="text-[10px] text-slate-400 block uppercase font-semibold tracking-wider truncate whitespace-nowrap w-full">Total Posts</span>
          <span className="font-bold text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap block truncate w-full mt-0.5">
            {item.sourceCount}
          </span>
        </div>

        {/* Comments Count */}
        <div className="rounded bg-slate-50 dark:bg-slate-900/60 p-2 border border-slate-200/50 dark:border-slate-800 overflow-hidden">
          <span className="text-[10px] text-slate-400 block uppercase font-semibold tracking-wider truncate whitespace-nowrap w-full">Comments</span>
          <span className="font-bold text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap block truncate w-full mt-0.5">
            {totalCommentsCount}
          </span>
        </div>
      </div>

      {/* Operational Key Values */}
      <div className="space-y-2.5 font-mono text-xs">
        <div className="flex items-center justify-between">
          <span className="text-slate-400 flex items-center gap-1.5 text-[11px]">
            <ShieldCheck className="h-3.5 w-3.5 text-blue-500" /> Confidence
          </span>
          <span className="font-bold text-slate-800 dark:text-slate-200">
            {item.confidence || "87%"}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-slate-400 flex items-center gap-1.5 text-[11px]">
            <Cpu className="h-3.5 w-3.5 text-indigo-500" /> AI Engine
          </span>
          <span className="font-semibold text-blue-600 dark:text-blue-400 truncate max-w-[120px]">
            {item.model || "Model provider"}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-slate-400 flex items-center gap-1.5 text-[11px]">
            <Clock className="h-3.5 w-3.5 text-slate-400" /> Generated
          </span>
          <span className="text-[11px] text-slate-700 dark:text-slate-300">
            {formatDate(item.generatedAt)}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-slate-400 flex items-center gap-1.5 text-[11px]">
            <Activity className="h-3.5 w-3.5 text-amber-500" /> Sentiment Risk
          </span>
          <IntelligenceBadge
            tone={
              item.sentiment?.toLowerCase().includes("negatif")
                ? "critical"
                : "info"
            }
            size="sm"
          >
            {item.sentiment || "Neutral"}
          </IntelligenceBadge>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-slate-400 flex items-center gap-1.5 text-[11px]">
            <Layers className="h-3.5 w-3.5 text-emerald-500" /> Active Platforms
          </span>
          <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 uppercase">
            {item.platforms?.join(", ") || "All"}
          </span>
        </div>
      </div>

      {/* Action Button: Copy WA Brief */}
      <div className="pt-2">
        <button
          type="button"
          onClick={handleCopyWA}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 font-mono text-xs font-bold text-white shadow hover:bg-blue-700 active:scale-[0.98] transition-all"
        >
          {copied ? (
            <>
              <CheckCircle2 className="h-4 w-4" />
              <span>Brief Tersalin!</span>
            </>
          ) : (
            <>
              <Copy className="h-4 w-4" />
              <span>Copy Executive Brief WA</span>
            </>
          )}
        </button>
      </div>
    </aside>
  );
}
