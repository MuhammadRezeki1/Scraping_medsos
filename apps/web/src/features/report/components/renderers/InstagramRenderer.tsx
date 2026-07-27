"use client";

import { Heart, Instagram, MapPin, MessageCircle } from "lucide-react";

interface InstagramRendererProps {
  data: unknown;
}

export function InstagramRenderer({ data }: InstagramRendererProps) {
  const root = asRecord(data);
  const profile = asRecord(root?.profile) ?? asRecord(root?.user) ?? root ?? {};
  const candidatePosts = root?.posts ?? root?.items ?? data;
  const posts = Array.isArray(candidatePosts) ? candidatePosts.map(asRecord).filter(Boolean) : [];

  return (
    <div className="space-y-4 text-xs">
      {/* Profile Header Card */}
      <div className="rounded-lg border border-border bg-card p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-full border-2 border-pink-500/50 bg-pink-500/10 flex items-center justify-center text-pink-500">
            <Instagram className="h-6 w-6" />
          </div>
          <div>
            <h3 className="font-bold text-sm text-foreground">
              {text(profile.username) || text(profile.name) || "Instagram Target"}
            </h3>
            <p className="text-muted-foreground">
              {text(profile.biography) || text(profile.bio) || "Instagram Intelligence Payload"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4 text-xs font-mono">
          <div className="text-center">
            <p className="font-bold text-foreground">
              {metric(profile.followersCount ?? profile.followers)}
            </p>
            <p className="text-[10px] text-muted-foreground">Followers</p>
          </div>
          <div className="text-center">
            <p className="font-bold text-foreground">
              {metric(profile.followingCount ?? profile.following)}
            </p>
            <p className="text-[10px] text-muted-foreground">Following</p>
          </div>
          <div className="text-center">
            <p className="font-bold text-foreground">
              {posts.length || metric(profile.postsCount)}
            </p>
            <p className="text-[10px] text-muted-foreground">Posts</p>
          </div>
        </div>
      </div>

      {/* Posts & Intelligence Grid */}
      {posts && posts.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {posts.slice(0, 6).map((post, idx) => (
            <div key={idx} className="rounded-md border border-border bg-card p-3 space-y-2">
              <div className="flex items-center justify-between text-muted-foreground text-[10px]">
                <span className="flex items-center gap-1">
                  <MapPin className="h-3 w-3" /> {text(post?.locationName) || "Global"}
                </span>
                <span>{text(post?.timestamp) || "Recent"}</span>
              </div>
              <p className="text-foreground line-clamp-3 text-xs">
                {text(post?.caption) || text(post?.text) || JSON.stringify(post)}
              </p>
              <div className="flex items-center justify-between text-[11px] font-mono text-muted-foreground pt-2 border-t border-border">
                <span className="flex items-center gap-1 text-pink-500">
                  <Heart className="h-3.5 w-3.5" /> {metric(post?.likesCount ?? post?.likes)}
                </span>
                <span className="flex items-center gap-1 text-blue-400">
                  <MessageCircle className="h-3.5 w-3.5" />{" "}
                  {metric(post?.commentsCount ?? post?.comments)}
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
