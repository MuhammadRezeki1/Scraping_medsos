import { engineResultItems, engineResultRecords } from "../engine/engine-result-normalizer";

export const DATASET_KEYWORD_PLATFORMS = ["instagram", "tiktok", "twitter", "news"] as const;
export const DATASET_KEYWORD_TARGET_PER_PLATFORM = 50;
export const DATASET_KEYWORD_FETCH_LIMIT = 50;

export type DatasetKeywordPlatform = (typeof DATASET_KEYWORD_PLATFORMS)[number];
export type DatasetKeywordPlatformProgress = Record<DatasetKeywordPlatform, number>;

export function datasetCycleDay(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "00";
  return `${value("year")}-${value("month")}-${value("day")}T${value("hour")}`;
}

export function nextDatasetCycleAt(now = new Date()): Date {
  const [date, hourText] = datasetCycleDay(now).split("T");
  const [year, month, day] = date!.split("-").map(Number);
  const hour = Number(hourText);
  // Five minutes after the next Jakarta hour gives the previous crawl time to
  // settle while still refreshing every hour.
  return new Date(Date.UTC(year!, month! - 1, day!, hour - 7 + 1, 5));
}

export function datasetCyclePlatformCursor(storedCursor: number, cycleJobCount: number): number {
  return cycleJobCount > 0 ? Math.max(0, Math.trunc(storedCursor)) : 0;
}

export interface KeywordJobResult {
  platform: string;
  output: unknown;
}

export function emptyKeywordProgress(): DatasetKeywordPlatformProgress {
  return {
    instagram: 0,
    tiktok: 0,
    twitter: 0,
    news: 0,
  };
}

export function datasetKeywordProgress(jobs: KeywordJobResult[]): DatasetKeywordPlatformProgress {
  const progress = emptyKeywordProgress();
  const uniqueRecords: Record<DatasetKeywordPlatform, Set<string>> = {
    instagram: new Set(),
    tiktok: new Set(),
    twitter: new Set(),
    news: new Set(),
  };
  for (const job of jobs) {
    if (!isDatasetKeywordPlatform(job.platform)) continue;
    const items = engineResultItems(job.output);
    for (const item of items) uniqueRecords[job.platform].add(resultIdentity(item));
    const count =
      items.length > 0 ? uniqueRecords[job.platform].size : engineResultRecords(job.output);
    progress[job.platform] = Math.min(
      DATASET_KEYWORD_TARGET_PER_PLATFORM,
      Math.max(progress[job.platform], count),
    );
  }
  return progress;
}

export function keywordProgressTotal(progress: DatasetKeywordPlatformProgress): number {
  return DATASET_KEYWORD_PLATFORMS.reduce((total, platform) => total + progress[platform], 0);
}

export function isKeywordProgressComplete(progress: DatasetKeywordPlatformProgress): boolean {
  return DATASET_KEYWORD_PLATFORMS.every(
    (platform) => progress[platform] >= DATASET_KEYWORD_TARGET_PER_PLATFORM,
  );
}

export function isKeywordCycleComplete(jobs: KeywordJobResult[]): boolean {
  const completedPlatforms = new Set(
    jobs.filter((job) => isDatasetKeywordPlatform(job.platform)).map((job) => job.platform),
  );
  return DATASET_KEYWORD_PLATFORMS.every((platform) => completedPlatforms.has(platform));
}

export function nextIncompleteKeywordPlatform(
  progress: DatasetKeywordPlatformProgress,
  cursor: number,
): DatasetKeywordPlatform | null {
  for (let offset = 0; offset < DATASET_KEYWORD_PLATFORMS.length; offset += 1) {
    const platform =
      DATASET_KEYWORD_PLATFORMS[(Math.max(0, cursor) + offset) % DATASET_KEYWORD_PLATFORMS.length]!;
    if (progress[platform] < DATASET_KEYWORD_TARGET_PER_PLATFORM) return platform;
  }
  return null;
}

export function datasetKeywordId(jobInput: unknown): string | null {
  if (!isRecord(jobInput) || !isRecord(jobInput.params)) return null;
  const value = jobInput.params.dataset_keyword_id;
  return typeof value === "string" && value.trim() ? value : null;
}

function isDatasetKeywordPlatform(value: string): value is DatasetKeywordPlatform {
  return DATASET_KEYWORD_PLATFORMS.includes(value as DatasetKeywordPlatform);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resultIdentity(value: unknown): string {
  if (isRecord(value)) {
    for (const key of [
      "externalId",
      "external_id",
      "post_id",
      "tweet_id",
      "video_id",
      "shortcode",
      "url",
      "permalink",
      "link",
    ]) {
      const identity = value[key];
      if ((typeof identity === "string" && identity.trim()) || typeof identity === "number") {
        return `${key}:${String(identity)}`;
      }
    }
  }
  return JSON.stringify(value);
}
