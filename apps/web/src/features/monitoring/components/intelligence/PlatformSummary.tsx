"use client";

import React from "react";
import { FileText, MessageSquare, ThumbsUp, Activity, MessageCircle } from "lucide-react";
import { IntelligenceBadge } from "./IntelligenceBadge";

interface PlatformSummaryProps {
  platformName: string;
  postsCollected: number;
  commentsCollected: number;
  topEngagement: number;
  avgSentiment: string;
  dominantNarrative?: string;
}

export function PlatformSummary({
  platformName,
  postsCollected,
  commentsCollected,
  topEngagement,
  avgSentiment,
  dominantNarrative,
}: PlatformSummaryProps) {
  const sentimentTone = avgSentiment.toLowerCase().includes("negatif")
    ? "critical"
    : avgSentiment.toLowerCase().includes("positif")
    ? "success"
    : "warning";

  return (
    <div className="rounded-xl border border-border bg-card text-card-foreground p-4 space-y-3 shadow-xs">
      <div className="flex items-center justify-between border-b border-border pb-2.5">
        <h4 className="font-mono text-xs font-bold tracking-wider uppercase text-foreground flex items-center gap-2">
          <Activity className="h-3.5 w-3.5 text-primary" />
          <span>PLATFORM INTELLIGENCE SUMMARY — {platformName}</span>
        </h4>
        <IntelligenceBadge tone={sentimentTone} size="sm">
          Sentiment: {avgSentiment}
        </IntelligenceBadge>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {/* Metric 1 */}
        <div className="rounded-lg bg-muted/50 p-2.5 border border-border">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <FileText className="h-3.5 w-3.5 text-primary" />
            <span className="font-mono text-[10px] uppercase font-semibold">Posts Collected</span>
          </div>
          <p className="mt-1 font-mono text-base font-bold tabular-nums text-foreground">
            {postsCollected.toLocaleString("id-ID")}
          </p>
        </div>

        {/* Metric 2 */}
        <div className="rounded-lg bg-muted/50 p-2.5 border border-border">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <MessageSquare className="h-3.5 w-3.5 text-indigo-500" />
            <span className="font-mono text-[10px] uppercase font-semibold">Comments Collected</span>
          </div>
          <p className="mt-1 font-mono text-base font-bold tabular-nums text-foreground">
            {commentsCollected.toLocaleString("id-ID")}
          </p>
        </div>

        {/* Metric 3 */}
        <div className="rounded-lg bg-muted/50 p-2.5 border border-border">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <ThumbsUp className="h-3.5 w-3.5 text-emerald-500" />
            <span className="font-mono text-[10px] uppercase font-semibold">Top Engagement</span>
          </div>
          <p className="mt-1 font-mono text-base font-bold tabular-nums text-foreground">
            {topEngagement.toLocaleString("id-ID")}
          </p>
        </div>

        {/* Metric 4 */}
        <div className="rounded-lg bg-muted/50 p-2.5 border border-border">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <MessageCircle className="h-3.5 w-3.5 text-amber-500" />
            <span className="font-mono text-[10px] uppercase font-semibold">Overall Tone</span>
          </div>
          <p className="mt-1 font-mono text-xs font-bold uppercase truncate text-foreground">
            {avgSentiment}
          </p>
        </div>
      </div>

      {dominantNarrative && (
        <div className="rounded-lg bg-muted/30 p-2.5 border border-border text-xs font-sans">
          <span className="font-mono text-[10px] font-bold text-muted-foreground uppercase tracking-wider block mb-1">
            DOMINANT NARRATIVE:
          </span>
          <p className="text-foreground leading-relaxed">
            {dominantNarrative}
          </p>
        </div>
      )}
    </div>
  );
}
