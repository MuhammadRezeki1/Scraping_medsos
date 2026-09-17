export const DATASET_TIMEZONE = "Asia/Jakarta";
export const DATASET_INITIAL_BACKFILL_DAYS = 7;
export const DATASET_INCREMENTAL_OVERLAP_MS = 30 * 60 * 1000;
export const DATASET_HARVEST_BATCH_SIZE = 50;
export const DATASET_TIKTOK_HARVEST_BATCH_SIZE = 25;
export const DATASET_TIKTOK_MAX_HARVEST_ROUNDS = 3;
export const DATASET_DIMINISHING_RATIO = 0.1;
export const DATASET_DIMINISHING_ROUNDS = 2;
export const DATASET_INTER_KEYWORD_COOLDOWN_MS = 10 * 60 * 1000;

export const DATASET_MANUAL_COLLECTION_POOL = {
  instagram: 200,
  tiktok: DATASET_TIKTOK_HARVEST_BATCH_SIZE,
  twitter: 120,
  news: 120,
} as const;

export const DATASET_PLATFORM_SAFETY_CAP = {
  instagram: 300,
  tiktok: DATASET_TIKTOK_HARVEST_BATCH_SIZE * DATASET_TIKTOK_MAX_HARVEST_ROUNDS,
  twitter: 500,
  news: 250,
} as const;

export type DatasetCrawlPlatform = keyof typeof DATASET_PLATFORM_SAFETY_CAP;
export type DatasetCrawlMode =
  | "TODAY_INITIAL"
  | "TODAY_INCREMENTAL"
  | "BOOTSTRAP_BACKFILL"
  | "GAP_RECOVERY"
  | "SCHEDULE_REFRESH";

export type DatasetCrawlStopReason =
  | "SOURCE_EXHAUSTED"
  | "DIMINISHING_RETURN"
  | "SAFETY_CAP"
  | "TIME_BUDGET"
  | "RATE_LIMIT"
  | "SESSION_REQUIRED"
  | "UP_TO_DATE"
  | "COMPLETED";

export interface DatasetHarvestRound {
  requested: number;
  fetched: number;
  newUnique: number;
}

export interface DatasetHarvestDecision {
  stop: boolean;
  stopReason: DatasetCrawlStopReason | null;
  nextRequest: number;
}

export function jakartaDateKey(value = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: DATASET_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? "00";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function shiftDateKey(value: string, days: number): string {
  const [year, month, day] = value.split("-").map(Number);
  const shifted = new Date(Date.UTC(year!, month! - 1, day! + days));
  return shifted.toISOString().slice(0, 10);
}

export function initialBackfillDateKeys(today = jakartaDateKey()): string[] {
  return Array.from({ length: DATASET_INITIAL_BACKFILL_DAYS - 1 }, (_, index) =>
    shiftDateKey(today, -(index + 1)),
  );
}

export function jakartaDayStart(value = new Date()): Date {
  return new Date(`${jakartaDateKey(value)}T00:00:00.000+07:00`);
}

export function incrementalWatermark(
  latestObserved: Date | null,
  now = new Date(),
  overlapMs = DATASET_INCREMENTAL_OVERLAP_MS,
): Date {
  const todayStart = jakartaDayStart(now);
  if (!latestObserved || latestObserved.getTime() < todayStart.getTime()) return todayStart;
  return new Date(Math.max(todayStart.getTime(), latestObserved.getTime() - overlapMs));
}

export function harvestRequestForRound(platform: DatasetCrawlPlatform, round: number): number {
  if (platform === "tiktok") return DATASET_TIKTOK_HARVEST_BATCH_SIZE;
  return Math.min(
    DATASET_PLATFORM_SAFETY_CAP[platform],
    Math.max(1, Math.trunc(round)) * DATASET_HARVEST_BATCH_SIZE,
  );
}

export function adaptiveHarvestDecision(
  platform: DatasetCrawlPlatform,
  rounds: DatasetHarvestRound[],
): DatasetHarvestDecision {
  const cap = DATASET_PLATFORM_SAFETY_CAP[platform];
  if (rounds.length === 0) {
    return { stop: false, stopReason: null, nextRequest: harvestRequestForRound(platform, 1) };
  }

  const latest = rounds.at(-1)!;
  if (latest.fetched === 0 || latest.fetched < latest.requested) {
    return { stop: true, stopReason: "SOURCE_EXHAUSTED", nextRequest: latest.requested };
  }
  if (latest.requested >= cap) {
    return { stop: true, stopReason: "SAFETY_CAP", nextRequest: cap };
  }
  if (platform === "tiktok" && rounds.length >= DATASET_TIKTOK_MAX_HARVEST_ROUNDS) {
    return {
      stop: true,
      stopReason: "SAFETY_CAP",
      nextRequest: DATASET_TIKTOK_HARVEST_BATCH_SIZE,
    };
  }

  const diminishing = rounds
    .slice(-DATASET_DIMINISHING_ROUNDS)
    .filter((round) => round.fetched > 0)
    .map((round) => round.newUnique / round.fetched);
  if (
    diminishing.length >= DATASET_DIMINISHING_ROUNDS &&
    diminishing.every((ratio) => ratio <= DATASET_DIMINISHING_RATIO)
  ) {
    return {
      stop: true,
      stopReason: "DIMINISHING_RETURN",
      nextRequest: latest.requested,
    };
  }

  return {
    stop: false,
    stopReason: null,
    nextRequest: harvestRequestForRound(platform, rounds.length + 1),
  };
}

export function crawlOperationKey(input: {
  mode: DatasetCrawlMode;
  platform: DatasetCrawlPlatform;
  dateFrom: string;
  dateTo: string;
  cycle: string;
}): string {
  return [input.mode, input.platform, input.dateFrom, input.dateTo, input.cycle].join(":");
}

export function effectivePriority(input: {
  basePriority: number;
  lifecycle: "BOOTSTRAPPING" | "ACTIVE";
  scheduleUrgent: boolean;
  dueAt: Date | null;
  now?: Date;
}): number {
  const now = input.now ?? new Date();
  const ageHours = input.dueAt
    ? Math.max(0, (now.getTime() - input.dueAt.getTime()) / 3_600_000)
    : 0;
  const urgency = input.scheduleUrgent ? 300 : input.lifecycle === "BOOTSTRAPPING" ? 200 : 100;
  return urgency + Math.min(96, ageHours) + Math.min(5, Math.max(1, input.basePriority)) * 10;
}

export function datasetKeywordCooldownRemaining(input: {
  previousKeywordId: string | null;
  nextKeywordId: string;
  previousFinishedAt: Date | null;
  cooldownMs?: number;
  now?: Date;
}): number {
  if (
    !input.previousKeywordId ||
    input.previousKeywordId === input.nextKeywordId ||
    !input.previousFinishedAt
  ) {
    return 0;
  }
  const cooldownMs = Math.max(0, Math.trunc(input.cooldownMs ?? DATASET_INTER_KEYWORD_COOLDOWN_MS));
  return Math.max(
    0,
    input.previousFinishedAt.getTime() + cooldownMs - (input.now ?? new Date()).getTime(),
  );
}
