"use client";

import {
  ExternalLink,
  Clock3,
  Instagram,
  LayoutGrid,
  MessageSquareText,
  Music2,
  Twitter,
} from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";
import { Badge } from "../../../components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import type { ScrapingPlatform } from "../types/report.types";
import type { ReportTopCommentGroup } from "../utils/report-sources";

export function CommentPostResults({ groups }: { groups: ReportTopCommentGroup[] }) {
  const [activePlatform, setActivePlatform] = useState<ScrapingPlatform | "all">("all");
  const availablePlatforms = groups.map((group) => group.platform);
  const effectivePlatform =
    activePlatform === "all" || availablePlatforms.includes(activePlatform)
      ? activePlatform
      : "all";
  const visibleGroups =
    effectivePlatform === "all"
      ? groups
      : groups.filter((group) => group.platform === effectivePlatform);

  if (groups.length === 0) return null;

  return (
    <div className="space-y-4">
      <div
        className="flex w-fit items-center gap-1 rounded-md border border-border bg-muted/30 p-1"
        aria-label="Filter komentar berdasarkan platform"
      >
        <PlatformTab
          active={effectivePlatform === "all"}
          label="Semua posting"
          icon={LayoutGrid}
          onClick={() => setActivePlatform("all")}
        />
        {groups.map((group) => (
          <PlatformTab
            key={group.platform}
            active={effectivePlatform === group.platform}
            label={platformLabel(group.platform)}
            icon={platformIcon(group.platform)}
            onClick={() => setActivePlatform(group.platform)}
          />
        ))}
      </div>

      {visibleGroups.map((group) => {
        const PlatformIcon = platformIcon(group.platform);
        return (
          <section key={group.platform} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <PlatformIcon className="h-4 w-4 text-primary" />
                {platformLabel(group.platform)}
              </h3>
              <div className="flex gap-2">
                <Badge variant="outline">{group.posts.length} posting</Badge>
                <Badge variant="outline">{group.commentCount} komentar</Badge>
              </div>
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              {group.posts.map((post, postIndex) => (
                <Card key={post.parentPostUrl} className="overflow-hidden">
                  <PostThumbnail
                    imageUrl={post.imageUrl}
                    href={post.parentPostUrl}
                    alt={`Posting ${platformLabel(group.platform)} ${postIndex + 1}`}
                  />
                  <CardHeader className="space-y-2 border-b border-border p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <CardTitle className="text-sm">
                        Posting {postIndex + 1}
                        {post.author ? ` - ${formatAuthor(post.author)}` : ""}
                      </CardTitle>
                      <div className="flex items-center gap-2">
                        <CommentJobTimer
                          status={post.status}
                          startedAt={post.startedAt}
                          finishedAt={post.finishedAt}
                        />
                        <Badge variant="outline">{post.comments.length}/10 komentar</Badge>
                      </div>
                    </div>
                    {post.caption ? (
                      <p className="line-clamp-3 text-xs leading-5 text-muted-foreground">
                        {post.caption}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {post.query ? (
                        <span className="text-[11px] text-muted-foreground">
                          keyword: {post.query}
                        </span>
                      ) : (
                        <span />
                      )}
                      <a
                        href={post.parentPostUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                      >
                        Buka posting
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </CardHeader>
                  <CardContent className="max-h-[30rem] space-y-3 overflow-y-auto p-4">
                    {post.comments.length > 0 ? (
                      post.comments.map((comment, index) => (
                        <article
                          key={`${post.parentPostUrl}-${comment.author}-${index}`}
                          className="border-b border-border pb-3 last:border-0 last:pb-0"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold">
                              #{index + 1} {formatAuthor(comment.author)}
                            </span>
                            <Badge variant="info">{comment.likes} like</Badge>
                          </div>
                          <p className="mt-2 text-xs leading-5 text-foreground">{comment.text}</p>
                        </article>
                      ))
                    ) : (
                      <p className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
                        Komentar belum tersedia atau job komentar gagal.
                      </p>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function CommentJobTimer({
  status,
  startedAt,
  finishedAt,
}: {
  status: string | undefined;
  startedAt: string | null | undefined;
  finishedAt: string | null | undefined;
}) {
  const running = Boolean(
    startedAt && !finishedAt && !["failed", "cancelled"].includes(status ?? ""),
  );
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  if (!startedAt) {
    if (status && !["completed", "failed", "cancelled"].includes(status)) {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <Clock3 className="h-3 w-3" />
          Menunggu
        </span>
      );
    }
    return null;
  }

  const start = Date.parse(startedAt);
  const end = finishedAt ? Date.parse(finishedAt) : now;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;

  return (
    <span
      className="inline-flex items-center gap-1 text-[11px] tabular-nums text-muted-foreground"
      title={running ? "Waktu scraping komentar berjalan" : "Durasi scraping komentar"}
    >
      <Clock3 className={`h-3 w-3 ${running ? "text-primary" : ""}`} />
      {formatDuration(Math.max(0, end - start))}
    </span>
  );
}

function formatDuration(milliseconds: number) {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function PostThumbnail({
  imageUrl,
  href,
  alt,
}: {
  imageUrl: string | null;
  href: string;
  alt: string;
}) {
  const [failed, setFailed] = useState(false);
  if (!imageUrl || failed) return null;

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="relative block aspect-video w-full overflow-hidden bg-muted"
      aria-label={`Buka ${alt}`}
    >
      <Image
        src={imageUrl}
        alt={alt}
        fill
        unoptimized
        className="object-cover transition-transform duration-200 hover:scale-[1.02]"
        onError={() => setFailed(true)}
      />
    </a>
  );
}

function formatAuthor(author: string) {
  return author.startsWith("@") ? author : `@${author}`;
}

function platformLabel(platform: ScrapingPlatform) {
  if (platform === "instagram") return "Instagram";
  if (platform === "tiktok") return "TikTok";
  if (platform === "twitter") return "Twitter/X";
  return "News";
}

function platformIcon(platform: ScrapingPlatform) {
  if (platform === "instagram") return Instagram;
  if (platform === "tiktok") return Music2;
  if (platform === "twitter") return Twitter;
  return MessageSquareText;
}

function PlatformTab({
  active,
  label,
  icon: Icon,
  onClick,
}: {
  active: boolean;
  label: string;
  icon: typeof Instagram;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={`grid h-8 w-8 place-items-center rounded-sm ${
        active
          ? "bg-primary text-primary-foreground"
          : "text-muted-foreground hover:bg-accent hover:text-foreground"
      }`}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}
