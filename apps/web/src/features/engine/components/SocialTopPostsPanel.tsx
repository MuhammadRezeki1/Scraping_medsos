"use client";

import type { EngineJobResult } from "@sios/engine-contracts";
import { Download, ExternalLink } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import {
  downloadSocialRankingExcel,
  extractRankedSocialPosts,
  topSocialPosts,
  type SocialMetric,
} from "../utils/social-ranking";

const METRICS: Array<{ id: SocialMetric; label: string }> = [
  { id: "likes", label: "Like terbanyak" },
  { id: "comments", label: "Komentar terbanyak" },
  { id: "views", label: "Views terbanyak" },
];

function formatCount(value: number) {
  return new Intl.NumberFormat("id-ID", { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}

export function SocialTopPostsPanel({
  results,
  title,
}: {
  results: EngineJobResult[];
  title?: string;
}) {
  const [metric, setMetric] = useState<SocialMetric>("likes");
  const posts = useMemo(() => extractRankedSocialPosts(results), [results]);
  const platforms = useMemo(
    () =>
      (["instagram", "tiktok", "twitter"] as const).filter((platform) =>
        posts.some((post) => post.platform === platform),
      ),
    [posts],
  );
  if (posts.length === 0) return null;
  const platformLabel = platforms
    .map((platform) =>
      platform === "instagram" ? "Instagram" : platform === "tiktok" ? "TikTok" : "Twitter/X",
    )
    .join(" & ");

  return (
    <section className="space-y-4 rounded-lg border border-border bg-background p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h4 className="text-sm font-bold">{title ?? `Top 10 postingan ${platformLabel}`}</h4>
          <p className="mt-1 text-xs text-muted-foreground">
            File Excel hanya berisi data {platformLabel}: semua data, like, komentar, dan views.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="gap-2"
          onClick={() => downloadSocialRankingExcel(posts)}
        >
          <Download className="h-4 w-4" />
          Export Excel ({posts.length} data)
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        {METRICS.map((item) => (
          <Button
            key={item.id}
            type="button"
            size="sm"
            variant={metric === item.id ? "default" : "outline"}
            onClick={() => setMetric(item.id)}
          >
            {item.label}
          </Button>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {platforms.map((platform) => {
          const ranked = topSocialPosts(posts, platform, metric);
          return (
            <div key={platform} className="overflow-hidden rounded-md border border-border">
              <div className="flex items-center justify-between bg-muted/40 px-3 py-2">
                <span className="text-xs font-bold capitalize">{platform}</span>
                <Badge variant="outline">{ranked.length} postingan</Badge>
              </div>
              {ranked.length > 0 ? (
                <div className="divide-y divide-border">
                  {ranked.map((post, index) => (
                    <div key={post.url} className="grid grid-cols-[28px_1fr_auto] gap-2 p-3">
                      <span className="text-xs font-bold text-muted-foreground">#{index + 1}</span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold">
                          {post.author ? `@${post.author}` : "Akun tidak tersedia"}
                        </p>
                        <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                          {post.caption || post.url}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2 text-[10px] text-muted-foreground">
                          <span>Like {formatCount(post.likes)}</span>
                          <span>Komentar {formatCount(post.comments)}</span>
                          <span>Views {formatCount(post.views)}</span>
                        </div>
                      </div>
                      <a
                        href={post.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary"
                        aria-label="Buka postingan"
                      >
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="p-4 text-xs text-muted-foreground">Belum ada data postingan.</p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
