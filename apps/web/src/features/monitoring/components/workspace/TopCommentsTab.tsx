"use client";

import { ChevronLeft, ChevronRight, MessageSquare, Trophy } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "../../../../components/ui/button";
import { PlatformTabs, type PlatformType } from "../intelligence/PlatformTabs";
import { PostCard, type PostItemData } from "../intelligence/PostCard";

interface TopCommentsTabProps {
  allPosts: PostItemData[];
}

export function TopCommentsTab({ allPosts = [] }: TopCommentsTabProps) {
  const [activePlatform, setActivePlatform] = useState<PlatformType>("all");
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const rankedPosts = useMemo(
    () =>
      allPosts
        .map((post) => ({
          ...post,
          comments: [...(post.comments ?? [])]
            .sort((left, right) => Number(right.likes ?? 0) - Number(left.likes ?? 0))
            .slice(0, 10),
        }))
        .filter((post) => post.comments.length > 0)
        .sort((left, right) => {
          const leftTopComment = Number(left.comments[0]?.likes ?? 0);
          const rightTopComment = Number(right.comments[0]?.likes ?? 0);
          return rightTopComment - leftTopComment;
        }),
    [allPosts],
  );

  const platformCommentCounts = useMemo(() => {
    const counts: Record<string, number> = {
      all: rankedPosts.reduce((total, post) => total + post.comments.length, 0),
    };
    for (const post of rankedPosts) {
      const platform = post.platform?.toLocaleLowerCase() || "unknown";
      counts[platform] = (counts[platform] ?? 0) + post.comments.length;
    }
    return counts;
  }, [rankedPosts]);

  const filteredPosts = useMemo(
    () =>
      activePlatform === "all"
        ? rankedPosts
        : rankedPosts.filter(
            (post) => post.platform?.toLocaleLowerCase() === activePlatform.toLocaleLowerCase(),
          ),
    [activePlatform, rankedPosts],
  );
  const totalPages = Math.max(1, Math.ceil(filteredPosts.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedPosts = filteredPosts.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <div className="space-y-5">
      <div className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-xs">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-amber-500" />
            <div>
              <h3 className="font-mono text-sm font-bold uppercase tracking-wider text-foreground">
                Top 10 komentar per postingan
              </h3>
              <p className="text-xs text-muted-foreground">
                Kartu postingan Instagram, TikTok, dan Twitter/X dengan komentar ber-like tertinggi.
              </p>
            </div>
          </div>
          <span className="font-mono text-xs font-semibold text-muted-foreground">
            {filteredPosts.length} postingan ·{" "}
            {filteredPosts.reduce((total, post) => total + post.comments.length, 0)} komentar
          </span>
        </div>

        <PlatformTabs
          activeTab={activePlatform}
          onTabChange={(platform) => {
            setActivePlatform(platform);
            setPage(1);
          }}
          counts={platformCommentCounts}
        />
      </div>

      {paginatedPosts.length > 0 ? (
        <div className="grid gap-3">
          {paginatedPosts.map((post, index) => (
            <PostCard
              key={`${post.platform}-${post.postUrl}-${index}`}
              post={post}
              platform={post.platform || "unknown"}
              index={(currentPage - 1) * pageSize + index}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-border bg-card p-8 text-center">
          <MessageSquare className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
          <p className="font-mono text-xs text-muted-foreground">
            Belum ada hasil komentar untuk platform terpilih pada laporan ini.
          </p>
        </div>
      )}

      {totalPages > 1 ? (
        <div className="flex items-center justify-end gap-2">
          <span className="font-mono text-xs text-muted-foreground">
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
