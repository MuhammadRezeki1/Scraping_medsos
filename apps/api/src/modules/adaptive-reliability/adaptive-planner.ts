import type { SourcePlatform } from "@sios/engine-contracts";

export const ASRE_PLATFORM_ORDER: SourcePlatform[] = ["instagram", "tiktok", "twitter", "news"];

export interface PlannerHealth {
  platform: string;
  availability: number;
  rateLimited?: boolean;
  loginRequired?: boolean;
}

export interface PlannerTask<T = unknown> {
  platform: SourcePlatform;
  task: T;
  target: number;
  minimum: number;
  score: number;
  retryStrategy: number[];
}

export interface DatasetValidation {
  status: "VALID" | "PARTIAL" | "INVALID";
  total: number;
  requiredTotal: number;
  missingPlatforms: string[];
  reasons: string[];
}

export const ASRE_RETRY_SECONDS = [30, 120, 300, 900, 1800, 3600] as const;

export function planAdaptiveTasks<T extends { platform: SourcePlatform }>(
  tasks: T[],
  targetPerPlatform: number,
  health: PlannerHealth[] = [],
): PlannerTask<T>[] {
  const target = Math.max(1, Math.trunc(targetPerPlatform));
  const healthMap = new Map(health.map((item) => [item.platform, item]));
  return tasks
    .map((task) => {
      const state = healthMap.get(task.platform);
      const availability = state?.availability ?? 100;
      const penalty = (state?.rateLimited ? 35 : 0) + (state?.loginRequired ? 45 : 0);
      return {
        platform: task.platform,
        task,
        target,
        minimum: 1,
        score: Math.max(0, availability - penalty),
        retryStrategy: [...ASRE_RETRY_SECONDS],
      };
    })
    .sort((left, right) => {
      // Keyword missions retain the agreed platform order. Health score controls
      // worker/retry decisions without silently changing the mission contract.
      const platformDelta =
        ASRE_PLATFORM_ORDER.indexOf(left.platform) - ASRE_PLATFORM_ORDER.indexOf(right.platform);
      return platformDelta || right.score - left.score;
    });
}

export function redistributeAdaptiveTarget(
  counts: Record<string, number>,
  targetPerPlatform: number,
  health: PlannerHealth[] = [],
): Record<string, number> {
  const target = Math.max(1, Math.trunc(targetPerPlatform));
  const desiredTotal = ASRE_PLATFORM_ORDER.length * target;
  const currentTotal = ASRE_PLATFORM_ORDER.reduce(
    (sum, platform) => sum + Math.max(0, counts[platform] ?? 0),
    0,
  );
  let deficit = Math.max(0, desiredTotal - currentTotal);
  const healthMap = new Map(health.map((item) => [item.platform, item]));
  const candidates = ["news", "twitter", "tiktok", "instagram"].sort((left, right) => {
    const leftHealth = healthMap.get(left);
    const rightHealth = healthMap.get(right);
    const leftScore = (leftHealth?.availability ?? 100) - (leftHealth?.rateLimited ? 50 : 0);
    const rightScore = (rightHealth?.availability ?? 100) - (rightHealth?.rateLimited ? 50 : 0);
    return rightScore - leftScore;
  });
  const additions: Record<string, number> = {};
  let cursor = 0;
  while (deficit > 0 && candidates.length > 0) {
    const platform = candidates[cursor % candidates.length]!;
    additions[platform] = (additions[platform] ?? 0) + 1;
    deficit -= 1;
    cursor += 1;
  }
  return additions;
}

export function validateMissionDataset(
  counts: Record<string, number>,
  targetPerPlatform: number,
  minimumPerPlatform = 1,
): DatasetValidation {
  const target = Math.max(1, Math.trunc(targetPerPlatform));
  const minimum = Math.max(1, Math.trunc(minimumPerPlatform));
  const total = ASRE_PLATFORM_ORDER.reduce(
    (sum, platform) => sum + Math.max(0, counts[platform] ?? 0),
    0,
  );
  const missingPlatforms = ASRE_PLATFORM_ORDER.filter(
    (platform) => (counts[platform] ?? 0) < minimum,
  );
  const requiredTotal = ASRE_PLATFORM_ORDER.length * target;
  const targetSatisfied = total >= requiredTotal;
  const reasons: string[] = [];
  if (total === 0) reasons.push("DATASET_EMPTY");
  if (missingPlatforms.length > 0) {
    reasons.push(`PLATFORM_MINIMUM_NOT_MET:${missingPlatforms.join(",")}`);
  }
  if (!targetSatisfied) {
    reasons.push(`TOTAL_TARGET_NOT_MET:${total}/${requiredTotal}`);
  }
  return {
    status:
      // Coverage is evidence quality, not execution health. A platform may
      // legitimately return zero after the relevance gate, and target N is a
      // qualified-result target rather than a quota to fill with weak posts.
      // The scheduler processor separately marks genuine uncovered engine
      // failures as PARTIAL; an entirely empty mission remains INVALID.
      total > 0 ? "VALID" : "INVALID",
    total,
    requiredTotal,
    missingPlatforms,
    reasons,
  };
}

export function normalizedSimilarity(left: string, right: string): number {
  const tokens = (value: string) =>
    new Set(
      value
        .toLocaleLowerCase("id-ID")
        .normalize("NFKD")
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .split(/\s+/)
        .filter(Boolean),
    );
  const a = tokens(left);
  const b = tokens(right);
  if (a.size === 0 && b.size === 0) return 1;
  const intersection = [...a].filter((token) => b.has(token)).length;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : intersection / union;
}
