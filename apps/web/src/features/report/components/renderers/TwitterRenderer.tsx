"use client";

import { Heart, MessageCircle, Repeat2, Twitter } from "lucide-react";

interface TwitterRendererProps {
  data: unknown;
}

export function TwitterRenderer({ data }: TwitterRendererProps) {
  const root = asRecord(data);
  const profile = asRecord(root?.user) ?? asRecord(root?.profile) ?? root ?? {};
  const candidateTweets = root?.tweets ?? root?.items ?? data;
  const tweets = Array.isArray(candidateTweets)
    ? candidateTweets.map(asRecord).filter(Boolean)
    : [];

  return (
    <div className="space-y-4 text-xs">
      {/* Twitter Header */}
      <div className="rounded-lg border border-border bg-card p-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-full border border-sky-400/50 bg-sky-400/10 flex items-center justify-center text-sky-400">
            <Twitter className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-bold text-sm text-foreground">
              {text(profile.name) || text(profile.handle) || "Twitter Target"}
            </h3>
            <p className="text-muted-foreground text-[11px]">
              @{text(profile.username) || text(profile.handle) || "target"}
            </p>
          </div>
        </div>
      </div>

      {/* Tweets Thread */}
      {tweets && tweets.length > 0 && (
        <div className="space-y-2">
          {tweets.slice(0, 5).map((tweet, idx) => (
            <div key={idx} className="rounded-md border border-border bg-card p-3 space-y-2">
              <p className="text-foreground text-xs leading-relaxed">
                {text(tweet?.text) || text(tweet?.full_text) || JSON.stringify(tweet)}
              </p>
              <div className="flex items-center gap-4 text-[11px] font-mono text-muted-foreground pt-2 border-t border-border">
                <span className="flex items-center gap-1">
                  <MessageCircle className="h-3.5 w-3.5" /> {metric(tweet?.reply_count)}
                </span>
                <span className="flex items-center gap-1 text-emerald-500">
                  <Repeat2 className="h-3.5 w-3.5" /> {metric(tweet?.retweet_count)}
                </span>
                <span className="flex items-center gap-1 text-rose-500">
                  <Heart className="h-3.5 w-3.5" /> {metric(tweet?.favorite_count)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function metric(value: unknown): string | number {
  return typeof value === "number" || typeof value === "string" ? value : 0;
}
