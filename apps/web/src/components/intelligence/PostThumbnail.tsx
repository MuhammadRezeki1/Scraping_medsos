"use client";

import { ImageOff, Music2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

export function PostThumbnail({
  platform,
  thumbnailUrl,
  sourceUrl,
  alt,
}: {
  platform: string;
  thumbnailUrl?: string | null;
  sourceUrl?: string | null;
  alt: string;
}) {
  const [imageUrl, setImageUrl] = useState(thumbnailUrl ?? null);
  const [oembedTried, setOembedTried] = useState(false);

  useEffect(() => {
    setImageUrl(thumbnailUrl ?? null);
    setOembedTried(false);
  }, [sourceUrl, thumbnailUrl]);

  const recoverTikTokThumbnail = useCallback(async () => {
    if (platform !== "tiktok" || !sourceUrl || oembedTried) {
      setImageUrl(null);
      return;
    }
    setOembedTried(true);
    try {
      const response = await fetch(
        `https://www.tiktok.com/oembed?url=${encodeURIComponent(sourceUrl)}`,
      );
      if (!response.ok) throw new Error(`TikTok oEmbed ${response.status}`);
      const payload = (await response.json()) as { thumbnail_url?: unknown };
      const fallback =
        typeof payload.thumbnail_url === "string" && /^https:\/\//i.test(payload.thumbnail_url)
          ? payload.thumbnail_url
          : null;
      setImageUrl(fallback);
    } catch {
      setImageUrl(null);
    }
  }, [oembedTried, platform, sourceUrl]);

  useEffect(() => {
    if (!thumbnailUrl && platform === "tiktok" && sourceUrl && !oembedTried) {
      void recoverTikTokThumbnail();
    }
  }, [oembedTried, platform, recoverTikTokThumbnail, sourceUrl, thumbnailUrl]);

  return (
    <div className="relative aspect-video overflow-hidden border-b border-border bg-muted">
      {imageUrl ? (
        <img
          src={imageUrl}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover"
          onError={() => void recoverTikTokThumbnail()}
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-muted to-background text-muted-foreground">
          {platform === "tiktok" ? <Music2 className="h-10 w-10" /> : <ImageOff className="h-9 w-9" />}
        </div>
      )}
    </div>
  );
}
