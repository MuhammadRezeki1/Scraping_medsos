import type { Prisma } from "@prisma/client";

export interface SchedulerDisplayFilterThresholds {
  minLikes?: number;
  minComments?: number;
  minViews?: number;
  minShares?: number;
}

/**
 * Apply display thresholds only while reading the already harvested Dataset
 * Center corpus. Keeping this helper on the database side prevents a bounded,
 * engagement-sorted scan from hiding valid combinations (for example, high
 * replies with merely moderate likes) without ever forwarding thresholds to
 * a scraping engine.
 */
export function schedulerDisplayFilterWhere(
  filter: SchedulerDisplayFilterThresholds | undefined,
): Prisma.DatasetPostWhereInput {
  return {
    ...(filter?.minLikes ? { likeCount: { gte: filter.minLikes } } : {}),
    ...(filter?.minComments ? { commentCount: { gte: filter.minComments } } : {}),
    ...(filter?.minViews ? { viewCount: { gte: filter.minViews } } : {}),
    ...(filter?.minShares ? { shareCount: { gte: filter.minShares } } : {}),
  };
}
