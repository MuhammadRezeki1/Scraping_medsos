"use client";

import { Eye, ThumbsUp, Video, Youtube } from "lucide-react";

interface YoutubeRendererProps {
  data: unknown;
}

export function YoutubeRenderer({ data }: YoutubeRendererProps) {
  const root = asRecord(data);
  const channel = asRecord(root?.channel) ?? asRecord(root?.author) ?? root ?? {};
  const candidateVideos = root?.videos ?? root?.items ?? data;
  const videos = Array.isArray(candidateVideos)
    ? candidateVideos.map(asRecord).filter(Boolean)
    : [];

  return (
    <div className="space-y-4 text-xs">
      {/* Channel Header */}
      <div className="rounded-lg border border-border bg-card p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-full border-2 border-red-500/50 bg-red-500/10 flex items-center justify-center text-red-500">
            <Youtube className="h-6 w-6" />
          </div>
          <div>
            <h3 className="font-bold text-sm text-foreground">
              {text(channel.name) || text(channel.title) || "YouTube Channel"}
            </h3>
            <p className="text-muted-foreground">
              {metric(channel.subscribers) || "YouTube Target Channel"}
            </p>
          </div>
        </div>
      </div>

      {/* Video Grid */}
      {videos && videos.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {videos.slice(0, 4).map((vid, idx) => (
            <div key={idx} className="rounded-md border border-border bg-card p-3 flex gap-3">
              <div className="h-16 w-24 bg-muted rounded flex items-center justify-center text-muted-foreground shrink-0 relative overflow-hidden">
                <Video className="h-6 w-6" />
              </div>
              <div className="flex-1 min-w-0 space-y-1">
                <h4 className="font-semibold text-foreground truncate">
                  {text(vid?.title) || "Video Title"}
                </h4>
                <p className="text-muted-foreground line-clamp-2 text-[11px]">
                  {text(vid?.description) || text(vid?.text)}
                </p>
                <div className="flex items-center gap-3 text-[10px] font-mono text-muted-foreground pt-1">
                  <span className="flex items-center gap-1">
                    <Eye className="h-3 w-3" /> {metric(vid?.views)}
                  </span>
                  <span className="flex items-center gap-1">
                    <ThumbsUp className="h-3 w-3" /> {metric(vid?.likes)}
                  </span>
                </div>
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
