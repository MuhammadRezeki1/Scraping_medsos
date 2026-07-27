import type { ScrapingBatchResult, ScrapingPlatform } from "../types/report.types";

type JsonRecord = Record<string, unknown>;

export interface ReportSourceLink {
  platform: ScrapingPlatform;
  query: string;
  url: string;
  author: string | null;
  caption: string | null;
  topComments: ReportTopComment[];
}

export interface ReportTopComment {
  author: string;
  text: string;
  likes: number;
}

export interface ReportRankedComment extends ReportTopComment {
  parentPostUrl: string;
  query: string;
}

export interface ReportTopCommentGroup {
  platform: ScrapingPlatform;
  comments: ReportRankedComment[];
}

const LINK_FIELDS = [
  "url",
  "post_url",
  "video_url",
  "tweet_url",
  "permalink",
  "webVideoUrl",
  "source_url",
] as const;

const CAPTION_FIELDS = [
  "caption",
  "description",
  "text",
  "full_text",
  "rawContent",
  "title",
] as const;

const AUTHOR_FIELDS = [
  "username",
  "author",
  "owner_username",
  "owner_full_name",
  "screen_name",
  "display_name",
] as const;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(record: JsonRecord, fields: readonly string[]) {
  for (const field of fields) {
    const value = record[field];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function sourceUrl(record: JsonRecord) {
  const value = text(record, LINK_FIELDS);
  return value?.startsWith("http://") || value?.startsWith("https://") ? value : null;
}

function normalizedUrl(value: string) {
  try {
    const url = new URL(value);
    url.hash = "";
    url.search = "";
    return url.toString().replace(/\/+$/, "").toLocaleLowerCase();
  } catch {
    return value
      .trim()
      .replace(/[?#].*$/, "")
      .replace(/\/+$/, "")
      .toLocaleLowerCase();
  }
}

function author(record: JsonRecord) {
  const direct = text(record, AUTHOR_FIELDS);
  if (direct) return direct;
  for (const field of ["owner", "user", "author", "profile"]) {
    if (isRecord(record[field])) {
      const nested = text(record[field], AUTHOR_FIELDS);
      if (nested) return nested;
    }
  }
  return null;
}

function collectRecords(value: unknown, depth = 0): JsonRecord[] {
  if (depth > 9) return [];
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectRecords(item, depth + 1));
  }
  if (!isRecord(value)) return [];

  const records = sourceUrl(value) ? [value] : [];
  for (const nested of Object.values(value)) {
    if (Array.isArray(nested) || isRecord(nested)) {
      records.push(...collectRecords(nested, depth + 1));
    }
  }
  return records;
}

export function extractReportSources(batch?: ScrapingBatchResult): ReportSourceLink[] {
  if (!batch) return [];
  const seen = new Set<string>();
  const sources: ReportSourceLink[] = [];
  const commentsByPost = new Map<string, ReportTopComment[]>();

  for (const item of batch.items) {
    if (item.status !== "completed" || item.kind !== "comments" || !item.result) continue;
    const result = isRecord(item.result.result) ? item.result.result : {};
    const parentPostUrl =
      typeof result.parentPostUrl === "string" ? result.parentPostUrl : item.parentPostUrl;
    const topComments = Array.isArray(result.topComments)
      ? result.topComments
          .filter(isRecord)
          .map((comment) => ({
            author: typeof comment.author === "string" ? comment.author : "unknown",
            text: typeof comment.text === "string" ? comment.text : "",
            likes: Number(comment.likes) || 0,
          }))
          .filter((comment) => comment.text)
          .slice(0, 10)
      : [];
    if (parentPostUrl) commentsByPost.set(normalizedUrl(parentPostUrl), topComments);
  }

  for (const item of batch.items) {
    if (item.kind === "comments") continue;
    if (item.status !== "completed" || !item.result) continue;
    for (const record of collectRecords(item.result.result)) {
      const url = sourceUrl(record);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      sources.push({
        platform: item.platform,
        query: item.query,
        url,
        author: author(record),
        caption: text(record, CAPTION_FIELDS),
        topComments: commentsByPost.get(normalizedUrl(url)) ?? [],
      });
    }
  }

  return sources;
}

export function extractTopCommentGroups(batch?: ScrapingBatchResult): ReportTopCommentGroup[] {
  if (!batch) return [];
  const byPlatform = new Map<ScrapingPlatform, ReportRankedComment[]>();

  for (const item of batch.items) {
    if (item.status !== "completed" || item.kind !== "comments" || !item.result) continue;
    const result = isRecord(item.result.result) ? item.result.result : {};
    const parentPostUrl =
      typeof result.parentPostUrl === "string" ? result.parentPostUrl : item.parentPostUrl;
    if (!parentPostUrl || !Array.isArray(result.topComments)) continue;

    const comments = result.topComments
      .filter(isRecord)
      .map((comment) => ({
        author: typeof comment.author === "string" ? comment.author : "unknown",
        text: typeof comment.text === "string" ? comment.text.trim() : "",
        likes: Number(comment.likes) || 0,
        parentPostUrl,
        query: item.query,
      }))
      .filter((comment) => comment.text);
    byPlatform.set(item.platform, [...(byPlatform.get(item.platform) ?? []), ...comments]);
  }

  return [...byPlatform.entries()]
    .map(([platform, comments]) => ({
      platform,
      comments: [
        ...new Map(
          comments.map((comment) => [
            `${comment.author.toLocaleLowerCase()}|${comment.text.toLocaleLowerCase()}`,
            comment,
          ]),
        ).values(),
      ]
        .sort((left, right) => right.likes - left.likes)
        .slice(0, 10),
    }))
    .filter((group) => group.comments.length > 0)
    .sort((left, right) => left.platform.localeCompare(right.platform));
}
