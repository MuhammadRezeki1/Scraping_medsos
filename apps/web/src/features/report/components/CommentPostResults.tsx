"use client";

import {
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Instagram,
  LayoutGrid,
  MessageSquareText,
  Music2,
  Twitter,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import type { ScrapingPlatform } from "../types/report.types";
import type { ReportTopCommentGroup } from "../utils/report-sources";

export function CommentPostResults({ groups }: { groups: ReportTopCommentGroup[] }) {
  const [activePlatform, setActivePlatform] = useState<ScrapingPlatform | "all">("all");
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const availablePlatforms = [...new Set(groups.map((group) => group.platform))];
  const effectivePlatform =
    activePlatform === "all" || availablePlatforms.includes(activePlatform)
      ? activePlatform
      : "all";
  const visibleGroups =
    effectivePlatform === "all"
      ? groups
      : groups.filter((group) => group.platform === effectivePlatform);
  const visiblePosts = useMemo(
    () => visibleGroups.flatMap((group) => group.posts.map((post) => ({ group, post }))),
    [visibleGroups],
  );
  const totalPages = Math.max(1, Math.ceil(visiblePosts.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedPosts = visiblePosts.slice((currentPage - 1) * pageSize, currentPage * pageSize);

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
          onClick={() => {
            setActivePlatform("all");
            setPage(1);
          }}
        />
        {groups.map((group) => (
          <PlatformTab
            key={group.platform}
            active={effectivePlatform === group.platform}
            label={platformLabel(group.platform)}
            icon={platformIcon(group.platform)}
            onClick={() => {
              setActivePlatform(group.platform);
              setPage(1);
            }}
          />
        ))}
      </div>

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        {paginatedPosts.map(({ group, post }, postIndex) => {
          const PlatformIcon = platformIcon(group.platform);
          const absoluteIndex = (currentPage - 1) * pageSize + postIndex + 1;
          return (
            <section
              key={`${group.platform}-${post.parentPostUrl}`}
              className="border-b border-border last:border-0"
            >
              <header className="space-y-2 bg-muted/25 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <PlatformIcon className="h-4 w-4 text-primary" />
                    Posting {absoluteIndex} · {platformLabel(group.platform)}
                    {post.author ? ` · ${formatAuthor(post.author)}` : ""}
                  </h3>
                  <div className="flex items-center gap-2">
                    <CommentJobTimer
                      status={post.status}
                      startedAt={post.startedAt}
                      finishedAt={post.finishedAt}
                    />
                    <Badge variant="outline">{post.comments.length}/10 komentar</Badge>
                    <a
                      href={post.parentPostUrl}
                      target="_blank"
                      rel="noreferrer"
                      title="Buka posting asli"
                      className="text-primary hover:text-primary/80"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>
                </div>
                {post.caption ? (
                  <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">
                    {post.caption}
                  </p>
                ) : null}
              </header>
              <div className="divide-y divide-border px-4">
                {post.comments.length > 0 ? (
                  post.comments.map((comment, index) => (
                    <article
                      key={`${post.parentPostUrl}-${comment.author}-${index}`}
                      className="grid gap-2 py-3 sm:grid-cols-[2rem_10rem_minmax(0,1fr)_auto]"
                    >
                      <span className="font-mono text-xs font-bold text-primary">#{index + 1}</span>
                      <span className="truncate text-xs font-semibold">
                        {formatAuthor(comment.author)}
                      </span>
                      <p className="text-xs leading-5 text-foreground">{comment.text}</p>
                      <Badge variant="info" className="w-fit">
                        {comment.likes} like
                      </Badge>
                    </article>
                  ))
                ) : (
                  <p className="py-4 text-xs text-muted-foreground">
                    Komentar belum tersedia atau job komentar gagal.
                  </p>
                )}
              </div>
            </section>
          );
        })}
      </div>
      {totalPages > 1 ? (
        <div className="flex items-center justify-end gap-2">
          <span className="text-xs text-muted-foreground">
            Halaman {currentPage} dari {totalPages}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={currentPage <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
          >
            <ChevronLeft className="h-4 w-4" />
            Sebelumnya
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={currentPage >= totalPages}
            onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
          >
            Berikutnya
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      ) : null}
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
