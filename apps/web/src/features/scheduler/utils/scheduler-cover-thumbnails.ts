import { topSocialPosts, type RankedPlatform } from "../../engine/utils/social-ranking";
import type { SchedulerCoverSource } from "../types/scheduler.types";

export interface SelectedSchedulerCover extends SchedulerCoverSource {
  platform: RankedPlatform;
}

const COVER_PLATFORM_ORDER: RankedPlatform[] = ["instagram", "tiktok", "twitter"];

function validImageUrl(value: string) {
  return /^(?:https?:\/\/|\/)/i.test(value.trim());
}

export function selectSchedulerCoverThumbnails(
  sources: SchedulerCoverSource[],
  unavailableImages: ReadonlySet<string> = new Set(),
): SelectedSchedulerCover[] {
  return COVER_PLATFORM_ORDER.flatMap((platform) => {
    const candidates = sources.filter(
      (source) =>
        source.platform === platform &&
        validImageUrl(source.imageUrl) &&
        !unavailableImages.has(source.imageUrl),
    );
    const rankedCandidates = candidates.map((source) => ({
      source,
      platform,
      url: source.url,
      author: "",
      caption: "",
      publishedAt: "",
      likes: 0,
      comments: Number.isFinite(source.commentsCount) ? source.commentsCount : 0,
      views: 0,
      shares: 0,
    }));
    const ranked = topSocialPosts(rankedCandidates, platform, "comments");
    const selected = rankedCandidates.find((candidate) => candidate === ranked[0])?.source;
    return selected ? [{ ...selected, platform }] : [];
  });
}
