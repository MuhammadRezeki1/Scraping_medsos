import type { ScrapingBatchResult, ScrapingPlatform } from "../types/report.types";

type JsonRecord = Record<string, unknown>;

export interface ReportSourceLink {
  platform: ScrapingPlatform;
  query: string;
  url: string;
  author: string | null;
  caption: string | null;
  imageUrl: string | null;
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

export interface ReportCommentPostGroup {
  parentPostUrl: string;
  query: string;
  author: string | null;
  caption: string | null;
  imageUrl: string | null;
  status?: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  comments: ReportRankedComment[];
}

export interface ReportTopCommentGroup {
  platform: ScrapingPlatform;
  posts: ReportCommentPostGroup[];
  commentCount: number;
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

function httpUrl(value: unknown): string | null {
  return typeof value === "string" && (value.startsWith("http://") || value.startsWith("https://"))
    ? value
    : null;
}

function postImageUrl(record: JsonRecord, depth = 0): string | null {
  if (depth > 5) return null;
  if (depth > 0) {
    for (const field of ["url", "src"]) {
      const url = httpUrl(record[field]);
      if (url) return url;
    }
  }
  for (const field of [
    "thumbnail_url",
    "thumbnailUrl",
    "thumbnail",
    "video_thumbnail",
    "displayImage",
    "display_url",
    "image_url",
    "imageUrl",
    "cover",
    "cover_url",
    "origin_cover",
    "dynamic_cover",
    "media_url",
    "media_url_https",
    "preview_image_url",
    "previewImageUrl",
    "photo_url",
    "fullUrl",
  ]) {
    const url = httpUrl(record[field]);
    if (url) return url;
  }
  for (const field of [
    "media",
    "mediaDetails",
    "extendedEntities",
    "entities",
    "image",
    "images",
    "photos",
    "video",
    "videos",
    "animated",
    "image_versions2",
    "candidates",
    "thumbnail",
    "cover",
  ]) {
    const nested = record[field];
    if (Array.isArray(nested)) {
      for (const item of nested) {
        const direct = httpUrl(item);
        if (direct) return direct;
        if (isRecord(item)) {
          const found = postImageUrl(item, depth + 1);
          if (found) return found;
        }
      }
    } else if (isRecord(nested)) {
      const found = postImageUrl(nested, depth + 1);
      if (found) return found;
    }
  }
  return null;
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
        imageUrl: postImageUrl(record),
        topComments: commentsByPost.get(normalizedUrl(url)) ?? [],
      });
    }
  }

  return sources;
}

export function extractTopCommentGroups(batch?: ScrapingBatchResult): ReportTopCommentGroup[] {
  if (!batch) return [];
  const sourcesByUrl = new Map(
    extractReportSources(batch).map((source) => [normalizedUrl(source.url), source]),
  );
  const byPlatform = new Map<ScrapingPlatform, Map<string, ReportCommentPostGroup>>();

  for (const item of batch.items) {
    if (item.kind !== "comments") continue;
    const result = item.result && isRecord(item.result.result) ? item.result.result : {};
    const parentPostUrl =
      typeof result.parentPostUrl === "string" ? result.parentPostUrl : item.parentPostUrl;
    if (!parentPostUrl || item.platform === "news") continue;

    const comments = (Array.isArray(result.topComments) ? result.topComments : [])
      .filter(isRecord)
      .map((comment) => ({
        author: typeof comment.author === "string" ? comment.author : "unknown",
        text: typeof comment.text === "string" ? comment.text.trim() : "",
        likes: Number(comment.likes) || 0,
        parentPostUrl,
        query: item.query,
      }))
      .filter((comment) => comment.text)
      .sort((left, right) => right.likes - left.likes);
    const platformPosts =
      byPlatform.get(item.platform) ?? new Map<string, ReportCommentPostGroup>();
    const postKey = normalizedUrl(parentPostUrl);
    const source = sourcesByUrl.get(postKey);
    const existing = platformPosts.get(postKey);
    const uniqueComments = [
      ...new Map(
        [...(existing?.comments ?? []), ...comments].map((comment) => [
          `${comment.author.toLocaleLowerCase()}|${comment.text.toLocaleLowerCase()}`,
          comment,
        ]),
      ).values(),
    ]
      .sort((left, right) => right.likes - left.likes)
      .slice(0, 10);

    platformPosts.set(postKey, {
      parentPostUrl,
      query: item.query,
      author: source?.author ?? existing?.author ?? null,
      caption: source?.caption ?? existing?.caption ?? null,
      imageUrl: source?.imageUrl ?? existing?.imageUrl ?? null,
      status: item.status,
      startedAt: item.startedAt,
      finishedAt: item.finishedAt,
      comments: uniqueComments,
    });
    byPlatform.set(item.platform, platformPosts);
  }

  return [...byPlatform.entries()]
    .map(([platform, postsByUrl]) => {
      const posts = [...postsByUrl.values()];
      return {
        platform,
        posts,
        commentCount: posts.reduce((total, post) => total + post.comments.length, 0),
      };
    })
    .filter((group) => group.posts.length > 0)
    .sort((left, right) => left.platform.localeCompare(right.platform));
}

export function groupStoredCommentSources(
  sources: Array<{
    platform: string;
    query?: string;
    author?: string | null;
    caption?: string | null;
    url?: string;
    imageUrl?: string | null;
    topComments?: Array<{ author?: string; text?: string; likes?: number }>;
  }>,
): ReportTopCommentGroup[] {
  const supported = new Set<ScrapingPlatform>(["instagram", "tiktok", "twitter"]);
  const byPlatform = new Map<ScrapingPlatform, ReportCommentPostGroup[]>();

  for (const source of sources) {
    const platform = source.platform as ScrapingPlatform;
    if (!supported.has(platform) || !source.url) continue;
    const comments = (source.topComments ?? [])
      .map((comment) => ({
        author: comment.author?.trim() || "unknown",
        text: comment.text?.trim() || "",
        likes: Number(comment.likes) || 0,
        parentPostUrl: source.url as string,
        query: source.query?.trim() || "",
      }))
      .filter((comment) => comment.text)
      .sort((left, right) => right.likes - left.likes)
      .slice(0, 10);
    byPlatform.set(platform, [
      ...(byPlatform.get(platform) ?? []),
      {
        parentPostUrl: source.url,
        query: source.query?.trim() || "",
        author: source.author?.trim() || null,
        caption: source.caption?.trim() || null,
        imageUrl: httpUrl(source.imageUrl) ?? null,
        comments,
      },
    ]);
  }

  return [...byPlatform.entries()]
    .map(([platform, posts]) => ({
      platform,
      posts,
      commentCount: posts.reduce((total, post) => total + post.comments.length, 0),
    }))
    .sort((left, right) => left.platform.localeCompare(right.platform));
}

export function hydrateStoredSourceImages<T extends { url?: string; imageUrl?: string | null }>(
  sources: T[],
  rawResults: unknown[],
): T[] {
  const imagesByUrl = new Map<string, string>();
  for (const result of rawResults) {
    for (const record of collectRecords(result)) {
      const url = sourceUrl(record);
      const imageUrl = postImageUrl(record);
      if (url && imageUrl) imagesByUrl.set(normalizedUrl(url), imageUrl);
    }
  }
  return sources.map((source) => {
    if (httpUrl(source.imageUrl) || !source.url) return source;
    const imageUrl = imagesByUrl.get(normalizedUrl(source.url));
    return imageUrl ? { ...source, imageUrl } : source;
  });
}
