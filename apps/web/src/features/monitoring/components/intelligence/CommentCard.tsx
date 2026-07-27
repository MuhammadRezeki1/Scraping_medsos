"use client";

import React from "react";
import { ExternalLink, ThumbsUp } from "lucide-react";
import { IntelligenceBadge } from "./IntelligenceBadge";

export interface CommentData {
  author: string;
  text: string;
  likes: number;
  postUrl?: string;
  postAuthor?: string;
  sentiment?: "positive" | "neutral" | "negative" | string;
}

interface CommentCardProps {
  comment: CommentData;
  postUrl?: string;
}

function detectCommentSentiment(text: string, providedSentiment?: string): "positive" | "neutral" | "negative" {
  if (providedSentiment) {
    const lower = providedSentiment.toLowerCase();
    if (lower.includes("pos") || lower === "positive") return "positive";
    if (lower.includes("neg") || fontContainsNegativeKeywords(text)) return "negative";
    return "neutral";
  }
  if (fontContainsNegativeKeywords(text)) return "negative";
  if (fontContainsPositiveKeywords(text)) return "positive";
  return "neutral";
}

function fontContainsNegativeKeywords(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("kecewa") ||
    lower.includes("gagal") ||
    lower.includes("buruk") ||
    lower.includes("parah") ||
    lower.includes("bohong") ||
    lower.includes("rugi") ||
    lower.includes("kemunduran") ||
    lower.includes("omon") ||
    lower.includes("pemborosan") ||
    lower.includes("keracunan") ||
    lower.includes("krisis")
  );
}

function fontContainsPositiveKeywords(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("bagus") ||
    lower.includes("mantap") ||
    lower.includes("dukung") ||
    lower.includes("apresiasi") ||
    lower.includes("maju") ||
    lower.includes("sukses") ||
    lower.includes("terbaik")
  );
}

export function CommentCard({ comment, postUrl }: CommentCardProps) {
  const sentiment = detectCommentSentiment(comment.text, comment.sentiment);
  const targetUrl = comment.postUrl || postUrl;

  const stripeColor =
    sentiment === "positive"
      ? "bg-emerald-500"
      : sentiment === "negative"
      ? "bg-destructive"
      : "bg-amber-500";

  const toneVariant =
    sentiment === "positive"
      ? "success"
      : sentiment === "negative"
      ? "critical"
      : "warning";

  const initials = comment.author
    ? comment.author.replace(/^@/, "").substring(0, 2).toUpperCase()
    : "US";

  return (
    <div className="group relative overflow-hidden rounded-lg border border-border bg-card text-card-foreground p-3.5 pl-5 transition-colors duration-150 hover:border-primary/50 shadow-xs">
      {/* Left Colored Sentiment Stripe */}
      <div className={`absolute top-0 left-0 bottom-0 w-1 ${stripeColor}`} />

      <div className="flex flex-col gap-2">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {/* Avatar Badge */}
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-muted border border-border font-mono text-[11px] font-bold text-foreground">
              {initials}
            </div>
            <span className="font-mono text-xs font-semibold text-foreground">
              @{comment.author.replace(/^@/, "")}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground tabular-nums">
              <ThumbsUp className="h-3 w-3 text-muted-foreground" />
              {comment.likes?.toLocaleString("id-ID") ?? 0} likes
            </span>
            <IntelligenceBadge tone={toneVariant} size="sm">
              {sentiment}
            </IntelligenceBadge>
          </div>
        </div>

        {/* Comment Text */}
        <p className="font-sans text-xs leading-relaxed text-foreground">
          {comment.text}
        </p>

        {/* Footer Link */}
        {targetUrl && (
          <div className="pt-1">
            <a
              href={targetUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-primary hover:underline"
            >
              <span>Open Original Post</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
