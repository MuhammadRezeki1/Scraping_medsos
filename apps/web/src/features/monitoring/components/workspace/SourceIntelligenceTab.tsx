"use client";

import React, { useState, useMemo } from "react";
import { ChevronLeft, ChevronRight, Layers, FileText } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { PlatformTabs, PlatformType } from "../intelligence/PlatformTabs";
import { PlatformSummary } from "../intelligence/PlatformSummary";
import { PostCard, PostItemData } from "../intelligence/PostCard";
import { SourceFilter, FilterState } from "../intelligence/SourceFilter";
import type { ScrapingAnalysisItem } from "../../types/monitoring.types";

interface SourceIntelligenceTabProps {
  item: ScrapingAnalysisItem;
  allPosts: PostItemData[];
}

export function SourceIntelligenceTab({ item, allPosts = [] }: SourceIntelligenceTabProps) {
  const [activePlatformTab, setActivePlatformTab] = useState<PlatformType>("all");
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const [filters, setFilters] = useState<FilterState>({
    keyword: "",
    platform: "",
    sortBy: "engagement",
  });

  const platformCounts = useMemo(() => {
    const counts: Record<string, number> = { all: allPosts.length };
    for (const p of allPosts) {
      if (p.platform) {
        counts[p.platform] = (counts[p.platform] || 0) + 1;
      }
    }
    return counts;
  }, [allPosts]);

  const filteredPosts = useMemo(() => {
    let result = [...allPosts];

    if (activePlatformTab !== "all") {
      result = result.filter((p) => p.platform?.toLowerCase() === activePlatformTab.toLowerCase());
    }

    if (filters.platform) {
      result = result.filter((p) => p.platform?.toLowerCase() === filters.platform.toLowerCase());
    }

    if (filters.keyword) {
      const kw = filters.keyword.toLowerCase();
      result = result.filter(
        (p) =>
          p.postCaption?.toLowerCase().includes(kw) ||
          p.postAuthor?.toLowerCase().includes(kw) ||
          p.comments?.some(
            (c) => c.text?.toLowerCase().includes(kw) || c.author?.toLowerCase().includes(kw),
          ),
      );
    }

    result.sort((a, b) => {
      const likesA = a.comments.reduce((sum, c) => sum + (c.likes || 0), 0);
      const likesB = b.comments.reduce((sum, c) => sum + (c.likes || 0), 0);
      if (filters.sortBy === "likes" || filters.sortBy === "engagement") {
        return likesB - likesA;
      }
      return 0;
    });

    return result;
  }, [allPosts, activePlatformTab, filters]);

  const currentMetrics = useMemo(() => {
    const posts =
      activePlatformTab === "all"
        ? allPosts
        : allPosts.filter((p) => p.platform?.toLowerCase() === activePlatformTab.toLowerCase());

    const postsCount = posts.length;
    const commentsCount = posts.reduce((sum, p) => sum + (p.comments?.length || 0), 0);
    const topEng = posts.reduce((max, p) => {
      const likes = p.comments.reduce((sum, c) => sum + (c.likes || 0), 0);
      return Math.max(max, likes);
    }, 0);

    const narrative =
      item.sourceOverview?.find((s) => s.toLowerCase().includes(activePlatformTab.toLowerCase())) ||
      item.summary;

    return { postsCount, commentsCount, topEng, narrative };
  }, [allPosts, activePlatformTab, item.sourceOverview, item.summary]);
  const totalPages = Math.max(1, Math.ceil(filteredPosts.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedPosts = filteredPosts.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <div className="space-y-6">
      {/* ── Cakupan Sumber & Komentar Kontroversial Overview Grid ───────── */}
      {(item.sourceOverview?.length > 0 || item.controversialCommentInsights?.length > 0) && (
        <div className="grid gap-4 md:grid-cols-2">
          {item.sourceOverview?.length > 0 && (
            <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs">
              <h4 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2 mb-3">
                <Layers className="h-4 w-4 text-primary" />
                <span>CAKUPAN SUMBER MONITORING</span>
              </h4>
              <ul className="space-y-2 font-sans text-xs text-muted-foreground leading-relaxed">
                {item.sourceOverview.map((so, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-primary shrink-0" />
                    <span>{so}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {item.controversialCommentInsights?.length > 0 && (
            <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs">
              <h4 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2 mb-3">
                <FileText className="h-4 w-4 text-amber-500" />
                <span>KOMENTAR KONTROVERSIAL</span>
              </h4>
              <ul className="space-y-2 font-sans text-xs text-muted-foreground leading-relaxed">
                {item.controversialCommentInsights.map((ci, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0" />
                    <span>{ci}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* ── Main Source Intelligence Workspace Section ───────────────────── */}
      <div className="space-y-4 rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs">
        {/* Filter Bar */}
        <SourceFilter
          filters={filters}
          onFilterChange={(value) => {
            setFilters(value);
            setPage(1);
          }}
          availablePlatforms={item.platforms || []}
        />

        {/* Platform Tabs Navigation */}
        <PlatformTabs
          activeTab={activePlatformTab}
          onTabChange={(value) => {
            setActivePlatformTab(value);
            setPage(1);
          }}
          counts={platformCounts}
        />

        {/* Platform Summary KPI */}
        <PlatformSummary
          platformName={activePlatformTab.toUpperCase()}
          postsCollected={currentMetrics.postsCount}
          commentsCollected={currentMetrics.commentsCount}
          topEngagement={currentMetrics.topEng}
          avgSentiment={item.sentiment || "Neutral"}
          dominantNarrative={currentMetrics.narrative}
        />

        {/* Post Cards List */}
        <div className="space-y-3 pt-2">
          <h5 className="font-mono text-xs font-bold uppercase tracking-wider text-muted-foreground">
            COLLECTED POSTS & MEDIA SOURCES ({filteredPosts.length})
          </h5>

          {filteredPosts.length > 0 ? (
            <div className="grid gap-3">
              {paginatedPosts.map((post, idx) => (
                <PostCard
                  key={`${post.postAuthor}-${idx}`}
                  post={post}
                  platform={post.platform || activePlatformTab}
                  index={(currentPage - 1) * pageSize + idx}
                />
              ))}
            </div>
          ) : (
            <p className="py-8 text-center font-mono text-xs text-muted-foreground">
              Tidak ada postingan yang sesuai filter platform / pencarian.
            </p>
          )}
          {totalPages > 1 ? (
            <div className="flex items-center justify-end gap-2 pt-2">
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
      </div>
    </div>
  );
}
