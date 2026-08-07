"use client";

import React, { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  MessageSquare,
  Share2,
  ThumbsUp,
} from "lucide-react";
import { IntelligenceBadge } from "./IntelligenceBadge";

export interface PostItemData {
  postUrl: string;
  postAuthor: string;
  postCaption: string;
  postImageUrl?: string;
  comments: Array<{
    author: string;
    text: string;
    likes: number;
  }>;
  platform?: string;
  likesCount?: number;
  viewsCount?: number;
  commentsCount?: number;
  sharesCount?: number;
}

interface PostCardProps {
  post: PostItemData;
  platform: string;
  index: number;
}

export function PostCard({ post, platform, index }: PostCardProps) {
  const [expanded, setExpanded] = useState(false);

  const calculatedLikes =
    post.likesCount ?? post.comments.reduce((sum, c) => sum + (c.likes || 0), 0);
  const totalComments = post.commentsCount ?? post.comments.length;

  return (
    <div className="rounded-xl border border-border bg-card text-card-foreground shadow-xs transition-colors duration-200 hover:border-accent">
      {post.postImageUrl ? (
        <a href={post.postUrl} target="_blank" rel="noreferrer" className="block">
          {/* eslint-disable-next-line @next/next/no-img-element -- remote media hosts are dynamic */}
          <img
            src={post.postImageUrl}
            alt=""
            className="aspect-video w-full rounded-t-xl border-b border-border object-cover"
          />
        </a>
      ) : null}
      {/* Top Header Row */}
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted border border-border font-mono text-xs font-bold text-foreground capitalize">
            {platform.substring(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] font-bold text-primary">
                POST #{index + 1}
              </span>
              <span className="font-mono text-xs font-bold text-foreground truncate">
                @{post.postAuthor.replace(/^@/, "")}
              </span>
              <IntelligenceBadge tone="neutral" size="sm" className="capitalize">
                {platform}
              </IntelligenceBadge>
            </div>
            {post.postCaption && (
              <p className="mt-1 line-clamp-2 font-sans text-xs text-muted-foreground">
                {post.postCaption}
              </p>
            )}
          </div>
        </div>

        {/* Engagement Stats & Links */}
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3 sm:border-t-0 sm:pt-0">
          <div className="flex items-center gap-3 font-mono text-xs text-muted-foreground tabular-nums">
            <span className="flex items-center gap-1">
              <ThumbsUp className="h-3.5 w-3.5 text-primary" />
              {calculatedLikes.toLocaleString("id-ID")}
            </span>
            <span className="flex items-center gap-1">
              <MessageSquare className="h-3.5 w-3.5 text-indigo-500" />
              {totalComments}
            </span>
            {post.viewsCount !== undefined ? (
              <span className="flex items-center gap-1">
                <Eye className="h-3.5 w-3.5 text-sky-500" />
                {post.viewsCount.toLocaleString("id-ID")}
              </span>
            ) : null}
            {post.sharesCount !== undefined ? (
              <span className="flex items-center gap-1">
                <Share2 className="h-3.5 w-3.5 text-violet-500" />
                {post.sharesCount.toLocaleString("id-ID")}
              </span>
            ) : null}
          </div>

          {post.postUrl && (
            <a
              href={post.postUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded bg-primary/10 px-2.5 py-1 font-mono text-xs font-semibold text-primary hover:bg-primary/20"
            >
              <span>View</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          )}

          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            className="flex items-center gap-1 rounded border border-border bg-muted/50 px-2.5 py-1 font-mono text-xs font-semibold text-foreground hover:bg-muted"
          >
            <span>{expanded ? "Hide" : `Comments (${post.comments.length})`}</span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Expanded Details & Nested Comments */}
      {expanded && (
        <div className="border-t border-border bg-muted/30 p-4 space-y-3">
          {post.postCaption && (
            <div className="rounded-lg bg-card p-3 border border-border">
              <span className="font-mono text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                Full Caption:
              </span>
              <p className="font-sans text-xs text-foreground leading-relaxed">
                {post.postCaption}
              </p>
            </div>
          )}

          <div className="space-y-2">
            <h5 className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Top Engagement Comments ({post.comments.length}):
            </h5>
            {post.comments.length > 0 ? (
              <div className="overflow-hidden rounded-lg border border-border bg-card">
                {post.comments.map((comment, i) => (
                  <div
                    key={`${comment.author}-${i}`}
                    className="grid gap-2 border-b border-border px-3 py-2.5 last:border-b-0 sm:grid-cols-[2rem_minmax(0,1fr)_auto]"
                  >
                    <span className="font-mono text-[11px] font-bold text-primary">#{i + 1}</span>
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] font-semibold text-foreground">
                        @{comment.author.replace(/^@/, "")}
                      </p>
                      <p className="mt-0.5 text-xs leading-5 text-foreground">{comment.text}</p>
                    </div>
                    <span className="inline-flex items-center gap-1 self-start whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                      <ThumbsUp className="h-3 w-3" />
                      {Number(comment.likes || 0).toLocaleString("id-ID")} like
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="font-sans text-xs text-muted-foreground italic">
                Belum ada komentar terdeteksi untuk postingan ini.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
