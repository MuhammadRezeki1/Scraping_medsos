"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import type { SchedulerCoverSource } from "../types/scheduler.types";
import { selectSchedulerCoverThumbnails } from "../utils/scheduler-cover-thumbnails";

const PLATFORM_LABELS = {
  instagram: "Instagram",
  tiktok: "TikTok",
  twitter: "X",
} as const;

export function ScheduleCoverThumbnails({ sources }: { sources: SchedulerCoverSource[] }) {
  const [unavailableImages, setUnavailableImages] = useState<Set<string>>(() => new Set());
  const covers = useMemo(
    () => selectSchedulerCoverThumbnails(sources, unavailableImages),
    [sources, unavailableImages],
  );

  if (covers.length === 0) return null;

  const image = (cover: (typeof covers)[number], className: string) => (
    <figure
      key={`${cover.platform}:${cover.url}`}
      className={`group overflow-hidden rounded-lg border border-primary/35 bg-muted shadow-sm ${className}`}
    >
      <Image
        src={cover.imageUrl}
        alt={`Cover posting ${PLATFORM_LABELS[cover.platform]}`}
        className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
        fill
        sizes="(max-width: 768px) 50vw, 220px"
        unoptimized
        onError={() =>
          setUnavailableImages((current) => {
            const next = new Set(current);
            next.add(cover.imageUrl);
            return next;
          })
        }
      />
      <figcaption className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/85 via-black/55 to-transparent px-3 pb-2.5 pt-8 font-sans text-xs font-semibold text-white">
        {PLATFORM_LABELS[cover.platform]}
      </figcaption>
    </figure>
  );

  if (covers.length === 1) {
    return <div className="mt-1 h-28 w-full">{image(covers[0]!, "relative h-full w-full")}</div>;
  }

  if (covers.length === 2) {
    return (
      <div className="mt-1 grid h-28 w-full grid-cols-2 gap-2">
        {covers.map((cover) => image(cover, "relative h-full min-w-0"))}
      </div>
    );
  }

  return (
    <div
      className="mt-1 grid h-44 w-full grid-cols-5 grid-rows-2 gap-2"
      aria-label="Cover posting teratas berdasarkan komentar"
    >
      {image(covers[0]!, "relative col-span-3 row-span-2 h-full min-w-0")}
      {image(covers[1]!, "relative col-span-2 h-full min-w-0")}
      {image(covers[2]!, "relative col-span-2 h-full min-w-0")}
    </div>
  );
}
