type JsonRecord = Record<string, unknown>;

const COLLECTION_KEYS = [
  "posts",
  "results",
  "items",
  "tweets",
  "videos",
  "articles",
  "comments",
  "replies",
] as const;
const ENVELOPE_KEYS = ["result", "item", "data"] as const;
const CONTENT_DATE_KEYS = [
  "date",
  "created_at",
  "createdAt",
  "taken_at_iso",
  "takenAt",
  "create_time_iso",
  "create_time",
  "published_at",
  "publishedAt",
  "publish_date",
  "publication_date",
  "pubDate",
  "timestamp",
] as const;
const CONTENT_KEYS = new Set([
  "post_id",
  "tweet_id",
  "video_id",
  "shortcode",
  "caption",
  "text",
  "comment",
  "content",
  "full_text",
  "rawContent",
  "description",
  "title",
  "url",
  "permalink",
  "author",
  "username",
  "stats",
  "media",
]);

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function looksLikeContent(value: unknown): value is JsonRecord {
  return (
    isRecord(value) &&
    Object.keys(value).some((key) => CONTENT_KEYS.has(key))
  );
}

function requestedLimit(input: unknown): number | null {
  if (!isRecord(input) || !isRecord(input.params)) return null;
  for (const key of [
    "max_posts",
    "max_articles",
    "max_comments",
    "limit",
    "max_results",
    "max_total",
  ]) {
    const value = input.params[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return Math.trunc(value);
    }
  }
  return null;
}

function requestedLookbackDays(input: unknown): 7 | 14 | 30 | null {
  if (!isRecord(input) || !isRecord(input.params)) return null;
  const value = Number(input.params.lookback_days ?? input.params.days);
  return value === 7 || value === 14 || value === 30 ? value : null;
}

export function hasExplicitLookbackWindow(input: unknown): boolean {
  return requestedLookbackDays(input) !== null;
}

function parsedDate(value: unknown): Date | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const timestamp = value > 10_000_000_000 ? value : value * 1_000;
    const date = new Date(timestamp);
    return Number.isFinite(date.getTime()) ? date : null;
  }
  if (typeof value !== "string" || !value.trim()) return null;
  const trimmed = value.trim();
  if (/^\d{10,13}$/.test(trimmed)) return parsedDate(Number(trimmed));
  const timestamp = Date.parse(trimmed);
  return Number.isFinite(timestamp) ? new Date(timestamp) : null;
}

function contentDate(value: JsonRecord): Date | null {
  for (const key of CONTENT_DATE_KEYS) {
    const date = parsedDate(value[key]);
    if (date) return date;
  }
  return null;
}

function updateCollectionCounts(value: JsonRecord, count: number): void {
  for (const key of ["total_fetched", "total_results", "total_items", "records", "count"]) {
    if (key in value && typeof value[key] === "number") value[key] = count;
  }
}

function filterByLookback(value: unknown, cutoff: Date, depth = 0): unknown {
  if (depth > 8) return value;
  if (Array.isArray(value)) {
    if (value.some(looksLikeContent)) {
      return value.filter((item) => {
        if (!looksLikeContent(item)) return false;
        const date = contentDate(item);
        return date === null || date.getTime() >= cutoff.getTime();
      });
    }
    return value.map((item) => filterByLookback(item, cutoff, depth + 1));
  }
  if (!isRecord(value)) return value;

  const filtered: JsonRecord = { ...value };
  for (const key of COLLECTION_KEYS) {
    if (Array.isArray(value[key])) {
      filtered[key] = filterByLookback(value[key], cutoff, depth + 1);
      updateCollectionCounts(filtered, primaryItems(filtered[key]).length);
    }
  }
  for (const key of ENVELOPE_KEYS) {
    if (value[key] !== undefined) {
      filtered[key] = filterByLookback(value[key], cutoff, depth + 1);
    }
  }
  return filtered;
}

function primaryItems(value: unknown, depth = 0): JsonRecord[] {
  if (depth > 8) return [];
  if (Array.isArray(value)) {
    const direct = value.filter(looksLikeContent);
    if (direct.length > 0) return direct;
    return value.flatMap((item) => primaryItems(item, depth + 1));
  }
  if (!isRecord(value)) return [];
  for (const key of COLLECTION_KEYS) {
    const candidate = value[key];
    if (Array.isArray(candidate)) {
      const direct = candidate.filter(looksLikeContent);
      if (direct.length > 0 || candidate.length === 0) return direct;
      const nested = candidate.flatMap((item) => primaryItems(item, depth + 1));
      if (nested.length > 0) return nested;
    }
  }
  for (const key of ENVELOPE_KEYS) {
    const nested = primaryItems(value[key], depth + 1);
    if (nested.length > 0) return nested;
  }
  return [];
}

function capResult(value: unknown, remaining: { value: number }, depth = 0): unknown {
  if (depth > 8 || remaining.value <= 0) {
    return Array.isArray(value) ? [] : value;
  }
  if (Array.isArray(value)) {
    if (value.some(looksLikeContent)) {
      const selected = value.slice(0, remaining.value);
      remaining.value -= selected.length;
      return selected;
    }
    return value.map((item) => capResult(item, remaining, depth + 1));
  }
  if (!isRecord(value)) return value;

  const normalized: JsonRecord = { ...value };
  for (const key of COLLECTION_KEYS) {
    if (Array.isArray(value[key])) {
      normalized[key] = capResult(value[key], remaining, depth + 1);
      const count = primaryItems(normalized[key]).length;
      if ("total_fetched" in normalized) normalized.total_fetched = count;
      if ("total_results" in normalized) normalized.total_results = count;
      if ("total_items" in normalized) normalized.total_items = count;
      return normalized;
    }
  }
  for (const key of ENVELOPE_KEYS) {
    if (value[key] !== undefined) {
      normalized[key] = capResult(value[key], remaining, depth + 1);
    }
  }
  return normalized;
}

export function engineResultRecords(payload: unknown): number {
  const result = isRecord(payload) && "result" in payload ? payload.result : payload;
  const items = primaryItems(result);
  if (items.length > 0) return items.length;
  if (isRecord(payload)) {
    for (const key of ["records", "total_items", "total_fetched", "total_results"]) {
      const value = payload[key];
      if (typeof value === "number" && Number.isFinite(value)) {
        return Math.max(0, Math.trunc(value));
      }
    }
  }
  return 0;
}

export function normalizeEngineResult(payload: unknown, input: unknown): unknown {
  if (!isRecord(payload) || !("result" in payload)) return payload;
  const limit = requestedLimit(input);
  const lookbackDays = requestedLookbackDays(input);
  const cutoff =
    lookbackDays === null
      ? null
      : new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1_000);
  const dateFiltered =
    cutoff === null ? payload.result : filterByLookback(payload.result, cutoff);
  const result =
    limit === null
      ? dateFiltered
      : capResult(dateFiltered, { value: limit });
  const records = primaryItems(result).length;
  return {
    ...payload,
    records,
    result,
    ...(lookbackDays === null
      ? {}
      : {
          dateWindow: {
            lookbackDays,
            from: cutoff?.toISOString() ?? null,
            to: new Date().toISOString(),
          },
        }),
  };
}
