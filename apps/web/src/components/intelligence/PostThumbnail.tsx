"use client";

import { ImageOff, Instagram, MessageCircle, Music2, Newspaper } from "lucide-react";
import { useCallback, useState } from "react";

interface PostThumbnailProps {
  platform: string;
  thumbnailUrl?: string | null;
  sourceUrl?: string | null;
  alt: string;
  fallbackText?: string | null;
}

export function PostThumbnail(props: PostThumbnailProps) {
  return (
    <PostThumbnailState
      key={`${props.platform}:${props.sourceUrl ?? ""}:${props.thumbnailUrl ?? ""}`}
      {...props}
    />
  );
}

function PostThumbnailState({
  platform,
  thumbnailUrl,
  sourceUrl,
  alt,
  fallbackText,
}: PostThumbnailProps) {
  const [imageUrl, setImageUrl] = useState(thumbnailUrl ?? null);
  const [oembedTried, setOembedTried] = useState(false);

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
        <div className="absolute inset-0 flex items-center justify-center bg-muted text-muted-foreground">
          {platform === "twitter" ? (
            <div className="flex h-full w-full flex-col justify-between p-5">
              <div className="flex items-center gap-2 text-foreground">
                <MessageCircle className="h-5 w-5" aria-hidden="true" />
                <span className="text-xs font-semibold uppercase">Twitter / X</span>
              </div>
              <p className="line-clamp-3 text-sm leading-5 text-foreground/80">
                {fallbackText?.trim() || alt}
              </p>
            </div>
          ) : (
            <div className="flex h-full w-full flex-col justify-between p-5">
              <div className="flex items-center gap-2 text-foreground">
                {platform === "tiktok" ? (
                  <Music2 className="h-5 w-5" aria-hidden="true" />
                ) : platform === "instagram" ? (
                  <Instagram className="h-5 w-5" aria-hidden="true" />
                ) : platform === "news" ? (
                  <Newspaper className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <ImageOff className="h-5 w-5" aria-hidden="true" />
                )}
                <span className="text-xs font-semibold uppercase">
                  {platform === "tiktok"
                    ? "TikTok"
                    : platform === "instagram"
                      ? "Instagram"
                      : platform === "news"
                        ? "News"
                        : platform}
                </span>
              </div>
              <p className="line-clamp-3 text-sm leading-5 text-foreground/80">
                {fallbackText?.trim() || alt}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
