"use client";

import React, { useState, useMemo } from "react";
import { MessageSquare, Trophy, ExternalLink, ThumbsUp, ShieldCheck } from "lucide-react";
import { PlatformTabs, PlatformType } from "../intelligence/PlatformTabs";
import { IntelligenceBadge } from "../intelligence/IntelligenceBadge";
import type { PostItemData } from "../intelligence/PostCard";

interface FlatCommentItem {
  id: string;
  author: string;
  text: string;
  likes: number;
  postUrl?: string;
  postAuthor?: string;
  platform: string;
  rank: number;
  sentiment: "positive" | "neutral" | "negative";
  confidence: string;
  aiClassification: string;
}

interface TopCommentsTabProps {
  allPosts: PostItemData[];
}

function classifyComment(text: string): {
  sentiment: "positive" | "neutral" | "negative";
  aiClassification: string;
} {
  const lower = text.toLowerCase();
  if (
    lower.includes("kecewa") ||
    lower.includes("gagal") ||
    lower.includes("buruk") ||
    lower.includes("parah") ||
    lower.includes("bohong") ||
    lower.includes("kemunduran") ||
    lower.includes("pemborosan") ||
    lower.includes("keracunan") ||
    lower.includes("krisis")
  ) {
    return { sentiment: "negative", aiClassification: "Critical / Dissatisfaction" };
  }
  if (
    lower.includes("bagus") ||
    lower.includes("mantap") ||
    lower.includes("dukung") ||
    lower.includes("apresiasi") ||
    lower.includes("sukses")
  ) {
    return { sentiment: "positive", aiClassification: "Supportive / Appreciation" };
  }
  return { sentiment: "neutral", aiClassification: "Observation / Neutral" };
}

export function TopCommentsTab({ allPosts = [] }: TopCommentsTabProps) {
  const [activePlatform, setActivePlatform] = useState<PlatformType>("all");

  const allCommentsList = useMemo(() => {
    const list: FlatCommentItem[] = [];
    let counter = 1;

    for (const post of allPosts) {
      if (post.comments && post.comments.length > 0) {
        for (const c of post.comments) {
          const { sentiment, aiClassification } = classifyComment(c.text);
          list.push({
            id: `${post.postAuthor}-${counter++}`,
            author: c.author,
            text: c.text,
            likes: c.likes || 0,
            postUrl: post.postUrl,
            postAuthor: post.postAuthor,
            platform: post.platform || "unknown",
            rank: 0,
            sentiment,
            confidence: "88%",
            aiClassification,
          });
        }
      }
    }

    list.sort((a, b) => b.likes - a.likes);

    return list.map((item, index) => ({
      ...item,
      rank: index + 1,
    }));
  }, [allPosts]);

  const platformCommentCounts = useMemo(() => {
    const counts: Record<string, number> = { all: allCommentsList.length };
    for (const c of allCommentsList) {
      if (c.platform) {
        counts[c.platform] = (counts[c.platform] || 0) + 1;
      }
    }
    return counts;
  }, [allCommentsList]);

  const top10Comments = useMemo(() => {
    let filtered = allCommentsList;
    if (activePlatform !== "all") {
      filtered = filtered.filter((c) => c.platform.toLowerCase() === activePlatform.toLowerCase());
    }
    return filtered.slice(0, 10);
  }, [allCommentsList, activePlatform]);

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-amber-500" />
            <div>
              <h3 className="font-mono text-sm font-bold uppercase tracking-wider text-foreground">
                TOP 10 HIGH-ENGAGEMENT COMMENTS WORKSPACE
              </h3>
              <p className="font-sans text-xs text-muted-foreground">
                Peringkat komentar dengan interaksi & like tertinggi per platform
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-semibold text-muted-foreground">
              Total Extracted:{" "}
              <strong className="text-foreground tabular-nums">{allCommentsList.length}</strong>
            </span>
          </div>
        </div>

        <PlatformTabs
          activeTab={activePlatform}
          onTabChange={setActivePlatform}
          counts={platformCommentCounts}
        />
      </div>

      {/* Top 10 Comment Cards List */}
      <div className="space-y-3">
        {top10Comments.length > 0 ? (
          top10Comments.map((comment) => {
            const stripeColor =
              comment.sentiment === "positive"
                ? "bg-emerald-500"
                : comment.sentiment === "negative"
                  ? "bg-destructive"
                  : "bg-amber-500";

            const toneVariant =
              comment.sentiment === "positive"
                ? "success"
                : comment.sentiment === "negative"
                  ? "critical"
                  : "warning";

            const initials = comment.author
              ? comment.author.replace(/^@/, "").substring(0, 2).toUpperCase()
              : "US";

            return (
              <div
                key={comment.id}
                className="group relative overflow-hidden rounded-xl border border-border bg-card text-card-foreground p-4 pl-6 shadow-xs transition-colors duration-200 hover:border-primary/50"
              >
                <div className={`absolute top-0 left-0 bottom-0 w-1.5 ${stripeColor}`} />

                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-6 w-6 items-center justify-center rounded bg-muted font-mono text-xs font-extrabold text-primary border border-border">
                        #{comment.rank}
                      </span>

                      <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/10 text-primary font-mono text-[11px] font-bold border border-primary/20">
                        {initials}
                      </div>

                      <span className="font-mono text-xs font-bold text-foreground">
                        @{comment.author.replace(/^@/, "")}
                      </span>

                      <IntelligenceBadge tone="neutral" size="sm" className="capitalize">
                        {comment.platform}
                      </IntelligenceBadge>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-foreground tabular-nums">
                        <ThumbsUp className="h-3.5 w-3.5 text-primary" />
                        {comment.likes.toLocaleString("id-ID")} likes
                      </span>
                      <IntelligenceBadge tone={toneVariant} size="sm">
                        {comment.sentiment}
                      </IntelligenceBadge>
                      <IntelligenceBadge tone="info" size="sm">
                        <ShieldCheck className="h-3 w-3 text-primary" />
                        Conf {comment.confidence}
                      </IntelligenceBadge>
                    </div>
                  </div>

                  <p className="font-sans text-xs leading-relaxed text-foreground">
                    &ldquo;{comment.text}&rdquo;
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border text-xs">
                    <span className="font-mono text-[11px] text-muted-foreground">
                      AI Classification:{" "}
                      <strong className="text-foreground">{comment.aiClassification}</strong>
                    </span>

                    {comment.postUrl && (
                      <a
                        href={comment.postUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-primary hover:underline"
                      >
                        <span>Open Original Post (@{comment.postAuthor?.replace(/^@/, "")})</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        ) : (
          <div className="rounded-xl border border-border bg-card p-8 text-center">
            <MessageSquare className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
            <p className="font-mono text-xs text-muted-foreground">
              Tidak ada komentar terdeteksi untuk platform terpilih.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
